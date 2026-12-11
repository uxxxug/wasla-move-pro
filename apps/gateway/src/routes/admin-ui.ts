/**
 * الغرض: صفحات لوحة الإدارة المُقدَّمة من الخادم: الدخول برمز تلغرام، والصفحات
 *   الثماني، والأفعال الكتابية الثلاثة. المسار يجمع البيانات ويسلّمها لدوالّ
 *   العرض في apps/admin-dashboard، فلا HTML هنا ولا SQL هناك (ADR 0007).
 * الحالة: منفّذ فعلياً — المرحلة 2.7 (القسم د.1).
 * ينتمي إلى: apps/gateway/src/routes
 * يُتوقع أن يستخدمه لاحقاً: apps/gateway/src/index.ts، tests/unit/gateway-admin-ui.test.ts
 * ملاحظات مستقبلية: أي صفحة جديدة تُضاف هنا وفي NAV_ITEMS معاً.
 */

import { type Context, Hono } from "hono";
import type {
  BroadcastAdminPort,
  BroadcastFilters,
} from "../../../../packages/application/broadcast/ports.ts";
import { closeDispute } from "../../../../packages/application/dispute/close-dispute.ts";
import type { SupportResolutionPort } from "../../../../packages/application/dispute/resolve-dispute.ts";
import {
  isRefundCapable,
  type PaymentProvider,
  type ProviderRefundReasonCode,
} from "../../../../packages/application/financial/ports.ts";
import {
  type ProviderRefundRepository,
  requestProviderRefund,
} from "../../../../packages/application/financial/provider-refunds.ts";
import type { SessionRevocationStore } from "../../../../packages/application/identity/ports.ts";
import { isSessionRevocationReason } from "../../../../packages/application/identity/session-revocation-reasons.ts";
import {
  flagAbusiveRating,
  type RatingFlagPort,
} from "../../../../packages/application/reputation/index.ts";
import type { PanelSendResult } from "../../../../packages/application/support/live-chat.ts";
import { revokeOrderTrackingTokens } from "../../../../packages/application/tracking/revoke-tracking-token.ts";
import type { TrackingTokenRpcPort } from "../../../../packages/application/tracking/tracking-token-ports.ts";
import {
  isMonthKey,
  riyadhMonthKey,
  shiftMonth,
  type VisitCounterStore,
} from "../../../../packages/application/visits/visitor-counts.ts";
import { DEFAULT_SESSION_POLICY } from "../../../../packages/domain/tracking/session.ts";
import { createBroadcastAdminPort } from "../../../../packages/infrastructure/broadcast/broadcast-adapters.ts";
import type { Sql } from "../../../../packages/infrastructure/db/client.ts";
import { MINIAPP_SESSION_ABSOLUTE_TTL_SECONDS } from "../../../../packages/infrastructure/identity/miniapp-refresh.ts";
import type { ReadUrlSigner } from "../../../../packages/infrastructure/storage/signed-read.ts";
import {
  MAPLIBRE_SRI_UNSET,
  type MapPoint,
  type MapViewModel,
  maplibreScriptUrl,
  maplibreStylesheetUrl,
  type ResolvedMapStyle,
} from "../../../../packages/maps/index.ts";
import arDictionary from "../../../../packages/shared/i18n/ar.json" with { type: "json" };
import type { OrderId } from "../../../../packages/shared/kernel/index.ts";
import {
  type AdminUser,
  BROADCAST_BODY_LIMIT,
  type BroadcastAudienceChoice,
  type BroadcastFormState,
  type BroadcastPreview,
  bulkVerificationNotice,
  type CityGroupStatus,
  type CityOption,
  CONTACT_MESSAGE_LIMIT,
  type ContactOptions,
  contactNotice,
  documentReviewNotice,
  escapeHtml,
  renderAttendancePage,
  renderBreakGlassPage,
  renderBroadcastPage,
  renderCustomerDetailPage,
  renderCustomersPage,
  renderDisputesPage,
  renderDriverDetailPage,
  renderDriversPage,
  renderHeatmapPage,
  renderLiveMapPage,
  renderLiveOrdersPage,
  renderLoginPage,
  renderMessagesPage,
  renderOverviewPage,
  renderPaymentsPage,
  renderRatingsPage,
  renderRecoveryPage,
  renderReferralsPage,
  renderSettingsPage,
  renderShell,
  renderVisitorsPage,
  verificationNotice,
} from "../../../admin-dashboard/src/index.ts";
import { renderMapPanel } from "../../../admin-dashboard/src/map.ts";
import {
  type AdminAuthPort,
  type AdminCodeSender,
  classifyAuth,
  generateLoginCode,
  generateSessionToken,
  loginCodeMessage,
  sha256Hex,
} from "../admin/auth.ts";
import {
  type AdminBreakGlassPort,
  BREAK_GLASS_INVALID_CREDENTIALS,
  createAdminBreakGlassPort,
} from "../admin/break-glass.ts";
import {
  CUSTOMER_ORDERS_LIMIT,
  CUSTOMER_RATINGS_LIMIT,
  CUSTOMER_STATUS_VALUES,
  CUSTOMER_TICKETS_LIMIT,
  CUSTOMERS_LIMIT,
  customerDetail,
  customersTotals,
  listCustomers,
} from "../admin/customer-queries.ts";
import {
  type AdminEnv,
  clearSessionCookie,
  createAdminGuard,
  formText,
  readSessionToken,
  requireCsrf,
  writeSessionCookie,
} from "../admin/guard.ts";
import {
  buildMessageCatalog,
  buildMessageGallery,
  GALLERY_AUDIENCES,
  type GalleryBot,
} from "../admin/message-gallery.ts";
import {
  ATTENDANCE_WINDOWS,
  adminBreakGlassCredential,
  adminOverviewReading,
  attendanceSummary,
  countPendingDrivers,
  DAY_WINDOW_HOURS,
  DISPUTES_LIMIT,
  DRIVER_TICKETS_LIMIT,
  DRIVERS_LIMIT,
  disputeTotals,
  driverDetail,
  EVENTS_LIMIT,
  HEATMAP_CELL_FALLBACK_DEGREES,
  HEATMAP_WINDOWS,
  healthIndicators,
  healthSignals,
  heatmap,
  isRecoveryDecisionReason,
  type LiveDriverStatusRow,
  LOW_RATING_FALLBACK,
  listAttendanceEvents,
  listBroadcastCampaigns,
  listCities,
  listDisputes,
  listDrivers,
  listLiveDriverStatuses,
  listLiveOrders,
  listPendingRecoveryRequests,
  listRatings,
  listSettings,
  logMiniAppSessionRevocation,
  numericSetting,
  openDriverDocument,
  orderRiderTelegram,
  RATINGS_LIMIT,
  ratingsTotals,
  readUserTelegramId,
  recentAudit,
  reviewAccountRecoveryRequest,
  reviewDriverDocument,
  setDriverVerification,
  setUserBlocked,
  stallSeconds,
  submitAccountRecoveryRequest,
  updateCityGroupIds,
  updateSetting,
  verifyPendingDrivers,
} from "../admin/queries.ts";
import {
  adminConvertToCredit,
  adminDecideCommission,
  adminPayCommissions,
  adminReassignAttribution,
  adminReassignRecruitment,
  adminSetMarketerStatus,
  listCommissionLedger,
  listMarketerRecruitments,
  listRecruitmentAudit,
  listReferralAttributions,
  listReferralMarketers,
  recruitmentStats,
} from "../admin/referral-queries.ts";
import { createAdminSecurityHeaders } from "../admin/security-headers.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { clientAddress, rateLimitRejection } from "../rate-limit/guard.ts";

/** مُرسِلُ معاينةِ معرضِ الرسائلِ — رمزا البوتينِ خلفَه لا في هذا الموجِّهِ. */
export interface MessagePreviewPort {
  readonly miniAppUrl: string | null;
  send(bot: GalleryBot, chatId: string, text: string, markup: unknown): Promise<void>;
}

/**
 * WR-50 (ADR 0312) — «فتح محادثة» من صفحاتِ السائقينَ والعملاء. `chatLink` يبني رابطَ بوتِ الدعمِ
 * للمستخدم، و`send` يرسلُ من المتصفّحِ عبرَ كونسولِ المحادثةِ نفسِه (صلاحيّةٌ وتدقيقٌ في القاعدة).
 * **وغيابُه إغلاقٌ لا تجاوُز**: الصفحاتُ بلا زرٍّ ولا نموذج، والإرسالُ يعودُ بـ`UNAVAILABLE`.
 */
export interface AdminSupportChatPort {
  readonly chatLink: (userId: string) => string | null;
  readonly send:
    | ((staffTelegramId: string, userId: string, text: string) => Promise<PanelSendResult>)
    | null;
}

export interface AdminUiDependencies {
  readonly sql: Sql;
  /**
   * WR-84 — الاستردادُ عندَ المزوّد من صفحةِ المدفوعات. **غيابُه إغلاقٌ**: لا يُعرَضُ
   * النموذج، والإرسالُ يردُّ ٥٠٣ — لا استردادَ محلّيٌّ يدّعي تحويلاً لم يحدث.
   */
  readonly providerRefunds?: {
    readonly repository: ProviderRefundRepository;
    readonly provider: PaymentProvider;
  };
  readonly auth: AdminAuthPort;
  /** قناة تسليم رمز الدخول: بوت السائق يراسل المسؤول في محادثته الخاصة. */
  readonly codeSender: AdminCodeSender;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
  /**
   * أصولُ الخريطة المسموحة في سياسة أمن المحتوى، مُشتقّةً من `resolveMapStyle`
   * (المرحلة ١٠). تُمرَّر ولا تُحسب هنا: هذا الموجّه لا يقرأ الضبط، وحسابُها هنا
   * كان سيصنع مصدرَ حقيقةٍ ثانياً لنمط الخريطة إلى جانب `packages/maps`.
   * الافتراض عند الغياب: لا أصلَ خارجيّاً — أضيقُ سياسةٍ ممكنة.
   */
  readonly mapOrigins?: readonly string[];
  /**
   * `WR-58` (ADR 0320): عدّاداتُ الزوّارِ (الموقعُ والبوتاتُ الثلاثة) — غيابُها يُظهِرُ
   * الصفحةَ بحالةِ «تعذّرت القراءة» لا خطأً.
   */
  readonly visitors?: VisitCounterStore;
  /**
   * نمطُ الخريطة مُحلَّلاً (`resolveMapStyle`). يُمرَّر ولا يُحسب — نفسُ حجّة
   * `mapOrigins`: هذا الموجّه لا يقرأ الضبط. الافتراضُ عند الغياب: غيرُ مُهيَّأ،
   * فيُعرض سببٌ مقروءٌ وتعمل الصفحةُ بجدولها كاملاً.
   */
  readonly mapStyle?: ResolvedMapStyle;
  /** بصمةُ سلامة نصّ MapLibre. الغيابُ يعني «لا تُصيَّر الخريطة» (ADR 0019). */
  readonly maplibreSri?: string | null;
  /**
   * منفذ البثّ الجماعي. الافتراضُ عند الغياب هو المنفذ الحقيقيّ على `sql` لا
   * تعطيلُ الصفحة: منفذٌ اختياريٌّ يُنسى في مُتصِلٍ واحد يعني صفحةَ بثٍّ تُعرض
   * ثم تسقط عند أوّل إرسال. الحقلُ للاستبدال في الاختبار لا للتشغيل بدونه.
   */
  readonly broadcast?: BroadcastAdminPort;
  /**
   * `ADM-MSG-01` — معرضُ الرسائلِ: إرسالُ عيّنةٍ إلى محادثةِ المسؤولِ **وحدَها** بالبوتِ
   * الذي يُرسِلُها في الواقعِ. والمُرسِلُ خامٌ لا ملفوفٌ بزرِّ الدخولِ، لأنَّ العيّنةَ تحملُ
   * لوحتَها النهائيّةَ كما تصلُ مستقبِلَها (بطاقةُ القروبِ بلا زرِّ «وَصْلة» ولو وصلَت خاصّةً).
   * **وغيابُهُ إغلاقٌ لا تجاوُزٌ**: الصفحةُ تُعرَضُ بلا زرِّ إرسالٍ، والإرسالُ يردُّ ٥٠٣.
   */
  readonly messagePreview?: MessagePreviewPort;
  /**
   * `F16-01` — منفذُ تعليمِ التقييمِ المسيءِ من صفحةِ التقييماتِ. **وغيابُهُ إغلاقٌ لا
   * تجاوُزٌ**: المسلكُ يردُّ ٥٠٣ ولا يُسجِّلُ تعليماً — أثرٌ بلا إنفاذٍ كذبٌ في السجلِّ
   * (نفسُ حجّةِ `revocation`). اختياريٌّ كي لا تُكسَرَ موصِّلاتُ الاختبارِ التي لا تمسُّهُ،
   * والثقبُ محروسٌ باختبارٍ يُثبِتُ الردَّ ٥٠٣ عندَ الغيابِ.
   */
  readonly ratingFlags?: RatingFlagPort;
  /**
   * مخزنُ إبطالِ الجلساتِ (`SEC-18-ب`) — بهِ يُنفَذُ إبطالُ جلساتِ Mini App من
   * اللوحةِ. **وغيابُهُ إغلاقٌ لا تجاوُزٌ**: المسلكُ يردُّ ٥٠٣ ولا يُسجِّلُ قراراً،
   * إذ أثرٌ بلا إنفاذٍ كذبٌ في السجلِّ — وهو عينُ ما يُغلِقُهُ هذا البندُ.
   * واختياريٌّ لا إلزاميٌّ كي لا تُكسَرَ عشرةُ مُتصِلي اختبارٍ لا تمسُّ هذا المسلكَ،
   * **والثقبُ محروسٌ لا مأمولٌ**: اختبارٌ يُثبِتُ الردَّ ٥٠٣ عندَ الغيابِ.
   */
  readonly revocation?: SessionRevocationStore;
  /**
   * `F16-03` — منفذُ رموزِ التتبُّعِ لقطعِ روابطِ طلبٍ منَ اللوحةِ بطلبِ دعمٍ.
   * **وغيابُهُ إغلاقٌ لا تجاوُزٌ**: المسلكُ يردُّ ٥٠٣ ولا يُسجِّلُ إلغاءً
   * (نفسُ حجّةِ `revocation`). اختياريٌّ كي لا تُكسَرَ مُتصِلاتُ الاختبارِ،
   * والثقبُ محروسٌ باختبارٍ يُثبِتُ الردَّ ٥٠٣ عندَ الغيابِ.
   */
  readonly trackingTokens?: TrackingTokenRpcPort;
  /**
   * `F16-02` — منفذُ الإقفالِ الإداريِّ للتذكرةِ (`closeDispute` فوقَ
   * `resolve_support_ticket` بدورِ `reject`). **وغيابُهُ إغلاقٌ لا تجاوُزٌ**:
   * المسلكُ يردُّ ٥٠٣ ولا يُسجِّلُ قراراً — أثرٌ بلا إنفاذٍ كذبٌ في السجلِّ
   * (نفسُ حجّةِ `revocation`). اختياريٌّ كي لا تُكسَرَ مُتصِلاتُ الاختبارِ،
   * والثقبُ محروسٌ باختبارٍ يُثبِتُ الردَّ ٥٠٣ عندَ الغيابِ.
   */
  readonly disputeResolutions?: SupportResolutionPort;
  /**
   * `SEC-21` · `ADR 0176` — مفتاحُ تشفيرِ أسرارِ TOTP للبابِ الموازي من
   * البيئةِ (`ADMIN_BREAK_GLASS_TOTP_KEY`). يُمرَّرُ ولا يُقرأُ ههنا (هذا
   * الموجِّهُ لا يقرأُ الضبطَ — كسائرِ حقولِ هذه الواجهةِ). غيابُهُ (`null`)
   * يُعطِّلُ تسجيلَ البابِ ودخولَهُ بردٍّ موحَّدٍ لا بإسقاطِ الخدمةِ، ويُسجَّلُ
   * أثرُهُ في السجلِّ المهيكلِ.
   */
  readonly breakGlassTotpKey?: string | null;
  /**
   * منفذُ البابِ الموازي — للاستبدالِ في الاختبارِ. الافتراضُ عندَ الغيابِ هو
   * المنفذُ الحقيقيُّ على `sql` والمفتاحِ المُمرَّرِ أعلاهِ.
   */
  readonly breakGlass?: AdminBreakGlassPort;
  /** WR-50 — «فتح محادثة» ونموذجُ الإرسال. */
  readonly supportChat?: AdminSupportChatPort;
  /**
   * حاصرُ دخولِ البابِ الموازي قبلَ المصادقةِ (`SEC-21` · ADR 0176). الاسمُ
   * المجهولُ لا صفَّ لهُ في القاعدةِ فلا يلمسُهُ إقفالُ القاعدةِ — فالهمْرُ عليه
   * لا يَحدُّهُ إلّا هذا العدّادُ في الذاكرةِ. يُمرَّرُ ولا يُبنى ههنا (الموجِّهُ لا
   * يقرأُ سِجلَّ السياسةِ)، والغيابُ تدهورٌ مُعلَنٌ لا صمتٌ: نقطةُ التركيبِ
   * تُسجِّلُ الحدَّ في `rate-limit/policy.ts` — **مصدرِ الحقيقةِ الواحدِ** —
   * وتُركِّبُهُ في موضعَي التشغيلِ كليهما.
   */
  readonly limits?: { readonly breakGlassLoginPerAddress: RateLimiter };
  /**
   * مُوقِّعُ روابطِ القراءةِ للوثائقِ — يُمرَّرُ ولا يُبنى ههنا. غيابُهُ يُغلقُ
   * مسلكَ عرضِ الوثيقةِ بـ٥٠٣ لا نجاحٍ صامتٍ.
   */
  readonly readSigner?: ReadUrlSigner;
}

