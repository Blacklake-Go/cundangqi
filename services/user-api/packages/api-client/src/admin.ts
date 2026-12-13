import {
  resetAccepted,
  resetComplete,
  type AuditQuery,
  auditExport,
  auditResult,
  type ReviewInput,
  reviewResult,
  tasksResult,
  type TasksQuery,
  healthResult,
  privacyQueueResult,
  deletionResult,
  type PrivacyQueueQuery,
  type DeletionInput,
  accountChange,
  accountReviewsResult,
  securityResult,
  type AccountReviewsQuery,
  type AccountProposal,
  type AccountDecision,
  sessionDirectory,
  revokeSessionResult,
  type SessionDirectoryQuery,
  type RevokeSessionInput,
  usersResult,
  identityResult,
  userDetailResult,
  type UsersQuery,
  type IdentityQuery,
  type UserDetailQuery,
  dashboardResult,
  type DashboardQuery,
  adminChallenge,
  adminLoggedOut,
  adminMe,
} from "@cundangqi/contracts/dist/admin";
import { queryString, request, type Transport } from "./request";
export { ApiError, type Transport } from "./request";
export function admin(send: Transport) {
  const header = (key: string) => ({
    "Idempotency-Key": key,
    "Content-Type": "application/json",
  });
  return {
    audit: (recent: boolean, q: AuditQuery = {}) =>
      request(
        send,
        "/api/v1/admin/" +
          (recent ? "dashboard/operations" : "system/audit") +
          queryString(q),
        auditResult,
      ),
    exportAudit: (ids: string[]) =>
      request(
        send,
        "/api/v1/admin/system/audit/export" +
          queryString({ ids: ids.join(",") }),
        auditExport,
      ),
    reviewTask: (body: ReviewInput, key: string) =>
      request(
        send,
        "/api/v1/admin/dashboard/tasks/review",
        reviewResult,
        header(key),
        body,
      ),
    tasks: (q: TasksQuery = {}) =>
      request(
        send,
        "/api/v1/admin/dashboard/tasks" + queryString(q),
        tasksResult,
      ),
    health: (monitoring = false) =>
      request(
        send,
        monitoring
          ? "/api/v1/admin/system/monitoring"
          : "/api/v1/admin/dashboard/health",
        healthResult,
      ),
    privacyQueue: (deletions: boolean, q: PrivacyQueueQuery = {}) =>
      request(
        send,
        "/api/v1/admin/users/" +
          (deletions ? "deletion-approvals" : "data-requests") +
          queryString(q),
        privacyQueueResult,
      ),
    reviewDeletion: (body: DeletionInput, key: string) =>
      request(
        send,
        "/api/v1/admin/users/deletion-approvals/review",
        deletionResult,
        header(key),
        body,
      ),
    security: () =>
      request(send, "/api/v1/admin/users/security", securityResult),
    accountReviews: (q: AccountReviewsQuery = {}) =>
      request(
        send,
        "/api/v1/admin/users/disable-approvals" + queryString(q),
        accountReviewsResult,
      ),
    proposeAccount: (body: AccountProposal, key: string) =>
      request(
        send,
        "/api/v1/admin/users/disable-approvals/request",
        accountChange,
        header(key),
        body,
      ),
    decideAccount: (body: AccountDecision, key: string) =>
      request(
        send,
        "/api/v1/admin/users/disable-approvals/decision",
        accountChange,
        header(key),
        body,
      ),
    sessions: (q: SessionDirectoryQuery = {}) =>
      request(
        send,
        "/api/v1/admin/users/sessions" + queryString(q),
        sessionDirectory,
      ),
    revokeSession: (body: RevokeSessionInput, key: string) =>
      request(
        send,
        "/api/v1/admin/users/sessions/revoke",
        revokeSessionResult,
        header(key),
        body,
      ),
    users: (q: UsersQuery = {}) =>
      request(send, "/api/v1/admin/users" + queryString(q), usersResult),
    identities: (q: IdentityQuery = {}) =>
      request(
        send,
        "/api/v1/admin/users/identities" + queryString(q),
        identityResult,
      ),
    userDetail: (q: UserDetailQuery) =>
      request(
        send,
        "/api/v1/admin/users/detail" + queryString(q),
        userDetailResult,
      ),
    overview: (query: DashboardQuery = {}) =>
      request(
        send,
        "/api/v1/admin/dashboard/overview" + queryString(query),
        dashboardResult,
      ),
    requestReset: (email: string, key: string) =>
      request(
        send,
        "/api/v1/admin/auth/reset-request",
        resetAccepted,
        header(key),
        { email },
      ),
    confirmReset: (
      body: { email: string; code: string; password: string },
      key: string,
    ) =>
      request(
        send,
        "/api/v1/admin/auth/reset-confirm",
        resetComplete,
        header(key),
        body,
      ),
    login: (body: { email: string; password: string }, key: string) =>
      request(
        send,
        "/api/v1/admin/auth/login",
        adminChallenge,
        header(key),
        body,
      ),
    mfa: (code: string, key: string) =>
      request(send, "/api/v1/admin/auth/mfa", adminMe, header(key), { code }),
    logout: (key: string) =>
      request(
        send,
        "/api/v1/admin/auth/logout",
        adminLoggedOut,
        header(key),
        {},
      ),
    me: () => request(send, "/api/v1/admin/auth/me", adminMe),
  };
}
