import { Body, Controller, Get, Header, HttpCode, Inject, Post, Req } from "@nestjs/common";
import {
  createHmac,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  mobilePhoneInput,
  mobileVerifyInput,
  mobileChallenge,
  mobileSmsStatus,
} from "@cundangqi/contracts";
import type { MobilePhoneInput } from "@cundangqi/contracts";
import type { PoolClient } from "pg";
import { Database } from "./db";
import { type ApiRequest, Failure } from "./http";
import { beginAuthCommand, digest, getVault, validated } from "./auth-common";
import { currentConsent, issue } from "./client-auth";
import { InactiveIdentity, resolveVerifiedIdentity } from "./identity";
import { SmsDelivery, type SmsChallenge } from "./sms-delivery";

function mac(id: string, otp: string) {
  const key = process.env.MOBILE_OTP_KEY;
  if (
    !key ||
    !/^[a-f0-9]{64}$/i.test(key) ||
    [process.env.IDENTITY_ENCRYPTION_KEY, process.env.IDENTITY_LOOKUP_KEY].some(
      (k) => k?.toLowerCase() === key.toLowerCase(),
    )
  )
    throw new Failure(503, "PROVIDER_UNAVAILABLE", "短信服务暂不可用");
  return createHmac("sha256", Buffer.from(key, "hex"))
    .update("login:" + id + ":" + otp)
    .digest();
}
export async function reserveCode(
  tx: PoolClient,
  phone: string,
  device: Buffer,
  channel: string,
) {
  const hash = getVault().hash("phone", phone);

  const id = randomUUID();
  const code = String(randomInt(1000000)).padStart(6, "0");
  const proof = mac(id, code);
  for (const key of [hash, device]
    .map((b) => b.readBigInt64BE().toString())
    .sort())
    await tx.query("SELECT pg_advisory_xact_lock($1::bigint)", [key]);
  const limit = await tx.query(
    `SELECT
       count(*) FILTER (WHERE phone_hash=$1)>=5 OR
       count(*) FILTER (WHERE installation_hash=$2)>=10 OR
       count(*) FILTER (WHERE phone_hash=$1 AND issued_at>clock_timestamp()-interval '60 seconds')>0 AS limited
       FROM mobile_login_challenges WHERE issued_at>clock_timestamp()-interval '1 hour'
       AND (phone_hash=$1 OR installation_hash=$2)`,
    [hash, device],
  );
  if (limit.rows[0].limited)
    throw new Failure(429, "RATE_LIMITED", "发送频率限制");
  await tx.query(
    `UPDATE mobile_login_challenges SET consumed_at=clock_timestamp() WHERE phone_hash=$1 AND consumed_at IS NULL`,
    [hash],
  );
  await tx.query(
    `INSERT INTO mobile_login_challenges(id,phone_hash,installation_hash,channel,code_mac,expires_at)
      VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '5 minutes')`,
    [id, hash, device, channel, proof],
  );
  return { phone, id, code };
}
export async function deliverCode(
  db: Database,
  sms: SmsDelivery,
  req: ApiRequest,
  ticket: Omit<SmsChallenge, "purpose">,
  purpose: SmsChallenge["purpose"],
) {
  await sms.send({ ...ticket, purpose });
  const { id } = ticket;
  const sent = await db.query(
    "UPDATE mobile_login_challenges SET delivered_at=clock_timestamp() WHERE id=$1 AND consumed_at IS NULL AND expires_at>clock_timestamp()",
    [id],
  );
  if (!sent.rowCount) throw new Failure(409, "OTP_EXPIRED", "验证码已过期");
  return mobileChallenge.parse({
    request_id: req.request_id,
    data: { challenge_id: id, retry_after: 60 },
  });
}