/** الافتراضُ حين لا سائقَ مرئيّاً: مركزُ الجزيرة تقريباً بتكبيرٍ واسع. */
const FALLBACK_CENTER = { lat: 24.7136, lng: 46.6753 } as const;
const FLEET_ZOOM = 11;

/**
 * نموذجُ عرضِ الأسطول. الدبابيسُ سائقون فقط: إضافةُ نقاطِ الانطلاق والمقاصد كانت
 * ستُثلّث عددَ الدبابيس على شاشةٍ غرضُها «أين سائقي»، وتخفي بينها من يحتاج نظراً.
 *
 * و`fitToPoints` مُفعَّلة والمركزُ احتياطيٌّ فقط: مركزٌ ثابتٌ في مدينةٍ واحدة كان
 * سيُظهر خريطةً فارغةً لمشغّلٍ يُرشّح مدينةً أخرى.
 */
function fleetViewModel(rows: readonly LiveDriverStatusRow[]): MapViewModel {
  const points: MapPoint[] = rows.map((row) => ({
    id: row.driverId,
    position: { lat: row.lat, lng: row.lng },
    label: row.driverName ?? row.driverId,
    type: "driver",
  }));
  const first = points[0];
  return {
    center: first === undefined ? FALLBACK_CENTER : first.position,
    zoom: FLEET_ZOOM,
    points,
    /**
     * فارغةٌ بقرارٍ لا بنقصٍ — ADR 0025. المُصيِّرُ يرسم الخطوطَ فعلاً، فالإغراءُ
     * أن تُملأ بأثرِ إصلاحاتِ السائق. لكنّ المرحلة ١٦ قاست ذلك: طولُ الأثرِ
     * الخام يخطئ −٨.٧٪ إلى −٩.٥٪ لأن الإصلاحاتَ المتباعدةَ تقطع المنحنيات،
     * ومطابقتُه بـ`/match` تخطئ +١٣.٦٪ عند تشويشِ ٢٠م وحدَه. وخطٌّ يُرسَم فوق
     * خريطةِ طرقٍ يُقرأ كدعوى «هذا ما سلكه السائق» — وهي دعوى لا تحملها البيانات.
     * ولا يوجد في هذا الإصدار مخزنُ أثرٍ أصلاً: `drivers.last_location` نقطةٌ
     * واحدةٌ تُحدَّث في موضعها. فالخريطةُ تعرض أين هو، لا أين كان.
     */
    polylines: [],
    fitToPoints: true,
  };
}

const AUDIT_PREVIEW_LIMIT = 12;
const DEFAULT_HEATMAP_HOURS = 6;
const SEE_OTHER = 303;
const HTML_UNPROCESSABLE = 422;
const SERVER_ERROR = 500;
const SERVICE_UNAVAILABLE = 503;
const FORBIDDEN = 403;
const TELEGRAM_ID_PATTERN = /^[0-9]{5,20}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** WR-84 — مفرداتُ سببِ الاسترداد (Tap نفسُها) كما يقيّدُها `provider_refunds.reason_code`. */
const PROVIDER_REFUND_REASONS: ReadonlySet<string> = new Set([
  "requested_by_customer",
  "duplicate",
  "fraudulent",
]);

/** نتيجةُ الاسترداد في الرابط رمزٌ لا نصٌّ حرّ: ما لا يطابقُ النمطَ لا يُعرَض. */
function refundNoticeParam(value: string | undefined): string | null {
  if (value === undefined) return null;
  return /^[A-Za-z0-9_]{1,80}$/.test(value) ? value : null;
}

/**
 * WR-56 — العودةُ بعدَ فعلٍ إداريٍّ إلى مسارٍ داخلَ `/admin/` وحدَه. كانت قيمةُ `back` من النموذجِ
 * تُمرَّرُ إلى `redirect` كما هي، فقيمةٌ مثلُ `//host` أو `https://host` تُخرجُ المسؤولَ من اللوحة.
 */
export function adminBackPath(value: string | null, fallback = "/admin/drivers"): string {
  if (value === null) return fallback;
  return /^\/admin(\/[A-Za-z0-9\-_/]*)?(\?[A-Za-z0-9\-_=&%.]*)?$/.test(value) &&
    !value.includes("//")
    ? value
    : fallback;
}
const NOT_FOUND = 404;
const CODE_PATTERN = /^[0-9]{6}$/;
const MIN_BIGINT = -(2n ** 63n);
const MAX_BIGINT = 2n ** 63n - 1n;

/** رسائل الرفض موحَّدة عمداً: من يجرّب معرّفات لا يعرف أيّها موجود. */
const GENERIC_LOGIN_ERROR = "تعذّر إرسال الرمز. تأكّد من المعرّف، أو راجع صاحب النظام.";

/** نصوصُ رفضِ التسجيلِ للمسؤولِ (جلسةٌ مُوثَّقةٌ — صريحةٌ لا مكتومة). */
function enrollmentErrorText(code: string): string {
  if (code === "SESSION_NOT_FOUND") return "انتهت الجلسةُ — أعدِ الدخولَ ثم أعدِ المحاولةَ.";
  if (code === "NOT_ADMIN") return "هذه الصفحةُ لمسؤولٍ فحسبُ.";
  if (code === "INVALID_LOGIN_NAME")
    return "اسمُ الدخولِ حروفٌ لاتينيّةٌ صغيرةٌ وأرقامٌ وشرطاتٌ (3-64) بلا فراغاتٍ.";
  if (code === "LOGIN_NAME_TAKEN") return "اسمُ الدخولِ محجوزٌ لمسؤولٍ آخر — اختر اسمًا آخر.";
  if (code === "TOTP_KEY_NOT_CONFIGURED")
    return "مفتاحُ تشفيرِ المصادقةِ غيرُ مضبوطٍ في البيئةِ (ADMIN_BREAK_GLASS_TOTP_KEY) — راجع صاحبَ النظام.";
  if (code === "EMPTY_CREDENTIAL") return "كلمةُ السرِّ والسرُّ لا يكونانِ فارغَينِ.";
  return `تعذّر إتمامُ التسجيلِ (${code}). راجع السجلَّ ثم أعد المحاولة.`;
}

function cityParam(value: string | undefined): string | null {
  return value === undefined || value === "" || value === "all" ? null : value;
}

/**
 * `WR-42` — رسالةُ نتيجةِ التدخّلِ الإداريِّ تعودُ من مسارِ التدخّلِ في
 * معامِلَي استعلامٍ (`flash`/`flash_kind`) فتُعرض مرةً واحدةً أعلى الصفحةِ
 * عبرَ آليةِ الإشعارِ الموجودةِ في الهيكلِ، لا بصفٍّ جديدٍ في كلِّ صفحةٍ.
 */
function flashNotice(c: Context<AdminEnv>): { kind: "ok" | "error"; text: string } | undefined {
  const text = (c.req.query("flash") ?? "").trim().slice(0, 300);
  if (text === "") return undefined;
  return { kind: c.req.query("flash_kind") === "error" ? "error" : "ok", text };
}

function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * بوليانٌ من نموذج، وما لا يُفهم يُردّ لا يُحمَل على false.
 *
 * العطب الذي أوجب هذه الدالّة: كان المسار يكتب `formText(form,"blocked") === "1"`
 * بينما صفحة السائقين تُرسل "true"/"false" — فزرّ «حظر» في اللوحة لم يكن يحظر
 * أحداً قطّ: يُنادي الدالّة الذرّية بـ false فتُجيب ok وتُكتب في سجلّ التدقيق، وتُعاد
 * الصفحة بلا رسالة خطأ، ويبقى المستخدم غير محظور. واختبار التكامل لم يمسكه لأنه
 * يُرسل "1" مباشرة لا ما يُرسله الزرّ فعلاً.
 *
 * والردّ لا الحمل على false هو أصل الإصلاح: مقارنةٌ صامتة تجعل أي تغيير في قيمة
 * النموذج عطلاً بلا أثر مرئي، والردّ بـ 422 يجعله مرئيّاً في أوّل نقرة.
 */
function formBoolean(form: FormData, key: string): boolean | null {
  const raw = formText(form, key);
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return null;
}

function optionalQuery(value: string | undefined): string | null {
  return value === undefined || value.trim() === "" ? null : value.trim();
}

function toCityOptions(
  cities: readonly { id: string; code: string; nameAr: string }[],
): readonly CityOption[] {
  return cities.map((city) => ({ id: city.id, code: city.code, nameAr: city.nameAr }));
}

function toCityGroupStatuses(
  cities: readonly {
    id: string;
    code: string;
    nameAr: string;
    isActive: boolean;
    supportGroupId: string | null;
    escalationGroupId: string | null;
    unsubscribedDriversGroupId: string | null;
    unsubscribedGroupLink: string | null;
  }[],
): readonly CityGroupStatus[] {
  return cities.map((city) => ({
    id: city.id,
    code: city.code,
    nameAr: city.nameAr,
    isActive: city.isActive,
    supportGroupId: city.supportGroupId,
    escalationGroupId: city.escalationGroupId,
    unsubscribedDriversGroupId: city.unsubscribedDriversGroupId,
    unsubscribedGroupLink: city.unsubscribedGroupLink,
  }));
}

/**
 * فارغٌ يعني «غير مضبوط»؛ وغير ذلك يُفحص كـ bigint لا Number كي لا تضيع دقة
 * معرّفات تيليجرام الكبيرة. الصفر ليس chat_id صالحاً، والسالب مقبول للقروبات.
 */
function groupIdFromForm(value: string | null): string | null {
  if (value === null || value.trim() === "") return null;
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const parsed = BigInt(trimmed);
  if (parsed === 0n || parsed < MIN_BIGINT || parsed > MAX_BIGINT) return null;
  return parsed.toString();
}

function groupIdsAreDistinct(values: readonly (string | null)[]): boolean {
  const present = values.filter((value): value is string => value !== null);
  return new Set(present).size === present.length;
}

/**
 * كل صفحة تُعيد جسمها فقط، والهيكل يُلبس هنا مرّة واحدة: عنوان الصفحة، والتنقّل،
 * ومن الداخل، ورمز CSRF — فلا تتفرّق ثماني نسخ من الترويسة تختلف يوماً.
 */
function withContact(contact: ContactOptions | undefined): { contact?: ContactOptions } {
  return contact === undefined ? {} : { contact };
}

function page(
  c: Context<AdminEnv>,
  title: string,
  activePath: string,
  body: string,
  freshness?: { readonly observedAt: Date; readonly staleAfterSeconds: number },
  notice?: { readonly kind: "ok" | "error"; readonly text: string },
): Response {
  const admin = c.get("admin");
  const user: AdminUser = {
    userId: admin.userId,
    cityId: admin.cityId,
    telegramId: admin.telegramId,
    fullName: admin.fullName,
  };
  return c.html(
    renderShell({
      title,
      activePath,
      user,
      csrfToken: c.get("csrfToken"),
      cspNonce: c.get("cspNonce"),
      body,
      ...(freshness === undefined ? {} : { freshness }),
      ...(notice === undefined ? {} : { notice }),
    }),
  );
}

/**
 * عتبةُ قِدَمِ القراءةِ في الصفحاتِ التشغيلية (UI-6 / PR 9 · ADR 0240). كانت هذه
 * دوريّةَ إعادةِ تحميلٍ بمؤقّتٍ في المتصفّح؛ والمصدرُ الكانونيُّ §9 يحظرُ الاستقصاء.
 * صارت عتبةً يُعلَنُ بعدَها أنَّ القراءةَ قديمةٌ مع رابطِ تحديثٍ يدويّ. الطلباتُ
 * الحيّةُ أقصرُ لأنها الشاشةُ التي رُئي فيها طلبٌ ملغىً معروضاً كأنه يبحثُ عن سائق.
 */
const LIVE_STALE_SECONDS = 20;
const OVERVIEW_STALE_SECONDS = 60;
const RECOVERY_STALE_SECONDS = 60;

const VERIFICATION_VALUES = new Set(["pending", "verified", "rejected", "suspended"]);
const CUSTOMER_STATUS_SET: ReadonlySet<string> = new Set(CUSTOMER_STATUS_VALUES);
/** WR-49: «تقييمٌ منخفض» = متوسّطُ السائقينَ للعميلِ دونَ هذا الحدّ. */
const CUSTOMER_LOW_RATING_BELOW = 3.5;
/** PD-042: القراراتُ الثلاثةُ التي تقبلُها `admin_review_driver_document` لا غير. */
const DOCUMENT_DECISIONS = new Set(["accepted", "rejected", "incomplete"]);
/** رموزُ نتيجةِ المراجعةِ التي تُعرَضُ للمسؤولِ — ما سواها يُعرَضُ «تعذّر». */
const REVIEW_NOTICE_CODES = new Set([
  "ok",
  "NOT_ADMIN",
  "NOT_DOCUMENT_REVIEWER",
  "INVALID_DECISION",
  "NOTE_REQUIRED",
  "NOTE_TOO_LONG",
  "DOCUMENT_NOT_FOUND",
  "NOT_UNDER_REVIEW",
  "EXPIRY_REQUIRED",
  "DOCUMENT_EXPIRED",
]);
const TICKET_STATUS_VALUES = new Set(["open", "claimed", "resolved", "rejected"]);
const DIRECTION_VALUES = new Set(["rider_to_driver", "driver_to_rider"]);

