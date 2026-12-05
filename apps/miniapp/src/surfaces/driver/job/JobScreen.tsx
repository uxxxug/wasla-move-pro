/**
 * الغرض: شاشةُ مَهمّةِ السائقِ النشطةِ — **زرٌّ للطَورِ الواحدِ** وزرُّ قطعٍ أحمرُ
 *   بجانبِهِ، ورابطُ ملاحةٍ وراكبٌ بلا هويّةٍ تُتعقَّبُ (البند `F3-03` · `SD-05`
 *   · `WR-31`).
 * الحالة: منفَّذٌ فعليّاً — البند `F3-03`.
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/job
 * يُستخدم من: `DriverRoot.tsx`
 * يُتوقع أن يستخدمه لاحقاً: `SD-06` — بعدَ الإنهاءِ يُقالُ سطرٌ، والحصيلةُ شاشةٌ
 *   أخرى تُقرأُ من مسارِها.
 * يحرسُه: scripts/check-driver-job-contract.ts
 * الحاكم: docs/adr/0118-a-phase-is-a-human-stamp-not-a-distance-inference.md
 *
 * ## لِمَ زرُّ الطَورِ واحدٌ وزرُّ القطعِ أحمرُ إلى جانبِهِ (WR-31)
 *
 * لأنَّ السائقَ يقرأُ هذه الشاشةَ **وهوَ يقودُ**: أزرارُ الأطوارِ معروضةً معاً
 * تُنتِجُ ضغطةً خاطئةً تُردُّ `PHASE_MISMATCH` فتُقرأُ عطلاً، وتُنتِجُ أسوأَ من
 * ذاكَ — إنهاءَ رحلةٍ لم تبدأْ. والخادمُ يقولُ **ما يُفعَلُ الآنَ** فيُعرَضُ زرُّ
 * الطَورِ واحداً. وزرُّ القطعِ الأحمرُ (قرارُ المالكِ منَ التجربةِ الميدانيةِ
 * 2026-11-03) فعلٌ **هدميٌّ مؤكَّدٌ بخطوتَينِ** لا زرَّ طورٍ: راكبٌ يعبثُ أو
 * طارئٌ لا يُنتظَرُ لهما ختمُ طورٍ لقطعِ رحلتِهِ.
 *
 * ## ولِمَ لا مؤقّتَ ولا عدَّ تصاعديّاً في هذه الشاشةِ
 *
 * مهلةُ العرضِ (`F3-02`) حكمُ صلاحيّةٍ يُلغي فرصةً، فوجبَ عدُّها. أمّا المَهمّةُ
 * فلا مهلةَ لها: رحلةٌ تطولُ لا تُلغى بمرورِ ثانيةٍ، وعقربٌ يدقُّ على شاشةِ
 * سائقٍ يُصنَعُ ضغطاً كاذباً ويُستهلَكُ بطاريّةً بلا فائدةٍ. والأختامُ تُقالُ نصّاً.
 *
 * ## وما لا تفعلُه هذه الشاشةُ عن قصدٍ — (`ح-5`)
 *
 *   ــ **لا هدمَ بلا كاتبٍ**: قطعُ الرحلةِ (`WR-31`) لهُ كاتبٌ قائمٌ
 *      (`driver_abort_ride`) وتأكيدٌ بخطوتَينِ، وتجميدُ `F2-06` فُكَّ بقرارِ
 *      المالكِ منَ التجربةِ الميدانيةِ (2026-11-03) لا زرٌّ بلا كاتبٍ.
 *   ــ **لا تتّصلُ براكبٍ ولا تُراسِلُه**: العقدُ لا يحملُ هاتفاً ولا معرِّفاً.
 *   ــ **لا تُظهِرُ زرَّ نجدةٍ**: الدَّينُ المُعلَنُ مُنشَطٌ —
 *      زرُّ الاستغاثةِ في `JobScreen.tsx` يستدعي `POST /v1/driver/safety/sos`
 *      (F12-22 · DEC-29 · ADR 0226).
 *   ــ **لا تبثُّ موضعاً**: البثُّ بندُ `F3-04`، ولا يُشتَقُّ طَورٌ من قُربٍ.
 *   ــ **لا تُبقي حالاً بعدَ رفضٍ يعني تقادُماً**: تُعيدُ القراءةَ من القاعدةِ.
 *
 * ## إضافةُ البندِ `PD-020` (2026-09-20)
 *
 * صارَ للشاشةِ **قسمُ «تعذّرَ الإكمالُ»**: تأكيدٌ بخطوتَينِ يُبلِّغُ فريقَ
 * الإسنادِ بلاغَ سلامةٍ بسببِ `driver_cannot_complete` — **ولا يُغيِّرُ حالةَ
 * الرحلةِ ألبتّةَ** ولا يوقفُها ولا يُنهيها: الفريقُ يقرَّرُ. وما كانَ مكتوباً
 * أعلاه من أنَّ نجدةَ السائقِ **دَينٌ مُعلَنٌ** **باقٍ وصفاً لِما كانَ**: ذاكَ
 * كانَ لأنَّ مسارَ `F2-10` يُركِّبُ الدورَ راكباً حرفاً، وقد صارَ للسائقِ
 * حاكمُهُ بدورِهِ (`GET /v1/driver/safety/sos`) بلا تركيبِ دورٍ في الشاشةِ.
 *
 * ## إضافةُ `WR-31` (2026-11-03)
 *
 * صارَ للسائقِ **زرُّ «قطعُ الرحلةِ» الأحمرُ** بجانبِ زرِّ الطَورِ: قطعٌ قبلَ
 * الوصولِ (راكبٌ يعبثُ أو طارئٌ) يُنهي الطلبَ `cancelled` ويُعيدُ السائقَ
 * متاحاً ويفتحُ الملخّصَ وفيهِ تقييمُ الراكبِ.
 */

