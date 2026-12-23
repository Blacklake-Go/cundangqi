import { z } from "zod";
export * from "./schedule";
import { scheduleRecord } from "./schedule";
import { todo } from "./todos";
export const userSession = z.strictObject({
  id: z.uuid(),
  channel: z.enum(["wechat", "ios", "android", "web"]),
  channel_account_code: z
    .string()
    .regex(/^(wx|apple|web|android)_[A-Z0-9]{8}$/),
  onboarding_completed: z.boolean(),
});
export const apiError = z.strictObject({
  request_id: z.uuid(),
  error: z.strictObject({ code: z.string(), message: z.string() }),
});
import { success } from "./envelope";
export { success };
export const me = success(userSession);
export type UserSession = z.infer<typeof userSession>;
const semver = z
  .string()
  .regex(/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/);
export const clientReleaseQuery = z.strictObject({ version: semver });
export const clientReleaseResult = success(
  z.strictObject({
    app: z.enum(["mini_program", "ios", "android", "web"]),
    version: semver,
    registeredVersion: semver.nullable(),
    minimumVersion: semver.nullable(),
    upgradeRequired: z.boolean(),
    maintenance: z.strictObject({
      active: z.boolean(),
      notice: z.string().nullable(),
      expectedRecoveryAt: z.iso.datetime().nullable(),
      allowExistingSessions: z.boolean().nullable(),
    }),
    features: z.record(z.string(), z.boolean()),
  }),
);
export const appShareCoversResult = success(
  z.strictObject({
    friend_image_url: z.string().url().nullable(),
    timeline_image_url: z.string().url().nullable(),
    updated_at: z.iso.datetime().nullable(),
  }),
);
export const legalDocument = z.strictObject({
  id: z.uuid(),
  version: z.string().min(1),
  content: z.string().min(1),
  effective_at: z.iso.datetime(),
});
export const legal = success(
  z.strictObject({ terms: legalDocument, privacy: legalDocument }),
);
const code = z.string().min(1).max(512).regex(/^\S+$/);
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const loginInput = z.strictObject({
  code,
  installation_id: z.uuid(),
  consent: z.strictObject({
    terms: z.uuid(),
    privacy: z.uuid(),
    agreed: z.literal(true),
  }),
});
export const bindPhoneInput = z.strictObject({ code });
export const phoneBound = success(
  z.strictObject({ phone_bound: z.literal(true) }),
);
export const refreshInput = z.strictObject({ refresh_token: token });
export const logoutInput = z.strictObject({});
export const loggedOut = success(z.strictObject({ revoked: z.literal(true) }));
export const signedIn = success(
  z.strictObject({
    access_token: token,
    refresh_token: token,
    expires_in: z.number().int().positive(),
    user: userSession,
  }),
);
import { categoryColors } from "./categories";
import {
  avatarSource,
  clientAvatarSource,
  defaults,
  uploadAvatarUrl,
} from "./profile";
export const onboardingInput = z.union([
  z.strictObject({ skip: z.literal(true) }),
  z.strictObject({
    full_name: z.string().trim().min(1).max(80).nullable().optional(),
    nickname: z.string().trim().min(1).max(80).nullable().optional(),
    stage_name: z.string().trim().min(1).max(100).nullable(),
    avatar_url: uploadAvatarUrl.optional(),
    avatar_source: clientAvatarSource.optional(),
    profession: z.enum(["streamer", "actor", "model", "creator"]),
    currency: z.enum(["CNY", "USD", "HKD"]),
    timezone: z.enum(["Asia/Shanghai", "Asia/Tokyo"]),
  }),
]);
export const onboarded = success(
  z.strictObject({ onboarding_completed: z.literal(true) }),
);
export type LoginInput = z.infer<typeof loginInput>;
export type OnboardingInput = z.infer<typeof onboardingInput>;
export * from "./todos";

export const profile = success(
  z.strictObject({
    category_colors: categoryColors.optional(),
    schedule_status: defaults.shape.schedule_status.nullish(),
    date_display: defaults.shape.date_display.nullish(),
    full_name: z.string().nullable().optional(),
    nickname: z.string().nullable(),
    stage_name: z.string().nullable(),
    avatar_url: z.string().nullable().optional(),
    avatar_source: avatarSource.nullable().optional(),
    phone_masked: z.string().nullable().optional(),
    profession: z
      .enum(["streamer", "actor", "model", "creator", "host"])
      .nullable(),
    timezone: z.string().min(1),
    currency: z.enum(["CNY", "USD", "HKD"]),
    onboarding_completed: z.boolean(),
  }),
);
export * from "./clients";
export * from "./calendar";
export * from "./finance";
export * from "./profile";
export * from "./reminders";
export * from "./categories";

