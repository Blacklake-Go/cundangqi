import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  type OnApplicationShutdown,
  type OnModuleInit,
  Param,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import type { Response } from "express";
import { z } from "zod";
import {
  signedIn,
  socialExchangeInput,
  socialProvidersResult,
  socialSdkSessionInput,
  socialSdkSessionResult,
  wechatQrCancelInput,
  wechatQrCancelResult,
  wechatQrConfirmInput,
  wechatQrConfirmResult,
  wechatQrCreateInput,
  wechatQrCreateResult,
  wechatQrPollInput,
  wechatQrPollResult,
  wechatQrScanInput,
  wechatQrScanResult,
} from "@cundangqi/contracts";
import type { Provider as IdentityProvider } from "@cundangqi/identity";
import { beginAuthCommand, digest, getVault, validated } from "./auth-common";
import { currentConsent, issue } from "./client-auth";
import { Database } from "./db";
import { Failure, type ApiRequest } from "./http";
import {
  InactiveIdentity,
  resolveQqIdentity,
  resolveVerifiedIdentity,
  resolveWechatIdentity,
} from "./identity";
import {
  WechatProvider,
  resolveWechatEnvCredentials,
  type WechatCredentials,
} from "./wechat";

export type SocialRegion = "cn" | "intl";

export interface RuntimeProviderConfig {
  id: string;
  name: string;
  platform: string;
  region: SocialRegion;
  icon: string;
  enabled: boolean;
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
  scopes: string[];
  requestUnionId?: boolean;
  iconLightUrl: string;
  iconDarkUrl: string;
  qrPage?: string;
  qrEnvVersion?: "release" | "trial" | "develop";
  authorizationNonce: string;
}

export interface RuntimeOperationalPolicies {
  autoDirectRegistration: boolean;
  mandatoryEmailOnboarding: boolean;
  signupBonusCredits: number;
  orphanAccountSafety: boolean;
}

export interface RuntimeSocialAuthSnapshot {
  revision: string;
  platformAvailable: boolean;
  defaultFallbackRegion: SocialRegion;
  policies?: RuntimeOperationalPolicies;
  providers: Record<string, RuntimeProviderConfig>;
}

const BASE62 =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const QR_TTL_SECONDS = 300;
const OAUTH_STATE_TTL_SECONDS = 600;
const OAUTH_TICKET_TTL_SECONDS = 120;
const BINDING_COOKIE = "cdq_social_bind";

const SUPPORTED_OAUTH_PROVIDERS = new Set([
  "qq",
  "wechat",
  "douyin",
  "bilibili",
  "google",
  "x",
  "tiktok",
]);

function randomScene(): string {
  const bytes = randomBytes(21);
  let out = "ql_";
  for (let i = 0; i < bytes.length; i++) {
    out += BASE62[bytes[i]! % BASE62.length];
  }
  return out;
}

function randomOpaque(): string {
  return randomBytes(32).toString("base64url");
}

function parseCookie(req: ApiRequest, name: string): string {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return "";
}

function setOAuthBindingCookie(
  req: ApiRequest,
  res: Response,
  browserBinding: string,
) {
  const isHttps =
    req.headers["x-forwarded-proto"] === "https" ||
    (process.env.PUBLIC_ORIGIN || "").startsWith("https://");
  res.setHeader(
    "Set-Cookie",
    `${BINDING_COOKIE}=${encodeURIComponent(browserBinding)}; Path=/api/v1/client/auth/social; HttpOnly; SameSite=Lax; Max-Age=${OAUTH_STATE_TTL_SECONDS}${isHttps ? "; Secure" : ""}`,
  );
}

function detectVisitorRegion(
  req: ApiRequest,
  fallback: SocialRegion,
): { region: SocialRegion; label: string } {
  const country = String(
    req.headers["cf-ipcountry"] ||
      req.headers["x-country-code"] ||
      req.headers["x-vercel-ip-country"] ||
      "",
  )
    .trim()
    .toUpperCase();
  let region: SocialRegion = fallback;
  if (country === "CN") region = "cn";
  else if (country && country !== "XX" && country !== "T1") region = "intl";
  return {
    region,
    label: region === "cn" ? "中国大陆" : "海外/港澳台",
  };
}

function safeNextPath(raw?: string): string {
  const value = (raw || "").trim();
  if (!value || !value.startsWith("/") || value.startsWith("//")) {
    return "/workspace/";
  }
  return value;
}

function identityProviderFor(provider: string): IdentityProvider {
  switch (provider) {
    case "qq":
      return "qq_subject";
    case "wechat":
      return "wechat_openid";
    case "douyin":
      return "douyin_subject";
    case "bilibili":
      return "bilibili_subject";
    case "google":
      return "google_subject";
    case "x":
      return "x_subject";
    case "tiktok":
      return "tiktok_subject";
    default:
      throw new Failure(400, "UNSUPPORTED_PROVIDER", "不支持的第三方登录渠道");
  }
}

