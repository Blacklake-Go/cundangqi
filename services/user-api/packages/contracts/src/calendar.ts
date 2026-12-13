import { colorToken } from "./categories";
import { z } from "zod";
import { civilDate, instant } from "./instant";
import { success } from "./envelope";

export const calendarQuery = z.strictObject({ date: civilDate });
const interval = z.strictObject({
  id: z.uuid(),
  start_at: instant,
  end_at: instant,
});
const calendarDay = z.strictObject({
  work_seconds: z.number().nonnegative(),
  available_seconds: z.number().nonnegative(),
  date: civilDate,
  schedules: z.array(
    interval.extend({
      title: z.string(),
      color: colorToken,
      category: z.string(),
      location: z.string().nullable(),
      client_name: z.string().nullable(),
      status: z.enum(["pending", "confirmed", "completed"]),
      quote_amount: z.string().nullable(),
      currency: z.string(),
    }),
  ),
  todos: z.array(
    z.strictObject({
      id: z.uuid(),
      title: z.string(),
      due_at: instant,
      color: colorToken,
      category: z.enum(["notice", "work", "life"]),
      status: z.enum(["todo", "done"]),
      priority: z.enum(["high", "medium", "normal"]),
    }),
  ),
  availabilities: z.array(interval.extend({ notes: z.string() })),
  vacations: z.array(interval.extend({ notes: z.string() })),
});
export const calendarResult = success(
  z.strictObject({
    from: instant,
    to: instant,
    timezone: z.string(),
    week_start: z.union([z.literal(0), z.literal(1)]),
    days: z.array(calendarDay).min(1).max(31),
  }),
);
export type CalendarDay = z.infer<typeof calendarDay>;