export const mobilePhoneInput = z.strictObject({
  phone: z
    .string()
    .regex(/^\+(?:861[3-9]\d{9}|85[23]\d{8}|8869\d{8}|1[2-9]\d{9})$/),
  installation_id: z.uuid(),
  channel: z.enum(["ios", "android", "web", "wechat"]),
  consent: loginInput.shape.consent,
});
export const mobileVerifyInput = mobilePhoneInput.extend({
  challenge_id: z.uuid(),
  otp: z.string().regex(/^\d{6}$/),
});
export const mobileChallenge = success(
  z.strictObject({
    challenge_id: z.uuid(),
    retry_after: z.number().int().positive(),
  }),
);
export const mobileSmsStatus = success(
  z.strictObject({
    enabled: z.boolean(),
    provider: z.enum(["volcengine"]).nullable(),
    regions: z.array(z.enum(["+86", "+852", "+853", "+886", "+1"])),
  }),
);
export type MobilePhoneInput = z.infer<typeof mobilePhoneInput>;
export type MobileVerifyInput = z.infer<typeof mobileVerifyInput>;
export type MobileSmsStatus = z.infer<typeof mobileSmsStatus>;
export const identityProvider = z.enum([
  "phone",
  "wechat",
  "qq",
  "douyin",
  "bilibili",
  "apple",
  "google",
]);
export type IdentityProvider = z.infer<typeof identityProvider>;
export const accountIdentities = success(
  z.array(
    z.strictObject({
      provider: identityProvider,
      identifier: z.string().nullable(),
      verified_at: z.iso.datetime(),
    }),
  ),
);
export const phoneStart = z.discriminatedUnion("target", [
  z.strictObject({ target: z.literal("current") }),
  z.strictObject({
    target: z.literal("new"),
    phone: mobilePhoneInput.shape.phone,
  }),
]);
const proof = mobileVerifyInput.pick({ challenge_id: true, otp: true });
export const phoneComplete = z.strictObject({
  phone: mobilePhoneInput.shape.phone,
  current: proof.optional(),
  next: proof,
});
export type PhoneStart = z.infer<typeof phoneStart>;
export type PhoneComplete = z.infer<typeof phoneComplete>;

export const unlinkInput = proof;
export type UnlinkInput = z.infer<typeof unlinkInput>;
export const unlinked = success(
  z.strictObject({
    provider: identityProvider,
    revoked_at: z.iso.datetime(),
    session_revoked: z.boolean(),
  }),
);

export const conflictStart = z.strictObject({ conflict_request_id: z.uuid() });
export const conflictVerify = proof;
export const mergeRequest = z.strictObject({
  preview_id: z.uuid(),
  confirmed: z.literal(true),
});
export const mergeImpact = z.strictObject({
  schedules: z.number().int().nonnegative(),
  ledger_entries: z.number().int().nonnegative(),
  clients: z.number().int().nonnegative(),
});
export const identityConflictResult = success(
  z.discriminatedUnion("state", [
    z.strictObject({ state: z.literal("unverified") }),
    z.strictObject({
      state: z.literal("verified"),
      preview_id: z.uuid(),
      preview: mergeImpact,
    }),
    z.strictObject({ state: z.literal("pending") }),
  ]),
);

