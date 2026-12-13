import { SmsDelivery } from "./sms-delivery";
import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import {
  identityProvider,
  logoutInput,
  unlinkInput,
  unlinked,
  type IdentityProvider,
} from "@cundangqi/contracts";
import type { PoolClient } from "pg";
import { Database } from "./db";
import { type ApiRequest, Failure } from "./http";
import {
  beginAuthCommand,
  digest,
  getVault,
  requireSession,
  validated,
} from "./auth-common";
import { reserveCode, deliverCode, checkCode } from "./mobile-login";

const lastMethod = () =>
  new Failure(
    409,
    "LAST_LOGIN_METHOD",
    "至少保留 1 个可用登录方式，禁止解绑最后一个登录凭证。请先绑定并验证其他登录方式。",
  );

async function unlinkContext(
  tx: PoolClient,
  req: ApiRequest,
  provider: IdentityProvider,
) {
  const { user_id, channel, session_id } = await requireSession(tx, req);
  if (channel !== "ios" && channel !== "android")
    throw new Failure(403, "FORBIDDEN", "请使用 App 登录");
  const {
    rows: [lock],
  } = await tx.query(
    "SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok",
    [user_id],
  );
  if (!lock.ok) throw new Failure(409, "CONCURRENT_UPDATE", "请稍后重试");
  const { rows } = await tx.query<{
    id: string;
    provider: string;
    subject_hash: Buffer;
    encrypted_subject: Buffer;
  }>(
    "SELECT id,provider,subject_hash,encrypted_subject FROM user_identity_credentials WHERE user_id=$1 AND revoked_at IS NULL ORDER BY id FOR UPDATE",
    [user_id],
  );
  const ids = rows
    .filter((r) => r.provider.split("_")[0] === provider)
    .map((r) => r.id);
  if (!ids.length)
    throw new Failure(404, "RESOURCE_NOT_FOUND", "该渠道当前未绑定");
  if (ids.length === rows.length) throw lastMethod();
  const phone = rows.find((r) => r.provider === "phone");
  if (!phone) throw new Failure(409, "PHONE_NOT_BOUND", "请先绑定并验证手机号");
  if (provider === "phone") {
    // Other native adapters are not enabled. A stored subject alone cannot guarantee sign-in.
    const existing = await tx.query(
      `SELECT 1 FROM user_channel_accounts a JOIN user_identity_credentials c USING(user_id)
   WHERE a.user_id=$1 AND a.channel='wechat' AND c.provider='wechat_openid' AND c.revoked_at IS NULL
   AND EXISTS (SELECT FROM user_identity_events e WHERE e.user_id=a.user_id AND e.event_type='wechat_login' AND e.created_at>=c.verified_at)`,
      [user_id],
    );
    if (!existing.rowCount) throw lastMethod();
  }
  const binding = digest(
    ["unlink", session_id, provider, phone.id, ...ids].join(":"),
  );
  return { user_id, channel, session_id, ids, phone, binding };
}
@Controller("client/account/identities")
export class MobileUnlinkController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SmsDelivery) private readonly sms: SmsDelivery,
  ) {}
  @Post(":provider/unlink/start")
  @HttpCode(200)
  async start(
    @Req() req: ApiRequest,
    @Param("provider") name: string,
    @Body() body: unknown,
  ) {
    const provider = validated(identityProvider, name);
    validated(logoutInput, body);
    const ticket = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "mobile_unlink_start");
      const { phone, binding, channel } = await unlinkContext(
        tx,
        req,
        provider,
      );
      const number = getVault().open(
        phone.subject_hash,
        phone.encrypted_subject,
      );
      return reserveCode(tx, number, binding, channel);
    });
    return deliverCode(this.db, this.sms, req, ticket, "unlink");
  }
  @Post(":provider/unlink")
  @HttpCode(200)
  async complete(
    @Req() req: ApiRequest,
    @Param("provider") name: string,
    @Body() body: unknown,
  ) {
    const provider = validated(identityProvider, name);
    const input = validated(unlinkInput, body);
    const result = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "mobile_unlink");
      const { user_id, session_id, ids, phone, binding, channel } =
        await unlinkContext(tx, req, provider);
      const error = await checkCode(
        tx,
        input,
        phone.subject_hash,
        binding,
        channel,
      );
      if (error) return error;
      await tx.query(
        "UPDATE mobile_login_challenges SET consumed_at=clock_timestamp() WHERE id=$1",
        [input.challenge_id],
      );
      const removed = await tx.query(
        `UPDATE user_identity_credentials SET revoked_at=statement_timestamp()
     WHERE user_id=$1 AND id=ANY($2::uuid[]) AND revoked_at IS NULL RETURNING revoked_at`,
        [user_id, ids],
      );
      if (removed.rowCount !== ids.length)
        throw new Failure(409, "CONCURRENT_UPDATE", "请重新验证");
      // Sessions have no provider FK. Keep only the freshly phone-verified session when phone remains.
      const session_revoked = provider === "phone";
      await tx.query(
        "UPDATE user_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL AND ($2::boolean OR id<>$3)",
        [user_id, session_revoked, session_id],
      );
      await tx.query(
        "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,$2,$3)",
        [user_id, provider + "_unlinked", req.request_id],
      );
      return unlinked.parse({
        request_id: req.request_id,
        data: {
          provider,
          session_revoked,
          revoked_at: removed.rows[0].revoked_at.toISOString(),
        },
      });
    });
    if (result instanceof Failure) throw result;
    return result;
  }
}
