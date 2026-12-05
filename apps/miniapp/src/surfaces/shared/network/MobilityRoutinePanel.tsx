/**
 * الغرض: «رحلاتُ دائرتي المتكرّرة» في «شبكتي» — تأكيدُ الصباحِ للمالك، وتأكيدُ السائقِ واعتذارُه الطارئ،
 *   وبديلُ Wasla Move ليومٍ سُلِّم، وإيقافُ الجدولِ واستئنافُه وإنهاؤه، والتوابعُ المُدارون، وما أُشاهدُه
 *   اليومَ في نافذتِه — WR-66 (ADR 0328).
 * الحالة: منفّذ فعلياً. `WR-67` (ADR 0329): إنشاءُ الجدولِ من الواجهةِ (`RoutineCreateForm.tsx` بمنتقي
 *   الخريطة)، و«اطلب الرحلة الآن» في بديلِ Wasla Move يُسلِّمُ الالتقاطَ والوجهةَ إلى شاشةِ الطلبِ معبّأتين
 *   (`onRequestRide` — الراكبُ وحدَه؛ سطحُ السائقِ يبقى بالعرضِ النصّيّ).
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network (حزمةُ `wasla-network` المؤجَّلة)
 * يُستخدم من: شاشتَي «شبكتي» للراكبِ والسائق، بعدَ «شبكة الثقة».
 *
 * الأزرارُ تُعرَضُ بحسبِ الدورِ والحالةِ كما يقولُها الخادم، والحكمُ الأخيرُ له: رفضٌ يصلُ رمزًا من
 * القائمةِ المغلقةِ فيُعرَضُ ثمَّ تُعادُ القراءة.
 */

import { latinDigitsLocale } from "../../../system/latin-digits.ts";
import "../../../../../../packages/shared/i18n/miniapp/ar-parts/wasla-network.ts";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { MiniAppLanguage } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import {
  MINIAPP_DEFAULT_LANGUAGE,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import {
  linkMoveOrderReliably,
  MOBILITY_API,
  type MobilityApi,
  type MobilityCommand,
  type MobilityOutcome,
  type MobilityOverview,
  type MobilityRoutine,
  type MoveIntent,
  type MoveOrderCandidate,
} from "./mobility-api.ts";
import type { NetworkFailure } from "./network-api.ts";
import { RoutineCreateForm } from "./RoutineCreateForm.tsx";
import { TRUST_NETWORK_API, type TrustNetworkApi } from "./trust-network-api.ts";

type Translate = ReturnType<typeof miniAppTranslator>;
type Act = (command: MobilityCommand) => void;

/**
 * `WR-67` — «اطلب الرحلة الآن»: يومٌ سُلِّمَ إلى Wasla Move ونيّتُه من الخادم (`day.move_intent`).
 * المركِّبُ يعبّئُ شاشةَ الطلبِ بها ثمَّ يربطُ الطلبَ باليومِ (`day.link_move_order`) بعدَ إنشائه.
 */
export type RequestRide = (dayId: string, intent: MoveIntent) => void;

export const MOBILITY_REASON_MAX = 140;
export const DEPENDENT_NAME_MAX = 40;

function timeOf(iso: string, language: MiniAppLanguage): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(latinDigitsLocale(language), {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Riyadh",
  }).format(date);
}

export function mobilityMessageKey(outcome: MobilityOutcome): string | null {
  if (outcome.kind === "done") return null;
  if (outcome.kind === "rejected") return `network.mobility.rejected.${outcome.reason}`;
  return outcome.failure === "rate_limited"
    ? "network.mobility.failed.rate"
    : "network.mobility.failed.generic";
}

function ReasonForm({
  label,
  submit,
  busy,
  t,
}: {
  readonly label: string;
  readonly submit: (reason: string) => void;
  readonly busy: boolean;
  readonly t: Translate;
}) {
  const [reason, setReason] = useState("");
  const trimmed = reason.trim();
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (trimmed.length > 0) submit(trimmed);
  };
  return (
    <form className="wn__field" onSubmit={onSubmit}>
      <label className="wn__label">
        {t("network.mobility.reason.label")}
        <input
          className="wn__input"
          value={reason}
          maxLength={MOBILITY_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <button
        type="submit"
        className="wn__btn wn__btn--danger"
        disabled={busy || trimmed.length === 0}
      >
        {label}
      </button>
    </form>
  );
}

