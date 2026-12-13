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
const base = {
  nickname: short(80).min(1).nullable(),
  stage_name: short(100).nullable(),
  currency: z.enum(["CNY", "USD", "HKD"]),
  timezone: zone,
  roles: profileRoles,
};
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
    contact: profileContacts,
    body: bodyProfile.nullable(),
  }),
);
export const editProfile = z
  .strictObject({
    ...base,
    contact: profileContacts,
    body: bodyProfile.nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0);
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
export type EditProfile = z.infer<typeof editProfile>;
export type Defaults = z.infer<typeof defaults>;
