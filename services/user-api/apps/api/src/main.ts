import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Module } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Response, NextFunction } from "express";
import { Database } from "./db";
import { ClientController } from "./session";
import { FailClosed, Failure, type ApiRequest } from "./http";

import { AuthController } from "./client-auth";
import { GoogleProvider } from "./google-provider";
import { MobileGoogleController } from "./mobile-google";
import { MobileOAuth } from "./mobile-oauth";
import { AppleProvider } from "./apple-provider";
import { MobileAppleController } from "./mobile-apple";
import { SmsDelivery } from "./sms-delivery";
import { MobileLoginController } from "./mobile-login";
import { MobileLinkController } from "./mobile-link";
import { MobileUnlinkController } from "./mobile-unlink";
import { MobileConflictController } from "./mobile-conflict";
import { MobilePhoneController } from "./mobile-phone";
import { PhoneController } from "./bind-phone";
import { WechatProvider } from "./wechat";
import { TodoController } from "./todos";
import { ClientsController } from "./clients";
import { ScheduleController } from "./schedules";
import {
  AvailabilityRangeController,
  AvailabilityController,
  VacationsController,
} from "./slots";
import { CalendarController } from "./calendar";
import { AccountingController } from "./accounting";
import { ReportController } from "./period-reports";
import { ExportController, ExportWorker } from "./exports";
import { DeletionAnonymizationWorker } from "./deletion-anonymization";
import { CategoriesController } from "./categories";
import { RemindersController } from "./reminders";
import { ProfileController } from "./profile-service";
import { PersonalExportController } from "./personal-export";
import { ReconciliationController } from "./reconciliation";
import {
  ReleaseConfigController,
  ReleaseConfigDatabase,
  ReleaseEnforcementGuard,
} from "./release-config";
import {
  SocialAuthController,
  SocialAuthRuntimeService,
  WechatQrAuthController,
} from "./social-auth";
import { WeappPrefetchController } from "./weapp-prefetch";
import { FeedbackController } from "./feedback";
import { MacClientConfigController } from "./mac-client-config";
@Module({
  controllers: [
    ReleaseConfigController,
    WechatQrAuthController,
    SocialAuthController,
    WeappPrefetchController,
    FeedbackController,
    MacClientConfigController,
    CategoriesController,
    RemindersController,
    ProfileController,
    PersonalExportController,
    ReconciliationController,
    ExportController,
    ReportController,
    AccountingController,
    CalendarController,
    ScheduleController,
    AvailabilityRangeController,
    AvailabilityController,
    VacationsController,
    TodoController,
    ClientsController,
    ClientController,
    AuthController,
    PhoneController,
    MobileLoginController,
    MobileAppleController,
    MobileGoogleController,
    MobilePhoneController,
    MobileConflictController,
    MobileUnlinkController,
    MobileLinkController,
  ],
  providers: [
    AppleProvider,
    GoogleProvider,
    MobileOAuth,
    SmsDelivery,
    Database,
    ReleaseConfigDatabase,
    WechatProvider,
    SocialAuthRuntimeService,
    ExportWorker,
    DeletionAnonymizationWorker,
    { provide: APP_GUARD, useClass: ReleaseEnforcementGuard },
  ],
})
class AppModule {}
export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: false,
    abortOnError: false,
  });
  app.useBodyParser("json", { limit: "12mb" });
  app.setGlobalPrefix("api/v1");
  const allowedOrigins = new Set(
    (process.env.CORS_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
  const windows = new Map<string, number>();
  let reset = Date.now() + 60000;
  app.use((req: ApiRequest, res: Response, next: NextFunction) => {
    req.request_id = randomUUID();
    const startedAt = Date.now();
    res.set({ "X-Request-Id": req.request_id, "Cache-Control": "no-store" });
    res.on("finish", () => {
      const durationMs = Date.now() - startedAt;
      const cleanPath = (req.url || "").split("?")[0];
      if (
        res.statusCode >= 500 ||
        durationMs >= 2000 ||
        (cleanPath.includes("/auth/") && res.statusCode >= 400)
      ) {
        console.warn(
          JSON.stringify({
            event: "http_request",
            request_id: req.request_id,
            method: req.method,
            path: cleanPath,
            status: res.statusCode,
            duration_ms: durationMs,
          }),
        );
      }
    });
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.set({
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers":
          "Authorization, Content-Type, Idempotency-Key, X-Client-Version, X-Export-Token",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
        "Access-Control-Expose-Headers": "X-Request-Id",
        Vary: "Origin",
      });
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
    }
    if (req.method === "GET" && req.url === "/healthz") {
      res.status(200).json({ ok: true, service: "cundangqi-user-api" });
      return;
    }
    const reqPath = (req.url || "").split("?")[0];
    const contentLength = Number(req.headers["content-length"] || 0);
    if (reqPath !== "/api/v1/client/feedback" && Number.isFinite(contentLength) && contentLength > 102400) {
      return next(new Failure(413, "PAYLOAD_TOO_LARGE", "请求体过大"));
    }
    if (Date.now() >= reset) {
      windows.clear();
      reset = Date.now() + 60000;
    }
    const forwarded =
      process.env.TRUST_PROXY === "1"
        ? String(req.headers["x-real-ip"] ?? "").trim()
        : "";
    const ip = forwarded || req.socket.remoteAddress || "unknown";
    const cleanPath = (req.url || "").split("?")[0];
    let bucket = "default";
    let limit = 120;
    if (req.method === "POST" && cleanPath === "/api/v1/client/auth/wechat-qr/poll") {
      bucket = "qr_poll";
      limit = 300;
    } else if (req.method === "POST" && cleanPath === "/api/v1/client/auth/wechat-qr/create") {
      bucket = "qr_create";
      limit = 20;
    } else if (
      req.method === "POST" &&
      (cleanPath === "/api/v1/client/auth/wechat-qr/scan" ||
        cleanPath === "/api/v1/client/auth/wechat-qr/confirm" ||
        cleanPath === "/api/v1/client/auth/wechat-qr/cancel")
    ) {
      bucket = "qr_action";
      limit = 60;
    } else if (
      req.method === "GET" &&
      (cleanPath === "/api/v1/client/weapp/prefetch" ||
        cleanPath === "/api/v1/client/weapp/periodic")
    ) {
      bucket = "weapp_bg_fetch";
      limit = 600;
    }
    const key = `${bucket}:${ip}`;
    const hits = (windows.get(key) ?? 0) + 1;
    windows.set(key, hits);
    if (hits > limit)
      return next(new Failure(429, "RATE_LIMITED", "请求过于频繁"));
    next();
  });
  app.useGlobalFilters(new FailClosed());
  await app.init();
  return app;
}
if (require.main === module) {
  createApp()
    .then(async (app) => {
      app.enableShutdownHooks();
      await app.listen(
        Number(process.env.PORT ?? 4100),
        process.env.HOST ?? "127.0.0.1",
      );
    })
    .catch(() => {
      console.error("API 启动失败，请检查数据库配置与端口");
      process.exitCode = 1;
    });
}
