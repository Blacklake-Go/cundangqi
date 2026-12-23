import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import {
  loginInput,
  refreshInput,
  logoutInput,
  loggedOut,
  signedIn,
  onboardingInput,
  onboarded,
  type LoginInput,
} from "@cundangqi/contracts";
import {
  beginAuthCommand,
  digest,
  getVault,
  requireSession,
  unauthenticated,
  validated,
} from "./auth-common";
import { Database } from "./db";
import { isSafeAvatarBytes } from "./profile-service";
import { type ApiRequest, Failure } from "./http";
import {
  InactiveIdentity,
  resolveWechatIdentity,
} from "./identity";
import { WechatProvider } from "./wechat";

const accessSeconds = 900;
export async function currentConsent(
  tx: PoolClient,
  consent: LoginInput["consent"],
) {
  const { rows } =
    await tx.query(`SELECT DISTINCT ON(kind) kind,id FROM legal_documents
   WHERE effective_at<=statement_timestamp() ORDER BY kind,effective_at DESC`);
  if (rows.length !== 2)
    throw new Failure(503, "LEGAL_NOT_READY", "协议版本尚未生效");
  if (rows.some((r) => consent[r.kind as "terms" | "privacy"] !== r.id))
    throw new Failure(409, "CONSENT_OUTDATED", "请阅读并同意当前版本协议");
}
async function audit(
  tx: PoolClient,
  userId: string,
  event: string,
  requestId: string,
) {
  await tx.query(
    "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES ($1,$2,$3)",
    [userId, event, requestId],
  );
}
export async function issue(
  tx: PoolClient,
  userId: string,
  installationId: string,
  requestId: string,
  familyId?: string,
) {
  const access = randomBytes(32).toString("base64url");
  const refresh = randomBytes(32).toString("base64url");
  const { rows } = await tx.query(
    `SELECT c.user_id AS id,c.channel,c.channel_account_code,
 p.onboarding_completed_at IS NOT NULL AS onboarding_completed FROM user_channel_accounts c
 JOIN user_installations i ON i.user_id=c.user_id AND i.channel=c.channel
 JOIN user_profiles p ON p.user_id=c.user_id
 WHERE c.user_id=$1 AND i.id=$2`,
    [userId, installationId],
  );
  if (!rows[0]) unauthenticated();
  await tx.query(
    `INSERT INTO user_sessions(user_id,installation_id,token_hash,refresh_hash,expires_at,refresh_expires_at,family_id)
 VALUES ($1,$2,$3,$4,clock_timestamp()+make_interval(secs=>$5),clock_timestamp()+interval '30 days',coalesce($6::uuid,gen_random_uuid()))`,
    [
      userId,
      installationId,
      digest(access),
      digest(refresh),
      accessSeconds,
      familyId,
    ],
  );
  return signedIn.parse({
    request_id: requestId,
    data: {
      access_token: access,
      refresh_token: refresh,
      expires_in: accessSeconds,
      user: rows[0],
    },
  });
}

