import { Controller, Get, Inject, Query, Req } from "@nestjs/common";
import { getVault, requireSession } from "./auth-common";
import { me, legal, profile, accountIdentities } from "@cundangqi/contracts";
import { Database } from "./db";
import { Failure, type ApiRequest } from "./http";

@Controller("client")
export class ClientController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get("auth/me")
  async session(@Req() req: ApiRequest) {
    const session = await this.db.transaction((tx) => requireSession(tx, req));
    const {
      user_id: id,
      channel,
      channel_account_code,
      onboarding_completed,
    } = session;
    return me.parse({
      request_id: req.request_id,
      data: { id, channel, channel_account_code, onboarding_completed },
    });
  }
  @Get("account/identities")
  async identities(@Req() req: ApiRequest) {
    return this.db.transaction(async (tx) => {
      const { user_id } = await requireSession(tx, req);
      const result = await tx.query(
        `SELECT DISTINCT ON (split_part(provider,'_',1))
       split_part(provider,'_',1) AS provider, subject_hash, encrypted_subject, verified_at
       FROM user_identity_credentials WHERE user_id=$1 AND revoked_at IS NULL
       ORDER BY split_part(provider,'_',1),verified_at DESC`,
        [user_id],
      );
      const data = result.rows.map(
        ({ provider, encrypted_subject, subject_hash, verified_at }) => {
          let identifier = null;
          if (provider === "phone") {
            const phone = getVault().open(subject_hash, encrypted_subject);
            identifier =
              phone.startsWith("+86") && phone.length === 14
                ? "+86 " + phone.slice(3, 6) + "****" + phone.slice(-4)
                : "****" + phone.slice(-4);
          }
          return {
            provider,
            identifier,
            verified_at: verified_at.toISOString(),
          };
        },
      );
      return accountIdentities.parse({ request_id: req.request_id, data });
    });
  }
  @Get("profile")
  async profile(
    @Req() req: ApiRequest,
    @Query("account") account?: string,
    @Query("extended") extended?: string,
  ) {
    return this.db.transaction(async (tx) => {
      const { user_id } = await requireSession(tx, req);
      const result = await tx.query(
        `SELECT COALESCE(full_name,nickname) AS full_name,COALESCE(full_name,nickname) AS nickname,stage_name,avatar_url,avatar_source,(SELECT phone_masked FROM user_identity_credentials WHERE user_id=$1 AND provider='phone' AND revoked_at IS NULL) phone_masked,profession,timezone,currency,schedule_status,date_display,color,
       onboarding_completed_at IS NOT NULL AS onboarding_completed FROM user_profiles LEFT JOIN user_privacy_preferences USING(user_id) LEFT JOIN user_category_settings USING(user_id) WHERE user_id=$1`,
        [user_id],
      );
      if (!result.rowCount)
        throw new Failure(404, "RESOURCE_NOT_FOUND", "资料不存在");
      const { schedule_status, date_display, color, full_name, avatar_url, avatar_source, phone_masked, ...basic } =
        result.rows[0];
      if (account === "1" || account === "2" || extended === "1") {
        basic.avatar_url = avatar_url;
        basic.phone_masked = phone_masked;
      }
      if (account === "2" || extended === "1") {
        basic.full_name = full_name;
        basic.avatar_source = avatar_source;
      }
      if (color) basic.category_colors = color;
      return profile.parse({
        request_id: req.request_id,
        data:
          schedule_status == null
            ? basic
            : { ...basic, schedule_status, date_display },
      });
    });
  }
  @Get("legal/current")
  async current(@Req() req: ApiRequest) {
    const { rows } = await this.db
      .query(`SELECT DISTINCT ON(kind) kind,id,version,content,effective_at
      FROM legal_documents WHERE effective_at<=now() ORDER BY kind,effective_at DESC`);
    if (rows.length !== 2)
      throw new Failure(503, "LEGAL_NOT_READY", "协议版本尚未生效");
    const data = Object.fromEntries(
      rows.map(({ kind, id, version, content, effective_at }) => [
        kind,
        { id, version, content, effective_at: effective_at.toISOString() },
      ]),
    );
    return legal.parse({ request_id: req.request_id, data });
  }
}
