import { createHash } from "node:crypto";
import {
  Controller,
  Get,
  Inject,
  Injectable,
  Query,
  Req,
  Res,
  type CanActivate,
  type ExecutionContext,
  type OnApplicationShutdown,
} from "@nestjs/common";
import type { Response } from "express";
import { Pool } from "pg";
import { appShareCoversResult, clientReleaseQuery, clientReleaseResult } from "@cundangqi/contracts";
import { requireSession, validated } from "./auth-common";
import { Database } from "./db";
import { Failure, type ApiRequest } from "./http";

const appByChannel = {
  wechat: "mini_program",
  ios: "ios",
  android: "android",
  web: "web",
} as const;
const releaseEnvs = new Set(["DEV", "STAGING", "PROD"]);
const lifecycleRoutes = new Set([
  "GET /api/v1/client/release-config",
  "GET /api/v1/client/app-share-covers",
  "GET /api/v1/client/mac-client-config",
  "GET /api/v1/client/legal/current",
  "POST /api/v1/client/auth/wechat/login",
  "POST /api/v1/client/auth/wechat-qr/create",
  "POST /api/v1/client/auth/wechat-qr/scan",
  "POST /api/v1/client/auth/wechat-qr/cancel",
  "POST /api/v1/client/auth/wechat-qr/confirm",
  "POST /api/v1/client/auth/wechat-qr/poll",
  "GET /api/v1/client/auth/social/providers",
  "POST /api/v1/client/auth/social/exchange",
  "POST /api/v1/client/auth/refresh",
  "POST /api/v1/client/auth/logout",
  "GET /api/v1/client/auth/phone/status",
  "POST /api/v1/client/auth/phone/send-code",
  "POST /api/v1/client/auth/phone/verify",
  "POST /api/v1/client/auth/oauth/apple/start",
  "POST /api/v1/client/auth/oauth/apple/callback",
  "POST /api/v1/client/auth/oauth/apple/confirm/send-code",
  "POST /api/v1/client/auth/oauth/apple/confirm",
  "POST /api/v1/client/auth/oauth/google/start",
  "POST /api/v1/client/auth/oauth/google/callback",
  "POST /api/v1/client/auth/oauth/google/confirm/send-code",
  "POST /api/v1/client/auth/oauth/google/confirm",
  "GET /api/v1/client/weapp/prefetch",
  "GET /api/v1/client/weapp/periodic",
]);

function olderThan(version: string, minimum: string) {
  const current = version.split(".").map(Number);
  const required = minimum.split(".").map(Number);
  for (let i = 0; i < current.length; i++) {
    if (current[i] !== required[i]) return current[i]! < required[i]!;
  }
  return false;
}

function bucketEnabled(flagId: string, userId: string, percentage: number) {
  return (
    (createHash("sha256")
      .update(flagId + ":" + userId)
      .digest()
      .readUInt32BE(0) /
      2 ** 32) *
      100 <
    percentage
  );
}

function v3AudienceKey(databaseUrl: string) {
  const endpoint = new URL(databaseUrl);
  const hash = createHash("sha256")
    .update(
      JSON.stringify([
        endpoint.hostname.toLowerCase(),
        endpoint.port || "5432",
        decodeURIComponent(endpoint.pathname),
      ]),
    )
    .digest("hex");
  return "v3:" + hash;
}

type ReleaseRow = {
  friend_image_url?: string | null;
  timeline_image_url?: string | null;
  updated_at?: string | null;
  registered_version: string | null;
  minimum_version: string | null;
  maintenance_active: boolean;
  maintenance_notice: string | null;
  maintenance_recovery: Date | null;
  maintenance_allow_sessions: boolean | null;
  maintenance_started_at: string | null;
  rules: { id: string; key: string; percentage: number; allowlisted: boolean }[];
};

