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
  clientCreateInput,
  clientList,
  clientListQuery,
  clientResult,
  clientUpdateInput,
  emptyCommand,
  followupCreateInput,
  followupDeleted,
  followupDraft,
  followupList,
  followupListQuery,
  followupLogInput,
  followupResult,
  followupUpdateInput,
  type ClientUpdateInput,
  type FollowupUpdateInput,
} from "@cundangqi/contracts";
import { Database } from "./db";
import { executeCommand } from "./commands";
import { validated } from "./auth-common";
import { owned, event, writeCalendar, missing } from "./business";
import { openContact, sealContact, type Contact } from "./contact-cipher";
import { Failure, type ApiRequest } from "./http";

type Context = { tx: PoolClient; user: string; req: ApiRequest };
const idOf = (raw: string) => validated(z.uuid(), raw).toLowerCase();
const consumed = () =>
  new Failure(409, "FOLLOWUP_CONVERTED", "该线索已转为档期");
const at = (v: Date | null) => v?.toISOString() ?? null;

function track({ tx, user, req }: Context, id: string, action: string) {
  return event(tx, user, id, action, req);
}

function mask(value: string) {
  if (!value) return "";
  const plain = value.replace(/[\s()-]/g, "");
  return plain.length >= 8
    ? plain.slice(0, 3) + "****" + plain.slice(-4)
    : "****";
}

function contactBytes(
  user: string,
  id: string,
  kind: "client" | "followup" | "draft",
  patch: Partial<Contact>,
  existing?: Contact,
) {
  const data = {
    contact: patch.contact ?? existing?.contact ?? "",
    phone: patch.phone ?? existing?.phone ?? "",
    wechat: patch.wechat ?? existing?.wechat ?? "",
    email: patch.email ?? existing?.email ?? "",
  };
  return Object.values(data).some(Boolean) || existing
    ? sealContact(user, id, kind, data)
    : null;
}

const cardSql = `SELECT c.id,c.name,c.notes,c.created_at,c.updated_at,cc.encrypted_contact,
 CASE WHEN c.deleted_at IS NULL THEN 'active' ELSE 'archived' END status,
 h.collaboration_count,h.last_cooperation_at
 FROM clients c LEFT JOIN client_contacts cc ON (cc.client_id,cc.user_id)=(c.id,c.user_id)
 CROSS JOIN LATERAL (SELECT count(*)::int collaboration_count,max(start_at) last_cooperation_at
   FROM client_collaboration_history h WHERE h.user_id=c.user_id AND h.client_id=c.id AND h.status<>'cancelled') h
 WHERE c.user_id=$1`;

function clientCard(row: QueryResultRow, contact: Contact) {
  return {
    id: row.id,
    name: row.name,
    contact: contact.contact,
    phone: mask(contact.phone),
    status: row.status,
    collaboration_count: row.collaboration_count,
    last_cooperation_at: at(row.last_cooperation_at),
    created_at: at(row.created_at),
    updated_at: at(row.updated_at),
  };
}

async function readClient(ctx: Context, id: string) {
  const { tx, user } = ctx;
  const row = (
    await tx.query(cardSql + " AND c.id=$2 FOR SHARE OF c", [user, id])
  ).rows[0];
  if (!row) throw missing();
  const contact = openContact(user, id, "client", row.encrypted_contact);
  const history = await tx.query(
    `SELECT schedule_id,title,status,start_at,end_at,currency,quote_amount
  FROM client_collaboration_history WHERE user_id=$1 AND client_id=$2 ORDER BY start_at DESC,schedule_id`,
    [user, id],
  );
  const quotes = await tx.query(
    `SELECT currency,
    CASE WHEN NOT bool_or(quote_amount IS NULL AND schedule_status<>'cancelled')
      THEN sum(quote_amount) FILTER (WHERE schedule_status<>'cancelled') END quote_amount,
    sum(received) received,
    CASE WHEN NOT bool_or(outstanding IS NULL OR (schedule_status='cancelled' AND received>0))
      THEN sum(outstanding) FILTER (WHERE schedule_status<>'cancelled') END outstanding
   FROM settlement_records WHERE user_id=$1 AND client_id=$2 AND (schedule_status<>'cancelled' OR received>0)
   GROUP BY currency ORDER BY currency`,
    [user, id],
  );
  if (row.encrypted_contact) await track(ctx, id, "client_contact_viewed");
  return {
    ...clientCard(row, contact),
    ...contact,
    notes: row.notes,
    history: history.rows.map((r) => ({
      ...r,
      start_at: at(r.start_at),
      end_at: at(r.end_at),
    })),
    quotes: quotes.rows,
  };
}

