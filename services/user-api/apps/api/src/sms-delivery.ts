import { Injectable } from "@nestjs/common";
import { createRequire } from "node:module";
import type { sms as VolcengineSmsNamespace } from "@volcengine/openapi";
import { z } from "zod";
import { mobilePhoneInput } from "@cundangqi/contracts";
import { Failure } from "./http";

const challenge = z.strictObject({
  phone: mobilePhoneInput.shape.phone,
  id: z.uuid(),
  code: z.string().regex(/^\d{6}$/),
  purpose: z.enum([
    "login",
    "first_login",
    "change_current",
    "change_new",
    "link",
    "unlink",
    "merge",
  ]),
});
export type SmsChallenge = z.infer<typeof challenge>;

const opaque = z.string().regex(/^\S+$/).max(4096);
const codeKeySchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const supportedRegion = z.enum(["+86", "+852", "+853", "+886", "+1"]);
const runtimeTemplateMap = z.record(z.string(), z.string().nullable().optional());
const runtimeConfigSchema = z.object({
  source: z.enum(["database", "env", "unconfigured"]).optional(),
  enabled: z.boolean(),
  provider: z.enum(["volcengine"]).nullable(),
  regions: z.array(supportedRegion).default([]),
  config: z
    .object({
      accessKeyId: opaque,
      secretKey: opaque,
      sessionToken: opaque.nullable().optional(),
      account: opaque,
      codeKey: codeKeySchema,
      cn: z.object({
        sign: z.string().trim().min(1).nullable().optional(),
        templates: runtimeTemplateMap.default({}),
      }),
      intl: z.object({
        sign: z.string().trim().min(1).nullable().optional(),
        templates: runtimeTemplateMap.default({}),
      }),
    })
    .nullable(),
});
type RuntimeSmsSnapshot = z.infer<typeof runtimeConfigSchema>;

const volcengineConfig = z.strictObject({
  credential: z.strictObject({
    accessKeyId: opaque,
    secretKey: opaque,
    sessionToken: opaque.optional(),
  }),
  account: opaque,
  codeKey: codeKeySchema,
  templateId: opaque,
  sign: z.string().trim().min(1),
});
const volcengineReceipt = z.object({
  ResponseMetadata: z
    .object({ RequestId: opaque, Error: z.unknown().optional() })
    .passthrough(),
  Result: z.object({ MessageID: z.tuple([opaque]) }).passthrough(),
});
const unavailable = () =>
  new Failure(503, "PROVIDER_UNAVAILABLE", "短信服务暂不可用");
const RUNTIME_CACHE_TTL_MS = 15_000;
const nodeRequire = createRequire(__filename);
let volcengineSms: typeof VolcengineSmsNamespace | undefined;

function adminBridgeConfig(): { baseUrl: string; token: string } | null {
  const baseUrl = (process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL || "").trim().replace(/\/+$/, "");
  const token = (process.env.SOCIAL_AUTH_INTERNAL_TOKEN || "").trim();
  if (!baseUrl || !token) return null;
  return { baseUrl, token };
}

