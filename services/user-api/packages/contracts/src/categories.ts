import { z } from "zod";
import { success } from "./envelope";
export const colorToken = z.enum(["primary", "success", "warning", "danger"]);
export const categoryColors = z.strictObject({
  perform: colorToken,
  live: colorToken,
  host: colorToken,
  shoot: colorToken,
  notice: colorToken,
  work: colorToken,
  life: colorToken,
  urgent: colorToken,
});
export const defaultColors: CategoryColors = {
  perform: "primary",
  live: "success",
  host: "warning",
  shoot: "danger",
  notice: "primary",
  work: "warning",
  life: "success",
  urgent: "danger",
};
const name = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((s) => [...s].every((c) => c.charCodeAt(0) >= 32));
const row = z.strictObject({
  id: z.string().min(1).max(80),
  name,
  enabled: z.boolean(),
});
const list = z
  .array(row.extend({ id: row.shape.id.nullable() }))
  .refine((rows) => new Set(rows.map((r) => r.name)).size === rows.length);
const common = { revision: z.uuid().nullable(), color: categoryColors };
export const saveCategories = z.strictObject({
  ...common,
  income: list,
  expense: list,
});
export const categoryResult = success(
  z.strictObject({
    ...common,
    income: z.array(row),
    expense: z.array(row),
    history: z.array(z.string()),
  }),
);
export type CategoryColors = z.infer<typeof categoryColors>;
export type CategoryInput = z.infer<typeof saveCategories>;
export function scheduleTone(category: string, c = defaultColors) {
  if (/直播|专场/.test(category)) return c.live;
  if (/主持|活动/.test(category)) return c.host;
  if (/平面|拍摄/.test(category)) return c.shoot;
  return c.perform;
}
export function todoTone(
  category: "notice" | "work" | "life",
  priority: string,
  c = defaultColors,
) {
  return priority === "high" ? c.urgent : c[category];
}
