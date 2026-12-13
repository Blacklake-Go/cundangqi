import { z } from "zod";
import { success } from "./envelope";
import { instant } from "./instant";

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !s.includes("\0"));
const name = text(160).min(1);
const contact = text(120);
const phone = text(100);
const notes = text(5000);
const amount = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/)
  .nullable();
const currency = z.enum(["CNY", "USD", "HKD"]);
const timestamp = z.iso.datetime();
const due = instant.nullable();
const status = z.enum(["active", "archived"]);
const stage = z.enum(["initial_contact", "negotiating", "deposit_pending"]);
const stageOut = z.enum([...stage.options, "converted"]);
const method = z.enum(["wechat", "phone", "offline"]);
const page = (max: number) =>
  z
    .union([z.number(), z.string().regex(/^[1-9]\d*$/)])
    .pipe(z.coerce.number<string | number>().int().min(1).max(max));
const paging = {
  q: text(160).optional(),
  page: page(1000000).optional(),
  page_size: page(100).optional(),
};
const count = z.number().int().nonnegative();
const pageInfo = { page: count, page_size: count, total: count };
const changed = (v: object) => Object.keys(v).length > 0;
export const emptyCommand = z.strictObject({});
export const clientListQuery = z.strictObject({
  ...paging,
  status: status.optional(),
});
const fields = z.strictObject({
  name,
  contact,
  phone: phone.refine((s) => !s || (/^[+\d() -]+$/.test(s) && /\d/.test(s))),
  wechat: text(120),
  email: z.union([z.email().max(254), z.literal("")]),
  notes,
});
export const clientCreateInput = fields.partial().required({ name: true });
export const clientUpdateInput = fields.partial().refine(changed);
const clientCard = z.strictObject({
  id: z.uuid(),
  name,
  contact,
  phone,
  status,
  collaboration_count: count,
  last_cooperation_at: timestamp.nullable(),
  created_at: timestamp,
  updated_at: timestamp,
});
export const clientList = success(
  z.strictObject({
    ...pageInfo,
    items: z.array(clientCard),
    active_count: count,
    archived_count: count,
  }),
);
const history = z.strictObject({
  schedule_id: z.uuid(),
  title: z.string(),
  start_at: timestamp,
  end_at: timestamp,
  status: z.enum(["confirmed", "pending", "completed", "cancelled"]),
  currency,
  quote_amount: amount,
});
export const clientResult = success(
  clientCard.extend({
    ...fields.shape,
    history: z.array(history),
    quotes: z.array(
      z.strictObject({
        currency,
        quote_amount: z
          .string()
          .regex(/^(?:0|[1-9]\d*)\.\d{2}$/)
          .nullable(),
        received: z.string().regex(/^\d+\.\d{2}$/),
        outstanding: z.string().regex(/^\d+\.\d{2}$/).nullable(),
      }),
    ),
  }),
);

const leadFields = z.strictObject({
  client_id: z.uuid().nullable(),
  client_name: name,
  content: text(200).min(1),
  stage,
  quote_amount: amount,
  currency,
  contact,
  phone,
  next_followup_at: due,
  notes,
});
export const followupCreateInput = leadFields
  .partial()
  .required({ client_name: true, content: true });
export const followupUpdateInput = leadFields.partial().refine(changed);
export const followupListQuery = z.strictObject({
  ...paging,
  stage: z.enum(["all", ...stageOut.options]).optional(),
});
export const followupLogInput = z.strictObject({
  method,
  summary: text(2000).min(1),
  stage_after: stage,
  next_followup_at: due.optional(),
});
const leadCard = z.strictObject({
  id: z.uuid(),
  client_id: z.uuid().nullable(),
  client_name: name,
  content: text(200),
  stage: stageOut,
  quote_amount: amount,
  currency,
  contact,
  phone,
  next_followup_at: timestamp.nullable(),
  created_at: timestamp,
  updated_at: timestamp,
  last_followup_at: timestamp.nullable(),
  log_count: count,
});
export const followupList = success(
  z.strictObject({ ...pageInfo, items: z.array(leadCard) }),
);
export const followupResult = success(
  leadCard.extend({
    notes,
    logs: z.array(
      followupLogInput.extend({
        id: z.uuid(),
        method: z.enum(["created", ...method.options]),
        summary: text(2000),
        created_at: timestamp,
        next_followup_at: timestamp.nullable(),
      }),
    ),
  }),
);
export const followupDeleted = success(
  z.strictObject({ deleted: z.literal(true) }),
);
export const followupDraft = success(
  z.strictObject({
    draft_id: z.uuid(),
    followup_id: z.uuid(),
    fields: z.strictObject({
      title: text(200),
      client_id: z.uuid().nullable(),
      client_name: name,
      category: text(60),
      quote_amount: amount,
      currency,
      contact,
      phone,
      next_followup_at: timestamp.nullable(),
      notes,
    }),
  }),
);

export type ClientCreateInput = z.infer<typeof clientCreateInput>;
export type ClientUpdateInput = z.infer<typeof clientUpdateInput>;
export type ClientListQuery = z.infer<typeof clientListQuery>;
export type FollowupCreateInput = z.infer<typeof followupCreateInput>;
export type FollowupUpdateInput = z.infer<typeof followupUpdateInput>;
export type FollowupListQuery = z.infer<typeof followupListQuery>;
export type FollowupLogInput = z.infer<typeof followupLogInput>;
export type ClientResult = z.infer<typeof clientResult>;
export type ClientList = z.infer<typeof clientList>;
export type FollowupResult = z.infer<typeof followupResult>;
export type FollowupList = z.infer<typeof followupList>;
export type FollowupDraft = z.infer<typeof followupDraft>;