async function saveClient(
  ctx: Context,
  input: ClientUpdateInput,
  existingId?: string,
) {
  const { tx, user } = ctx,
    id = existingId ?? randomUUID();
  if (existingId) {
    const changed = await tx.query(
      `UPDATE clients SET name=coalesce($3,name),notes=coalesce($4,notes),updated_at=clock_timestamp()
    WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`,
      [id, user, input.name, input.notes],
    );
    if (!changed.rowCount) throw missing();
  } else {
    await tx.query(
      "INSERT INTO clients(id,user_id,name,notes) VALUES($1,$2,$3,$4)",
      [id, user, input.name, input.notes ?? ""],
    );
  }
  if (
    ["contact", "email", "phone", "wechat"].some((field) =>
      Object.hasOwn(input, field),
    )
  ) {
    const previous = (
      await tx.query(
        "SELECT encrypted_contact FROM client_contacts WHERE user_id=$1 AND client_id=$2",
        [user, id],
      )
    ).rows[0];
    const encrypted = contactBytes(
      user,
      id,
      "client",
      input,
      previous && openContact(user, id, "client", previous.encrypted_contact),
    );
    if (encrypted)
      await tx.query(
        `INSERT INTO client_contacts(user_id,client_id,encrypted_contact) VALUES($1,$2,$3)
     ON CONFLICT(client_id,user_id) DO UPDATE SET encrypted_contact=excluded.encrypted_contact`,
        [user, id, encrypted],
      );
  }
  await track(ctx, id, existingId ? "client_updated" : "client_created");
  return id;
}

async function archive(ctx: Context, id: string, restore: boolean) {
  const { tx, user } = ctx;
  const row = (
    await tx.query(
      "SELECT deleted_at FROM clients WHERE id=$1 AND user_id=$2 FOR UPDATE",
      [id, user],
    )
  ).rows[0];
  if (!row) throw missing();
  if (!!row.deleted_at !== restore) return id;
  if (!restore) {
    const inUse = await tx.query(
      `SELECT 1 WHERE EXISTS (SELECT FROM schedules WHERE user_id=$1 AND client_id=$2)
     OR EXISTS (SELECT FROM business_followups WHERE user_id=$1 AND client_id=$2 AND deleted_at IS NULL)
     OR EXISTS (SELECT FROM todos WHERE user_id=$1 AND client_id=$2 AND deleted_at IS NULL)
     OR EXISTS (SELECT FROM schedule_drafts WHERE user_id=$1 AND fields->>'client_id'=$2::text AND consumed_at IS NULL)`,
      [user, id],
    );
    if (inUse.rowCount)
      throw new Failure(409, "CLIENT_IN_USE", "客户仍有关联记录");
  }
  await tx.query(
    "UPDATE clients SET deleted_at=CASE WHEN $3 THEN NULL ELSE clock_timestamp() END,updated_at=clock_timestamp() WHERE user_id=$1 AND id=$2",
    [user, id, restore],
  );
  await track(ctx, id, restore ? "client_restored" : "client_archived");
  return id;
}

const leadSql = `SELECT f.*,l.log_count,l.last_followup_at
 FROM business_followups f CROSS JOIN LATERAL (
   SELECT count(*)::int log_count,max(created_at) last_followup_at FROM followup_logs
   WHERE user_id=f.user_id AND followup_id=f.id) l
 WHERE f.user_id=$1 AND f.deleted_at IS NULL`;

function leadCard(row: QueryResultRow, contact: Contact) {
  return {
    id: row.id,
    client_id: row.client_id,
    client_name: row.client_name,
    content: row.content,
    quote_amount: row.quote_amount,
    currency: row.currency,
    contact: contact.contact,
    phone: mask(contact.phone),
    stage: row.stage,
    next_followup_at: at(row.next_followup_at),
    created_at: at(row.created_at),
    updated_at: at(row.updated_at),
    last_followup_at: at(row.last_followup_at),
    log_count: row.log_count,
  };
}

