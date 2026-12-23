import { z } from "zod";
import { success } from "./envelope";
const short = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !s.includes("\0"));
export const roleNames = {
  streamer: "主播",
  host: "主持",
  actor: "演员 / 艺人",
  model: "平面模特",
  creator: "自媒体",
} as const;
export const profileRoles = z
  .array(z.enum(["streamer", "host", "actor", "model", "creator"]))
  .max(5)
  .refine((r) => r.length === new Set(r).size);

const zone = z.enum(["Asia/Shanghai", "Asia/Tokyo", "UTC"]);
export const avatarSource = z.enum([
  "third_party_wechat",
  "third_party_google",
  "third_party_apple",
  "third_party_qq",
  "third_party_x",
  "third_party_douyin",
  "third_party_bilibili",
  "third_party_tiktok",
  "user_upload",
]);
const base = {
  full_name: short(80).min(1).nullable().optional(),
  nickname: short(80).min(1).nullable(),
  stage_name: short(100).nullable(),
  currency: z.enum(["CNY", "USD", "HKD"]),
  timezone: zone,
  roles: profileRoles,
};
const avatarUrl = z
  .string()
  .max(87500)
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/)
  .nullable();
export const uploadAvatarUrl = avatarUrl;
export const clientAvatarSource = z.enum(["third_party_wechat", "user_upload"]);
const storedAvatarUrl = z
  .union([
    z
      .string()
      .max(87500)
      .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/),
    z
      .string()
      .max(2048)
      .regex(/^https:\/\/\S+$/),
  ])
  .nullable();
const measure = z
  .string()
  .regex(/^(?:[1-9]\d{0,2})(?:\.\d{1,2})?$/)
  .nullable();
export const bodyProfile = z.strictObject({
  height: measure,
  weight: measure,
  shoe: measure,
  bust: measure,
  waist: measure,
  hips: measure,
  clothing: z.enum(["XS", "S", "M", "L"]).nullable(),
  styling: short(500),
  skills: short(500),
});
export const profileContacts = z.strictObject({
  phone: short(40).refine(
    (value) => !value || (/^\+?[\d -]+$/.test(value) && /\d/.test(value)),
  ),
  email: z.union([z.email().max(254), z.literal("")]),
});
export const profileDetails = success(
  z.strictObject({
    ...base,
    avatar_url: storedAvatarUrl.optional(),
    avatar_source: avatarSource.nullable().optional(),
    phone_masked: short(32).nullable().optional(),
    contact: profileContacts,
    body: bodyProfile.nullable(),
  }),
);
export const editProfile = z
  .strictObject({
    ...base,
    avatar_url: avatarUrl,
    avatar_source: clientAvatarSource,
    contact: profileContacts,
    body: bodyProfile.nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0);
export const wechatProfileSyncInput = z.strictObject({
  full_name: short(80).min(1).nullable().optional(),
  nickname: short(80).min(1).nullable().optional(),
  stage_name: short(100).min(1).nullable().optional(),
  avatar_url: avatarUrl.optional(),
  avatar_source: clientAvatarSource.optional(),
  phone_code: z.string().min(1).max(512).regex(/^\S+$/).nullable().optional(),
  gender: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  country: short(80).optional(),
  province: short(80).optional(),
  city: short(80).optional(),
  language: short(32).optional(),
}).refine((value) =>
  Boolean(
    value.full_name ||
      value.nickname ||
      value.stage_name ||
      value.avatar_url ||
      value.phone_code ||
      value.gender !== undefined ||
      value.country ||
      value.province ||
      value.city ||
      value.language,
  ),
);
export const wechatProfileSyncResult = success(
  z.strictObject({
    full_name: z.string().nullable().optional(),
    nickname: z.string().nullable(),
    stage_name: z.string().nullable().optional(),
    avatar_url: z.string().nullable(),
    avatar_source: avatarSource.nullable().optional(),
    phone_bound: z.boolean(),
    phone_masked: z.string().nullable(),
    phone_conflict: z.boolean().optional(),
    onboarding_completed: z.boolean(),
  }),
);
export const defaults = z.strictObject({
  currency: base.currency,
  timezone: zone,
  week_start: z.union([z.literal(0), z.literal(1)]),
  schedule_status: z.enum(["pending", "confirmed", "available"]),
  date_display: z.enum(["YYYY-MM-DD", "MM月DD日", "YYYY/MM/DD"]),
});
export const defaultResult = success(defaults);
export const privacyInput = z.strictObject({
  kind: z.enum(["deletion", "export"]),
});
const privacyRequest = privacyInput.extend({
  id: z.uuid(),
  status: z.enum(["pending", "approved", "rejected", "cancelled", "completed"]),
  created_at: z.iso.datetime(),
});
export const privacyResult = success(privacyRequest);
export const privacyList = success(z.array(privacyRequest));
export const personalExportGrant = success(
  z.strictObject({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    expires_at: z.iso.datetime(),
  }),
);
export type EditProfile = z.infer<typeof editProfile>;
export type Defaults = z.infer<typeof defaults>;
