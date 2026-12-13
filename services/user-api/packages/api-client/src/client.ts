export {
  type AmountPreviewInput,
  type Reminder,
  type ReminderSettings,
  type CategoryColors,
  type CategoryInput,
  scheduleTone,
  todoTone,
  roleNames,
  type Defaults,
  type EditProfile,
  currencies,
  stageNames,
  incomeCategories,
  expenseCategories,
} from "@cundangqi/contracts";
export type {
  Payer,
  DifferenceInput,
  StatementKey,
} from "@cundangqi/contracts";
export type {
  Receipt,
  Settlement,
  FinancialTotal,
  PaymentInput,
  ExpenseInput,
  IncomeInput,
  SummaryQuery,
  LedgerQuery,
  LedgerEntry,
} from "@cundangqi/contracts";
export type { CalendarDay } from "@cundangqi/contracts";
import { business } from "./business";
export type {
  Schedule,
  NewSchedule,
  EditSchedule,
  SlotInput,
  ClientList,
  ClientResult,
  ClientCreateInput,
  ClientUpdateInput,
  FollowupResult,
  FollowupDraft,
  FollowupList,
  FollowupCreateInput,
  FollowupLogInput,
} from "@cundangqi/contracts";
export type {
  Todo,
  TodoCreateInput,
  TodoListQuery,
  TodoUpdateInput,
} from "@cundangqi/contracts";
import {
  me,
  profile,
  legal,
  accountIdentities,
  signedIn,
  loggedOut,
  phoneBound,
  onboarded,
  todoResult,
  todoList,
  todoDeleted,
  todoBulkResult,
  type TodoCreateInput,
  type TodoListQuery,
  type TodoUpdateInput,
  identityConflictResult,
  mobileChallenge,
  identityProvider,
  unlinked,
  type LinkProvider,
  type LinkVerify,
  type LinkComplete,
  identityLinked,
  linkProvider,
  type IdentityProvider,
  type UnlinkInput,
  type GoogleStart,
  type GoogleCallback,
  type OAuthSend,
  type OAuthConfirm,
  oauthResult,
  oauthChallenge,
  type AppleStart,
  type AppleCallback,
  type AppleSend,
  type AppleConfirm,
  appleChallenge,
  appleResult,
  type PhoneStart,
  type PhoneComplete,
  type MobilePhoneInput,
  type MobileVerifyInput,
  type LoginInput,
  type OnboardingInput,
} from "@cundangqi/contracts";
import { queryString, resourceId, request, type Transport } from "./request";
export { ApiError, type Transport } from "./request";
export function client(send: Transport, readSession: () => string | null) {
  function headers(key?: string): Record<string, string> {
    const token = readSession();
    return {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    };
  }
  return {
    ...business(send, headers),
    todos: (filters: TodoListQuery = {}) =>
      request(
        send,
        "/api/v1/client/todos" + queryString(filters),
        todoList,
        headers(),
      ),
    todo: (id: string) =>
      request(
        send,
        "/api/v1/client/todos/" + resourceId(id),
        todoResult,
        headers(),
      ),
    createTodo: (body: TodoCreateInput, key: string) =>
      request(send, "/api/v1/client/todos", todoResult, headers(key), body),
    updateTodo: (id: string, body: TodoUpdateInput, key: string) =>
      request(
        send,
        "/api/v1/client/todos/" + resourceId(id) + "/update",
        todoResult,
        headers(key),
        body,
      ),
    completeTodo: (id: string, completed: boolean, key: string) =>
      request(
        send,
        "/api/v1/client/todos/" + resourceId(id) + "/complete",
        todoResult,
        headers(key),
        { completed },
      ),
    bulkCompleteTodos: (ids: string[], key: string) =>
      request(
        send,
        "/api/v1/client/todos/bulk-complete",
        todoBulkResult,
        headers(key),
        { ids },
      ),
    deleteTodo: (id: string, key: string) =>
      request(
        send,
        "/api/v1/client/todos/" + resourceId(id),
        todoDeleted,
        headers(key),
        {},
        "DELETE",
      ),
    identities: () =>
      request(
        send,
        "/api/v1/client/account/identities",
        accountIdentities,
        headers(),
      ),
    profile: () => request(send, "/api/v1/client/profile", profile, headers()),
    me: () => request(send, "/api/v1/client/auth/me", me, headers()),
    currentLegal: () => request(send, "/api/v1/client/legal/current", legal),
    startGoogle: (body: GoogleStart, key: string) =>
      request(
        send,
        "/api/v1/client/auth/oauth/google/start",
        oauthChallenge,
        headers(key),
        body,
      ),
    callbackGoogle: (body: GoogleCallback, key: string) =>
      request(
        send,
        "/api/v1/client/auth/oauth/google/callback",
        oauthResult,
        headers(key),
        body,
      ),
    sendGooglePhone: (body: OAuthSend, key: string) =>
      request(
        send,
        "/api/v1/client/auth/oauth/google/confirm/send-code",
        mobileChallenge,
        headers(key),
        body,
      ),
    confirmGoogle: (body: OAuthConfirm, key: string) =>
      request(
        send,
        "/api/v1/client/auth/oauth/google/confirm",
        signedIn,
        headers(key),
        body,
      ),
    startApple: (body: AppleStart, key: string) =>
      request(
        send,
        "/api/v1/client/auth/oauth/apple/start",
        appleChallenge,
        headers(key),
        body,
      ),
    callbackApple: (body: AppleCallback, key: string) =>
      request(
        send,
        "/api/v1/client/auth/oauth/apple/callback",
        appleResult,
        headers(key),
        body,
      ),
    sendApplePhone: (body: AppleSend, key: string) =>
      request(
        send,
        "/api/v1/client/auth/oauth/apple/confirm/send-code",
        mobileChallenge,
        headers(key),
        body,
      ),
    confirmApple: (body: AppleConfirm, key: string) =>
      request(
        send,
        "/api/v1/client/auth/oauth/apple/confirm",
        signedIn,
        headers(key),
        body,
      ),
    startConflict: (id: string, key: string) =>
      request(
        send,
        "/api/v1/client/account/identity-conflicts",
        mobileChallenge,
        headers(key),
        { conflict_request_id: resourceId(id) },
      ),
    conflict: (id: string) =>
      request(
        send,
        "/api/v1/client/account/identity-conflicts/" + resourceId(id),
        identityConflictResult,
        headers(),
      ),
    verifyConflict: (
      id: string,
      proof: { challenge_id: string; otp: string },
      key: string,
    ) =>
      request(
        send,
        "/api/v1/client/account/identity-conflicts/" +
          resourceId(id) +
          "/verify",
        identityConflictResult,
        headers(key),
        proof,
      ),
    requestMerge: (id: string, previewId: string, key: string) =>
      request(
        send,
        "/api/v1/client/account/identity-conflicts/" +
          resourceId(id) +
          "/merge",
        identityConflictResult,
        headers(key),
        { preview_id: resourceId(previewId), confirmed: true },
      ),
    startLink: (provider: LinkProvider, installation_id: string, key: string) =>
      request(
        send,
        "/api/v1/client/account/identities/" +
          linkProvider.parse(provider) +
          "/link/start",
        oauthChallenge,
        headers(key),
        { installation_id },
      ),
    verifyLink: (provider: LinkProvider, body: LinkVerify, key: string) =>
      request(
        send,
        "/api/v1/client/account/identities/" +
          linkProvider.parse(provider) +
          "/link/verify",
        mobileChallenge,
        headers(key),
        body,
      ),
    completeLink: (provider: LinkProvider, body: LinkComplete, key: string) =>
      request(
        send,
        "/api/v1/client/account/identities/" +
          linkProvider.parse(provider) +
          "/link/complete",
        identityLinked,
        headers(key),
        body,
      ),
    startUnlink: (provider: IdentityProvider, key: string) =>
      request(
        send,
        "/api/v1/client/account/identities/" +
          identityProvider.parse(provider) +
          "/unlink/start",
        mobileChallenge,
        headers(key),
        {},
      ),
    unlink: (provider: IdentityProvider, body: UnlinkInput, key: string) =>
      request(
        send,
        "/api/v1/client/account/identities/" +
          identityProvider.parse(provider) +
          "/unlink",
        unlinked,
        headers(key),
        body,
      ),
    startPhoneChange: (body: PhoneStart, key: string) =>
      request(
        send,
        "/api/v1/client/account/phone/change/start",
        mobileChallenge,
        headers(key),
        body,
      ),
    completePhoneChange: (body: PhoneComplete, key: string) =>
      request(
        send,
        "/api/v1/client/account/phone/change/complete",
        phoneBound,
        headers(key),
        body,
      ),
    sendPhoneCode: (body: MobilePhoneInput, key: string) =>
      request(
        send,
        "/api/v1/client/auth/phone/send-code",
        mobileChallenge,
        { "Idempotency-Key": key },
        body,
      ),
    verifyPhone: (body: MobileVerifyInput, key: string) =>
      request(
        send,
        "/api/v1/client/auth/phone/verify",
        signedIn,
        { "Idempotency-Key": key },
        body,
      ),
    login: (body: LoginInput, key: string) =>
      request(
        send,
        "/api/v1/client/auth/wechat/login",
        signedIn,
        { "Idempotency-Key": key },
        body,
      ),
    refresh: (refresh_token: string, key: string) =>
      request(
        send,
        "/api/v1/client/auth/refresh",
        signedIn,
        { "Idempotency-Key": key },
        { refresh_token },
      ),
    logout: (key: string) =>
      request(send, "/api/v1/client/auth/logout", loggedOut, headers(key), {}),
    bindPhone: (code: string, key: string) =>
      request(
        send,
        "/api/v1/client/auth/phone/bind",
        phoneBound,
        headers(key),
        { code },
      ),
    onboard: (body: OnboardingInput, key: string) =>
      request(
        send,
        "/api/v1/client/profile/onboarding",
        onboarded,
        headers(key),
        body,
      ),
  };
}