async function readLead(ctx: Context, id: string) {
  const { user, tx } = ctx;
  const row = (
    await tx.query(leadSql + " AND f.id=$2 FOR SHARE OF f", [user, id])
  ).rows[0];
  if (!row) throw missing();
  const contact = openContact(user, id, "followup", row.encrypted_contact);
  const logs = (
    await tx.query(
      `SELECT id,method,summary,stage_after,next_followup_at,created_at FROM followup_logs
   WHERE user_id=$1 AND followup_id=$2 ORDER BY created_at DESC,id`,
      [user, id],
    )
  ).rows;
  if (row.encrypted_contact) await track(ctx, id, "followup_contact_viewed");
  return {
    ...leadCard(row, contact),
    phone: contact.phone,
    notes: row.notes,
    logs: logs.map((l) => ({
      ...l,
      created_at: at(l.created_at),
      next_followup_at: at(l.next_followup_at),
    })),
  };
}

async function lockLead({ tx, user }: Context, id: string) {
  const row = (
    await tx.query(
      "SELECT * FROM business_followups WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL FOR UPDATE",
      [id, user],
    )
  ).rows[0];
  if (!row) throw missing();
  if (row.stage === "converted") throw consumed();
  return row;
}

async function checkClient({ tx, user }: Context, id?: string | null) {
  if (!id) return;
  if (
    !(
      await tx.query(
        "SELECT 1 FROM clients WHERE user_id=$1 AND id=$2 AND deleted_at IS NULL FOR SHARE",
        [user, id],
      )
    ).rowCount
  )
    throw missing();
}

async function saveLead(
  ctx: Context,
  input: FollowupUpdateInput,
  existingId?: string,
) {
  const { tx, user } = ctx,
    id = existingId ?? randomUUID();
  const current = existingId ? await lockLead(ctx, id) : {};
  const value = { ...current, ...input };
  await checkClient(ctx, value.client_id);
  const encrypted = contactBytes(
    user,
    id,
    "followup",
    input,
    current.encrypted_contact &&
      openContact(user, id, "followup", current.encrypted_contact),
  );
  const params = [
    user,
    id,
    value.client_id,
    value.client_name,
    value.content,
    value.quote_amount,
    value.currency ?? "CNY",
    value.stage ?? "initial_contact",
    value.next_followup_at,
    encrypted,
    value.notes ?? "",
  ];
  if (existingId) {
    await tx.query(
      `UPDATE business_followups SET client_id=$3,client_name=$4,content=$5,quote_amount=$6,
    currency=$7,stage=$8,next_followup_at=$9,encrypted_contact=$10,notes=$11,updated_at=clock_timestamp()
    WHERE user_id=$1 AND id=$2`,
      params,
    );
  } else {
    await tx.query(
      `WITH created AS (
    INSERT INTO business_followups(user_id,id,client_id,client_name,content,quote_amount,currency,stage,next_followup_at,encrypted_contact,notes)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *)
    INSERT INTO followup_logs(user_id,followup_id,method,summary,stage_after,next_followup_at)
     SELECT user_id,id,'created','创建商务跟进：'||content,stage,next_followup_at FROM created`,
      params,
    );
  }
  await track(ctx, id, existingId ? "followup_updated" : "followup_created");
  return id;
}

async function makeDraft(ctx: Context, id: string) {
  const { tx, user } = ctx;
  const lead = await lockLead(ctx, id);
  await checkClient(ctx, lead.client_id);
  const prior = (
    await tx.query(
      "SELECT id,consumed_at FROM schedule_drafts WHERE user_id=$1 AND followup_id=$2 FOR UPDATE",
      [user, id],
    )
  ).rows[0];
  if (prior?.consumed_at) throw consumed();
  const draftId = prior?.id ?? randomUUID();
  const contact = openContact(user, id, "followup", lead.encrypted_contact);
  const encrypted = contactBytes(user, draftId, "draft", contact);
  const fields = {
    title: lead.content,
    client_id: lead.client_id,
    client_name: lead.client_name,
    quote_amount: lead.quote_amount,
    currency: lead.currency,
    category: lead.content.includes("直播")
      ? "直播"
      : lead.content.includes("主持")
        ? "主持"
        : "拍摄",
    next_followup_at: at(lead.next_followup_at),
    notes: lead.notes,
  };
  await tx.query(
    `INSERT INTO schedule_drafts(user_id,id,followup_id,fields,encrypted_contact)
  VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,followup_id) DO UPDATE
    SET fields=excluded.fields,encrypted_contact=excluded.encrypted_contact`,
    [user, draftId, id, fields, encrypted],
  );
  await track(ctx, id, "followup_drafted");
  return draftId;
}

