import { z } from "zod";
import { success } from "./envelope";
export const adminSession = z.strictObject({
  id: z.uuid(),
  roles: z.array(z.string()),
  mfa_at: z.iso.datetime(),
});
export const adminMe = success(adminSession);

export const adminLoginInput = z.strictObject({
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(256),
});
export const adminMfaInput = z.strictObject({
  code: z.string().regex(/^\d{6}$/),
});
export const adminChallenge = success(
  z.strictObject({ mfa_required: z.literal(true) }),
);
export const adminLogoutInput = z.strictObject({});
export const adminLoggedOut = success(
  z.strictObject({ logged_out: z.literal(true) }),
);
export const dashboardQuery = z.strictObject({
  platform: z.enum(["all", "wechat", "web", "ios", "android"]).optional(),
  days: z.enum(["1", "7", "30", "quarter"]).optional(),
});
export type DashboardQuery = z.infer<typeof dashboardQuery>;
const count = z.number().int().nonnegative();
const cash = z.string().regex(/^-?\d+\.\d{2}$/);
export const dashboardResult = success(
  z.strictObject({
    name: z.string(),
    roles: z.array(z.string()),
    menu: z.array(z.string()),
    today: z.iso.date(),
    total: count,
    mau: count,
    followups: count.nullable(),
    trend: z.array(
      z.strictObject({
        day: z.iso.date(),
        registered: count,
        active: count,
        schedules: count.nullable(),
      }),
    ),
    distribution: z.array(
      z.strictObject({
        channel: z.enum(["wechat", "web", "ios", "android"]),
        users: count,
      }),
    ),
    finance: z
      .strictObject({ received: cash, quote: cash, outstanding: cash })
      .nullable(),
  }),
);
export const resetRequest = z.strictObject({
  email: adminLoginInput.shape.email,
});
export const resetConfirm = resetRequest.extend({
  code: adminMfaInput.shape.code,
  password: z
    .string()
    .min(12)
    .max(256)
    .regex(/[A-Za-z]/)
    .regex(/[0-9]/),
});
export const resetAccepted = success(
  z.strictObject({ accepted: z.literal(true) }),
);
export const resetComplete = success(
  z.strictObject({ reset: z.literal(true) }),
);

