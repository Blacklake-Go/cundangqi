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
import type { PoolClient, QueryResultRow } from "pg";
import { z } from "zod";
import {
  todo,
  todoBulkInput,
  todoBulkResult,
  todoCompleteInput,
  todoCreateInput,
  todoDeleted,
  todoDeleteInput,
  todoList,
  todoListQuery,
  todoResult,
  todoUpdateInput,
  type Todo,
  type TodoCreateInput,
  type TodoUpdateInput,
} from "@cundangqi/contracts";
import { assertTaskStatusTransition } from "@cundangqi/domain";
import { requireSession, validated } from "./auth-common";
import { executeCommand } from "./commands";
import { Database } from "./db";
import { Failure, type ApiRequest } from "./http";

const missing = () =>
  new Failure(404, "RESOURCE_NOT_FOUND", "待办或关联记录不存在");
const columns = `SELECT t.id,t.title,t.category,t.priority,t.status,t.due_at,t.reminder,t.remind_at,
 t.note,t.schedule_id,t.client_id,t.followup_id,t.created_at,t.updated_at,t.completed_at,
 s.title AS schedule_title,c.name AS client_name,
 CASE WHEN t.status='done' THEN 'done' WHEN t.due_at<statement_timestamp() THEN 'overdue' ELSE 'pending' END AS state
 FROM todos t
 LEFT JOIN schedules s ON (s.id,s.user_id)=(t.schedule_id,t.user_id) AND s.deleted_at IS NULL
 LEFT JOIN clients c ON (c.id,c.user_id)=(t.client_id,t.user_id) AND c.deleted_at IS NULL`;

function record(row: QueryResultRow) {
  return todo.parse({
    ...row,
    due_at: row.due_at?.toISOString() ?? null,
    remind_at: row.remind_at?.toISOString() ?? null,
    completed_at: row.completed_at?.toISOString() ?? null,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  });
}

async function readOne(tx: PoolClient, user: string, id: string, lock = false) {
  const { rows } = await tx.query(
    `${columns} WHERE t.user_id=$1 AND t.id=$2 AND t.deleted_at IS NULL ${lock ? "FOR UPDATE OF t" : ""}`,
    [user, id],
  );
  if (!rows.length) throw missing();
  return record(rows[0]);
}

async function checkRelations(
  tx: PoolClient,
  user: string,
  input: TodoUpdateInput,
) {
  for (const [table, id] of [
    ["schedules", input.schedule_id],
    ["clients", input.client_id],
    ["business_followups", input.followup_id],
  ] as const) {
    if (
      id &&
      !(
        await tx.query(
          `SELECT 1 FROM ${table} WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL FOR SHARE`,
          [id, user],
        )
      ).rowCount
    )
      throw missing();
  }
}

async function save(
  tx: PoolClient,
  user: string,
  requestId: string,
  input: TodoCreateInput,
  previous?: Todo,
) {
  await checkRelations(tx, user, input);
  if (!previous)
    await tx.query(
      `INSERT INTO todo_categories(user_id,code,label)
    VALUES ($1,'notice','商务通告'),($1,'work','工作安排'),($1,'life','个人生活') ON CONFLICT DO NOTHING`,
      [user],
    );
  const values = [
    user,
    input.title,
    input.category ?? "notice",
    input.priority ?? "high",
    input.due_at ?? null,
    input.reminder ?? "none",
    input.note ?? "",
    input.schedule_id ?? null,
    input.client_id ?? null,
    input.followup_id ?? null,
  ];
  // PostgreSQL evaluates same-day reminders in the owner's local civil time.
  const reminderAt = `CASE $6::text
   WHEN '30m' THEN $5::timestamptz-interval '30 minutes'
   WHEN '1h' THEN $5::timestamptz-interval '1 hour'
   WHEN '09:00' THEN (SELECT (($5::timestamptz AT TIME ZONE timezone)::date + time '09:00') AT TIME ZONE timezone FROM user_profiles WHERE user_id=$1)
   END`;
  const result = previous
    ? await tx.query(
        `UPDATE todos SET title=$2,category=$3,priority=$4,due_at=$5,reminder=$6,note=$7,
      schedule_id=$8,client_id=$9,followup_id=$10,remind_at=${reminderAt},updated_at=clock_timestamp()
      WHERE user_id=$1 AND id=$11 AND deleted_at IS NULL RETURNING id,status`,
        [...values, previous.id],
      )
    : await tx.query(
        `INSERT INTO todos(user_id,title,category,priority,due_at,reminder,note,schedule_id,client_id,followup_id,remind_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,${reminderAt}) RETURNING id,status`,
        values,
      );
  const { id, status } = result.rows[0];
  await tx.query(
    `INSERT INTO todo_status_events(todo_id,user_id,request_id,event_type,from_status,to_status)
    VALUES ($1,$2,$3,$4,$5,$6)`,
    [
      id,
      user,
      requestId,
      previous ? "updated" : "created",
      previous?.status ?? null,
      status,
    ],
  );
  return readOne(tx, user, id);
}

