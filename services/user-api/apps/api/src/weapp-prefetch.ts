import { randomBytes } from "node:crypto";
import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import type { PoolClient, QueryResultRow } from "pg";
import type { z } from "zod";
import {
  legal,
  profile as profileContract,
  scheduleRecord,
  todo as todoContract,
  userSession,
  weappBackgroundFetchPayload,
  weappBackgroundFetchQuery,
  weappFetchTokenResult,
  workspaceBootstrapResult,
} from "@cundangqi/contracts";
import { digest, requireSession, validated } from "./auth-common";
import { Database } from "./db";
import { Failure, type ApiRequest } from "./http";
import { nearbyMinutes } from "./slots";
import { resolveWechatEnvCredentials } from "./wechat";

const MAX_FETCH_BYTES = 200 * 1024;
const OFFSETS = [-2, -1, 0, 1, 2];

function localDay(now: Date, timezone: string): string {
  const formatted = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function shiftCivilDay(day: string, delta: number): string {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function projectTodoRow(row: QueryResultRow) {
  const { local_day, ...fields } = row;
  void local_day;
  return todoContract.parse({
    ...fields,
    due_at: row.due_at?.toISOString() ?? null,
    remind_at: row.remind_at?.toISOString() ?? null,
    completed_at: row.completed_at?.toISOString() ?? null,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  });
}

function projectScheduleRow(row: QueryResultRow) {
  const { mode, unit_price, quantity, start_at, end_at, ...fields } = row;
  return scheduleRecord.parse({
    ...fields,
    start_at: start_at.toISOString(),
    end_at: end_at.toISOString(),
    pricing: mode ? { mode, unit_price, quantity } : null,
  });
}

async function readLegalData(tx: PoolClient) {
  const { rows } = await tx.query(
    `SELECT DISTINCT ON(kind) kind,id,version,content,effective_at
     FROM legal_documents WHERE effective_at<=now() ORDER BY kind,effective_at DESC`,
  );
  if (rows.length !== 2) return null;
  const data = Object.fromEntries(
    rows.map(({ kind, id, version, content, effective_at }) => [
      kind,
      { id, version, content, effective_at: effective_at.toISOString() },
    ]),
  );
  return legal.shape.data.parse(data);
}

async function readUserBootstrap(
  tx: PoolClient,
  userId: string,
  channel: "wechat" | "ios" | "android" | "web",
  channelAccountCode: string,
  onboardingCompleted: boolean,
) {
  const profileRes = await tx.query(
    `SELECT COALESCE(full_name,nickname) AS full_name,COALESCE(full_name,nickname) AS nickname,stage_name,avatar_url,avatar_source,
      (SELECT phone_masked FROM user_identity_credentials WHERE user_id=$1 AND provider='phone' AND revoked_at IS NULL) AS phone_masked,
      profession,timezone,currency,schedule_status,date_display,color,
      onboarding_completed_at IS NOT NULL AS onboarding_completed
     FROM user_profiles
     LEFT JOIN user_privacy_preferences USING(user_id)
     LEFT JOIN user_category_settings USING(user_id)
     WHERE user_id=$1`,
    [userId],
  );
  if (!profileRes.rowCount) {
    throw new Failure(404, "RESOURCE_NOT_FOUND", "资料不存在");
  }
  const {
    schedule_status,
    date_display,
    color,
    full_name,
    avatar_url,
    avatar_source,
    phone_masked,
    ...basic
  } = profileRes.rows[0];
  void full_name;
  void avatar_source;
  basic.avatar_url = avatar_url;
  basic.phone_masked = phone_masked;
  if (color) basic.category_colors = color;
  const parsedProfile = profileContract.shape.data.parse(
    schedule_status == null
      ? basic
      : { ...basic, schedule_status, date_display },
  );
  const parsedUser = userSession.parse({
    id: userId,
    channel,
    channel_account_code: channelAccountCode,
    onboarding_completed: onboardingCompleted,
  });

  const tz = parsedProfile.timezone || "Asia/Shanghai";
  const today = localDay(new Date(), tz);
  const dates = OFFSETS.map((d) => shiftCivilDay(today, d));
  const firstDate = dates[0]!;
  const lastDate = dates[dates.length - 1]!;

  const todosRes = await tx.query(
    `SELECT t.id,t.title,t.category,t.priority,t.status,t.due_at,t.reminder,t.remind_at,
      t.note,t.schedule_id,t.client_id,t.followup_id,t.created_at,t.updated_at,t.completed_at,
      s.title AS schedule_title,c.name AS client_name,
      CASE WHEN t.status='done' THEN 'done' WHEN t.due_at<statement_timestamp() THEN 'overdue' ELSE 'pending' END AS state,
      to_char(t.due_at AT TIME ZONE $4,'YYYY-MM-DD') AS local_day
     FROM todos t
     LEFT JOIN schedules s ON (s.id,s.user_id)=(t.schedule_id,t.user_id) AND s.deleted_at IS NULL
     LEFT JOIN clients c ON (c.id,c.user_id)=(t.client_id,t.user_id) AND c.deleted_at IS NULL
     WHERE t.user_id=$1 AND t.deleted_at IS NULL
       AND t.due_at >= ($2::date::timestamp AT TIME ZONE $4)
       AND t.due_at < (($3::date + 1)::timestamp AT TIME ZONE $4)
     ORDER BY t.due_at ASC NULLS LAST, t.id
     LIMIT 250`,
    [userId, firstDate, lastDate, tz],
  );
  const todosByDate: Record<string, ReturnType<typeof projectTodoRow>[]> = {};
  for (const d of dates) todosByDate[d] = [];
  for (const row of todosRes.rows) {
    const d = typeof row.local_day === "string" ? row.local_day : "";
    if (d && Array.isArray(todosByDate[d])) {
      todosByDate[d]!.push(projectTodoRow(row));
    }
  }

  const schedulesRes = await tx.query(
    `SELECT s.id,s.title,s.category,s.status,s.start_at,s.end_at,s.client_id,
      coalesce(c.name,s.client_name) AS client_name,s.location,s.work_description,s.notes,
      s.currency,s.deposit,s.balance,to_char(s.settlement_due,'YYYY-MM-DD') AS settlement_due,
      s.reminder,s.source,s.draft_id,s.quote_amount,p.mode,p.unit_price,p.quantity
     FROM schedules s
     LEFT JOIN clients c ON (c.id,c.user_id)=(s.client_id,s.user_id)
     LEFT JOIN schedule_pricing_items p ON (p.schedule_id,p.user_id)=(s.id,s.user_id) AND p.line_kind='base'
     WHERE s.user_id=$1 AND s.deleted_at IS NULL
       AND s.end_at > ($2::date::timestamp AT TIME ZONE $4)
       AND s.start_at < (($3::date + 1)::timestamp AT TIME ZONE $4)
     ORDER BY s.start_at, s.id
     LIMIT 150`,
    [userId, firstDate, lastDate, tz],
  );

  const leadsRes = await tx.query<{ total: number }>(
    "SELECT count(*)::int AS total FROM business_followups WHERE user_id=$1 AND deleted_at IS NULL",
    [userId],
  );

  const threshold = nearbyMinutes();
  const alertsRes = await tx.query<{ alerts: number }>(
    `WITH active AS (
      SELECT id,start_at,end_at
      FROM schedules WHERE user_id=$1 AND deleted_at IS NULL AND status IN ('pending','confirmed') AND end_at>now()
    ), pairs AS (
      SELECT b.id,
        min(extract(epoch FROM (b.start_at-a.end_at))) AS gap,
        max(extract(epoch FROM (least(a.end_at,b.end_at)-b.start_at))) AS overlap
      FROM active a JOIN active b ON (a.start_at,a.id)<(b.start_at,b.id)
        AND b.start_at<=a.end_at+make_interval(mins=>$2) AND b.start_at<>a.end_at
      GROUP BY b.id
    )
    SELECT (
      count(*) FILTER (WHERE overlap > 0) + count(*) FILTER (WHERE gap > 0)
    )::int AS alerts FROM pairs`,
    [userId, threshold ?? 0],
  );

  return {
    user: parsedUser,
    profile: parsedProfile,
    workspace: {
      today,
      dates,
      todos_by_date: todosByDate,
      schedules: schedulesRes.rows.map(projectScheduleRow),
      leads: leadsRes.rows[0]?.total ?? 0,
      alerts: alertsRes.rows[0]?.alerts ?? 0,
    },
  };
}

@Controller("client")
export class WeappPrefetchController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Post("weapp/fetch-token")
  @HttpCode(200)
  async issueFetchToken(@Req() req: ApiRequest) {
    return this.db.transaction(async (tx) => {
      const session = await requireSession(tx, req);
      if (session.channel !== "wechat") {
        throw new Failure(403, "FORBIDDEN", "仅支持微信小程序端");
      }
      const sessionRow = await tx.query<{ installation_id: string }>(
        "SELECT installation_id FROM user_sessions WHERE id=$1",
        [session.session_id],
      );
      const installationId = sessionRow.rows[0]?.installation_id;
      if (!installationId) {
        throw new Failure(401, "AUTH_REQUIRED", "会话状态无效");
      }
      const rawToken = randomBytes(32).toString("base64url");
      const saved = await tx.query<{ expires_at: Date }>(
        `INSERT INTO weapp_fetch_tokens(installation_id,user_id,token_hash,expires_at,updated_at)
         VALUES($1,$2,$3,clock_timestamp()+interval '30 days',clock_timestamp())
         ON CONFLICT (installation_id) DO UPDATE
         SET user_id=excluded.user_id,token_hash=excluded.token_hash,expires_at=excluded.expires_at,updated_at=excluded.updated_at
         RETURNING expires_at`,
        [installationId, session.user_id, digest(rawToken)],
      );
      return weappFetchTokenResult.parse({
        request_id: req.request_id,
        data: {
          token: rawToken,
          expires_at: saved.rows[0]!.expires_at.toISOString(),
        },
      });
    });
  }

  @Get("workspace/bootstrap")
  async workspaceBootstrap(
    @Req() req: ApiRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.set("Cache-Control", "private, no-store");
    return this.db.transaction(async (tx) => {
      const session = await requireSession(tx, req);
      const data = await readUserBootstrap(
        tx,
        session.user_id,
        session.channel as "wechat" | "ios" | "android" | "web",
        session.channel_account_code,
        session.onboarding_completed,
      );
      return workspaceBootstrapResult.parse({
        request_id: req.request_id,
        data,
      });
    });
  }

  private async handleBackgroundFetch(
    kind: "pre" | "periodic",
    query: unknown,
    res: Response,
  ) {
    res.set("Cache-Control", "no-store");
    const params = validated(weappBackgroundFetchQuery, query ?? {});
    const creds = resolveWechatEnvCredentials();
    const expectedAppId =
      creds?.appid ||
      (
        process.env.WECHAT_MINI_PROGRAM_APP_ID ||
        process.env.WECHAT_APP_ID ||
        ""
      ).trim();
    if (expectedAppId && params.appid && params.appid !== expectedAppId) {
      throw new Failure(403, "FORBIDDEN", "小程序 AppID 不匹配");
    }

    const payload = await this.db.transaction(async (tx) => {
      const legalData = await readLegalData(tx);
      const token = typeof params.token === "string" ? params.token.trim() : "";
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
        return {
          ok: true as const,
          kind,
          mode: "anonymous" as const,
          generated_at: new Date().toISOString(),
          legal: legalData,
          user: null,
          profile: null,
          workspace: null,
        };
      }

      const found = await tx.query<{
        user_id: string;
        channel: "wechat";
        channel_account_code: string;
        onboarding_completed: boolean;
      }>(
        `SELECT u.id AS user_id,c.channel,c.channel_account_code,
          p.onboarding_completed_at IS NOT NULL AS onboarding_completed
         FROM weapp_fetch_tokens t
         JOIN users u ON u.id=t.user_id
         JOIN user_channel_accounts c ON c.user_id=u.id AND c.channel='wechat'
         JOIN user_profiles p ON p.user_id=u.id
         WHERE t.token_hash=$1 AND t.expires_at>clock_timestamp() AND u.status='active'`,
        [digest(token)],
      );
      const match = found.rows[0];
      if (!match) {
        return {
          ok: true as const,
          kind,
          mode: "anonymous" as const,
          generated_at: new Date().toISOString(),
          legal: legalData,
          user: null,
          profile: null,
          workspace: null,
        };
      }

      const boot = await readUserBootstrap(
        tx,
        match.user_id,
        match.channel,
        match.channel_account_code,
        match.onboarding_completed,
      );
      const snapshot: z.infer<typeof weappBackgroundFetchPayload> = {
        ok: true as const,
        kind,
        mode: "user" as const,
        generated_at: new Date().toISOString(),
        legal: legalData,
        user: boot.user,
        profile: boot.profile,
        workspace: boot.workspace,
      };

      // WeChat requires pre/periodic HTTP body <= 256 KB. Trim optional bulk if needed.
      if (Buffer.byteLength(JSON.stringify(snapshot), "utf8") > MAX_FETCH_BYTES) {
        if (snapshot.profile) snapshot.profile.avatar_url = null;
      }
      if (
        snapshot.workspace &&
        Buffer.byteLength(JSON.stringify(snapshot), "utf8") > MAX_FETCH_BYTES
      ) {
        const today = snapshot.workspace.today;
        snapshot.workspace = {
          ...snapshot.workspace,
          dates: [today],
          todos_by_date: { [today]: snapshot.workspace.todos_by_date[today] ?? [] },
          schedules: snapshot.workspace.schedules.slice(0, 20),
        };
      }
      if (Buffer.byteLength(JSON.stringify(snapshot), "utf8") > MAX_FETCH_BYTES) {
        snapshot.workspace = null;
      }
      return snapshot;
    });

    return weappBackgroundFetchPayload.parse(payload);
  }

  @Get("weapp/prefetch")
  async prefetch(
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.handleBackgroundFetch("pre", query, res);
  }

  @Get("weapp/periodic")
  async periodic(
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.handleBackgroundFetch("periodic", query, res);
  }
}