export function MoveFallback({
  dayId,
  api,
  t,
  onRequestRide,
  initial = null,
}: {
  readonly dayId: string;
  readonly api: Pick<MobilityApi, "moveIntent">;
  readonly t: Translate;
  readonly onRequestRide?: RequestRide | undefined;
  /** للاختبار — نيّةٌ محمَّلةٌ سلفًا. */
  readonly initial?: MoveIntent | null;
}) {
  const [intent, setIntent] = useState<MoveIntent | "loading" | "failed" | null>(initial);
  const open = () => {
    setIntent("loading");
    void api.moveIntent(dayId).then((result) => setIntent(result.ok ? result.value : "failed"));
  };
  if (intent === null || intent === "loading")
    return (
      <button
        type="button"
        className="wn__btn wn__btn--primary"
        disabled={intent === "loading"}
        onClick={open}
      >
        {t("network.mobility.move.open")}
      </button>
    );
  if (intent === "failed")
    return <p className="wn__notice wn__notice--warn">{t("network.mobility.failed.generic")}</p>;
  return (
    <div className="wn__notice" data-mobility-move="">
      <p className="wn__hint">
        {t("network.mobility.move.route")} <bdi>{intent.pickup.label}</bdi> ←{" "}
        <bdi>{intent.dropoff.label}</bdi>
      </p>
      {onRequestRide === undefined ? (
        <p className="wn__meta">{t("network.mobility.move.next")}</p>
      ) : (
        <button
          type="button"
          className="wn__btn wn__btn--primary"
          data-mobility-move-request=""
          onClick={() => onRequestRide(dayId, intent)}
        >
          {t("network.mobility.move.request")}
        </button>
      )}
    </div>
  );
}

/** `WR-69` — ما يلزمُ الاستردادَ من العقد؛ غائبٌ (اختبارُ رسمٍ قديم) ⇒ لا يُعرَضُ الاسترداد. */
export type RecoveryApi = Pick<MobilityApi, "recover" | "command">;

export type RecoveryState =
  | { readonly kind: "idle" }
  | { readonly kind: "busy" }
  | { readonly kind: "choose"; readonly candidates: readonly MoveOrderCandidate[] }
  | { readonly kind: "message"; readonly key: string };

const failedKey = (failure: NetworkFailure): string =>
  failure === "rate_limited" ? "network.mobility.failed.rate" : "network.mobility.failed.generic";

/**
 * `WR-69` — خطوةُ الاستردادِ الصرفة (تُختبَرُ بلا DOM): `linked` ⇒ يُعادُ القراءة؛ `choose` ⇒ القائمةُ كما
 * قالَها الخادم؛ رفضٌ ⇒ رسالتُه؛ عطلٌ أو استثناءٌ ⇒ رسالةُ عطلٍ والسياقُ في القاعدةِ لم يُمَسّ.
 */
export async function recoveryStep(
  api: Pick<RecoveryApi, "recover">,
  dayId: string,
): Promise<RecoveryState | "linked"> {
  try {
    const result = await api.recover(dayId);
    if (result.kind === "linked") return "linked";
    if (result.kind === "choose") return { kind: "choose", candidates: result.candidates };
    if (result.kind === "rejected")
      return { kind: "message", key: `network.mobility.rejected.${result.reason}` };
    return { kind: "message", key: failedKey(result.failure) };
  } catch {
    return { kind: "message", key: "network.mobility.failed.generic" };
  }
}

/** `WR-69` — ربطُ ما اختارَه المالكُ صراحةً، بالإعادةِ المحدودةِ نفسِها (`WR-68`). */
export async function chooseStep(
  api: Pick<RecoveryApi, "command">,
  dayId: string,
  orderId: string,
  wait?: (ms: number) => Promise<void>,
): Promise<RecoveryState | "linked"> {
  try {
    const result = await linkMoveOrderReliably(
      api.command,
      { command: "day.link_move_order", day_id: dayId, order_id: orderId },
      wait,
    );
    if (result === "linked") return "linked";
    return {
      kind: "message",
      key:
        result === "rejected"
          ? "network.mobility.move.chooseRejected"
          : "network.mobility.failed.generic",
    };
  } catch {
    return { kind: "message", key: "network.mobility.failed.generic" };
  }
}