import { type KeyboardEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  MINIAPP_DEFAULT_LANGUAGE,
  type MiniAppLanguage,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { EmptyState } from "../../../system/EmptyState.tsx";
import { Glyph } from "../../../system/ui/icons.tsx";
import { UiToast } from "../../../system/ui/index.tsx";
import { openExternalLink } from "../../../tg/index.ts";
import { OrderChat } from "../../chat/OrderChat.tsx";
import type { SosSurfaceResponse, SosTriggerResponse } from "../../rider/sos/sos-contract.ts";
import { offerLineText } from "../offers/offers-view.ts";
import { driverChatLabels } from "./driver-chat-labels.ts";
import {
  abortDriverRide,
  completeDriverRide,
  type DriverActiveJobResponse,
  type DriverCannotCompleteResponse,
  markDriverArrived,
  readDriverActiveJob,
  readDriverSafetyNarrative,
  refreshDriverActiveJob,
  reportDriverCannotComplete,
  startDriverRide,
  triggerDriverSos,
} from "./job-api.ts";
import type { ApiDriverJobAction } from "./job-contract.ts";
import {
  type ActiveJobModel,
  cannotCompleteNarrativeKey,
  cannotCompleteRefusalKey,
  isRetryableJobError,
  isSosButtonDisabled,
  jobErrorKey,
  riderLanguageText,
  type SosButtonState,
  shouldReloadAfterJobError,
  sosStateKey,
  stampAgeMinutes,
  toActiveJob,
} from "./job-view.ts";

export interface JobScreenProps {
  readonly language?: MiniAppLanguage;
  readonly onBack?: () => void;
  /** `UI-4`: حينَ يرسمُ `ScreenFrame` العنوانَ (H1) لا يُكرَّرُ ههنا. الافتراضُ `true`. */
  readonly showTitle?: boolean;
  readonly readJob?: () => Promise<DriverActiveJobResponse>;
  /**
   * `WR-61` — قراءةٌ **بعدَ كتابةٍ** (`refresh` في `single-flight.ts`): تُنشَرُ بها سياسةُ
   * البثِّ الجديدةُ فوراً. وحينَ يُحقَنُ `readJob` وحدَه للاختبارِ يُستعمَلُ هوَ.
   */
  readonly refreshJob?: () => Promise<DriverActiveJobResponse>;
  readonly arrive?: (orderId: string) => Promise<unknown>;
  readonly start?: (orderId: string) => Promise<unknown>;
  readonly complete?: (orderId: string) => Promise<unknown>;
  /** (WR-31) «قطعتُ الرحلةَ» — يُحقَنُ للاختبارِ كما أخواتُه. */
  readonly abort?: (orderId: string, reason: string | null) => Promise<unknown>;
  /**
   * فعلُ «تعذّرَ الإكمالُ» (`PD-020`) — بلاغُ سلامةٍ لا تغييرُ حالةٍ، يُحقَنُ
   * في الاختبارِ ولا يُخترَعُ جوابُهُ.
   */
  readonly reportCannotComplete?: (orderId: string) => Promise<DriverCannotCompleteResponse>;
  /** قراءةُ سردِ البلاغِ القائمِ (`PD-020`) — من القاعدةِ لا من ذاكرةِ شاشةٍ. */
  readonly readSafetyNarrative?: () => Promise<SosSurfaceResponse>;
  /** إطلاقُ استغاثةِ السائقِ (`F12-22` · DEC-29) — يُحقَنُ للاختبارِ. */
  readonly triggerSos?: () => Promise<SosTriggerResponse>;
  readonly openLink?: (url: string) => unknown;
  /** يُستدعى عند إتمامِ الرحلةِ لفتحِ شاشةِ الملخصِّ (`F12-05`). */
  readonly onCompleted?: (orderId: string) => void;
  /**
   * (WR-31) يُستدعى عند قطعِ الرحلةِ لفتحِ شاشةِ الملخصِّ — وفيها تقييمُ
   * الراكبِ الذي قطعَ السائقُ رحلتَهُ معَه.
   */
  readonly onAborted?: (orderId: string) => void;
}

type JobState =
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly job: ActiveJobModel | null;
      /** لحظةُ الخادمِ وقتَ القراءةِ — أعمارُ الأختامِ تُحسَبُ منها لا من ساعةِ الجهاز. */
      readonly serverTime: string;
    }
  | { readonly kind: "failed"; readonly code: string };

type ActState =
  | { readonly kind: "idle" }
  | { readonly kind: "busy" }
  | { readonly kind: "done"; readonly key: string; readonly completedOrderId: string | undefined }
  | { readonly kind: "failed"; readonly key: string };

/**
 * `PD-020` — حالةُ قسمِ «تعذّرَ الإكمالُ». والخطوةُ الثانيةُ تُطفَأُ بعدَ كلِّ
 * إرسالٍ فلا تبقى مُسلَّحةً في خلفيّةِ شاشةِ قيادةٍ.
 */
type CannotState =
  | { readonly kind: "idle" }
  | { readonly kind: "armed" }
  | { readonly kind: "busy" }
  | { readonly kind: "refused"; readonly refusal: string }
  | { readonly kind: "failed" }
  | { readonly kind: "sent" };

