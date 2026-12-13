import { z } from "zod";
import { success } from "./envelope";
import { instant, civilDate } from "./instant";

export const currencies = ["CNY", "USD", "HKD"] as const;
export const incomeCategories = [
  "尾款结算",
  "合作定金",
  "通告全款",
  "直播坑位/佣金",
  "肖像/版权费",
] as const;
export const expenseCategories = [
  "交通差旅",
  "妆造服装",
  "设备器材",
  "助理/团队分成",
  "商务招待",
] as const;
export const stageNames = {
  deposit: "定金",
  installment: "分期款",
  final: "尾款",
  other: "其他收款",
} as const;
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !value.includes("\0"));
const amount = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/)
  .refine((v) => /[1-9]/.test(v));
const total = z.string().regex(/^-?\d+\.\d{2}$/);
const currency = z.enum(currencies);
const method = z.enum([
  "bank",
  "wechat",
  "alipay",
  "platform",
  "credit_card",
  "agency",
]);
const stage = z.enum(["deposit", "installment", "final", "other"]);
const common = { amount, currency, notes: text(5000).optional() };
export const paymentInput = z.strictObject({
  ...common,
  stage,
  paid_on: civilDate,
  method: z.enum(["bank", "wechat", "alipay", "platform"]),
});
export const reverseInput = z.strictObject({ reason: text(500).min(1) });
const cash = {
  ...common,
  title: text(240).min(1),
  category: text(60).min(1),
  schedule_id: z.uuid().nullable().optional(),
  occurred_on: civilDate,
};
export const incomeInput = z.strictObject({
  ...cash,
  method: z.enum(["bank", "wechat", "alipay", "agency"]),
});
export const expenseInput = z.strictObject({
  ...cash,
  method: z.enum(["bank", "wechat", "alipay", "credit_card"]),
});
const id = z.uuid();
const kind = z.enum(["income", "expense"]);
const recorded = {
  id,
  amount: total,
  currency,
  title: z.string(),
  category: z.string(),
  method,
  notes: z.string(),
  created_at: instant,
  reversed_at: instant.nullable(),
  reversal_reason: z.string().nullable(),
};
const receipt = z.strictObject({
  ...recorded,
  schedule_id: id,
  schedule_title: z.string(),
  client_name: z.string().nullable(),
  transaction_id: id,
  paid_on: civilDate,
  stage,
});
export const paymentResult = success(receipt);
export const paymentList = success(z.array(receipt));
const transaction = z.strictObject({
  ...recorded,
  schedule_id: id.nullable(),
  schedule_title: z.string().nullable(),
  payment_id: id.nullable(),
  kind,
  occurred_on: civilDate,
  stage: stage.nullable(),
});
export const transactionResult = success(transaction);
const settlement = z.strictObject({
  schedule_id: id,
  title: z.string(),
  category: z.string(),
  client_id: id.nullable(),
  client_name: z.string().nullable(),
  start_at: instant,
  end_at: instant,
  location: z.string().nullable(),
  schedule_status: z.enum(["confirmed", "pending", "cancelled", "completed"]),
  currency,
  quote_amount: total.nullable(),
  receivable: total.nullable(),
  received: total,
  approved_adjustment: total,
  outstanding: total.nullable(),
  deposit_received: total,
  instalment_received: total,
  final_received: total,
  pending_adjustments: z.number().int().nonnegative(),
  deposit: total.nullable(),
  balance: total.nullable(),
  settlement_due: civilDate.nullable(),
  progress_percent: z.string().nullable(),
  status: z.enum([
    "unpriced",
    "unpaid",
    "partial",
    "overdue",
    "paid",
    "cancelled",
  ]),
});
export const settlementResult = success(
  settlement.extend({ payments: z.array(receipt) }),
);
const filters = {
  from: civilDate,
  to: civilDate,
  currency: currency.optional(),
};
const page = (max: number) =>
  z.coerce.number<string | number>().int().min(1).max(max).optional();
export const summaryQuery = z.strictObject({
  ...filters,
  page: page(1000000),
  page_size: page(100),
});
export const ledgerQuery = summaryQuery.extend({
  kind: kind.optional(),
  category: text(60).min(1).optional(),
  schedule_id: id.optional(),
});
const totals = z.strictObject({
  currency,
  income: total,
  expense: total,
  net: total,
  quote: total,
  received: total,
  outstanding: total,
  income_count: z.number().int(),
  expense_count: z.number().int(),
});
const result = {
  from: civilDate,
  to: civilDate,
  total: z.number().int(),
  page: z.number().int(),
  page_size: z.number().int(),
  totals: z.array(totals),
};
export const financialSummary = success(
  z.strictObject({
    ...result,
    pending_payers: z.number().int().nonnegative(),
    items: z.array(settlement),
  }),
);
export const transactionList = success(
  z.strictObject({ ...result, items: z.array(transaction) }),
);
export type PaymentInput = z.infer<typeof paymentInput>;
export type IncomeInput = z.infer<typeof incomeInput>;
export type ExpenseInput = z.infer<typeof expenseInput>;
export type LedgerQuery = z.infer<typeof ledgerQuery>;
export type SummaryQuery = z.infer<typeof summaryQuery>;
export type Settlement = z.infer<typeof settlement>;
export type Receipt = z.infer<typeof receipt>;
export type LedgerEntry = z.infer<typeof transaction>;
export type FinancialTotal = z.infer<typeof totals>;

