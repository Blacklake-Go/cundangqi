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
import { z } from "zod";
import type { PoolClient } from "pg";
import {
  availableRange,
  rangeCreated,
  slotInput,
  editSlot,
  slotListQuery,
  slotResult,
  slotRemoved,
  slotList,
  emptyCommand,
} from "@cundangqi/contracts";
import { detectConflicts } from "@cundangqi/domain";
import { validated, requireSession } from "./auth-common";
import { Database } from "./db";
import { Failure, type ApiRequest } from "./http";
import {
  owned,
  writeCalendar,
  validateRange,
  event,
  missing,
} from "./business";

type Table = "availabilities" | "vacations";
const shape = (row: {
  id: string;
  start_at: Date;
  end_at: Date;
  notes: string;
}) => ({
  id: row.id,
  start_at: row.start_at.toISOString(),
  end_at: row.end_at.toISOString(),
  notes: row.notes,
});
export const unavailable = () =>
  new Failure(409, "SCHEDULE_UNAVAILABLE", "档期与休假时间重叠");
export function nearbyMinutes() {
  const configured = process.env.SCHEDULE_NEARBY_MINUTES;
  if (configured && !/^\d{1,5}$/.test(configured))
    throw new Failure(503, "SETTINGS_INVALID", "接近时间配置无效");
  return configured ? Number(configured) : null;
}
export async function conflicts(
  tx: PoolClient,
  user: string,
  start: string,
  end: string,
  excludeId?: string,
) {
  validateRange(start, end);
  const threshold = nearbyMinutes();
  const rows = (
    await tx.query(
      `SELECT id,title,status,start_at AS "startAt",end_at AS "endAt",location AS "locationName" FROM schedules
   WHERE user_id=$1 AND deleted_at IS NULL AND status<>'cancelled' AND id IS DISTINCT FROM $4::uuid
   AND start_at <= $3::timestamptz+make_interval(mins=>$5) AND end_at >= $2::timestamptz-make_interval(mins=>$5) ORDER BY start_at,id`,
      [user, start, end, excludeId ?? null, threshold ?? 0],
    )
  ).rows;
  async function get(table: Table) {
    return (
      await tx.query(
        `SELECT id,start_at,end_at,notes FROM ${table} WHERE user_id=$1 AND deleted_at IS NULL AND start_at<$3 AND end_at>$2 ORDER BY start_at,id`,
        [user, start, end],
      )
    ).rows.map(shape);
  }
  const checked = detectConflicts({
    candidate: { startAt: new Date(start), endAt: new Date(end) },
    existing: rows,
    nearbyThresholdMinutes: threshold,
  });
  return {
    ...checked,
    vacations: await get("vacations"),
    availabilities: await get("availabilities"),
  };
}