export const appleStart = z.strictObject({
  channel: z.literal("ios"),
  installation_id: z.uuid(),
  consent: loginInput.shape.consent,
});
export const oauthChallenge = success(
  z.strictObject({ state: z.uuid(), nonce: token }),
);
export const appleCallback = z.strictObject({
  installation_id: z.uuid(),
  state: z.uuid(),
  nonce: token,
  identity_token: z
    .string()
    .min(1)
    .max(8192)
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
  authorization_code: z.string().min(1).max(2048).regex(/^\S+$/),
});
export const oauthTicket = z.strictObject({
  installation_id: z.uuid(),
  ticket: token,
});
export const oauthSend = oauthTicket.extend({
  phone: mobilePhoneInput.shape.phone,
});
export const oauthConfirm = oauthTicket.extend({
  decision: z.discriminatedUnion("mode", [
    z.strictObject({ mode: z.literal("existing") }),
    z.strictObject({ mode: z.literal("skip") }),
    proof.extend({
      mode: z.literal("phone"),
      phone: mobilePhoneInput.shape.phone,
    }),
  ]),
});
export const oauthResult = success(
  z.strictObject({ state: z.enum(["existing", "confirm"]), ticket: token }),
);
export type OAuthSend = z.infer<typeof oauthSend>;
export type OAuthConfirm = z.infer<typeof oauthConfirm>;
export {
  oauthChallenge as appleChallenge,
  oauthTicket as appleTicket,
  oauthResult as appleResult,
  oauthSend as appleSend,
  oauthConfirm as appleConfirm,
};
export type AppleStart = z.infer<typeof appleStart>;
export type AppleCallback = z.infer<typeof appleCallback>;
export type AppleSend = OAuthSend;
export type AppleConfirm = OAuthConfirm;

export const googleStart = appleStart.extend({ channel: z.literal("android") });
// Credential Manager supplies an ID token bound to the server nonce, not an authorization code.
export const googleCallback = appleCallback.omit({ authorization_code: true });
export type GoogleStart = z.infer<typeof googleStart>;
export type GoogleCallback = z.infer<typeof googleCallback>;

export const linkProvider = z.enum(["apple", "google"]);
export const linkStart = z.strictObject({ installation_id: z.uuid() });
export const linkVerify = z.union([appleCallback, googleCallback]);
export const linkComplete = linkStart.extend(proof.shape);
export const identityLinked = success(
  z.strictObject({ provider: linkProvider, verified_at: z.iso.datetime() }),
);
export type LinkProvider = z.infer<typeof linkProvider>;
export type LinkVerify = z.infer<typeof linkVerify>;
export type LinkComplete = z.infer<typeof linkComplete>;

const qrScene = z.string().regex(/^[A-Za-z0-9_]{8,32}$/);

export const wechatQrCreateInput = z.strictObject({
  installation_id: z.uuid(),
  consent: loginInput.shape.consent,
});
export const wechatQrCreateResult = success(
  z.strictObject({
    session_id: z.uuid(),
    poll_token: token,
    scene: qrScene,
    qr_image_data_url: z.string().min(32),
    expires_at: z.iso.datetime(),
    expires_in: z.number().int().positive(),
    poll_interval_ms: z.number().int().positive(),
  }),
);
export const wechatQrScanInput = z.strictObject({
  scene: qrScene,
});
export const wechatQrScanResult = success(
  z.strictObject({
    status: z.enum(["scanned", "confirmed"]),
    expires_at: z.iso.datetime(),
  }),
);
export const wechatQrCancelInput = z.strictObject({
  scene: qrScene,
});
export const wechatQrCancelResult = success(
  z.strictObject({
    status: z.enum(["cancelled", "expired"]),
  }),
);
export const wechatQrConfirmInput = z.strictObject({
  scene: qrScene,
  code,
});
export const wechatQrConfirmResult = success(
  z.strictObject({
    confirmed: z.literal(true),
  }),
);
export const wechatQrPollInput = z.strictObject({
  session_id: z.uuid(),
  poll_token: token,
  installation_id: z.uuid(),
});
export const wechatQrPollResult = success(
  z.discriminatedUnion("status", [
    z.strictObject({
      status: z.enum(["pending", "scanned"]),
      expires_at: z.iso.datetime(),
    }),
    z.strictObject({
      status: z.enum(["expired", "cancelled"]),
    }),
    z.strictObject({
      status: z.literal("authenticated"),
      access_token: token,
      refresh_token: token,
      expires_in: z.number().int().positive(),
      user: userSession,
    }),
  ]),
);

