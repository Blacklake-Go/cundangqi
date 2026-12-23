import { createHash, randomBytes } from "node:crypto";
import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import type { PoolClient } from "pg";
import Archive from "adm-zip";
import { z } from "zod";
import { personalExportGrant } from "@cundangqi/contracts";
import { requireSession, validated } from "./auth-common";
import { owned, missing } from "./business";
import { Database } from "./db";
import { Failure, type ApiRequest } from "./http";
import { csvCell } from "./statement-file";

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const digest = (token: string) => createHash("sha256").update(token).digest();
const limit = 10000;

async function approved(tx: PoolClient, id: string, user: string) {
  const result = await tx.query(
    `SELECT p.status, EXISTS (
      SELECT FROM admin_approval_requests a JOIN admin_approval_decisions d ON d.approval_id=a.id
      WHERE a.module='privacy' AND a.action='export' AND a.resource_id=p.id::text
        AND a.status='approved' AND d.decision='approved'
        AND a.requester_id=d.requester_id AND a.requester_id<>d.reviewer_id
    ) AS reviewed
    FROM privacy_requests p WHERE p.id=$1 AND p.user_id=$2 AND p.kind='export' FOR UPDATE OF p`,
    [id, user],
  );
  const row = result.rows[0];
  if (!row) throw missing();
  if (!row.reviewed || row.status !== "approved")
    throw new Failure(409, "EXPORT_NOT_READY", "导出申请未获批准或已领取");
}

async function audit(
  tx: PoolClient,
  user: string,
  req: ApiRequest,
  action: string,
) {
  await tx.query(
    "INSERT INTO profile_audit_events(user_id,request_id,action) VALUES($1,$2,$3)",
    [user, req.request_id, action],
  );
}

const csvRow = (cells: string[]) => cells.map(csvCell).join(",");

async function packageData(tx: PoolClient, user: string) {
  const {
    rows: [data],
  } = await tx.query<{
    profile: object | null;
    channels: object[];
    sessions: object[];
    schedules: {
      title: string;
      category: string;
      start_at: string;
      end_at: string;
      status: string;
    }[];
  }>(
    `SELECT
      (SELECT to_jsonb(p) FROM (SELECT nickname,stage_name,profession,timezone,currency,qq_profile,qq_profile_updated_at,wechat_profile,wechat_profile_updated_at FROM user_profiles WHERE user_id=$1) p) profile,
      ARRAY(SELECT jsonb_build_object('channel',channel,'account_code',channel_account_code,'linked_at',created_at)
        FROM user_channel_accounts WHERE user_id=$1 ORDER BY created_at,channel) channels,
      ARRAY(SELECT jsonb_build_object('channel',i.channel,'created_at',s.created_at,'expires_at',s.expires_at,'revoked_at',s.revoked_at)
        FROM user_sessions s JOIN user_installations i ON (i.id,i.user_id)=(s.installation_id,s.user_id)
        WHERE s.user_id=$1 ORDER BY s.created_at,s.id LIMIT $2) sessions,
      ARRAY(SELECT to_jsonb(s) FROM (SELECT title,category,start_at,end_at,status
        FROM schedules WHERE user_id=$1 AND deleted_at IS NULL ORDER BY start_at,id LIMIT $2) s) schedules`,
    [user, limit + 1],
  );
  if (data.schedules.length > limit || data.sessions.length > limit)
    throw new Failure(
      409,
      "EXPORT_TOO_LARGE",
      "数据超出即时导出限额，请联系支持",
    );
  const file = new Archive();
  file.addFile(
    "personal-data.json",
    Buffer.from(JSON.stringify({ version: 1, ...data }, null, 2)),
  );
  file.addFile(
    "schedules.csv",
    Buffer.from(
      [
        csvRow(["title", "category", "start_at", "end_at", "status"]),
        ...data.schedules.map((item) =>
          csvRow([
            item.title,
            item.category,
            item.start_at,
            item.end_at,
            item.status,
          ]),
        ),
      ].join("\r\n"),
    ),
  );
  return file.toBuffer();
}

@Controller("client/privacy/exports")
export class PersonalExportController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Post(":id/grant")
  @HttpCode(200)
  grant(@Req() req: ApiRequest, @Param("id") raw: string) {
    const id = validated(z.uuid(), raw);
    return owned(this.db, req, async (tx, user) => {
      await approved(tx, id, user);
      const token = randomBytes(32).toString("base64url");
      const {
        rows: [grant],
      } = await tx.query<{ expires_at: Date }>(
        `INSERT INTO personal_export_grants(request_id,user_id,token_hash,expires_at)
         VALUES($1,$2,$3,clock_timestamp()+interval '15 minutes')
         ON CONFLICT(request_id) DO UPDATE SET token_hash=excluded.token_hash, issued_at=excluded.issued_at, expires_at=excluded.expires_at
         WHERE personal_export_grants.used_at IS NULL RETURNING expires_at`,
        [id, user, digest(token)],
      );
      if (!grant) throw new Failure(409, "EXPORT_NOT_READY", "文件已领取");
      await audit(tx, user, req, "privacy.export.granted");
      return personalExportGrant.shape.data.parse({
        token,
        expires_at: grant.expires_at.toISOString(),
      });
    });
  }

  @Get(":id/file")
  async file(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Res() response: Response,
  ) {
    const id = validated(z.uuid(), raw);
    const token = validated(tokenSchema, req.headers["x-export-token"]);
    const file = await this.db.transaction(async (tx) => {
      const { user_id: user } = await requireSession(tx, req);
      await approved(tx, id, user);
      const used = await tx.query(
        `UPDATE personal_export_grants SET used_at=clock_timestamp()
         WHERE request_id=$1 AND user_id=$2 AND token_hash=$3 AND used_at IS NULL AND expires_at>clock_timestamp()`,
        [id, user, digest(token)],
      );
      if (!used.rowCount)
        throw new Failure(410, "EXPORT_GRANT_EXPIRED", "下载授权已失效");
      const contents = await packageData(tx, user);
      await tx.query(
        "UPDATE privacy_requests SET status='completed',updated_at=clock_timestamp() WHERE id=$1 AND user_id=$2",
        [id, user],
      );
      await audit(tx, user, req, "privacy.export.delivered");
      return contents;
    });
    response
      .set({
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="personal-data.zip"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      })
      .send(file);
  }
}