async function readDraft(ctx: Context, id: string) {
  const { tx, user } = ctx;
  const row = (
    await tx.query(
      "SELECT followup_id,fields,encrypted_contact,consumed_at FROM schedule_drafts WHERE user_id=$1 AND id=$2 FOR SHARE",
      [user, id],
    )
  ).rows[0];
  if (!row) throw missing();
  if (row.consumed_at) throw consumed();
  const { contact, phone } = openContact(
    user,
    id,
    "draft",
    row.encrypted_contact,
  );
  if (row.encrypted_contact) await track(ctx, id, "draft_contact_viewed");
  return {
    draft_id: id,
    followup_id: row.followup_id,
    fields: { ...row.fields, contact, phone },
  };
}

@Controller("client")
export class ClientsController {
  constructor(@Inject(Database) private readonly db: Database) {}
  private async run<T>(req: ApiRequest, fn: (c: Context) => Promise<T>) {
    return owned(this.db, req, (tx, user) => fn({ tx, user, req }));
  }
  // Only the stable identifier enters the command cache, never contact or note text.
  private write<T>(
    req: ApiRequest,
    input: object,
    cmd: (c: Context) => Promise<string>,
    read: (c: Context, id: string) => Promise<T>,
  ) {
    return this.run(req, async (c) => {
      const key = await executeCommand(c.tx, req, c.user, input, () => cmd(c));
      return read(c, key);
    });
  }

  @Get("clients")
  async clients(@Req() req: ApiRequest, @Query() query: unknown) {
    const {
      page = 1,
      page_size = 20,
      status = "active",
      q = "",
    } = validated(clientListQuery, query);
    return clientList.parse(
      await this.run(req, async (ctx) => {
        const { tx, user } = ctx;
        // Substring search includes encrypted contacts. Limit resident rows to a single cursor batch.
        await tx.query(
          "DECLARE directory NO SCROLL CURSOR FOR " +
            cardSql +
            " ORDER BY c.updated_at DESC,c.id",
          [user],
        );
        const items = [],
          counts = { active: 0, archived: 0 };
        let readPrivate = false;
        while (true) {
          const { rows } = await tx.query("FETCH 100 FROM directory");
          for (const row of rows) {
            readPrivate ||= !!row.encrypted_contact;
            const contact = openContact(
              user,
              row.id,
              "client",
              row.encrypted_contact,
            );
            if (
              q &&
              ![
                row.name,
                contact.contact,
                contact.phone,
                contact.phone.replace(/[\s()-]/g, ""),
              ].some((s) => s.toLowerCase().includes(q.toLowerCase()))
            )
              continue;
            const state: "active" | "archived" = row.status;
            const offset = counts[state]++;
            if (
              state === status &&
              offset >= (page - 1) * page_size &&
              items.length < page_size
            )
              items.push(clientCard(row, contact));
          }
          if (rows.length < 100) break;
        }
        if (readPrivate) await track(ctx, user, "client_directory_viewed");
        return {
          items,
          total: counts[status],
          active_count: counts.active,
          archived_count: counts.archived,
          page,
          page_size,
        };
      }),
    );
  }
  @Get("clients/:id")
  async clientDetail(@Req() req: ApiRequest, @Param("id") id: string) {
    return clientResult.parse(
      await this.run(req, (c) => readClient(c, idOf(id))),
    );
  }
  @Post("clients")
  @HttpCode(200)
  async createClient(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(clientCreateInput, body);
    return clientResult.parse(
      await this.write(req, input, (c) => saveClient(c, input), readClient),
    );
  }
  @Patch("clients/:id")
  async updateClient(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const id = idOf(raw),
      input = validated(clientUpdateInput, body);
    return clientResult.parse(
      await this.write(req, input, (c) => saveClient(c, input, id), readClient),
    );
  }
  @Post("clients/:id/update")
  @HttpCode(200)
  updateClientWechat(
    @Req() req: ApiRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.updateClient(req, id, body);
  }
  @Delete("clients/:id")
  async archiveClient(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const id = idOf(raw),
      input = validated(emptyCommand, body === undefined ? {} : body);
    return clientResult.parse(
      await this.write(req, input, (c) => archive(c, id, false), readClient),
    );
  }
  @Post("clients/:id/restore")
  @HttpCode(200)
  async restoreClient(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const id = idOf(raw),
      input = validated(emptyCommand, body);
    return clientResult.parse(
      await this.write(req, input, (c) => archive(c, id, true), readClient),
    );
  }