const auditOutcome = z.enum(["success", "failure", "denied"]);
export const auditQuery = z.strictObject({
  q: z.string().trim().max(100).optional(),
  module: z
    .string()
    .regex(/^[a-z_]{1,48}$/)
    .optional(),
  outcome: auditOutcome.optional(),
  sort: z
    .enum(["time", "actor", "module", "action", "target", "outcome"])
    .optional(),
  order: z.enum(["asc", "desc"]).optional(),
  page: z
    .string()
    .regex(/^[1-9]\d{0,5}$/)
    .optional(),
  until: z.iso.datetime().optional(),
  id: z.uuid().optional(),
});
export type AuditQuery = z.infer<typeof auditQuery>;
const summary = z.strictObject({
  id: z.uuid(),
  at: z.iso.datetime(),
  actor: z.string(),
  module: z.string(),
  action: z.string(),
  target: z.string(),
  outcome: auditOutcome,
});
const diff = z.record(z.string(), z.string()).nullable();
const detail = z.strictObject({
  request: z.string(),
  before: diff,
  after: diff,
  approval: z
    .strictObject({
      id: z.uuid(),
      status: z.string(),
      requester: z.string(),
      reviewer: z.string().nullable(),
      requested: z.iso.datetime(),
      decided: z.iso.datetime().nullable(),
      decision: z.string().nullable(),
    })
    .nullable(),
});
export const auditResult = success(
  z.strictObject({
    menu: z.array(z.string()),
    modules: z.array(z.string()),
    exportable: z.boolean(),
    until: z.iso.datetime(),
    total: count,
    page: count,
    items: z.array(summary.extend({ detail: detail.nullable() })),
  }),
);
export const auditExportQuery = z.strictObject({
  ids: z
    .string()
    .max(740)
    .regex(/^[a-f0-9,-]+$/i),
});
export const auditExport = success(z.array(summary));
const latency = z.number().nonnegative();
export const healthResult = success(
  z.strictObject({
    menu: z.array(z.string()),
    sampled_at: z.iso.datetime(),
    uptime: count,
    requests: count,
    client_errors: count,
    server_errors: count,
    qps: latency,
    p95: latency.nullable(),
    p99: latency.nullable(),
    truncated: z.boolean(),
    database_ms: latency,
    pool_limit: count,
    pool_used: count,
    pool_waiting: count,
    replica: z.boolean(),
    sessions: count,
    exports_pending: count,
    exports_failed: count,
    mail_pending: count,
    mail_failed: count,
    reset_worker: z.strictObject({
      last_run: z.iso.datetime().nullable(),
      last_error: z.iso.datetime().nullable(),
      failures: count,
      configured: z.boolean(),
    }),
  }),
);
const queueKind = z.enum([
  "release",
  "deletion",
  "export",
  "security",
  "flags",
  "finance",
]);
export const tasksQuery = z.strictObject({
  kind: queueKind.optional(),
  id: z.uuid().optional(),
  page: z
    .string()
    .regex(/^[1-9]\d{0,5}$/)
    .optional(),
  q: z.string().trim().max(80).optional(),
  order: z.enum(["asc", "desc"]).optional(),
  status: z.enum(["pending", "approved"]).optional(),
  priority: z.enum(["P0", "P1", "P2"]).optional(),
});
export type TasksQuery = z.infer<typeof tasksQuery>;
export const tasksResult = success(
  z.strictObject({
    menu: z.array(z.string()),
    page: count,
    total: count,
    counts: z.array(z.strictObject({ kind: queueKind, value: count })),
    items: z.array(
      z.strictObject({
        id: z.uuid(),
        kind: queueKind,
        approval_id: z.uuid().nullable(),
        can_review: z.boolean(),
        title: z.string(),
        submitted: z.iso.datetime(),
        priority: z.enum(["P0", "P1", "P2"]),
        status: z.enum(["pending", "approved"]),
      }),
    ),
  }),
);
export const reviewInput = z.strictObject({
  id: z.uuid(),
  approval_id: z.uuid().nullable(),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((s) => !s.includes("\0")),
});
export type ReviewInput = z.infer<typeof reviewInput>;
export const reviewResult = success(
  z.strictObject({
    approval_id: z.uuid(),
    status: z.enum(["pending", "approved"]),
  }),
);
const root = z.string().regex(/^[A-Z0-9]{8}$/);
const channel = z.enum(["wechat", "ios", "android", "web"]);
const accountState = z.enum(["active", "disabled", "deleting", "deleted"]);
const profession = z.enum(["actor", "host", "streamer", "model", "creator"]);
const paging = z
  .string()
  .regex(/^[1-9]\d{0,5}$/)
  .optional();
