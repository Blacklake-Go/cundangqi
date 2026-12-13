import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Param,
  Post,
  Req,
  Res,
  type OnModuleInit,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { exportInput, exportStatus } from "@cundangqi/contracts";
import { Database } from "./db";
import { requireSession, validated } from "./auth-common";
import { missing } from "./business";
import { Failure, type ApiRequest } from "./http";
import { executeCommand } from "./commands";
import { financeEvent } from "./ledger";
import { ledger, validatePeriod } from "./accounting";
import { statementFile } from "./statement-file";
import type { PoolClient } from "pg";

const info = async (
  tx: PoolClient,
  user: string,
  id: string,
  req: ApiRequest,
) => {
  const row = (
    await tx.query(
      `SELECT id,format,rows,expires_at,
 CASE WHEN expires_at<=clock_timestamp() THEN 'expired' ELSE status END AS status
 FROM export_jobs WHERE id=$1 AND user_id=$2`,
      [id, user],
    )
  ).rows[0];
  if (!row) throw missing();
  return exportStatus.parse({
    request_id: req.request_id,
    data: { ...row, expires_at: row.expires_at?.toISOString() ?? null },
  });
};

@Injectable()
export class ExportWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private work?: Promise<void>;
  constructor(@Inject(Database) private readonly db: Database) {}
  onModuleInit() {
    this.timer = setInterval(() => {
      if (!this.work)
        this.work = this.tick()
          .catch((error: unknown) => {
            const code =
              error && typeof error === "object" && "code" in error
                ? String(error.code)
                : "";
            console.error(
              "Export worker unavailable",
              /^[0-9A-Z]{5}$/.test(code) ? code : "UNCLASSIFIED",
            );
          })
          .finally(() => {
            this.work = undefined;
          });
    }, 500);
    this.timer.unref();
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.work;
  }
  private async tick() {
    await this.db.transaction(async (tx) => {
      await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      await tx.query(
        `UPDATE export_jobs SET status='expired',content=NULL WHERE status='ready' AND expires_at<=clock_timestamp()`,
      );
      const job = (
        await tx.query(`SELECT id,user_id,request_id,format,filters FROM export_jobs
    WHERE status='pending' ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1`)
      ).rows[0];
      if (!job) return;
      await tx.query("SAVEPOINT rendering");
      let action = "export.ready";
      try {
        const input = exportInput.parse(job.filters);
        const active = await tx.query(
          "SELECT FROM users WHERE id=$1 AND status='active' FOR SHARE",
          [job.user_id],
        );
        if (!active.rowCount) throw Error("Owner inactive");
        const page = await ledger(tx, job.user_id, {
          ...input,
          page_size: 10001,
        });
        if (page.total > 10000 || page.items.length !== page.total)
          throw Error("Export requires a smaller interval");
        const file = statementFile(job.format, page.items, page.totals);
        await tx.query(
          `UPDATE export_jobs SET status='ready',content=$2,rows=$3,expires_at=clock_timestamp()+interval '10 minutes' WHERE id=$1`,
          [job.id, file, page.total],
        );
      } catch (error) {
        await tx.query("ROLLBACK TO SAVEPOINT rendering");
        console.error(
          "Export job failed",
          job.id,
          error instanceof Error ? error.name : "unknown",
        );
        action = "export.failed";
        await tx.query("UPDATE export_jobs SET status='failed' WHERE id=$1", [
          job.id,
        ]);
      }
      await tx.query(
        "INSERT INTO financial_audit_events(user_id,entity_id,action,request_id) VALUES($1,$2,$3,$4)",
        [job.user_id, job.id, action, job.request_id],
      );
    });
  }
}
@Controller("client/accounting/exports")
export class ExportController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Post()
  @HttpCode(200)
  create(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(exportInput, body);
    validatePeriod(input);
    return this.db.transaction(async (tx) => {
      const { user_id: user } = await requireSession(tx, req);
      const id = await executeCommand(tx, req, user, input, async () => {
        if (
          input.schedule_id &&
          !(
            await tx.query(
              "SELECT FROM schedules WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL",
              [input.schedule_id, user],
            )
          ).rowCount
        )
          throw missing();
        const result = await tx.query(
          "INSERT INTO export_jobs(user_id,request_id,format,filters) VALUES($1,$2,$3,$4) RETURNING id",
          [user, req.request_id, input.format, input],
        );
        const job = result.rows[0].id;
        await financeEvent(tx, user, job, "export.created", req);
        return job;
      });
      return info(tx, user, id, req);
    });
  }
  @Get(":id")
  status(@Req() req: ApiRequest, @Param("id") raw: string) {
    const id = validated(z.uuid(), raw);
    return this.db.transaction(async (tx) =>
      info(tx, (await requireSession(tx, req)).user_id, id, req),
    );
  }
  @Get(":id/file")
  async file(
    @Req() req: ApiRequest,
    @Param("id") raw: string,
    @Res() response: Response,
  ) {
    const id = validated(z.uuid(), raw);
    const file = await this.db.transaction(async (tx) => {
      const { user_id: user } = await requireSession(tx, req);
      const row = (
        await tx.query(
          `SELECT format,content,status,expires_at<=clock_timestamp() expired FROM export_jobs WHERE user_id=$1 AND id=$2`,
          [user, id],
        )
      ).rows[0];
      if (!row) throw missing();
      if (row.expired || row.status === "expired")
        throw new Failure(410, "EXPORT_EXPIRED", "文件已过期");
      if (row.status !== "ready")
        throw new Failure(409, "EXPORT_NOT_READY", "文件未就绪");
      await financeEvent(tx, user, id, "export.download", req);
      return row;
    });
    response
      .set({
        "Content-Type":
          file.format === "xlsx"
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : "text/csv; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="statement-' + id + "." + file.format + '"',
        "X-Content-Type-Options": "nosniff",
      })
      .send(file.content);
  }
}
