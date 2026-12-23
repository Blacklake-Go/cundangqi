import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import contracts from "../packages/contracts/dist/index.js";
import { TodoController } from "../apps/api/dist/todos.js";
import assert from "node:assert/strict";
import { ClientController } from "../apps/api/dist/session.js";
import { AuthController } from "../apps/api/dist/client-auth.js";
import { MobileLinkController } from "../apps/api/dist/mobile-link.js";
import { MobileUnlinkController } from "../apps/api/dist/mobile-unlink.js";
import { MobileConflictController } from "../apps/api/dist/mobile-conflict.js";
import { MobilePhoneController } from "../apps/api/dist/mobile-phone.js";
import { MobileGoogleController } from "../apps/api/dist/mobile-google.js";
import { MobileAppleController } from "../apps/api/dist/mobile-apple.js";
import { MobileLoginController } from "../apps/api/dist/mobile-login.js";
import { PhoneController } from "../apps/api/dist/bind-phone.js";
import { ClientsController } from "../apps/api/dist/clients.js";
import { ScheduleController } from "../apps/api/dist/schedules.js";
import {
  AvailabilityRangeController,
  AvailabilityController,
  VacationsController,
} from "../apps/api/dist/slots.js";
import { CalendarController } from "../apps/api/dist/calendar.js";
import { AccountingController } from "../apps/api/dist/accounting.js";
import { ReportController } from "../apps/api/dist/period-reports.js";
import { ExportController } from "../apps/api/dist/exports.js";
import { ReconciliationController } from "../apps/api/dist/reconciliation.js";
import { ProfileController } from "../apps/api/dist/profile-service.js";
import { PersonalExportController } from "../apps/api/dist/personal-export.js";
import { RemindersController } from "../apps/api/dist/reminders.js";
import { CategoriesController } from "../apps/api/dist/categories.js";
import { ReleaseConfigController } from "../apps/api/dist/release-config.js";
import {
  WechatQrAuthController,
  SocialAuthController,
} from "../apps/api/dist/social-auth.js";
import { WeappPrefetchController } from "../apps/api/dist/weapp-prefetch.js";
import { FeedbackController } from "../apps/api/dist/feedback.js";
import { MacClientConfigController } from "../apps/api/dist/mac-client-config.js";
const paths = {};
const schemas = {};
const error = {
  description: "请求失败",
  content: {
    "application/json": { schema: { $ref: "#/components/schemas/Error" } },
  },
};
for (const [name, schema] of Object.entries({
  ClientList: contracts.clientList,
  ClientResult: contracts.clientResult,
  ClientCreateInput: contracts.clientCreateInput,
  ClientUpdateInput: contracts.clientUpdateInput,
  FollowupList: contracts.followupList,
  FollowupResult: contracts.followupResult,
  FollowupCreateInput: contracts.followupCreateInput,
  FollowupUpdateInput: contracts.followupUpdateInput,
  FollowupDeleted: contracts.followupDeleted,
  FollowupDraft: contracts.followupDraft,
  FollowupLogInput: contracts.followupLogInput,
  ScheduleList: contracts.scheduleList,
  ScheduleResult: contracts.scheduleResult,
  ScheduleHistory: contracts.scheduleHistory,
  ConflictResult: contracts.conflictResult,
  ConflictInput: contracts.conflictInput,
  CreateSchedule: contracts.createSchedule,
  EditSchedule: contracts.editSchedule,
  SlotList: contracts.slotList,
  SlotResult: contracts.slotResult,
  SlotInput: contracts.slotInput,
  EditSlot: contracts.editSlot,
  SlotRemoved: contracts.slotRemoved,
  TodoResult: contracts.todoResult,
  TodoList: contracts.todoList,
  TodoDeleted: contracts.todoDeleted,
  TodoBulk: contracts.todoBulkResult,
  CreateTodo: contracts.todoCreateInput,
  UpdateTodo: contracts.todoUpdateInput,
  CompleteTodo: contracts.todoCompleteInput,
  BulkTodo: contracts.todoBulkInput,
  EmptyCommand: contracts.todoDeleteInput,
  QuoteInput: contracts.quoteInput,
  QuoteResult: contracts.quoteResult,
  CalendarResult: contracts.calendarResult,
  AvailableRange: contracts.availableRange,
  RangeCreated: contracts.rangeCreated,
  ConflictOverview: contracts.conflictOverview,
  PaymentResult: contracts.paymentResult,
  PaymentInput: contracts.paymentInput,
  PaymentList: contracts.paymentList,
  SettlementResult: contracts.settlementResult,
  IncomeInput: contracts.incomeInput,
  ExpenseInput: contracts.expenseInput,
  TransactionResult: contracts.transactionResult,
  TransactionList: contracts.transactionList,
  FinancialSummary: contracts.financialSummary,
  ReverseInput: contracts.reverseInput,
  MonthlyReport: contracts.monthlyReport,
  CategoryReport: contracts.categoryReport,
  ExportInput: contracts.exportInput,
  ExportStatus: contracts.exportStatus,
  ReminderPreferences: contracts.reminderPreferences,
  CategoryResult: contracts.categoryResult,
  SaveCategories: contracts.saveCategories,
  ReminderList: contracts.reminderList,
  ReminderSettings: contracts.reminderSettings,
  ProfileDetails: contracts.profileDetails,
  EditProfile: contracts.editProfile,
  WechatProfileSyncInput: contracts.wechatProfileSyncInput,
  WechatProfileSyncResult: contracts.wechatProfileSyncResult,
  Defaults: contracts.defaults,
  DefaultResult: contracts.defaultResult,
  PrivacyInput: contracts.privacyInput,
  PrivacyList: contracts.privacyList,
  PersonalExportGrant: contracts.personalExportGrant,
  PrivacyResult: contracts.privacyResult,
  Preview: contracts.reconciliation,
  Confirmed: contracts.confirmed,
  StatementHistory: contracts.statementHistory,
  DifferenceResult: contracts.differenceRecorded,
  DifferenceInput: contracts.declareDifference,
  ConfirmInput: contracts.confirmStatement,
  AmountPreviewInput: contracts.amountPreviewInput,
  AmountPreviewResult: contracts.amountPreviewResult,
  Error: contracts.apiError,
  UserSession: contracts.me,
  ClientReleaseResult: contracts.clientReleaseResult,
  AppShareCoversResult: contracts.appShareCoversResult,
  MacClientConfigResult: contracts.macClientConfigResult,
  Legal: contracts.legal,
  AccountIdentities: contracts.accountIdentities,
  Profile: contracts.profile,
  LinkStart: contracts.linkStart,
  LinkVerify: contracts.linkVerify,
  LinkComplete: contracts.linkComplete,
  IdentityLinked: contracts.identityLinked,
  UnlinkInput: contracts.unlinkInput,
  Unlinked: contracts.unlinked,
  ConflictStart: contracts.conflictStart,
  ConflictVerify: contracts.conflictVerify,
  IdentityConflictResult: contracts.identityConflictResult,
  MergeRequest: contracts.mergeRequest,
  PhoneStart: contracts.phoneStart,
  PhoneComplete: contracts.phoneComplete,
  MobilePhone: contracts.mobilePhoneInput,
  MobileVerify: contracts.mobileVerifyInput,
  MobileChallenge: contracts.mobileChallenge,
  MobileSmsStatus: contracts.mobileSmsStatus,
  GoogleStart: contracts.googleStart,
  GoogleCallback: contracts.googleCallback,
  OAuthSend: contracts.oauthSend,
  OAuthConfirm: contracts.oauthConfirm,
  OAuthChallenge: contracts.oauthChallenge,
  OAuthResult: contracts.oauthResult,
  AppleStart: contracts.appleStart,
  AppleCallback: contracts.appleCallback,
  AppleSend: contracts.appleSend,
  AppleConfirm: contracts.appleConfirm,
  AppleChallenge: contracts.appleChallenge,
  AppleResult: contracts.appleResult,
  Login: contracts.loginInput,
  Refresh: contracts.refreshInput,
  Logout: contracts.logoutInput,
  SignedIn: contracts.signedIn,
  LoggedOut: contracts.loggedOut,
  BindPhone: contracts.bindPhoneInput,
  PhoneBound: contracts.phoneBound,
  Onboarding: contracts.onboardingInput,
  Onboarded: contracts.onboarded,
  WechatQrCreate: contracts.wechatQrCreateInput,
  WechatQrCreated: contracts.wechatQrCreateResult,
  WechatQrScan: contracts.wechatQrScanInput,
  WechatQrScanned: contracts.wechatQrScanResult,
  WechatQrCancel: contracts.wechatQrCancelInput,
  WechatQrCancelled: contracts.wechatQrCancelResult,
  WechatQrConfirm: contracts.wechatQrConfirmInput,
  WechatQrConfirmed: contracts.wechatQrConfirmResult,
  WechatQrPoll: contracts.wechatQrPollInput,
  WechatQrPolled: contracts.wechatQrPollResult,
  SocialProviders: contracts.socialProvidersResult,
  SocialSdkSession: contracts.socialSdkSessionInput,
  SocialSdkSessionResult: contracts.socialSdkSessionResult,
  SocialExchange: contracts.socialExchangeInput,
  WeappFetchTokenResult: contracts.weappFetchTokenResult,
  FeedbackCreateInput: contracts.feedbackCreateInput,
  FeedbackCreateResult: contracts.feedbackCreateResult,
  FeedbackListResult: contracts.feedbackListResult,
  WeappBackgroundFetchPayload: contracts.weappBackgroundFetchPayload,
  WorkspaceBootstrapResult: contracts.workspaceBootstrapResult,
})) {
  const json = z.toJSONSchema(schema, { target: "draft-2020-12" });
  delete json.$schema;
  schemas[name] = json;
}
const handlers = [
  [
    MacClientConfigController,
    "getConfig",
    "MacClientConfigResult",
    null,
    "读取 macOS 客户端左下角快捷链接与素材配置",
  ],
  [
    MacClientConfigController,
    "getAsset",
    "MacClientConfigResult",
    null,
    "读取已上传的 macOS 客户端二维码或图标素材",
  ],
  [
    WechatQrAuthController,
    "create",
    "WechatQrCreated",
    null,
    "生成 Web 端微信小程序码登录会话",
    "WechatQrCreate",
  ],
  [
    WechatQrAuthController,
    "scan",
    "WechatQrScanned",
    null,
    "小程序端扫码打开后通知已扫码状态",
    "WechatQrScan",
  ],
  [
    WechatQrAuthController,
    "cancel",
    "WechatQrCancelled",
    null,
    "小程序端取消 Web 扫码登录授权",
    "WechatQrCancel",
  ],
  [
    WechatQrAuthController,
    "confirm",
    "WechatQrConfirmed",
    null,
    "小程序端使用 wx.login code 确认绑定 scene 登录",
    "WechatQrConfirm",
  ],
  [
    WechatQrAuthController,
    "poll",
    "WechatQrPolled",
    null,
    "Web 端轮询小程序码扫码状态并签发会话",
    "WechatQrPoll",
  ],
  [
    SocialAuthController,
    "listProviders",
    "SocialProviders",
    null,
    "按来访 IP 分区获取当前可用的第三方登录渠道",
  ],
  [
    SocialAuthController,
    "getBrandIcon",
    "SocialProviders",
    null,
    "读取已配置的第三方品牌图标",
  ],
  [
    SocialAuthController,
    "startOAuth",
    "SocialProviders",
    null,
    "发起第三方 OAuth 网页授权跳转",
  ],
  [
    SocialAuthController,
    "createQqSdkSession",
    "SocialSdkSessionResult",
    null,
    "创建 QQ Login CDN SDK 短时授权会话",
    "SocialSdkSession",
  ],
  [
    SocialAuthController,
    "callbackOAuth",
    "SocialProviders",
    null,
    "处理第三方 OAuth 回调并签发一次性换票凭证",
  ],
  [
    SocialAuthController,
    "exchangeTicket",
    "SignedIn",
    null,
    "用第三方回调一次性票据换取 Web 登录会话",
    "SocialExchange",
  ],
  [
    WeappPrefetchController,
    "issueFetchToken",
    "WeappFetchTokenResult",
    "bearer",
    "签发或刷新微信小程序后台预拉取专用只读令牌",
    "EmptyCommand",
  ],
  [
    WeappPrefetchController,
    "workspaceBootstrap",
    "WorkspaceBootstrapResult",
    "bearer",
    "一次性拉取小程序首屏用户态、资料与近五日工作台聚合快照",
  ],
  [
    FeedbackController,
    "create",
    "FeedbackCreateResult",
    "bearer",
    "提交用户 Bug 反馈并同步至管理后台工单系统",
    "FeedbackCreateInput",
  ],
  [
    FeedbackController,
    "list",
    "FeedbackListResult",
    "bearer",
    "查询当前用户已提交的反馈工单与处理回复",
  ],
  [
    WeappPrefetchController,
    "prefetch",
    "WeappBackgroundFetchPayload",
    null,
    "响应微信小程序冷启动数据预拉取 GET 请求",
  ],
  [
    WeappPrefetchController,
    "periodic",
    "WeappBackgroundFetchPayload",
    null,
    "响应微信小程序每 12 小时数据周期性更新 GET 请求",
  ],
  [
    MobileLinkController,
    "start",
    "OAuthChallenge",
    "bearer",
    "创建绑定专用的原生授权请求",
    "LinkStart",
  ],
  [
    MobileLinkController,
    "verify",
    "MobileChallenge",
    "bearer",
    "核验第三方凭证并发起本人手机号重验",
    "LinkVerify",
  ],
  [
    MobileLinkController,
    "complete",
    "IdentityLinked",
    "bearer",
    "重验后绑定凭证或记录身份冲突",
    "LinkComplete",
  ],
  [
    MobileGoogleController,
    "start",
    "OAuthChallenge",
    null,
    "创建 Android Google 登录请求",
    "GoogleStart",
  ],
  [
    MobileGoogleController,
    "callback",
    "OAuthResult",
    null,
    "核验 Google ID token 并解析账号",
    "GoogleCallback",
  ],
  [
    MobileGoogleController,
    "send",
    "MobileChallenge",
    null,
    "Google 首次确认的手机校验",
    "OAuthSend",
  ],
  [
    MobileGoogleController,
    "confirm",
    "SignedIn",
    null,
    "确认 Google 身份并建立会话",
    "OAuthConfirm",
  ],
  [
    MobileAppleController,
    "start",
    "AppleChallenge",
    null,
    "创建原生 Apple 登录请求",
    "AppleStart",
  ],
  [
    MobileAppleController,
    "callback",
    "AppleResult",
    null,
    "核验 Apple 身份并解析已有账户",
    "AppleCallback",
  ],
  [
    MobileAppleController,
    "send",
    "MobileChallenge",
    null,
    "首次确认账户的手机号校验",
    "AppleSend",
  ],
  [
    MobileAppleController,
    "confirm",
    "SignedIn",
    null,
    "显式确认新的 Apple 身份",
    "AppleConfirm",
  ],
  [
    MobileConflictController,
    "start",
    "MobileChallenge",
    "bearer",
    "请求冲突账户的独立验证码",
    "ConflictStart",
  ],
  [
    MobileConflictController,
    "read",
    "IdentityConflictResult",
    "bearer",
    "读取本人当前会话的冲突处理进度",
  ],
  [
    MobileConflictController,
    "verify",
    "IdentityConflictResult",
    "bearer",
    "独立验证另一账户并获取影响预览",
    "ConflictVerify",
  ],
  [
    MobileConflictController,
    "merge",
    "IdentityConflictResult",
    "bearer",
    "确认预览并申请审核，不转移业务数据",
    "MergeRequest",
  ],
  [
    MobileUnlinkController,
    "start",
    "MobileChallenge",
    "bearer",
    "请求本人手机号的指定渠道解绑验证码",
    "EmptyCommand",
  ],
  [
    MobileUnlinkController,
    "complete",
    "Unlinked",
    "bearer",
    "验证并解除本人指定登录方式",
    "UnlinkInput",
  ],
  [
    MobilePhoneController,
    "start",
    "MobileChallenge",
    "bearer",
    "验证当前或目标手机",
    "PhoneStart",
  ],
  [
    MobilePhoneController,
    "complete",
    "PhoneBound",
    "bearer",
    "双验证后绑定或更换手机",
    "PhoneComplete",
  ],
  [
    CategoriesController,
    "get",
    "CategoryResult",
    "bearer",
    "获取本人分类顺序、状态、历史和颜色",
  ],
  [
    CategoriesController,
    "update",
    "CategoryResult",
    "bearer",
    "修改分类或类别颜色",
    "SaveCategories",
  ],
  [
    RemindersController,
    "preferences",
    "ReminderPreferences",
    "bearer",
    "仅读取本人提醒开关",
  ],
  [
    RemindersController,
    "index",
    "ReminderList",
    "bearer",
    "本人站内提醒及用户设置",
  ],
  [
    RemindersController,
    "save",
    "ReminderList",
    "bearer",
    "保存提醒设置",
    "ReminderSettings",
  ],
  [
    RemindersController,
    "saveWechat",
    "ReminderList",
    "bearer",
    "微信保存提醒设置",
    "ReminderSettings",
  ],
  [
    RemindersController,
    "read",
    "ReminderList",
    "bearer",
    "单条已读",
    "EmptyCommand",
  ],
  [
    RemindersController,
    "readAll",
    "ReminderList",
    "bearer",
    "全部已读",
    "EmptyCommand",
  ],
  [
    ProfileController,
    "professional",
    "ProfileDetails",
    "bearer",
    "本人专业资料",
  ],
  [
    ProfileController,
    "wechatSync",
    "WechatProfileSyncResult",
    "bearer",
    "同步微信头像昵称并自动绑定手机号免填初始资料",
    "WechatProfileSyncInput",
  ],
  [
    ProfileController,
    "edit",
    "ProfileDetails",
    "bearer",
    "修改本人资料",
    "EditProfile",
  ],
  [
    ProfileController,
    "updateWechat",
    "ProfileDetails",
    "bearer",
    "微信修改本人资料",
    "EditProfile",
  ],
  [ProfileController, "preferences", "DefaultResult", "bearer", "查看偏好"],
  [
    ProfileController,
    "savePreferences",
    "DefaultResult",
    "bearer",
    "保存偏好",
    "Defaults",
  ],
  [ProfileController, "list", "PrivacyList", "bearer", "本人隐私申请"],
  [
    PersonalExportController,
    "grant",
    "PersonalExportGrant",
    "bearer",
    "签发本人单次下载授权",
  ],
  [
    PersonalExportController,
    "file",
    "PersonalExportGrant",
    "bearer",
    "领取本人数据包",
  ],
  [
    ProfileController,
    "createRequest",
    "PrivacyResult",
    "bearer",
    "提交隐私申请",
    "PrivacyInput",
  ],
  [
    ProfileController,
    "cancelRequest",
    "PrivacyResult",
    "bearer",
    "撤回隐私或注销冷静期申请",
  ],
  [
    ReconciliationController,
    "list",
    "Preview",
    "bearer",
    "月度对账预览",
    null,
    contracts.monthQuery,
  ],
  [
    ReconciliationController,
    "history",
    "StatementHistory",
    "bearer",
    "已确认的月度对账快照",
    null,
    contracts.monthQuery,
  ],
  [
    ReconciliationController,
    "confirm",
    "Confirmed",
    "bearer",
    "确认对账快照",
    "ConfirmInput",
  ],
  [
    ReconciliationController,
    "report",
    "DifferenceResult",
    "bearer",
    "标记待核差额",
    "DifferenceInput",
  ],
  [
    ExportController,
    "create",
    "ExportStatus",
    "bearer",
    "创建账单导出任务",
    "ExportInput",
  ],
  [
    ExportController,
    "status",
    "ExportStatus",
    "bearer",
    "读取本人账单导出进度",
  ],
  [
    ExportController,
    "file",
    "StatementFile",
    "bearer",
    "下载本人十分钟内生成的账单",
  ],
  [
    ReportController,
    "monthly",
    "MonthlyReport",
    "bearer",
    "月报和近六个月实收",
    null,
    contracts.monthQuery,
  ],
  [
    ReportController,
    "categories",
    "CategoryReport",
    "bearer",
    "分类收支分布",
    null,
    contracts.monthQuery,
  ],
  [
    AccountingController,
    "collect",
    "PaymentResult",
    "bearer",
    "登记档期收款",
    "PaymentInput",
  ],
  [
    AccountingController,
    "previewAmount",
    "AmountPreviewResult",
    "bearer",
    "同币种只读金额试算",
    "AmountPreviewInput",
  ],
  [AccountingController, "payments", "PaymentList", "bearer", "档期收款历史"],
  [AccountingController, "detail", "PaymentResult", "bearer", "收款详情"],
  [
    AccountingController,
    "reverse",
    "PaymentResult",
    "bearer",
    "冲正误录收款并保留原始流水",
    "ReverseInput",
  ],
  [
    AccountingController,
    "balance",
    "SettlementResult",
    "bearer",
    "档期结算与收款明细",
  ],
  [
    AccountingController,
    "income",
    "TransactionResult",
    "bearer",
    "登记收入",
    "IncomeInput",
  ],
  [
    AccountingController,
    "expense",
    "TransactionResult",
    "bearer",
    "登记支出",
    "ExpenseInput",
  ],
  [
    AccountingController,
    "overview",
    "FinancialSummary",
    "bearer",
    "按币种汇总收支和应收",
    null,
    contracts.summaryQuery,
  ],
  [
    AccountingController,
    "history",
    "TransactionList",
    "bearer",
    "检索收支流水",
    null,
    contracts.ledgerQuery,
  ],
  [
    ScheduleController,
    "overview",
    "ConflictOverview",
    "bearer",
    "本人后续档期冲突与接近提醒",
  ],
  [
    AvailabilityRangeController,
    "range",
    "RangeCreated",
    "bearer",
    "按日设置可约时段",
    "AvailableRange",
  ],
  [
    ScheduleController,
    "quote",
    "QuoteResult",
    "bearer",
    "按明确计价单位预览金额",
    "QuoteInput",
  ],
  ...["month", "week", "day"].map((method) => [
    CalendarController,
    method,
    "CalendarResult",
    "bearer",
    "按用户时区聚合日历",
    null,
    contracts.calendarQuery,
  ]),
  [CalendarController, "detail", "CalendarResult", "bearer", "日期详情"],
  [
    ClientsController,
    "clients",
    "ClientList",
    "bearer",
    "客户查询",
    null,
    contracts.clientListQuery,
  ],
  [
    ClientsController,
    "clientDetail",
    "ClientResult",
    "bearer",
    "客户档案和合作记录",
  ],
  [
    ClientsController,
    "createClient",
    "ClientResult",
    "bearer",
    "新建客户",
    "ClientCreateInput",
  ],
  [
    ClientsController,
    "updateClient",
    "ClientResult",
    "bearer",
    "修改客户",
    "ClientUpdateInput",
  ],
  [
    ClientsController,
    "updateClientWechat",
    "ClientResult",
    "bearer",
    "微信修改客户",
    "ClientUpdateInput",
  ],
  [
    ClientsController,
    "archiveClient",
    "ClientResult",
    "bearer",
    "归档客户",
    "EmptyCommand",
  ],
  [
    ClientsController,
    "restoreClient",
    "ClientResult",
    "bearer",
    "恢复客户",
    "EmptyCommand",
  ],
  [
    ClientsController,
    "followups",
    "FollowupList",
    "bearer",
    "商务跟进查询",
    null,
    contracts.followupListQuery,
  ],
  [
    ClientsController,
    "followupDetail",
    "FollowupResult",
    "bearer",
    "跟进详情和时间线",
  ],
  [
    ClientsController,
    "createFollowup",
    "FollowupResult",
    "bearer",
    "新建跟进",
    "FollowupCreateInput",
  ],
  [
    ClientsController,
    "updateFollowup",
    "FollowupResult",
    "bearer",
    "修改跟进",
    "FollowupUpdateInput",
  ],
  [
    ClientsController,
    "updateFollowupWechat",
    "FollowupResult",
    "bearer",
    "微信修改跟进",
    "FollowupUpdateInput",
  ],
  [
    ClientsController,
    "deleteFollowup",
    "FollowupDeleted",
    "bearer",
    "删除线索",
    "EmptyCommand",
  ],
  [
    ClientsController,
    "addLog",
    "FollowupResult",
    "bearer",
    "记录跟进",
    "FollowupLogInput",
  ],
  [
    ClientsController,
    "convert",
    "FollowupDraft",
    "bearer",
    "转换为档期草稿",
    "EmptyCommand",
  ],
  [
    ScheduleController,
    "list",
    "ScheduleList",
    "bearer",
    "查询档期",
    null,
    contracts.scheduleListQuery,
  ],
  [ScheduleController, "detail", "ScheduleResult", "bearer", "档期详情"],
  [ScheduleController, "history", "ScheduleHistory", "bearer", "变更历史"],
  [
    ScheduleController,
    "check",
    "ConflictResult",
    "bearer",
    "检测冲突",
    "ConflictInput",
  ],
  [
    ScheduleController,
    "create",
    "ScheduleResult",
    "bearer",
    "创建档期",
    "CreateSchedule",
  ],
  [
    ScheduleController,
    "update",
    "ScheduleResult",
    "bearer",
    "更新档期",
    "EditSchedule",
  ],
  [
    ScheduleController,
    "updateWechat",
    "ScheduleResult",
    "bearer",
    "微信更新档期",
    "EditSchedule",
  ],
  [
    ScheduleController,
    "cancel",
    "ScheduleResult",
    "bearer",
    "取消档期",
    "EmptyCommand",
  ],
  [
    ScheduleController,
    "remove",
    "ScheduleResult",
    "bearer",
    "撤销档期并保留历史",
    "EmptyCommand",
  ],
  ...[
    [AvailabilityController, "可约时段"],
    [VacationsController, "休假"],
  ].flatMap(([controller, label]) => [
    [
      controller,
      "list",
      "SlotList",
      "bearer",
      "查询" + label,
      null,
      contracts.slotListQuery,
    ],
    [controller, "create", "SlotResult", "bearer", "添加" + label, "SlotInput"],
    [controller, "update", "SlotResult", "bearer", "修改" + label, "EditSlot"],
    [
      controller,
      "updateWechat",
      "SlotResult",
      "bearer",
      "微信修改" + label,
      "EditSlot",
    ],
    [
      controller,
      "remove",
      "SlotRemoved",
      "bearer",
      "移除" + label,
      "EmptyCommand",
    ],
  ]),
  [ClientController, "profile", "Profile", "bearer", "个人资料及时区，可选择包含头像和脱敏绑定手机号", null,
    z.object({ account: z.literal("1").optional() })],
  [
    TodoController,
    "list",
    "TodoList",
    "bearer",
    "按用户时区检索待办",
    null,
    contracts.todoListQuery,
  ],
  [TodoController, "detail", "TodoResult", "bearer", "读取待办"],
  [TodoController, "create", "TodoResult", "bearer", "创建待办", "CreateTodo"],
  [TodoController, "update", "TodoResult", "bearer", "修改待办", "UpdateTodo"],
  [
    TodoController,
    "updateWechat",
    "TodoResult",
    "bearer",
    "微信修改待办",
    "UpdateTodo",
  ],
  [
    TodoController,
    "complete",
    "TodoResult",
    "bearer",
    "完成或重开待办",
    "CompleteTodo",
  ],
  [
    TodoController,
    "bulkComplete",
    "TodoBulk",
    "bearer",
    "批量完成待办",
    "BulkTodo",
  ],
  [
    TodoController,
    "remove",
    "TodoDeleted",
    "bearer",
    "软删除待办",
    "EmptyCommand",
  ],
  [
    AuthController,
    "onboardWechat",
    "Onboarded",
    "bearer",
    "微信首次设置或跳过",
    "Onboarding",
  ],
  [
    MobileLoginController,
    "status",
    "MobileSmsStatus",
    null,
    "查询短信登录是否已在后台启用",
  ],
  [
    MobileLoginController,
    "send",
    "MobileChallenge",
    null,
    "发送原生登录验证码",
    "MobilePhone",
  ],
  [
    MobileLoginController,
    "verify",
    "SignedIn",
    null,
    "验证手机号并建立平台会话",
    "MobileVerify",
  ],
  [AuthController, "login", "SignedIn", null, "微信注册或登录", "Login"],
  [AuthController, "refresh", "SignedIn", null, "轮换用户会话", "Refresh"],
  [AuthController, "logout", "LoggedOut", "bearer", "注销本次登录", "Logout"],
  [
    AuthController,
    "onboard",
    "Onboarded",
    "bearer",
    "首次设置或跳过",
    "Onboarding",
  ],
  [
    PhoneController,
    "bind",
    "PhoneBound",
    "bearer",
    "验证并绑定手机号",
    "BindPhone",
  ],
  [
    ClientController,
    "identities",
    "AccountIdentities",
    "bearer",
    "获取本人已验证的登录方式和脱敏手机号",
  ],
  [ClientController, "session", "UserSession", "bearer", "读取当前用户与渠道"],
  [ClientController, "current", "Legal", null, "读取当前已生效协议组合"],
  [
    ReleaseConfigController,
    "read",
    "ClientReleaseResult",
    "bearer",
    "读取当前端已生效的版本、维护与灰度发布配置",
  ],
  [
    ReleaseConfigController,
    "shareCovers",
    "AppShareCoversResult",
    null,
    "读取微信小程序好友及朋友圈分享封面配置",
  ],
];
for (const [
  controller,
  method,
  name,
  auth,
  summary,
  input,
  query,
] of handlers) {
  const route = controller.prototype[method];
  const path = (
    "/api/v1/" +
    Reflect.getMetadata("path", controller) +
    "/" +
    Reflect.getMetadata("path", route).replace(/:(\w+)/g, "{$1}")
  ).replace(/\/+$/, "");
  const verb = { 0: "get", 1: "post", 2: "put", 3: "delete", 4: "patch" }[
    Reflect.getMetadata("method", route)
  ];
  assert(verb && !paths[path]?.[verb]);
  assert.equal(
    verb !== "get",
    !!input ||
      (controller === PersonalExportController && method === "grant") ||
      (controller === ProfileController && method === "cancelRequest"),
  );
  const write = input
    ? {
        parameters: [
          {
            name: "Idempotency-Key",
            required: true,
            in: "header",
            schema: { type: "string", format: "uuid" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/" + input },
            },
          },
        },
      }
    : {};
  const parameters = write.parameters ?? [];
  for (const [, key] of path.matchAll(/\{(\w+)\}/g))
    parameters.push({
      name: key,
      in: "path",
      required: true,
      schema:
        key === "provider"
          ? {
              type: "string",
              enum:
                controller === MobileLinkController
                  ? contracts.linkProvider.options
                  : contracts.identityProvider.options,
            }
          : { type: "string", format: key === "date" ? "date" : "uuid" },
    });
  if (query) {
    const schema = z.toJSONSchema(query, {
      io: "input",
      target: "draft-2020-12",
    });
    for (const [key, definition] of Object.entries(schema.properties))
      parameters.push({
        name: key,
        in: "query",
        required: schema.required?.includes(key) ?? false,
        schema: definition,
      });
  }
  if (verb === "delete") write.requestBody.required = false;
  const responses = {
    200: {
      description: "成功",
      content: {
        "application/json": {
          schema: { $ref: "#/components/schemas/" + name },
        },
      },
    },
    ...(auth ? { 401: error } : { 503: error }),
    ...(input
      ? { 400: error, 401: error, 403: error, 409: error, 503: error }
      : {}),
    ...(query || path.includes("{") ? { 400: error, 404: error } : {}),
    404: error,
    429: error,
    500: error,
  };
  if (controller === MacClientConfigController && method === "getAsset") {
    const binary = { schema: { type: "string", format: "binary" } };
    responses[200].content = {
      "image/png": binary,
      "image/webp": binary,
      "image/jpeg": binary,
    };
  }
  if (controller === ExportController && method === "file") {
    const binary = { schema: { type: "string", format: "binary" } };
    responses[200].content = {
      "text/csv": binary,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
        binary,
    };
    responses[409] = error;
    responses[410] = error;
  }
  if (controller === PersonalExportController) {
    responses[409] = error;
    if (method === "file") {
      parameters.push({
        name: "X-Export-Token",
        in: "header",
        required: true,
        schema: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
      });
      responses[200].content = {
        "application/zip": { schema: { type: "string", format: "binary" } },
      };
      responses[410] = error;
    }
  }
  paths[path] = {
    ...paths[path],
    [verb]: {
      ...write,
      parameters,
      summary,
      operationId:
        Reflect.getMetadata("path", controller).replaceAll("/", "_") +
        "_" +
        controller.name +
        "_" +
        method,
      security: auth ? [{ [auth]: [] }] : [],
      responses,
    },
  };
}
for (const controller of new Set(handlers.map((row) => row[0]))) {
  for (const name of Object.getOwnPropertyNames(controller.prototype)) {
    if (Reflect.hasMetadata("method", controller.prototype[name]))
      assert(
        handlers.some(([c, n]) => c === controller && n === name),
        name,
      );
  }
}
const spec = {
  openapi: "3.1.0",
  info: { title: "存档期统一用户 API", version: "0.3.0" },
  paths,
  components: {
    schemas,
    securitySchemes: {
      bearer: { type: "http", scheme: "bearer" },
    },
  },
};
// Client-only OpenAPI 3.1 contract shared by Mini Program, Mobile App, and Web Frontend.
const clientSpec = {
  ...spec,
  paths: Object.fromEntries(
    Object.entries(paths).filter(([path]) =>
      path.startsWith("/api/v1/client/"),
    ),
  ),
  components: {
    schemas,
    securitySchemes: { bearer: spec.components.securitySchemes.bearer },
  },
};
const clientFile = "docs/api/client-openapi.json";
const payload = JSON.stringify(clientSpec, null, 2) + "\n";
assert(!/adminCookie|AdminSession|\/api\/v1\/admin\//.test(payload));
assert.equal(Object.keys(clientSpec.paths).length, Object.keys(paths).length);
for (const [, name] of payload.matchAll(/"#\/components\/schemas\/([^"]+)"/g))
  assert(Object.hasOwn(clientSpec.components.schemas, name), name);
if (process.argv.includes("--write")) writeFileSync(clientFile, payload);
assert.deepEqual(JSON.parse(readFileSync(clientFile)), clientSpec);
console.log("PASS Client only", Object.keys(clientSpec.paths).length, "paths");
