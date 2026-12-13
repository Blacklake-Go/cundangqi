import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { z } from "zod";
import {
  amountPreviewInput,
  amountPreviewResult,
  paymentInput,
  paymentResult,
  paymentList,
  settlementResult,
  incomeInput,
  expenseInput,
  transactionResult,
  summaryQuery,
  ledgerQuery,
  financialSummary,
  transactionList,
  reverseInput,
  type LedgerQuery,
  type SummaryQuery,
} from "@cundangqi/contracts";
import { Database } from "./db";
import { previewSplit } from "@cundangqi/money";
import { idempotencyKey, validated, requireSession } from "./auth-common";
import { owned, writeCalendar } from "./business";
import { type ApiRequest, Failure } from "./http";
import {
  entryColumns,
  formatEntry,
  formatSettlement,
  financeEvent,
  receipt,
  recordEntry,
  settlement,
  settlementColumns,
  paymentRows,
  reverseReceipt,
  transaction,
} from "./ledger";

export function validatePeriod(input: { from: string; to: string }) {
  if (input.from > input.to)
    throw new Failure(400, "INVALID_TIME_RANGE", "请检查账期");
}
function ledgerParams(user: string, q: LedgerQuery) {
  return [user, q.from, q.to, q.currency, q.kind, q.category, q.schedule_id];
}
export const ledgerFilter = `l.user_id=$1 AND l.occurred_on BETWEEN $2::date AND $3::date
 AND ($4::text IS NULL OR l.currency=$4) AND ($5::text IS NULL OR l.kind=$5)
 AND ($6::text IS NULL OR l.category=$6) AND ($7::uuid IS NULL OR l.schedule_id=$7)`;
export const periodFilter = `s.user_id=$1 AND s.schedule_status<>'cancelled' AND
 s.start_at >= $2::date::timestamp AT TIME ZONE p.timezone AND
 s.start_at < ($3::date+1)::timestamp AT TIME ZONE p.timezone AND ($4::text IS NULL OR s.currency=$4)`;

export async function totals(
  tx: PoolClient,
  user: string,
  q: LedgerQuery,
  ledger: boolean,
) {
  const { rows } = await tx.query(
    `WITH cash AS (
   SELECT currency,sum(amount) FILTER(WHERE kind='income') income,
    sum(amount) FILTER(WHERE payment_id IS NOT NULL) received,
    sum(amount) FILTER(WHERE kind='expense') expense,
    count(*) FILTER(WHERE kind='income')::int income_count,
    count(*) FILTER(WHERE kind='expense')::int expense_count
   FROM ledger_entries l WHERE ${ledgerFilter} AND l.reversal_id IS NULL GROUP BY currency
 ), jobs AS (
   SELECT s.currency,sum(s.quote_amount) quote,sum(s.outstanding) outstanding
   FROM settlement_records s JOIN user_profiles p ON p.user_id=s.user_id
   WHERE ${periodFilter} AND NOT $8::boolean GROUP BY s.currency
 )
 SELECT currency,coalesce(income,0.00) income,coalesce(expense,0.00) expense,coalesce(income,0.00)-coalesce(expense,0.00) net,
  coalesce(quote,0.00) quote,coalesce(received,0.00) received,coalesce(outstanding,0.00) outstanding,
  coalesce(income_count,0) income_count,coalesce(expense_count,0) expense_count
 FROM cash FULL JOIN jobs USING(currency) ORDER BY currency`,
    [...ledgerParams(user, q), ledger],
  );
  return rows;
}
export async function summary(tx: PoolClient, user: string, q: SummaryQuery) {
  const { from, to, currency, page = 1, page_size = 20 } = q;
  const values = [user, from, to, currency];
  const base = `FROM settlement_records s JOIN user_profiles p ON p.user_id=s.user_id WHERE ${periodFilter}`;
  const count = await tx.query(
    `SELECT count(*)::int total,
  count(DISTINCT coalesce(s.client_id,s.schedule_id)) FILTER(WHERE s.outstanding>0 OR s.pending_adjustments>0)::int pending_payers ${base}`,
    values,
  );
  const listed = await tx.query(
    `SELECT ${settlementColumns} ${base} ORDER BY s.start_at DESC,s.schedule_id LIMIT $5 OFFSET $6`,
    [...values, page_size, (page - 1) * page_size],
  );
  return {
    from,
    to,
    total: count.rows[0].total,
    pending_payers: count.rows[0].pending_payers,
    page,
    page_size,
    totals: await totals(tx, user, q, false),
    items: listed.rows.map(formatSettlement),
  };
}
export async function ledger(tx: PoolClient, user: string, q: LedgerQuery) {
  const { from, to, page = 1, page_size = 20 } = q;
  const values = ledgerParams(user, q);
  const count = await tx.query(
    `SELECT count(*)::int total FROM ledger_entries l WHERE ${ledgerFilter}`,
    values,
  );
  const listed = await tx.query(
    `SELECT ${entryColumns} FROM ledger_entries l LEFT JOIN schedules s ON (s.id,s.user_id)=(l.schedule_id,l.user_id)
 WHERE ${ledgerFilter} ORDER BY l.occurred_on DESC,l.created_at DESC,l.id LIMIT $8 OFFSET $9`,
    [...values, page_size, (page - 1) * page_size],
  );
  return {
    from,
    to,
    total: count.rows[0].total,
    page,
    page_size,
    totals: await totals(tx, user, q, true),
    items: listed.rows.map(formatEntry),
  };
}

