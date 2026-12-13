export const SCHEDULE_STATUSES = [
  "confirmed",
  "pending",
  "cancelled",
  "completed",
] as const;
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];

export interface ConflictCandidate {
  id: string;
  title: string;
  status: ScheduleStatus;
  startAt: string;
  endAt: string;
  locationName: string | null;
  overlapMinutes: number;
  gapMinutes: number;
}

export interface ConflictCheckResult {
  overlaps: ConflictCandidate[];
  nearby: ConflictCandidate[];
  context: {
    before: ConflictCandidate[];
    conflicts: ConflictCandidate[];
    after: ConflictCandidate[];
  };
  nearbyThresholdMinutes: number | null;
}

export type TaskStatus = "todo" | "done" | "cancelled";

import { z } from "zod";
import { success } from "./envelope";
import { instant, civilDate } from "./instant";
const text = (n: number) =>
  z
    .string()
    .trim()
    .max(n)
    .refine((v) => !v.includes("\0"));
const money = z.string().regex(/^(0|[1-9]\d{0,15})(\.\d{1,2})?$/);
const pricing = z.strictObject({
  mode: z.enum(["hourly", "daily", "per_event"]),
  unit_price: money,
  quantity: z
    .string()
    .regex(/^(0|[1-9]\d{0,8})(\.\d{1,3})?$/)
    .refine((v) => /[1-9]/.test(v)),
});
const page = z.coerce.number<string | number>().int().min(1).max(1000000);
const paging = { page: page.optional(), page_size: page.max(100).optional() };
const state = z.enum(SCHEDULE_STATUSES);
const range = { start_at: instant, end_at: instant };
const bounds = { from: instant.optional(), to: instant.optional() };
export const scheduleListQuery = z.strictObject({
  ...bounds,
  ...paging,
  status: state.optional(),
  q: text(200).optional(),
});
const fields = z.strictObject({
  ...range,
  title: text(200).min(1),
  category: text(60).min(1),
  status: state,
  client_id: z.uuid().nullable(),
  client_name: text(160).nullable(),
  location: text(500).nullable(),
  work_description: text(5000).nullable(),
  notes: text(5000).nullable(),
  pricing: pricing.nullable(),
  currency: z.enum(["CNY", "USD", "HKD"]),
  deposit: money.nullable(),
  balance: money.nullable(),
  settlement_due: civilDate.nullable(),
  reminder: z.enum(["2h", "1d", "none"]).nullable(),
});
const privateFields = { contact: text(120), phone: text(100) };
const command = fields.extend(privateFields).partial();
export const createSchedule = command
  .required({
    title: true,
    category: true,
    status: true,
    start_at: true,
    end_at: true,
  })
  .extend({
    draft_id: z.uuid().optional(),
    source: z.enum(["quick", "manual", "followup"]).optional(),
  });
export const editSchedule = command.refine((v) => Object.keys(v).length > 0);
export const scheduleRecord = fields.extend({
  id: z.uuid(),
  source: z.enum(["quick", "manual", "followup"]),
  quote_amount: money.nullable(),
  draft_id: z.uuid().nullable(),
});
export const scheduleResult = success(scheduleRecord.extend(privateFields));
const pagination = {
  total: z.number().int().nonnegative(),
  page: z.number().int(),
  page_size: z.number().int(),
};
export const scheduleList = success(
  z.strictObject({
    ...pagination,
    items: z.array(scheduleRecord),
    quotes: z.array(
      z.strictObject({
        currency: z.string(),
        amount: z.string().regex(/^\d+\.\d{2}$/),
      }),
    ),
  }),
);
export const scheduleHistory = success(
  z.array(z.strictObject({ status: state, ...range, created_at: instant })),
);
export const conflictInput = z.strictObject({
  ...range,
  exclude_id: z.uuid().optional(),
});
const slot = z.strictObject({ id: z.uuid(), ...range, notes: text(5000) });
export const slotInput = z.strictObject({
  ...range,
  notes: text(5000).optional(),
});
export const editSlot = slotInput
  .partial()
  .refine((v) => Object.keys(v).length > 0);
export const slotListQuery = z.strictObject({ ...bounds, ...paging });
export const slotResult = success(slot);
export const slotList = success(
  z.strictObject({ ...pagination, items: z.array(slot) }),
);
export const slotRemoved = success(
  z.strictObject({ deleted: z.literal(true) }),
);
const hit = z.strictObject({
  id: z.uuid(),
  title: text(200),
  status: state,
  startAt: instant,
  endAt: instant,
  locationName: text(500).nullable(),
  overlapMinutes: z.number(),
  gapMinutes: z.number(),
});
export const conflictResult = success(
  z.strictObject({
    relatedTodos: z.array(
      z.strictObject({ id: z.uuid(), title: z.string(), due_at: instant }),
    ),
    overlaps: z.array(hit),
    nearby: z.array(hit),
    context: z.strictObject({
      before: z.array(hit),
      after: z.array(hit),
      conflicts: z.array(hit),
    }),
    nearbyThresholdMinutes: z.number().nullable(),
    vacations: z.array(slot),
    availabilities: z.array(slot),
  }),
);
export type Schedule = z.infer<typeof scheduleRecord>;
export type ScheduleListQuery = z.infer<typeof scheduleListQuery>;
export type NewSchedule = z.infer<typeof createSchedule>;
export type EditSchedule = z.infer<typeof editSchedule>;
export type SlotInput = z.infer<typeof slotInput>;
export type SlotQuery = z.infer<typeof slotListQuery>;

export const quoteInput = z.strictObject({
  currency: fields.shape.currency,
  pricing,
});
export const quoteResult = success(
  z.strictObject({ currency: fields.shape.currency, amount: money }),
);
export type QuoteInput = z.infer<typeof quoteInput>;
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const availableRange = z.strictObject({
  from_date: civilDate,
  to_date: civilDate,
  start_time: hhmm,
  end_time: z.union([hhmm, z.literal("24:00")]),
  notes: text(5000).optional(),
});
export const rangeCreated = success(
  z.strictObject({ items: z.array(slot).min(1).max(366) }),
);
export type AvailableRange = z.infer<typeof availableRange>;

export const conflictOverview = success(
  z.strictObject({
    overlaps: z.array(hit),
    nearby: z.array(hit),
    nearbyThresholdMinutes: z.number().nullable(),
  }),
);
