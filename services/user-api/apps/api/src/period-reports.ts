import { Controller, Get, Inject, Query, Req } from "@nestjs/common";
import type { PoolClient } from "pg";
import {
  categoryReport,
  monthQuery,
  monthlyReport,
  type MonthQuery,
} from "@cundangqi/contracts";
import { Database } from "./db";
import { validated } from "./auth-common";
import { financialRead, totals as periodTotals } from "./accounting";
import { Failure, type ApiRequest } from "./http";

async function distribution(tx: PoolClient, user: string, input: MonthQuery) {
  const { rows } = await tx.query(
    `WITH totals AS (
  SELECT kind,currency,category,count(*)::int AS count,sum(amount) AS amount FROM ledger_entries
  WHERE user_id=$1 AND reversal_id IS NULL AND ($3::text IS NULL OR currency=$3)
  AND occurred_on>=$2::date AND occurred_on<$2::date+interval '1 month'
  GROUP BY kind,currency,category
 )
 SELECT *,round(100*amount/sum(amount) OVER(PARTITION BY kind,currency),1)::text AS percent
 FROM totals ORDER BY currency,kind,amount DESC,category`,
    [user, input.month + "-01", input.currency],
  );
  return rows;
}
@Controller("client/accounting")
export class ReportController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get("category-stats")
  async categories(@Req() req: ApiRequest, @Query() body: unknown) {
    const input = validated(monthQuery, body);
    return categoryReport.parse(
      await financialRead(this.db, req, async (tx, user) => {
        const rows = await distribution(tx, user, input);
        const { rows: totals } = await tx.query(
          `SELECT currency,kind,sum(amount)::text AS amount,count(DISTINCT category)::int AS categories
    FROM ledger_entries WHERE user_id=$1 AND reversal_id IS NULL AND occurred_on>=$2::date AND occurred_on<$2::date+interval '1 month'
     AND ($3::text IS NULL OR currency=$3) GROUP BY currency,kind ORDER BY currency,kind`,
          [user, input.month + "-01", input.currency],
        );
        return { month: input.month, items: rows, totals };
      }),
    );
  }
  @Get("monthly-report")
  async monthly(@Req() req: ApiRequest, @Query() body: unknown) {
    const input = validated(monthQuery, body);
    return monthlyReport.parse(
      await financialRead(this.db, req, async (tx, user) => {
        if (input.month < "0001-06")
          throw new Failure(400, "INVALID_TIME_RANGE", "无法查询六个月账期");
        const from = input.month + "-01";
        const to = (
          await tx.query(
            "SELECT to_char($1::date+interval '1 month' - interval '1 day','YYYY-MM-DD') last",
            [from],
          )
        ).rows[0].last;
        const totals = await periodTotals(
          tx,
          user,
          { from, to, currency: input.currency },
          false,
        );
        const { rows: trend } = await tx.query(
          `WITH monthly AS (
    SELECT currency,date_trunc('month',occurred_on::timestamp) AS first,sum(amount) FILTER(WHERE kind='income') amount
    FROM ledger_entries WHERE user_id=$1 AND reversal_id IS NULL
      AND occurred_on >= $2::date-interval '5 months' AND occurred_on < $2::date+interval '1 month'
      AND ($3::text IS NULL OR currency=$3) GROUP BY currency,first
   ), currencies AS (SELECT DISTINCT currency FROM monthly UNION SELECT unnest($4::text[])),
   periods AS (SELECT generate_series($2::date-interval '5 months',$2::timestamp,interval '1 month') first),
   time_series AS (SELECT c.currency,p.first,coalesce(m.amount,0.00) amount FROM currencies c CROSS JOIN periods p LEFT JOIN monthly m USING(currency,first))
   SELECT currency,to_char(first,'YYYY-MM') AS month,amount,round(amount/1000,1)::text AS thousands,
   coalesce(round(100*amount/nullif(max(amount) OVER(PARTITION BY currency),0),2),0)::text AS percent
   FROM time_series ORDER BY currency,first`,
          [
            user,
            from,
            input.currency,
            input.currency ? [input.currency] : totals.map((t) => t.currency),
          ],
        );
        return {
          month: input.month,
          totals,
          trend,
          items: await distribution(tx, user, input),
        };
      }),
    );
  }
}