export const usersQuery = z.strictObject({
  q: z.string().trim().max(80).optional(),
  status: accountState.optional(),
  channel: channel.optional(),
  profession: profession.optional(),
  today: z.literal("1").optional(),
  page: paging,
  sort: z
    .enum(["created", "root", "last", "name", "status", "bindings"])
    .optional(),
  order: z.enum(["asc", "desc"]).optional(),
});
const userRow = z.strictObject({
  root,
  name: z.string().nullable(),
  stage: z.string().nullable(),
  profession: profession.nullable(),
  status: accountState,
  registered: z.iso.datetime(),
  first: channel.nullable(),
  last: channel.nullable(),
  latest: z.iso.datetime().nullable(),
  bindings: count,
  phone: z.string().nullable(),
});
const adminMenu = z.array(z.string());
export const usersResult = success(
  z.strictObject({
    menu: adminMenu,
    detail: z.boolean(),
    total: count,
    page: count,
    counts: z.strictObject({
      all: count,
      active: count,
      today: count,
      disabled: count,
    }),
    items: z.array(userRow),
  }),
);
const identity = z.strictObject({
  channel,
  code: z.string(),
  created: z.iso.datetime(),
  last: z.iso.datetime().nullable(),
});
export const identityQuery = z.strictObject({
  root: root.optional(),
  q: usersQuery.shape.q,
  page: paging,
  order: usersQuery.shape.order,
  status: z.enum(["pending", "approved", "rejected", "cancelled"]).optional(),
});
export const identityResult = success(
  z.strictObject({
    menu: adminMenu,
    root: root.nullable(),
    channels: z.array(identity),
    counts: z.array(z.strictObject({ channel, users: count })),
    page: count,
    total: count,
    merges: z.array(
      z.strictObject({
        id: z.uuid(),
        source: root,
        target: root,
        status: identityQuery.shape.status.unwrap(),
        at: z.iso.datetime(),
      }),
    ),
  }),
);
const userTab = z.enum([
  "profile",
  "identity",
  "sessions",
  "schedules",
  "todos",
  "followups",
  "finance",
  "requests",
  "audit",
]);
export const userDetailQuery = z.strictObject({
  root,
  tab: userTab.optional(),
  page: paging,
  month: z
    .string()
    .regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/)
    .optional(),
});
export const userDetailResult = success(
  z.strictObject({
    menu: adminMenu,
    roles: z.array(z.string()),
    user: userRow,
    can_change_status: z.boolean(),
    tabs: z.array(userTab),
    tab: userTab,
    page: count,
    more: z.boolean(),
    month: z.string(),
    zone: z.string().nullable(),
    currency: z.string().nullable(),
    updated: z.iso.datetime().nullable(),
    channels: z.array(identity),
    records: z.array(z.array(z.string().nullable())),
  }),
);
export type UsersQuery = z.infer<typeof usersQuery>;
export type IdentityQuery = z.infer<typeof identityQuery>;
export type UserDetailQuery = z.infer<typeof userDetailQuery>;
export const sessionDirectoryQuery = z.strictObject({
  root: root.optional(),
  q: usersQuery.shape.q,
  channel: channel.optional(),
  state: z.enum(["active", "revoked", "expired"]).optional(),
  page: paging,
  order: usersQuery.shape.order,
});
export type SessionDirectoryQuery = z.infer<typeof sessionDirectoryQuery>;
const pendingRevocation = z
  .strictObject({
    id: z.uuid(),
    own: z.boolean(),
    count: count,
    reason: z.string(),
  })
  .nullable();
