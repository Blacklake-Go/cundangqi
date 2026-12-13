import { instant } from "./instant";
import { z } from "zod";
import { success } from "./envelope";

const category = z.enum(["notice", "work", "life"]);
const priority = z.enum(["high", "medium", "normal"]);
const reminder = z.enum(["30m", "1h", "09:00", "none"]);
const state = z.enum(["pending", "done", "overdue"]);
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !s.includes("\0"));
const editable = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .refine((s) => !s.includes("\0")),
  category,
  priority,
  due_at: instant.nullable(),
  reminder,
  note: text(5000),
  schedule_id: z.uuid().nullable(),
  client_id: z.uuid().nullable(),
  followup_id: z.uuid().nullable(),
});
export const todoCreateInput = editable
  .partial()
  .required({ title: true })
  .refine((x) => !x.reminder || x.reminder === "none" || !!x.due_at);
export const todoUpdateInput = editable
  .partial()
  .refine((x) => Object.keys(x).length > 0);
export const todoCompleteInput = z.strictObject({ completed: z.boolean() });
export const todoBulkInput = z.strictObject({
  ids: z
    .array(z.uuid())
    .min(1)
    .max(100)
    .refine(
      (ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length,
    ),
});
export const todoDeleteInput = z.strictObject({});
const pageNumber = (max: number) =>
  z
    .union([z.number(), z.string().regex(/^[1-9]\d*$/)])
    .pipe(z.coerce.number<string | number>().int().min(1).max(max))
    .optional();
export const todoListQuery = z.strictObject({
  q: text(240).optional(),
  date: z.iso
    .date()
    .refine((value) => !value.startsWith("0000"))
    .optional(),
  state: z.enum(["all", ...state.options]).optional(),
  category: category.optional(),
  priority: priority.optional(),
  sort: z.enum(["due_asc", "due_desc", "created_desc"]).optional(),
  page: pageNumber(1000000),
  page_size: pageNumber(100),
});
export const todo = editable.extend({
  id: z.uuid(),
  status: z.enum(["todo", "done"]),
  state,
  remind_at: z.iso.datetime().nullable(),
  schedule_title: z.string().nullable(),
  client_name: z.string().nullable(),
  completed_at: z.iso.datetime().nullable(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
});
export const todoResult = success(todo);
export const todoList = success(
  z.strictObject({
    items: z.array(todo),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    page_size: z.number().int().positive(),
    done_count: z.number().int().nonnegative(),
    overdue_count: z.number().int().nonnegative(),
  }),
);
export const todoBulkResult = success(
  z.strictObject({ updated: z.number().int().nonnegative() }),
);
export const todoDeleted = success(
  z.strictObject({ deleted: z.literal(true) }),
);
export type Todo = z.infer<typeof todo>;
export type TodoCreateInput = z.infer<typeof todoCreateInput>;
export type TodoUpdateInput = z.infer<typeof todoUpdateInput>;
export type TodoListQuery = z.infer<typeof todoListQuery>;
