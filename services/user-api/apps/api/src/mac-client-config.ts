import { Controller, Get, NotFoundException, Param, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import { macClientConfigResult } from "@cundangqi/contracts";
import type { ApiRequest } from "./http";

const DEFAULT_CONFIG = {
  website_url: "https://todo.supdance.com",
  ios_download_url: null,
  android_download_url: null,
  wechat_qr_image_url: null,
  wechat_qr_caption: "微信扫一扫 · 打开「存档期」小程序",
  website_icon_url: null,
  wechat_icon_url: null,
  ios_icon_url: null,
  android_icon_url: null,
  updated_at: null,
};

const FILENAME_RE = /^[a-f0-9]{24,64}\.(?:png|webp|jpg|jpeg)$/;

function internalConfigEndpoint(): { baseUrl: string; token: string } | null {
  const baseUrl = (process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const token = (process.env.SOCIAL_AUTH_INTERNAL_TOKEN || "").trim();
  if (!baseUrl || !token) return null;
  return { baseUrl, token };
}

@Controller("client/mac-client-config")
export class MacClientConfigController {
  @Get()
  async getConfig(@Req() req: ApiRequest, @Res({ passthrough: true }) res: Response) {
    res.set("Cache-Control", "no-store");
    const internal = internalConfigEndpoint();
    if (!internal) {
      return macClientConfigResult.parse({
        request_id: req.request_id,
        data: DEFAULT_CONFIG,
      });
    }
    try {
      const upstream = await fetch(`${internal.baseUrl}/api/v1/internal/mac-client-config`, {
        headers: { "X-Internal-Token": internal.token },
        signal: AbortSignal.timeout(4000),
      });
      if (!upstream.ok) {
        return macClientConfigResult.parse({
          request_id: req.request_id,
          data: DEFAULT_CONFIG,
        });
      }
      const payload = (await upstream.json().catch(() => null)) as Record<string, unknown> | null;
      if (!payload || typeof payload !== "object") {
        return macClientConfigResult.parse({
          request_id: req.request_id,
          data: DEFAULT_CONFIG,
        });
      }
      return macClientConfigResult.parse({
        request_id: req.request_id,
        data: {
          website_url: typeof payload.website_url === "string" ? payload.website_url : null,
          ios_download_url:
            typeof payload.ios_download_url === "string" ? payload.ios_download_url : null,
          android_download_url:
            typeof payload.android_download_url === "string" ? payload.android_download_url : null,
          wechat_qr_image_url:
            typeof payload.wechat_qr_image_url === "string" ? payload.wechat_qr_image_url : null,
          wechat_qr_caption:
            typeof payload.wechat_qr_caption === "string" && payload.wechat_qr_caption.trim()
              ? payload.wechat_qr_caption.trim()
              : DEFAULT_CONFIG.wechat_qr_caption,
          website_icon_url:
            typeof payload.website_icon_url === "string" ? payload.website_icon_url : null,
          wechat_icon_url:
            typeof payload.wechat_icon_url === "string" ? payload.wechat_icon_url : null,
          ios_icon_url: typeof payload.ios_icon_url === "string" ? payload.ios_icon_url : null,
          android_icon_url:
            typeof payload.android_icon_url === "string" ? payload.android_icon_url : null,
          updated_at: typeof payload.updated_at === "string" ? payload.updated_at : null,
        },
      });
    } catch {
      return macClientConfigResult.parse({
        request_id: req.request_id,
        data: DEFAULT_CONFIG,
      });
    }
  }

  @Get("assets/:filename")
  async getAsset(@Param("filename") filename: string, @Res() res: Response) {
    if (!FILENAME_RE.test(filename)) {
      throw new NotFoundException("素材不存在");
    }
    const internal = internalConfigEndpoint();
    if (!internal) {
      throw new NotFoundException("素材服务暂不可用");
    }
    let upstream: globalThis.Response;
    try {
      upstream = await fetch(
        `${internal.baseUrl}/api/v1/internal/mac-client-config/assets/${encodeURIComponent(filename)}`,
        {
          headers: { "X-Internal-Token": internal.token },
          signal: AbortSignal.timeout(5000),
        },
      );
    } catch {
      throw new NotFoundException("素材读取失败");
    }
    if (!upstream.ok) {
      throw new NotFoundException("素材不存在");
    }
    const contentType = upstream.headers.get("content-type") || "";
    if (!/^image\/(?:png|webp|jpeg)$/i.test(contentType.split(";")[0].trim())) {
      throw new NotFoundException("素材格式无效");
    }
    const bytes = Buffer.from(await upstream.arrayBuffer());
    res.set({
      "Content-Type": contentType.split(";")[0].trim(),
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    });
    res.status(200).send(bytes);
  }
}