/** البلاغُ القائمُ — حقلا سردٍ فحسب: الحكمُ كلُّهُ في القاعدةِ. */
type IncidentState = {
  readonly status: string;
  readonly teamDeliveryStatus: string;
} | null;

/**
 * (WR-31) حالةُ زرِّ القطعِ — خطوةُ تأكيدٍ تُطفَأُ بعدَ كلِّ محاولةٍ فلا تبقى
 * مُسلَّحةً في خلفيّةِ شاشةِ قيادةٍ، والرفضُ يُقالُ نصَّهُ لا يُخفى.
 */
type AbortState =
  | { readonly kind: "idle" }
  | { readonly kind: "armed" }
  | { readonly kind: "busy" }
  | { readonly kind: "failed"; readonly code: string };

function codeOf(thrown: unknown): string {
  if (thrown !== null && typeof thrown === "object" && "code" in thrown) {
    const code = (thrown as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "UNKNOWN";
}

/** `WR-61` — مُهلةُ توستِ النجاحِ العلويِّ: تكفي لقراءةِ سطرٍ ولا تحجبُ غرفةَ المحادثة طويلاً. */
export const SUCCESS_TOAST_MS = 4000;

const DONE_KEY: Readonly<Record<ApiDriverJobAction, string>> = {
  MARK_ARRIVED: "driver.job.done.MARK_ARRIVED",
  START_RIDE: "driver.job.done.START_RIDE",
  COMPLETE_RIDE: "driver.job.done.COMPLETE_RIDE",
};

function StampRow({
  labelKey,
  value,
  serverTime,
  t,
}: {
  readonly labelKey: string;
  readonly value: string | null;
  readonly serverTime: string;
  readonly t: (key: string) => string;
}) {
  // لوحة 06 (D3): لا يُعرَضُ ختمُ ISO خامٌّ. العمرُ يُقاسُ من لحظةِ الخادمِ نفسِها، وما لا يُقاسُ
  // (ختمٌ معطوبٌ أو في المستقبلِ) يُقالُ «لم يُسجَّل» ولا يُخترَعُ له عمر.
  const age = value === null ? null : stampAgeMinutes(value, serverTime);
  return (
    <p className={age === null ? "djb__stamp djb__stamp--absent" : "djb__stamp"}>
      {t(labelKey)}:{" "}
      {age === null ? (
        t("driver.job.stamp.none")
      ) : (
        <time dateTime={value ?? undefined}>
          {age === 0
            ? t("driver.job.stamp.justNow")
            : t("driver.job.stamp.ago").replace("{minutes}", String(age))}
        </time>
      )}
    </p>
  );
}

export function JobScreen({
  language = MINIAPP_DEFAULT_LANGUAGE,
  onBack,
  showTitle = true,
  readJob = readDriverActiveJob,
  refreshJob,
  arrive = markDriverArrived,
  start = startDriverRide,
  complete = completeDriverRide,
  abort = abortDriverRide,
  reportCannotComplete = reportDriverCannotComplete,
  readSafetyNarrative = readDriverSafetyNarrative,
  triggerSos = triggerDriverSos,
  openLink = (url: string) => openExternalLink(url),
  onCompleted,
  onAborted,
}: JobScreenProps) {
  const t = miniAppTranslator(language);
  const formId = useId();
  const readAfterWrite =
    refreshJob ?? (readJob === readDriverActiveJob ? refreshDriverActiveJob : readJob);
  const [state, setState] = useState<JobState>({ kind: "loading" });
  const [act, setAct] = useState<ActState>({ kind: "idle" });
  /** `WR-51` — إقرارُ السائقِ بالاتفاقِ على الأجرة قبلَ «بدء الرحلة» (لا يُحفَظ: يُسألُ لكلِّ رحلة). */
  const [fareAgreed, setFareAgreed] = useState(false);
  const [cannot, setCannot] = useState<CannotState>({ kind: "idle" });
  const [incident, setIncident] = useState<IncidentState>(null);
  /** حالةُ زرِّ الاستغاثةِ (`DEC-29`) — النموذجُ المشتركُ في `job-view.ts` لا نوعٌ محلّيٌّ ثانٍ (ADR 0324). */
  const [sos, setSos] = useState<SosButtonState>({ kind: "idle" });
  /**
   * `WR-61` (ADR 0324) — التركيزُ يتبعُ الخطوةَ: عندَ التسليحِ ينتقلُ إلى زرِّ التأكيدِ (لوحةُ
   * المفاتيحِ وقارئُ الشاشةِ يبلغانِ السؤالَ مباشرةً)، وعندَ التراجعِ يعودُ إلى زرِّ الاستغاثة.
   */
  const sosConfirmRef = useRef<HTMLButtonElement | null>(null);
  const sosArmRef = useRef<HTMLButtonElement | null>(null);
  const sosWasArmed = useRef(false);
  // (WR-31) القطعُ حالةٌ مستقلّةٌ عن أفعالِ الطورِ: هدمٌ مؤكَّدٌ لا يُخلَطُ بها.
  const [abortState, setAbortState] = useState<AbortState>({ kind: "idle" });
  const [abortReason, setAbortReason] = useState("");
  /** `WR-61` — توستُ النجاحِ في أعلى الشاشةِ: يُغلَقُ بزرِّه أو بعدَ مُهلةٍ قصيرة. */
  const [toastOpen, setToastOpen] = useState(false);
  const [exceptionsPinned, setExceptionsPinned] = useState(false);
  const doneKey = act.kind === "done" ? act.key : null;
  useEffect(() => {
    if (doneKey === null) return;
    setToastOpen(true);
    const timer = setTimeout(() => setToastOpen(false), SUCCESS_TOAST_MS);
    return () => clearTimeout(timer);
  }, [doneKey]);

  /**
   * `WR-61` (مراجعةُ المالك) — مَهمّةٌ **أخرى** (`job.orderId` تغيّرَ) تُصفِّرُ نتيجةَ الفعلِ وتوستَها:
   * نجاحُ مَهمّةٍ سابقةٍ لا يُقالُ على شاشةِ مَهمّةٍ جديدة. أمّا انتهاءُ المَهمّةِ (`job: null`
   * بعدَ «أنهِ الرحلة») فيُغلِقُ التوستَ ويُبقي نتيجةَ الفعلِ: منها يُقالُ زرُّ الملخّصِ (ADR 0249 · D4).
   * وطورُ التحميلِ بينَ قراءتَين ليسَ تغيُّراً.
   */
  const readyOrderId = state.kind === "ready" ? (state.job?.orderId ?? null) : undefined;
  const lastOrderId = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (readyOrderId === undefined) return;
    const previous = lastOrderId.current;
    lastOrderId.current = readyOrderId;
    if (previous === undefined || previous === readyOrderId) return;
    setToastOpen(false);
    if (readyOrderId !== null) setAct({ kind: "idle" });
  }, [readyOrderId]);

  useEffect(() => {
    if (sos.kind === "armed") {
      sosWasArmed.current = true;
      sosConfirmRef.current?.focus();
    } else if (sosWasArmed.current && sos.kind === "idle") {
      sosWasArmed.current = false;
      sosArmRef.current?.focus();
    } else {
      sosWasArmed.current = false;
    }
  }, [sos.kind]);

  /**
   * سردُ البلاغِ القائمِ (`PD-020`) — يُقرأُ **من القاعدةِ** في كلِّ تركيبٍ
   * وبعدَ كلِّ إرسالٍ، فلا تُخمِّنُ الشاشةُ ما صارَ. وفشلُ قراءتِهِ لا يُخفي
   * القسمَ ولا يوقفُ الفعلَ: السردُ سياقٌ يُقالُ، والفعلُ بابُهُ مفتوحٌ.
   */
  const refreshNarrative = useCallback(async () => {
    try {
      const response = await readSafetyNarrative();
      const i = response.found ? (response.incident ?? null) : null;
      setIncident(
        i === null ? null : { status: i.status, teamDeliveryStatus: i.teamDeliveryStatus },
      );
    } catch {
      setIncident(null);
    }
  }, [readSafetyNarrative]);

  const sendCannot = useCallback(
    async (orderId: string) => {
      setCannot({ kind: "busy" });
      try {
        const response = await reportCannotComplete(orderId);
        if (response.accepted) {
          // «بلاغُكَ الأوّلُ قائمٌ» نجاحٌ لا فشلٌ — والسردُ يُقرأُ بعدها من القاعدةِ.
          setCannot({ kind: "sent" });
          await refreshNarrative();
        } else {
          setCannot({ kind: "refused", refusal: response.refusal });
        }
      } catch {
        setCannot({ kind: "failed" });
      }
    },
    [refreshNarrative, reportCannotComplete],
  );

  const load = useCallback(
    async (after: "mount" | "write" = "mount") => {
      setState({ kind: "loading" });
      try {
        const response = await (after === "write" ? readAfterWrite() : readJob());
        const job = response.job === null ? null : toActiveJob(response.job);
        setState({ kind: "ready", job, serverTime: response.server_time });
        // `PD-020` — سردُ بلاغٍ قائمٍ يُقرأُ مع المَهمّةِ: سائقٌ عادَ إلى شاشةٍ
        // بعدَ بلاغٍ يجدُ أثرَهُ، لا شاشةً تقولُ إنَّ شيئاً لم يقعْ.
        if (job !== null) void refreshNarrative();
      } catch (thrown) {
        setState({ kind: "failed", code: codeOf(thrown) });
      }
    },
    [readJob, readAfterWrite, refreshNarrative],
  );

  /** `WR-61` (ADR 0324) — `Escape` على زرَّي التأكيدِ تراجعٌ كزرِّ «تراجع» الظاهر. */
  const cancelSosOnEscape = useCallback((event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    setSos({ kind: "idle" });
  }, []);

  const sendSos = useCallback(async () => {
    setSos({ kind: "busy" });
    try {
      const response = await triggerSos();
      if (response.ok && response.accepted) {
        setSos({ kind: "sent", created: response.created });
      } else if (response.ok && !response.accepted) {
        setSos({ kind: "refused", refusal: response.refusal });
      } else {
        setSos({ kind: "failed" });
      }
      void refreshNarrative();
    } catch {
      setSos({ kind: "failed" });
    }
  }, [triggerSos, refreshNarrative]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * (WR-31) «قطعتُ الرحلةَ» — قطعٌ مؤكَّدٌ بخطوتَينِ لا يُخالطُهُ زرُّ طورٍ: يُقالُ
   * نصُّ رفضِهِ ولا يُخفى، والقاعدةُ حكمتْ فلا يُعادُ الضغطُ على قطعٍ خُتِمَ.
   */
  const sendAbort = useCallback(
    async (job: ActiveJobModel) => {
      setAbortState({ kind: "busy" });
      const reason = abortReason.trim() === "" ? null : abortReason.trim();
      try {
        await abort(job.orderId, reason);
        setAbortState({ kind: "idle" });
        setAbortReason("");
        // `WR-61`: القطعُ يُنهي الرحلةَ فتتبدّلُ سياسةُ البثِّ — تُقرأُ فوراً لا بعدَ عشرِ نبضات.
        void readAfterWrite().catch(() => undefined);
        // **القاعدةُ حكمتْ**: المَهمّةُ انتهَت قطعًا — إلى الملخّصِ وفيه تقييمُ
        // الراكبِ، لا يُنتظَرُ ضغطُ زرِّ «الملخّصِ» بعدَ زرِّ القطعِ.
        if (onAborted !== undefined) onAborted(job.orderId);
      } catch (thrown) {
        const code = codeOf(thrown);
        setAbortState({ kind: "failed", code });
        if (shouldReloadAfterJobError(code)) await load("write");
      }
    },
    [abort, abortReason, load, onAborted, readAfterWrite],
  );

  const runAction = useCallback(
    async (job: ActiveJobModel) => {
      setAct({ kind: "busy" });
      const writer =
        job.action === "MARK_ARRIVED" ? arrive : job.action === "START_RIDE" ? start : complete;
      try {
        await writer(job.orderId);
        setAct({
          kind: "done",
          key: DONE_KEY[job.action],
          completedOrderId: job.action === "COMPLETE_RIDE" ? job.orderId : undefined,
        });
        // **القاعدةُ تقولُ الطَورَ التاليَ**: لا تُحرَّكُ الشاشةُ بتخمينٍ محليٍّ.
        // (WR-30) وبعدَ «أنهِ الرحلةَ» يُفتَحُ الملخّصُ **مباشرةً** — فيهِ تقييمُ
        // الراكبِ — لا يُدفَنُ خلفَ زرٍّ يُنسى أن يُضغَطَ.
        if (job.action === "COMPLETE_RIDE" && onCompleted !== undefined) {
          onCompleted(job.orderId);
        }
        await load("write");
      } catch (thrown) {
        const code = codeOf(thrown);
        setAct({ kind: "failed", key: jobErrorKey(code) });
        if (shouldReloadAfterJobError(code)) await load("write");
      }
    },
    [arrive, complete, load, onCompleted, start],
  );

  if (state.kind === "loading") {
    return (
      <section
        className="djb"
        aria-labelledby={showTitle ? `${formId}-title` : undefined}
        aria-busy="true"
      >
        {showTitle ? (
          <h1 id={`${formId}-title`} className="djb__title">
            {t("driver.job.title")}
          </h1>
        ) : null}
        <p className="djb__loading">{t("driver.job.loading")}</p>
      </section>
    );
  }

  if (state.kind === "failed") {
    return (
      <section className="djb" aria-labelledby={showTitle ? `${formId}-title` : undefined}>
        {showTitle ? (
          <h1 id={`${formId}-title`} className="djb__title">
            {t("driver.job.title")}
          </h1>
        ) : null}
        <EmptyState title={t("driver.job.failed")} body={t(jobErrorKey(state.code))} />
        {isRetryableJobError(state.code) ? (
          <button type="button" className="djb__retry" onClick={() => void load()}>
            {t("driver.job.retry")}
          </button>
        ) : null}
        {onBack === undefined ? null : (
          <button type="button" className="djb__back" onClick={onBack}>
            {t("driver.job.backToBoard")}
          </button>
        )}
      </section>
    );
  }

  const completedOrderId =
    act.kind === "done" &&
    act.key === DONE_KEY.COMPLETE_RIDE &&
    onCompleted !== undefined &&
    act.completedOrderId !== undefined
      ? act.completedOrderId
      : null;

  if (state.job === null) {
    return (
      <section className="djb" aria-labelledby={showTitle ? `${formId}-title` : undefined}>
        {showTitle ? (
          <h1 id={`${formId}-title`} className="djb__title">
            {t("driver.job.title")}
          </h1>
        ) : null}
        {/*
          ADR 0249 (D4): بعدَ «أنهِ الرحلة» تُعيدُ القراءةُ `job: null` — فالمهمّةُ انتهت حقًّا.
          كانَ هذا الفرعُ يُسقِطُ نتيجةَ الفعلِ وزرَّ الملخّص، فلا يبلغُ السائقُ ملخّصَ رحلتِه.
          النتيجةُ تُقالُ هنا من حالِ الفعلِ نفسِه، لا من تخمين.
        */}
        {completedOrderId === null ? null : (
          <>
            <p className="djb__done" role="status">
              {t(DONE_KEY.COMPLETE_RIDE)}
            </p>
            <button
              type="button"
              className="djb__summary"
              onClick={() => onCompleted?.(completedOrderId)}
            >
              {t("driver.job.viewSummary")}
            </button>
          </>
        )}
        {/* `UX-5` — الفراغُ يُقالُ صراحةً ولا يُترَكُ بياضاً يُقرأُ عطلاً. */}
        <EmptyState title={t("driver.job.none.title")} body={t("driver.job.none.body")} />
        <button type="button" className="djb__retry" onClick={() => void load()}>
          {t("driver.job.refresh")}
        </button>
        {onBack === undefined ? null : (
          <button type="button" className="djb__back" onClick={onBack}>
            {t("driver.job.backToBoard")}
          </button>
        )}
      </section>
    );
  }

  const job = state.job;
  const exceptionsOpen =
    exceptionsPinned || abortState.kind !== "idle" || cannot.kind !== "idle" || incident !== null;

  return (
    <section className="djb" aria-labelledby={showTitle ? `${formId}-title` : undefined}>
      {showTitle ? (
        <h1 id={`${formId}-title`} className="djb__title">
          {t("driver.job.title")}
        </h1>
      ) : null}

      <div className="djb__hero">
        <div className="djb__head">
          <span className="djb__service">{t(job.serviceKey)}</span>
          <span className="djb__phase" role="status">
            {t(job.phaseKey)}
          </span>
        </div>

        <p className="djb__rider">
          {t("driver.job.rider")}:{" "}
          {job.riderFirstName === null || job.riderFirstName === ""
            ? t("driver.job.rider.unnamed")
            : job.riderFirstName}
          {job.riderLanguageCode === null ? null : (
            <span className="djb__rider-language">
              {" "}
              · {riderLanguageText(job.riderLanguageCode, t)}
            </span>
          )}
        </p>
      </div>

      {/*
        زرُّ الاستغاثةِ (`F12-22` · DEC-29 · ADR 0226) — مسارُ السائقِ خاصُّ بهِ
        لا يُركِّبُ دورَ الراكبِ. `WR-61` (FX-01): **شريطٌ مستقلٌّ داكنٌ في رأسِ المَهمّةِ**
        بعيداً عن زرِّ الطَورِ، وتأكيدٌ بخطوتَينِ كما في استغاثةِ الراكبِ: بلاغٌ يُوقِظُ
        فريقاً لا يُرسَلُ بلمسةٍ عابرةٍ. والخادمُ يقيّدُه صفّاً في `safety_incidents` وإشعاراً في `notification_outbox`.
      */}
      <div className="djb__sos djb__sos--top">
        {sos.kind === "sent" ? (
          <p className="djb__sos-sent" role="status">
            {t(sosStateKey(sos) ?? "driver.job.sos.sent")}
          </p>
        ) : null}
        {sos.kind === "refused" ? (
          <p className="djb__sos-refusal" role="alert">
            {t(sosStateKey(sos) ?? "driver.job.sos.refused")}
          </p>
        ) : null}
        {sos.kind === "failed" ? (
          <p className="djb__sos-failed" role="alert">
            {t(sosStateKey(sos) ?? "driver.job.sos.failed")}
          </p>
        ) : null}
        {sos.kind === "armed" ? (
          // `WR-61` (ADR 0324) — التركيزُ ينتقلُ إلى زرِّ التأكيدِ، وقارئُ الشاشةِ يقولُ السؤالَ معه
          // (`aria-describedby`)، و`Escape` تراجعٌ كزرِّ «تراجع» الظاهرِ. لا مُهلةَ إلغاءٍ تلقائيّة.
          <div className="djb__sos-confirm">
            <p id={`${formId}-sos-question`} className="djb__sos-question">
              {t(sosStateKey(sos) ?? "driver.job.sos.confirmQuestion")}
            </p>
            <button
              ref={sosConfirmRef}
              type="button"
              className="djb__sos-button"
              aria-describedby={`${formId}-sos-question`}
              onKeyDown={cancelSosOnEscape}
              onClick={() => void sendSos()}
            >
              {t("driver.job.sos.confirmSend")}
            </button>
            <button
              type="button"
              className="djb__sos-cancel"
              onKeyDown={cancelSosOnEscape}
              onClick={() => setSos({ kind: "idle" })}
            >
              {t("driver.job.sos.confirmCancel")}
            </button>
          </div>
        ) : sos.kind === "busy" ? (
          <button
            type="button"
            className="djb__sos-button djb__sos-button--busy"
            disabled={isSosButtonDisabled(sos)}
            aria-busy="true"
          >
            {t("driver.job.sos.sending")}
          </button>
        ) : sos.kind === "sent" ? (
          <button type="button" className="djb__sos-button" disabled={isSosButtonDisabled(sos)}>
            {t("driver.job.sos.sent")}
          </button>
        ) : (
          <button
            ref={sosArmRef}
            type="button"
            className="djb__sos-button"
            disabled={isSosButtonDisabled(sos)}
            onClick={() => setSos({ kind: "armed" })}
          >
            {t("driver.job.sos.label")}
          </button>
        )}
      </div>

      {/* WR-04: غرفةُ المحادثةِ مع الراكبِ — على المهمّةِ نفسِها لا في شاشةٍ منفصلة.
          `WR-54` (ADR 0316): ملتصقةٌ بأعلى الشاشةِ كي تُرى «رسالةٌ جديدة» أثناءَ النزول. */}
      <div className="djb__chat-dock">
        <OrderChat
          orderId={job.orderId}
          nudgeLabel={t("driver.job.chat.nudge")}
          statusText={t(job.phaseKey)}
          labels={driverChatLabels(t)}
        />
        {/*
          `WR-61` (FX-01) — توستُ النجاحِ («سُجّل وصولك» · «بدأت الرحلة») في **أعلى الشاشة**
          لا أسفلَها: زرُّ الطَورِ في أسفلِ المحتوى، ونجاحُه كانَ يُقالُ تحتَ الشريطِ السفليِّ فلا يُرى.
          ومراجعةُ المالكِ: داخلَ الغرفةِ الملتصقةِ وتحتَ شريطِها — يلتصقُ معها ولا يُغطّيها ولا الاستغاثة.
        */}
        {act.kind === "done" && toastOpen ? (
          <div className="djb__toast">
            <UiToast
              tone="ok"
              message={t(act.key)}
              dismiss={{
                label: t("driver.job.toast.dismiss"),
                onDismiss: () => setToastOpen(false),
              }}
            />
          </div>
        ) : null}
      </div>

      {/* `WR-05` — معنى المبلغِ بعدَ القبول: ما اتّفقَ عليه الراكبُ في طلبِه. */}
      {job.offerTerms === null ? null : (
        <p className="dof__offer-terms">{offerLineText(t, job.offerTerms)}</p>
      )}

      <div className="djb__stop djb__stop--pickup">
        <p className="djb__place">
          {t("driver.job.pickup")}: {job.pickup.label ?? t("driver.job.place.unnamed")}
        </p>
        <p className="djb__coords">
          {job.pickup.latitude} , {job.pickup.longitude}
        </p>
        {/* `LOC-TRUST-01`: ملاحظاتُ المكانِ ورابطُ الراكبِ الأصليُّ حرفاً، وفتحُه. */}
        {job.pickup.notes === null ? null : (
          <p className="djb__notes">
            {t("driver.job.place.notes")}: {job.pickup.notes}
          </p>
        )}
        {job.pickup.link === null ? null : (
          <p className="djb__coords">
            {t("driver.job.place.link")}: {job.pickup.link}
          </p>
        )}
        {job.pickup.openUrl === null ? null : (
          <button
            type="button"
            className="djb__navigate"
            onClick={() => openLink(job.pickup.openUrl ?? "")}
          >
            {t("driver.job.openPickup")}
          </button>
        )}
      </div>
      <div className="djb__stop djb__stop--dropoff">
        <p className="djb__place">
          {t("driver.job.dropoff")}:{" "}
          {job.dropoff === null
            ? t("driver.job.place.none")
            : (job.dropoff.label ?? t("driver.job.place.unnamed"))}
        </p>
        {job.dropoff?.notes == null ? null : (
          <p className="djb__notes">
            {t("driver.job.place.notes")}: {job.dropoff.notes}
          </p>
        )}
        {job.dropoff?.link == null ? null : (
          <p className="djb__coords">
            {t("driver.job.place.link")}: {job.dropoff.link}
          </p>
        )}
        {job.dropoff?.openUrl == null ? null : (
          <button
            type="button"
            className="djb__navigate"
            onClick={() => openLink(job.dropoff?.openUrl ?? "")}
          >
            {t("driver.job.openDropoff")}
          </button>
        )}
      </div>

      <div className="djb__facts">
        <p className="djb__notes">
          {t("driver.job.notes")}:{" "}
          {job.notes === null || job.notes === "" ? t("driver.job.noNotes") : job.notes}
        </p>

        <StampRow
          labelKey="driver.job.stamp.matchedAt"
          value={job.matchedAt}
          serverTime={state.serverTime}
          t={t}
        />
        <StampRow
          labelKey="driver.job.stamp.arrivedAt"
          value={job.arrivedAt}
          serverTime={state.serverTime}
          t={t}
        />
        <StampRow
          labelKey="driver.job.stamp.startedAt"
          value={job.startedAt}
          serverTime={state.serverTime}
          t={t}
        />
      </div>

      <div className="djb__actions">
        {/* الملاحةُ **خارجَ التطبيقِ**: رابطٌ يُنقَرُ، لا خريطةٌ تُحمَّلُ. */}
        <button
          type="button"
          className="djb__navigate"
          onClick={() => {
            openLink(job.navigateTo.navigationUrl);
          }}
        >
          <Glyph name="navigate" className="djb__navigate-icon" />
          {t("driver.job.navigate")}
        </button>
        {/*
          `WR-51` (ADR 0313) — «بدون سعر» أو «سعر مقترح»: لا تبدأُ الرحلةُ قبلَ أن يُقِرَّ السائقُ بأنَّه
          اتفقَ مع الراكبِ على الأجرة. والمنصّةُ لا تفرضُ مبلغاً — الإقرارُ بالاتفاقِ لا بالرقم.
        */}
        {job.fareAgreementRequired ? (
          <label className="djb__fare-agree">
            <input
              type="checkbox"
              checked={fareAgreed}
              onChange={(event) => setFareAgreed(event.target.checked)}
            />
            <span>{t("driver.job.fareAgreement.confirm")}</span>
          </label>
        ) : null}
        <button
          type="button"
          className="djb__advance"
          disabled={act.kind === "busy" || (job.fareAgreementRequired && !fareAgreed)}
          data-nudge={`job-advance-${job.orderId}-${job.actionLabelKey}`}
          data-nudge-kind="step"
          data-nudge-delay="60000"
          data-nudge-label={t("guide.nudge.nextStep")}
          onClick={() => void runAction(job)}
        >
          {t(job.actionLabelKey)}
        </button>
        {job.fareAgreementRequired && !fareAgreed ? (
          <p className="djb__fare-hint">{t("driver.job.fareAgreement.hint")}</p>
        ) : null}
      </div>

      {/*
        `WR-61` (FX-01) — لوحُ الاستثناءاتِ: «قطع الرحلة» و«تعذّر الإكمال» **مطويّانِ** خلفَ
        بابٍ يُفتَحُ عمداً، بعيداً عن زرِّ الطَورِ، ولكلٍّ منهما تأكيدُه بخطوتَين بعدَ فتحِه.
        وبلاغٌ قائمٌ أو ردٌّ يُقالُ يفتحُ اللوحَ بنفسِه فلا يُخفى أثرٌ وقع.
      */}
      <div className="djb__exceptions">
        <button
          type="button"
          className="djb__exceptions-toggle"
          aria-expanded={exceptionsOpen}
          aria-controls={`${formId}-exceptions`}
          onClick={() => setExceptionsPinned((open) => !open)}
        >
          {t("driver.job.exceptions.label")}
        </button>
        {exceptionsOpen ? (
          <div id={`${formId}-exceptions`} className="djb__exceptions-body">
            {/*
          (WR-31) زرُّ القطعِ الأحمرُ — `WR-61`: داخلَ لوحِ الاستثناءاتِ لا بجوارِ زرِّ الطَورِ،
          فقطعٌ قبلَ الوصولِ (راكبٌ يعبثُ أو طارئٌ) يمرُّ بفتحِ اللوحِ ثمَّ تأكيدٍ بخطوتَين.
        */}
            {job.canAbort && abortState.kind === "idle" ? (
              <button
                type="button"
                className="djb__abort"
                disabled={act.kind === "busy"}
                onClick={() => setAbortState({ kind: "armed" })}
              >
                {t("driver.job.abort.label")}
              </button>
            ) : null}
            {/*
            (WR-31) تأكيدُ القطعِ بخطوتَينِ — سببٌ حُرٌّ اختياريٌّ يُقيَّدُ في السجلِّ،
            والرفضُ يُقالُ نصَّهُ والشاشةُ تُعيدُ القراءةَ إن كانَ ما فيها أقدمَ.
          */}
            {job.canAbort &&
            (abortState.kind === "armed" ||
              abortState.kind === "busy" ||
              abortState.kind === "failed") ? (
              <div className="djb__abort-confirm">
                {abortState.kind === "failed" ? (
                  <p className="djb__abort-error" role="alert">
                    {t(jobErrorKey(abortState.code))}
                  </p>
                ) : null}
                <p className="djb__abort-question">{t("driver.job.abort.confirmQuestion")}</p>
                <input
                  className="djb__abort-reason"
                  type="text"
                  value={abortReason}
                  maxLength={500}
                  placeholder={t("driver.job.abort.reasonPlaceholder")}
                  onChange={(event) => setAbortReason(event.target.value)}
                />
                <button
                  type="button"
                  className="djb__abort-send"
                  disabled={abortState.kind === "busy"}
                  onClick={() => void sendAbort(job)}
                >
                  {t("driver.job.abort.confirmSend")}
                </button>
                <button
                  type="button"
                  className="djb__abort-cancel"
                  disabled={abortState.kind === "busy"}
                  onClick={() => setAbortState({ kind: "idle" })}
                >
                  {t("driver.job.abort.cancel")}
                </button>
              </div>
            ) : null}

            {/*
            قسمُ «تعذّرَ الإكمالُ» (`PD-020` · `ADR 0159`) — بلاغُ سلامةٍ لا تغييرُ
            حالةٍ: يُعرَضُ في المَهمّةِ قبلَ الإكمالِ لا في طَورٍ دونَ طَورٍ، لأنَّ
            العجزَ لا يُنتَظِرُ ختمَ وصولٍ. وتأكيدٌ بخطوتَينِ كما في استغاثةِ الراكبِ:
            بلاغٌ يُوقِظُ فريقاً لا يُرسَلُ بلمسةٍ عابرةٍ.
          */}
            <div className="djb__cannot">
              {incident !== null && (
                <p className="djb__cannot-narrative" role="status">
                  {t(cannotCompleteNarrativeKey(incident.status, incident.teamDeliveryStatus))}
                </p>
              )}
              {cannot.kind === "sent" ? (
                <p className="djb__cannot-sent" role="status">
                  {t("driver.job.cannotComplete.sent")}
                </p>
              ) : null}
              {cannot.kind === "refused" ? (
                <p className="djb__cannot-refusal" role="alert">
                  {t(cannotCompleteRefusalKey(cannot.refusal))}
                </p>
              ) : null}
              {cannot.kind === "failed" ? (
                <p className="djb__cannot-failed" role="alert">
                  {t("driver.job.cannotComplete.failed")}
                </p>
              ) : null}
              {cannot.kind === "armed" || cannot.kind === "busy" ? (
                <div className="djb__cannot-confirm">
                  <p className="djb__cannot-question">
                    {t("driver.job.cannotComplete.confirmQuestion")}
                  </p>
                  <button
                    type="button"
                    className="djb__cannot-send"
                    disabled={cannot.kind === "busy"}
                    onClick={() => void sendCannot(job.orderId)}
                  >
                    {t("driver.job.cannotComplete.confirmSend")}
                  </button>
                  <button
                    type="button"
                    className="djb__cannot-cancel"
                    disabled={cannot.kind === "busy"}
                    onClick={() => setCannot({ kind: "idle" })}
                  >
                    {t("driver.job.cannotComplete.cancel")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="djb__cannot-arm"
                  onClick={() => setCannot({ kind: "armed" })}
                >
                  {t("driver.job.cannotComplete.label")}
                </button>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {act.kind === "done" &&
      act.key === DONE_KEY.COMPLETE_RIDE &&
      onCompleted !== undefined &&
      act.completedOrderId !== undefined ? (
        <button
          type="button"
          className="djb__summary"
          onClick={() => onCompleted(act.completedOrderId as string)}
        >
          {t("driver.job.viewSummary")}
        </button>
      ) : null}
      {act.kind === "failed" ? (
        <p className="djb__error" role="status">
          {t(act.key)}
        </p>
      ) : null}

      {onBack === undefined ? null : (
        <button type="button" className="djb__back" onClick={onBack}>
          {t("driver.job.backToBoard")}
        </button>
      )}
    </section>
  );
}
