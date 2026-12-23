import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { Failure } from "./http";

const opaque = z.string().min(1).max(512).regex(/^\S+$/);
const phoneInfo = z.object({
  phoneNumber: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[0-9+\-\s]+$/)
    .optional(),
  countryCode: z.string().regex(/^[1-9]\d{0,2}$/),
  purePhoneNumber: z.string().regex(/^\d+$/),
  watermark: z.object({
    appid: opaque,
    timestamp: z.number().int().positive(),
  }),
});
const unavailable = () =>
  new Failure(503, "WECHAT_UNAVAILABLE", "微信服务暂不可用");
const unverified = () =>
  new Failure(400, "PHONE_NOT_VERIFIED", "请重新授权验证手机号");

export interface WechatCredentials {
  appid: string;
  secret: string;
}

export function resolveWechatEnvCredentials(): WechatCredentials | null {
  const appid = (
    process.env.WECHAT_MINI_PROGRAM_APP_ID ||
    process.env.WECHAT_APP_ID ||
    ""
  ).trim();
  const secret = (
    process.env.WECHAT_MINI_PROGRAM_APP_SECRET ||
    process.env.WECHAT_APP_SECRET ||
    ""
  ).trim();
  if (
    !appid ||
    !secret ||
    [appid, secret].some((s) => s === "change_me" || /\s/.test(s))
  ) {
    return null;
  }
  return { appid, secret };
}

function resolveCredentials(override?: WechatCredentials | null): WechatCredentials {
  const creds = override ?? resolveWechatEnvCredentials();
  if (
    !creds ||
    !creds.appid ||
    !creds.secret ||
    [creds.appid, creds.secret].some((s) => s === "change_me" || /\s/.test(s))
  ) {
    throw unavailable();
  }
  return creds;
}

function config(code: string, override?: WechatCredentials | null) {
  const creds = resolveCredentials(override);
  if (!opaque.safeParse(code).success) {
    throw new Failure(400, "VALIDATION_ERROR", "授权码格式无效");
  }
  return creds;
}

