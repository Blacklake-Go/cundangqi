import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { z } from "zod";
import {
  scheduleRecord,
  quoteInput,
  quoteResult,
  scheduleResult,
  scheduleList,
  scheduleListQuery,
  scheduleHistory,
  createSchedule,
  editSchedule,
  conflictOverview,
  conflictResult,
  conflictInput,
  emptyCommand,
  type EditSchedule,
  type NewSchedule,
} from "@cundangqi/contracts";
import { exactQuote } from "@cundangqi/domain";
import { validated, idempotencyKey } from "./auth-common";
import { Database } from "./db";
import { type ApiRequest, Failure } from "./http";
import {
  event,
  missing,
  owned,
  validateRange,
  writeCalendar,
} from "./business";
import { conflicts, nearbyMinutes, unavailable } from "./slots";
import { sealContact, openContact } from "./contact-cipher";

const select = `SELECT s.id,s.title,s.category,s.status,s.start_at,s.end_at,s.client_id,
 coalesce(c.name,s.client_name) client_name,s.location,s.work_description,s.notes,s.currency,s.deposit,s.balance,
 to_char(s.settlement_due,'YYYY-MM-DD') settlement_due,s.reminder,s.source,s.draft_id,s.quote_amount,s.encrypted_contact,
 p.mode,p.unit_price,p.quantity FROM schedules s
 LEFT JOIN clients c ON (c.id,c.user_id)=(s.client_id,s.user_id)
 LEFT JOIN schedule_pricing_items p ON (p.schedule_id,p.user_id)=(s.id,s.user_id) AND p.line_kind='base'`;
