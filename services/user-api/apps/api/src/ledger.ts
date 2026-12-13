import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import {
  incomeCategories,
  expenseCategories,
  stageNames,
  type PaymentInput,
  type ExpenseInput,
  type IncomeInput,
  type Receipt,
  type LedgerEntry,
  type Settlement,
} from "@cundangqi/contracts";
import { assertPaymentAllowed, settleStatusOf } from "@cundangqi/domain";
import { money } from "@cundangqi/money";
import { Failure, type ApiRequest } from "./http";
import { missing } from "./business";
import { idempotencyKey } from "./auth-common";

export async function financeEvent(
  tx: PoolClient,
  user: string,
  id: string,
  action: string,
  req: ApiRequest,
) {
  await tx.query(
    "INSERT INTO financial_audit_events(user_id,entity_id,action,request_id) VALUES ($1,$2,$3,$4)",
    [user, id, action, req.request_id],
  );
}
export const settlementColumns = `s.schedule_id,s.title,s.category,s.client_id,s.client_name,s.start_at,s.end_at,s.location,
 s.schedule_status,s.currency,s.quote_amount,s.receivable,s.received,s.approved_adjustment,s.outstanding,
 s.deposit_received,s.instalment_received,s.final_received,s.pending_adjustments,s.deposit,s.balance,
 to_char(s.settlement_due,'YYYY-MM-DD') AS settlement_due,
 CASE WHEN s.settlement_due IS NOT NULL THEN ((s.settlement_due+1)::timestamp AT TIME ZONE p.timezone) END AS deadline,
 CASE WHEN s.receivable>0 THEN round(s.received*100/s.receivable,1)::text END progress_percent`;
export function paymentContext(
  row: Pick<
    Settlement,
    "receivable" | "currency" | "received" | "approved_adjustment"
  >,
) {
  if (row.receivable === null)
    throw new Failure(409, "RECEIVABLE_UNSET", "请先确认档期报价");
  return {
    receivable: money(row.receivable, row.currency),
    received: money(row.received, row.currency),
    approvedAdjustment: money(row.approved_adjustment, row.currency),
  };
}
type SettlementRow = Omit<Settlement, "status" | "start_at" | "end_at"> & {
  deadline: Date | null;
  start_at: Date;
  end_at: Date;
};
export function formatSettlement({
  deadline,
  start_at,
  end_at,
  ...fields
}: SettlementRow): Settlement {
  return {
    ...fields,
    start_at: start_at.toISOString(),
    end_at: end_at.toISOString(),
    status:
      fields.schedule_status === "cancelled"
        ? "cancelled"
        : fields.receivable === null
          ? "unpriced"
          : settleStatusOf(paymentContext(fields), deadline),
  };
}
export async function settlement(tx: PoolClient, user: string, id: string) {
  const row = (
    await tx.query<SettlementRow>(
      `SELECT ${settlementColumns} FROM settlement_records s JOIN user_profiles p ON p.user_id=s.user_id WHERE s.user_id=$1 AND s.schedule_id=$2`,
      [user, id],
    )
  ).rows[0];
  if (!row) throw missing();
  return formatSettlement(row);
}
export const entryColumns = `l.id,l.schedule_id,l.payment_id,l.stage,l.title,l.kind,l.category,l.currency,l.method,l.amount,l.notes,
 to_char(l.occurred_on,'YYYY-MM-DD') occurred_on,l.created_at,l.reversed_at,l.reversal_reason,s.title schedule_title`;
export type EntryRow = Omit<LedgerEntry, "reversed_at" | "created_at"> & {
  created_at: Date;
  reversed_at: Date | null;
};
export function formatEntry(row: EntryRow): LedgerEntry {
  return {
    ...row,
    created_at: row.created_at.toISOString(),
    reversed_at: row.reversed_at?.toISOString() ?? null,
  };
}
export async function paymentRows(
  tx: PoolClient,
  user: string,
  filter: { schedule?: string; payment?: string },
) {
  const result = await tx.query<EntryRow & { client_name: string | null }>(
    `SELECT ${entryColumns},coalesce(c.name,s.client_name) client_name
  FROM ledger_entries l JOIN schedules s ON (s.id,s.user_id)=(l.schedule_id,l.user_id)
  LEFT JOIN clients c ON (c.id,c.user_id)=(s.client_id,s.user_id)
  WHERE l.user_id=$1 AND l.payment_id IS NOT NULL AND ($2::uuid IS NULL OR l.schedule_id=$2) AND ($3::uuid IS NULL OR l.payment_id=$3)
  ORDER BY l.occurred_on,l.created_at,l.id`,
    [user, filter.schedule, filter.payment],
  );
  return result.rows.map(({ client_name, ...raw }): Receipt => {
    const {
      id,
      kind,
      payment_id,
      schedule_id,
      schedule_title,
      stage,
      occurred_on,
      ...fields
    } = formatEntry(raw);
    if (
      !payment_id ||
      !schedule_id ||
      !schedule_title ||
      !stage ||
      kind !== "income"
    )
      throw Error("Invalid receipt association");
    return {
      ...fields,
      id: payment_id,
      transaction_id: id,
      schedule_id,
      schedule_title,
      stage,
      client_name,
      paid_on: occurred_on,
    };
  });
}
export async function receipt(tx: PoolClient, user: string, id: string) {
  const r = (await paymentRows(tx, user, { payment: id }))[0];
  if (!r) throw missing();
  return r;
}
export async function transaction(tx: PoolClient, user: string, id: string) {
  const r = (
    await tx.query<EntryRow>(
      `SELECT ${entryColumns} FROM ledger_entries l LEFT JOIN schedules s ON (s.id,s.user_id)=(l.schedule_id,l.user_id) WHERE l.user_id=$1 AND l.id=$2`,
      [user, id],
    )
  ).rows[0];
  if (!r) throw missing();
  return formatEntry(r);
}
export const codes = {
  deposit: "合作定金",
  installment: "分期款",
  final: "尾款结算",
  other: "其他收款",
} as const;
type WriteEntry =
  | { kind: "income"; input: IncomeInput }
  | { kind: "expense"; input: ExpenseInput }
  | { kind: "payment"; input: PaymentInput; scheduleId: string };