export const monthQuery = z.strictObject({
  month: z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/),
  currency: currency.optional(),
});
export type MonthQuery = z.infer<typeof monthQuery>;
const percent = z.string().regex(/^\d+(\.\d+)?$/);
const categoryPart = z.strictObject({
  kind,
  currency,
  category: z.string(),
  count: z.number().int(),
  amount: total,
  percent,
});
export const categoryReport = success(
  z.strictObject({
    month: monthQuery.shape.month,
    items: z.array(categoryPart),
    totals: z.array(
      z.strictObject({
        kind,
        currency,
        amount: total,
        categories: z.number().int(),
      }),
    ),
  }),
);
export const monthlyReport = success(
  z.strictObject({
    month: monthQuery.shape.month,
    totals: z.array(totals),
    items: z.array(categoryPart),
    trend: z.array(
      z.strictObject({
        month: monthQuery.shape.month,
        currency,
        amount: total,
        thousands: z.string(),
        percent,
      }),
    ),
  }),
);
export const exportInput = ledgerQuery
  .omit({ page: true, page_size: true })
  .extend({ format: z.enum(["csv", "xlsx"]) });
export const exportStatus = success(
  z.strictObject({
    id: z.uuid(),
    format: z.enum(["csv", "xlsx"]),
    status: z.enum(["pending", "ready", "failed", "expired"]),
    expires_at: instant.nullable(),
    rows: z.number().int().nonnegative().nullable(),
  }),
);
export type ExportInput = z.infer<typeof exportInput>;
const differenceReason = z.enum([
  "tax",
  "commission",
  "overtime",
  "instalment",
]);
export const confirmStatement = monthQuery.extend({
  payer_id: id,
  currency,
  version: z.string().regex(/^[0-9a-f]{64}$/),
});
export const declareDifference = confirmStatement.extend({
  reason: differenceReason,
  actual: z.string().regex(/^(?:0|[1-9]\d{0,21})(?:\.\d{1,2})?$/),
});
const amounts = {
  receivable: total.nullable(),
  received: total,
  approved_adjustment: total,
  outstanding: total.nullable(),
};
const line = z.strictObject({
  ...amounts,
  schedule_id: id,
  title: z.string(),
  category: z.string(),
  start_at: instant,
  end_at: instant,
  mode: z.enum(["hourly", "daily", "per_event"]).nullable(),
  unit_price: total.nullable(),
  quantity: z.string().nullable(),
});
const payer = confirmStatement.extend({
  ...amounts,
  payer_name: z.string(),
  status: z.enum(["pending", "diff", "settled"]),
  items: z.array(line),
  difference: z
    .strictObject({ reason: differenceReason, actual: total, delta: total })
    .nullable(),
});
const frozen = z.strictObject({ id, created_at: instant, statement: payer });
export const reconciliation = success(
  z.strictObject({
    groups: z.array(payer),
    totals: z.array(
      z.strictObject({ ...amounts, currency, pending: z.number().int() }),
    ),
  }),
);
export const confirmed = success(frozen);
export const statementHistory = success(
  z.strictObject({ items: z.array(frozen) }),
);
export const differenceRecorded = success(
  z.strictObject({ id, status: z.literal("pending") }),
);
export type StatementKey = z.infer<typeof confirmStatement>;
export type DifferenceInput = z.infer<typeof declareDifference>;
export type Payer = z.infer<typeof payer>;

const previewValue = z.string().regex(/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/);
const previewCurrency = z.enum(["CNY", "USD", "HKD", "EUR"]);
export const amountPreviewInput = z
  .strictObject({
    currency: previewCurrency,
    total: previewValue,
    deposit: previewValue.optional(),
    percent: z.union([z.literal(30), z.literal(50)]).optional(),
    increment: z
      .union([z.literal(1000), z.literal(5000), z.literal(10000)])
      .optional(),
  })
  .refine((v) => v.percent === undefined || v.deposit === undefined);
export type AmountPreviewInput = z.infer<typeof amountPreviewInput>;
const previewOutput = z.string().regex(/^(?:0|[1-9]\d{0,15})\.\d{2}$/);
export const amountPreviewResult = success(
  z.strictObject({
    currency: previewCurrency,
    total: previewOutput,
    deposit: previewOutput,
    balance: previewOutput,
    percent: z
      .string()
      .regex(/^(?:100|[1-9]?\d)$/)
      .nullable(),
  }),
);