function resolveEnvSnapshot(): RuntimeSmsSnapshot {
  if (process.env.MOBILE_SMS_PROVIDER !== "volcengine") {
    return { source: "unconfigured", enabled: false, provider: null, regions: [], config: null };
  }
  const accessKeyId = (process.env.MOBILE_SMS_VOLCENGINE_ACCESS_KEY_ID || "").trim();
  const secretKey = (process.env.MOBILE_SMS_VOLCENGINE_SECRET_ACCESS_KEY || "").trim();
  const sessionToken = (process.env.MOBILE_SMS_VOLCENGINE_SESSION_TOKEN || "").trim() || null;
  const account = (process.env.MOBILE_SMS_VOLCENGINE_SMS_ACCOUNT || "").trim();
  const codeKey = (process.env.MOBILE_SMS_VOLCENGINE_TEMPLATE_CODE_KEY || "").trim();
  const cnSign = (process.env.MOBILE_SMS_VOLCENGINE_CN_SIGN || "").trim() || null;
  const cnLogin = (process.env.MOBILE_SMS_VOLCENGINE_CN_LOGIN_TEMPLATE_ID || "").trim() || null;
  const intlSign = (process.env.MOBILE_SMS_VOLCENGINE_INTL_SIGN || "").trim() || null;
  const intlLogin = (process.env.MOBILE_SMS_VOLCENGINE_INTL_LOGIN_TEMPLATE_ID || "").trim() || null;
  const cnReady = Boolean(accessKeyId && secretKey && account && codeKey && cnSign && cnLogin);
  const intlReady = Boolean(accessKeyId && secretKey && account && codeKey && intlSign && intlLogin);
  if (!cnReady && !intlReady) {
    return { source: "unconfigured", enabled: false, provider: null, regions: [], config: null };
  }
  const pick = (prefix: string) => ({
    login: (process.env[prefix + "_LOGIN_TEMPLATE_ID"] || "").trim() || null,
    first_login: (process.env[prefix + "_FIRST_LOGIN_TEMPLATE_ID"] || "").trim() || null,
    change_current: (process.env[prefix + "_CHANGE_CURRENT_TEMPLATE_ID"] || "").trim() || null,
    change_new: (process.env[prefix + "_CHANGE_NEW_TEMPLATE_ID"] || "").trim() || null,
    link: (process.env[prefix + "_LINK_TEMPLATE_ID"] || "").trim() || null,
    unlink: (process.env[prefix + "_UNLINK_TEMPLATE_ID"] || "").trim() || null,
    merge: (process.env[prefix + "_MERGE_TEMPLATE_ID"] || "").trim() || null,
  });
  return {
    source: "env",
    enabled: true,
    provider: "volcengine",
    regions: [
      ...(cnReady ? (["+86"] as const) : []),
      ...(intlReady ? (["+852", "+853", "+886", "+1"] as const) : []),
    ],
    config: {
      accessKeyId,
      secretKey,
      sessionToken,
      account,
      codeKey,
      cn: { sign: cnSign, templates: pick("MOBILE_SMS_VOLCENGINE_CN") },
      intl: { sign: intlSign, templates: pick("MOBILE_SMS_VOLCENGINE_INTL") },
    },
  };
}
function loadVolcengineSms(): typeof VolcengineSmsNamespace {
  if (volcengineSms) return volcengineSms;
  const entry = nodeRequire.resolve("@volcengine/openapi");
  const sdkRequire = createRequire(entry);
  const sdkDebug = sdkRequire("debug") as {
    disable: () => string;
    enable: (patterns: string) => void;
    save: (patterns: string) => void;
  };
  const saveDebug = sdkDebug.save;
  sdkDebug.save = () => {};
  const debugPatterns = sdkDebug.disable();
  const accessKeyId = process.env.VOLC_ACCESSKEY;
  const secretKey = process.env.VOLC_SECRETKEY;
  try {
    // The SDK debug logger includes signed headers and the OTP request body.
    sdkDebug.enable(
      [debugPatterns, "-@volcengine/openapi:*"].filter(Boolean).join(","),
    );
    process.env.VOLC_ACCESSKEY = "mobile-sms-sdk-default-disabled";
    process.env.VOLC_SECRETKEY = "mobile-sms-sdk-default-disabled";
    const loaded = nodeRequire("@volcengine/openapi")
      .sms as typeof VolcengineSmsNamespace;
    volcengineSms = loaded;
    return loaded;
  } finally {
    if (accessKeyId === undefined) delete process.env.VOLC_ACCESSKEY;
    else process.env.VOLC_ACCESSKEY = accessKeyId;
    if (secretKey === undefined) delete process.env.VOLC_SECRETKEY;
    else process.env.VOLC_SECRETKEY = secretKey;
    sdkDebug.save = saveDebug;
  }
}

@Injectable()
export class SmsDelivery {
  private cache: { expiresAt: number; snapshot: RuntimeSmsSnapshot } | null = null;

