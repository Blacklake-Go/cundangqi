import {
  createHmac,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import type { PoolClient } from "pg";
import {
  bodyProfile,
  profileContacts,
  profileDetails,
  editProfile,
  defaults,
  defaultResult,
  privacyInput,
  privacyResult,
  privacyList,
  wechatProfileSyncInput,
  wechatProfileSyncResult,
  type EditProfile,
} from "@cundangqi/contracts";
import { Database } from "./db";
import { beginAuthCommand, getVault, requireSession, validated } from "./auth-common";
import { type ApiRequest, Failure } from "./http";
import { owned, missing } from "./business";
import { executeCommand } from "./commands";
import { WechatProvider } from "./wechat";
import { maskPhoneNumber } from "./bind-phone";

export function isSafeAvatarBytes(contentType: string, buf: Buffer): boolean {
  if (buf.length < 16 || buf.length > 64 * 1024) return false;
  if (contentType === "image/png") {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    );
  }
  if (contentType === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (contentType === "image/webp") {
    return (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

function key() {
  const hex = process.env.PROFILE_ENCRYPTION_KEY;
  if (
    !hex ||
    !/^[0-9a-f]{64}$/i.test(hex) ||
    [
      process.env.IDENTITY_LOOKUP_KEY,
      process.env.IDENTITY_ENCRYPTION_KEY,
      process.env.CONTACT_ENCRYPTION_KEY,
    ].some((v) => v?.toLowerCase() === hex.toLowerCase())
  )
    throw new Failure(503, "PROFILE_UNAVAILABLE", "资料服务未配置");
  return Buffer.from(hex, "hex");
}
function protect(user: string, scope: "contact" | "body", value: unknown) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), nonce);
  cipher.setAAD(Buffer.from(scope + "\0" + user));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]);
}
function reveal<T>(
  user: string,
  scope: "contact" | "body",
  value: Buffer,
  schema: z.ZodType<T>,
) {
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key(),
      value.subarray(0, 12),
    );
    decipher.setAAD(Buffer.from(scope + "\0" + user));
    decipher.setAuthTag(value.subarray(12, 28));
    const bytes = Buffer.concat([
      decipher.update(value.subarray(28)),
      decipher.final(),
    ]);
    return schema.parse(JSON.parse(bytes.toString()));
  } catch {
    throw new Failure(503, "PROFILE_UNAVAILABLE", "资料暂时无法读取");
  }
}
async function audit(
  tx: PoolClient,
  user: string,
  req: ApiRequest,
  action: string,
) {
  await tx.query(
    "INSERT INTO profile_audit_events(user_id,request_id,action) VALUES ($1,$2,$3)",
    [user, req.request_id, action],
  );
}
async function load(tx: PoolClient, user: string, extended = false) {
  const { rows } = await tx.query(
    `SELECT COALESCE(p.full_name,p.nickname) AS full_name,
 COALESCE(p.full_name,p.nickname) AS nickname,
 p.stage_name,p.avatar_url,p.avatar_source,
 (SELECT phone_masked FROM user_identity_credentials WHERE user_id=$1 AND provider='phone' AND revoked_at IS NULL) AS phone_masked,
 p.currency,p.timezone,p.profession,
 a.roles,a.encrypted_contact,b.encrypted_body
 FROM user_profiles p LEFT JOIN user_professional_profiles a ON a.user_id=p.user_id
 LEFT JOIN user_body_profiles b ON b.user_id=p.user_id WHERE p.user_id=$1`,
    [user],
  );
  if (!rows[0]) throw missing();
  const {
    roles,
    profession,
    encrypted_contact,
    encrypted_body,
    full_name,
    avatar_url,
    avatar_source,
    phone_masked,
    ...rest
  } = rows[0];
  return profileDetails.shape.data.parse({
    ...rest,
    ...(extended
      ? { full_name, avatar_url, avatar_source, phone_masked }
      : {}),
    roles: roles ?? (profession ? [profession] : []),
    contact: encrypted_contact
      ? reveal(user, "contact", encrypted_contact, profileContacts)
      : { phone: "", email: "" },
    body: encrypted_body
      ? reveal(user, "body", encrypted_body, bodyProfile.nullable())
      : null,
  });
}
async function update(tx: PoolClient, user: string, input: EditProfile) {
  if (typeof input.avatar_url === "string") {
    const [prefix, encoded] = input.avatar_url.split(",");
    if (!isSafeAvatarBytes(prefix.slice(5, -7), Buffer.from(encoded, "base64")))
      throw new Failure(400, "VALIDATION_ERROR", "请选择 64 KiB 内的有效头像");
  }
  await tx.query("SELECT 1 FROM user_profiles WHERE user_id=$1 FOR UPDATE", [
    user,
  ]);
  const current = await load(tx, user, true);
  const nextFullName =
    input.full_name !== undefined
      ? input.full_name
      : input.nickname !== undefined
        ? input.nickname
        : (current.full_name ?? current.nickname);
  const next = {
    ...current,
    ...input,
    full_name: nextFullName,
    nickname: nextFullName,
  };
  const hasAvatarUpdate = input.avatar_url !== undefined;
  const nextAvatarSource =
    hasAvatarUpdate && input.avatar_url
      ? (input.avatar_source ?? "user_upload")
      : null;
  await tx.query(
    `UPDATE user_profiles
 SET full_name=$2,
     nickname=$2,
     stage_name=$3,
     currency=$4,
     timezone=$5,
     profession=$6,
     avatar_url=CASE WHEN $7::boolean THEN $8 ELSE avatar_url END,
     avatar_source=CASE WHEN $7::boolean THEN $9 ELSE avatar_source END,
     avatar_updated_at=CASE WHEN $7::boolean THEN CASE WHEN $8::text IS NOT NULL THEN clock_timestamp() ELSE NULL END ELSE avatar_updated_at END,
     updated_at=clock_timestamp()
 WHERE user_id=$1`,
    [
      user,
      nextFullName,
      next.stage_name,
      next.currency,
      next.timezone,
      next.roles[0] ?? null,
      hasAvatarUpdate,
      hasAvatarUpdate ? (input.avatar_url ?? null) : null,
      nextAvatarSource,
    ],
  );
  if (input.roles || input.contact) {
    const sealed = input.contact
      ? protect(user, "contact", input.contact)
      : null;
    await tx.query(
      `INSERT INTO user_professional_profiles(user_id,roles,encrypted_contact) VALUES ($1,$2,$3)
   ON CONFLICT(user_id) DO UPDATE SET roles=excluded.roles,encrypted_contact=coalesce(excluded.encrypted_contact,user_professional_profiles.encrypted_contact),updated_at=clock_timestamp()`,
      [user, next.roles, sealed],
    );
  }
  if (input.body !== undefined) {
    await tx.query(
      `INSERT INTO user_body_profiles(user_id,encrypted_body) VALUES($1,$2)
  ON CONFLICT(user_id) DO UPDATE SET encrypted_body=excluded.encrypted_body,updated_at=clock_timestamp()`,
      [user, protect(user, "body", input.body)],
    );
  }
}
async function settings(tx: PoolClient, user: string) {
  const { rows } = await tx.query(
    `SELECT currency,timezone,coalesce(week_start,0) week_start,coalesce(schedule_status,'pending') schedule_status,
 coalesce(date_display,'YYYY-MM-DD') date_display FROM user_profiles LEFT JOIN user_privacy_preferences USING (user_id) WHERE user_id=$1`,
    [user],
  );
  if (!rows.length) throw missing();
  return defaultResult.shape.data.parse(rows[0]);
}
const requests =
  "SELECT id,kind,status,created_at FROM privacy_requests WHERE user_id=$1";