function buildAuthorizeUrl(
  provider: string,
  cfg: RuntimeProviderConfig,
  state: string,
  codeVerifier: string,
): string {
  const scopes = cfg.scopes.join(" ");
  switch (provider) {
    case "qq": {
      const url = new URL("https://graph.qq.com/oauth2.0/authorize");
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", cfg.clientId);
      url.searchParams.set("redirect_uri", cfg.callbackUrl);
      url.searchParams.set("state", state);
      url.searchParams.set("scope", cfg.scopes.join(",") || "get_user_info");
      return url.toString();
    }
    case "wechat": {
      const url = new URL("https://open.weixin.qq.com/connect/qrconnect");
      url.searchParams.set("appid", cfg.clientId);
      url.searchParams.set("redirect_uri", cfg.callbackUrl);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", cfg.scopes[0] || "snsapi_login");
      url.searchParams.set("state", state);
      return url.toString() + "#wechat_redirect";
    }
    case "douyin": {
      const url = new URL("https://open.douyin.com/platform/oauth/connect/");
      url.searchParams.set("client_key", cfg.clientId);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", cfg.scopes.join(",") || "user_info");
      url.searchParams.set("redirect_uri", cfg.callbackUrl);
      url.searchParams.set("state", state);
      return url.toString();
    }
    case "bilibili": {
      const url = new URL("https://passport.bilibili.com/register/pc_oauth2.html");
      url.searchParams.set("client_id", cfg.clientId);
      url.searchParams.set("return_url", cfg.callbackUrl);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("state", state);
      return url.toString();
    }
    case "google": {
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.searchParams.set("client_id", cfg.clientId);
      url.searchParams.set("redirect_uri", cfg.callbackUrl);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", scopes || "openid profile email");
      url.searchParams.set("state", state);
      url.searchParams.set("access_type", "online");
      return url.toString();
    }
    case "x": {
      const challenge = createHash("sha256")
        .update(codeVerifier)
        .digest("base64url");
      const url = new URL("https://x.com/i/oauth2/authorize");
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", cfg.clientId);
      url.searchParams.set("redirect_uri", cfg.callbackUrl);
      url.searchParams.set("scope", scopes || "users.read tweet.read");
      url.searchParams.set("state", state);
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("code_challenge_method", "S256");
      return url.toString();
    }
    case "tiktok": {
      const url = new URL("https://www.tiktok.com/v2/auth/authorize/");
      url.searchParams.set("client_key", cfg.clientId);
      url.searchParams.set("scope", cfg.scopes.join(",") || "user.info.basic");
      url.searchParams.set("response_type", "code");
      url.searchParams.set("redirect_uri", cfg.callbackUrl);
      url.searchParams.set("state", state);
      return url.toString();
    }
    default:
      throw new Failure(400, "UNSUPPORTED_PROVIDER", "不支持的第三方登录渠道");
  }
}

async function fetchJson(
  url: string,
  init?: RequestInit,
): Promise<{ status: number; text: string; json: Record<string, unknown> }> {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    const cleaned = text.trim().replace(/^callback\(\s*([\s\S]*?)\s*\);?$/, "$1");
    json = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { status: res.status, text, json };
}

function sanitizeThirdPartyAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "qlogo.cn" ||
        parsed.hostname.endsWith(".qlogo.cn"))
    ) {
      parsed.protocol = "https:";
    }
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeThirdPartyNickname(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!cleaned) return null;
  return Array.from(cleaned).slice(0, 80).join("") || null;
}

function sanitizeThirdPartyProfile(raw: Record<string, unknown>): Record<string, unknown> | null {
  const profile: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!/^[A-Za-z0-9_]{1,64}$/.test(key) || /token|secret|password/i.test(key)) {
      continue;
    }
    if (typeof value === "string") {
      profile[key] = value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 1024);
    } else if (typeof value === "number" && Number.isFinite(value)) {
      profile[key] = value;
    } else if (typeof value === "boolean" || value === null) {
      profile[key] = value;
    }
  }
  return Object.keys(profile).length ? profile : null;
}

function thirdPartyAvatarSource(provider: string): string | null {
  const allowed = new Set([
    "wechat",
    "google",
    "apple",
    "qq",
    "x",
    "douyin",
    "bilibili",
    "tiktok",
  ]);
  return allowed.has(provider) ? `third_party_${provider}` : null;
}