async function setCompleted(
  tx: PoolClient,
  user: string,
  requestId: string,
  ids: string[],
  completed: boolean,
) {
  // Lock the full set in a deterministic order before changing any member.
  const { rows } = await tx.query<{ status: Todo["status"] }>(
    `SELECT status FROM todos
    WHERE user_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE`,
    [user, ids],
  );
  if (rows.length !== ids.length) throw missing();
  const next = completed ? "done" : "todo";
  for (const row of rows) assertTaskStatusTransition(row.status, next);
  const result = await tx.query(
    `WITH changed AS (
    UPDATE todos SET status=$3,updated_at=clock_timestamp(),completed_at=CASE WHEN $3::text='done' THEN clock_timestamp() END
    WHERE user_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL AND status<>$3
    RETURNING id,user_id,status)
    INSERT INTO todo_status_events(todo_id,user_id,request_id,event_type,from_status,to_status)
    SELECT id,user_id,$4,$5,$6,status FROM changed`,
    [
      user,
      ids,
      next,
      requestId,
      completed ? "completed" : "reopened",
      completed ? "todo" : "done",
    ],
  );
  return { updated: result.rowCount ?? 0 };
}

type Operation<T> = (tx: PoolClient, user: string) => Promise<T>;

@Controller("client")
export class TodoController {
  constructor(@Inject(Database) private readonly db: Database) {}
  private async run<T>(
    req: ApiRequest,
    action: Operation<T>,
    command?: object,
  ) {
    const data = await this.db.transaction(async (tx) => {
      const { user_id } = await requireSession(tx, req);
      return command
        ? executeCommand(tx, req, user_id, command, () => action(tx, user_id))
        : action(tx, user_id);
    });
    return { request_id: req.request_id, data };
  }

  @Get("todos")
  async list(@Req() req: ApiRequest, @Query() query: unknown) {
    const q = validated(todoListQuery, query);
    const page = q.page ?? 1,
      page_size = q.page_size ?? 20;
    const order = {
      due_asc: "due_at ASC NULLS LAST",
      due_desc: "due_at DESC NULLS LAST",
      created_desc: "created_at DESC",
    }[q.sort ?? "due_asc"];
    return todoList.parse(
      await this.run(req, async (tx, user) => {
        const { rows } = await tx.query(
          `WITH matches AS (
       ${columns}
       JOIN todo_categories cat ON (cat.user_id,cat.code)=(t.user_id,t.category)
       JOIN user_profiles p ON p.user_id=t.user_id
       WHERE t.user_id=$1 AND t.deleted_at IS NULL
         AND ($2::date IS NULL OR (t.due_at>=($2::date::timestamp AT TIME ZONE p.timezone)
           AND t.due_at<(($2::date+1)::timestamp AT TIME ZONE p.timezone)))
         AND ($3::text IS NULL OR t.category=$3) AND ($4::text IS NULL OR t.priority=$4)
         AND ($5::text IS NULL OR strpos(lower(concat_ws(' ',t.title,cat.label,
           to_char(t.due_at AT TIME ZONE p.timezone,'YYYY-MM-DD HH24:MI'),
           CASE WHEN t.status='done' THEN '已完成' WHEN t.due_at<statement_timestamp() THEN '已逾期' ELSE '未完成' END)),lower($5))>0)
      ), filtered AS (SELECT * FROM matches WHERE ($6::text='all' OR state=$6))
      SELECT totals.counts,items.* FROM (
        SELECT json_build_object('total',count(*),'done_count',count(*) FILTER (WHERE state='done'),
            'overdue_count',count(*) FILTER (WHERE state='overdue')) counts FROM filtered
      ) totals LEFT JOIN (SELECT * FROM filtered ORDER BY ${order},id LIMIT $7 OFFSET $8) items ON true
      ORDER BY ${order},id`,
          [
            user,
            q.date ?? null,
            q.category ?? null,
            q.priority ?? null,
            q.q?.trim() || null,
            q.state ?? "all",
            page_size,
            (page - 1) * page_size,
          ],
        );
        const counts = rows[0].counts;
        const items = rows
          .filter((r) => r.id)
          .map((r) => {
            delete r.counts;
            return record(r);
          });
        return { ...counts, page, page_size, items };
      }),
    );
  }

