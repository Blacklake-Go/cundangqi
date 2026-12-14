import { Body, Controller, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { bindPhoneInput, phoneBound } from "@cundangqi/contracts";
import { Database } from "./db";
import { type ApiRequest, Failure } from "./http";
import { WechatProvider } from "./wechat";
import {
  beginAuthCommand,
  getVault,
  requireSession,
  unauthenticated,
  validated,
} from "./auth-common";

export function maskPhoneNumber(phone: string): string {
  return phone.startsWith("+86") && phone.length === 14
    ? "+86 " + phone.slice(3, 6) + "****" + phone.slice(-4)
    : "****" + phone.slice(-4);
}

@Controller("client/auth/phone")
export class PhoneController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(WechatProvider) private readonly provider: WechatProvider,
  ) {}

  @Post("bind")
  @HttpCode(200)
  async bind(@Req() req: ApiRequest, @Body() body: unknown) {
    const bound = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "bind_phone");
      const { user_id, session_id, channel } = await requireSession(tx, req);
      if (channel !== "wechat")
        throw new Failure(403, "FORBIDDEN", "请使用微信登录");
      const { code } = validated(bindPhoneInput, body);
      const vault = getVault();
      const { rows } = await tx.query(
        `SELECT subject_hash,encrypted_subject FROM user_identity_credentials
         WHERE user_id=$1 AND provider='wechat_openid' AND revoked_at IS NULL FOR SHARE`,
        [user_id],
      );
      if (!rows.length) unauthenticated();
      const openid = vault.open(
        rows[0].subject_hash,
        rows[0].encrypted_subject,
      );
      const phone = await this.provider.phone(code, openid);
      if (!/^\+[1-9]\d{1,14}$/.test(phone))
        throw new Failure(400, "PHONE_NOT_VERIFIED", "请重新授权验证手机号");
      const { hash, encrypted } = vault.seal("phone", phone);
      // Both partial unique indexes arbitrate concurrent claims. No update or merge is allowed.
      const inserted = await tx.query(
        `INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at,phone_masked)
         VALUES($1,'phone',$2,$3,clock_timestamp(),$4) ON CONFLICT DO NOTHING`,
        [user_id, hash, encrypted, maskPhoneNumber(phone)],
      );
      const active = await tx.query(
        "SELECT 1 FROM user_sessions WHERE id=$1 AND expires_at>clock_timestamp()",
        [session_id],
      );
      if (!active.rowCount) unauthenticated();
      const event = inserted.rowCount ? "phone_bound" : "phone_bind_conflict";
      await tx.query(
        "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,$2,$3)",
        [user_id, event, req.request_id],
      );
      return !!inserted.rowCount;
    });
    // Keep the denied claim and the consumed one-time command in the audit trail.
    if (!bound) throw new Failure(409, "IDENTITY_CONFLICT", "手机号绑定冲突");
    return phoneBound.parse({
      request_id: req.request_id,
      data: { phone_bound: true },
    });
  }
}