export async function checkCode(
  tx: PoolClient,
  input: { challenge_id: string; otp: string },
  hash: Buffer,
  device: Buffer,
  channel: string,
) {
  const id = input.challenge_id.toLowerCase();
  const {
    rows: [challenge],
  } = await tx.query(
    `SELECT code_mac,attempts,expires_at<=clock_timestamp() AS expired FROM mobile_login_challenges
        WHERE id=$1 AND phone_hash=$2 AND installation_hash=$3 AND channel=$4 AND delivered_at IS NOT NULL AND consumed_at IS NULL FOR UPDATE`,
    [id, hash, device, channel],
  );
  if (!challenge || challenge.expired)
    return new Failure(400, "OTP_EXPIRED", "验证码已过期");
  if (challenge.attempts >= 5)
    return new Failure(429, "RATE_LIMITED", "验证码尝试次数过多");
  if (!timingSafeEqual(challenge.code_mac, mac(id, input.otp))) {
    await tx.query(
      "UPDATE mobile_login_challenges SET attempts=attempts+1 WHERE id=$1",
      [id],
    );
    return new Failure(400, "OTP_INVALID", "验证码错误");
  }
  return null;
}
export async function finishMobileLogin(
  tx: PoolClient,
  req: ApiRequest,
  owner: string,
  channel: MobilePhoneInput["channel"],
  device: Buffer,
  consent: MobilePhoneInput["consent"],
  event: "mobile_phone_login" | "mobile_apple_login" | "mobile_google_login",
) {
  await tx.query(
    "INSERT INTO user_legal_consents(user_id,document_id) VALUES($1,$2),($1,$3) ON CONFLICT DO NOTHING",
    [owner, consent.terms, consent.privacy],
  );
  const installation = await tx.query(
    `INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,$2,$3)
        ON CONFLICT(user_id,channel,device_hash) DO UPDATE SET device_hash=excluded.device_hash RETURNING id`,
    [owner, channel, device],
  );
  await tx.query(
    "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,$3,$2)",
    [owner, req.request_id, event],
  );
  return issue(tx, owner, installation.rows[0].id, req.request_id);
}
@Controller("client/auth/phone")
export class MobileLoginController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SmsDelivery) private readonly sms: SmsDelivery,
  ) {}
  @Get("status")
  @Header("Cache-Control", "no-store")
  async status(@Req() req: ApiRequest) {
    return mobileSmsStatus.parse({
      request_id: req.request_id,
      data: await this.sms.getPublicStatus(),
    });
  }
  @Post("send-code")
  @HttpCode(200)
  async send(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(mobilePhoneInput, body);
    const ticket = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "mobile_send");
      await currentConsent(tx, input.consent);
      return reserveCode(
        tx,
        input.phone,
        digest(input.installation_id.toLowerCase()),
        input.channel,
      );
    });
    return deliverCode(this.db, this.sms, req, ticket, "login");
  }
  @Post("verify")
  @HttpCode(200)
  async verify(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(mobileVerifyInput, body);
    const vault = getVault();
    const hash = vault.hash("phone", input.phone);
    const device = digest(input.installation_id.toLowerCase());
    const outcome = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "mobile_verify");
      await currentConsent(tx, input.consent);
      await tx.query("SELECT pg_advisory_xact_lock($1::bigint)", [
        hash.readBigInt64BE().toString(),
      ]);
      const denied = await checkCode(tx, input, hash, device, input.channel);
      if (denied) return denied;
      const id = input.challenge_id;
      await tx.query(
        "UPDATE mobile_login_challenges SET consumed_at=clock_timestamp() WHERE id=$1",
        [id],
      );
      let owner: string;
      try {
        owner = await resolveVerifiedIdentity(
          tx,
          vault,
          "phone",
          input.phone,
          input.channel,
          req.request_id,
        );
      } catch (error) {
        if (!(error instanceof InactiveIdentity)) throw error;
        await tx.query(
          "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,'inactive_login_denied',$2)",
          [error.ownerId, req.request_id],
        );
        return error;
      }
      return finishMobileLogin(
        tx,
        req,
        owner,
        input.channel,
        device,
        input.consent,
        "mobile_phone_login",
      );
    });
    // Commit rejected attempts, otherwise rollback would reset the verification limit.
    if (outcome instanceof Failure) throw outcome;
    return outcome;
  }
}