  @Get("todos/:id")
  async detail(@Req() req: ApiRequest, @Param("id") raw: string) {
    const id = validated(z.uuid(), raw);
    return todoResult.parse(
      await this.run(req, (tx, user) => readOne(tx, user, id)),
    );
  }

  @Post("todos")
  @HttpCode(200)
  async create(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(todoCreateInput, body);
    return todoResult.parse(
      await this.run(
        req,
        (tx, user) => save(tx, user, req.request_id, input),
        input,
      ),
    );
  }

  @Patch("todos/:id")
  async update(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const id = validated(z.uuid(), raw);
    const patch = validated(todoUpdateInput, body);
    return todoResult.parse(
      await this.run(
        req,
        async (tx, user) => {
          const current = await readOne(tx, user, id, true);
          const {
            title,
            category,
            priority,
            due_at,
            reminder,
            note,
            schedule_id,
            client_id,
            followup_id,
          } = current;
          const input = validated(todoCreateInput, {
            title,
            category,
            priority,
            due_at,
            reminder,
            note,
            schedule_id,
            client_id,
            followup_id,
            ...patch,
          });
          return save(tx, user, req.request_id, input, current);
        },
        { id, ...patch },
      ),
    );
  }

  @Post("todos/:id/update")
  @HttpCode(200)
  updateWechat(
    @Req() req: ApiRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.update(req, id, body);
  }

  @Post("todos/:id/complete")
  @HttpCode(200)
  async complete(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const id = validated(z.uuid(), raw);
    const { completed } = validated(todoCompleteInput, body);
    return todoResult.parse(
      await this.run(
        req,
        async (tx, user) => {
          await setCompleted(tx, user, req.request_id, [id], completed);
          return readOne(tx, user, id);
        },
        { id, completed },
      ),
    );
  }

  @Post("todos/bulk-complete")
  @HttpCode(200)
  async bulkComplete(@Req() req: ApiRequest, @Body() body: unknown) {
    const { ids } = validated(todoBulkInput, body);
    return todoBulkResult.parse(
      await this.run(
        req,
        (tx, user) => setCompleted(tx, user, req.request_id, ids, true),
        { ids },
      ),
    );
  }

  @Delete("todos/:id")
  async remove(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const id = validated(z.uuid(), raw);
    validated(todoDeleteInput, body === undefined ? {} : body);
    return todoDeleted.parse(
      await this.run(
        req,
        async (tx, user) => {
          const deleted = await tx.query(
            `WITH removed AS (
       UPDATE todos SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
       WHERE user_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id,user_id,status)
       INSERT INTO todo_status_events(todo_id,user_id,request_id,event_type,from_status,to_status)
       SELECT id,user_id,$3,'deleted',status,status FROM removed`,
            [user, id, req.request_id],
          );
          if (!deleted.rowCount) throw missing();
          return { deleted: true };
        },
        { id },
      ),
    );
  }
}