export async function recordEntry(
  tx: PoolClient,
  user: string,
  command: WriteEntry,
  req: ApiRequest,
) {
  const direct = command.kind === "payment";
  const kind = command.kind === "expense" ? "expense" : "income";
  const scheduleId = direct ? command.scheduleId : command.input.schedule_id;
  const { amount, currency, notes = "", method } = command.input;
  const day = direct ? command.input.paid_on : command.input.occurred_on;
  let categoryId: string | undefined;
  let builtin: string | undefined;
  if (!direct) {
    const { category } = command.input;
    const named = await tx.query(
      "SELECT id,archived_at,builtin FROM accounting_categories WHERE user_id=$1 AND kind=$2 AND name=$3 FOR SHARE",
      [user, kind, category],
    );
    const defaults: readonly string[] =
      kind === "income" ? incomeCategories : expenseCategories;
    if (
      named.rows[0]?.archived_at ||
      (!named.rowCount &&
        (!defaults.includes(category) ||
          (
            await tx.query(
              "SELECT 1 FROM user_category_settings WHERE user_id=$1",
              [user],
            )
          ).rowCount))
    )
      throw new Failure(400, "VALIDATION_ERROR", "分类不可用");
    categoryId = named.rows[0]?.id;
    builtin = named.rows[0]?.builtin ?? category;
  }
  const stage = direct
    ? command.input.stage
    : builtin === "合作定金"
      ? "deposit"
      : builtin === "尾款结算" || builtin === "通告全款"
        ? "final"
        : "other";
  const category = direct ? codes[stage] : command.input.category;
  const row = scheduleId ? await settlement(tx, user, scheduleId) : null;
  const title = direct
    ? row!.title + " · " + stageNames[stage]
    : command.input.title;
  if (row && kind === "income") {
    if (row.schedule_status === "cancelled")
      throw new Failure(409, "SCHEDULE_CLOSED", "档期已取消");
    if (currency !== row.currency)
      throw new Failure(400, "CURRENCY_MISMATCH", "收款币种与档期不一致");
    const ctx = paymentContext(row);
    try {
      assertPaymentAllowed(ctx, money(amount, currency));
    } catch (e) {
      if (
        e instanceof Error &&
        e.message.startsWith("PAYMENT_EXCEEDS_RECEIVABLE")
      )
        throw new Failure(
          409,
          "PAYMENT_EXCEEDS_RECEIVABLE",
          "本次收款超过待收款",
        );
      throw e;
    }
  }
  const entry = randomUUID();
  const inserted = await tx.query(
    `INSERT INTO transactions(id,user_id,schedule_id,kind,category_id,category,title,amount,currency,
 occurred_on,occurred_at,method,notes,idempotency_key)
 SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,($10::date)::timestamp AT TIME ZONE timezone,$11,$12,$13 FROM user_profiles WHERE user_id=$2 RETURNING occurred_at`,
    [
      entry,
      user,
      scheduleId,
      kind,
      categoryId,
      category,
      title,
      amount,
      currency,
      day,
      method,
      notes,
      idempotencyKey(req),
    ],
  );
  if (!inserted.rows.length) throw missing();
  if (inserted.rows[0].occurred_at.getUTCFullYear() < 1)
    throw new Failure(400, "INVALID_TIME_RANGE", "日期超出范围");
  await financeEvent(tx, user, entry, kind + ".recorded", req);
  if (scheduleId && kind === "income") {
    const payment = randomUUID();
    await tx.query(
      "INSERT INTO payment_records(id,user_id,schedule_id,transaction_id,stage) VALUES($1,$2,$3,$4,$5)",
      [payment, user, scheduleId, entry, stage],
    );
    await financeEvent(tx, user, payment, "payment.recorded", req);
    if (direct) return payment;
  }
  return entry;
}
export async function reverseReceipt(
  tx: PoolClient,
  user: string,
  id: string,
  reason: string,
  req: ApiRequest,
) {
  const payment = await receipt(tx, user, id);
  if (payment.reversed_at)
    throw new Failure(409, "ALREADY_REVERSED", "该笔收款已冲正");
  await tx.query(
    "INSERT INTO transaction_reversals(user_id,transaction_id,reason) VALUES($1,$2,$3)",
    [user, payment.transaction_id, reason],
  );
  await financeEvent(tx, user, id, "payment.reversed", req);
  return id;
}