async function redeemOAuthSubject(
  provider: string,
  cfg: RuntimeProviderConfig,
  code: string,
  codeVerifier: string,
): Promise<{
  subject: string;
  openid?: string;
  unionid?: string | null;
  avatarUrl: string | null;
  nickname?: string | null;
  qqProfile?: Record<string, unknown> | null;
}> {
  if (provider === "google") {
    const tokenRes = await fetchJson("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: cfg.callbackUrl,
        grant_type: "authorization_code",
      }),
    });
    const accessToken = String(tokenRes.json.access_token || "");
    if (!accessToken) throw new Failure(401, "OAUTH_FAILED", "Google 授权失败");
    const userRes = await fetchJson("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const sub = String(userRes.json.sub || "");
    if (!sub) throw new Failure(401, "OAUTH_FAILED", "无法获取 Google 账号标识");
    return { subject: sub, avatarUrl: sanitizeThirdPartyAvatarUrl(userRes.json.picture) };
  }

  if (provider === "x") {
    const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64");
    const tokenRes = await fetchJson("https://api.x.com/2/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams({
        code,
        grant_type: "authorization_code",
        client_id: cfg.clientId,
        redirect_uri: cfg.callbackUrl,
        code_verifier: codeVerifier,
      }),
    });
    const accessToken = String(tokenRes.json.access_token || "");
    if (!accessToken) throw new Failure(401, "OAUTH_FAILED", "X 授权失败");
    const meRes = await fetchJson("https://api.x.com/2/users/me?user.fields=profile_image_url", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const meData = meRes.json.data as { id?: string; profile_image_url?: string } | undefined;
    const id = String(meData?.id || "");
    if (!id) throw new Failure(401, "OAUTH_FAILED", "无法获取 X 账号标识");
    return { subject: id, avatarUrl: sanitizeThirdPartyAvatarUrl(meData?.profile_image_url) };
  }

  if (provider === "qq") {
    const tokenUrl = new URL("https://graph.qq.com/oauth2.0/token");
    tokenUrl.searchParams.set("grant_type", "authorization_code");
    tokenUrl.searchParams.set("client_id", cfg.clientId);
    tokenUrl.searchParams.set("client_secret", cfg.clientSecret);
    tokenUrl.searchParams.set("code", code);
    tokenUrl.searchParams.set("redirect_uri", cfg.callbackUrl);
    tokenUrl.searchParams.set("fmt", "json");
    tokenUrl.searchParams.set("need_openid", "1");
    const tokenRes = await fetchJson(tokenUrl.toString());
    const accessToken =
      String(tokenRes.json.access_token || "") ||
      new URLSearchParams(tokenRes.text).get("access_token") ||
      "";
    if (!accessToken) throw new Failure(401, "OAUTH_FAILED", "QQ 授权失败");
    let openid =
      String(tokenRes.json.openid || "") ||
      new URLSearchParams(tokenRes.text).get("openid") ||
      "";
    let unionid: string | null = null;
    const requestUnionId = cfg.requestUnionId === true;
    if (!openid || requestUnionId) {
      const loadQqMe = (withUnionId: boolean) => {
        const meUrl = new URL("https://graph.qq.com/oauth2.0/me");
        meUrl.searchParams.set("access_token", accessToken);
        meUrl.searchParams.set("fmt", "json");
        if (withUnionId) meUrl.searchParams.set("unionid", "1");
        return fetchJson(meUrl.toString());
      };
      const meRes = await loadQqMe(requestUnionId);
      openid = String(meRes.json.openid || openid);
      unionid = requestUnionId
        ? String(meRes.json.unionid || "") || null
        : null;
      if (requestUnionId && !openid) {
        const fallback = await loadQqMe(false);
        openid = String(fallback.json.openid || "");
      }
    }
    if (!openid) {
      throw new Failure(401, "OAUTH_FAILED", "无法获取 QQ 账号标识");
    }
    const subject = openid;
    let avatarUrl: string | null = null;
    let nickname: string | null = null;
    let qqProfile: Record<string, unknown> | null = null;
    if (openid) {
      try {
        const infoUrl = new URL("https://graph.qq.com/user/get_user_info");
        infoUrl.searchParams.set("access_token", accessToken);
        infoUrl.searchParams.set("oauth_consumer_key", cfg.clientId);
        infoUrl.searchParams.set("openid", openid);
        const infoRes = await fetchJson(infoUrl.toString());
        if (
          infoRes.json.ret === undefined ||
          Number(infoRes.json.ret) === 0
        ) {
          nickname = sanitizeThirdPartyNickname(infoRes.json.nickname);
          qqProfile = sanitizeThirdPartyProfile(infoRes.json);
          avatarUrl = sanitizeThirdPartyAvatarUrl(
            infoRes.json.figureurl_qq_2 ||
              infoRes.json.figureurl_2 ||
              infoRes.json.figureurl_qq_1 ||
              infoRes.json.figureurl_1 ||
              infoRes.json.figureurl,
          );
        }
      } catch {
        // Profile fetch is best-effort and must not block login.
      }
    }
    return { subject, openid, unionid, avatarUrl, nickname, qqProfile };
  }

  if (provider === "wechat") {
    const tokenUrl = new URL("https://api.weixin.qq.com/sns/oauth2/access_token");
    tokenUrl.searchParams.set("appid", cfg.clientId);
    tokenUrl.searchParams.set("secret", cfg.clientSecret);
    tokenUrl.searchParams.set("code", code);
    tokenUrl.searchParams.set("grant_type", "authorization_code");
    const tokenRes = await fetchJson(tokenUrl.toString());
    const subject = String(tokenRes.json.openid || "");
    if (!subject) throw new Failure(401, "OAUTH_FAILED", "微信授权失败");
    let avatarUrl: string | null = null;
    const accessToken = String(tokenRes.json.access_token || "");
    if (accessToken) {
      try {
        const infoUrl = new URL("https://api.weixin.qq.com/sns/userinfo");
        infoUrl.searchParams.set("access_token", accessToken);
        infoUrl.searchParams.set("openid", subject);
        const infoRes = await fetchJson(infoUrl.toString());
        avatarUrl = sanitizeThirdPartyAvatarUrl(infoRes.json.headimgurl);
      } catch {
        // Avatar fetch is best-effort and must not block login.
      }
    }
    return { subject, avatarUrl };
  }

  if (provider === "douyin") {
    const tokenRes = await fetchJson("https://open.douyin.com/oauth/access_token/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: cfg.clientId,
        client_secret: cfg.clientSecret,
        code,
        grant_type: "authorization_code",
      }),
    });
    const data = (tokenRes.json.data as Record<string, unknown> | undefined) || tokenRes.json;
    const subject = String(data.open_id || data.union_id || "");
    if (!subject) throw new Failure(401, "OAUTH_FAILED", "抖音授权失败");
    return { subject, avatarUrl: sanitizeThirdPartyAvatarUrl(data.avatar) };
  }

  if (provider === "bilibili") {
    const tokenRes = await fetchJson("https://api.bilibili.com/x/account-oauth2/v1/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        code,
        grant_type: "authorization_code",
      }),
    });
    const data = (tokenRes.json.data as Record<string, unknown> | undefined) || tokenRes.json;
    const accessToken = String(data.access_token || "");
    if (!accessToken) throw new Failure(401, "OAUTH_FAILED", "哔哩哔哩授权失败");
    const infoUrl = new URL("https://member.bilibili.com/arcopen/fn/user/account/info");
    infoUrl.searchParams.set("client_id", cfg.clientId);
    infoUrl.searchParams.set("access_token", accessToken);
    const infoRes = await fetchJson(infoUrl.toString());
    const infoData = (infoRes.json.data as Record<string, unknown> | undefined) || {};
    const subject = String(infoData.openid || "");
    if (!subject) throw new Failure(401, "OAUTH_FAILED", "无法获取哔哩哔哩账号标识");
    return { subject, avatarUrl: sanitizeThirdPartyAvatarUrl(infoData.face) };
  }

  if (provider === "tiktok") {
    const tokenRes = await fetchJson("https://open.tiktokapis.com/v2/oauth/token/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: cfg.clientId,
        client_secret: cfg.clientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: cfg.callbackUrl,
      }),
    });
    const subject = String(tokenRes.json.open_id || "");
    if (!subject) throw new Failure(401, "OAUTH_FAILED", "TikTok 授权失败");
    return { subject, avatarUrl: sanitizeThirdPartyAvatarUrl(tokenRes.json.avatar_url) };
  }

  throw new Failure(400, "UNSUPPORTED_PROVIDER", "不支持的第三方登录渠道");
}

@Injectable()
export class SocialAuthRuntimeService implements OnModuleInit, OnApplicationShutdown {
  private cache?: { snapshot: RuntimeSocialAuthSnapshot; expiresAt: number };
  private cleanupTimer?: NodeJS.Timeout;

  constructor(@Inject(Database) private readonly db: Database) {}

  onModuleInit() {
    if (process.env.NODE_ENV === "test") return;
    this.cleanupTimer = setInterval(() => {
      void this.cleanupExpiredRecords();
    }, 60 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  onApplicationShutdown() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }
  }

