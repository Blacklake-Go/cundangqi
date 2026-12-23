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
  private static readonly DEFAULT_INTERVAL_MS = 3_000;
  private timer?: NodeJS.Timeout;
  private work?: Promise<void>;
  private intervalMs = ExportWorker.DEFAULT_INTERVAL_MS;
  private wakeRequested = false;
  private destroyed = false;
  constructor(@Inject(Database) private readonly db: Database) {}
  onModuleInit() {
    const raw = Number(
      process.env.EXPORT_WORKER_INTERVAL_MS ?? ExportWorker.DEFAULT_INTERVAL_MS,
    );
    this.intervalMs =
      Number.isFinite(raw) && raw >= 500
        ? Math.trunc(raw)
        : ExportWorker.DEFAULT_INTERVAL_MS;
    this.schedule(this.intervalMs);
  }
  wake() {
    if (this.destroyed) return;
    if (this.work) {
      this.wakeRequested = true;
      return;
    }
    this.schedule(0);
  }
  private schedule(delayMs: number) {
    if (this.destroyed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.work) {
        this.wakeRequested = true;
        return;
      }
      this.work = this.tick()
        .then((processed) => {
          if (processed) this.wakeRequested = true;
        })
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
          const immediate = this.wakeRequested;
          this.wakeRequested = false;
          this.schedule(immediate ? 0 : this.intervalMs);
        });
    }, delayMs);
    this.timer.unref();
  }
  async onModuleDestroy() {
    this.destroyed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    await this.work;
  }
  private async tick(): Promise<boolean> {
    const probe = await this.db.query(
      `WITH expired AS (
         UPDATE export_jobs
         SET status='expired', content=NULL
         WHERE status='ready' AND expires_at<=clock_timestamp()
       )
       SELECT 1 FROM export_jobs WHERE status='pending' LIMIT 1`,
    );
    if (!probe.rowCount) return false;
    return this.db.transaction(async (tx) => {
      await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      const job = (
        await tx.query(`SELECT id,user_id,request_id,format,filters FROM export_jobs
    WHERE status='pending' ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1`)
      ).rows[0];
      if (!job) return false;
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
      return true;
    });
  }
}
@Controller("client/accounting/exports")
export class ExportController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ExportWorker) private readonly worker: ExportWorker,
  ) {}
  @Post()
  @HttpCode(200)
  async create(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(exportInput, body);
    validatePeriod(input);
    const result = await this.db.transaction(async (tx) => {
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
    if (result.data.status === "pending") this.worker.wake();
    return result;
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
