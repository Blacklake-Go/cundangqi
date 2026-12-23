import { SmsDelivery } from "./sms-delivery";
import { Body, Controller, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { phoneStart, phoneComplete, phoneBound } from "@cundangqi/contracts";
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
import { maskPhoneNumber } from "./identity";

async function context(tx: PoolClient, req: ApiRequest) {
  const { user_id, channel, session_id } = await requireSession(tx, req);
  if (channel !== "ios" && channel !== "android")
    throw new Failure(403, "FORBIDDEN", "请使用 App 登录");
  const {
    rows: [current],
  } = await tx.query(
    "SELECT id,subject_hash,encrypted_subject FROM user_identity_credentials WHERE user_id=$1 AND provider='phone' AND revoked_at IS NULL",
    [user_id],
  );
  // Domain-separated bindings cannot be reproduced by a login installation UUID.
  const binding = (target: "current" | "new") =>
    digest("phone-change:" + session_id + ":" + target);
  return { user_id, channel, session_id, current, binding };
}
@Controller("client/account/phone/change")
export class MobilePhoneController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SmsDelivery) private readonly sms: SmsDelivery,
  ) {}
  @Post("start")
  @HttpCode(200)
  async start(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(phoneStart, body);
    const ticket = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "phone_start");
      const { current, binding, channel } = await context(tx, req);
      if (input.target === "current" && !current)
        throw new Failure(409, "PHONE_NOT_BOUND", "未绑定手机号");
      const phone =
        input.target === "new"
          ? input.phone
          : getVault().open(current.subject_hash, current.encrypted_subject);
      return reserveCode(tx, phone, binding(input.target), channel);
    });
    return deliverCode(
      this.db,
      this.sms,
      req,
      ticket,
      input.target === "current" ? "change_current" : "change_new",
    );
  }
  @Post("complete")
  @HttpCode(200)
  async complete(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(phoneComplete, body);
    const outcome = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "phone_complete");
      const { user_id, channel, current, session_id, binding } = await context(
        tx,
        req,
      );
      if (Boolean(input.current) !== Boolean(current))
        throw new Failure(409, "PHONE_PROOF_REQUIRED", "请验证当前手机号");
      const proof = getVault().seal("phone", input.phone);
      if (current?.subject_hash.equals(proof.hash))
        throw new Failure(400, "VALIDATION_ERROR", "请输入新手机号");
      const hashes: Buffer[] = current
        ? [current.subject_hash, proof.hash]
        : [proof.hash];
      for (const key of hashes
        .map((b) => b.readBigInt64BE().toString())
        .sort()) {
        const {
          rows: [lock],
        } = await tx.query(
          "SELECT pg_try_advisory_xact_lock($1::bigint) AS ok",
          [key],
        );
        if (!lock.ok) throw new Failure(409, "CONCURRENT_UPDATE", "请稍后重试");
      }
      if (input.current) {
        const error = await checkCode(
          tx,
          input.current,
          current.subject_hash,
          binding("current"),
          channel,
        );
        if (error) return error;
      }
      const denied = await checkCode(
        tx,
        input.next,
        proof.hash,
        binding("new"),
        channel,
      );
      if (denied) return denied;
      await tx.query(
        "UPDATE mobile_login_challenges SET consumed_at=clock_timestamp() WHERE id=ANY($1::uuid[])",
        [
          [
            input.next.challenge_id,
            ...(input.current ? [input.current.challenge_id] : []),
          ],
        ],
      );
      const used = await tx.query(
        "SELECT id FROM user_identity_credentials WHERE provider='phone' AND subject_hash=$1 AND revoked_at IS NULL FOR SHARE",
        [proof.hash],
      );
      if (used.rowCount) {
        if (current && input.current) {
          await tx.query(
            "INSERT INTO mobile_identity_conflicts(id,session_id,current_phone_id,other_phone_id) VALUES($1,$2,$3,$4)",
            [req.request_id, session_id, current.id, used.rows[0].id],
          );
        }
        await tx.query(
          "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,'phone_bind_conflict',$2)",
          [user_id, req.request_id],
        );
        return new Failure(409, "IDENTITY_CONFLICT", "手机号绑定冲突");
      }
      if (current) {
        const alternate = await tx.query(
          "SELECT 1 FROM user_identity_credentials WHERE user_id=$1 AND provider<>'phone' AND revoked_at IS NULL",
          [user_id],
        );
        if (!alternate.rowCount)
          return new Failure(
            409,
            "LAST_LOGIN_METHOD",
            "请先绑定并验证其他登录方式。",
          );
        const revoked = await tx.query(
          "UPDATE user_identity_credentials SET revoked_at=clock_timestamp() WHERE user_id=$1 AND provider='phone' AND subject_hash=$2 AND revoked_at IS NULL",
          [user_id, current.subject_hash],
        );
        if (!revoked.rowCount)
          throw new Failure(409, "CONCURRENT_UPDATE", "请重新验证");
      }
      const inserted = await tx.query(
        "INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at,phone_masked) VALUES($1,'phone',$2,$3,clock_timestamp(),$4) ON CONFLICT DO NOTHING",
        [user_id, proof.hash, proof.encrypted, maskPhoneNumber(input.phone)],
      );
      if (!inserted.rowCount)
        throw new Failure(409, "IDENTITY_CONFLICT", "手机号绑定冲突");
      await tx.query(
        "UPDATE user_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL",
        [user_id, session_id],
      );
      await tx.query(
        "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,$2,$3)",
        [user_id, current ? "phone_changed" : "phone_bound", req.request_id],
      );
      return phoneBound.parse({
        request_id: req.request_id,
        data: { phone_bound: true },
      });
    });
    if (outcome instanceof Failure) throw outcome;
    return outcome;
  }
}