export const socialProviderPublic = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  platform: z.string(),
  region: z.enum(["cn", "intl"]),
  icon: z.string().min(1),
  authorizeUrl: z.string().min(1),
  iconLightUrl: z.string().optional(),
  iconDarkUrl: z.string().optional(),
});
export const socialProvidersResult = success(
  z.strictObject({
    region: z.enum(["cn", "intl"]),
    regionLabel: z.string(),
    wechatQrEnabled: z.boolean(),
    providers: z.array(socialProviderPublic),
  }),
);
export const socialSdkSessionInput = z.strictObject({
  installation_id: z.uuid(),
  terms: z.uuid(),
  privacy: z.uuid(),
  next: z.string().max(512).optional(),
});
export const socialSdkSessionResult = success(
  z.strictObject({
    provider: z.literal("qq"),
    appid: z.string().min(1),
    redirect_uri: z.url(),
    state: token,
    scope: z.array(z.string().min(1)).min(1).max(20),
  }),
);
export const socialExchangeInput = z.strictObject({
  ticket: token,
  installation_id: z.uuid(),
});

const civilDateDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => !v.startsWith("0000"));

export const workspaceSnapshot = z.strictObject({
  today: civilDateDay,
  dates: z.array(civilDateDay).min(1).max(14),
  todos_by_date: z.record(civilDateDay, z.array(todo)),
  schedules: z.array(scheduleRecord),
  leads: z.number().int().nonnegative(),
  alerts: z.number().int().nonnegative(),
});

export const workspaceBootstrapResult = success(
  z.strictObject({
    user: userSession,
    profile: profile.shape.data,
    workspace: workspaceSnapshot,
  }),
);

export const weappFetchTokenResult = success(
  z.strictObject({
    token: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
    expires_at: z.iso.datetime(),
  }),
);

export const weappBackgroundFetchQuery = z
  .object({
    appid: z.string().max(128).optional(),
    token: z.string().max(256).optional(),
    code: z.string().max(512).optional(),
    timestamp: z.union([z.string(), z.number()]).optional(),
    path: z.string().max(512).optional(),
    query: z.string().max(2048).optional(),
    scene: z.union([z.string(), z.number()]).optional(),
  })
  .passthrough();

export const weappBackgroundFetchPayload = z.strictObject({
  ok: z.literal(true),
  kind: z.enum(["pre", "periodic"]),
  mode: z.enum(["user", "anonymous"]),
  generated_at: z.iso.datetime(),
  legal: legal.shape.data.nullable(),
  user: userSession.nullable(),
  profile: profile.shape.data.nullable(),
  workspace: workspaceSnapshot.nullable(),
});

export const feedbackCategory = z.enum(["bug", "feature", "experience", "other"]);

export const feedbackAttachmentInput = z.strictObject({
  content_type: z.enum(["image/png", "image/jpeg", "image/webp"]),
  data_base64: z.string().min(16).max(3_200_000),
});

export const feedbackAttachmentItem = z.strictObject({
  filename: z.string(),
  content_type: z.string(),
  size_bytes: z.number().int().positive(),
  url: z.string(),
});

export const feedbackCreateInput = z.strictObject({
  category: feedbackCategory,
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().min(5).max(2000),
  client_platform: z.enum(["macos", "web", "ios", "android", "wechat"]).default("macos"),
  client_version: z.string().trim().max(32).optional(),
  current_page: z.string().trim().max(80).optional(),
  contact: z.string().trim().max(120).optional(),
  attachments: z.array(feedbackAttachmentInput).max(4).optional(),
});

export const feedbackReplyItem = z.strictObject({
  created_at: z.iso.datetime(),
  body: z.string(),
});

export const feedbackItem = z.strictObject({
  id: z.uuid(),
  category: feedbackCategory,
  title: z.string(),
  description: z.string(),
  client_source: z.string(),
  status: z.enum(["open", "closed"]),
  created_at: z.iso.datetime(),
  attachments: z.array(feedbackAttachmentItem).default([]),
  replies: z.array(feedbackReplyItem),
});

export const feedbackCreateResult = success(feedbackItem);
export const feedbackListResult = success(
  z.strictObject({
    items: z.array(feedbackItem),
  }),
);

export const macClientConfigData = z.strictObject({
  website_url: z.string().nullable(),
  ios_download_url: z.string().nullable(),
  android_download_url: z.string().nullable(),
  wechat_qr_image_url: z.string().nullable(),
  wechat_qr_caption: z.string(),
  website_icon_url: z.string().nullable(),
  wechat_icon_url: z.string().nullable(),
  ios_icon_url: z.string().nullable(),
  android_icon_url: z.string().nullable(),
  updated_at: z.iso.datetime().nullable(),
});
export const macClientConfigResult = success(macClientConfigData);