function oneOf(value: string | undefined, allowed: ReadonlySet<string>): string | null {
  return value !== undefined && allowed.has(value) ? value : null;
}

/**
 * حقلُ اختيارٍ غائبٌ يعني «الافتراضيّ» لا «قيمةٌ فاسدة»: الصفحةُ المعروضة تُرسل كلَّ
 * قوائمها دائماً، لكنّ ردَّ نموذجٍ كاملٍ بـ`INVALID_BROADCAST_FORM` لمجرّد أنّ
 * حقلاً اختيارياً لم يُرسَل يُحوّل غيابَ تضييقٍ إلى فشلٍ صامتٍ بلا سبب مقروء. أمّا
 * القيمةُ المكتوبةُ غيرُ المعروفة فتُردّ كما كانت — تلك محاولةُ تمريرِ ما لا يُعرَف.
 */
function oneOfOrDefault(
  value: string | null,
  allowed: ReadonlySet<string>,
  fallback: string,
): string | null {
  if (value === null || value.trim() === "") return fallback;
  return allowed.has(value) ? value : null;
}

const BROADCAST_AUDIENCES = new Set(["drivers", "riders"]);
const BROADCAST_AVAILABILITY = new Set(["any", "available", "unavailable"]);
const BROADCAST_ACTIVITY = new Set(["any", "ordered_recently", "never_ordered"]);
const BROADCAST_LANGUAGES = new Set(["ar", "en", "ur"]);
const BROADCAST_VERIFICATION = VERIFICATION_VALUES;
const BROADCAST_SUBSCRIPTION = new Set(["none", "trialing", "active"]);

/**
 * إزاحةُ وقتِ العرض ثابتةٌ: المملكة بلا توقيتٍ صيفيّ، فـ`+03:00` صحيحةٌ طولَ السنة.
 * وقراءةُ `datetime-local` بـ`new Date()` وحدَها كانت ستُفسَّر بتوقيتِ الخادم — أي
 * UTC في الإنتاج — فيتأخّر بثٌّ جُدوِل للعاشرة صباحاً ثلاثَ ساعات بلا أن يشتكي أحد.
 */
function broadcastSendAfter(raw: string | null): { ok: true; value: Date | null } | { ok: false } {
  if (raw === null || raw.trim() === "") return { ok: true, value: null };
  const trimmed = raw.trim();
  // متصفّحاتٌ تُرسل دقائقَ فقط وأخرى تلحق الثواني: تُقبَل الصيغتان وما سواهما يُردّ.
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed) ? `${trimmed}:00` : trimmed;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(normalized)) return { ok: false };
  const parsed = new Date(`${normalized}+03:00`);
  if (Number.isNaN(parsed.getTime())) return { ok: false };
  return { ok: true, value: parsed };
}

/** قيمُ صناديق الاختيار المسموحة فقط: ما لا يُعرَف يُطرح لا يُمرَّر إلى القاعدة. */
function broadcastChoices(form: FormData, key: string, allowed: ReadonlySet<string>): string[] {
  return form
    .getAll(key)
    .filter((value): value is string => typeof value === "string" && allowed.has(value));
}

/**
 * المرشّحات تُبنى بحسب الجمهور: مرشّحُ توثيقٍ في بثٍّ للركّاب ليس تضييقاً بل تشويشٌ
 * في سجلّ التدقيق، ومن يراجع بعد شهر يقرأ شرطاً لم يُطبَّق قطّ.
 */
function broadcastFiltersOf(state: BroadcastFormState): BroadcastFilters {
  const filters: {
    languages?: readonly string[];
    verification?: readonly string[];
    subscription?: readonly string[];
    availability?: "any" | "available" | "unavailable";
    activity?: "any" | "ordered_recently" | "never_ordered";
  } = {};
  if (state.languages.length > 0) filters.languages = state.languages;
  if (state.audience === "drivers") {
    if (state.verification.length > 0) filters.verification = state.verification;
    if (state.subscription.length > 0) filters.subscription = state.subscription;
    if (state.availability === "available" || state.availability === "unavailable") {
      filters.availability = state.availability;
    }
  } else if (state.activity === "ordered_recently" || state.activity === "never_ordered") {
    filters.activity = state.activity;
  }
  return filters;
}

const EMPTY_BROADCAST_FORM: BroadcastFormState = {
  audience: "drivers",
  cityId: null,
  languages: [],
  verification: [],
  subscription: [],
  availability: "any",
  activity: "any",
  body: "",
  linkLabel: "",
  linkUrl: "",
  silent: false,
  sendAfter: "",
};

/** رسائلُ رفضِ القاعدة بالعربية: رمزٌ لاتينيٌّ في شاشةِ مشغّلٍ لا يُقرأ فعلاً. */
const BROADCAST_ERRORS: Readonly<Record<string, string>> = {
  NOT_ADMIN: "هذا الحساب ليس مسؤولاً، أو محظور.",
  EMPTY_AUDIENCE: "لا مستقبِل واحد يطابق هذه المرشّحات — لم تُنشأ حملة.",
  EMPTY_BODY: "نصّ الرسالة مطلوب.",
  BODY_TOO_LONG: "نصّ الرسالة أطول من الحدّ المسموح.",
  // الأسماء هنا هي حرفياً ما تُرجعه دوالّ القاعدة. اختلافُ حرفٍ يُنتج رسالةً
  // عامّةً بشفرةٍ إنجليزية في وجه المسؤول بدل سببٍ يفهمه ويُصلحه.
  INCOMPLETE_LINK: "الزرّ يحتاج نصّاً ورابطاً معاً، أو لا شيء منهما.",
  INVALID_LINK_URL: "رابط الزرّ يجب أن يبدأ بـ https.",
  INVALID_AUDIENCE: "الجمهور غير معروف.",
  CITY_NOT_FOUND: "المدينة غير موجودة.",
  BATCH_NOT_FOUND: "لا حملة بهذا المعرّف.",
  BROADCAST_BATCH_SETTING_MISSING: "إعداد حجم دفعة البثّ غير مضبوط لهذه المدينة.",
  BROADCAST_ATTEMPTS_SETTING_MISSING: "إعداد حدّ محاولات البثّ غير مضبوط لهذه المدينة.",
};

function broadcastError(code: string): string {
  return BROADCAST_ERRORS[code] ?? `تعذّر إتمام الطلب (${code}).`;
}

