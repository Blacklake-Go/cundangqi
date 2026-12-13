import {
  Controller,
  Get,
  Post,
  HttpCode,
  Body,
  Query,
  Req,
  Inject,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import {
  monthQuery,
  confirmStatement,
  declareDifference,
  confirmed,
  reconciliation,
  differenceRecorded,
  statementHistory,
  type MonthQuery,
  type StatementKey,
  type Payer,
} from "@cundangqi/contracts";
import { Database } from "./db";
import { digest, validated } from "./auth-common";
import { missing, owned, writeCalendar } from "./business";
import { financialRead } from "./accounting";
import { financeEvent } from "./ledger";
import { Failure, type ApiRequest } from "./http";

async function preview(tx: PoolClient, user: string, q: MonthQuery) {
  const { rows } = await tx.query(
    `WITH entries AS (
   SELECT s.*,coalesce(s.client_id,s.schedule_id) payer_id,pi.mode,pi.quantity,pi.unit_price,
     ARRAY(SELECT l.id FROM ledger_entries l WHERE l.user_id=s.user_id AND l.schedule_id=s.schedule_id AND l.payment_id IS NOT NULL AND l.reversal_id IS NULL ORDER BY l.id) receipts
   FROM settlement_records s JOIN user_profiles p ON p.user_id=s.user_id
   LEFT JOIN schedule_pricing_items pi ON (pi.schedule_id,pi.user_id)=(s.schedule_id,s.user_id) AND pi.line_kind='base'
   WHERE s.user_id=$1 AND s.schedule_status<>'cancelled' AND ($3::text IS NULL OR s.currency=$3)
     AND s.start_at>=$2::date::timestamp AT TIME ZONE p.timezone
     AND s.start_at<($2::date+interval '1 month') AT TIME ZONE p.timezone
 ), groups AS (
  SELECT payer_id,currency,max(coalesce(client_name,title)) payer_name,
    CASE WHEN count(*)=count(receivable) THEN sum(receivable) END receivable,
    sum(received) received,sum(approved_adjustment) approved_adjustment,
    CASE WHEN count(*)=count(outstanding) THEN sum(outstanding) END outstanding,
    bool_or(pending_adjustments>0) has_pending,
    json_agg(receipts ORDER BY schedule_id) receipt_keys,
    json_agg(json_build_object('schedule_id',schedule_id,'title',title,'category',category,
      'start_at',start_at,'end_at',end_at,'mode',mode,'unit_price',unit_price::text,'quantity',quantity::text,
      'receivable',receivable::text,'received',received::text,'approved_adjustment',approved_adjustment::text,'outstanding',outstanding::text)
      ORDER BY start_at,schedule_id) items
  FROM entries GROUP BY payer_id,currency
 ), annotated AS (
 SELECT g.*,d.id difference_id,
  CASE WHEN d.id IS NULL OR g.receivable IS NULL THEN NULL ELSE json_build_object('actual',d.actual::text,'reason',d.reason,'delta',(d.actual-g.receivable)::text) END difference,
  CASE WHEN g.has_pending OR d.id IS NOT NULL THEN 'diff' WHEN g.outstanding=0 THEN 'settled' ELSE 'pending' END status
 FROM groups g LEFT JOIN LATERAL (SELECT id,reason,actual FROM reconciliation_differences
  WHERE user_id=$1 AND month=$2::date AND currency=g.currency AND payer_id=g.payer_id ORDER BY created_at DESC,id DESC LIMIT 1) d ON true
 )
 SELECT *,CASE WHEN count(*) OVER w=count(receivable) OVER w THEN sum(receivable) OVER w END total_due,
 sum(received) OVER w total_received,sum(approved_adjustment) OVER w total_adjustment,
 CASE WHEN count(*) OVER w=count(outstanding) OVER w THEN sum(outstanding) OVER w END total_outstanding,
 (count(*) FILTER(WHERE status<>'settled') OVER w)::int pending
 FROM annotated WINDOW w AS (PARTITION BY currency) ORDER BY currency,payer_name,payer_id`,
    [user, q.month + "-01", q.currency],
  );
  const totals = new Map();
  const groups = rows.map(
    ({
      total_due,
      total_received,
      total_adjustment,
      total_outstanding,
      pending,
      receipt_keys,
      difference_id,
      has_pending,
      ...g
    }) => {
      totals.set(g.currency, {
        currency: g.currency,
        receivable: total_due,
        received: total_received,
        approved_adjustment: total_adjustment,
        outstanding: total_outstanding,
        pending,
      });
      const version = digest(
        JSON.stringify([
          user,
          q.month,
          g,
          receipt_keys,
          difference_id,
          has_pending,
        ]),
      ).toString("hex");
      return { ...g, version, month: q.month } as Payer;
    },
  );
  return { groups, totals: [...totals.values()] };
}
async function current(tx: PoolClient, user: string, q: StatementKey) {
  const group = (await preview(tx, user, q)).groups.find(
    (g) => g.payer_id === q.payer_id,
  );
  if (!group) throw missing();
  if (group.version !== q.version)
    throw new Failure(409, "STALE_STATEMENT", "账务已变化，请重新核对");
  if (group.receivable === null)
    throw new Failure(409, "RECEIVABLE_UNSET", "存在未确认报价");
  return group;
}
function snapshot(row: { id: string; created_at: Date; snapshot: unknown }) {
  return {
    id: row.id,
    created_at: row.created_at.toISOString(),
    statement: row.snapshot,
  };
}
@Controller("client/accounting/reconciliation")
export class ReconciliationController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get()
  async list(@Req() req: ApiRequest, @Query() raw: unknown) {
    const input = validated(monthQuery, raw);
    return reconciliation.parse(
      await financialRead(this.db, req, (tx, user) => preview(tx, user, input)),
    );
  }
  @Get("history")
  async history(@Req() req: ApiRequest, @Query() raw: unknown) {
    const input = validated(monthQuery, raw);
    return statementHistory.parse(
      await financialRead(this.db, req, async (tx, user) => {
        const { rows } = await tx.query(
          "SELECT id,created_at,snapshot FROM reconciliation_statements WHERE user_id=$1 AND month=$2 AND ($3::text IS NULL OR currency=$3) ORDER BY created_at DESC",
          [user, input.month + "-01", input.currency],
        );
        return { items: rows.map(snapshot) };
      }),
    );
  }
  @Post("confirm")
  @HttpCode(200)
  async confirm(@Req() req: ApiRequest, @Body() raw: unknown) {
    const input = validated(confirmStatement, raw);
    return owned(this.db, req, async (tx, user) => {
      const id = await writeCalendar(tx, req, user, input, async () => {
        const g = await current(tx, user, input);
        if (g.status === "diff")
          throw new Failure(409, "ADJUSTMENT_NOT_APPROVED", "存在待核差额");
        const { rows } = await tx.query(
          `INSERT INTO reconciliation_statements(user_id,month,currency,payer_id,version,receivable,received,approved_adjustment,outstanding,snapshot)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`,
          [
            user,
            input.month + "-01",
            g.currency,
            g.payer_id,
            g.version,
            g.receivable,
            g.received,
            g.approved_adjustment,
            g.outstanding,
            g,
          ],
        );
        if (!rows.length)
          return (
            await tx.query(
              "SELECT id FROM reconciliation_statements WHERE user_id=$1 AND payer_id=$2 AND month=$3 AND currency=$4 AND version=$5",
              [user, g.payer_id, input.month + "-01", g.currency, g.version],
            )
          ).rows[0].id;
        const statement = rows[0].id;
        await tx.query(
          `INSERT INTO reconciliation_items(statement_id,user_id,schedule_id,snapshot)
       SELECT $1,$2,(item->>'schedule_id')::uuid,item FROM jsonb_array_elements($3::jsonb) item`,
          [statement, user, JSON.stringify(g.items)],
        );
        await financeEvent(
          tx,
          user,
          statement,
          "reconciliation.confirmed",
          req,
        );
        return statement;
      });
      const record = await tx.query(
        "SELECT id,created_at,snapshot FROM reconciliation_statements WHERE user_id=$1 AND id=$2",
        [user, id],
      );
      return confirmed.shape.data.parse(snapshot(record.rows[0]));
    });
  }
  @Post("differences")
  @HttpCode(200)
  async report(@Req() req: ApiRequest, @Body() raw: unknown) {
    const input = validated(declareDifference, raw);
    return owned(this.db, req, async (tx, user) => {
      const id = await writeCalendar(tx, req, user, input, async () => {
        const g = await current(tx, user, input);
        const { rows } = await tx.query(
          `INSERT INTO reconciliation_differences(user_id,month,currency,payer_id,version,reason,actual)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [
            user,
            g.month + "-01",
            g.currency,
            g.payer_id,
            g.version,
            input.reason,
            input.actual,
          ],
        );
        await financeEvent(
          tx,
          user,
          rows[0].id,
          "reconciliation.difference",
          req,
        );
        return rows[0].id;
      });
      return differenceRecorded.shape.data.parse({ id, status: "pending" });
    });
  }
}