  async cleanupExpiredRecords() {
    try {
      await this.db.transaction(async (tx) => {
        await tx.query(
          `UPDATE wechat_qr_login_sessions
           SET status = 'expired'
           WHERE status IN ('pending','scanned','confirmed')
             AND expires_at <= clock_timestamp()`,
        );
        await tx.query(
          `DELETE FROM wechat_qr_login_sessions
           WHERE expires_at < clock_timestamp() - interval '7 days'`,
        );
        await tx.query(
          `DELETE FROM social_oauth_states
           WHERE expires_at < clock_timestamp() - interval '7 days'`,
        );
        await tx.query(
          `DELETE FROM social_oauth_tickets
           WHERE expires_at < clock_timestamp() - interval '7 days'`,
        );
        await tx.query(
          `DELETE FROM auth_commands
           WHERE created_at < clock_timestamp() - interval '7 days'`,
        );
      });
    } catch {
      // Best-effort maintenance; never crash request handling
    }
  }

  private fallbackSnapshot(): RuntimeSocialAuthSnapshot {
    const envWechat = resolveWechatEnvCredentials();
    const providers: Record<string, RuntimeProviderConfig> = {};
    if (envWechat) {
      providers.wechat_miniprogram = {
        id: "wechat_miniprogram",
        name: "微信小程序码登录",
        platform: "WeChat Mini Program getWXACodeUnlimit",
        region: "cn",
        icon: "wechat",
        enabled: true,
        clientId: envWechat.appid,
        clientSecret: envWechat.secret,
        callbackUrl: "",
        scopes: ["jscode2session", "getwxacodeunlimit"],
        iconLightUrl: "",
        iconDarkUrl: "",
        qrPage: process.env.WECHAT_MINI_PROGRAM_QR_PAGE || "pages/auth/login/index",
        qrEnvVersion:
          (process.env.WECHAT_MINI_PROGRAM_QR_ENV_VERSION as
            | "release"
            | "trial"
            | "develop"
            | undefined) || "release",
        authorizationNonce: "env",
      };
    }
    return {
      revision: "env",
      platformAvailable: true,
      defaultFallbackRegion: "cn",
      policies: {
        autoDirectRegistration: true,
        mandatoryEmailOnboarding: false,
        signupBonusCredits: 0,
        orphanAccountSafety: true,
      },
      providers,
    };
  }

  async getRuntime(forceRefresh = false): Promise<RuntimeSocialAuthSnapshot> {
    const now = Date.now();
    if (!forceRefresh && this.cache && this.cache.expiresAt > now) {
      return this.cache.snapshot;
    }
    const baseUrl = (process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL || "").trim().replace(/\/+$/, "");
    const token = (process.env.SOCIAL_AUTH_INTERNAL_TOKEN || "").trim();
    if (!baseUrl || !token) {
      return this.fallbackSnapshot();
    }
    try {
      const res = await fetch(`${baseUrl}/api/v1/internal/social-auth/runtime`, {
        headers: { "X-Internal-Token": token },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return this.cache?.snapshot ?? this.fallbackSnapshot();
      const snapshot = (await res.json()) as RuntimeSocialAuthSnapshot;
      if (!snapshot.providers?.wechat_miniprogram?.clientId) {
        const envWechat = resolveWechatEnvCredentials();
        if (envWechat) {
          const existing = snapshot.providers?.wechat_miniprogram;
          snapshot.providers = {
            ...snapshot.providers,
            wechat_miniprogram: {
              ...(existing ?? this.fallbackSnapshot().providers.wechat_miniprogram!),
              clientId: envWechat.appid,
              clientSecret: envWechat.secret,
              enabled: existing ? existing.enabled : true,
            },
          };
        }
      }
      this.cache = { snapshot, expiresAt: now + 5_000 };
      return snapshot;
    } catch {
      return this.cache?.snapshot ?? this.fallbackSnapshot();
    }
  }

  async getMiniProgramConfig(): Promise<{
    enabled: boolean;
    creds: WechatCredentials | null;
    page: string;
    envVersion: "release" | "trial" | "develop";
    autoDirectRegistration: boolean;
  }> {
    const runtime = await this.getRuntime();
    const mp = runtime.providers?.wechat_miniprogram;
    const autoDirectRegistration = runtime.policies?.autoDirectRegistration ?? true;
    if (mp && mp.clientId && mp.clientSecret) {
      return {
        enabled: runtime.platformAvailable && mp.enabled,
        creds: { appid: mp.clientId, secret: mp.clientSecret },
        page: mp.qrPage || process.env.WECHAT_MINI_PROGRAM_QR_PAGE || "pages/auth/login/index",
        envVersion: mp.qrEnvVersion || "release",
        autoDirectRegistration,
      };
    }
    const env = resolveWechatEnvCredentials();
    return {
      enabled: Boolean(env),
      creds: env,
      page: process.env.WECHAT_MINI_PROGRAM_QR_PAGE || "pages/auth/login/index",
      envVersion:
        (process.env.WECHAT_MINI_PROGRAM_QR_ENV_VERSION as
          | "release"
          | "trial"
          | "develop"
          | undefined) || "release",
      autoDirectRegistration,
    };
  }

  markVerified(providerId: string) {
    const baseUrl = (process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL || "").trim().replace(/\/+$/, "");
    const token = (process.env.SOCIAL_AUTH_INTERNAL_TOKEN || "").trim();
    if (!baseUrl || !token) return;
    void fetch(`${baseUrl}/api/v1/internal/social-auth/verified`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Token": token,
      },
      body: JSON.stringify({ provider: providerId }),
      signal: AbortSignal.timeout(3000),
    }).catch(() => undefined);
  }
}