export function createAdminUiRoutes(deps: AdminUiDependencies): Hono<AdminEnv> {
  const contactFor = (c: Context<AdminEnv>): ContactOptions | undefined => {
    const chat = deps.supportChat;
    if (chat === undefined) return undefined;
    const telegramId = c.get("admin").telegramId;
    return {
      chatLink: chat.chatLink,
      canSend: chat.send !== null && typeof telegramId === "string" && telegramId !== "",
    };
  };
  const chatNoticeOf = (c: Context<AdminEnv>) => {
    const code = c.req.query("chat");
    return code === undefined ? undefined : contactNotice(code);
  };
  const app = new Hono<AdminEnv>();
  const log = deps.log ?? ((): void => undefined);
  const broadcast = deps.broadcast ?? createBroadcastAdminPort(deps.sql);
  const breakGlass =
    deps.breakGlass ??
    createAdminBreakGlassPort(deps.sql, {
      totpKey: deps.breakGlassTotpKey ?? null,
      issuer: "WASLA",
    });

  // قبل كل مسار، ومنها /login: الدخول هو الصفحة التي تُرسَل فيها كلمةُ المرور
  // الوقتية، فإخراجُها من السياسة كان سيترك أضعفَ صفحةٍ بلا حماية.
  app.use("*", createAdminSecurityHeaders({ mapOrigins: deps.mapOrigins ?? [] }));

  // -------------------------------------------------------------------------
  // الدخول — خارج الحارس، وإلا استحال الدخول أصلاً
  // -------------------------------------------------------------------------

  app.get("/login", (c) => {
    // بابُ النجاةِ (`SEC-21`): وصلٌ صريحٌ لا رابطٌ مُكتومٌ — من لا يعرفُ أنَّ
    // للبابِ وجودًا لا يُقايضُ صبرَهُ على تجريبِه، ومن يعرفُهُ يصلُهُ بأقصرِ طريقٌ.
    if (c.req.query("break") === "1") {
      return c.html(renderLoginPage({ cspNonce: c.get("cspNonce"), step: "break-glass" }));
    }
    const notice = c.req.query("sent") === "1" ? "أُرسِل الرمز إلى محادثتك مع بوت السائق." : null;
    return c.html(
      renderLoginPage({
        cspNonce: c.get("cspNonce"),
        step: notice === null ? "identify" : "verify",
        ...(notice === null ? {} : { notice }),
        ...(c.req.query("tg") === undefined ? {} : { telegramId: String(c.req.query("tg")) }),
      }),
    );
  });

  app.post("/login/code", async (c) => {
    const form = await c.req.formData();
    const telegramId = formText(form, "telegram_id");

    if (telegramId === null || !TELEGRAM_ID_PATTERN.test(telegramId)) {
      return c.html(
        renderLoginPage({
          cspNonce: c.get("cspNonce"),
          step: "identify",
          error: "معرّف تلغرام يُكتب أرقاماً فقط.",
        }),
        HTML_UNPROCESSABLE,
      );
    }

    const code = generateLoginCode();
    const issued = await deps.auth.issueCode(telegramId, sha256Hex(code));

    const issueOutcome = classifyAuth(issued);
    if (issueOutcome.kind !== "ok") {
      // سطران مختلفان لا سطر واحد: عطل القاعدة يستدعي مشغّلاً، ورفض الأعمال لا.
      if (issueOutcome.kind === "db") {
        log("admin.login_code_issue_db_error", { detail: issueOutcome.reason });
      } else {
        log("admin.login_code_issue_rejected", { reason: issueOutcome.reason });
      }
      return c.html(
        renderLoginPage({
          cspNonce: c.get("cspNonce"),
          step: "identify",
          telegramId,
          error: GENERIC_LOGIN_ERROR,
        }),
        HTML_UNPROCESSABLE,
      );
    }

    // الرمز أُصدِر في القاعدة قبل إرساله: لو فشل التسليم يبقى الحساب سليماً وتُعاد المحاولة
    const delivered = await deps.codeSender.send(
      issueOutcome.value.telegramId,
      loginCodeMessage(code),
    );
    if (!delivered) {
      // مميَّز عمداً عن عطل القاعدة: الرمز صدر بنجاح، والعطل في التسليم وحده.
      log("admin.login_code_delivery_failed", { stage: "telegram_delivery" });
      return c.html(
        renderLoginPage({
          cspNonce: c.get("cspNonce"),
          step: "identify",
          telegramId,
          error: "تعذّر تسليم الرمز على تلغرام. ابدأ محادثة مع بوت السائق ثم أعِد المحاولة.",
        }),
        HTML_UNPROCESSABLE,
      );
    }

    return c.redirect(`/admin/login?sent=1&tg=${encodeURIComponent(telegramId)}`, SEE_OTHER);
  });

  app.post("/login/verify", async (c) => {
    const form = await c.req.formData();
    const telegramId = formText(form, "telegram_id");
    const code = formText(form, "code");

    if (telegramId === null || code === null || !CODE_PATTERN.test(code)) {
      return c.html(
        renderLoginPage({
          cspNonce: c.get("cspNonce"),
          step: "verify",
          ...(telegramId === null ? {} : { telegramId }),
          error: "الرمز ستّ خانات رقمية.",
        }),
        HTML_UNPROCESSABLE,
      );
    }

    const consumed = await deps.auth.consumeCode(telegramId, sha256Hex(code));
    const consumeOutcome = classifyAuth(consumed);
    if (consumeOutcome.kind !== "ok") {
      if (consumeOutcome.kind === "db") {
        log("admin.login_code_consume_db_error", {
          detail: consumeOutcome.reason,
        });
      } else {
        log("admin.login_code_consume_rejected", { reason: consumeOutcome.reason });
      }
      return c.html(
        renderLoginPage({
          cspNonce: c.get("cspNonce"),
          step: "verify",
          telegramId,
          error: "رمز غير صحيح أو منتهٍ. اطلب رمزاً جديداً.",
        }),
        HTML_UNPROCESSABLE,
      );
    }

    const token = generateSessionToken();
    const opened = await deps.auth.openSession(
      consumeOutcome.value.userId,
      sha256Hex(token),
      c.req.header("user-agent") ?? null,
    );
    const openOutcome = classifyAuth(opened);
    if (openOutcome.kind !== "ok") {
      if (openOutcome.kind === "db") {
        log("admin.session_open_db_error", { detail: openOutcome.reason });
      } else {
        log("admin.session_open_rejected", { reason: openOutcome.reason });
      }
      return c.html(
        renderLoginPage({
          cspNonce: c.get("cspNonce"),
          step: "verify",
          telegramId,
          error: GENERIC_LOGIN_ERROR,
        }),
        HTML_UNPROCESSABLE,
      );
    }

    writeSessionCookie(c, token);
    return c.redirect("/admin", SEE_OTHER);
  });

  // بابُ النجاةِ (`SEC-21` · ADR 0176): دخولُ المسؤولِ بديلًا عن تلغرام وقتَ
  // عطبِه. الردُّ على كلِّ فشلٍ واحدٌ ونصُّهُ واحدٌ (رفضٌ عامٌّ موحَّدٌ) — لا
  // فرقَ في الردِّ بينَ اسمٍ مجهولٍ وكلمةِ سرٍّ خاطئةٍ ورمزٍ مُستهلَكٍ.
  app.post("/login/break-glass", async (c) => {
    // الحدُّ قبلَ قراءةِ الجسمِ وقبلَ scrypt (`SEC-21`): الاسمُ المجهولُ لا صفَّ
    // لهُ في القاعدةِ فلا يلمسُهُ إقفالُها — فبلا هذا العدّادِ يبقى همْرُهُ بلا
    // حصرٍ. والنداءُ يقرأُ العنوانَ المُنتحَلَ من الوسيطِ بوصفِهِ مفتاحَ عدٍّ لا
    // هويّةً (`ADR 0139`). والغيابُ تدهورٌ مُعلَنٌ في السِجلِّ لا صمتٌ.
    const exceeded = rateLimitRejection(
      c,
      await deps.limits?.breakGlassLoginPerAddress.hit(
        `admin-break-glass:${clientAddress(c.req.header("x-forwarded-for"))}`,
      ),
    );
    if (exceeded !== null) return exceeded;

    const form = await c.req.formData();
    const loginName = formText(form, "login_name");
    const password = formText(form, "password");
    const totpCode = formText(form, "totp_code");

    const invalid =
      loginName === null || password === null || totpCode === null || !CODE_PATTERN.test(totpCode);
    if (invalid) {
      return c.html(
        renderLoginPage({
          cspNonce: c.get("cspNonce"),
          step: "break-glass",
          error: "الاسمُ وكلمةُ السرِّ ورمزُ المصادقةِ (ستُّ خاناتٍ) كلُّها مطلوبة.",
        }),
        HTML_UNPROCESSABLE,
      );
    }

    const token = generateSessionToken();
    const result = await breakGlass.login(
      loginName,
      password,
      totpCode,
      sha256Hex(token),
      c.req.header("user-agent") ?? null,
    );
    let loginFailed: { port: string | null; reason: string | null } | null = null;
    if (!result.ok) {
      loginFailed = { port: String(result.error), reason: null };
    } else if (!result.value.ok) {
      loginFailed = { port: null, reason: result.value.error };
    }
    if (loginFailed !== null) {
      if (loginFailed.port !== null) {
        log("admin.break_glass_login_port_failure", { detail: loginFailed.port });
      } else if (loginFailed.reason === BREAK_GLASS_INVALID_CREDENTIALS) {
        // رفضٌ مقصودٌ بلا تفصيلٍ في الردِّ العامِّ؛ السجلُّ المهيكلُ هو موضعُ
        // التشخيصِ لا صفحةُ الدخولِ.
        log("admin.break_glass_login_rejected", {});
      } else {
        log("admin.break_glass_login_db_error", { reason: loginFailed.reason ?? "UNKNOWN" });
      }
      return c.html(
        renderLoginPage({
          cspNonce: c.get("cspNonce"),
          step: "break-glass",
          error: "اعتمادٌ غيرُ صحيحٍ أو مقفلٌ. أعدِ المحاولةَ بعدَ ربعِ ساعةٍ إن استمرَّ.",
        }),
        HTML_UNPROCESSABLE,
      );
    }

    writeSessionCookie(c, token);
    return c.redirect("/admin", SEE_OTHER);
  });

  // -------------------------------------------------------------------------
  // كل ما بعد هذا السطر يمرّ بالحارس
  // -------------------------------------------------------------------------

  app.use("*", createAdminGuard(deps.auth, "page", log));

  app.post("/logout", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;
    const token = readSessionToken(c);
    if (token !== null) await deps.auth.closeSession(sha256Hex(token));
    clearSessionCookie(c);
    return c.redirect("/admin/login", SEE_OTHER);
  });

  // -------------------------------------------------------------------------
  // البابُ الموازي (`SEC-21` · ADR 0176): تسجيلُ الاعتمادِ وتدويرُهُ وتعطيلُهُ
  // — من داخلِ جلسةِ مسؤولٍ فتحَها رمزُ القناةِ الأولى (تيليجرام) فحسبُ؛
  // الجلسةُ المفتوحةُ منَ البابِ نفسِهِ لا تُنشئُ بابًا موازيًا (يُرفضُ في
  // الدالّةِ الذرّيّةِ بشرطِ `origin = 'telegram_code'` لا في الواجهةِ وحدَها).
  // -------------------------------------------------------------------------

  app.get("/break-glass", async (c) => {
    const credential = await adminBreakGlassCredential(deps.sql, c.get("admin").userId);
    return c.html(
      renderShell({
        title: "بابُ النجاة",
        activePath: "/admin/break-glass",
        user: c.get("admin"),
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
        body: renderBreakGlassPage({
          csrfToken: c.get("csrfToken"),
          hasActiveCredential: credential?.isActive === true,
          loginName: credential?.loginName ?? null,
          ...(c.req.query("registered") === "1"
            ? { notice: "سُجِّلَ الاعتمادُ. اضبط تطبيقَ المصادقةِ من الرابطِ أعلاهُ قبلَ مغادرةِ الصفحةِ." }
            : {}),
        }),
      }),
    );
  });

  app.post("/break-glass", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;
    const form = await c.req.formData();
    const loginName = formText(form, "login_name");
    const password = formText(form, "password");

    if (
      loginName === null ||
      password === null ||
      !/^[a-z0-9_-]{3,64}$/.test(loginName) ||
      password.length < 12 ||
      password.length > 200
    ) {
      return c.html(
        renderShell({
          title: "بابُ النجاة",
          activePath: "/admin/break-glass",
          user: c.get("admin"),
          csrfToken: c.get("csrfToken"),
          cspNonce: c.get("cspNonce"),
          body: renderBreakGlassPage({
            csrfToken: c.get("csrfToken"),
            hasActiveCredential: false,
            loginName: null,
            error: "اسمُ الدخولِ حروفٌ لاتينيّةٌ صغيرةٌ وأرقامٌ وشرطاتٌ (3-64)، وكلمةُ السرِّ 12 محرفًا فأكثر.",
          }),
        }),
        HTML_UNPROCESSABLE,
      );
    }

    const token = readSessionToken(c);
    if (token === null) return c.redirect("/admin/login", SEE_OTHER);
    const result = await breakGlass.enroll(sha256Hex(token), loginName, password);

    const credential = await adminBreakGlassCredential(deps.sql, c.get("admin").userId);
    const enrollFailure = !result.ok
      ? { port: String(result.error) }
      : !result.value.ok
        ? { reason: result.value.error }
        : null;
    const pageError =
      enrollFailure === null
        ? undefined
        : "port" in enrollFailure
          ? `تعذّر إتمامُ التسجيلِ (${enrollFailure.port}). راجع السجلَّ ثم أعد المحاولة.`
          : enrollmentErrorText(enrollFailure.reason);

    if (pageError !== undefined) {
      log("admin.break_glass_enroll_failed", {
        reason:
          enrollFailure === null
            ? "UNKNOWN"
            : "port" in enrollFailure
              ? "PORT_FAILURE"
              : enrollFailure.reason,
      });
      return c.html(
        renderShell({
          title: "بابُ النجاة",
          activePath: "/admin/break-glass",
          user: c.get("admin"),
          csrfToken: c.get("csrfToken"),
          cspNonce: c.get("cspNonce"),
          body: renderBreakGlassPage({
            csrfToken: c.get("csrfToken"),
            hasActiveCredential: credential?.isActive === true,
            loginName: credential?.loginName ?? null,
            error: pageError,
          }),
        }),
        HTML_UNPROCESSABLE,
      );
    }

    // النجاحُ: الرابطُ يُعرضُ في الصفحةِ نفسِها (مرّةً واحدةً) لا في ترويسةِ
    // تحويلٍ تُبتلَعُ ولا في معاملِ رابطٍ يبقى في سجلِّ المتصفحِ.
    return c.html(
      renderShell({
        title: "بابُ النجاة",
        activePath: "/admin/break-glass",
        user: c.get("admin"),
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
        body: renderBreakGlassPage({
          csrfToken: c.get("csrfToken"),
          hasActiveCredential: true,
          loginName,
          ...(result.ok && result.value.ok ? { otpauthUri: result.value.value.otpauthUri } : {}),
          notice:
            "سُجِّلَ الاعتمادُ. اضبط تطبيقَ المصادقةِ من الرابطِ أدناهُ قبلَ مغادرةِ الصفحةِ — لن يُعرضَ مرةً أخرى.",
        }),
      }),
    );
  });

  app.post("/break-glass/disable", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;
    const token = readSessionToken(c);
    if (token === null) return c.redirect("/admin/login", SEE_OTHER);
    const result = await breakGlass.disable(sha256Hex(token));
    const disableFailure = !result.ok
      ? "PORT_FAILURE"
      : !result.value.ok
        ? result.value.error
        : null;
    if (disableFailure !== null) {
      log("admin.break_glass_disable_failed", { reason: disableFailure });
    }
    return c.redirect("/admin/break-glass", SEE_OTHER);
  });

  app.get("/", async (c) => {
    const stall = await stallSeconds(deps.sql, null);
    /**
     * لحظةُ الملاحظةِ **واحدةٌ للصفحةِ كلِّها** (`F7-08`): لو قُرئتِ الساعةُ في
     * موضِعَينِ لظهرَ عُمرٌ في الشريطِ وعُمرٌ آخرُ في الترويسةِ على شاشةٍ واحدةٍ.
     */
    const observedAt = new Date();
    const [reading, audit, signals] = await Promise.all([
      adminOverviewReading(deps.sql, DAY_WINDOW_HOURS, observedAt),
      recentAudit(deps.sql, AUDIT_PREVIEW_LIMIT),
      healthSignals(deps.sql, stall),
    ]);

    return page(
      c,
      "نظرة عامة",
      "/admin",
      renderOverviewPage({
        now: observedAt,
        counters: reading.counters,
        cities: reading.cities,
        recentAudit: audit,
        health: healthIndicators(signals),
        windowHours: DAY_WINDOW_HOURS,
        stamp: reading.stamp,
      }),
      { observedAt, staleAfterSeconds: OVERVIEW_STALE_SECONDS },
    );
  });

  app.get("/live-orders", async (c) => {
    const cityId = cityParam(c.req.query("city"));
    const [cities, rows, stall] = await Promise.all([
      listCities(deps.sql),
      listLiveOrders(deps.sql, cityId),
      stallSeconds(deps.sql, cityId),
    ]);
    const observedAt = new Date();
    return page(
      c,
      "الطلبات الحية",
      "/admin/live-orders",
      renderLiveOrdersPage({
        now: observedAt,
        csrfToken: c.get("csrfToken"),
        rows,
        cities: toCityOptions(cities),
        cityId,
        stallSeconds: stall,
      }),
      { observedAt, staleAfterSeconds: LIVE_STALE_SECONDS },
      flashNotice(c),
    );
  });

  /*
   * `F16-03` — قطعُ روابطِ تتبُّعِ طلبٍ منَ اللوحةِ بطلبِ دعمٍ: الإلغاءُ
   * **بالنيابةِ عن مُصدِرِها** — تلغرامُ صاحبِ الطلبِ يُقرأُ منَ القاعدةِ لا
   * منَ نموذجٍ، وملكيّةُ الإلغاءِ في القاعدةِ نفسِها (`revoke_order_tracking_tokens`
   * تُطابِقُ المالكَ في العبارةِ التي تكتبُ — القاعدةُ 0.5). زرُّ الراكبِ موصولٌ
   * منذُ §4.2 — وهذا مسارُ اللوحةِ بديلُهُ حينَ يطلبُ الدعمُ قطعَ رابطٍ وصلَ
   * من لا يُريدُهُ صاحبُهُ. والفعلُ واحدٌ: `revokeOrderTrackingTokens` نفسُها.
   */
  app.post("/live-orders/:id/revoke-tracking", async (c) => {
    if (deps.trackingTokens === undefined) {
      return c.text("TRACKING_REVOCATION_UNAVAILABLE", SERVICE_UNAVAILABLE);
    }
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const orderId = c.req.param("id");
    if (!UUID_PATTERN.test(orderId)) return c.text("INVALID_ORDER_ID", HTML_UNPROCESSABLE);

    const riderTelegram = await orderRiderTelegram(deps.sql, orderId);
    if (riderTelegram === null) {
      // لا وجودَ للطلبِ: لا يُميَّزَ عن «ليس لهُ روابطَ» عمداً — إعادةُ توجيهٍ.
      log("admin.tracking_revoke_rejected", { reason: "ORDER_NOT_FOUND" });
      return c.redirect("/admin/live-orders", SEE_OTHER);
    }

    const revoked = await revokeOrderTrackingTokens(
      { orderId: orderId as OrderId, telegramId: Number(riderTelegram) },
      { tokens: deps.trackingTokens },
    );
    if (!revoked.ok) {
      log("admin.tracking_revoke_failed", { error: revoked.error.reason });
      return c.text("TRACKING_REVOKE_FAILED", SERVER_ERROR);
    }
    log("admin.tracking_revoked", { orderId, count: revoked.value, onBehalfOf: riderTelegram });
    return c.redirect("/admin/live-orders", SEE_OTHER);
  });

  /*
   * `WR-42` — التدخّلُ الإداريُّ في طلبٍ حيٍّ: إلغاءٌ أو إنهاءٌ بيدِ المشرفِ
   * المسؤولِ بسببٍ مكتوبٍ. الحكمُ كلُّهُ في القاعدةِ (`admin_intervene_order`):
   * الذرّيّةُ، ورفضُ الطلبِ المنتهي، وإخطارُ الراكبِ والسائقِ، وسجلُّ الفاعلِ
   * والحالةِ قبلَ وبعد. والسببُ من نموذجٍ والفاعلُ من جلسةِ المسؤولِ لا من
   * النموذجِ — فلا يستطيعُ أحدٌ انتحالَ مشرفٍ. والمسارُ يعيدُ التوجيهَ برسالةِ
   * نتيجةٍ واحدةٍ لا يعيدُ صفحةَ خطأٍ خام.
   */
  app.post("/live-orders/:id/intervene", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const orderId = c.req.param("id");
    if (!UUID_PATTERN.test(orderId)) return c.text("INVALID_ORDER_ID", HTML_UNPROCESSABLE);

    const form = await c.req.formData();
    const action = formText(form, "action");
    const reason = formText(form, "reason") ?? "";
    if (action !== "cancel" && action !== "complete") {
      return c.redirect(
        `/admin/live-orders?flash=${encodeURIComponent("إجراء غير معروف.")}&flash_kind=error`,
        SEE_OTHER,
      );
    }
    if (reason.trim().length < 3) {
      return c.redirect(
        `/admin/live-orders?flash=${encodeURIComponent("سبب التدخّل مطلوب (3 محارف على الأقل).")}&flash_kind=error`,
        SEE_OTHER,
      );
    }

    const actorTelegramId = c.get("admin").telegramId;
    const rows = await deps.sql<{ result: { ok?: boolean; error?: string | null } }[]>`
      select admin_intervene_order(
        ${orderId}::uuid, ${actorTelegramId}::bigint, ${action}, ${reason}
      ) as result`;
    const outcome = rows[0]?.result;

    if (outcome === undefined || !outcome.ok) {
      const code = outcome?.error ?? "INTERVENTION_FAILED";
      log("admin.order_intervention_rejected", { orderId, action, code });
      const said =
        code === "ORDER_NOT_INTERVENABLE"
          ? "الطلب انتهى فعلًا — لا يُتدخّل في طلب خُتم."
          : code === "ORDER_NOT_COMPLETABLE"
            ? "لا يُنهى إداريًّا إلا طلبٌ بدأ فعلًا — طلبٌ لم يبدأ يُلغى ولا يُنهى."
            : code === "REASON_REQUIRED"
              ? "سبب التدخّل مطلوب."
              : code === "REASON_TOO_LONG"
                ? "سبب التدخّل طويل (الحد 500 محرف)."
                : `تعذّر التدخّل (${code}).`;
      return c.redirect(
        `/admin/live-orders?flash=${encodeURIComponent(said)}&flash_kind=error`,
        SEE_OTHER,
      );
    }

    log("admin.order_intervention", { orderId, action, actorTelegramId });
    const said =
      action === "cancel"
        ? "أُلغي الطلب إداريًّا وأُخطر الطرفان."
        : "أُنهيت الرحلة إداريًّا وأُخطر الطرفان.";
    return c.redirect(
      `/admin/live-orders?flash=${encodeURIComponent(said)}&flash_kind=ok`,
      SEE_OTHER,
    );
  });

  /**
   * خريطةُ العمليات. تُقرأ الحالاتُ من `listLiveDriverStatuses` وهو موضعُ الاشتقاق
   * الواحد الذي تقرأ منه لقطةُ SSE أيضاً — فلا تختلف الصفحةُ عن المجرى الحيّ.
   *
   * ولوحُ الخريطة يُصيَّر هنا لا في الصفحة: الـ`nonce` ورابطُ النصّ والبصمةُ كلُّها
   * من شأن البوابة، وقراءةُ الضبط من داخل صفحةِ عرضٍ كانت ستكسر حدَّ الطبقات
   * وتصنع مصدرَ حقيقةٍ ثانياً لنمط الخريطة.
   */
  app.get("/live-map", async (c) => {
    const cityId = cityParam(c.req.query("city"));
    const now = new Date();
    const [cities, rows] = await Promise.all([
      listCities(deps.sql),
      listLiveDriverStatuses(deps.sql, cityId, now.getTime()),
    ]);
    const style: ResolvedMapStyle = deps.mapStyle ?? {
      configured: false,
      reason: "لم يُضبَط مزوّدُ خريطة (MAP_PROVIDER)؛ الجدولُ أعلاه يعرض نفسَ البيانات.",
    };
    const mapPanel = renderMapPanel({
      title: "مواقع الأسطول",
      style,
      model: fleetViewModel(rows),
      nonce: c.get("cspNonce"),
      scriptUrl: maplibreScriptUrl(),
      stylesheetUrl: maplibreStylesheetUrl(),
      integrity: deps.maplibreSri ?? MAPLIBRE_SRI_UNSET,
    });
    return page(
      c,
      "خريطة العمليات",
      "/admin/live-map",
      renderLiveMapPage({
        now,
        rows,
        cities: toCityOptions(cities),
        cityId,
        mapPanel,
        staleAfterSeconds: DEFAULT_SESSION_POLICY.staleAfterSeconds,
        cspNonce: c.get("cspNonce"),
        sseUrl:
          cityId === null ? "/admin/api/live/drivers" : `/admin/api/live/drivers?city=${cityId}`,
      }),
    );
  });

  app.get("/drivers", async (c) => {
    const cityId = cityParam(c.req.query("city"));
    const verification = oneOf(c.req.query("verification"), VERIFICATION_VALUES);
    const query = optionalQuery(c.req.query("q"));
    const pendingCity = cityId !== null && UUID_PATTERN.test(cityId) ? cityId : null;
    const [cities, drivers, pendingCount] = await Promise.all([
      listCities(deps.sql),
      listDrivers(deps.sql, { cityId, verification, search: query, limit: DRIVERS_LIMIT }),
      countPendingDrivers(deps.sql, pendingCity),
    ]);
    const verifyParam = c.req.query("verify");
    const bulkParam = c.req.query("bulk");
    const verifyNotice =
      bulkParam !== undefined
        ? bulkVerificationNotice({
            code: bulkParam,
            verified: c.req.query("v"),
            incompleteDocuments: c.req.query("d"),
            failed: c.req.query("f"),
            remaining: c.req.query("r"),
          })
        : verifyParam === undefined
          ? undefined
          : verificationNotice(verifyParam);
    return page(
      c,
      "السائقون",
      "/admin/drivers",
      renderDriversPage({
        rows: drivers.rows,
        total: drivers.total,
        limit: DRIVERS_LIMIT,
        cities: toCityOptions(cities),
        filters: { cityId, verification, query },
        csrfToken: c.get("csrfToken"),
        pendingCount,
        ...withContact(contactFor(c)),
      }),
      undefined,
      verifyNotice,
    );
  });

  /**
   * مسار التفاصيل بعد مسار القائمة وليس قبله: `/drivers` حرفيٌ و`/drivers/:id`
   * متغير، وفحص صيغة UUID قبل مسّ القاعدة يمنع خطأ 22P02 من أن يصير 500 تقرأه
   * المشغّلة كعطل في اللوحة لا كرابط مكسور.
   */
  app.get("/drivers/:id", async (c) => {
    const driverId = c.req.param("id");
    if (!UUID_PATTERN.test(driverId)) {
      return c.text("معرّف سائق غير صالح.", HTML_UNPROCESSABLE);
    }

    const detail = await driverDetail(deps.sql, driverId);
    if (detail === null) {
      return c.text("لا سائق بهذا المعرّف.", NOT_FOUND);
    }

    const reviewParam = c.req.query("review");
    const reviewNotice =
      reviewParam === undefined
        ? undefined
        : documentReviewNotice(REVIEW_NOTICE_CODES.has(reviewParam) ? reviewParam : "UNKNOWN");
    const verifyParam = c.req.query("verify");
    const verifyNotice = verifyParam === undefined ? undefined : verificationNotice(verifyParam);

    return page(
      c,
      detail.profile.fullName ?? "سائق",
      "/admin/drivers",
      renderDriverDetailPage({
        now: new Date(),
        profile: detail.profile,
        orders: detail.orders,
        tickets: detail.tickets,
        documents: detail.documents,
        ticketsLimit: DRIVER_TICKETS_LIMIT,
        csrfToken: c.get("csrfToken"),
        ...withContact(contactFor(c)),
      }),
      undefined,
      reviewNotice ?? verifyNotice ?? chatNoticeOf(c),
    );
  });

  /**
   * WR-49 (أمرُ المالكِ 2026-11-11): لوحةُ العملاء — قراءةٌ محضة. والحظرُ منها يمرُّ
   * بالمسارِ العامِّ `/users/:id/blocked` نفسِه (دالّةٌ ذرّيّةٌ وسطرُ تدقيق).
   */
  app.get("/customers", async (c) => {
    const cityId = cityParam(c.req.query("city"));
    const status = oneOf(c.req.query("status"), CUSTOMER_STATUS_SET);
    const low = c.req.query("rating") === "low";
    const query = optionalQuery(c.req.query("q"));
    const [cities, customers, totals] = await Promise.all([
      listCities(deps.sql),
      listCustomers(deps.sql, {
        cityId,
        status,
        search: query,
        lowBelow: low ? CUSTOMER_LOW_RATING_BELOW : null,
        limit: CUSTOMERS_LIMIT,
      }),
      customersTotals(deps.sql, cityId),
    ]);
    return page(
      c,
      "العملاء",
      "/admin/customers",
      renderCustomersPage({
        rows: customers.rows,
        total: customers.total,
        limit: CUSTOMERS_LIMIT,
        cities: toCityOptions(cities),
        filters: { cityId, status, low, query },
        totals,
        lowBelow: CUSTOMER_LOW_RATING_BELOW,
        now: new Date(),
        ...withContact(contactFor(c)),
      }),
    );
  });

  app.get("/customers/:id", async (c) => {
    const riderId = c.req.param("id");
    if (!UUID_PATTERN.test(riderId)) {
      return c.text("معرّف عميل غير صالح.", HTML_UNPROCESSABLE);
    }
    const detail = await customerDetail(deps.sql, riderId);
    if (detail === null) {
      return c.text("لا عميل بهذا المعرّف.", NOT_FOUND);
    }
    return page(
      c,
      detail.profile.fullName ?? "عميل",
      "/admin/customers",
      renderCustomerDetailPage({
        ...detail,
        now: new Date(),
        csrfToken: c.get("csrfToken"),
        ordersLimit: CUSTOMER_ORDERS_LIMIT,
        ratingsLimit: CUSTOMER_RATINGS_LIMIT,
        ticketsLimit: CUSTOMER_TICKETS_LIMIT,
        ...withContact(contactFor(c)),
      }),
      undefined,
      chatNoticeOf(c),
    );
  });

  app.get("/drivers/:id/documents/:docType", async (c) => {
    const driverId = c.req.param("id");
    const docType = c.req.param("docType");
    if (!UUID_PATTERN.test(driverId)) {
      return c.text("معرّف سائق غير صالح.", HTML_UNPROCESSABLE);
    }

    const detail = await driverDetail(deps.sql, driverId);
    if (detail === null) {
      return c.text("لا سائق بهذا المعرّف.", NOT_FOUND);
    }

    if (deps.readSigner === undefined) {
      return c.text("عرضُ الوثائقِ غيرُ مُهيَّأٍ.", SERVICE_UNAVAILABLE);
    }

    // PD-042: المسارُ من البابِ المدقَّقِ وحدَه — منحُ المراجِعِ لمدينةِ الوثيقةِ وسطرُ
    // `admin.driver_document_viewed` قبلَ التوقيع. لا يُسجَّلُ المسارُ ولا الرابط.
    const opened = await openDriverDocument(deps.sql, c.get("admin").userId, driverId, docType);
    if (!opened.ok) {
      log("admin.driver_document_view_denied", { error: opened.error });
      if (opened.error === "DOCUMENT_NOT_FOUND") {
        return c.text("لا وثيقة بهذا النوع لهذا السائق.", NOT_FOUND);
      }
      return c.text("هذا الحساب لا يملك صلاحية مراجعة وثائق هذه المدينة.", FORBIDDEN);
    }

    // دقيقةٌ — الحدُّ الأدنى للمُوقِّع: الصورةُ تُحمَّلُ فورَ فتحِ الصفحة، وكلُّ إعادةِ فتحٍ
    // تمرُّ بالبابِ المدقَّقِ من جديد.
    const READ_TTL_SECONDS = 60;
    const result = await deps.readSigner.signRead({
      objectPath: opened.objectPath,
      ttlSeconds: READ_TTL_SECONDS,
    });
    if (!result.ok) {
      return c.text("تعذَّرَ توقيعُ رابطِ القراءةِ.", SERVICE_UNAVAILABLE);
    }

    const docLabel =
      // أسماءُ الوثائقِ بالعربيةِ في كودِ العقدِ غيرُ متاحٍ ههنا بلا استيرادٍ كاملٍ —
      // نُسخِّنُها من جدولٍ صغيرٍ يُغطّي الأنواعَ المعروفةَ.
      (
        {
          driving_license: "رخصة القيادة",
          medical_exam: "الفحص الطبي",
          criminal_record: "السجل الجنائي",
          vehicle_registration: "استمارة السيارة",
          insurance: "التأمين",
          periodic_inspection: "الفحص الدوري",
        } as const
      )[
        docType as keyof {
          driving_license: string;
          medical_exam: string;
          criminal_record: string;
          vehicle_registration: string;
          insurance: string;
          periodic_inspection: string;
        }
      ] ?? docType;

    // الصورةُ من مخزنِ الوثائق: يُسمَحُ بأصلِه في `img-src` لهذا الردِّ وحدَه.
    try {
      c.set("cspDocumentImageOrigin", new URL(result.value.readUrl).origin);
    } catch {
      // رابطٌ غيرُ قابلٍ للتحليلِ لا يوسِّعُ السياسة — الصورةُ تُحجَبُ ولا تُفتَحُ بابٌ.
    }

    const expiresInSeconds = Math.max(
      0,
      Math.floor((result.value.expiresAtEpochMs - Date.now()) / 1000),
    );

    return page(
      c,
      `${docLabel} — ${detail.profile.fullName ?? "سائق"}`,
      `/admin/drivers/${driverId}`,
      `<h1>${escapeHtml(docLabel)}</h1>
<p class="note"><a href="/admin/drivers/${escapeHtml(driverId)}">← عودة إلى السائق</a></p>
<div class="cards">
  <div class="card">
    <img src="${escapeHtml(result.value.readUrl)}" alt="${escapeHtml(docLabel)}" style="max-width:100%;height:auto;" />
    <p class="card-hint">ينتهي الرابط خلال ${expiresInSeconds} ثانية.</p>
  </div>
</div>`,
    );
  });

  app.get("/attendance", async (c) => {
    const cityId = cityParam(c.req.query("city"));
    const windowHours = positiveInt(c.req.query("hours"), DAY_WINDOW_HOURS);
    const query = optionalQuery(c.req.query("q"));
    const [cities, events, summary] = await Promise.all([
      listCities(deps.sql),
      listAttendanceEvents(deps.sql, cityId, windowHours, query, EVENTS_LIMIT),
      attendanceSummary(deps.sql, cityId, windowHours, query),
    ]);
    return page(
      c,
      "الحضور",
      "/admin/attendance",
      renderAttendancePage({
        events,
        summary,
        cities: toCityOptions(cities),
        cityId,
        windowHours,
        availableWindows: ATTENDANCE_WINDOWS,
        query,
        eventLimit: EVENTS_LIMIT,
      }),
    );
  });

  app.get("/visitors", async (c) => {
    const current = riyadhMonthKey(new Date());
    const asked = c.req.query("month");
    const month = isMonthKey(asked) && asked <= current ? asked : current;
    const [report, stored] =
      deps.visitors === undefined
        ? [null, null]
        : await Promise.all([deps.visitors.month(month), deps.visitors.months()]);
    const months = [...new Set([current, month, ...(stored ?? [])])].sort().reverse();
    return page(
      c,
      "الزوار",
      "/admin/visitors",
      renderVisitorsPage({
        month,
        previousMonth: shiftMonth(month, -1),
        nextMonth: month < current ? shiftMonth(month, 1) : null,
        months,
        report,
      }),
    );
  });

  app.get("/ratings", async (c) => {
    const cityId = cityParam(c.req.query("city"));
    const direction = oneOf(c.req.query("direction"), DIRECTION_VALUES);
    const onlyLow = c.req.query("low") === "1";
    const lowThreshold = await numericSetting(
      deps.sql,
      "admin_low_rating_threshold",
      cityId,
      LOW_RATING_FALLBACK,
    );
    const [cities, rows, totals] = await Promise.all([
      listCities(deps.sql),
      listRatings(deps.sql, { cityId, direction, onlyLow, lowThreshold, limit: RATINGS_LIMIT }),
      ratingsTotals(deps.sql, cityId, lowThreshold),
    ]);
    return page(
      c,
      "التقييمات",
      "/admin/ratings",
      renderRatingsPage({
        rows,
        summary: { ...totals, lowThreshold },
        cities: toCityOptions(cities),
        cityId,
        direction,
        onlyLow,
        limit: RATINGS_LIMIT,
        csrfToken: c.get("csrfToken"),
      }),
    );
  });

  /*
   * `F16-01` — تعليمُ تقييمٍ مسيءٍ من صفحةِ التقييماتِ (`flag-abusive-rating.ts` الذي
   * كانَ مبنيّاً بلا نداءٍ). الفاعلُ تلغرامُ المسؤولِ من هويةِ الجلسةِ — والقاعدةُ
   * تحكمُ بالدورِ (`is_support_actor`) لا الصفحةُ، فمن نُزِعَتْ عنهُ الصفةُ يُرَدُّ
   * برسالةِ رفضٍ لا يُسجَّلُ لهُ تعليمٌ. والتعليمُ استثناءٌ من المتوسطِ لا محوٌ —
   * الأثرُ في القاعدةِ (`is_flagged` + `audit_log`) والردُّ إعادةُ توجيهٍ إلى الصفحةِ.
   */
  app.post("/ratings/:id/flag", async (c) => {
    if (deps.ratingFlags === undefined) {
      return c.text("RATING_FLAGGING_UNAVAILABLE", SERVICE_UNAVAILABLE);
    }
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const ratingId = c.req.param("id");
    if (!UUID_PATTERN.test(ratingId)) return c.text("INVALID_RATING_ID", HTML_UNPROCESSABLE);

    const flagged = await flagAbusiveRating(
      { ratingId, actorTelegramId: c.get("admin").telegramId },
      { flags: deps.ratingFlags },
    );
    if (!flagged.ok) {
      log("admin.rating_flag_failed", { error: "PORT_FAILURE" });
      return c.text("RATING_FLAG_FAILED", SERVER_ERROR);
    }
    if (!flagged.value.flagged) {
      const reason = flagged.value.reason;
      if (reason === "ACTOR_NOT_FOUND" || reason === "ACTOR_NOT_AUTHORIZED") {
        log("admin.rating_flag_denied", { reason });
        return c.text("NOT_AUTHORIZED", 403);
      }
      // `RATING_NOT_FLAGGABLE`: لا وجودٌ أو معلَّمٌ سابقًا — لا يُميَّز بينهما عمداً
      // (من يجرّبُ معرّفاتٍ لا يستكشفُ أيُّها موجودٌ).
      log("admin.rating_flag_rejected", { reason });
      return c.redirect("/admin/ratings", SEE_OTHER);
    }
    log("admin.rating_flagged", { ratingId });
    return c.redirect("/admin/ratings", SEE_OTHER);
  });

  app.get("/disputes", async (c) => {
    const cityId = cityParam(c.req.query("city"));
    const status = oneOf(c.req.query("status"), TICKET_STATUS_VALUES);
    const [cities, rows, totals] = await Promise.all([
      listCities(deps.sql),
      listDisputes(deps.sql, cityId, status, DISPUTES_LIMIT),
      disputeTotals(deps.sql, cityId, DAY_WINDOW_HOURS),
    ]);
    return page(
      c,
      "النزاعات",
      "/admin/disputes",
      renderDisputesPage({
        now: new Date(),
        csrfToken: c.get("csrfToken"),
        rows,
        cities: toCityOptions(cities),
        cityId,
        status,
        openCount: totals.open,
        claimedCount: totals.claimed,
        resolvedDayCount: totals.resolvedInWindow,
        windowHours: DAY_WINDOW_HOURS,
        limit: DISPUTES_LIMIT,
      }),
    );
  });

  /*
   * `F16-02` — الإقفالُ الإداريُّ للتذكرةِ (`close-dispute.ts` الذي كانَ مكتوباً
   * بلا نداءٍ). التفويضُ الرفيعُ نفسُهُ الذي يحكُمُ أزرارَ القروبِ:
   * `resolve_support_ticket(..., 'reject')` — القاعدةُ تحكُمُ بالدورِ
   * (`is_support_actor`) والفاعلُ تلغرامُ المسؤولِ من هويةِ الجلسةِ، والسببُ
   * نصٌّ مكتوبٌ **لا يُقفَلُ بدونه** (`PD-082` — «مَن حلَّ ولماذا»)، ويُودَعُ
   * في `resolution` و`audit_log` داخلَ معاملةِ القرارِ كما في القروبِ سواءً.
   * والاستلامُ يبقى في القروبِ وحدَهُ (ملاحظةُ رأسِ الصفحةِ) — الإقفالُ قرارٌ
   * لا نقلُ مسؤوليّةٍ.
   */
  app.post("/disputes/:id/close", async (c) => {
    if (deps.disputeResolutions === undefined) {
      return c.text("DISPUTE_CLOSING_UNAVAILABLE", SERVICE_UNAVAILABLE);
    }
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const ticketId = c.req.param("id");
    if (!UUID_PATTERN.test(ticketId)) return c.text("INVALID_TICKET_ID", HTML_UNPROCESSABLE);

    const note = formText(checked.form, "note");
    if (note === null || note.trim() === "") {
      return c.text("CLOSE_NOTE_REQUIRED", HTML_UNPROCESSABLE);
    }

    const closed = await closeDispute(
      { ticketId, actorTelegramId: c.get("admin").telegramId, note },
      { resolutions: deps.disputeResolutions },
    );
    if (!closed.ok) {
      log("admin.dispute_close_failed", { error: "PORT_FAILURE" });
      return c.text("DISPUTE_CLOSE_FAILED", SERVER_ERROR);
    }
    if (!closed.value.resolved) {
      const reason = closed.value.reason;
      if (
        reason === "ACTOR_NOT_FOUND" ||
        reason === "ACTOR_NOT_AUTHORIZED" ||
        reason === "ACTOR_BLOCKED"
      ) {
        log("admin.dispute_close_denied", { reason });
        return c.text("NOT_AUTHORIZED", 403);
      }
      // `TICKET_ALREADY_SETTLED` · `TICKET_NOT_FOUND`: لا يُميَّز بينهما عمداً
      // (من يجرّبُ معرّفاتٍ لا يستكشفُ أيُّها موجودٌ) — إعادةُ توجيهٍ لا خطأٍ.
      log("admin.dispute_close_rejected", { reason });
      return c.redirect("/admin/disputes", SEE_OTHER);
    }
    log("admin.dispute_closed", { ticketId });
    return c.redirect("/admin/disputes", SEE_OTHER);
  });

  app.get("/heatmap", async (c) => {
    const cities = await listCities(deps.sql);
    const requested = cityParam(c.req.query("city"));
    // خريطة بلا مدينة لا معنى لها: خلايا مدن متباعدة على شبكة واحدة تعني شبكة فارغة
    const cityId = requested ?? cities[0]?.id ?? null;
    const windowHours = positiveInt(c.req.query("hours"), DEFAULT_HEATMAP_HOURS);
    const options = toCityOptions(cities);
    const cityName = options.find((city) => city.id === cityId)?.nameAr ?? null;

    if (cityId === null) {
      return page(
        c,
        "خريطة الطلب والعرض",
        "/admin/heatmap",
        renderHeatmapPage({
          cells: [],
          rows: 0,
          cols: 0,
          cities: options,
          cityId: null,
          cityName: null,
          windowHours,
          availableWindows: HEATMAP_WINDOWS,
          totalDemand: 0,
          totalSupply: 0,
          cellDegrees: HEATMAP_CELL_FALLBACK_DEGREES,
        }),
      );
    }

    const cellDegrees = await numericSetting(
      deps.sql,
      "admin_heatmap_cell_degrees",
      cityId,
      HEATMAP_CELL_FALLBACK_DEGREES,
    );
    const grid = await heatmap(deps.sql, cityId, windowHours, cellDegrees);

    return page(
      c,
      "خريطة الطلب والعرض",
      "/admin/heatmap",
      renderHeatmapPage({
        ...grid,
        cities: options,
        cityId,
        cityName,
        windowHours,
        availableWindows: HEATMAP_WINDOWS,
        cellDegrees,
      }),
    );
  });

  app.get("/settings", async (c) => {
    const cities = await listCities(deps.sql);
    const requested = cityParam(c.req.query("city"));
    const cityId = requested ?? c.get("admin").cityId;
    const options = toCityGroupStatuses(cities);
    const cityName = options.find((city) => city.id === cityId)?.nameAr ?? "—";
    const rows = await listSettings(deps.sql, cityId);

    return page(
      c,
      "الإعدادات",
      "/admin/settings",
      renderSettingsPage({
        cities: options,
        cityId,
        cityName,
        rows,
        csrfToken: c.get("csrfToken"),
      }),
    );
  });

  /**
   * WR-84 — استردادٌ كاملٌ عندَ المزوّد لدفعةِ اشتراكٍ مفعّلة. الحارسُ في القاعدة
   * (`request_provider_refund`: مديرُ مدينةِ الدفعة · محاولةٌ حيّةٌ واحدة · المفتاحُ
   * نفسُه يعيدُ المحاولةَ نفسَها)، والحسمُ بقراءةِ خادمِ المزوّد لا بالنقر.
   */
  app.post("/payments/:id/provider-refund", async (c) => {
    if (deps.providerRefunds === undefined || !isRefundCapable(deps.providerRefunds.provider)) {
      return c.text("PROVIDER_REFUND_UNAVAILABLE", SERVICE_UNAVAILABLE);
    }
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;
    const paymentId = c.req.param("id");
    if (!UUID_PATTERN.test(paymentId)) return c.text("INVALID_PAYMENT_ID", HTML_UNPROCESSABLE);
    const reasonCode = formText(checked.form, "reason_code");
    if (reasonCode === null || !PROVIDER_REFUND_REASONS.has(reasonCode)) {
      return c.text("INVALID_REASON_CODE", HTML_UNPROCESSABLE);
    }
    const reason = formText(checked.form, "reason")?.trim() ?? "";
    const reference = formText(checked.form, "reference")?.trim() ?? "";
    const idempotencyKey = formText(checked.form, "idempotency_key") ?? "";
    if (reason === "" || reference === "" || !UUID_PATTERN.test(idempotencyKey)) {
      return c.text("REFUND_DETAILS_REQUIRED", HTML_UNPROCESSABLE);
    }
    const outcome = await requestProviderRefund(
      {
        paymentId,
        actorUserId: c.get("admin").userId,
        reasonCode: reasonCode as ProviderRefundReasonCode,
        reason,
        reference,
        idempotencyKey: `admin-refund:${idempotencyKey}`,
      },
      {
        refunds: deps.providerRefunds.repository,
        provider: deps.providerRefunds.provider,
        log: (message, meta) => log(message, meta),
      },
    );
    const code = outcome.ok ? outcome.value.status : outcome.error.detail;
    log("admin.provider_refund_requested", { ok: outcome.ok, result: refundNoticeParam(code) });
    return c.redirect(
      `/admin/payments?refund=${encodeURIComponent(refundNoticeParam(code) ?? "UNKNOWN")}`,
      SEE_OTHER,
    );
  });

  // -------------------------------------------------------------------------
  // المدفوعات — عرض معاملات الدفع وحالة الاشتراك (البند 8)
  // -------------------------------------------------------------------------
  app.get("/payments", async (c) => {
    const cities = await listCities(deps.sql);
    const requested = cityParam(c.req.query("city"));
    const cityId = requested ?? c.get("admin").cityId;
    const options = toCityGroupStatuses(cities);
    const cityName = options.find((city) => city.id === cityId)?.nameAr ?? "—";
    const rows = await deps.sql`
      select pt.id, d.user_id as driver_id, c.name_ar as city_name,
             pt.purpose, pt.amount_minor, pt.currency, pt.provider,
             pt.provider_transaction_id, pt.status, pt.created_at,
             pr.status as provider_refund_status
        from payment_transactions pt
        join drivers d on d.id = pt.payer_driver_id
        join cities c on c.id = pt.city_id
        left join lateral (
          select r.status from provider_refunds r
           where r.payment_transaction_id = pt.id
           order by r.attempt desc limit 1
        ) pr on true
       where pt.city_id = ${cityId}::uuid
       order by pt.created_at desc
       limit 50
    `;

    return page(
      c,
      "المدفوعات",
      "/admin/payments",
      renderPaymentsPage({
        cityOptions: options.map((city) => ({ id: city.id, code: city.code, nameAr: city.nameAr })),
        cityId,
        cityName,
        transactions: rows.map((r: Record<string, unknown>) => ({
          id: String(r.id),
          driverName: String(r.driver_id ?? "—"),
          cityName: String(r.city_name ?? "—"),
          purpose: String(r.purpose),
          amountMinor: Number(r.amount_minor),
          currency: String(r.currency),
          provider: String(r.provider),
          providerTransactionId:
            r.provider_transaction_id === null ? null : String(r.provider_transaction_id),
          status: String(r.status),
          createdAt: r.created_at instanceof Date ? r.created_at : new Date(String(r.created_at)),
          providerRefundStatus:
            r.provider_refund_status === null || r.provider_refund_status === undefined
              ? null
              : String(r.provider_refund_status),
        })),
        csrfToken: c.get("csrfToken"),
        refundsEnabled:
          deps.providerRefunds !== undefined && isRefundCapable(deps.providerRefunds.provider),
        refundNotice: refundNoticeParam(c.req.query("refund")),
        providerName: process.env.PAYMENT_PROVIDER ?? null,
        environment: process.env.PAYMENT_ENVIRONMENT ?? null,
        driverSubscriptionEnabled: process.env.ENABLE_DRIVER_SUBSCRIPTION === "true",
      }),
    );
  });

  // -------------------------------------------------------------------------
  // الإحالات والتسويق — المسوّقونَ ودفترُ العمولاتِ والإسناداتُ وقراراتُها
  // -------------------------------------------------------------------------

  app.get("/referrals", async (c) => {
    const cities = await listCities(deps.sql);
    const requested = cityParam(c.req.query("city"));
    const cityId = requested ?? c.get("admin").cityId;
    const options = toCityGroupStatuses(cities);
    const cityName = options.find((city) => city.id === cityId)?.nameAr ?? "—";
    // `WR-48`: مرشِّحاتُ قسمِ الاستقطابِ — صاحبُ الدعوةِ والمستقطَبُ والتاريخُ والحالةُ.
    const recruitFilters = {
      recruiter: c.req.query("rc_recruiter") ?? null,
      recruit: c.req.query("rc_recruit") ?? null,
      from: c.req.query("rc_from") ?? null,
      to: c.req.query("rc_to") ?? null,
      status: c.req.query("rc_status") ?? null,
    };
    const [marketers, ledger, attributions, recruitments, recruitStats, recruitAudit] =
      await Promise.all([
        listReferralMarketers(deps.sql, cityId),
        listCommissionLedger(deps.sql, cityId),
        listReferralAttributions(deps.sql, cityId),
        listMarketerRecruitments(deps.sql, cityId, recruitFilters),
        recruitmentStats(deps.sql, cityId),
        listRecruitmentAudit(deps.sql, cityId),
      ]);

    return page(
      c,
      "الإحالات والتسويق",
      "/admin/referrals",
      renderReferralsPage({
        cityOptions: options.map((city) => ({ id: city.id, code: city.code, nameAr: city.nameAr })),
        cityId,
        cityName,
        marketers,
        ledger,
        attributions,
        recruitments,
        recruitStats,
        recruitAudit,
        recruitFilters,
        csrfToken: c.get("csrfToken"),
      }),
    );
  });

  /**
   * `WR-48`: تصحيحُ علاقةِ استقطابٍ — نقلُ المسوّقِ المستقطَبِ إلى صاحبِ دعوةٍ آخرَ أو فكُّها.
   * لا حذفَ: القديمُ يُوسَمُ، ومكافأتُه غيرُ المصروفةِ تُعكَسُ، والسببُ والمنفِّذُ في التدقيق.
   */
  app.post("/referrals/recruitment/reassign", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const recruitId = formText(checked.form, "recruit_id");
    const recruiterRaw = formText(checked.form, "recruiter_id");
    const reason = formText(checked.form, "reason");
    if (recruitId === null || !UUID_PATTERN.test(recruitId)) {
      return c.text("INVALID_MARKETER_ID", HTML_UNPROCESSABLE);
    }
    const recruiterId = recruiterRaw === null || recruiterRaw.trim() === "" ? null : recruiterRaw;
    if (recruiterId !== null && !UUID_PATTERN.test(recruiterId)) {
      return c.text("INVALID_MARKETER_ID", HTML_UNPROCESSABLE);
    }
    if (reason === null || reason.trim().length < 3) {
      return c.text("REASON_REQUIRED", HTML_UNPROCESSABLE);
    }
    const reassigned = await adminReassignRecruitment(
      deps.sql,
      recruitId,
      recruiterId,
      reason,
      c.get("admin").telegramId,
    );
    if (!reassigned.ok) {
      log("admin.recruitment_reassign_rejected", { recruitId, reason: reassigned.error });
      return c.redirect(
        `/admin/referrals?code=${encodeURIComponent(reassigned.error ?? "UNKNOWN")}`,
        SEE_OTHER,
      );
    }
    log("admin.recruitment_reassigned", { recruitId, removed: recruiterId === null });
    return c.redirect("/admin/referrals", SEE_OTHER);
  });

  /** `WR-48`: تعليقُ مسوّقٍ مشتبهٍ بهِ أو إعادتُه — مكافآتُه غيرُ المصروفةِ تنتقلُ للمراجعة. */
  app.post("/referrals/marketers/:id/status", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const marketerId = c.req.param("id");
    if (!UUID_PATTERN.test(marketerId)) return c.text("INVALID_MARKETER_ID", HTML_UNPROCESSABLE);
    const status = formText(checked.form, "status");
    if (status !== "active" && status !== "suspended") {
      return c.text("INVALID_STATUS", HTML_UNPROCESSABLE);
    }
    const reason = formText(checked.form, "reason");
    if (reason === null || reason.trim().length < 3) {
      return c.text("REASON_REQUIRED", HTML_UNPROCESSABLE);
    }
    const changed = await adminSetMarketerStatus(
      deps.sql,
      marketerId,
      status,
      reason,
      c.get("admin").telegramId,
    );
    if (!changed.ok) {
      log("admin.marketer_status_rejected", { marketerId, reason: changed.error });
      return c.redirect(
        `/admin/referrals?code=${encodeURIComponent(changed.error ?? "UNKNOWN")}`,
        SEE_OTHER,
      );
    }
    log("admin.marketer_status_changed", { marketerId, status });
    return c.redirect("/admin/referrals", SEE_OTHER);
  });

  /** قرارٌ على بندِ دفترٍ — الرفضُ يُعلَّلُ وجوباً والبندُ المنتهيُّ يُرفضُ منَ القاعدةِ. */
  app.post("/referrals/ledger/:id/decide", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const ledgerId = c.req.param("id");
    if (!UUID_PATTERN.test(ledgerId)) return c.text("INVALID_LEDGER_ID", HTML_UNPROCESSABLE);

    const decision = formText(checked.form, "decision");
    if (decision !== "approved" && decision !== "rejected" && decision !== "under_review") {
      return c.text("INVALID_DECISION", HTML_UNPROCESSABLE);
    }
    const reason = formText(checked.form, "reason");
    if (decision === "rejected" && (reason === null || reason.trim().length < 3)) {
      return c.text("REASON_REQUIRED", HTML_UNPROCESSABLE);
    }

    const decided = await adminDecideCommission(
      deps.sql,
      ledgerId,
      decision,
      c.get("admin").telegramId,
      reason,
    );
    if (!decided.ok) {
      log("admin.referral_decide_rejected", { ledgerId, reason: decided.error });
      return c.redirect(
        `/admin/referrals?code=${encodeURIComponent(decided.error ?? "UNKNOWN")}`,
        SEE_OTHER,
      );
    }
    log("admin.referral_decided", { ledgerId, decision });
    return c.redirect("/admin/referrals", SEE_OTHER);
  });

  /** صرفٌ نقديٌّ يدويٌّ لكلِّ المعتمدِ المستحقِّ — لا نظامَ دفعٍ: التحويلُ يُوثَّقُ بمرجعِهِ. */
  app.post("/referrals/marketers/:id/pay", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const marketerId = c.req.param("id");
    if (!UUID_PATTERN.test(marketerId)) return c.text("INVALID_MARKETER_ID", HTML_UNPROCESSABLE);

    const paid = await adminPayCommissions(
      deps.sql,
      marketerId,
      "manual_transfer",
      formText(checked.form, "notes") ?? "",
      c.get("admin").telegramId,
    );
    if (!paid.ok) {
      log("admin.referral_pay_rejected", { marketerId, reason: paid.error });
      return c.redirect(
        `/admin/referrals?code=${encodeURIComponent(paid.error ?? "UNKNOWN")}`,
        SEE_OTHER,
      );
    }
    log("admin.referral_paid", { marketerId, entries: paid.entries, amount: paid.amount });
    return c.redirect("/admin/referrals", SEE_OTHER);
  });

  /** استبدالُ مكافآتِ السائقِ الشريكِ برصيدِ اشتراكٍ — مسارُ السائقِ وحدَهُ. */
  app.post("/referrals/marketers/:id/convert", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const marketerId = c.req.param("id");
    if (!UUID_PATTERN.test(marketerId)) return c.text("INVALID_MARKETER_ID", HTML_UNPROCESSABLE);

    const converted = await adminConvertToCredit(deps.sql, marketerId, c.get("admin").telegramId);
    if (!converted.ok) {
      log("admin.referral_convert_rejected", { marketerId, reason: converted.error });
      return c.redirect(
        `/admin/referrals?code=${encodeURIComponent(converted.error ?? "UNKNOWN")}`,
        SEE_OTHER,
      );
    }
    log("admin.referral_converted", {
      marketerId,
      entries: converted.entries,
      amount: converted.amount,
    });
    return c.redirect("/admin/referrals", SEE_OTHER);
  });

  /** تصحيحُ إسنادٍ — يعكسُ استحقاقاتِ القديمِ ويُنشئُ إسناداً جديداً بتدقيقٍ كاملٍ. */
  app.post("/referrals/attribution/reassign", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const userId = formText(checked.form, "user_id");
    const marketerId = formText(checked.form, "marketer_id");
    const reason = formText(checked.form, "reason");
    if (userId === null || !UUID_PATTERN.test(userId)) {
      return c.text("INVALID_USER_ID", HTML_UNPROCESSABLE);
    }
    if (marketerId === null || !UUID_PATTERN.test(marketerId)) {
      return c.text("INVALID_MARKETER_ID", HTML_UNPROCESSABLE);
    }
    if (reason === null || reason.trim().length < 3) {
      return c.text("REASON_REQUIRED", HTML_UNPROCESSABLE);
    }

    const reassigned = await adminReassignAttribution(
      deps.sql,
      userId,
      marketerId,
      reason,
      c.get("admin").telegramId,
    );
    if (!reassigned.ok) {
      log("admin.referral_reassign_rejected", { userId, marketerId, reason: reassigned.error });
      return c.redirect(
        `/admin/referrals?code=${encodeURIComponent(reassigned.error ?? "UNKNOWN")}`,
        SEE_OTHER,
      );
    }
    log("admin.referral_reassigned", { userId, marketerId });
    return c.redirect("/admin/referrals", SEE_OTHER);
  });

  // -------------------------------------------------------------------------
  // البثّ الجماعي — رسالةٌ واحدة إلى جمهورٍ مُرشّح، بمعاينةٍ قبل الإرسال
  // -------------------------------------------------------------------------

  /** تقرأ النموذج وتُعيد حالتَه مُدقّقةً، أو `null` إن حمل قيمةً لا تُعرَف. */
  const readBroadcastForm = (form: FormData): BroadcastFormState | null => {
    const audience = oneOf(formText(form, "audience") ?? undefined, BROADCAST_AUDIENCES);
    if (audience === null) return null;
    const availability = oneOfOrDefault(
      formText(form, "availability"),
      BROADCAST_AVAILABILITY,
      "any",
    );
    const activity = oneOfOrDefault(formText(form, "activity"), BROADCAST_ACTIVITY, "any");
    if (availability === null || activity === null) return null;
    const rawCity = formText(form, "city");
    if (rawCity !== null && rawCity !== "all" && !UUID_PATTERN.test(rawCity)) return null;
    return {
      audience: audience as BroadcastAudienceChoice,
      cityId: rawCity === null || rawCity === "all" ? null : rawCity,
      languages: broadcastChoices(form, "languages", BROADCAST_LANGUAGES),
      verification: broadcastChoices(form, "verification", BROADCAST_VERIFICATION),
      subscription: broadcastChoices(form, "subscription", BROADCAST_SUBSCRIPTION),
      availability,
      activity,
      body: formText(form, "body") ?? "",
      linkLabel: formText(form, "link_label") ?? "",
      linkUrl: formText(form, "link_url") ?? "",
      silent: formText(form, "silent") !== null,
      sendAfter: formText(form, "send_after") ?? "",
    };
  };

  const broadcastPage = async (
    c: Context<AdminEnv>,
    form: BroadcastFormState,
    preview: BroadcastPreview | null,
    notice?: { readonly kind: "ok" | "error"; readonly text: string },
    status?: 422,
  ): Promise<Response> => {
    const cities = await listCities(deps.sql);
    const campaigns = await listBroadcastCampaigns(deps.sql);
    const body = renderBroadcastPage({
      cities: toCityOptions(cities),
      form,
      preview,
      campaigns,
      bodyLimit: BROADCAST_BODY_LIMIT,
      csrfToken: c.get("csrfToken"),
      cspNonce: c.get("cspNonce"),
    });
    const response = page(c, "البثّ الجماعي", "/admin/broadcast", body, undefined, notice);
    // الرفضُ يُعاد بالصفحة نفسها ورمزِ 422 معاً: المسؤول يرى سببَ الرفض وما
    // كتبه لم يضع، والمُختبِر يرى أنّ الطلب رُفِض فعلاً لا أنّه مرّ بصمت.
    return status === undefined
      ? response
      : new Response(response.body, { status, headers: response.headers });
  };

  app.get("/broadcast", async (c) => {
    // حصيلةُ الفعل الأخير تعود في الرابط لا في الجلسة: إعادةُ التوجيه تمنع البثّ
    // المكرّر، لكنّها كانت ستترك المسؤول بلا دليلٍ على أنّ شيئاً حدث أصلاً.
    const sent = positiveInt(c.req.query("sent"), 0);
    const canceled = positiveInt(c.req.query("canceled"), 0);
    const notice =
      c.req.query("sent") !== undefined
        ? { kind: "ok" as const, text: `بدأ البثّ إلى ${sent} مستقبِلاً.` }
        : c.req.query("canceled") !== undefined
          ? { kind: "ok" as const, text: `أُلغي ${canceled} مستقبِلاً لم تُرسل لهم الرسالة بعد.` }
          : undefined;
    return await broadcastPage(c, EMPTY_BROADCAST_FORM, null, notice);
  });

  app.post("/broadcast", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const state = readBroadcastForm(checked.form);
    if (state === null) return c.text("INVALID_BROADCAST_FORM", HTML_UNPROCESSABLE);
    const action = formText(checked.form, "action");
    if (action !== "preview" && action !== "send") {
      return c.text("INVALID_ACTION", HTML_UNPROCESSABLE);
    }
    const schedule = broadcastSendAfter(state.sendAfter === "" ? null : state.sendAfter);
    if (!schedule.ok) {
      return await broadcastPage(
        c,
        state,
        null,
        { kind: "error", text: "وقت الإرسال غير مفهوم." },
        HTML_UNPROCESSABLE,
      );
    }

    const filters = broadcastFiltersOf(state);
    const actorUserId = c.get("admin").userId;

    if (action === "preview") {
      const counted = await broadcast.count({
        actorUserId,
        cityId: state.cityId,
        audience: state.audience,
        filters,
      });
      if (!counted.ok) return c.text("BROADCAST_COUNT_FAILED", HTML_UNPROCESSABLE);
      if ("error" in counted.value) {
        return await broadcastPage(
          c,
          state,
          null,
          { kind: "error", text: broadcastError(counted.value.error) },
          HTML_UNPROCESSABLE,
        );
      }
      const plan = counted.value;
      return await broadcastPage(c, state, {
        total: plan.total,
        cities: plan.cities.map((city) => ({ nameAr: city.nameAr, recipients: city.recipients })),
      });
    }

    const created = await broadcast.create({
      actorUserId,
      cityId: state.cityId,
      audience: state.audience,
      filters,
      body: state.body,
      linkLabel: state.linkLabel.trim() === "" ? null : state.linkLabel.trim(),
      linkUrl: state.linkUrl.trim() === "" ? null : state.linkUrl.trim(),
      silent: state.silent,
      sendAfter: schedule.value,
    });
    if (!created.ok) return c.text("BROADCAST_CREATE_FAILED", HTML_UNPROCESSABLE);
    if ("error" in created.value) {
      log("admin.broadcast_create_rejected", { error: created.value.error });
      return await broadcastPage(
        c,
        state,
        null,
        { kind: "error", text: broadcastError(created.value.error) },
        HTML_UNPROCESSABLE,
      );
    }
    log("admin.broadcast_created", {
      batchId: created.value.batchId,
      total: created.value.total,
      audience: state.audience,
    });
    // إعادةُ توجيهٍ بعد الإنشاء: تحديثُ المتصفّح لصفحةٍ ناتجةٍ عن POST كان سيبثّ
    // الرسالة مرّتين، ولا شيء أسوأ من رسالةٍ جماعية مكرّرة.
    return c.redirect(`/admin/broadcast?sent=${created.value.total}`, SEE_OTHER);
  });

  // -------------------------------------------------------------------------
  // `ADM-MSG-01` — معرضُ الرسائلِ: كلُّ ما يُرسَلُ في تيليجرام، وإرسالُ عيّنةٍ للمسؤولِ نفسِه
  // -------------------------------------------------------------------------

  app.get("/messages", async (c) => {
    const specimens = await buildMessageGallery({
      miniAppUrl: deps.messagePreview?.miniAppUrl ?? null,
    });
    const sent = c.req.query("sent");
    const failed = c.req.query("failed");
    const notice =
      sent !== undefined
        ? { kind: "ok" as const, text: "أُرسِلَت المعاينة إلى محادثتك الخاصة." }
        : failed === "rider"
          ? {
              kind: "error" as const,
              text: "تعذّر الإرسال ببوت الراكب — افتح محادثة مع بوت الراكب واضغط «ابدأ» ثم أعد المحاولة.",
            }
          : failed !== undefined
            ? { kind: "error" as const, text: "تعذّر إرسال المعاينة. راجع السجلّ." }
            : undefined;
    const body = renderMessagesPage({
      audiences: GALLERY_AUDIENCES,
      specimens,
      catalog: buildMessageCatalog(arDictionary as Record<string, string>),
      csrfToken: c.get("csrfToken"),
      canSend: deps.messagePreview !== undefined,
    });
    return page(c, "معرض الرسائل", "/admin/messages", body, undefined, notice);
  });

  app.post("/messages/:id/send", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;
    const preview = deps.messagePreview;
    if (preview === undefined) return c.text("MESSAGE_PREVIEW_UNAVAILABLE", SERVICE_UNAVAILABLE);
    const id = c.req.param("id");
    const specimens = await buildMessageGallery({ miniAppUrl: preview.miniAppUrl });
    const specimen = specimens.find((s) => s.id === id);
    if (specimen === undefined) return c.text("UNKNOWN_SPECIMEN", HTML_UNPROCESSABLE);
    // المستقبِلُ محادثةُ المسؤولِ الداخلِ وحدَها — لا مُدخَلَ في النموذجِ يختارُ غيرَها.
    const chatId = c.get("admin").telegramId;
    try {
      await preview.send(specimen.bot, chatId, specimen.text, specimen.markup);
    } catch (error) {
      log("admin.message_preview_failed", {
        specimen: specimen.id,
        bot: specimen.bot,
        error: error instanceof Error ? error.message : String(error),
      });
      return c.redirect(`/admin/messages?failed=${specimen.bot}#m-${specimen.id}`, SEE_OTHER);
    }
    log("admin.message_preview_sent", { specimen: specimen.id, bot: specimen.bot });
    return c.redirect(`/admin/messages?sent=1#m-${specimen.id}`, SEE_OTHER);
  });

  app.post("/broadcast/:batchId/cancel", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const batchId = c.req.param("batchId");
    if (!UUID_PATTERN.test(batchId)) return c.text("INVALID_BATCH_ID", HTML_UNPROCESSABLE);
    const canceled = await broadcast.cancel({ actorUserId: c.get("admin").userId, batchId });
    if (!canceled.ok) return c.text("BROADCAST_CANCEL_FAILED", HTML_UNPROCESSABLE);
    if ("error" in canceled.value) {
      return await broadcastPage(
        c,
        EMPTY_BROADCAST_FORM,
        null,
        { kind: "error", text: broadcastError(canceled.value.error) },
        HTML_UNPROCESSABLE,
      );
    }
    log("admin.broadcast_canceled", { batchId, canceled: canceled.value.canceled });
    return c.redirect(`/admin/broadcast?canceled=${canceled.value.canceled}`, SEE_OTHER);
  });

  // -------------------------------------------------------------------------
  // الأفعال الكتابية الأربعة — كلها تمرّ بدوالّ ذرّية تتحقّق من الصفة في القاعدة
  // -------------------------------------------------------------------------

  /**
   * PD-042 · مراجعةُ وثيقةٍ (ADR 0256): جلسةُ مسؤولٍ + CSRF، والحكمُ في الدالّةِ
   * الذرّيّةِ. **السجلُّ بلا السببِ النصّيِّ** — قد يحملُ بيانةً شخصيّةً.
   */
  app.post("/drivers/:id/documents/:docType/review", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const driverId = c.req.param("id");
    if (!UUID_PATTERN.test(driverId)) {
      return c.text("معرّف سائق غير صالح.", HTML_UNPROCESSABLE);
    }
    const decision = formText(checked.form, "decision");
    if (decision === null || !DOCUMENT_DECISIONS.has(decision)) {
      return c.text("INVALID_DECISION", HTML_UNPROCESSABLE);
    }

    const outcome = await reviewDriverDocument(
      deps.sql,
      c.get("admin").userId,
      driverId,
      c.req.param("docType"),
      decision,
      formText(checked.form, "note"),
    );
    log("admin.driver_document_reviewed", {
      ok: outcome.ok,
      error: outcome.error,
      decision,
    });
    const code = outcome.ok ? "ok" : (outcome.error ?? "UNKNOWN");
    return c.redirect(
      `/admin/drivers/${encodeURIComponent(driverId)}?review=${encodeURIComponent(code)}`,
      SEE_OTHER,
    );
  });

  /**
   * WR-56 (ADR 0318) — «توثيقُ كلِّ السائقين بانتظارِ التوثيق» دفعةً واحدة. كلُّ سائقٍ يمرُّ
   * بـ`admin_set_driver_verification` نفسِها داخلَ الدالّة (الحارسُ والتدقيقُ والشهرُ المجانيّ)،
   * والمدينةُ اختياريّة: إن كانَ فلترُ المدينةِ مختاراً فالدفعةُ لها وحدَها.
   */
  app.post("/drivers/verify-pending", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;
    const city = formText(checked.form, "city");
    const cityId = city !== null && UUID_PATTERN.test(city) ? city : null;
    const outcome = await verifyPendingDrivers(deps.sql, c.get("admin").userId, cityId);
    log("admin.drivers_bulk_verified", {
      ok: outcome.ok,
      error: outcome.error,
      verified: outcome.verified,
      incomplete_documents: outcome.incompleteDocuments,
      failed: outcome.failed,
      remaining: outcome.remaining,
    });
    const params = new URLSearchParams();
    if (cityId !== null) params.set("city", cityId);
    params.set("bulk", outcome.ok ? "ok" : (outcome.error ?? "UNKNOWN"));
    if (outcome.ok) {
      params.set("v", String(outcome.verified));
      params.set("d", String(outcome.incompleteDocuments));
      params.set("f", String(outcome.failed));
      params.set("r", String(outcome.remaining));
    }
    return c.redirect(`/admin/drivers?${params.toString()}`, SEE_OTHER);
  });

  app.post("/drivers/:id/verification", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const status = formText(checked.form, "status");
    if (status === null || !VERIFICATION_VALUES.has(status)) {
      return c.text("INVALID_STATUS", HTML_UNPROCESSABLE);
    }

    /**
     * ADR 0302 — سببُ القرارِ يُقرأُ من النموذجِ ويُمرَّرُ للقاعدةِ: إلزاميٌّ
     * للرفضِ (تردُّهُ `NOTE_REQUIRED`) واختياريٌّ لغيرِه.
     */
    const note = formText(checked.form, "note");

    const outcome = await setDriverVerification(
      deps.sql,
      c.get("admin").userId,
      c.req.param("id"),
      status,
      note,
    );
    log("admin.driver_verification_changed", { ok: outcome.ok, error: outcome.error });
    /**
     * FT-VERIFY-NOTICE: النتيجةُ تُعرضُ لا تُبتلَع. قبلَ هذا كانتِ الضغطاتُ الفاشلةُ
     * (وأشهرُها رفضُ حارسِ الوثائقِ `INCOMPLETE_DOCUMENTS`) تحوّلُ إلى الصفحةِ
     * نفسِها بلا أثرٍ مرئيّ — فوقعت في التجربةِ المغلقةِ ضغطاتٌ متتاليةٌ بلا خبر.
     */
    const backPath = adminBackPath(formText(checked.form, "back"));
    const code = outcome.ok ? "ok" : (outcome.error ?? "UNKNOWN");
    return c.redirect(
      `${backPath}${backPath.includes("?") ? "&" : "?"}verify=${encodeURIComponent(code)}`,
      SEE_OTHER,
    );
  });

  /**
   * WR-50 — رسالةٌ من صفحةِ السائقِ أو العميلِ إلى المستخدمِ عبرَ بوتِه. الصلاحيّةُ (admin/support)
   * والتدقيقُ (`support.chat_opened` · `support.chat_message_sent`) في دوالِّ القاعدة، والنسخةُ
   * والردودُ في بوتِ الدعمِ للمسؤولِ نفسِه. العودةُ إلى صفحةٍ داخلَ `/admin/` وحدَها.
   */
  app.post("/users/:id/message", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;
    const userId = c.req.param("id");
    const requested = formText(checked.form, "back");
    const back =
      requested !== null && /^\/admin\/(drivers|customers)\/[0-9a-f-]{36}$/i.test(requested)
        ? requested
        : "/admin/drivers";
    const done = (code: string) =>
      c.redirect(`${back}?chat=${encodeURIComponent(code)}`, SEE_OTHER);
    if (!UUID_PATTERN.test(userId)) return done("TARGET_NOT_FOUND");
    const text = formText(checked.form, "text");
    if (text === null || text.trim() === "" || text.length > CONTACT_MESSAGE_LIMIT) {
      return done("MESSAGE_INVALID");
    }
    const send = deps.supportChat?.send ?? null;
    const staffTelegramId = c.get("admin").telegramId;
    if (send === null || typeof staffTelegramId !== "string" || staffTelegramId === "") {
      return done("UNAVAILABLE");
    }
    let outcome: PanelSendResult;
    try {
      outcome = await send(staffTelegramId, userId, text);
    } catch (error) {
      log("admin.panel_message_failed", { detail: String(error) });
      return done("FAILED");
    }
    log("admin.panel_message", {
      ok: outcome.ok,
      ...(outcome.ok ? { delivered: outcome.delivered } : { error: outcome.error }),
    });
    if (!outcome.ok) return done(outcome.error);
    return done(outcome.delivered ? "sent" : "saved");
  });

  app.post("/users/:id/blocked", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const blocked = formBoolean(checked.form, "blocked");
    if (blocked === null) return c.text("INVALID_BLOCKED", HTML_UNPROCESSABLE);
    const outcome = await setUserBlocked(
      deps.sql,
      c.get("admin").userId,
      c.req.param("id"),
      blocked,
    );
    log("admin.user_block_changed", { ok: outcome.ok, error: outcome.error, blocked });
    return c.redirect(adminBackPath(formText(checked.form, "back")), SEE_OTHER);
  });

  /*
   * إبطالُ جلساتِ Mini App لمستخدمٍ (`SEC-18-ب`) — الساقُ الغائبةُ التي أبقَت
   * `SEC-18` على `[~]`: المحرِّكُ كانَ مبنيّاً و`revoke` بلا موضعِ نداءٍ إنتاجيٍّ.
   *
   * والترتيبُ **مقصودٌ ومُحتجٌّ لهُ**: تحقُّقُ السببِ، ثمَّ الإنفاذُ، ثمَّ التسجيلُ.
   *   ــ السببُ أوّلاً لأنَّهُ الشرطُ الوحيدُ الذي يُبطِلُ الطلبَ كلَّه، فلا يُنفَذُ
   *      إبطالٌ ثمَّ يُرفَضُ سببُه.
   *   ــ والإنفاذُ قبلَ التسجيلِ لأنَّ إخفاقَ التسجيلِ يُخلِّفُ **إنفاذاً بلا أثرٍ**
   *      وذاكَ يُعاد بلا ضرَرٍ، أمّا إخفاقُ الإنفاذِ بعدَ التسجيلِ فيُخلِّفُ
   *      **أثراً يكذبُ**: سجلٌّ يقولُ «أُبطِلَت» وجلسةٌ حيّةٌ بيدِ مَن سُرِقَت منه.
   */
  app.post("/users/:id/revoke-sessions", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const reason = formText(checked.form, "reason");
    if (!isSessionRevocationReason(reason)) {
      return c.text("INVALID_REASON", HTML_UNPROCESSABLE);
    }

    const revocation = deps.revocation;
    if (revocation === undefined) {
      log("admin.miniapp_sessions_revoke_unavailable", { reason: "STORE_NOT_WIRED" });
      return c.text("SESSION_REVOCATION_NOT_AVAILABLE", SERVICE_UNAVAILABLE);
    }

    const targetUserId = c.req.param("id");
    const telegramUserId = await readUserTelegramId(deps.sql, targetUserId);
    if (telegramUserId === null) {
      return c.text("USER_NOT_FOUND", HTML_UNPROCESSABLE);
    }

    const nowMs = Date.now();
    const enforced = await revocation.revokeAllForUser(
      telegramUserId,
      nowMs,
      MINIAPP_SESSION_ABSOLUTE_TTL_SECONDS,
      reason,
    );
    if (!enforced.ok) {
      log("admin.miniapp_sessions_revoke_enforcement_failed", { detail: enforced.error.detail });
      return c.text("SESSION_REVOCATION_NOT_AVAILABLE", SERVICE_UNAVAILABLE);
    }

    const logged = await logMiniAppSessionRevocation(
      deps.sql,
      c.get("admin").userId,
      targetUserId,
      reason,
    );
    log("admin.miniapp_sessions_revoked", { ok: logged.ok, error: logged.error });
    if (!logged.ok) {
      /*
       * الإبطالُ **نافذٌ** والأثرُ غائبٌ. فلا يُقالُ «تمَّ»: يُردُّ خطأٌ ليُعادَ
       * الطلبُ، والإعادةُ تضربُ العتبةَ نفسَها وتكتبُ الأثرَ.
       */
      return c.text("REVOKED_BUT_NOT_LOGGED", SERVER_ERROR);
    }
    return c.redirect(adminBackPath(formText(checked.form, "back")), SEE_OTHER);
  });

  // ── SEC-20 — مسارُ استردادِ حسابٍ بمراجعةٍ إداريّةٍ صريحةٍ ──────────────────

  app.post("/users/:id/recovery", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const targetUserId = c.req.param("id");
    const admin = c.get("admin");
    const evidenceSummary = formText(checked.form, "evidence_summary");
    const claimantTelegramId = formText(checked.form, "claimant_telegram_id");

    if (!evidenceSummary || evidenceSummary.trim().length === 0) {
      return c.text("EMPTY_EVIDENCE_SUMMARY", HTML_UNPROCESSABLE);
    }

    const outcome = await submitAccountRecoveryRequest(
      deps.sql,
      admin.cityId,
      targetUserId,
      claimantTelegramId,
      evidenceSummary,
      admin.userId,
    );
    if (!outcome.ok) {
      log("admin.account_recovery_submit_failed", { error: outcome.error });
      return c.text(outcome.error ?? "SUBMIT_FAILED", HTML_UNPROCESSABLE);
    }

    log("admin.account_recovery_submitted", { target: targetUserId });
    return c.redirect("/admin/recovery", SEE_OTHER);
  });

  app.post("/recovery/:requestId/review", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const requestId = c.req.param("requestId");
    const admin = c.get("admin");
    const decision = formText(checked.form, "decision");
    const reason = formText(checked.form, "reason");

    if (decision !== "approved" && decision !== "rejected") {
      return c.text("INVALID_DECISION", HTML_UNPROCESSABLE);
    }

    if (!reason || !isRecoveryDecisionReason(reason)) {
      return c.text("INVALID_REASON", HTML_UNPROCESSABLE);
    }

    const outcome = await reviewAccountRecoveryRequest(
      deps.sql,
      requestId,
      admin.userId,
      decision,
      reason,
    );
    if (!outcome.ok) {
      log("admin.account_recovery_review_failed", { error: outcome.error });
      return c.text(outcome.error ?? "REVIEW_FAILED", HTML_UNPROCESSABLE);
    }

    log("admin.account_recovery_reviewed", { request: requestId, decision });
    return c.redirect("/admin/recovery", SEE_OTHER);
  });

  app.get("/recovery", async (c) => {
    const admin = c.get("admin");
    const requests = await listPendingRecoveryRequests(deps.sql, admin.userId, admin.cityId);

    return page(
      c,
      "استرداد الحسابات",
      "/admin/recovery",
      // CSRF في نموذجِ المراجعة: الخادمُ يرفضُ بدونه (`requireCsrf`) — وكان النموذجُ
      // يُرسَلُ بلا رمزٍ فيُرفَضُ كلُّ قرار (UI-6 / PR 9).
      renderRecoveryPage(requests, c.get("csrfToken")),
      { observedAt: new Date(), staleAfterSeconds: RECOVERY_STALE_SECONDS },
    );
  });

  // هذا المسار الأخصّ يجب أن يسبق :key، وإلا عومل group-ids كمفتاح إعداد عادي.
  app.post("/settings/:cityId/group-ids", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const rawSupport = formText(checked.form, "support_group_id");
    const rawEscalation = formText(checked.form, "escalation_group_id");
    const rawUnsubscribed = formText(checked.form, "unsubscribed_drivers_group_id");
    const values = [rawSupport, rawEscalation, rawUnsubscribed];
    const parsed = values.map(groupIdFromForm);
    const hasInvalid = values.some(
      (value, index) => value !== null && value.trim() !== "" && parsed[index] === null,
    );
    if (hasInvalid || !groupIdsAreDistinct(parsed)) {
      return c.text("INVALID_TELEGRAM_GROUP_ID", HTML_UNPROCESSABLE);
    }

    const cityId = c.req.param("cityId");
    const outcome = await updateCityGroupIds(
      deps.sql,
      c.get("admin").userId,
      cityId,
      parsed[0] ?? null,
      parsed[1] ?? null,
      parsed[2] ?? null,
    );
    log("admin.city_groups_updated", { ok: outcome.ok, error: outcome.error });
    if (!outcome.ok) return c.text(outcome.error ?? "CITY_GROUP_IDS_REJECTED", HTML_UNPROCESSABLE);
    return c.redirect(`/admin/settings?city=${encodeURIComponent(cityId)}`, SEE_OTHER);
  });

  app.post("/settings/:cityId/:key", async (c) => {
    const checked = await requireCsrf(c);
    if (!checked.ok) return checked.response;

    const value = formText(checked.form, "value");
    if (value === null) return c.text("EMPTY_VALUE", HTML_UNPROCESSABLE);

    const cityId = c.req.param("cityId");
    const outcome = await updateSetting(
      deps.sql,
      c.get("admin").userId,
      cityId,
      c.req.param("key"),
      value,
    );
    log("admin.setting_updated", { ok: outcome.ok, error: outcome.error });
    // القيمةُ المرفوضة تُبيَّن للمسؤول: إعادةُ توجيهٍ صامتة تعني أنّه يحسب أنّه حفظ.
    if (!outcome.ok) return c.text(outcome.error ?? "SETTING_REJECTED", HTML_UNPROCESSABLE);
    return c.redirect(`/admin/settings?city=${encodeURIComponent(cityId)}`, SEE_OTHER);
  });

  return app;
}