/**
 * `WR-69` (ADR 0331) — «اربط طلب البديل»: اليومُ المعلَّقُ (`HANDED_OFF_TO_MOVE` بلا طلبٍ مربوط) يعرفُه
 * الخادم، فيعودُ هذا الزرُّ بعدَ إغلاقِ التطبيقِ وإعادةِ فتحه بلا أيِّ تخزينٍ محلّيّ (F1-04). مرشَّحٌ
 * واحدٌ يربطُه الخادم؛ أكثرُ من واحدٍ ⇒ اختيارٌ صريحٌ هنا لا تخمين؛ لا شيء ⇒ رسالةٌ صريحة. والسياقُ لا
 * يسقطُ إلّا حينَ يقولُ الخادمُ إنَّ اليومَ مربوط (`onLinked` يُعيدُ القراءة) — العطلُ يُبقيه كما هو.
 */
export function MoveLinkRecovery({
  dayId,
  api,
  language,
  t,
  onLinked,
  initial = { kind: "idle" },
}: {
  readonly dayId: string;
  readonly api: RecoveryApi;
  readonly language: MiniAppLanguage;
  readonly t: Translate;
  readonly onLinked: () => void;
  /** للاختبار — حالةٌ محمَّلةٌ سلفًا. */
  readonly initial?: RecoveryState;
}) {
  const [state, setState] = useState<RecoveryState>(initial);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const settle = (next: RecoveryState | "linked") => {
    if (!mounted.current) return;
    if (next === "linked") {
      setState({ kind: "message", key: "network.mobility.move.linked" });
      onLinked();
      return;
    }
    setState(next);
  };
  const recover = () => {
    setState({ kind: "busy" });
    void recoveryStep(api, dayId).then(settle);
  };
  const choose = (orderId: string) => {
    setState({ kind: "busy" });
    void chooseStep(api, dayId, orderId).then(settle);
  };
  const busy = state.kind === "busy";
  return (
    <div className="wn__notice" data-mobility-recovery={dayId}>
      <p className="wn__hint">{t("network.mobility.move.pending")}</p>
      {state.kind === "message" ? (
        <p className="wn__meta" data-mobility-recovery-message={state.key}>
          {t(state.key)}
        </p>
      ) : null}
      {state.kind === "choose" ? (
        <>
          <p className="wn__meta">{t("network.mobility.move.choose")}</p>
          <ul className="wn__list" data-mobility-recovery-choices="">
            {state.candidates.map((c) => (
              <li key={c.orderId} className="wn__row">
                <button
                  type="button"
                  className="wn__btn"
                  data-mobility-recovery-choice={c.orderId}
                  onClick={() => choose(c.orderId)}
                >
                  {t("network.mobility.move.candidate")} <bdi>{timeOf(c.createdAt, language)}</bdi>
                  {c.dropoffLabel === null ? null : (
                    <>
                      {" · "}
                      <bdi>{c.dropoffLabel}</bdi>
                    </>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <button
          type="button"
          className="wn__btn"
          data-mobility-recovery-run=""
          disabled={busy}
          onClick={recover}
        >
          {t("network.mobility.move.recover")}
        </button>
      )}
    </div>
  );
}

function RoutineCard({
  routine,
  act,
  busy,
  api,
  language,
  t,
  onRequestRide,
  recoveryApi,
  onLinked,
}: {
  readonly routine: MobilityRoutine;
  readonly act: Act;
  readonly busy: boolean;
  readonly api: Pick<MobilityApi, "moveIntent">;
  readonly language: MiniAppLanguage;
  readonly t: Translate;
  readonly onRequestRide?: RequestRide | undefined;
  readonly recoveryApi?: RecoveryApi | undefined;
  readonly onLinked?: (() => void) | undefined;
}) {
  const day = routine.today;
  const owner = routine.role === "owner";
  const state = day?.state ?? null;
  return (
    <li className="wn__circle" data-mobility-routine={routine.routineId}>
      <div className="wn__row">
        <bdi className="wn__name">{routine.label}</bdi>
        <span className="wn__badge">{t(`network.mobility.role.${routine.role}`)}</span>
      </div>
      <p className="wn__meta">
        {t("network.mobility.time")} <bdi>{routine.pickupTime}</bdi>
        {" · "}
        {owner
          ? `${t("network.mobility.driver")} ${routine.driverFirstName ?? t("network.preview.noName")}`
          : `${t("network.mobility.passengers")} ${routine.passengers.join("، ")}`}
      </p>
      {routine.status === "paused" ? (
        <p className="wn__hint">{t("network.mobility.paused")}</p>
      ) : day === null ? (
        <p className="wn__hint">{t("network.mobility.noDayToday")}</p>
      ) : (
        <>
          <p className="wn__hint" data-mobility-state={day.state}>
            {t(`network.mobility.state.${day.state}`)} ·{" "}
            <bdi>{timeOf(day.windowStart, language)}</bdi>
          </p>
          {day.reason === null ? null : (
            <p className="wn__meta">
              {t("network.mobility.reason.shown")} <bdi>{day.reason}</bdi>
            </p>
          )}
          <div className="wn__actions">
            {owner && state === "CHECKIN_OPEN" && day.present === null ? (
              <>
                <button
                  type="button"
                  className="wn__btn wn__btn--primary"
                  disabled={busy}
                  onClick={() => act({ command: "day.checkin", day_id: day.dayId, present: true })}
                >
                  {t("network.mobility.checkin.present")}
                </button>
                <button
                  type="button"
                  className="wn__btn"
                  disabled={busy}
                  onClick={() => act({ command: "day.checkin", day_id: day.dayId, present: false })}
                >
                  {t("network.mobility.checkin.absent")}
                </button>
              </>
            ) : null}
            {!owner && state === "CHECKIN_OPEN" && day.present === true ? (
              <button
                type="button"
                className="wn__btn wn__btn--primary"
                disabled={busy}
                onClick={() => act({ command: "day.confirm", day_id: day.dayId })}
              >
                {t("network.mobility.driver.confirm")}
              </button>
            ) : null}
            {(!owner && state === "DRIVER_CONFIRMED") ||
            (owner && state === "HANDED_OFF_TO_MOVE") ? (
              <button
                type="button"
                className="wn__btn"
                disabled={busy}
                onClick={() => act({ command: "day.complete", day_id: day.dayId })}
              >
                {t("network.mobility.complete")}
              </button>
            ) : null}
          </div>
          {owner && state === "HANDED_OFF_TO_MOVE" ? (
            <MoveFallback dayId={day.dayId} api={api} t={t} onRequestRide={onRequestRide} />
          ) : null}
          {owner && state === "HANDED_OFF_TO_MOVE" && day.moveOrderLinked ? (
            <p className="wn__meta" data-mobility-move-linked="">
              {t("network.mobility.move.linked")}
            </p>
          ) : null}
          {owner &&
          state === "HANDED_OFF_TO_MOVE" &&
          !day.moveOrderLinked &&
          recoveryApi !== undefined ? (
            <MoveLinkRecovery
              key={day.dayId}
              dayId={day.dayId}
              api={recoveryApi}
              language={language}
              t={t}
              onLinked={onLinked ?? (() => {})}
            />
          ) : null}
          {!owner && (state === "CHECKIN_OPEN" || state === "DRIVER_CONFIRMED") ? (
            <ReasonForm
              label={t("network.mobility.driver.apologize")}
              busy={busy}
              t={t}
              submit={(reason) => act({ command: "day.apologize", day_id: day.dayId, reason })}
            />
          ) : null}
          {owner &&
          state !== null &&
          ["SCHEDULED", "CHECKIN_OPEN", "DRIVER_CONFIRMED"].includes(state) ? (
            <ReasonForm
              label={t("network.mobility.cancel")}
              busy={busy}
              t={t}
              submit={(reason) => act({ command: "day.cancel", day_id: day.dayId, reason })}
            />
          ) : null}
        </>
      )}
      {owner ? (
        <div className="wn__actions">
          <button
            type="button"
            className="wn__btn"
            disabled={busy}
            onClick={() =>
              act({
                command: routine.status === "paused" ? "routine.resume" : "routine.pause",
                routine_id: routine.routineId,
              })
            }
          >
            {t(routine.status === "paused" ? "network.mobility.resume" : "network.mobility.pause")}
          </button>
          <button
            type="button"
            className="wn__btn wn__btn--danger"
            disabled={busy}
            onClick={() => act({ command: "routine.end", routine_id: routine.routineId })}
          >
            {t("network.mobility.end")}
          </button>
        </div>
      ) : null}
    </li>
  );
}

export type MobilityState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly failure: NetworkFailure }
  | { readonly kind: "ready"; readonly overview: MobilityOverview };

export interface MobilityRoutinePanelProps {
  readonly language?: MiniAppLanguage;
  /** للاختبار — الافتراضُ العقدُ القائم. */
  readonly api?: MobilityApi;
  /** `WR-67` — دوائري وأعضاؤها لنموذجِ الإنشاء. للاختبار — الافتراضُ العقدُ القائم. */
  readonly trustApi?: Pick<TrustNetworkApi, "overview" | "circle">;
  /** `WR-67` — تعبئةُ شاشةِ الطلب؛ غائبٌ (سطحُ السائق) ⇒ العرضُ النصّيُّ وحدَه. */
  readonly onRequestRide?: RequestRide;
}

export function MobilityRoutinePanel({
  language = MINIAPP_DEFAULT_LANGUAGE,
  api = MOBILITY_API,
  trustApi = TRUST_NETWORK_API,
  onRequestRide,
}: MobilityRoutinePanelProps) {
  const t = miniAppTranslator(language);
  const [state, setState] = useState<MobilityState>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const mounted = useRef(true);
  const issued = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(() => {
    const ticket = ++issued.current;
    void api.overview().then((result) => {
      if (!mounted.current || ticket !== issued.current) return;
      setState(
        result.ok
          ? { kind: "ready", overview: result.value }
          : { kind: "failed", failure: result.failure },
      );
    });
  }, [api]);
  useEffect(load, [load]);

  const act: Act = (command) => {
    setBusy(true);
    setMessage(null);
    void api.command(command).then((outcome) => {
      if (!mounted.current) return;
      setBusy(false);
      const key = mobilityMessageKey(outcome);
      setMessage(key === null ? null : t(key));
      if (outcome.kind === "done" && command.command === "dependent.add") setName("");
      if (outcome.kind === "done" && command.command === "routine.create") {
        setCreating(false);
        setMessage(t("network.mobility.create.done"));
      }
      load();
    });
  };

  return (
    <MobilityView
      state={state}
      busy={busy}
      message={message}
      name={name}
      setName={setName}
      act={act}
      onRetry={load}
      api={api}
      language={language}
      creating={creating}
      setCreating={setCreating}
      trustApi={trustApi}
      recoveryApi={api}
      onLinked={load}
      {...(onRequestRide === undefined ? {} : { onRequestRide })}
    />
  );
}

export interface MobilityViewProps {
  readonly state: MobilityState;
  readonly busy: boolean;
  readonly message: string | null;
  readonly name: string;
  readonly setName: (value: string) => void;
  readonly act: Act;
  readonly onRetry: () => void;
  readonly api: Pick<MobilityApi, "moveIntent">;
  readonly language: MiniAppLanguage;
  /** `WR-67` — نموذجُ الإنشاءِ مفتوح. */
  readonly creating?: boolean;
  readonly setCreating?: (open: boolean) => void;
  readonly trustApi?: Pick<TrustNetworkApi, "overview" | "circle">;
  readonly onRequestRide?: RequestRide;
  /** `WR-69` — استردادُ ربطِ طلبِ البديل؛ غائبٌ ⇒ لا يُعرَضُ زرُّه. */
  readonly recoveryApi?: RecoveryApi;
  readonly onLinked?: () => void;
}

/** الرسمُ وحدَه — يُختبَرُ بلا DOM (`renderToStaticMarkup`). */
export function MobilityView({
  state,
  busy,
  message,
  name,
  setName,
  act,
  onRetry,
  api,
  language,
  creating = false,
  setCreating,
  trustApi = TRUST_NETWORK_API,
  onRequestRide,
  recoveryApi,
  onLinked,
}: MobilityViewProps) {
  const t = miniAppTranslator(language);
  const addDependent = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length > 0) act({ command: "dependent.add", first_name: trimmed });
  };

  return (
    <section
      className="wn__section wn__section--card"
      aria-label={t("network.mobility.title")}
      data-network-section="mobility"
    >
      <h2 className="wn__title">{t("network.mobility.title")}</h2>
      <p className="wn__hint">{t("network.mobility.hint")}</p>
      <p className="wn__live" aria-live="polite">
        {message ?? ""}
      </p>
      {message === null ? null : <p className="wn__notice wn__notice--warn">{message}</p>}
      {state.kind === "loading" ? (
        <p className="wn__hint">{t("network.mobility.loading")}</p>
      ) : state.kind === "failed" ? (
        <div className="wn__notice wn__notice--warn">
          <p className="wn__hint">
            {t(
              state.failure === "rate_limited"
                ? "network.mobility.failed.rate"
                : "network.mobility.failed.generic",
            )}
          </p>
          <button type="button" className="wn__btn" onClick={onRetry}>
            {t("network.mobility.retry")}
          </button>
        </div>
      ) : (
        <>
          {state.overview.watching.length === 0 ? null : (
            <section className="wn__group" data-mobility-group="watching">
              <h3 className="wn__layer-title">{t("network.mobility.watching")}</h3>
              <ul className="wn__list">
                {state.overview.watching.map((w) => (
                  <li key={`${w.windowStart}-${w.ownerFirstName ?? ""}`} className="wn__row">
                    <bdi>{w.ownerFirstName ?? t("network.preview.noName")}</bdi>
                    <span className="wn__badge">{t(`network.mobility.state.${w.state}`)}</span>
                    <bdi className="wn__meta">{timeOf(w.windowStart, language)}</bdi>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="wn__group" data-mobility-group="routines">
            <h3 className="wn__layer-title">{t("network.mobility.routines")}</h3>
            {state.overview.routines.length === 0 ? (
              <p className="wn__hint">{t("network.mobility.routines.empty")}</p>
            ) : (
              <ul className="wn__list">
                {state.overview.routines.map((r) => (
                  <RoutineCard
                    key={r.routineId}
                    routine={r}
                    act={act}
                    busy={busy}
                    api={api}
                    language={language}
                    t={t}
                    onRequestRide={onRequestRide}
                    recoveryApi={recoveryApi}
                    onLinked={onLinked}
                  />
                ))}
              </ul>
            )}
            {creating ? (
              <RoutineCreateForm
                dependents={state.overview.dependents}
                busy={busy}
                onSubmit={act}
                onCancel={() => setCreating?.(false)}
                language={language}
                trustApi={trustApi}
              />
            ) : setCreating === undefined ? null : (
              <button
                type="button"
                className="wn__btn"
                data-mobility-create-open=""
                disabled={busy}
                onClick={() => setCreating(true)}
              >
                {t("network.mobility.create.open")}
              </button>
            )}
          </section>
          <section className="wn__group" data-mobility-group="dependents">
            <h3 className="wn__layer-title">{t("network.mobility.dependents")}</h3>
            <p className="wn__meta">{t("network.mobility.dependents.hint")}</p>
            {state.overview.dependents.length === 0 ? null : (
              <ul className="wn__list">
                {state.overview.dependents.map((d) => (
                  <li key={d.id} className="wn__row">
                    <bdi>{d.firstName}</bdi>
                    <button
                      type="button"
                      className="wn__btn wn__btn--link"
                      disabled={busy}
                      onClick={() => act({ command: "dependent.remove", dependent_id: d.id })}
                    >
                      {t("network.mobility.dependents.remove")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <form className="wn__field" onSubmit={addDependent}>
              <label className="wn__label">
                {t("network.mobility.dependents.name")}
                <input
                  className="wn__input"
                  value={name}
                  maxLength={DEPENDENT_NAME_MAX}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <button type="submit" className="wn__btn" disabled={busy || name.trim().length === 0}>
                {t("network.mobility.dependents.add")}
              </button>
            </form>
          </section>
        </>
      )}
    </section>
  );
}