@Controller("client")
export class ProfileController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(WechatProvider) private readonly wechat: WechatProvider,
  ) {}
  @Post("profile/wechat-sync")
  @HttpCode(200)
  async wechatSync(
    @Req() req: ApiRequest,
    @Body() body: unknown,
    @Query("extended") extended?: string,
  ) {
    const input = validated(wechatProfileSyncInput, body);
    if (input.avatar_url) {
      const [prefix, encoded] = input.avatar_url.split(",");
      if (!isSafeAvatarBytes(prefix.slice(5, -7), Buffer.from(encoded, "base64")))
        throw new Failure(400, "VALIDATION_ERROR", "请选择 64 KiB 内的有效头像");
    }
    const includeExtended =
      extended === "1" ||
      input.full_name !== undefined ||
      input.stage_name !== undefined ||
      input.avatar_source !== undefined;
    const sessionInfo = await this.db.transaction(async (tx) => {
      const actor = await requireSession(tx, req);
      if (actor.channel !== "wechat")
        throw new Failure(403, "FORBIDDEN", "请使用微信小程序登录");
      await beginAuthCommand(tx, req, "wechat_profile_sync");
      let openid: string | null = null;
      if (input.phone_code) {
        const vault = getVault();
        const { rows } = await tx.query<{
          subject_hash: Buffer;
          encrypted_subject: Buffer;
        }>(
          `SELECT subject_hash,encrypted_subject FROM user_identity_credentials
           WHERE user_id=$1 AND provider='wechat_openid' AND revoked_at IS NULL FOR SHARE`,
          [actor.user_id],
        );
        if (rows[0]) {
          openid = vault.open(rows[0].subject_hash, rows[0].encrypted_subject);
        }
      }
      return { ...actor, openid };
    });

    let verifiedPhone: string | null = null;
    let verifiedPhoneDetails: Awaited<
      ReturnType<WechatProvider["phoneDetails"]>
    > | null = null;
    if (input.phone_code) {
      if (!sessionInfo.openid) {
        throw new Failure(403, "FORBIDDEN", "请使用微信小程序登录");
      }
      const details = await this.wechat.phoneDetails(
        input.phone_code,
        sessionInfo.openid,
      );
      if (!/^\+[1-9]\d{1,14}$/.test(details.phone)) {
        throw new Failure(400, "PHONE_NOT_VERIFIED", "请重新授权验证手机号");
      }
      verifiedPhone = details.phone;
      verifiedPhoneDetails = details;
    }

    const data = await this.db.transaction(async (tx) => {
      const actor = await requireSession(tx, req);
      const userId = actor.user_id;
      await tx.query("SELECT 1 FROM user_profiles WHERE user_id=$1 FOR UPDATE", [userId]);
      if (verifiedPhone) {
        const credential = await tx.query(
          "SELECT 1 FROM user_identity_credentials WHERE user_id=$1 AND provider='wechat_openid' AND subject_hash=$2 AND revoked_at IS NULL FOR SHARE",
          [userId, getVault().hash("wechat_openid", sessionInfo.openid!)],
        );
        if (!credential.rowCount) throw new Failure(403, "FORBIDDEN", "微信登录身份已变更");
      }
      let phoneConflict = false;
      let phoneBound = false;

      if (verifiedPhone) {
        const vault = getVault();
        const { hash, encrypted } = vault.seal("phone", verifiedPhone);
        const alreadySelf = await tx.query(
          `SELECT 1 FROM user_identity_credentials
           WHERE user_id=$1 AND provider='phone' AND subject_hash=$2 AND revoked_at IS NULL`,
          [userId, hash],
        );
        if (alreadySelf.rowCount) {
          phoneBound = true;
          await tx.query(
            "UPDATE user_identity_credentials SET phone_masked=$3 WHERE user_id=$1 AND provider='phone' AND subject_hash=$2 AND revoked_at IS NULL AND phone_masked IS NULL",
            [userId, hash, maskPhoneNumber(verifiedPhone)],
          );
        } else {
          const inserted = await tx.query(
            `INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at,phone_masked)
             VALUES($1,'phone',$2,$3,clock_timestamp(),$4) ON CONFLICT DO NOTHING`,
            [userId, hash, encrypted, maskPhoneNumber(verifiedPhone)],
          );
          if (inserted.rowCount) {
            phoneBound = true;
            await tx.query(
              "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,'phone_bound',$2)",
              [userId, req.request_id],
            );
          } else {
            phoneConflict = true;
            await tx.query(
              "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,'phone_bind_conflict',$2)",
              [userId, req.request_id],
            );
          }
        }
      }

      const shouldComplete = phoneBound && !phoneConflict;
      const incomingName = input.full_name ?? input.nickname ?? null;
      const incomingAvatarSource = input.avatar_url
        ? (input.avatar_source ?? "third_party_wechat")
        : null;
      const wechatProfile: Record<string, unknown> = {};
      if (input.nickname != null) wechatProfile.nickname = input.nickname;
      if (input.full_name != null) wechatProfile.full_name = input.full_name;
      if (input.stage_name != null) wechatProfile.stage_name = input.stage_name;
      if (input.avatar_url) {
        wechatProfile.avatar_source = incomingAvatarSource;
        wechatProfile.avatar_media_type = input.avatar_url.startsWith("data:")
          ? "data_url"
          : "url";
        if (!input.avatar_url.startsWith("data:")) {
          wechatProfile.avatar_url = input.avatar_url;
        }
      }
      if (input.gender !== undefined) wechatProfile.gender = input.gender;
      if (input.country !== undefined) wechatProfile.country = input.country;
      if (input.province !== undefined) wechatProfile.province = input.province;
      if (input.city !== undefined) wechatProfile.city = input.city;
      if (input.language !== undefined) wechatProfile.language = input.language;
      if (verifiedPhone && verifiedPhoneDetails && phoneBound && !phoneConflict) {
        wechatProfile.phone_masked = maskPhoneNumber(verifiedPhone);
        wechatProfile.phone_country_code = verifiedPhoneDetails.countryCode;
        wechatProfile.phone_watermark_appid =
          verifiedPhoneDetails.watermark.appid;
        wechatProfile.phone_watermark_timestamp =
          verifiedPhoneDetails.watermark.timestamp;
        wechatProfile.phone_verified = true;
      }
      const { rows } = await tx.query<{
        full_name: string | null;
        nickname: string | null;
        stage_name: string | null;
        avatar_url: string | null;
        avatar_source: string | null;
        onboarding_completed: boolean;
      }>(
        `UPDATE user_profiles
         SET full_name = CASE WHEN $2::text IS NOT NULL THEN $2 ELSE full_name END,
             nickname = CASE WHEN $2::text IS NOT NULL THEN $2 ELSE nickname END,
             stage_name = CASE WHEN $3::text IS NOT NULL THEN $3 ELSE stage_name END,
             avatar_url = CASE WHEN $4::text IS NOT NULL THEN $4 ELSE avatar_url END,
             avatar_source = CASE WHEN $4::text IS NOT NULL THEN $5 ELSE avatar_source END,
             avatar_updated_at = CASE WHEN $4::text IS NOT NULL THEN clock_timestamp() ELSE avatar_updated_at END,
             onboarding_completed_at = CASE
               WHEN $6::boolean AND onboarding_completed_at IS NULL THEN clock_timestamp()
               ELSE onboarding_completed_at
             END,
             updated_at = clock_timestamp()
         WHERE user_id = $1
         RETURNING COALESCE(full_name, nickname) AS full_name,
                   COALESCE(full_name, nickname) AS nickname,
                   stage_name,
                   avatar_url,
                   avatar_source,
                   onboarding_completed_at IS NOT NULL AS onboarding_completed`,
        [
          userId,
          incomingName,
          input.stage_name ?? null,
          input.avatar_url ?? null,
          incomingAvatarSource,
          shouldComplete,
        ],
      );
      const current = rows[0];
      if (!current) throw missing();

      if (Object.keys(wechatProfile).length) {
        await tx.query(
          `UPDATE user_profiles
           SET wechat_profile = COALESCE(wechat_profile, '{}'::jsonb) || $2::jsonb,
               wechat_profile_updated_at = clock_timestamp(),
               updated_at = clock_timestamp()
           WHERE user_id = $1`,
          [userId, JSON.stringify(wechatProfile)],
        );
      }

      const phone = (await tx.query<{ phone_masked: string | null }>(
        "SELECT phone_masked FROM user_identity_credentials WHERE user_id=$1 AND provider='phone' AND revoked_at IS NULL",
        [userId],
      )).rows[0];
      await audit(tx, userId, req, "profile.wechat_synced");
      return {
        ...(includeExtended ? { full_name: current.full_name } : {}),
        nickname: current.nickname,
        ...(includeExtended ? { stage_name: current.stage_name } : {}),
        avatar_url: current.avatar_url,
        ...(includeExtended ? { avatar_source: current.avatar_source } : {}),
        phone_bound: Boolean(phone),
        phone_masked: phone?.phone_masked ?? null,
        ...(phoneConflict ? { phone_conflict: true } : {}),
        onboarding_completed: current.onboarding_completed,
      };
    });

    return wechatProfileSyncResult.parse({
      request_id: req.request_id,
      data,
    });
  }
  @Get("profile/professional")
  professional(@Req() req: ApiRequest, @Query("extended") extended?: string) {
    return owned(this.db, req, async (tx, user) => {
      const result = await load(tx, user, extended === "1");
      await audit(tx, user, req, "profile.read");
      return result;
    });
  }
  @Post("profile/professional")
  @HttpCode(200)
  updateWechat(
    @Req() req: ApiRequest,
    @Body() body: unknown,
    @Query("extended") extended?: string,
  ) {
    return this.edit(req, body, extended);
  }
  @Patch("profile/professional")
  edit(
    @Req() req: ApiRequest,
    @Body() body: unknown,
    @Query("extended") extended?: string,
  ) {
    const input = validated(editProfile, body);
    const includeExtended =
      extended === "1" ||
      input.full_name !== undefined ||
      input.avatar_url !== undefined ||
      input.avatar_source !== undefined;
    return owned(this.db, req, async (tx, user) => {
      const fingerprint = createHmac("sha256", key())
        .update(JSON.stringify([user, input]))
        .digest("hex");
      await executeCommand(tx, req, user, fingerprint, async () => {
        await update(tx, user, input);
        await audit(tx, user, req, "profile.edited");
        return true;
      });
      return load(tx, user, includeExtended);
    });
  }
  @Get("profile/preferences")
  preferences(@Req() req: ApiRequest) {
    return owned(this.db, req, settings);
  }
  @Post("profile/preferences")
  @HttpCode(200)
  savePreferences(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(defaults, body);
    return owned(this.db, req, async (tx, user) => {
      await executeCommand(tx, req, user, input, async () => {
        await tx.query(
          "UPDATE user_profiles SET currency=$2,timezone=$3,updated_at=clock_timestamp() WHERE user_id=$1",
          [user, input.currency, input.timezone],
        );
        await tx.query(
          `INSERT INTO user_privacy_preferences(user_id,week_start,schedule_status,date_display) VALUES($1,$2,$3,$4)
     ON CONFLICT(user_id) DO UPDATE SET week_start=excluded.week_start,schedule_status=excluded.schedule_status,date_display=excluded.date_display,updated_at=clock_timestamp()`,
          [user, input.week_start, input.schedule_status, input.date_display],
        );
        await audit(tx, user, req, "preferences.edited");
        return true;
      });
      return settings(tx, user);
    });
  }
  @Get("privacy/requests")
  async list(@Req() req: ApiRequest) {
    return privacyList.parse(
      await owned(this.db, req, async (tx, user) => {
        const { rows } = await tx.query(
          requests + " ORDER BY created_at DESC",
          [user],
        );
        await audit(tx, user, req, "privacy.read");
        return rows.map((r) => ({
          ...r,
          created_at: r.created_at.toISOString(),
        }));
      }),
    );
  }
  @Post("privacy/requests")
  @HttpCode(200)
  createRequest(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(privacyInput, body);
    return owned(this.db, req, async (tx, user) => {
      const id = await executeCommand(tx, req, user, input, async () => {
        const { rows } = await tx.query(
          "INSERT INTO privacy_requests(user_id,kind) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id",
          [user, input.kind],
        );
        if (!rows.length)
          throw new Failure(409, "REQUEST_PENDING", "已有申请处理中");
        await audit(tx, user, req, "privacy." + input.kind + ".requested");
        return rows[0].id;
      });
      const row = (await tx.query(requests + " AND id=$2", [user, id])).rows[0];
      return privacyResult.shape.data.parse({
        ...row,
        created_at: row.created_at.toISOString(),
      });
    });
  }
  @Post("privacy/requests/:id/cancel")
  @HttpCode(200)
  cancelRequest(@Req() req: ApiRequest, @Param("id") rawId: string) {
    const id = validated(z.uuid(), rawId);
    return owned(this.db, req, async (tx, user) => {
      const { rows } = await tx.query<{
        id: string;
        kind: "export" | "deletion";
        status: string;
        cooling_until: Date | null;
        expired: boolean;
      }>(
        `SELECT id,kind,status,cooling_until,
                (cooling_until IS NOT NULL AND cooling_until <= clock_timestamp()) AS expired
         FROM privacy_requests
         WHERE id=$1 AND user_id=$2
         FOR UPDATE`,
        [id, user],
      );
      const row = rows[0];
      if (!row) throw missing();
      const inCoolingDeletion =
        row.kind === "deletion" && row.status === "approved";
      if (row.status !== "pending" && !inCoolingDeletion) {
        throw new Failure(409, "REQUEST_NOT_CANCELLABLE", "当前状态不可撤回");
      }
      if (inCoolingDeletion && row.expired) {
        throw new Failure(
          409,
          "COOLING_EXPIRED",
          "冷静期已结束，无法撤回注销申请",
        );
      }
      const updated = (
        await tx.query<{
          id: string;
          kind: "export" | "deletion";
          status: string;
          created_at: Date;
        }>(
          `UPDATE privacy_requests
           SET status='cancelled',cooling_until=NULL,updated_at=clock_timestamp()
           WHERE id=$1 AND user_id=$2
           RETURNING id,kind,status,created_at`,
          [id, user],
        )
      ).rows[0];
      await audit(tx, user, req, "privacy." + row.kind + ".cancelled");
      return privacyResult.shape.data.parse({
        ...updated,
        created_at: updated.created_at.toISOString(),
      });
    });
  }
}
