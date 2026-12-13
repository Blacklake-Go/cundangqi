import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import type { PoolClient } from "pg";
import {
  reminderList,
  reminderSettings,
  todoDeleteInput,
} from "@cundangqi/contracts";
import { Database } from "./db";
import { validated } from "./auth-common";
import type { ApiRequest } from "./http";
import { owned, missing, event, type Work } from "./business";
import { executeCommand } from "./commands";

async function materialize(tx: PoolClient, user: string) {
  await tx.query(
    `INSERT INTO reminders(user_id,kind,source_id,trigger_at)
 SELECT $1,kind,source_id,trigger_at FROM active_reminders($1)
 ON CONFLICT(user_id,kind,source_id,trigger_at) DO NOTHING`,
    [user],
  );
}
async function settings(tx: PoolClient, user: string) {
  const prefs = await tx.query(
    "SELECT schedule,todo,collection,settlement FROM notification_preferences WHERE user_id=$1",
    [user],
  );
  return (
    prefs.rows[0] ?? {
      schedule: true,
      todo: true,
      collection: true,
      settlement: false,
    }
  );
}
async function list(tx: PoolClient, user: string) {
  const { rows } = await tx.query(
    `SELECT r.id,a.source_id,a.kind,a.title,a.trigger_at,a.due_at,
  a.location,a.amount,a.currency,r.read_at IS NOT NULL AS read
  FROM active_reminders($1) a JOIN reminders r USING(kind,source_id,trigger_at)
  WHERE r.user_id=$1 ORDER BY a.trigger_at DESC,r.id`,
    [user],
  );
  return {
    settings: await settings(tx, user),
    unread: rows.filter((row) => !row.read).length,
    items: rows.map(({ trigger_at, due_at, ...data }) => ({
      ...data,
      at: trigger_at.toISOString(),
      due_at: due_at.toISOString(),
    })),
  };
}

@Controller("client/reminders")
export class RemindersController {
  constructor(@Inject(Database) private readonly db: Database) {}
  private async load(
    req: ApiRequest,
    command?: { body: unknown; apply: Work<void> },
  ) {
    const result = await owned(this.db, req, async (tx, user) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,41))", [
        user,
      ]);
      if (command)
        await executeCommand(tx, req, user, command.body, async () => {
          await command.apply(tx, user);
          return true;
        });
      await materialize(tx, user);
      return list(tx, user);
    });
    return reminderList.parse(result);
  }
  @Get()
  index(@Req() req: ApiRequest) {
    return this.load(req);
  }
  @Get("settings")
  preferences(@Req() req: ApiRequest) {
    return owned(this.db, req, settings);
  }
  @Post("settings")
  @HttpCode(200)
  saveWechat(@Req() req: ApiRequest, @Body() raw: unknown) {
    return this.save(req, raw);
  }
  @Patch()
  save(@Req() req: ApiRequest, @Body() raw: unknown) {
    const body = validated(reminderSettings, raw);
    return this.load(req, {
      body,
      apply: async (tx, user) => {
        await tx.query(
          `INSERT INTO notification_preferences(user_id,schedule,todo,collection,settlement) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(user_id) DO UPDATE SET schedule=excluded.schedule,todo=excluded.todo,
    collection=excluded.collection,settlement=excluded.settlement,updated_at=clock_timestamp()`,
          [user, body.schedule, body.todo, body.collection, body.settlement],
        );
        await event(tx, user, user, "reminders.settings", req);
      },
    });
  }
  @Post("read-all")
  @HttpCode(200)
  readAll(@Req() req: ApiRequest, @Body() raw: unknown) {
    return this.mark(req, raw, null);
  }
  @Post(":id/read")
  @HttpCode(200)
  read(@Req() req: ApiRequest, @Body() raw: unknown, @Param("id") id: string) {
    return this.mark(req, raw, validated(z.uuid(), id));
  }
  private mark(req: ApiRequest, raw: unknown, id: string | null) {
    const body = validated(todoDeleteInput, raw);
    return this.load(req, {
      body,
      apply: async (tx, user) => {
        if (!id) await materialize(tx, user);
        const changed = await tx.query(
          `UPDATE reminders r SET read_at=coalesce(r.read_at,clock_timestamp())
    FROM active_reminders($1) a WHERE r.user_id=$1 AND (r.kind,r.source_id,r.trigger_at)=(a.kind,a.source_id,a.trigger_at)
    AND (($2::uuid IS NULL AND r.read_at IS NULL) OR r.id=$2)`,
          [user, id],
        );
        if (id && !changed.rowCount) throw missing();
        await event(
          tx,
          user,
          id ?? user,
          id ? "reminders.read" : "reminders.read_all",
          req,
        );
      },
    });
  }
}
