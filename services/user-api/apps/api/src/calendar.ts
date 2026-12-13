import { dayDurations } from "@cundangqi/domain";
import { Controller, Get, Inject, Query, Req, Param } from "@nestjs/common";
import {
  scheduleTone,
  todoTone,
  type CalendarDay,
  calendarQuery,
  calendarResult,
} from "@cundangqi/contracts";
import { validated } from "./auth-common";
import { Database } from "./db";
import { Failure, type ApiRequest } from "./http";
import { owned, missing } from "./business";

// Truncate PG JSON microseconds to the API precision, keeping source boundaries intact.
// Generate local civil day boundaries first. Never add 24h to a UTC instant.
const windows = `WITH input AS (
 SELECT timezone,coalesce(week_start,0) week_start,$2::date AS selected FROM user_profiles LEFT JOIN user_privacy_preferences USING(user_id) WHERE user_id=$1
), period AS (
 SELECT timezone,week_start,CASE $3 WHEN 'month' THEN date_trunc('month',selected::timestamp)::date
   WHEN 'week' THEN selected-((extract(dow FROM selected)::int-week_start+7)%7) ELSE selected END AS first,
 CASE $3 WHEN 'month' THEN (date_trunc('month',selected::timestamp)+interval '1 month')::date
   WHEN 'week' THEN selected-((extract(dow FROM selected)::int-week_start+7)%7)+7 ELSE selected+1 END AS next
 FROM input
), days AS (
 SELECT timezone,week_start,first+i AS day,(first+i)::timestamp AT TIME ZONE timezone AS lo,
 (first+i+1)::timestamp AT TIME ZONE timezone AS hi
 FROM period CROSS JOIN LATERAL generate_series(0,next-first-1) i
)
SELECT timezone,week_start,to_char(day,'YYYY-MM-DD') AS date,lo,hi,
 ARRAY(SELECT json_build_object('id',s.id,'title',s.title,'category',s.category,'start_at',date_trunc('milliseconds',s.start_at),'end_at',date_trunc('milliseconds',s.end_at),
 'status',s.status,'location',s.location,'client_name',coalesce(c.name,s.client_name),'quote_amount',s.quote_amount::text,'currency',s.currency)
 FROM schedules s LEFT JOIN clients c ON (s.client_id,s.user_id)=(c.id,c.user_id)
 WHERE s.user_id=$1 AND s.status<>'cancelled' AND s.deleted_at IS NULL
 AND s.start_at<hi AND s.end_at>lo ORDER BY s.start_at,s.id) schedules,
 ARRAY(SELECT json_build_object('id',id,'title',title,'due_at',date_trunc('milliseconds',due_at),'category',category,'priority',priority,'status',status)
 FROM todos WHERE user_id=$1 AND deleted_at IS NULL AND due_at>=lo AND due_at<hi ORDER BY due_at,id) todos,
 ARRAY(SELECT json_build_object('id',id,'start_at',date_trunc('milliseconds',start_at),'end_at',date_trunc('milliseconds',end_at),'notes',notes)
 FROM availabilities WHERE user_id=$1 AND deleted_at IS NULL AND start_at<hi AND end_at>lo ORDER BY start_at,id) availabilities,
 ARRAY(SELECT json_build_object('id',id,'start_at',date_trunc('milliseconds',start_at),'end_at',date_trunc('milliseconds',end_at),'notes',notes)
 FROM vacations WHERE user_id=$1 AND deleted_at IS NULL AND start_at<hi AND end_at>lo ORDER BY start_at,id) vacations
FROM days ORDER BY day`;

@Controller("client/calendar")
export class CalendarController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get("month") month(@Req() req: ApiRequest, @Query() query: unknown) {
    return this.load(req, query, "month");
  }
  @Get("week") week(@Req() req: ApiRequest, @Query() query: unknown) {
    return this.load(req, query, "week");
  }
  @Get("day") day(@Req() req: ApiRequest, @Query() query: unknown) {
    return this.load(req, query, "day");
  }
  @Get("date/:date") detail(
    @Req() req: ApiRequest,
    @Param("date") date: string,
    @Query() query: unknown,
  ) {
    if (Object.keys(query as object).length)
      throw new Failure(400, "VALIDATION_ERROR", "请检查日期参数");
    return this.load(req, { date }, "day");
  }
  private async load(
    req: ApiRequest,
    query: unknown,
    period: "month" | "week" | "day",
  ) {
    const { date } = validated(calendarQuery, query);
    return calendarResult.parse(
      await owned(this.db, req, async (tx, user) => {
        await tx.query("SET LOCAL TIME ZONE 'UTC'");
        const { rows } = await tx.query(windows, [user, date, period]);
        if (!rows.length) throw missing();
        const first = rows[0],
          last = rows[rows.length - 1];
        if (first.lo.getUTCFullYear() < 1 || last.hi.getUTCFullYear() > 9999)
          throw new Failure(400, "VALIDATION_ERROR", "日期超出范围");
        const palette = (
          await tx.query(
            "SELECT color FROM user_category_settings WHERE user_id=$1",
            [user],
          )
        ).rows[0]?.color;
        const days = rows.map(
          ({ date, schedules, todos, availabilities, vacations, lo, hi }) => ({
            ...dayDurations({ schedules, availabilities, vacations }, lo, hi),
            date,
            schedules: schedules.map((s: CalendarDay["schedules"][number]) => ({
              ...s,
              color: scheduleTone(s.category, palette),
            })),
            todos: todos.map((t: CalendarDay["todos"][number]) => ({
              ...t,
              color: todoTone(t.category, t.priority, palette),
            })),
            availabilities,
            vacations,
          }),
        );
        return {
          from: first.lo.toISOString(),
          to: last.hi.toISOString(),
          timezone: first.timezone,
          week_start: first.week_start,
          days,
        };
      }),
    );
  }
}