@Controller("client/auth/wechat-qr")
export class WechatQrAuthController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(WechatProvider) private readonly wechat: WechatProvider,
    @Inject(SocialAuthRuntimeService)
    private readonly runtime: SocialAuthRuntimeService,
  ) {}

  @Post("create")
  @HttpCode(200)
  async create(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(wechatQrCreateInput, body);
    const mp = await this.runtime.getMiniProgramConfig();
    if (!mp.enabled || !mp.creds) {
      throw new Failure(
        503,
        "WECHAT_QR_UNAVAILABLE",
        "微信小程序码登录尚未启用或未配置凭据",
      );
    }
    const scene = randomScene();
    const pollToken = randomOpaque();

    await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "wechat_qr_create");
      await currentConsent(tx, input.consent);
    });

    const qr = await this.wechat.getUnlimitedQRCode(
      scene,
      {
        page: mp.page,
        envVersion: mp.envVersion,
        width: 280,
        checkPath: false,
      },
      mp.creds,
    );

    const created = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ id: string; expires_at: Date }>(
        `INSERT INTO wechat_qr_login_sessions(
           scene, poll_token_hash, installation_hash, terms_document_id, privacy_document_id, expires_at
         )
         VALUES($1, $2, $3, $4, $5, clock_timestamp() + make_interval(secs => $6))
         RETURNING id, expires_at`,
        [
          scene,
          digest(pollToken),
          digest(input.installation_id.toLowerCase()),
          input.consent.terms,
          input.consent.privacy,
          QR_TTL_SECONDS,
        ],
      );
      return rows[0]!;
    });

    return wechatQrCreateResult.parse({
      request_id: req.request_id,
      data: {
        session_id: created.id,
        poll_token: pollToken,
        scene,
        qr_image_data_url: `data:${qr.contentType};base64,${qr.image.toString("base64")}`,
        expires_at: created.expires_at.toISOString(),
        expires_in: QR_TTL_SECONDS,
        poll_interval_ms: 2000,
      },
    });
  }

  @Post("scan")
  @HttpCode(200)
  async scan(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(wechatQrScanInput, body);
    const row = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{
        status: string;
        expires_at: Date;
      }>(
        `UPDATE wechat_qr_login_sessions
         SET status = CASE WHEN status = 'pending' THEN 'scanned' ELSE status END,
             scanned_at = COALESCE(scanned_at, clock_timestamp())
         WHERE scene = $1 AND status IN ('pending','scanned','confirmed') AND expires_at > clock_timestamp()
         RETURNING status, expires_at`,
        [input.scene],
      );
      return rows[0];
    });
    if (!row) {
      throw new Failure(410, "QR_EXPIRED", "小程序码已失效，请刷新网页重新扫码");
    }
    return wechatQrScanResult.parse({
      request_id: req.request_id,
      data: {
        status: row.status === "confirmed" ? "confirmed" : "scanned",
        expires_at: row.expires_at.toISOString(),
      },
    });
  }

  @Post("cancel")
  @HttpCode(200)
  async cancel(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(wechatQrCancelInput, body);
    const cancelled = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ status: string }>(
        `UPDATE wechat_qr_login_sessions
         SET status = 'cancelled'
         WHERE scene = $1
           AND status IN ('pending','scanned')
           AND expires_at > clock_timestamp()
         RETURNING status`,
        [input.scene],
      );
      return Boolean(rows[0]);
    });
    return wechatQrCancelResult.parse({
      request_id: req.request_id,
      data: {
        status: cancelled ? "cancelled" : "expired",
      },
    });
  }

  @Post("confirm")
  @HttpCode(200)
  async confirm(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(wechatQrConfirmInput, body);
    const mp = await this.runtime.getMiniProgramConfig();
    if (!mp.enabled || !mp.creds) {
      throw new Failure(503, "WECHAT_QR_UNAVAILABLE", "微信服务暂不可用");
    }

    const pendingCheck = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `SELECT id FROM wechat_qr_login_sessions
         WHERE scene = $1 AND status IN ('pending','scanned') AND expires_at > clock_timestamp()`,
        [input.scene],
      );
      return rows[0];
    });
    if (!pendingCheck) {
      throw new Failure(410, "QR_EXPIRED", "小程序码已失效或已被使用，请刷新网页重试");
    }

    const identity = await this.wechat.exchangeIdentity(input.code, mp.creds);
    const vault = getVault();

    const confirmed = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "wechat_qr_confirm");
      const { rows } = await tx.query<{ id: string }>(
        `SELECT id FROM wechat_qr_login_sessions
         WHERE scene = $1 AND status IN ('pending','scanned') AND expires_at > clock_timestamp()
         FOR UPDATE`,
        [input.scene],
      );
      if (!rows.length) {
        throw new Failure(410, "QR_EXPIRED", "小程序码已失效或已被使用");
      }
      let userId: string;
      try {
        userId = await resolveWechatIdentity(
          tx,
          vault,
          identity.openid,
          identity.unionid,
          "web",
          req.request_id,
          mp.autoDirectRegistration,
        );
      } catch (error) {
        if (!(error instanceof InactiveIdentity)) throw error;
        await tx.query(
          "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES ($1,$2,$3)",
          [error.ownerId, "inactive_login_denied", req.request_id],
        );
        return false;
      }
      await tx.query(
        `UPDATE user_profiles
         SET wechat_profile = COALESCE(wechat_profile, '{}'::jsonb) || $2::jsonb,
             wechat_profile_updated_at = clock_timestamp(),
             updated_at = clock_timestamp()
         WHERE user_id = $1`,
        [
          userId,
          JSON.stringify({
            openid_bound: true,
            unionid_bound: Boolean(identity.unionid),
            auth_channel: "wechat_miniprogram",
          }),
        ],
      );
      await tx.query(
        `UPDATE wechat_qr_login_sessions
         SET status = 'confirmed', user_id = $2, confirmed_at = clock_timestamp()
         WHERE id = $1`,
        [rows[0]!.id, userId],
      );
      await tx.query(
        "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES ($1,$2,$3)",
        [userId, "wechat_qr_confirmed", req.request_id],
      );
      return true;
    });

    if (!confirmed) {
      throw new Failure(403, "FORBIDDEN", "账户不可用");
    }
    return wechatQrConfirmResult.parse({
      request_id: req.request_id,
      data: { confirmed: true },
    });
  }

  @Post("poll")
  @HttpCode(200)
  async poll(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(wechatQrPollInput, body);
    const installationHash = digest(input.installation_id.toLowerCase());
    const pollTokenHash = digest(input.poll_token);

    const outcome = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        status: string;
        user_id: string | null;
        terms_document_id: string;
        privacy_document_id: string;
        expires_at: Date;
        expired: boolean;
      }>(
        `SELECT id, status, user_id, terms_document_id, privacy_document_id, expires_at,
                (expires_at <= clock_timestamp()) AS expired
         FROM wechat_qr_login_sessions
         WHERE id = $1 AND poll_token_hash = $2 AND installation_hash = $3
         FOR UPDATE`,
        [input.session_id, pollTokenHash, installationHash],
      );
      const session = rows[0];
      if (!session) {
        throw new Failure(404, "QR_SESSION_NOT_FOUND", "扫码会话不存在，请刷新小程序码");
      }
      if (session.status === "cancelled") {
        return { kind: "cancelled" as const };
      }
      if (session.expired || session.status === "expired" || session.status === "consumed") {
        if (session.status !== "consumed" && session.status !== "expired") {
          await tx.query(
            "UPDATE wechat_qr_login_sessions SET status='expired' WHERE id=$1",
            [session.id],
          );
        }
        return { kind: "expired" as const };
      }
      if (session.status === "pending" || session.status === "scanned") {
        return {
          kind: "waiting" as const,
          status: session.status as "pending" | "scanned",
          expires_at: session.expires_at.toISOString(),
        };
      }
      if (session.status === "confirmed" && session.user_id) {
        const userRows = await tx.query<{ status: string }>(
          "SELECT status FROM users WHERE id = $1 FOR SHARE",
          [session.user_id],
        );
        if (userRows.rows[0]?.status !== "active") {
          throw new Failure(403, "FORBIDDEN", "账户不可用");
        }
        await tx.query(
          `UPDATE wechat_qr_login_sessions
           SET status = 'consumed', consumed_at = clock_timestamp()
           WHERE id = $1`,
          [session.id],
        );
        await tx.query(
          `INSERT INTO user_legal_consents(user_id,document_id) VALUES($1,$2),($1,$3)
           ON CONFLICT DO NOTHING`,
          [session.user_id, session.terms_document_id, session.privacy_document_id],
        );
        const inst = await tx.query<{ id: string }>(
          `INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,'web',$2)
           ON CONFLICT(user_id,channel,device_hash) DO UPDATE SET device_hash=excluded.device_hash
           RETURNING id`,
          [session.user_id, installationHash],
        );
        await tx.query(
          "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES ($1,$2,$3)",
          [session.user_id, "wechat_qr_web_login", req.request_id],
        );
        const issued = await issue(tx, session.user_id, inst.rows[0]!.id, req.request_id);
        return { kind: "authenticated" as const, issued };
      }
      return { kind: "expired" as const };
    });

    if (outcome.kind === "expired") {
      return wechatQrPollResult.parse({
        request_id: req.request_id,
        data: { status: "expired" },
      });
    }
    if (outcome.kind === "cancelled") {
      return wechatQrPollResult.parse({
        request_id: req.request_id,
        data: { status: "cancelled" },
      });
    }
    if (outcome.kind === "waiting") {
      return wechatQrPollResult.parse({
        request_id: req.request_id,
        data: { status: outcome.status, expires_at: outcome.expires_at },
      });
    }
    this.runtime.markVerified("wechat_miniprogram");
    return wechatQrPollResult.parse({
      request_id: req.request_id,
      data: {
        status: "authenticated",
        ...outcome.issued.data,
      },
    });
  }
}