@Injectable()
export class ReleaseConfigDatabase implements OnApplicationShutdown {
  private readonly pool: Pool | null;
  constructor() {
    const url = process.env.ADMIN_RELEASE_DATABASE_URL?.trim();
    this.pool = url
      ? new Pool({
          connectionString: url,
          connectionTimeoutMillis: 5000,
          statement_timeout: 5000,
          max: 5,
        })
      : null;
  }
  async query(sql: string, params: string[]) {
    if (!this.pool) {
      throw new Failure(503, "RELEASE_CONFIG_UNAVAILABLE", "发布配置暂不可用");
    }
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      const result = await client.query<ReleaseRow>(sql, params);
      await client.query("COMMIT");
      return result.rows;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  async onApplicationShutdown() {
    await this.pool?.end();
  }
}

async function readReleaseState(
  releaseDb: ReleaseConfigDatabase,
  channel: string,
  userId: string,
  version: string,
) {
  const app = appByChannel[channel as keyof typeof appByChannel];
  if (!app) throw new Failure(403, "FORBIDDEN", "客户端类型不支持发布配置");
  const env = (
    process.env.RELEASE_ENV ||
    (process.env.NODE_ENV === "production" ? "PROD" : "DEV")
  ).toUpperCase();
  if (!releaseEnvs.has(env) || !process.env.DATABASE_URL) {
    throw new Failure(503, "RELEASE_CONFIG_UNAVAILABLE", "发布配置暂不可用");
  }
  const audience = v3AudienceKey(process.env.DATABASE_URL);
  let rows: ReleaseRow[];
  try {
    rows = await releaseDb.query(
      `SELECT a.current_version AS registered_version,a.minimum_version,
        coalesce(m.active,false) AS maintenance_active,
        CASE WHEN m.active THEN m.notice END AS maintenance_notice,
        CASE WHEN m.active THEN m.expected_recovery_at END AS maintenance_recovery,
        CASE WHEN m.active THEN m.allow_existing_sessions END AS maintenance_allow_sessions,
        CASE WHEN m.active THEN (
          SELECT to_char(min(w.created_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
          FROM public.maintenance_windows w LEFT JOIN LATERAL (
            SELECT ended.created_at,ended.id FROM public.maintenance_windows ended
            WHERE ended.app_id=a.id AND ended.env=$2 AND NOT ended.active
            ORDER BY ended.created_at DESC,ended.id DESC LIMIT 1
          ) closed ON true
          WHERE w.app_id=a.id AND w.env=$2 AND w.active
            AND (closed.id IS NULL OR (w.created_at,w.id)>(closed.created_at,closed.id))
        ) END AS maintenance_started_at,
        coalesce(r.rules,'[]'::jsonb) AS rules
      FROM public.platform_apps a
      LEFT JOIN LATERAL (
        SELECT active,notice,expected_recovery_at,allow_existing_sessions
        FROM public.maintenance_windows
        WHERE app_id=a.id AND env=$2 ORDER BY created_at DESC,id DESC LIMIT 1
      ) m ON true
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object(
          'id',f.id,'key',f.key,'percentage',latest.percentage,
          'allowlisted',$3::uuid=ANY(latest.whitelist)
        ) ORDER BY f.key) AS rules
        FROM public.feature_flags f
        JOIN LATERAL (
          SELECT percentage,whitelist FROM public.feature_flag_rules
          WHERE flag_id=f.id AND audience=$4 ORDER BY created_at DESC,id DESC LIMIT 1
        ) latest ON true
        WHERE f.app_id=a.id AND f.env=$2
      ) r ON true
      WHERE a.id=$1`,
      [app, env, userId, audience],
    );
  } catch (error) {
    if (error instanceof Failure) throw error;
    throw new Failure(503, "RELEASE_CONFIG_UNAVAILABLE", "发布配置暂不可用");
  }
  const row = rows[0];
  if (!row) throw new Failure(403, "FORBIDDEN", "发布配置不可用");
  return {
    maintenanceStartedAt: row.maintenance_started_at ?? null,
    config: {
      app,
      version,
      registeredVersion: row.registered_version,
      minimumVersion: row.minimum_version,
      upgradeRequired: Boolean(
        row.minimum_version && olderThan(version, row.minimum_version),
      ),
      maintenance: {
        active: row.maintenance_active,
        notice: row.maintenance_notice,
        expectedRecoveryAt: row.maintenance_recovery?.toISOString() ?? null,
        allowExistingSessions: row.maintenance_allow_sessions,
      },
      features: Object.fromEntries(
        row.rules.map((rule) => [
          rule.key,
          rule.allowlisted || bucketEnabled(rule.id, userId, rule.percentage),
        ]),
      ),
    },
  };
}

@Injectable()
export class ReleaseEnforcementGuard implements CanActivate {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ReleaseConfigDatabase)
    private readonly releaseDb: ReleaseConfigDatabase,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (process.env.RELEASE_ENFORCE_BUSINESS_REQUESTS !== "1") return true;
    const http = context.switchToHttp();
    const req = http.getRequest<ApiRequest>();
    const res = http.getResponse<Response>();
    const method = req.method === "HEAD" ? "GET" : req.method;
    const path = req.path.replace(/\/$/, "");
    if (
      !path.startsWith("/api/v1/client") ||
      lifecycleRoutes.has(method + " " + path) ||
      path.startsWith("/api/v1/client/auth/social/") ||
      path.startsWith("/api/v1/client/mac-client-config/assets/")
    ) {
      return true;
    }
    res.set("Cache-Control", "private, no-store");
    const session = await this.db.transaction(async (tx) => {
      const actor = await requireSession(tx, req);
      const {
        rows: [family],
      } = await tx.query<{ family_started_at: string | null }>(
        `SELECT to_char(min(history.created_at) AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS family_started_at
        FROM public.user_sessions current_session JOIN public.user_sessions history
          ON (history.user_id,history.family_id)=(current_session.user_id,current_session.family_id)
        WHERE (current_session.id,current_session.user_id)=($1,$2)`,
        [actor.session_id, actor.user_id],
      );
      return { ...actor, family_started_at: family?.family_started_at ?? null };
    });
    const parsed = clientReleaseQuery.safeParse({
      version: req.headers["x-client-version"],
    });
    if (!parsed.success) {
      throw new Failure(400, "VALIDATION_ERROR", "客户端版本参数无效");
    }
    const state = await readReleaseState(
      this.releaseDb,
      session.channel,
      session.user_id,
      parsed.data.version,
    );
    if (state.config.upgradeRequired) {
      throw new Failure(426, "UPGRADE_REQUIRED", "请升级客户端后再继续");
    }
    const existing =
      state.config.maintenance.allowExistingSessions === true &&
      Boolean(session.family_started_at) &&
      Boolean(state.maintenanceStartedAt) &&
      session.family_started_at! < state.maintenanceStartedAt!;
    if (state.config.maintenance.active && !existing) {
      throw new Failure(
        503,
        "MAINTENANCE",
        state.config.maintenance.notice ?? "系统维护中",
      );
    }
    return true;
  }
}