async function request(url: URL, body?: object) {
  let data: unknown;
  try {
    const response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      ...(body && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    if (!response.ok) throw unavailable();
    data = await response.json();
  } catch {
    // Neither an upstream exception nor its URL may leave this boundary.
    throw unavailable();
  }
  const result = z
    .looseObject({ errcode: z.number().int().optional() })
    .safeParse(data);
  if (!result.success) throw unavailable();
  const { errcode } = result.data;
  if (errcode === 45009 || errcode === 45011)
    throw new Failure(429, "RATE_LIMITED", "请求过于频繁");
  return result.data;
}

@Injectable()
export class WechatProvider {
  private cached?: { appid: string; token: string; expiresAt: number };

  async exchangeIdentity(
    code: string,
    creds?: WechatCredentials | null,
  ): Promise<{ openid: string; unionid: string | null }> {
    const url = new URL("https://api.weixin.qq.com/sns/jscode2session");
    url.search = new URLSearchParams({
      ...config(code, creds),
      js_code: code,
      grant_type: "authorization_code",
    }).toString();
    const data = await request(url);
    if (data.errcode === 40029 || data.errcode === 40163)
      throw new Failure(401, "WECHAT_CODE_INVALID", "请重新微信登录");
    if (data.errcode === 40226)
      throw new Failure(403, "FORBIDDEN", "登录未通过验证");
    const id = opaque.safeParse(data.openid);
    if (data.errcode || !id.success) throw unavailable();
    const union = opaque.safeParse(data.unionid);
    return {
      openid: id.data,
      unionid: union.success ? union.data : null,
    };
  }

  async exchange(
    code: string,
    creds?: WechatCredentials | null,
  ): Promise<string> {
    return (await this.exchangeIdentity(code, creds)).openid;
  }

  private async stableToken(appid: string, secret: string) {
    const now = Date.now();
    if (this.cached?.appid === appid && this.cached.expiresAt > now)
      return this.cached.token;
    const data = await request(
      new URL("https://api.weixin.qq.com/cgi-bin/stable_token"),
      {
        appid,
        secret,
        grant_type: "client_credential",
        force_refresh: false,
      },
    );
    const token = z.string().regex(/^\S+$/).safeParse(data.access_token);
    const ttl = z
      .number()
      .int()
      .positive()
      .max(7200)
      .safeParse(data.expires_in);
    if (data.errcode || !token.success || !ttl.success) throw unavailable();
    this.cached = {
      appid,
      token: token.data,
      expiresAt: now + (ttl.data - 60) * 1000,
    };
    return token.data;
  }

  async getUnlimitedQRCode(
    scene: string,
    options?: {
      page?: string;
      envVersion?: "release" | "trial" | "develop";
      width?: number;
      checkPath?: boolean;
    },
    creds?: WechatCredentials | null,
  ): Promise<{ contentType: string; image: Buffer }> {
    if (!/^[A-Za-z0-9_]{8,32}$/.test(scene)) {
      throw new Failure(400, "VALIDATION_ERROR", "场景值格式无效");
    }
    const { appid, secret } = resolveCredentials(creds);
    const page = (options?.page || "").trim().replace(/^\/+/, "");
    const payload: Record<string, unknown> = {
      scene,
      check_path: options?.checkPath ?? false,
      env_version: options?.envVersion || "release",
      width: options?.width ?? 280,
    };
    if (page) payload.page = page;

    for (let attempt = 0; attempt < 2; attempt++) {
      const accessToken = await this.stableToken(appid, secret);
      const url = new URL("https://api.weixin.qq.com/wxa/getwxacodeunlimit");
      url.searchParams.set("access_token", accessToken);
      let response: globalThis.Response;
      try {
        response = await fetch(url, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch {
        throw unavailable();
      }
      if (!response.ok) throw unavailable();
      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      const buf = Buffer.from(await response.arrayBuffer());
      if (contentType.startsWith("image/") && buf.length > 64) {
        return { contentType: contentType.split(";")[0], image: buf };
      }
      let parsed: { errcode?: number } = {};
      try {
        parsed = JSON.parse(buf.toString("utf8")) as { errcode?: number };
      } catch {
        throw unavailable();
      }
      if ([40001, 40014, 42001].includes(parsed.errcode ?? 0) && attempt === 0) {
        this.cached = undefined;
        continue;
      }
      if (parsed.errcode === 45009 || parsed.errcode === 45011) {
        throw new Failure(429, "RATE_LIMITED", "请求过于频繁");
      }
      if (parsed.errcode === 41030) {
        throw new Failure(503, "WECHAT_PAGE_UNPUBLISHED", "小程序扫码落地页尚未发布");
      }
      throw unavailable();
    }
    throw unavailable();
  }

  async phoneDetails(
    code: string,
    openid?: string,
    creds?: WechatCredentials | null,
  ): Promise<{
    phone: string;
    phoneNumber: string;
    purePhoneNumber: string;
    countryCode: string;
    watermark: { appid: string; timestamp: number };
  }> {
    const { appid, secret } = config(code, creds);
    if (openid !== undefined && !opaque.safeParse(openid).success)
      throw unverified();
    const url = new URL(
      "https://api.weixin.qq.com/wxa/business/getuserphonenumber",
    );
    url.searchParams.set("access_token", await this.stableToken(appid, secret));
    const data = await request(url, { code, openid });
    if (
      data.errcode === 40029 ||
      data.errcode === 40163 ||
      data.errcode === 40013
    )
      throw unverified();
    if (data.errcode !== 0) {
      if ([40001, 40014, 42001].includes(data.errcode ?? 0))
        this.cached = undefined;
      throw unavailable();
    }
    const info = phoneInfo.safeParse(data.phone_info);
    if (!info.success || info.data.watermark.appid !== appid)
      throw unverified();
    const age = Math.floor(Date.now() / 1000) - info.data.watermark.timestamp;
    const value = "+" + info.data.countryCode + info.data.purePhoneNumber;
    if (age < 0 || age >= 300 || !/^\+[1-9]\d{1,14}$/.test(value))
      throw unverified();
    return {
      phone: value,
      phoneNumber: info.data.phoneNumber || info.data.purePhoneNumber,
      purePhoneNumber: info.data.purePhoneNumber,
      countryCode: info.data.countryCode,
      watermark: info.data.watermark,
    };
  }

  async phone(
    code: string,
    openid?: string,
    creds?: WechatCredentials | null,
  ): Promise<string> {
    return (await this.phoneDetails(code, openid, creds)).phone;
  }
}
