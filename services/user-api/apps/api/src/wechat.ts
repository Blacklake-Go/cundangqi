import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { Failure } from "./http";

const opaque = z.string().min(1).max(512).regex(/^\S+$/);
const phoneInfo = z.object({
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

function config(code: string) {
  const appid = process.env.WECHAT_MINI_PROGRAM_APP_ID;
  const secret = process.env.WECHAT_MINI_PROGRAM_APP_SECRET;
  if (
    !appid ||
    !secret ||
    [appid, secret].some((s) => s === "replace_me" || /\s/.test(s))
  ) {
    throw unavailable();
  }
  if (!opaque.safeParse(code).success) {
    throw new Failure(400, "VALIDATION_ERROR", "授权码格式无效");
  }
  return { appid, secret };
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

  async exchange(code: string): Promise<string> {
    const url = new URL("https://api.weixin.qq.com/sns/jscode2session");
    url.search = new URLSearchParams({
      ...config(code),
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
    return id.data;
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

  async phone(code: string, openid?: string): Promise<string> {
    const { appid, secret } = config(code);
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
    return value;
  }
}