@Controller("client")
export class AuthController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(WechatProvider) private readonly wechat: WechatProvider,
  ) {}
  @Post("auth/wechat/login")
  @HttpCode(200)
  async login(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(loginInput, body);
    const result = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "wechat_login");
      const vault = getVault();
      await currentConsent(tx, input.consent);
      const identity = await this.wechat.exchangeIdentity(input.code);
      // Recheck the exact version after the remote call, before creating an identity.
      await currentConsent(tx, input.consent);
      let id: string;
      try {
        id = await resolveWechatIdentity(
          tx,
          vault,
          identity.openid,
          identity.unionid,
          "wechat",
          req.request_id,
        );
      } catch (error) {
        if (!(error instanceof InactiveIdentity)) throw error;
        // The provider already verified the identity. Keep a denial event without issuing a session.
        await audit(tx, error.ownerId, "inactive_login_denied", req.request_id);
        return null;
      }
      await tx.query(
        `UPDATE user_profiles
         SET wechat_profile = COALESCE(wechat_profile, '{}'::jsonb) || $2::jsonb,
             wechat_profile_updated_at = clock_timestamp(),
             updated_at = clock_timestamp()
         WHERE user_id = $1`,
        [
          id,
          JSON.stringify({
            openid_bound: true,
            unionid_bound: Boolean(identity.unionid),
            auth_channel: "wechat_miniprogram",
          }),
        ],
      );
      await tx.query(
        `INSERT INTO user_legal_consents(user_id,document_id) VALUES($1,$2),($1,$3)
     ON CONFLICT DO NOTHING`,
        [id, input.consent.terms, input.consent.privacy],
      );
      const { rows } = await tx.query(
        `INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,'wechat',$2)
    ON CONFLICT(user_id,channel,device_hash) DO UPDATE SET device_hash=excluded.device_hash RETURNING id`,
        [id, digest(input.installation_id.toLowerCase())],
      );
      await audit(tx, id, "wechat_login", req.request_id);
      return issue(tx, id, rows[0].id, req.request_id);
    });
    if (!result) throw new Failure(403, "FORBIDDEN", "账户不可用");
    return result;
  }
  @Post("auth/refresh")
  @HttpCode(200)
  async refresh(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(refreshInput, body);
    return this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "refresh");
      // Serialize refresh and administrative revocation before locking any session row.
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended(user_id::text,52)) FROM user_sessions WHERE refresh_hash=$1 AND revoked_at IS NULL",
        [digest(input.refresh_token)],
      );
      const { rows } = await tx.query(
        `SELECT s.id,s.user_id,s.installation_id,s.family_id FROM user_sessions s
    JOIN users u ON u.id=s.user_id WHERE s.refresh_hash=$1 AND u.status='active'
    AND s.revoked_at IS NULL AND s.refresh_expires_at>clock_timestamp()
    FOR UPDATE OF s FOR SHARE OF u`,
        [digest(input.refresh_token)],
      );
      const session = rows[0];
      if (!session) unauthenticated();
      await tx.query(
        "UPDATE user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",
        [session.id],
      );
      await audit(tx, session.user_id, "session_refresh", req.request_id);
      return issue(
        tx,
        session.user_id,
        session.installation_id,
        req.request_id,
        session.family_id,
      );
    });
  }
  @Post("auth/logout")
  @HttpCode(200)
  async logout(@Req() req: ApiRequest, @Body() body: unknown) {
    validated(logoutInput, body);
    return this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "logout");
      const current = await requireSession(tx, req, true);
      await tx.query(
        "UPDATE user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",
        [current.session_id],
      );
      await tx.query(
        "DELETE FROM weapp_fetch_tokens WHERE user_id=$1 AND installation_id=(SELECT installation_id FROM user_sessions WHERE id=$2)",
        [current.user_id, current.session_id],
      );
      await audit(tx, current.user_id, "logout", req.request_id);
      return loggedOut.parse({
        request_id: req.request_id,
        data: { revoked: true },
      });
    });
  }
  // wx.request does not expose PATCH. Both routes share validation and transaction.
  @Post("profile/onboarding")
  @HttpCode(200)
  onboardWechat(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.onboard(req, body);
  }
  @Patch("profile")
  async onboard(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(onboardingInput, body);
    if (!("skip" in input) && typeof input.avatar_url === "string") {
      const [prefix, encoded] = input.avatar_url.split(",");
      if (!isSafeAvatarBytes(prefix.slice(5, -7), Buffer.from(encoded, "base64")))
        throw new Failure(400, "VALIDATION_ERROR", "请选择 64 KiB 内的有效头像");
    }
    return this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "onboard");
      const { user_id, channel } = await requireSession(tx, req);
      const avatarUrl =
        !("skip" in input) && typeof input.avatar_url === "string"
          ? input.avatar_url
          : null;
      const avatarSource = avatarUrl
        ? (!("skip" in input) && input.avatar_source) ||
          (channel === "wechat" ? "third_party_wechat" : "user_upload")
        : null;
      const change =
        "skip" in input
          ? await tx.query(
              "UPDATE user_profiles SET onboarding_completed_at=now(),updated_at=now() WHERE user_id=$1 AND onboarding_completed_at IS NULL",
              [user_id],
            )
          : await tx.query(
              `UPDATE user_profiles SET
      full_name=CASE WHEN $2::text IS NOT NULL THEN $2 ELSE full_name END,
      nickname=CASE WHEN $2::text IS NOT NULL THEN $2 ELSE nickname END,
      stage_name=$3,profession=$4,currency=$5,timezone=$6,
      avatar_url=CASE WHEN $7::text IS NOT NULL THEN $7 ELSE avatar_url END,
      avatar_source=CASE WHEN $7::text IS NOT NULL THEN $8 ELSE avatar_source END,
      avatar_updated_at=CASE WHEN $7::text IS NOT NULL THEN clock_timestamp() ELSE avatar_updated_at END,
      onboarding_completed_at=now(),updated_at=now() WHERE user_id=$1 AND onboarding_completed_at IS NULL`,
              [
                user_id,
                input.full_name !== undefined ? input.full_name : (input.nickname ?? null),
                input.stage_name,
                input.profession,
                input.currency,
                input.timezone,
                avatarUrl,
                avatarSource,
              ],
            );
      if (!change.rowCount)
        throw new Failure(409, "ONBOARDING_COMPLETED", "已完成首次设置");
      await audit(
        tx,
        user_id,
        "skip" in input ? "onboarding_skipped" : "onboarding_completed",
        req.request_id,
      );
      return onboarded.parse({
        request_id: req.request_id,
        data: { onboarding_completed: true },
      });
    });
  }
}
