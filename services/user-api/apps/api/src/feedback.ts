import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import {
  feedbackCreateInput,
  feedbackCreateResult,
  feedbackListResult,
} from "@cundangqi/contracts";
import { requireSession, validated } from "./auth-common";
import { executeCommand } from "./commands";
import { Database } from "./db";
import { Failure, type ApiRequest } from "./http";

const ATTACHMENT_FILENAME_RE = /^[a-f0-9]{24,64}\.(?:png|webp|jpg|jpeg)$/;

const PLATFORM_LABELS: Record<string, string> = {
  macos: "macOS",
  web: "Web",
  ios: "iOS",
  android: "Android",
  wechat: "微信小程序",
};

function internalTicketEndpoint(): { baseUrl: string; token: string } {
  const baseUrl = (process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const token = (process.env.SOCIAL_AUTH_INTERNAL_TOKEN || "").trim();
  if (!baseUrl || !token) {
    throw new Failure(
      503,
      "FEEDBACK_UNAVAILABLE",
      "工单反馈通道暂未就绪，请联系管理员检查服务配置",
    );
  }
  return { baseUrl, token };
}

@Controller("client/feedback")
export class FeedbackController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Post()
  @HttpCode(200)
  async create(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(feedbackCreateInput, body);
    const { baseUrl, token } = internalTicketEndpoint();

    const data = await this.db.transaction(async (tx) => {
      const session = await requireSession(tx, req);
      const { rows } = await tx.query<{ root_code: string }>(
        "SELECT root_code FROM public.users WHERE id=$1",
        [session.user_id],
      );
      const rootCode = rows[0]?.root_code;
      if (!rootCode) {
        throw new Failure(404, "USER_NOT_FOUND", "当前账号状态异常");
      }

      return executeCommand(tx, req, session.user_id, input, async () => {
        const version =
          input.client_version ||
          String(req.headers["x-client-version"] || "").trim().slice(0, 32) ||
          "";
        const platformLabel = PLATFORM_LABELS[input.client_platform] || input.client_platform;
        const sourceParts = [
          version ? `${platformLabel} v${version}` : platformLabel,
          input.current_page || "",
        ].filter(Boolean);
        const clientSource = sourceParts.join(" · ").slice(0, 120);
        const description = input.contact
          ? `${input.description}\n\n[联系备注] ${input.contact}`.slice(0, 2000)
          : input.description;

        let upstream: globalThis.Response;
        try {
          upstream = await fetch(`${baseUrl}/api/v1/internal/support-tickets`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Internal-Token": token,
            },
            body: JSON.stringify({
              userId: session.user_id,
              rootCode,
              category: input.category,
              title: input.title,
              description,
              clientSource,
              clientMeta: {
                platform: input.client_platform,
                version: version || null,
                page: input.current_page || null,
                channel: session.channel,
              },
              ...(input.attachments?.length
                ? {
                    attachments: input.attachments.map((att) => ({
                      contentType: att.content_type,
                      dataBase64: att.data_base64,
                    })),
                  }
                : {}),
            }),
            signal: AbortSignal.timeout(15000),
          });
        } catch {
          throw new Failure(503, "FEEDBACK_UNAVAILABLE", "工单服务连接失败，请稍后重试");
        }
        const payload = (await upstream.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        if (!upstream.ok || !payload) {
          throw new Failure(
            upstream.status >= 400 && upstream.status < 500 ? upstream.status : 503,
            "FEEDBACK_SUBMIT_FAILED",
            payload?.error?.message || "工单提交失败，请稍后重试",
          );
        }
        return payload;
      });
    });

    return feedbackCreateResult.parse({ request_id: req.request_id, data });
  }

  @Get()
  async list(@Req() req: ApiRequest) {
    const { baseUrl, token } = internalTicketEndpoint();
    const session = await this.db.transaction((tx) => requireSession(tx, req));
    let upstream: globalThis.Response;
    try {
      upstream = await fetch(
        `${baseUrl}/api/v1/internal/support-tickets?userId=${encodeURIComponent(session.user_id)}&limit=20`,
        {
          headers: { "X-Internal-Token": token },
          signal: AbortSignal.timeout(5000),
        },
      );
    } catch {
      throw new Failure(503, "FEEDBACK_UNAVAILABLE", "工单服务连接失败，请稍后重试");
    }
    const payload = (await upstream.json().catch(() => null)) as {
      items?: unknown[];
      error?: { message?: string };
    } | null;
    if (!upstream.ok || !payload) {
      throw new Failure(
        upstream.status >= 400 && upstream.status < 500 ? upstream.status : 503,
        "FEEDBACK_LIST_FAILED",
        payload?.error?.message || "读取反馈记录失败",
      );
    }
    return feedbackListResult.parse({
      request_id: req.request_id,
      data: { items: Array.isArray(payload.items) ? payload.items : [] },
    });
  }

  @Get("attachments/:filename")
  async getAttachment(
    @Req() req: ApiRequest,
    @Param("filename") filename: string,
    @Res() res: Response,
  ) {
    if (!ATTACHMENT_FILENAME_RE.test(filename)) {
      throw new Failure(400, "INVALID_ATTACHMENT", "非法的附件文件名");
    }
    const { baseUrl, token } = internalTicketEndpoint();
    const session = await this.db.transaction((tx) => requireSession(tx, req));
    let upstream: globalThis.Response;
    try {
      upstream = await fetch(
        `${baseUrl}/api/v1/internal/support-tickets/attachments/${encodeURIComponent(filename)}?userId=${encodeURIComponent(session.user_id)}`,
        {
          headers: { "X-Internal-Token": token },
          signal: AbortSignal.timeout(10000),
        },
      );
    } catch {
      throw new Failure(503, "FEEDBACK_UNAVAILABLE", "工单附件读取失败，请稍后重试");
    }
    if (!upstream.ok) {
      throw new Failure(
        upstream.status === 404 ? 404 : upstream.status === 400 ? 400 : 503,
        "ATTACHMENT_NOT_FOUND",
        "截图附件不存在或无权访问",
      );
    }
    const contentType = upstream.headers.get("content-type") || "image/png";
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.set({
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    });
    res.status(200).send(buffer);
  }
}