function project(row: QueryResultRow) {
  const {
    mode,
    unit_price,
    quantity,
    start_at,
    end_at,
    encrypted_contact,
    ...fields
  } = row;
  void encrypted_contact;
  return scheduleRecord.parse({
    ...fields,
    start_at: start_at.toISOString(),
    end_at: end_at.toISOString(),
    pricing: mode ? { mode, unit_price, quantity } : null,
  });
}
async function read(tx: PoolClient, user: string, id: string, lock = false) {
  const row = (
    await tx.query(
      select +
        " WHERE s.id=$1 AND s.user_id=$2 AND s.deleted_at IS NULL" +
        (lock ? " FOR UPDATE OF s" : ""),
      [id, user],
    )
  ).rows[0];
  if (!row) throw missing();
  const { phone, contact } = openContact(
    user,
    id,
    "schedule",
    row.encrypted_contact,
  );
  return { ...project(row), contact, phone };
}
function quoted(
  pricing: NonNullable<NewSchedule["pricing"]>,
  currency: string,
) {
  try {
    return exactQuote(pricing, currency);
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_AMOUNT")
      throw new Failure(400, "INVALID_AMOUNT", "报价必须精确到分");
    throw error;
  }
}
type Input = NewSchedule | EditSchedule;
async function save(
  tx: PoolClient,
  user: string,
  req: ApiRequest,
  body: Input,
  existingId?: string,
) {
  const id = existingId ?? randomUUID();
  const prev = existingId ? await read(tx, user, id, true) : null;
  if (prev?.status === "cancelled" || prev?.status === "completed")
    throw new Failure(409, "SCHEDULE_CLOSED", "档期已结束");
  let initial: Partial<NewSchedule> = {};
  if (prev) {
    const { id: recordId, quote_amount, draft_id, ...current } = prev;
    void recordId;
    if (quote_amount && !current.pricing)
      throw new Failure(409, "PRICE_REVIEW_REQUIRED", "请先核对报价明细");
    initial = { ...current, draft_id: draft_id ?? undefined };
  } else if ("draft_id" in body && body.draft_id) {
    const draft = (
      await tx.query(
        "SELECT * FROM schedule_drafts WHERE id=$1 AND user_id=$2 FOR UPDATE",
        [body.draft_id, user],
      )
    ).rows[0];
    if (!draft) throw missing();
    if (draft.consumed_at)
      throw new Failure(409, "DRAFT_CONSUMED", "该草稿已转为档期");
    const { contact, phone } = openContact(
      user,
      draft.id,
      "draft",
      draft.encrypted_contact,
    );
    initial = {
      contact,
      phone,
      client_id: draft.fields.client_id,
      client_name: draft.fields.client_name,
      notes: draft.fields.notes,
      currency: draft.fields.currency,
      source: "followup",
    };
    if (draft.fields.quote_amount != null && !body.pricing)
      throw new Failure(409, "PRICE_REVIEW_REQUIRED", "请核对跟进报价");
    if (
      !(
        await tx.query(
          `UPDATE business_followups SET stage='converted',updated_at=now() WHERE user_id=$1 AND id=$2 AND stage<>'converted' AND deleted_at IS NULL`,
          [user, draft.followup_id],
        )
      ).rowCount
    )
      throw missing();
    await tx.query(
      "UPDATE schedule_drafts SET consumed_at=now() WHERE user_id=$1 AND id=$2",
      [user, draft.id],
    );
  }
  const data = validated(createSchedule, { ...initial, ...body });
  validateRange(data.start_at, data.end_at);
  const source = data.source ?? "manual";
  if (
    (source === "followup") !== !!data.draft_id ||
    (!prev && ["cancelled", "completed"].includes(data.status))
  )
    throw new Failure(400, "VALIDATION_ERROR", "档期来源或状态无效");
  if (data.client_id) {
    const result = await tx.query(
      "SELECT name FROM clients WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL FOR SHARE",
      [data.client_id, user],
    );
    if (!result.rowCount) throw missing();
    data.client_name = result.rows[0].name;
  }
  if (data.status !== "cancelled") {
    const checked = await conflicts(tx, user, data.start_at, data.end_at, id);
    if (checked.vacations.length) throw unavailable();
    if (checked.overlaps.length)
      throw new Failure(409, "SCHEDULE_CONFLICT", "档期时间重叠");
  }
  const currency =
    data.currency ??
    (
      await tx.query("SELECT currency FROM user_profiles WHERE user_id=$1", [
        user,
      ])
    ).rows[0]?.currency;
  if (!currency) throw missing();
  const pricing = data.pricing;
  const amount = pricing ? quoted(pricing, currency) : null;
  const contact =
    data.phone || data.contact
      ? sealContact(user, id, "schedule", {
          contact: data.contact,
          phone: data.phone,
        })
      : null;
  const fields = {
    title: data.title,
    category: data.category,
    status: data.status,
    start_at: data.start_at,
    end_at: data.end_at,
    client_id: data.client_id,
    client_name: data.client_name,
    location: data.location,
    work_description: data.work_description,
    notes: data.notes,
    encrypted_contact: contact,
    currency,
    quote_amount: amount,
    deposit: data.deposit,
    balance: data.balance,
    settlement_due: data.settlement_due,
    reminder: data.reminder,
    source,
    draft_id: data.draft_id,
  };
  const keys = Object.keys(fields);
  const args = [id, user, ...Object.values(fields)];
  const placeholders = keys.map((_, i) => "$" + (i + 3));
  if (prev) {
    await tx.query(
      `UPDATE schedules SET ${keys.map((key, i) => key + "=" + placeholders[i]).join(",")},updated_at=now() WHERE id=$1 AND user_id=$2`,
      args,
    );
  } else {
    await tx.query(
      `INSERT INTO schedules(id,user_id,${keys.join(",")}) VALUES ($1,$2,${placeholders.join(",")})`,
      args,
    );
  }
  if (pricing) {
    await tx.query(
      `INSERT INTO schedule_pricing_items(schedule_id,user_id,mode,unit_price,quantity,amount) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(schedule_id,user_id) WHERE line_kind='base' DO UPDATE SET mode=excluded.mode,unit_price=excluded.unit_price,quantity=excluded.quantity,amount=excluded.amount`,
      [id, user, pricing.mode, pricing.unit_price, pricing.quantity, amount],
    );
  } else if (prev?.pricing)
    throw new Failure(409, "PRICE_REVIEW_REQUIRED", "不能清除已登记报价");
  await tx.query(
    "INSERT INTO schedule_status_history(schedule_id,user_id,status,start_at,end_at,request_id) VALUES ($1,$2,$3,$4,$5,$6)",
    [id, user, data.status, data.start_at, data.end_at, req.request_id],
  );
  await event(
    tx,
    user,
    id,
    prev ? "schedule.updated" : "schedule.created",
    req,
  );
  return id;
}
@Controller("client/schedules")
export class ScheduleController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get()
  async list(@Req() req: ApiRequest, @Query() query: unknown) {
    const {
      from,
      to,
      page = 1,
      page_size = 20,
      status,
      q,
    } = validated(scheduleListQuery, query);
    validateRange(from, to);
    return scheduleList.parse(
      await owned(this.db, req, async (tx, user) => {
        const { rows } = await tx.query(
          `WITH matches AS (${select} WHERE s.user_id=$1 AND s.deleted_at IS NULL
    AND ($2::timestamptz IS NULL OR s.end_at>$2) AND ($3::timestamptz IS NULL OR s.start_at<$3)
    AND ($4::text IS NULL OR s.status=$4) AND ($5::text IS NULL OR strpos(lower(concat_ws(' ',s.title,s.category,c.name,s.client_name)),lower($5))>0))
    SELECT * FROM (SELECT count(*)::int total,
      ARRAY(SELECT json_build_object('currency',currency,'amount',sum(quote_amount)::text)
      FROM matches WHERE status<>'cancelled' AND quote_amount IS NOT NULL GROUP BY currency ORDER BY currency) AS quotes
      FROM matches) counts LEFT JOIN
    (SELECT * FROM matches ORDER BY start_at,id LIMIT $6 OFFSET $7) items ON true ORDER BY start_at,id`,
          [user, from, to, status, q, page_size, (page - 1) * page_size],
        );
        const total = rows[0].total;
        return {
          total,
          quotes: rows[0].quotes,
          page,
          page_size,
          items: rows
            .filter((r) => r.id)
            .map((r) => {
              delete r.total;
              delete r.quotes;
              return project(r);
            }),
        };
      }),
    );
  }
  @Post("quote")
  @HttpCode(200)
  async quote(@Req() req: ApiRequest, @Body() body: unknown) {
    const { pricing, currency } = validated(quoteInput, body);
    idempotencyKey(req);
    return quoteResult.parse(
      await owned(this.db, req, async () => ({
        currency,
        amount: quoted(pricing, currency),
      })),
    );
  }
  @Get("conflicts")
  async overview(@Req() req: ApiRequest) {
    return conflictOverview.parse(
      await owned(this.db, req, async (tx, user) => {
        const threshold = nearbyMinutes();
        const { rows } = await tx.query(
          `WITH active AS (
        SELECT id,title,status,start_at,end_at,location
        FROM schedules WHERE user_id=$1 AND deleted_at IS NULL AND status IN ('pending','confirmed') AND end_at>now()
      ), pairs AS (
        SELECT b.id,b.title,b.status,b.start_at,b.end_at,b.location,
          min(extract(epoch FROM (b.start_at-a.end_at))) AS gap,
          max(extract(epoch FROM (least(a.end_at,b.end_at)-b.start_at))) AS overlap
        FROM active a JOIN active b ON (a.start_at,a.id)<(b.start_at,b.id)
          AND b.start_at<=a.end_at+make_interval(mins=>$2) AND b.start_at<>a.end_at
        GROUP BY b.id,b.title,b.status,b.start_at,b.end_at,b.location
      ) SELECT * FROM pairs ORDER BY start_at,id`,
          [user, threshold ?? 0],
        );
        const items = rows.map((r) => ({
          id: r.id,
          title: r.title,
          status: r.status,
          startAt: r.start_at.toISOString(),
          endAt: r.end_at.toISOString(),
          locationName: r.location,
          overlapMinutes: Math.max(0, Number(r.overlap) / 60),
          gapMinutes: Math.max(0, Number(r.gap) / 60),
        }));
        return {
          overlaps: items.filter((i) => i.overlapMinutes > 0),
          nearby: items.filter((i) => i.gapMinutes > 0),
          nearbyThresholdMinutes: threshold,
        };
      }),
    );
  }
  @Get(":id")
  async detail(@Req() req: ApiRequest, @Param("id") raw: string) {
    const id = validated(z.uuid(), raw);
    return scheduleResult.parse(
      await owned(this.db, req, async (tx, user) => {
        const data = await read(tx, user, id);
        await event(tx, user, id, "schedule.read", req);
        return data;
      }),
    );
  }
  @Get(":id/history")
  async history(@Req() req: ApiRequest, @Param("id") raw: string) {
    const id = validated(z.uuid(), raw);
    return scheduleHistory.parse(
      await owned(this.db, req, async (tx, user) => {
        if (
          !(
            await tx.query(
              "SELECT FROM schedules WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL",
              [id, user],
            )
          ).rowCount
        )
          throw missing();
        const { rows } = await tx.query(
          "SELECT status,start_at,end_at,created_at FROM schedule_status_history WHERE schedule_id=$1 AND user_id=$2 ORDER BY created_at,id",
          [id, user],
        );
        return rows.map((r) => ({
          status: r.status,
          start_at: r.start_at.toISOString(),
          end_at: r.end_at.toISOString(),
          created_at: r.created_at.toISOString(),
        }));
      }),
    );
  }
  @Post("check-conflicts")
  @HttpCode(200)
  async check(@Req() req: ApiRequest, @Body() body: unknown) {
    idempotencyKey(req);
    const input = validated(conflictInput, body);
    return conflictResult.parse(
      await owned(this.db, req, async (tx, user) => {
        const result = await conflicts(
          tx,
          user,
          input.start_at,
          input.end_at,
          input.exclude_id,
        );
        const { rows } = await tx.query(
          `SELECT id,title,due_at FROM todos WHERE user_id=$1 AND status='todo'
        AND deleted_at IS NULL AND due_at>=$2::timestamptz-make_interval(mins=>$4)
        AND due_at<=$3::timestamptz+make_interval(mins=>$4) ORDER BY due_at,id`,
          [
            user,
            input.start_at,
            input.end_at,
            result.nearbyThresholdMinutes ?? 0,
          ],
        );
        return {
          ...result,
          relatedTodos: rows.map((t) => ({
            ...t,
            due_at: t.due_at.toISOString(),
          })),
        };
      }),
    );
  }
  private async write(req: ApiRequest, body: Input, id?: string) {
    return scheduleResult.parse(
      await owned(this.db, req, async (tx, user) => {
        const saved = await writeCalendar(tx, req, user, body, () =>
          save(tx, user, req, body, id),
        );
        return read(tx, user, saved);
      }),
    );
  }
  @Post()
  @HttpCode(200)
  create(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.write(req, validated(createSchedule, body));
  }
  @Patch(":id")
  update(
    @Req() req: ApiRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.write(
      req,
      validated(editSchedule, body),
      validated(z.uuid(), id),
    );
  }
  @Post(":id/update")
  @HttpCode(200)
  updateWechat(
    @Req() req: ApiRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.update(req, id, body);
  }
  @Post(":id/cancel")
  @HttpCode(200)
  cancel(
    @Req() req: ApiRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    validated(emptyCommand, body ?? {});
    return this.write(req, { status: "cancelled" }, validated(z.uuid(), id));
  }
  @Delete(":id")
  remove(
    @Req() req: ApiRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.cancel(req, id, body);
  }
}
