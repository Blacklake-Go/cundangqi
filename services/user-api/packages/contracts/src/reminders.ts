import { z } from "zod";
import { success } from "./envelope";
export const reminderSettings = z.strictObject({
  schedule: z.boolean(),
  todo: z.boolean(),
  collection: z.boolean(),
  settlement: z.boolean(),
});
export const reminderPreferences = success(reminderSettings);
export const reminderList = success(
  z.strictObject({
    settings: reminderSettings,
    unread: z.number().int().nonnegative(),
    items: z.array(
      z.strictObject({
        id: z.uuid(),
        source_id: z.uuid(),
        kind: z.enum([
          "schedule",
          "todo",
          "followup",
          "collection",
          "settlement",
        ]),
        title: z.string(),
        at: z.iso.datetime(),
        due_at: z.iso.datetime(),
        read: z.boolean(),
        location: z.string().nullable(),
        amount: z.string().nullable(),
        currency: z.enum(["CNY", "USD", "HKD"]).nullable(),
      }),
    ),
  }),
);
export type ReminderSettings = z.infer<typeof reminderSettings>;
export type Reminder = z.infer<typeof reminderList>["data"]["items"][number];
