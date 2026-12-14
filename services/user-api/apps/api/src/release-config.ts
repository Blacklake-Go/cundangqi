import { createHash } from "node:crypto";
import {
  Controller,
  Get,
  Inject,
  Injectable,
  Query,
  Req,
  Res,
  type OnApplicationShutdown,
} from "@nestjs/common";
import type { Response } from "express";
import { Pool } from "pg";
import { clientReleaseQuery, clientReleaseResult } from "@cundangqi/contracts";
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
  registered_version: string | null;
  minimum_version: string | null;
  maintenance_active: boolean;
  maintenance_notice: string | null;
  maintenance_recovery: Date | null;
  maintenance_allow_sessions: boolean | null;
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

@Controller("client")
export class ReleaseConfigController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ReleaseConfigDatabase)
    private readonly releaseDb: ReleaseConfigDatabase,
  ) {}

  @Get("release-config")
  async read(
    @Req() req: ApiRequest,
    @Res({ passthrough: true }) res: Response,
    @Query() query: unknown,
  ) {
    res.set("Cache-Control", "private, no-store");
    const session = await this.db.transaction((tx) => requireSession(tx, req));
    const { version } = validated(clientReleaseQuery, query);
    const app = appByChannel[session.channel as keyof typeof appByChannel];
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
      rows = await this.releaseDb.query(
        `SELECT a.current_version AS registered_version,a.minimum_version,
          coalesce(m.active,false) AS maintenance_active,
          CASE WHEN m.active THEN m.notice END AS maintenance_notice,
          CASE WHEN m.active THEN m.expected_recovery_at END AS maintenance_recovery,
          CASE WHEN m.active THEN m.allow_existing_sessions END AS maintenance_allow_sessions,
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
        [app, env, session.user_id, audience],
      );
    } catch (error) {
      if (error instanceof Failure) throw error;
      throw new Failure(503, "RELEASE_CONFIG_UNAVAILABLE", "发布配置暂不可用");
    }
    const row = rows[0];
    if (!row) throw new Failure(403, "FORBIDDEN", "发布配置不可用");
    return clientReleaseResult.parse({
      request_id: req.request_id,
      data: {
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
            rule.allowlisted ||
              bucketEnabled(rule.id, session.user_id, rule.percentage),
          ]),
        ),
      },
    });
  }
}