export const sessionDirectory = success(
  z.strictObject({
    menu: adminMenu,
    page: count,
    total: count,
    request: z.boolean(),
    approve: z.boolean(),
    items: z.array(
      z.strictObject({
        root,
        id: z.uuid(),
        channel,
        device: z.string(),
        started: z.iso.datetime(),
        latest: z.iso.datetime(),
        expires: z.iso.datetime(),
        state: sessionDirectoryQuery.shape.state.unwrap(),
        single: pendingRevocation,
        all: pendingRevocation,
      }),
    ),
  }),
);
export const revokeSessionInput = z.strictObject({
  root,
  session: z.uuid().nullable(),
  approval_id: z.uuid().nullable(),
  reason: reviewInput.shape.reason,
});
export type RevokeSessionInput = z.infer<typeof revokeSessionInput>;
export const revokeSessionResult = success(
  z.strictObject({
    approval_id: z.uuid(),
    status: z.enum(["pending", "approved"]),
    affected: count,
  }),
);
const changeKind = z.enum(["disable", "restore"]);
const reviewState = z.enum(["pending", "approved", "rejected"]);
const reviewReason = reviewInput.shape.reason;
export const accountProposal = z.strictObject({
  root,
  action: changeKind,
  reason: reviewReason,
});
export const accountDecision = z.strictObject({
  id: z.uuid(),
  decision: z.enum(["approved", "rejected"]),
  reason: reviewReason,
});
export type AccountProposal = z.infer<typeof accountProposal>;
export type AccountDecision = z.infer<typeof accountDecision>;
export const accountChange = success(
  z.strictObject({ id: z.uuid(), status: reviewState, revoked: count }),
);
export const securityResult = success(
  z.strictObject({
    menu: adminMenu,
    disabled: count,
    blocked_today: count,
    events: z.array(
      z.strictObject({
        root,
        event: z.enum([
          "inactive_login_denied",
          "phone_bind_conflict",
          "admin_session_revoked",
          "account_disabled",
          "account_restored",
        ]),
        at: z.iso.datetime(),
      }),
    ),
    history: z.array(
      z.strictObject({
        root,
        at: z.iso.datetime(),
        reviewer: z.string(),
        reason: z.string(),
      }),
    ),
  }),
);
export const accountReviewsQuery = z.strictObject({
  id: z.uuid().optional(),
  root: root.optional(),
  filter: z.enum(["pending", "disabled", "restored", "rejected"]).optional(),
  q: usersQuery.shape.q,
  page: paging,
  order: usersQuery.shape.order,
});
export type AccountReviewsQuery = z.infer<typeof accountReviewsQuery>;
export const accountReviewsResult = success(
  z.strictObject({
    menu: adminMenu,
    admin: z.string(),
    total: count,
    page: count,
    counts: z.strictObject({
      all: count,
      pending: count,
      disabled: count,
      restored: count,
    }),
    items: z.array(
      z.strictObject({
        id: z.uuid(),
        root,
        action: changeKind,
        status: reviewState,
        at: z.iso.datetime(),
        requester: z.string(),
        reviewer: z.string().nullable(),
        decided: z.iso.datetime().nullable(),
        reason: z.string(),
        decision_reason: z.string().nullable(),
        own: z.boolean(),
        can_review: z.boolean(),
        history: count,
      }),
    ),
  }),
);
const privacyStage = z.enum([
  "initial",
  "review",
  "supplement",
  "cooling",
  "approved",
  "completed",
  "rejected",
  "cancelled",
]);
export const privacyQueueQuery = z.strictObject({
  kind: z.enum(["export", "deletion"]).optional(),
  id: z.uuid().optional(),
  root: root.optional(),
  page: paging,
  q: usersQuery.shape.q,
  stage: privacyStage.optional(),
  order: usersQuery.shape.order,
});
export type PrivacyQueueQuery = z.infer<typeof privacyQueueQuery>;
const deletionCheck = z.strictObject({
  schedules: count,
  unsettled: count,
  unpriced: count,
  adjustments: count,
  differences: count,
  confirmation: z.boolean(),
  contracts: z.boolean(),
  exported: z.boolean(),
  clear: z.boolean(),
  balances: z.array(
    z.strictObject({ currency: z.enum(["CNY", "USD", "HKD"]), amount: cash }),
  ),
});
export const privacyQueueResult = success(
  z.strictObject({
    menu: adminMenu,
    total: count,
    page: count,
    counts: z.strictObject({
      exports: count,
      deletions: count,
      initial: count,
      review: count,
      cooling: count,
    }),
    items: z.array(
      z.strictObject({
        id: z.uuid(),
        root,
        kind: z.enum(["export", "deletion"]),
        stage: privacyStage,
        account: accountState,
        at: z.iso.datetime(),
        updated: z.iso.datetime(),
        cooling_until: z.iso.datetime().nullable(),
        handler: z.string().nullable(),
        approval_id: z.uuid().nullable(),
        own: z.boolean(),
        allowed: z.boolean(),
        checks: deletionCheck.nullable(),
        history: z.array(
          z.strictObject({
            at: z.iso.datetime(),
            action: z.string(),
            operator: z.string().nullable(),
          }),
        ),
      }),
    ),
  }),
);
export const deletionInput = reviewInput.extend({
  action: z.enum(["start", "supplement", "reject", "approve"]),
});
export type DeletionInput = z.infer<typeof deletionInput>;
export const deletionResult = success(
  z.strictObject({
    id: z.uuid(),
    stage: privacyStage,
    cooling_until: z.iso.datetime().nullable(),
  }),
);