function slotController(path: string, table: Table) {
  @Controller("client/" + path)
  class Slots {
    constructor(@Inject(Database) readonly db: Database) {}
    @Get()
    async list(@Req() req: ApiRequest, @Query() raw: unknown) {
      const {
        from,
        to,
        page = 1,
        page_size = 20,
      } = validated(slotListQuery, raw);
      validateRange(from, to);
      return slotList.parse(
        await owned(this.db, req, async (tx, user) => {
          const { rows } = await tx.query(
            `WITH matches AS (SELECT id,start_at,end_at,notes FROM ${table} WHERE user_id=$1 AND deleted_at IS NULL
    AND ($2::timestamptz IS NULL OR end_at>$2) AND ($3::timestamptz IS NULL OR start_at<$3))
    SELECT * FROM (SELECT count(*)::int total FROM matches) counts LEFT JOIN
    (SELECT * FROM matches ORDER BY start_at,id LIMIT $4 OFFSET $5) items ON TRUE ORDER BY start_at,id`,
            [user, from, to, page_size, (page - 1) * page_size],
          );
          return {
            items: rows.filter((r) => r.id).map(shape),
            total: rows[0].total,
            page,
            page_size,
          };
        }),
      );
    }
    @Post()
    @HttpCode(200)
    create(@Req() req: ApiRequest, @Body() body: unknown) {
      return this.save(req, body);
    }
    @Patch(":id")
    update(
      @Req() req: ApiRequest,
      @Param("id") id: string,
      @Body() body: unknown,
    ) {
      return this.save(req, body, validated(z.uuid(), id));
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
    async save(req: ApiRequest, body: unknown, id?: string) {
      const patch = id ? validated(editSlot, body) : validated(slotInput, body);
      return slotResult.parse(
        await owned(this.db, req, async (tx, user) =>
          writeCalendar(tx, req, user, patch, async () => {
            let fields = {};
            if (id) {
              const old = (
                await tx.query(
                  `SELECT * FROM ${table} WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL FOR UPDATE`,
                  [id, user],
                )
              ).rows[0];
              if (!old) throw missing();
              const row = shape(old);
              fields = {
                start_at: row.start_at,
                end_at: row.end_at,
                notes: row.notes,
              };
            }
            const {
              start_at,
              end_at,
              notes = "",
            } = validated(slotInput, { ...fields, ...patch });
            validateRange(start_at, end_at);
            if (
              table === "vacations" &&
              (await conflicts(tx, user, start_at, end_at)).overlaps.length
            )
              throw unavailable();
            const values = [user, start_at, end_at, notes];
            const result = id
              ? await tx.query(
                  `UPDATE ${table} SET start_at=$2,end_at=$3,notes=$4 WHERE user_id=$1 AND id=$5 RETURNING *`,
                  [...values, id],
                )
              : await tx.query(
                  `INSERT INTO ${table}(user_id,start_at,end_at,notes) VALUES ($1,$2,$3,$4) RETURNING *`,
                  values,
                );
            const item = shape(result.rows[0]);
            await event(
              tx,
              user,
              item.id,
              path + (id ? ".updated" : ".created"),
              req,
            );
            return item;
          }),
        ),
      );
    }
    @Delete(":id")
    async remove(
      @Req() req: ApiRequest,
      @Param("id") raw: string,
      @Body() body: unknown,
    ) {
      const id = validated(z.uuid(), raw);
      validated(emptyCommand, body ?? {});
      return slotRemoved.parse(
        await owned(this.db, req, async (tx, user) =>
          writeCalendar(tx, req, user, { id }, async () => {
            const result = await tx.query(
              `UPDATE ${table} SET deleted_at=now() WHERE user_id=$1 AND id=$2 AND deleted_at IS NULL`,
              [user, id],
            );
            if (!result.rowCount) throw missing();
            await event(tx, user, id, path + ".deleted", req);
            return { deleted: true };
          }),
        ),
      );
    }
  }
  return Slots;
}
export const AvailabilityController = slotController(
  "availability",
  "availabilities",
);
export const VacationsController = slotController("vacations", "vacations");

@Controller("client/availability")
export class AvailabilityRangeController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Post("range")
  @HttpCode(200)
  async range(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(availableRange, body);
    const { from_date, to_date, start_time, end_time, notes = "" } = input;
    const days = (Date.parse(to_date) - Date.parse(from_date)) / 86400000 + 1;
    if (days < 1 || days > 366 || start_time >= end_time)
      throw new Failure(400, "INVALID_TIME_RANGE", "请检查日期和每日可约时段");
    return this.db.transaction(async (tx) => {
      const { user_id: user } = await requireSession(tx, req);
      const data = await writeCalendar(tx, req, user, input, async () => {
        const { rows } = await tx.query(
          `INSERT INTO availabilities(user_id,start_at,end_at,notes)
       SELECT p.user_id, (($2::date+i)+$3::time) AT TIME ZONE timezone, (($2::date+i)+$4::time) AT TIME ZONE timezone,$5
       FROM user_profiles p CROSS JOIN generate_series(0,$6::int-1) i WHERE p.user_id=$1 ORDER BY i RETURNING *`,
          [user, from_date, start_time, end_time, notes, days],
        );
        if (rows.length !== days) throw missing();
        if (
          rows.some(
            ({ start_at, end_at }) =>
              start_at.getUTCFullYear() < 1 || end_at.getUTCFullYear() > 9999,
          )
        ) {
          throw new Failure(400, "INVALID_TIME_RANGE", "日期超出支持范围");
        }
        await tx.query(
          `INSERT INTO business_events(user_id,entity_id,action,request_id)
      SELECT $1,id,'availability.created',$3 FROM unnest($2::uuid[]) id`,
          [user, rows.map((r) => r.id), req.request_id],
        );
        return { items: rows.map(shape) };
      });
      return rangeCreated.parse({ request_id: req.request_id, data });
    });
  }
}
