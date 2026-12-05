/**
 * الغرض: شاشةُ الترحيبِ والموافقاتِ `SR-01` — ثلاثةُ أسطرٍ تشرحُ الخدمةَ، واختيارُ
 *   لغةٍ، وموافقتانِ **منفصلتانِ** تُسجَّلُ كلٌّ منهما بختمٍ من الخادمِ، وفعلٌ
 *   أساسيٌّ واحدٌ (البند `F2-01` · القسمان 9.5 و9.12).
 * الحالة: منفّذ فعلياً — البند `F2-01`.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/welcome (حزمة `rider-home` — 9.4)
 * يُتوقع أن يستخدمه لاحقاً: `RiderRoot` يُركِّبُه قبلَ أيِّ شاشةِ منتَجٍ، وسيصيرُ
 *   عبورُه شرطاً لشاشةِ الطلبِ في `F2-02`.
 * ملاحظات مستقبلية: نصُّ الوثيقتَينِ كاملاً (لا ملخَّصُهما) يحتاجُ صفحةً وعنواناً
 *   ثابتاً لكلِّ إصدارٍ — بندٌ قانونيٌّ مستقلٌّ، والزرُّ إليه لا يُرسَمُ اليومَ لأنَّه
 *   لا يؤدّي إلى شيءٍ (UX-8).
 *
 * ## ما لا تفعلُه هذه الشاشةُ عن قصدٍ
 *
 *   ــ **لا تطلبُ إذنَ موقعٍ ولا إشعاراتٍ**: القسم 9.12 «كلُّ إذنٍ في لحظةِ
 *      الحاجةِ إليه»، والترحيبُ لا يحتاجُ أيَّهما (ADR 0093). والنصُّ يقولُ ذلكَ
 *      للمستخدمِ صراحةً بدلَ أن يسكتَ عنه.
 *   ــ **لا تجمعُ الموافقتَينِ في مربَّعٍ واحدٍ** ولا في زرٍّ واحدٍ: القسم 9.12
 *      يُوجِبُ فصلَهما، وكلُّ نداءٍ يُسجِّلُ وثيقةً واحدةً بإصدارِها.
 *   ــ لا تُتيحُ «ابدأ» قبلَ اكتمالِ ما يُطلَبُ، ولا تُخفيه: زرٌّ معطَّلٌ بسببٍ
 *      مكتوبٍ أصدقُ من زرٍّ غائبٍ بلا تفسيرٍ (UX-5).
 *   ــ لا تحسبُ «اكتملَت» عندَها: `satisfied` من الخادمِ بعدَ إعادةِ قراءةِ السجلِّ.
 *   ــ **لا تحفظُ اللغةَ في الحسابِ** مباشرةً: بل تُمرِّرُها عبر `saveLanguagePreference`
 *      إلى من يصِلُ الخادمَ (`PD-030`)، فإن غابَ المنفذُ فاللغةُ محليّةٌ فحسبُ.
 *   ــ لا تحملُ نصّاً عربيّاً داخلَ المكوّنِ: كلُّ حرفٍ من `shared/i18n/miniapp`.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  directionFor,
  isMiniAppLanguage,
  MINIAPP_DEFAULT_LANGUAGE,
  MINIAPP_LANGUAGES,
  type MiniAppLanguage,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import {
  classifyFailure,
  failureFromThrown,
  shouldProbeReachability,
} from "../../../system/failure.ts";
import { deviceOnline, probeReachability } from "../../../system/health.ts";
import { Skeleton } from "../../../system/Skeleton.tsx";
import { SystemScreen } from "../../../system/SystemScreen.tsx";
import type { ScreenState } from "../../../system/state-text.ts";
import { fetchConsentStatus, submitConsent } from "./consent-api.ts";
import {
  alreadyOnboarded,
  type ConsentApiStatus,
  type ConsentRow,
  consentErrorKey,
  consentRows,
  isRetryable,
  noticeOnly,
  outstandingRows,
  recordPendingInOrder,
} from "./consent-view.ts";
import { riderSurfaceTimingAttribute } from "./surface-timing.ts";

export interface WelcomeScreenProps {
  /** يُحقَنُ كي يُختبَرَ المكوّنُ بلا شبكةٍ ولا `fetch` مُرقَّعٍ. */
  readonly loadStatus?: () => Promise<ConsentApiStatus>;
  readonly recordOne?: (kind: string, version: string) => Promise<unknown>;
  /** يُنادى حينَ تكتملُ الموافقاتُ ويضغطُ المستخدمُ الفعلَ الأساسيَّ. */
  readonly onProceed?: () => void;
  readonly initialLanguage?: MiniAppLanguage;
  /**
   * حفظُ اللغةِ في الحسابِ (`PD-030`). إن وُجِدَ نُودِيَ عندَ كلِّ اختيارِ لغةٍ،
   * وإن غابَ فاللغةُ محليّةٌ فحسبُ (شاشةُ الترحيبِ قد تُرى قبلَ التسجيلِ).
   */
  readonly saveLanguagePreference?: (language: MiniAppLanguage) => Promise<void>;
}

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly status: ConsentApiStatus }
  /** فشلٌ يُصنَّفُ حالةَ نظامٍ (9.7): انقطاعٌ · تعطّلٌ · جلسةٌ. */
  | { readonly kind: "screen"; readonly screen: ScreenState }
  /** رفضٌ يخصُّ الموافقاتَ نفسَها: مفتاحُ نصٍّ لا شاشةُ نظامٍ. */
  | { readonly kind: "rejected"; readonly code: string };