  private async loadRuntime(forceRefresh = false): Promise<RuntimeSmsSnapshot> {
    const bridge = adminBridgeConfig();
    if (!bridge) {
      return resolveEnvSnapshot();
    }
    const now = Date.now();
    if (!forceRefresh && this.cache && this.cache.expiresAt > now) {
      return this.cache.snapshot;
    }
    try {
      const res = await fetch(`${bridge.baseUrl}/api/v1/internal/sms/runtime`, {
        headers: { "X-Internal-Token": bridge.token },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) {
        return this.cache?.snapshot ?? { source: "unconfigured", enabled: false, provider: null, regions: [], config: null };
      }
      const parsed = runtimeConfigSchema.safeParse(await res.json());
      if (!parsed.success) {
        return this.cache?.snapshot ?? { source: "unconfigured", enabled: false, provider: null, regions: [], config: null };
      }
      this.cache = { expiresAt: now + RUNTIME_CACHE_TTL_MS, snapshot: parsed.data };
      return parsed.data;
    } catch {
      return this.cache?.snapshot ?? { source: "unconfigured", enabled: false, provider: null, regions: [], config: null };
    }
  }

  private reportStatus(source: RuntimeSmsSnapshot["source"], ok: boolean, message: string) {
    if (source !== "database") return;
    const bridge = adminBridgeConfig();
    if (!bridge) return;
    void fetch(`${bridge.baseUrl}/api/v1/internal/sms/status`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Token": bridge.token,
      },
      body: JSON.stringify({ ok, message }),
      signal: AbortSignal.timeout(3000),
    }).catch(() => undefined);
  }

  async getPublicStatus(): Promise<{
    enabled: boolean;
    provider: "volcengine" | null;
    regions: Array<"+86" | "+852" | "+853" | "+886" | "+1">;
  }> {
    const runtime = await this.loadRuntime();
    if (!runtime.enabled || runtime.provider !== "volcengine" || !runtime.config || runtime.regions.length === 0) {
      return { enabled: false, provider: null, regions: [] };
    }
    return {
      enabled: true,
      provider: runtime.provider,
      regions: runtime.regions,
    };
  }

  async send(input: SmsChallenge): Promise<void> {
    const runtime = await this.loadRuntime();
    if (!runtime.enabled || runtime.provider !== "volcengine" || !runtime.config) {
      throw unavailable();
    }
    try {
      const { phone, code, id, purpose } = challenge.parse(input);
      const mainland = phone.startsWith("+86");
      const regionConfig = mainland ? runtime.config.cn : runtime.config.intl;
      const templateId = regionConfig.templates[purpose] ?? undefined;
      const options = volcengineConfig.parse({
        credential: {
          accessKeyId: runtime.config.accessKeyId,
          secretKey: runtime.config.secretKey,
          sessionToken: runtime.config.sessionToken || undefined,
        },
        account: runtime.config.account,
        codeKey: runtime.config.codeKey,
        sign: regionConfig.sign ?? undefined,
        templateId,
      });
      const client = new (loadVolcengineSms().SmsService)({
        ...options.credential,
        region: "cn-north-1",
        serviceName: "volcSMS",
      });
      const request = {
        SmsAccount: options.account,
        Sign: options.sign,
        TemplateID: options.templateId,
        TemplateParam: JSON.stringify({ [options.codeKey]: code }),
        PhoneNumbers: phone,
        Tag: id,
      };
      // The API makes UserExtCode optional, while this SDK version marks it required.
      const response = await client.Send(
        request as Parameters<typeof client.Send>[0],
        { Action: "SendSms", Version: "2020-01-01", timeout: 8000 },
      );
      const accepted = volcengineReceipt.parse(response);
      if (accepted.ResponseMetadata.Error !== undefined) {
        this.reportStatus(runtime.source, false, "PROVIDER_REJECTED");
        throw unavailable();
      }
      this.reportStatus(runtime.source, true, "验证码发送成功");
    } catch {
      this.reportStatus(runtime.source, false, "PROVIDER_UNAVAILABLE");
      // SDK errors and rejected payloads can contain the phone, OTP or signed headers.
      throw unavailable();
    }
  }
}
