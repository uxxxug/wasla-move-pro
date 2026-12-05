/**
 * الغرض: واجهة حزمة لوحة الإدارة: تصدير الصفحات الثماني وصفحة الدخول وأدوات
 *   الهيكل. الحزمة عرضٌ محض بلا أي دخل/خرج: كل دالّة هنا تأخذ بيانات جاهزة وتعيد
 *   نصّ HTML، فتُختبَر بلا قاعدة ولا خادم، ويستضيفها apps/gateway (ADR 0007).
 * الحالة: منفّذ فعلياً — المرحلة 2.7 (القسم د.1)، ثمانِ صفحات لا هياكل.
 * ينتمي إلى: apps/admin-dashboard
 * يُتوقع أن يستخدمه لاحقاً: apps/gateway/src/routes/admin-ui.ts، tests/unit/admin-*.test.ts
 * ملاحظات مستقبلية: أي صفحة تاسعة تُضاف هنا وفي NAV_ITEMS معاً، وإلا صارت صفحة
 *   لا يصل إليها أحد.
 */

export {
  DISPLAY_TIME_ZONE,
  EMPTY_CELL,
  formatAge,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatStars,
  formatTime,
  shortId,
} from "./format.ts";
export {
  type AdminUser,
  type BadgeTone,
  badge,
  escapeHtml,
  metricCard,
  NAV_ITEMS,
  type NavItem,
  renderShell,
  type ShellOptions,
  STATE_META,
  STYLE,
  type StateKind,
  section,
  stateBlock,
  type TableOptions,
  table,
} from "./layout.ts";

export { type LoginPageData, renderLoginPage } from "./login.ts";
/**
 * لوحُ الخريطة (المرحلة ١٠) — مكوّنٌ بلا مسارٍ ولا عنصرِ تنقّل بعد. تركيبُه في
 * صفحةٍ من نطاق المرحلة ١٣، وعرضُه للراكب من ١١ وللسائق من ١٢. ويُصدَّر الآن لأن
 * تعريفَه واختبارَه أُنجزا فعلاً، لا لأن أحداً يستهلكه — وهذا مُعلَنٌ في التقرير.
 */
export {
  centerOf,
  isUsableIntegrity,
  jsonForScript,
  type MapPanelOptions,
  renderMapPanel,
} from "./map.ts";
export {
  type AttendanceEvent,
  type AttendancePageData,
  type AttendanceSummaryRow,
  renderAttendancePage,
} from "./pages/attendance.ts";
export {
  type BreakGlassPageData,
  renderBreakGlassPage,
} from "./pages/break-glass.ts";
export {
  BROADCAST_BODY_LIMIT,
  type BroadcastAudienceChoice,
  type BroadcastFormState,
  type BroadcastHistoryRow,
  type BroadcastPageData,
  type BroadcastPreview,
  renderBroadcastPage,
} from "./pages/broadcast.ts";
export {
  CONTACT_MESSAGE_LIMIT,
  type ContactOptions,
  contactNotice,
} from "./pages/contact.ts";
export {
  type CustomerDetail,
  type CustomerDetailData,
  type CustomerOrder,
  type CustomerProfile,
  type CustomerRating,
  type CustomerReferral,
  type CustomerRow,
  type CustomerTicket,
  renderCustomerDetailPage,
} from "./pages/customer-detail.ts";
export {
  type CustomersFilters,
  type CustomersPageData,
  type CustomersPageTotals,
  renderCustomersPage,
} from "./pages/customers.ts";
export { type DisputeRow, type DisputesPageData, renderDisputesPage } from "./pages/disputes.ts";
export {
  type DriverDetail,
  type DriverDetailData,
  type DriverDetailDocument,
  type DriverDetailOrder,
  type DriverDetailPoint,
  type DriverDetailProfile,
  type DriverDetailSubscription,
  type DriverDetailTicket,
  documentReviewNotice,
  renderDriverDetailPage,
} from "./pages/driver-detail.ts";
export {
  bulkVerificationNotice,
  type CityOption,
  type DriverRow,
  type DriverSubscription,
  type DriversFilters,
  type DriversPageData,
  renderDriversPage,
  verificationNotice,
} from "./pages/drivers.ts";
export { type HeatCell, type HeatmapPageData, renderHeatmapPage } from "./pages/heatmap.ts";
export {
  type LiveMapData,
  type LiveMapDriverRow,
  type LiveMapStatus,
  renderLiveMapPage,
} from "./pages/live-map.ts";
export {
  type LiveOrderRow,
  type LiveOrdersData,
  renderLiveOrdersPage,
} from "./pages/live-orders.ts";
export {
  type MessagesPageData,
  type MessagesPageSpecimen,
  renderMessagesPage,
} from "./pages/messages.ts";
export {
  type AuditEntry,
  type CityPulse,
  type HealthIndicator,
  type OverviewCounters,
  type OverviewData,
  renderOverviewPage,
} from "./pages/overview.ts";
export {
  type PaymentPageData,
  type PaymentTransactionRow,
  renderPaymentsPage,
} from "./pages/payments.ts";
export {
  type RatingRow,
  type RatingsPageData,
  type RatingsSummary,
  renderRatingsPage,
} from "./pages/ratings.ts";
export {
  type RecoveryRequestRow,
  renderRecoveryPage,
} from "./pages/recovery.ts";
export {
  type ReferralsPageData,
  renderReferralsPage,
} from "./pages/referrals.ts";
export {
  type CityGroupStatus,
  renderSettingsPage,
  type SettingRow,
  type SettingsPageData,
} from "./pages/settings.ts";
export {
  monthLabel,
  renderVisitorsPage,
  VISIT_CHANNEL_LABELS,
  type VisitorsPageData,
} from "./pages/visitors.ts";
