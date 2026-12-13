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
  Patch,
  Post,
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
  type EditProfile,
} from "@cundangqi/contracts";
import { Database } from "./db";
import { validated } from "./auth-common";
import { type ApiRequest, Failure } from "./http";
import { owned, missing } from "./business";
import { executeCommand } from "./commands";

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
async function load(tx: PoolClient, user: string) {
  const { rows } = await tx.query(
    `SELECT p.nickname,p.stage_name,p.currency,p.timezone,p.profession,
 a.roles,a.encrypted_contact,b.encrypted_body
 FROM user_profiles p LEFT JOIN user_professional_profiles a ON a.user_id=p.user_id
 LEFT JOIN user_body_profiles b ON b.user_id=p.user_id WHERE p.user_id=$1`,
    [user],
  );
  if (!rows[0]) throw missing();
  const { roles, profession, encrypted_contact, encrypted_body, ...rest } =
    rows[0];
  return profileDetails.shape.data.parse({
    ...rest,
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
  await tx.query("SELECT 1 FROM user_profiles WHERE user_id=$1 FOR UPDATE", [
    user,
  ]);
  const current = await load(tx, user);
  const next = { ...current, ...input };
  await tx.query(
    `UPDATE user_profiles SET nickname=$2,stage_name=$3,currency=$4,timezone=$5,profession=$6,updated_at=clock_timestamp()
 WHERE user_id=$1`,
    [
      user,
      next.nickname,
      next.stage_name,
      next.currency,
      next.timezone,
      next.roles[0] ?? null,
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
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get("profile/professional")
  professional(@Req() req: ApiRequest) {
    return owned(this.db, req, async (tx, user) => {
      const result = await load(tx, user);
      await audit(tx, user, req, "profile.read");
      return result;
    });
  }
  @Post("profile/professional")
  @HttpCode(200)
  updateWechat(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.edit(req, body);
  }
  @Patch("profile/professional")
  edit(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(editProfile, body);
    return owned(this.db, req, async (tx, user) => {
      const fingerprint = createHmac("sha256", key())
        .update(JSON.stringify([user, input]))
        .digest("hex");
      await executeCommand(tx, req, user, fingerprint, async () => {
        await update(tx, user, input);
        await audit(tx, user, req, "profile.edited");
        return true;
      });
      return load(tx, user);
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
}