  @Get("followups")
  async followups(@Req() req: ApiRequest, @Query() query: unknown) {
    const {
      page = 1,
      page_size = 20,
      q = "",
      stage = "all",
    } = validated(followupListQuery, query);
    return followupList.parse(
      await this.run(req, async (ctx) => {
        const { tx, user } = ctx;
        const result = await tx.query(
          `WITH filtered AS (${leadSql} AND ($2='all' OR f.stage=$2)
     AND strpos(lower(f.client_name||' '||f.content),lower($3))>0)
    SELECT * FROM (SELECT count(*)::int AS total FROM filtered) totals
     LEFT JOIN (SELECT * FROM filtered ORDER BY created_at DESC,id LIMIT $4 OFFSET $5) page ON true
    ORDER BY created_at DESC,id`,
          [user, stage, q, page_size, (page - 1) * page_size],
        );
        if (result.rows.some((row) => row.encrypted_contact))
          await track(ctx, user, "followup_list_viewed");
        return {
          items: result.rows
            .filter((r) => r.id)
            .map((r) =>
              leadCard(
                r,
                openContact(user, r.id, "followup", r.encrypted_contact),
              ),
            ),
          total: result.rows[0].total,
          page,
          page_size,
        };
      }),
    );
  }
  @Get("followups/:id")
  async followupDetail(@Req() req: ApiRequest, @Param("id") id: string) {
    return followupResult.parse(
      await this.run(req, (c) => readLead(c, idOf(id))),
    );
  }
  @Post("followups")
  @HttpCode(200)
  async createFollowup(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(followupCreateInput, body);
    return followupResult.parse(
      await this.write(req, input, (c) => saveLead(c, input), readLead),
    );
  }
  @Patch("followups/:id")
  async updateFollowup(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const id = idOf(raw),
      input = validated(followupUpdateInput, body);
    return followupResult.parse(
      await this.write(req, input, (c) => saveLead(c, input, id), readLead),
    );
  }
  @Post("followups/:id/update")
  @HttpCode(200)
  updateFollowupWechat(
    @Req() req: ApiRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.updateFollowup(req, id, body);
  }
  @Post("followups/:id/logs")
  @HttpCode(200)
  async addLog(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const id = idOf(raw),
      input = validated(followupLogInput, body);
    return followupResult.parse(
      await this.write(
        req,
        input,
        async (ctx) => {
          const current = await lockLead(ctx, id);
          const next =
            input.next_followup_at === undefined
              ? current.next_followup_at
              : input.next_followup_at;
          await ctx.tx.query(
            `WITH changed AS (
      UPDATE business_followups SET stage=$3,next_followup_at=$4,updated_at=clock_timestamp()
        WHERE user_id=$1 AND id=$2 RETURNING *)
      INSERT INTO followup_logs(user_id,followup_id,stage_after,next_followup_at,method,summary,created_at)
      SELECT user_id,id,stage,next_followup_at,$5,$6,clock_timestamp() FROM changed`,
            [
              ctx.user,
              id,
              input.stage_after,
              next,
              input.method,
              input.summary,
            ],
          );
          await track(ctx, id, "followup_logged");
          return id;
        },
        readLead,
      ),
    );
  }
  @Delete("followups/:id")
  async deleteFollowup(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const id = idOf(raw),
      input = validated(emptyCommand, body === undefined ? {} : body);
    return followupDeleted.parse(
      await this.write(
        req,
        input,
        async (ctx) => {
          const { tx, user } = ctx;
          await lockLead(ctx, id);
          const links = await tx.query(
            `SELECT 1 WHERE EXISTS(SELECT FROM schedule_drafts WHERE user_id=$1 AND followup_id=$2)
      OR EXISTS(SELECT FROM todos WHERE user_id=$1 AND followup_id=$2 AND deleted_at IS NULL)`,
            [user, id],
          );
          if (links.rowCount)
            throw new Failure(409, "FOLLOWUP_IN_USE", "线索仍有关联记录");
          await tx.query(
            "UPDATE business_followups SET deleted_at=clock_timestamp() WHERE user_id=$1 AND id=$2",
            [user, id],
          );
          await track(ctx, id, "followup_deleted");
          return id;
        },
        async () => ({ deleted: true }),
      ),
    );
  }
  @Post("followups/:id/convert-to-schedule")
  @HttpCode(200)
  async convert(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const id = idOf(raw),
      input = validated(emptyCommand, body);
    return followupDraft.parse(
      await this.run(req, async (c) => {
        const draftId = await writeCalendar(c.tx, req, c.user, input, () =>
          makeDraft(c, id),
        );
        return readDraft(c, draftId);
      }),
    );
  }
}
