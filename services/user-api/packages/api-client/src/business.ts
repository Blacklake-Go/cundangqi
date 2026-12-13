import * as dto from "@cundangqi/contracts";
import { queryString, resourceId, request, type Transport } from "./request";

export function business(
  send: Transport,
  headers: (key?: string) => Record<string, string>,
) {
  const get = <T>(path: string, schema: { parse(body: unknown): T }) =>
    request(send, "/api/v1/client/" + path, schema, headers());
  const post = <T>(
    path: string,
    schema: { parse(body: unknown): T },
    key: string,
    body: unknown = {},
    method: "POST" | "DELETE" = "POST",
  ) =>
    request(send, "/api/v1/client/" + path, schema, headers(key), body, method);
  function slots(path: "availability" | "vacations") {
    return {
      list: (query: dto.SlotQuery = {}) =>
        get(path + queryString(query), dto.slotList),
      create: (body: dto.SlotInput, key: string) =>
        post(path, dto.slotResult, key, body),
      update: (id: string, body: Partial<dto.SlotInput>, key: string) =>
        post(
          path + "/" + resourceId(id) + "/update",
          dto.slotResult,
          key,
          body,
        ),
      remove: (id: string, key: string) =>
        post(path + "/" + resourceId(id), dto.slotRemoved, key, {}, "DELETE"),
    };
  }
  return {
    collect: (id: string, body: dto.PaymentInput, key: string) =>
      post(
        "schedules/" + resourceId(id) + "/payments",
        dto.paymentResult,
        key,
        body,
      ),
    payments: (id: string) =>
      get("schedules/" + resourceId(id) + "/payments", dto.paymentList),
    payment: (id: string) =>
      get("payments/" + resourceId(id), dto.paymentResult),
    reverse: (id: string, reason: string, key: string) =>
      post("payments/" + resourceId(id) + "/reverse", dto.paymentResult, key, {
        reason,
      }),
    settlement: (id: string) =>
      get("schedules/" + resourceId(id) + "/settlement", dto.settlementResult),
    income: (body: dto.IncomeInput, key: string) =>
      post("accounting/income", dto.transactionResult, key, body),
    expense: (body: dto.ExpenseInput, key: string) =>
      post("accounting/expense", dto.transactionResult, key, body),
    createExport: (body: dto.ExportInput, key: string) =>
      post("accounting/exports", dto.exportStatus, key, body),
    exportStatus: (id: string) =>
      get("accounting/exports/" + resourceId(id), dto.exportStatus),
    exportPath: (id: string) =>
      "/api/v1/client/accounting/exports/" + resourceId(id) + "/file",
    reminderSettings: () => get("reminders/settings", dto.reminderPreferences),
    previewAmount: (body: dto.AmountPreviewInput, key: string) =>
      post("accounting/amount-preview", dto.amountPreviewResult, key, body),
    categories: () => get("accounting/categories", dto.categoryResult),
    saveCategories: (body: dto.CategoryInput, key: string) =>
      post("accounting/categories", dto.categoryResult, key, body),
    reminders: () => get("reminders", dto.reminderList),
    saveReminders: (body: dto.ReminderSettings, key: string) =>
      post("reminders/settings", dto.reminderList, key, body),
    readReminder: (id: string, key: string) =>
      post("reminders/" + resourceId(id) + "/read", dto.reminderList, key),
    readAllReminders: (key: string) =>
      post("reminders/read-all", dto.reminderList, key),
    professional: () => get("profile/professional", dto.profileDetails),
    editProfessional: (body: dto.EditProfile, key: string) =>
      post("profile/professional", dto.profileDetails, key, body),
    preferences: () => get("profile/preferences", dto.defaultResult),
    savePreferences: (body: dto.Defaults, key: string) =>
      post("profile/preferences", dto.defaultResult, key, body),
    privacyRequests: () => get("privacy/requests", dto.privacyList),
    requestPrivacy: (kind: "deletion" | "export", key: string) =>
      post("privacy/requests", dto.privacyResult, key, { kind }),
    reconcile: (q: dto.MonthQuery) =>
      get("accounting/reconciliation" + queryString(q), dto.reconciliation),
    statementHistory: (q: dto.MonthQuery) =>
      get(
        "accounting/reconciliation/history" + queryString(q),
        dto.statementHistory,
      ),
    confirmStatement: (body: dto.StatementKey, key: string) =>
      post("accounting/reconciliation/confirm", dto.confirmed, key, body),
    declareDifference: (body: dto.DifferenceInput, key: string) =>
      post(
        "accounting/reconciliation/differences",
        dto.differenceRecorded,
        key,
        body,
      ),
    monthlyReport: (q: dto.MonthQuery) =>
      get("accounting/monthly-report" + queryString(q), dto.monthlyReport),
    categoryStats: (q: dto.MonthQuery) =>
      get("accounting/category-stats" + queryString(q), dto.categoryReport),
    summary: (query: dto.SummaryQuery) =>
      get("accounting/summary" + queryString(query), dto.financialSummary),
    transactions: (query: dto.LedgerQuery) =>
      get("accounting/transactions" + queryString(query), dto.transactionList),
    calendar: (view: "day" | "month" | "week", date: string) =>
      get("calendar/" + view + queryString({ date }), dto.calendarResult),
    calendarDate: (date: string) =>
      get("calendar/date/" + encodeURIComponent(date), dto.calendarResult),
    availability: {
      ...slots("availability"),
      createRange: (body: dto.AvailableRange, key: string) =>
        post("availability/range", dto.rangeCreated, key, body),
    },
    vacations: slots("vacations"),
    quote: (body: dto.QuoteInput, key: string) =>
      post("schedules/quote", dto.quoteResult, key, body),
    schedules: (query: dto.ScheduleListQuery = {}) =>
      get("schedules" + queryString(query), dto.scheduleList),
    schedule: (id: string) =>
      get("schedules/" + resourceId(id), dto.scheduleResult),
    scheduleHistory: (id: string) =>
      get("schedules/" + resourceId(id) + "/history", dto.scheduleHistory),
    createSchedule: (body: dto.NewSchedule, key: string) =>
      post("schedules", dto.scheduleResult, key, body),
    updateSchedule: (id: string, body: dto.EditSchedule, key: string) =>
      post(
        "schedules/" + resourceId(id) + "/update",
        dto.scheduleResult,
        key,
        body,
      ),
    cancelSchedule: (id: string, key: string) =>
      post("schedules/" + resourceId(id) + "/cancel", dto.scheduleResult, key),
    conflictOverview: () => get("schedules/conflicts", dto.conflictOverview),
    checkConflicts: (
      body: { start_at: string; end_at: string; exclude_id?: string },
      key: string,
    ) => post("schedules/check-conflicts", dto.conflictResult, key, body),
    clients: (query: dto.ClientListQuery = {}) =>
      get("clients" + queryString(query), dto.clientList),
    clientDetail: (id: string) =>
      get("clients/" + resourceId(id), dto.clientResult),
    createClient: (body: dto.ClientCreateInput, key: string) =>
      post("clients", dto.clientResult, key, body),
    updateClient: (id: string, body: dto.ClientUpdateInput, key: string) =>
      post(
        "clients/" + resourceId(id) + "/update",
        dto.clientResult,
        key,
        body,
      ),
    archiveClient: (id: string, key: string) =>
      post("clients/" + resourceId(id), dto.clientResult, key, {}, "DELETE"),
    restoreClient: (id: string, key: string) =>
      post("clients/" + resourceId(id) + "/restore", dto.clientResult, key),
    followups: (query: dto.FollowupListQuery = {}) =>
      get("followups" + queryString(query), dto.followupList),
    followup: (id: string) =>
      get("followups/" + resourceId(id), dto.followupResult),
    createFollowup: (body: dto.FollowupCreateInput, key: string) =>
      post("followups", dto.followupResult, key, body),
    updateFollowup: (id: string, body: dto.FollowupUpdateInput, key: string) =>
      post(
        "followups/" + resourceId(id) + "/update",
        dto.followupResult,
        key,
        body,
      ),
    deleteFollowup: (id: string, key: string) =>
      post(
        "followups/" + resourceId(id),
        dto.followupDeleted,
        key,
        {},
        "DELETE",
      ),
    addLog: (id: string, body: dto.FollowupLogInput, key: string) =>
      post(
        "followups/" + resourceId(id) + "/logs",
        dto.followupResult,
        key,
        body,
      ),
    convert: (id: string, key: string) =>
      post(
        "followups/" + resourceId(id) + "/convert-to-schedule",
        dto.followupDraft,
        key,
      ),
  };
}