// Use one database snapshot for period totals and the corresponding page of rows.
export function financialRead<T>(
  db: Database,
  req: ApiRequest,
  read: (tx: PoolClient, user: string) => Promise<T>,
) {
  return db.transaction(async (tx) => {
    await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    const { user_id } = await requireSession(tx, req);
    const data = await read(tx, user_id);
    await financeEvent(tx, user_id, user_id, "finance.read", req);
    return { request_id: req.request_id, data };
  });
}
@Controller("client")
export class AccountingController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Post("accounting/amount-preview")
  @HttpCode(200)
  async previewAmount(@Req() req: ApiRequest, @Body() raw: unknown) {
    const input = validated(amountPreviewInput, raw);
    idempotencyKey(req);
    return amountPreviewResult.parse(
      await owned(this.db, req, async () => {
        try {
          return { currency: input.currency, ...previewSplit(input) };
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
          if (error.message === "SUBCENT_DEPOSIT")
            throw new Failure(
              400,
              "SUBCENT_DEPOSIT",
              "请手动输入精确到分的定金",
            );
          throw new Failure(400, "VALIDATION_ERROR", "请检查总额与定金");
        }
      }),
    );
  }
  @Post("schedules/:id/payments")
  @HttpCode(200)
  async collect(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const scheduleId = validated(z.uuid(), raw),
      input = validated(paymentInput, body);
    return owned(this.db, req, async (tx, user) => {
      const id = await writeCalendar(tx, req, user, input, () =>
        recordEntry(tx, user, { kind: "payment", input, scheduleId }, req),
      );
      return paymentResult.shape.data.parse(await receipt(tx, user, id));
    });
  }
  @Get("schedules/:id/payments")
  async payments(@Req() req: ApiRequest, @Param("id") raw: string) {
    const id = validated(z.uuid(), raw);
    return paymentList.parse(
      await financialRead(this.db, req, async (tx, user) => {
        await settlement(tx, user, id);
        return paymentRows(tx, user, { schedule: id });
      }),
    );
  }
  @Get("payments/:id")
  async detail(@Req() req: ApiRequest, @Param("id") raw: string) {
    const id = validated(z.uuid(), raw);
    return paymentResult.parse(
      await financialRead(this.db, req, (tx, user) => receipt(tx, user, id)),
    );
  }
  @Post("payments/:id/reverse")
  @HttpCode(200)
  async reverse(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const id = validated(z.uuid(), raw),
      input = validated(reverseInput, body);
    return owned(this.db, req, async (tx, user) => {
      const saved = await writeCalendar(tx, req, user, input, () =>
        reverseReceipt(tx, user, id, input.reason, req),
      );
      return paymentResult.shape.data.parse(await receipt(tx, user, saved));
    });
  }
  @Get("schedules/:id/settlement")
  async balance(@Req() req: ApiRequest, @Param("id") raw: string) {
    const id = validated(z.uuid(), raw);
    return settlementResult.parse(
      await financialRead(this.db, req, async (tx, user) => ({
        ...(await settlement(tx, user, id)),
        payments: await paymentRows(tx, user, { schedule: id }),
      })),
    );
  }
  @Post("accounting/income")
  @HttpCode(200)
  income(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.record(req, {
      kind: "income",
      input: validated(incomeInput, body),
    });
  }
  @Post("accounting/expense")
  @HttpCode(200)
  expense(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.record(req, {
      kind: "expense",
      input: validated(expenseInput, body),
    });
  }
  private record(
    req: ApiRequest,
    command: Exclude<Parameters<typeof recordEntry>[2], { kind: "payment" }>,
  ) {
    return owned(this.db, req, async (tx, user) => {
      const id = await writeCalendar(tx, req, user, command.input, () =>
        recordEntry(tx, user, command, req),
      );
      return transactionResult.shape.data.parse(
        await transaction(tx, user, id),
      );
    });
  }
  @Get("accounting/summary")
  async overview(@Req() req: ApiRequest, @Query() raw: unknown) {
    const q = validated(summaryQuery, raw);
    validatePeriod(q);
    return financialSummary.parse(
      await financialRead(this.db, req, (tx, user) => summary(tx, user, q)),
    );
  }
  @Get("accounting/transactions")
  async history(@Req() req: ApiRequest, @Query() raw: unknown) {
    const q = validated(ledgerQuery, raw);
    validatePeriod(q);
    return transactionList.parse(
      await financialRead(this.db, req, (tx, user) => ledger(tx, user, q)),
    );
  }
}