@Controller("client/auth/social")
export class SocialAuthController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SocialAuthRuntimeService)
    private readonly runtime: SocialAuthRuntimeService,
  ) {}

  private async createOAuthState(
    req: ApiRequest,
    provider: string,
    installationId: string | undefined,
    termsId: string | undefined,
    privacyId: string | undefined,
    nextPath: string | undefined,
    operation?: string,
  ) {
    const instParsed = z.uuid().safeParse(installationId);
    if (!instParsed.success) {
      throw new Failure(400, "VALIDATION_ERROR", "浏览器设备标识无效，请刷新页面重试");
    }
    const state = randomOpaque();
    const browserBinding = randomOpaque();
    const codeVerifier = randomOpaque();
    const safeNext = safeNextPath(nextPath);

    await this.db.transaction(async (tx) => {
      if (operation) await beginAuthCommand(tx, req, operation);
      let terms = termsId;
      let privacy = privacyId;
      if (
        !z.uuid().safeParse(terms).success ||
        !z.uuid().safeParse(privacy).success
      ) {
        const { rows } = await tx.query<{ kind: string; id: string }>(
          `SELECT DISTINCT ON(kind) kind, id FROM legal_documents
           WHERE effective_at <= statement_timestamp() ORDER BY kind, effective_at DESC`,
        );
        terms = rows.find((r) => r.kind === "terms")?.id;
        privacy = rows.find((r) => r.kind === "privacy")?.id;
      }
      if (!terms || !privacy) {
        throw new Failure(503, "LEGAL_NOT_READY", "协议版本尚未生效");
      }
      await currentConsent(tx, { terms, privacy, agreed: true });
      await tx.query(
        `INSERT INTO social_oauth_states(
           state_hash, provider, code_verifier, browser_binding_hash, installation_hash,
           terms_document_id, privacy_document_id, next_path, expires_at
         )
         VALUES($1, $2, $3, $4, $5, $6, $7, $8, clock_timestamp() + make_interval(secs => $9))`,
        [
          digest(state),
          provider,
          codeVerifier,
          digest(browserBinding),
          digest(instParsed.data.toLowerCase()),
          terms,
          privacy,
          safeNext,
          OAUTH_STATE_TTL_SECONDS,
        ],
      );
    });

    return { state, browserBinding, codeVerifier, safeNext };
  }

  @Get("providers")
  async listProviders(@Req() req: ApiRequest) {
    const snapshot = await this.runtime.getRuntime();
    const { region, label } = detectVisitorRegion(
      req,
      snapshot.defaultFallbackRegion,
    );
    const mp = await this.runtime.getMiniProgramConfig();
    const providers = snapshot.platformAvailable
      ? Object.values(snapshot.providers)
          .filter(
            (item) =>
              item.enabled &&
              item.id !== "wechat_miniprogram" &&
              SUPPORTED_OAUTH_PROVIDERS.has(item.id) &&
              item.region === region,
          )
          .map((item) => ({
            id: item.id,
            name: item.name,
            platform: item.platform,
            region: item.region,
            icon: item.icon,
            authorizeUrl: `/api/v1/client/auth/social/${encodeURIComponent(item.id)}/start`,
            ...(item.iconLightUrl ? { iconLightUrl: item.iconLightUrl } : {}),
            ...(item.iconDarkUrl ? { iconDarkUrl: item.iconDarkUrl } : {}),
          }))
      : [];

    return socialProvidersResult.parse({
      request_id: req.request_id,
      data: {
        region,
        regionLabel: label,
        wechatQrEnabled: mp.enabled,
        providers,
      },
    });
  }

  @Get("brand-icons/:filename")
  async getBrandIcon(
    @Param("filename") filename: string,
    @Res() res: Response,
  ) {
    if (!/^[a-f0-9]{24,64}\.(png|webp|jpg|jpeg)$/.test(filename)) {
      res.status(404).end();
      return;
    }
    const baseUrl = (process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL || "").trim().replace(/\/+$/, "");
    const token = (process.env.SOCIAL_AUTH_INTERNAL_TOKEN || "").trim();
    if (!baseUrl || !token) {
      res.status(404).end();
      return;
    }
    try {
      const upstream = await fetch(
        `${baseUrl}/api/v1/internal/social-auth/brand-icons/${encodeURIComponent(filename)}`,
        {
          headers: { "X-Internal-Token": token },
          signal: AbortSignal.timeout(3000),
        },
      );
      if (!upstream.ok) {
        res.status(404).end();
        return;
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.set({
        "Content-Type": upstream.headers.get("content-type") || "image/png",
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      });
      res.status(200).send(buf);
    } catch {
      res.status(503).end();
    }
  }

  @Get(":provider/start")
  async startOAuth(
    @Req() req: ApiRequest,
    @Res() res: Response,
    @Param("provider") provider: string,
    @Query("installation_id") installationId?: string,
    @Query("terms") termsId?: string,
    @Query("privacy") privacyId?: string,
    @Query("next") nextPath?: string,
  ) {
    if (!SUPPORTED_OAUTH_PROVIDERS.has(provider)) {
      res.redirect(302, "/login?social_error=" + encodeURIComponent("不支持的第三方登录渠道"));
      return;
    }
    const snapshot = await this.runtime.getRuntime(true);
    const cfg = snapshot.providers?.[provider];
    if (!snapshot.platformAvailable || !cfg || !cfg.enabled || !cfg.clientId || !cfg.clientSecret) {
      res.redirect(302, "/login?social_error=" + encodeURIComponent("该第三方登录渠道尚未启用"));
      return;
    }
    let prepared;
    try {
      prepared = await this.createOAuthState(
        req,
        provider,
        installationId,
        termsId,
        privacyId,
        nextPath,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "发起授权失败";
      res.redirect(302, "/login?social_error=" + encodeURIComponent(msg));
      return;
    }

    const authorizeUrl = buildAuthorizeUrl(
      provider,
      cfg,
      prepared.state,
      prepared.codeVerifier,
    );
    setOAuthBindingCookie(req, res, prepared.browserBinding);
    res.redirect(302, authorizeUrl);
  }

  @Post("qq/sdk-session")
  @HttpCode(200)
  async createQqSdkSession(
    @Req() req: ApiRequest,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    const input = validated(socialSdkSessionInput, body);
    const snapshot = await this.runtime.getRuntime(true);
    const cfg = snapshot.providers?.qq;
    if (
      !snapshot.platformAvailable ||
      !cfg ||
      !cfg.enabled ||
      !cfg.clientId ||
      !cfg.clientSecret
    ) {
      throw new Failure(503, "SOCIAL_LOGIN_UNAVAILABLE", "QQ 登录尚未启用");
    }
    if (!cfg.callbackUrl) {
      throw new Failure(503, "SOCIAL_LOGIN_UNAVAILABLE", "QQ 登录回调地址未配置");
    }
    const prepared = await this.createOAuthState(
      req,
      "qq",
      input.installation_id,
      input.terms,
      input.privacy,
      input.next,
      "social_sdk_session",
    );
    setOAuthBindingCookie(req, res, prepared.browserBinding);
    return socialSdkSessionResult.parse({
      request_id: req.request_id,
      data: {
        provider: "qq",
        appid: cfg.clientId,
        redirect_uri: cfg.callbackUrl,
        state: prepared.state,
        scope: cfg.scopes.length ? cfg.scopes : ["get_user_info"],
      },
    });
  }

  @Get(":provider/callback")
  async callbackOAuth(
    @Req() req: ApiRequest,
    @Res() res: Response,
    @Param("provider") provider: string,
    @Query("state") state?: string,
    @Query("code") code?: string,
    @Query("error") oauthError?: string,
  ) {
    const fail = (msg: string) =>
      res.redirect(302, "/login?social_error=" + encodeURIComponent(msg));
    if (oauthError) {
      fail("第三方授权已取消或被拒绝");
      return;
    }
    if (!SUPPORTED_OAUTH_PROVIDERS.has(provider) || !state || !code) {
      fail("授权回调参数不完整");
      return;
    }
    const browserBinding = parseCookie(req, BINDING_COOKIE);
    if (!browserBinding) {
      fail("浏览器授权会话已失效，请重新发起登录");
      return;
    }
    const snapshot = await this.runtime.getRuntime(true);
    const cfg = snapshot.providers?.[provider];
    if (!snapshot.platformAvailable || !cfg || !cfg.enabled || !cfg.clientId || !cfg.clientSecret) {
      fail("该第三方登录渠道尚未启用");
      return;
    }

    const stateRow = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{
        code_verifier: string | null;
        installation_hash: Buffer;
        terms_document_id: string;
        privacy_document_id: string;
        next_path: string;
      }>(
        `UPDATE social_oauth_states
         SET consumed_at = clock_timestamp()
         WHERE state_hash = $1 AND provider = $2 AND browser_binding_hash = $3
           AND consumed_at IS NULL AND expires_at > clock_timestamp()
         RETURNING code_verifier, installation_hash, terms_document_id, privacy_document_id, next_path`,
        [digest(state), provider, digest(browserBinding)],
      );
      return rows[0];
    });
    if (!stateRow) {
      fail("授权 state 已失效或重复使用，请重新登录");
      return;
    }

    let redeemed: Awaited<ReturnType<typeof redeemOAuthSubject>>;
    try {
      redeemed = await redeemOAuthSubject(
        provider,
        cfg,
        code,
        stateRow.code_verifier || "",
      );
    } catch (err) {
      fail(err instanceof Error ? err.message : "第三方身份验证失败");
      return;
    }

    const ticket = randomOpaque();
    const vault = getVault();
    try {
      await this.db.transaction(async (tx) => {
        const allowCreate = snapshot.policies?.autoDirectRegistration !== false;
        let userId: string;
        if (provider === "qq" && redeemed.openid) {
          userId = await resolveQqIdentity(
            tx,
            vault,
            redeemed.openid,
            redeemed.unionid,
            "web",
            req.request_id,
            allowCreate,
          );
        } else {
          const identityProvider = identityProviderFor(provider);
          if (!allowCreate) {
            const existing = await tx.query(
              `SELECT 1 FROM user_identity_credentials
               WHERE provider = $1 AND subject_hash = $2 AND revoked_at IS NULL`,
              [identityProvider, vault.hash(identityProvider, redeemed.subject)],
            );
            if (!existing.rowCount) {
              throw new Failure(
                403,
                "REGISTRATION_DISABLED",
                "当前暂未开放新用户自动注册，请先联系管理员",
              );
            }
          }
          userId = await resolveVerifiedIdentity(
            tx,
            vault,
            identityProvider,
            redeemed.subject,
            "web",
            req.request_id,
          );
        }
        const avatarSource = thirdPartyAvatarSource(provider);
        if (redeemed.avatarUrl && avatarSource) {
          await tx.query(
            `UPDATE user_profiles
             SET avatar_url = $2,
                 avatar_source = $3,
                 avatar_updated_at = clock_timestamp(),
                 updated_at = clock_timestamp()
             WHERE user_id = $1
               AND (avatar_source IS NULL OR avatar_source <> 'user_upload')`,
            [userId, redeemed.avatarUrl, avatarSource],
          );
        }
        if (redeemed.nickname) {
          await tx.query(
            `UPDATE user_profiles
             SET nickname = $2,
                 updated_at = clock_timestamp()
             WHERE user_id = $1
               AND (nickname IS NULL OR btrim(nickname) = '')`,
            [userId, redeemed.nickname],
          );
        }
        if (provider === "qq" && redeemed.qqProfile) {
          await tx.query(
            `UPDATE user_profiles
             SET qq_profile = $2::jsonb,
                 qq_profile_updated_at = clock_timestamp(),
                 updated_at = clock_timestamp()
             WHERE user_id = $1`,
            [userId, JSON.stringify(redeemed.qqProfile)],
          );
        }
        await tx.query(
          `INSERT INTO social_oauth_tickets(
             ticket_hash, provider, user_id, installation_hash,
             terms_document_id, privacy_document_id, next_path, expires_at
           )
           VALUES($1, $2, $3, $4, $5, $6, $7, clock_timestamp() + make_interval(secs => $8))`,
          [
            digest(ticket),
            provider,
            userId,
            stateRow.installation_hash,
            stateRow.terms_document_id,
            stateRow.privacy_document_id,
            stateRow.next_path,
            OAUTH_TICKET_TTL_SECONDS,
          ],
        );
      });
    } catch (err) {
      fail(err instanceof Error ? err.message : "登录失败，账户不可用");
      return;
    }

    this.runtime.markVerified(provider);
    res.redirect(
      302,
      `/login?social_ticket=${encodeURIComponent(ticket)}&next=${encodeURIComponent(stateRow.next_path)}`,
    );
  }

  @Post("exchange")
  @HttpCode(200)
  async exchangeTicket(@Req() req: ApiRequest, @Body() body: unknown) {
    const input = validated(socialExchangeInput, body);
    const installationHash = digest(input.installation_id.toLowerCase());
    return this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "social_oauth_exchange");
      const { rows } = await tx.query<{
        provider: string;
        user_id: string;
        terms_document_id: string;
        privacy_document_id: string;
      }>(
        `UPDATE social_oauth_tickets
         SET consumed_at = clock_timestamp()
         WHERE ticket_hash = $1 AND installation_hash = $2
           AND consumed_at IS NULL AND expires_at > clock_timestamp()
         RETURNING provider, user_id, terms_document_id, privacy_document_id`,
        [digest(input.ticket), installationHash],
      );
      const ticket = rows[0];
      if (!ticket) {
        throw new Failure(401, "SOCIAL_TICKET_INVALID", "登录票据已失效，请重新授权");
      }
      const userRows = await tx.query<{ status: string }>(
        "SELECT status FROM users WHERE id = $1 FOR SHARE",
        [ticket.user_id],
      );
      if (userRows.rows[0]?.status !== "active") {
        throw new Failure(403, "FORBIDDEN", "账户不可用");
      }
      await tx.query(
        `INSERT INTO user_legal_consents(user_id,document_id) VALUES($1,$2),($1,$3)
         ON CONFLICT DO NOTHING`,
        [ticket.user_id, ticket.terms_document_id, ticket.privacy_document_id],
      );
      const inst = await tx.query<{ id: string }>(
        `INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,'web',$2)
         ON CONFLICT(user_id,channel,device_hash) DO UPDATE SET device_hash=excluded.device_hash
         RETURNING id`,
        [ticket.user_id, installationHash],
      );
      await tx.query(
        "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES ($1,$2,$3)",
        [ticket.user_id, `social_oauth_login:${ticket.provider}`, req.request_id],
      );
      return signedIn.parse(
        await issue(tx, ticket.user_id, inst.rows[0]!.id, req.request_id),
      );
    });
  }
}