/** رمزُ الخطأِ كما يُصدِرُه حدُّ API — ولا يُقرأُ نصُّ رسالةٍ. */
function codeOf(thrown: unknown): string | null {
  if (thrown !== null && typeof thrown === "object" && "code" in thrown) {
    const code = (thrown as { code?: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

async function screenFor(thrown: unknown): Promise<ScreenState | null> {
  const failure = failureFromThrown(thrown);
  if (failure === null) return null;
  const online = deviceOnline();
  const probe = shouldProbeReachability(failure, online) ? await probeReachability() : "not_probed";
  return classifyFailure(failure, probe, online);
}

export function WelcomeScreen({
  loadStatus = fetchConsentStatus,
  recordOne = submitConsent,
  onProceed,
  initialLanguage = MINIAPP_DEFAULT_LANGUAGE,
  saveLanguagePreference,
}: WelcomeScreenProps) {
  const [language, setLanguage] = useState<MiniAppLanguage>(initialLanguage);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [pendingKind, setPendingKind] = useState<string | null>(null);
  // R0 · ADR 0254: «أوافق وأتابع» واحدٌ يسجّلُ كلَّ وثيقةٍ معلّقةٍ بإصدارِها في طلبِها المستقلّ.
  const [acceptingAll, setAcceptingAll] = useState(false);
  const [rowError, setRowError] = useState<{ kind: string; code: string } | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const t = miniAppTranslator(language);

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    setRowError(null);
    try {
      const status = await loadStatus();
      if (mounted.current) setState({ kind: "ready", status });
    } catch (thrown) {
      const screen = await screenFor(thrown);
      if (!mounted.current) return;
      if (screen !== null) {
        setState({ kind: "screen", screen });
        return;
      }
      setState({ kind: "rejected", code: codeOf(thrown) ?? "UNKNOWN" });
    }
  }, [loadStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * `UI-WELCOME-01`: مَن وافقَ من قبلُ لا يُوقَفُ على الترحيبِ عندَ كلِّ فتحٍ — كانَ كلُّ
   * فتحٍ وكلُّ تحديثٍ يعودُ إلى «صفحةِ البدءِ» ويطلبُ «ابدأ». الحكمُ من القراءةِ
   * **الأولى** وحدَها ومن الخادمِ (`satisfied` بلا وثيقةٍ معلَّقةٍ)، فمَن وافقَ الآنَ
   * يرى «مسجَّلة» ويضغطُ «ابدأ» بنفسِه.
   */
  const firstReadJudged = useRef(false);
  useEffect(() => {
    if (state.kind === "loading" || firstReadJudged.current) return;
    firstReadJudged.current = true;
    if (state.kind !== "ready" || !onProceed) return;
    if (alreadyOnboarded(state.status)) onProceed();
  }, [state, onProceed]);

  const accept = async (row: ConsentRow) => {
    setPendingKind(row.kind);
    setRowError(null);
    try {
      await recordOne(row.kind, row.version);
      // إعادةُ القراءةِ من الخادمِ لا تعديلُ الصفِّ محلّيّاً: حالةُ التهيئةِ تُقالُ
      // من السجلِّ، وتعديلٌ متفائلٌ ههنا يعرضُ «مسجَّلة» على كتابةٍ لم تثبُت.
      await load();
    } catch (thrown) {
      const screen = await screenFor(thrown);
      if (!mounted.current) return;
      if (screen !== null) {
        setState({ kind: "screen", screen });
        return;
      }
      setRowError({ kind: row.kind, code: codeOf(thrown) ?? "UNKNOWN" });
    } finally {
      if (mounted.current) setPendingKind(null);
    }
  };

  /**
   * R0 · ADR 0254: فعلٌ واحدٌ للوثائقِ المطلوبةِ المعلّقة (`missing` و`superseded`) **بالتتابع** عبرَ العقدِ
   * القائمِ نفسِه (`POST /v1/consents` لكلِّ وثيقةٍ بإصدارِها): سجلٌّ مستقلٌّ وختمٌ من الخادمِ لكلّ وثيقة،
   * وما وُوفِقَ عليه من قبلُ لا يُعادُ إرسالُه. أوّلُ رفضٍ يوقِفُ التتابعَ ويُقالُ تحتَ وثيقتِه، والقراءةُ
   * تُعادُ فيبقى المعلّقُ وحدَه معلّقاً — وإعادةُ الضغطِ ترسلُ الباقيَ لا الكلّ. ولا متابعةَ إلّا بحكمِ الخادم.
   */
  const acceptAll = async (pending: readonly ConsentRow[]) => {
    setAcceptingAll(true);
    setRowError(null);
    const { failure } = await recordPendingInOrder(pending, recordOne, (kind) => {
      if (mounted.current) setPendingKind(kind);
    });
    if (!mounted.current) return;
    setPendingKind(null);
    if (failure !== null) {
      const screen = await screenFor(failure.thrown);
      if (!mounted.current) return;
      if (screen !== null) {
        setAcceptingAll(false);
        setState({ kind: "screen", screen });
        return;
      }
      setRowError({ kind: failure.kind, code: codeOf(failure.thrown) ?? "UNKNOWN" });
    }
    let status: ConsentApiStatus;
    try {
      status = await loadStatus();
    } catch {
      if (!mounted.current) return;
      setAcceptingAll(false);
      if (failure === null) await load();
      return;
    }
    if (!mounted.current) return;
    setState({ kind: "ready", status });
    setAcceptingAll(false);
    if (failure === null && alreadyOnboarded(status) && onProceed) onProceed();
  };

  const languagePicker = (
    <fieldset className="wc__langs">
      <legend className="sys__hint">{t("welcome.language_label")}</legend>
      {MINIAPP_LANGUAGES.map((code) => (
        <button
          key={code}
          type="button"
          className={`wc__lang${code === language ? " wc__lang--on" : ""}`}
          aria-pressed={code === language}
          onClick={() => {
            if (isMiniAppLanguage(code)) {
              setLanguage(code);
              if (saveLanguagePreference) void saveLanguagePreference(code);
            }
          }}
        >
          {t(`welcome.language.${code}`)}
        </button>
      ))}
      <p className="sys__hint">{t("welcome.language_note")}</p>
    </fieldset>
  );

  if (state.kind === "loading") {
    return (
      <section
        className="wc"
        dir={directionFor(language)}
        aria-busy="true"
        aria-labelledby="wc-title"
      >
        <h1 id="wc-title" className="wc__title">
          {t("welcome.title")}
        </h1>
        <Skeleton />
      </section>
    );
  }

  if (state.kind === "screen") {
    // شاشةُ النظامِ نصُّها من `state-text` بالعربيّةِ اليومَ (دَينٌ مُعلَنٌ في
    // `ROADMAP.md`)، فيُثبَّتُ اتجاهُها عربيّاً لا باللغةِ المختارةِ: نصٌّ عربيٌّ
    // في إطارٍ يساريٍّ يُقرأُ مقلوباً، والكذبُ في الاتجاهِ عطلٌ مرئيٌّ.
    return (
      <div dir="rtl">
        <SystemScreen language={language} state={state.screen} onAction={() => void load()} />
      </div>
    );
  }

  if (state.kind === "rejected") {
    const retryable = isRetryable(state.code);
    return (
      <section className="wc" dir={directionFor(language)} aria-labelledby="wc-title">
        <h1 id="wc-title" className="wc__title">
          {t("welcome.title")}
        </h1>
        <div className="sys" role="alert">
          <p className="sys__body">{t(consentErrorKey(state.code))}</p>
          {retryable ? (
            <button type="button" className="sys__action" onClick={() => void load()}>
              {t("welcome.retry")}
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  const rows = consentRows(state.status);
  const outstanding = outstandingRows(rows);
  const satisfied = state.status.onboarding.satisfied;
  // `WR-32`: رسائلُ الاطّلاعِ تُعرَضُ مفتوحةً فوقَ الوثائقِ، والوثائقُ كما كانت.
  const notices = rows.filter((row) => row.notice);
  const documents = rows.filter((row) => !row.notice);
  // `WR-32`: راكبٌ مسجَّلٌ لم يبقَ له إلّا رسالةٌ جديدةٌ — تُعرَضُ وحدَها بفعلٍ واحدٍ.
  const returning = noticeOnly(rows);

  const rowStatus = (row: ConsentRow) => (
    <>
      {/* الحالةُ مكتوبةٌ لا ملوّنةٌ وحدَها (UX-10). */}
      <p className="wc__doc-state">
        {pendingKind === row.kind ? t("welcome.consent_recording") : t(row.statusKey)}
      </p>
      {rowError !== null && rowError.kind === row.kind ? (
        <p className="wc__doc-error" role="alert">
          {t(consentErrorKey(rowError.code))}
        </p>
      ) : null}
    </>
  );

  const noticeCards = notices.map((row) => (
    <article key={row.kind} className="wc__notice" aria-labelledby={`wc-notice-${row.kind}`}>
      <h2 id={`wc-notice-${row.kind}`} className="wc__heading">
        {t(row.titleKey)}
      </h2>
      <p className="sys__hint">{t(row.summaryKey)}</p>
      <NoticeText text={t(row.textKey)} />
      {rowStatus(row)}
    </article>
  ));

  const primary = (
    <button
      type="button"
      className="sys__action wc__primary"
      disabled={acceptingAll || (outstanding.length === 0 && !satisfied)}
      onClick={outstanding.length > 0 ? () => void acceptAll(outstanding) : onProceed}
    >
      {acceptingAll
        ? t("welcome.consent_recording")
        : outstanding.length > 0
          ? returning
            ? t("welcome.notice_ack")
            : t("welcome.accept_all")
          : t("welcome.start")}
    </button>
  );

  return (
    <section className="wc" dir={directionFor(language)} aria-labelledby="wc-title">
      <h1 id="wc-title" className="wc__title">
        {t("welcome.title")}
      </h1>
      {/* `DEC-19`: عنصرُ قياسِ «زمنِ بلوغِ سطحِ الراكبِ المرسومِ» — هنا وحدَه، في الحالةِ الجاهزةِ لا التحميلِ. */}
      <p className="sys__body" {...riderSurfaceTimingAttribute}>
        {t("welcome.line1")}
      </p>
      {returning ? (
        // `WR-32`: الراكبُ المسجَّلُ يُطمأَنُ أوّلاً — موافقاتُه محفوظةٌ ولا تسجيلَ جديداً.
        <p className="sys__hint">{t("welcome.notice_returning_hint")}</p>
      ) : (
        <>
          <p className="sys__body">{t("welcome.line2")}</p>
          <p className="sys__body">{t("welcome.line3")}</p>
        </>
      )}

      {languagePicker}

      {noticeCards}

      {returning ? (
        <p className="sys__hint">{t("welcome.notice_ack_note")}</p>
      ) : (
        <>
          <h2 className="wc__heading">{t("welcome.consents_heading")}</h2>
          <p className="sys__hint">{t("welcome.consent_required_hint")}</p>

          <ul className="wc__docs">
            {documents.map((row) => {
              const busy = pendingKind === row.kind;
              const done = row.state === "satisfied";
              return (
                <li key={row.kind} className="wc__doc">
                  <h3 className="wc__doc-title">{t(row.titleKey)}</h3>
                  <p className="sys__hint">{t(row.summaryKey)}</p>
                  <details className="wc__doc-text">
                    <summary>{t("welcome.consent_read_full")}</summary>
                    <pre className="wc__doc-text-body">{t(row.textKey)}</pre>
                  </details>
                  {rowStatus(row)}
                  {done || row.required ? null : (
                    <button
                      type="button"
                      className="sys__action"
                      disabled={busy}
                      onClick={() => void accept(row)}
                      aria-label={`${t("welcome.accept_aria_prefix")} ${t(row.titleKey)}`}
                    >
                      {t("welcome.accept")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          <p className="sys__hint">{t("welcome.location_note")}</p>

          {outstanding.length > 0 ? (
            <p className="sys__hint">{t("welcome.accept_all_note")}</p>
          ) : null}
        </>
      )}
      {primary}

      {returning ? null : (
        <section className="wc__after">
          <h2 className="wc__heading">{t("welcome.after_consent_heading")}</h2>
          <p className="sys__hint">{t("welcome.after_consent_body")}</p>
        </section>
      )}
    </section>
  );
}

export default WelcomeScreen;

const BULLET = /^\s*•\s*/;

/**
 * WR-77: نصُّ الإشعارِ المعتمدُ أسطرًا؛ والأسطرُ المبدوءةُ بـ«•» تُجمَعُ قائمةً (`<ul>`) فتُزاحُ إزاحةً معلّقة —
 * كانت «•» يدويّةً في `pre-line` فيلتفُّ السطرُ الثاني من البندِ تحتَ النقطة. لا كلمةَ من النصِّ تتغيّر:
 * تُنزَعُ النقطةُ وحدَها وتصيرُ علامةَ القائمة.
 */
export function NoticeText({ text }: { readonly text: string }) {
  const blocks: ({ kind: "line"; text: string } | { kind: "list"; items: string[] })[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    if (BULLET.test(line)) {
      const last = blocks[blocks.length - 1];
      const item = line.replace(BULLET, "");
      if (last?.kind === "list") last.items.push(item);
      else blocks.push({ kind: "list", items: [item] });
    } else blocks.push({ kind: "line", text: line });
  }
  return (
    <div className="wc__notice-body">
      {blocks.map((block, i) =>
        block.kind === "line" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: نصٌّ ثابتٌ لا يُعادُ ترتيبُه
          <p key={i} className="wc__notice-line">
            {block.text}
          </p>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: نصٌّ ثابتٌ لا يُعادُ ترتيبُه
          <ul key={i} className="wc__notice-list">
            {block.items.map((item, j) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: نصٌّ ثابتٌ لا يُعادُ ترتيبُه
              <li key={j}>{item}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