@Controller("client")
export class ReleaseConfigController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ReleaseConfigDatabase)
    private readonly releaseDb: ReleaseConfigDatabase,
  ) {}

  @Get("app-share-covers")
  async shareCovers(@Req() req: ApiRequest, @Res({ passthrough: true }) res: Response) {
    res.set("Cache-Control", "no-store");
    const rows = await this.releaseDb.query(
      `SELECT friend_image_url,timeline_image_url,
        to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
       FROM public.admin_app_share_covers WHERE id=1`,
      [],
    );
    const cover = rows[0];
    return appShareCoversResult.parse({
      request_id: req.request_id,
      data: {
        friend_image_url: cover?.friend_image_url ?? null,
        timeline_image_url: cover?.timeline_image_url ?? null,
        updated_at: cover?.updated_at ?? null,
      },
    });
  }

  @Get("release-config")
  async read(
    @Req() req: ApiRequest,
    @Res({ passthrough: true }) res: Response,
    @Query() query: unknown,
  ) {
    res.set("Cache-Control", "private, no-store");
    const session = await this.db.transaction((tx) => requireSession(tx, req));
    const { version } = validated(clientReleaseQuery, query);
    const { config } = await readReleaseState(
      this.releaseDb,
      session.channel,
      session.user_id,
      version,
    );
    return clientReleaseResult.parse({
      request_id: req.request_id,
      data: config,
    });
  }
}
