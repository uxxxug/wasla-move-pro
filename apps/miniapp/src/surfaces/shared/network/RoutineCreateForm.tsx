/**
 * الغرض: إنشاءُ جدولِ رحلةِ الدائرةِ المتكرّرةِ من الواجهة — الدائرةُ والاسمُ والالتقاطُ والوجهةُ على
 *   الخريطةِ والأيّامُ والوقتُ والنافذةُ والسائقُ والركّاب — مربوطًا بأمرِ الخادمِ المختبَرِ أصلًا
 *   `routine.create` (WR-66) — WR-67 (ADR 0329).
 * الحالة: منفّذ فعلياً — 2026-12-01.
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network (حزمةُ `wasla-network` المؤجَّلة)
 * يُستخدم من: `MobilityRoutinePanel.tsx` (للمالكِ وحدَه: لا يُعرَضُ الزرُّ إلّا لمن يملكُ دائرة).
 *
 * الحكمُ كلُّه في الخادم (Server-Authoritative): الخياراتُ هنا ما يُعيدُه الخادمُ نفسُه — دوائري التي
 * أملكُها، وأعضاؤها النشطون برموزِهم، وتوابعي — ولا رمزَ يُكتَبُ يدويًّا فلا سؤالَ عن رمزٍ مجهولٍ
 * (No Block Oracle). والفحصُ المحلّيُّ للشكلِ وحدَه؛ رفضُ الخادمِ يصلُ رمزًا من القائمةِ المغلقة.
 * المواضعُ تُختارُ بـ`MapPinPicker` القائم (WR-44)، وأحكامُ منطقةِ الخدمةِ تبقى عندَ طلبِ الرحلة.
 */

import { latinDigitsLocale } from "../../../system/latin-digits.ts";
import "../../../../../../packages/shared/i18n/miniapp/ar-parts/rider-destination.ts";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { MOBILITY_LIMITS } from "../../../../../../packages/domain/mobility/routine-day.ts";
import type { MiniAppLanguage } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { miniAppTranslator } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { MapPinPicker } from "../../rider/destination/MapPinPicker.tsx";
import { cityMapCenter, type LatLng } from "../../rider/destination/map-pin.ts";
import type {
  MobilityDependent,
  MovePlace,
  RoutineCreateCommand,
  RoutinePassenger,
} from "./mobility-api.ts";
import type { TrustCircleMember, TrustNetworkApi } from "./trust-network-api.ts";

type Translate = ReturnType<typeof miniAppTranslator>;

/** الأحدُ إلى الخميس — الأسبوعُ الدراسيُّ والوظيفيُّ في المملكة؛ يُعدَّلُ بنقرة. */
export const DEFAULT_WEEKDAYS = 0b0011111;
export const DEFAULT_PICKUP_TIME = "07:00";

/** يومٌ مرجعيٌّ هو أحد (٤ يناير ٢٠٢٦) — يُرسَمُ منه اسمُ كلِّ يومٍ بلغةِ الواجهةِ دونَ قاموس. */
const SUNDAY_UTC = Date.UTC(2026, 0, 4);
const DAY_MS = 86_400_000;

export function weekdayNames(language: MiniAppLanguage): readonly string[] {
  const format = new Intl.DateTimeFormat(latinDigitsLocale(language), {
    weekday: "short",
    timeZone: "UTC",
  });
  return Array.from({ length: 7 }, (_, day) => format.format(new Date(SUNDAY_UTC + day * DAY_MS)));
}

export interface RoutineDraft {
  readonly circleId: string;
  readonly label: string;
  readonly pickup: LatLng | null;
  readonly pickupLabel: string;
  readonly dropoff: LatLng | null;
  readonly dropoffLabel: string;
  readonly weekdays: number;
  readonly pickupTime: string;
  readonly windowMinutes: number;
  /** `"self"` أو رمزُ وصلة لعضوٍ نشطٍ في الدائرة. */
  readonly driver: string;
  /** مفاتيحُ: `self` · `dep:<id>` · `code:<رمز>`. */
  readonly passengers: readonly string[];
}

export const EMPTY_DRAFT: RoutineDraft = {
  circleId: "",
  label: "",
  pickup: null,
  pickupLabel: "",
  dropoff: null,
  dropoffLabel: "",
  weekdays: DEFAULT_WEEKDAYS,
  pickupTime: DEFAULT_PICKUP_TIME,
  windowMinutes: MOBILITY_LIMITS.windowMinutesDefault,
  driver: "self",
  passengers: [],
};

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function placeOf(point: LatLng | null, label: string): MovePlace | null {
  const trimmed = label.trim();
  if (point === null || trimmed.length === 0) return null;
  if (Array.from(trimmed).length > MOBILITY_LIMITS.placeLabelMax) return null;
  return { lat: point.lat, lng: point.lng, label: trimmed };
}

function passengerOf(key: string): RoutinePassenger | null {
  if (key === "self") return { self: true };
  if (key.startsWith("dep:")) return { dependent_id: key.slice(4) };
  if (key.startsWith("code:")) return { wasla_code: key.slice(5) };
  return null;
}

/**
 * المسودّةُ إلى جسمِ `routine.create` — أو `null` إن نقصَ شيءٌ. صورةُ `routineCreate` في الخادم:
 * مفاتيحُ مغلقةٌ، وسائقٌ واحدٌ (`driver_self` أو `driver_code`)، ونافذةٌ لا تعبرُ منتصفَ الليل.
 */
export function routineCommandOf(draft: RoutineDraft): RoutineCreateCommand | null {
  const label = draft.label.trim();
  if (draft.circleId === "" || label.length === 0) return null;
  if (Array.from(label).length > MOBILITY_LIMITS.labelMax) return null;
  const pickup = placeOf(draft.pickup, draft.pickupLabel);
  const dropoff = placeOf(draft.dropoff, draft.dropoffLabel);
  if (pickup === null || dropoff === null) return null;
  if (!Number.isInteger(draft.weekdays) || draft.weekdays < 1 || draft.weekdays > 0b1111111)
    return null;
  const time = TIME.exec(draft.pickupTime);
  if (time === null) return null;
  const start = Number(time[1]) * 60 + Number(time[2]);
  const window = draft.windowMinutes;
  if (
    !Number.isInteger(window) ||
    window < MOBILITY_LIMITS.windowMinutesMin ||
    window > MOBILITY_LIMITS.windowMinutesMax ||
    start + window > 24 * 60
  )
    return null;
  const driverCode = draft.driver === "self" ? null : draft.driver;
  const passengers: RoutinePassenger[] = [];
  for (const key of draft.passengers) {
    if (driverCode !== null && key === `code:${driverCode}`) continue;
    const parsed = passengerOf(key);
    if (parsed !== null) passengers.push(parsed);
  }
  if (passengers.length === 0 || passengers.length > MOBILITY_LIMITS.passengersPerRoutine)
    return null;
  return {
    command: "routine.create",
    circle_id: draft.circleId,
    label,
    pickup,
    dropoff,
    weekdays: draft.weekdays,
    pickup_time: draft.pickupTime,
    window_minutes: window,
    ...(driverCode === null ? { driver_self: true as const } : { driver_code: driverCode }),
    passengers,
  };
}

export interface OwnedCircle {
  readonly id: string;
  readonly name: string;
}

export type CircleOptions =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly circles: readonly OwnedCircle[] };

export type MemberOptions =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly members: readonly TrustCircleMember[] };

export interface RoutineCreateViewProps {
  readonly draft: RoutineDraft;
  readonly setDraft: (draft: RoutineDraft) => void;
  readonly circles: CircleOptions;
  readonly members: MemberOptions;
  readonly dependents: readonly MobilityDependent[];
  readonly busy: boolean;
  readonly onPick: (which: "pickup" | "dropoff") => void;
  readonly onSubmit: (command: RoutineCreateCommand) => void;
  readonly onCancel: () => void;
  readonly language: MiniAppLanguage;
}

function PlaceField({
  which,
  point,
  label,
  setLabel,
  onPick,
  t,
}: {
  readonly which: "pickup" | "dropoff";
  readonly point: LatLng | null;
  readonly label: string;
  readonly setLabel: (value: string) => void;
  readonly onPick: () => void;
  readonly t: Translate;
}) {
  return (
    <fieldset className="wn__field" data-routine-place={which}>
      <legend className="wn__label">{t(`network.mobility.create.${which}`)}</legend>
      <label className="wn__label">
        {t("network.mobility.create.place.label")}
        <input
          className="wn__input"
          value={label}
          maxLength={MOBILITY_LIMITS.placeLabelMax}
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <div className="wn__row">
        {point === null ? null : (
          <span className="wn__badge" data-routine-point-set="">
            {t("network.mobility.create.place.set")}
          </span>
        )}
        <button type="button" className="wn__btn" onClick={onPick}>
          {t(
            point === null
              ? "network.mobility.create.place.pick"
              : "network.mobility.create.place.change",
          )}
        </button>
      </div>
    </fieldset>
  );
}

/** الرسمُ وحدَه — يُختبَرُ بلا DOM (`renderToStaticMarkup`). */
export function RoutineCreateView({
  draft,
  setDraft,
  circles,
  members,
  dependents,
  busy,
  onPick,
  onSubmit,
  onCancel,
  language,
}: RoutineCreateViewProps) {
  const t = miniAppTranslator(language);
  const days = weekdayNames(language);
  const command = routineCommandOf(draft);
  const active =
    members.kind === "ready" ? members.members.filter((m) => m.status === "active") : [];
  const toggle = (key: string) =>
    setDraft({
      ...draft,
      passengers: draft.passengers.includes(key)
        ? draft.passengers.filter((k) => k !== key)
        : [...draft.passengers, key],
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (command !== null) onSubmit(command);
  };

  if (circles.kind === "ready" && circles.circles.length === 0)
    return (
      <div className="wn__notice" data-routine-create="no-circle">
        <p className="wn__hint">{t("network.mobility.create.circle.none")}</p>
        <button type="button" className="wn__btn" onClick={onCancel}>
          {t("network.mobility.create.cancel")}
        </button>
      </div>
    );

  return (
    <form className="wn__section" data-routine-create="form" onSubmit={submit}>
      <h4 className="wn__layer-title">{t("network.mobility.create.title")}</h4>
      {circles.kind === "loading" ? (
        <p className="wn__hint">{t("network.mobility.loading")}</p>
      ) : circles.kind === "failed" ? (
        <p className="wn__notice wn__notice--warn">{t("network.mobility.failed.generic")}</p>
      ) : (
        <label className="wn__label">
          {t("network.mobility.create.circle")}
          <select
            className="wn__input"
            value={draft.circleId}
            onChange={(e) =>
              setDraft({ ...draft, circleId: e.target.value, driver: "self", passengers: [] })
            }
          >
            <option value="">{t("network.mobility.create.circle.choose")}</option>
            {circles.circles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="wn__label">
        {t("network.mobility.create.label")}
        <input
          className="wn__input"
          value={draft.label}
          maxLength={MOBILITY_LIMITS.labelMax}
          onChange={(e) => setDraft({ ...draft, label: e.target.value })}
        />
      </label>
      <PlaceField
        which="pickup"
        point={draft.pickup}
        label={draft.pickupLabel}
        setLabel={(pickupLabel) => setDraft({ ...draft, pickupLabel })}
        onPick={() => onPick("pickup")}
        t={t}
      />
      <PlaceField
        which="dropoff"
        point={draft.dropoff}
        label={draft.dropoffLabel}
        setLabel={(dropoffLabel) => setDraft({ ...draft, dropoffLabel })}
        onPick={() => onPick("dropoff")}
        t={t}
      />
      <fieldset className="wn__field" data-routine-days="">
        <legend className="wn__label">{t("network.mobility.create.days")}</legend>
        <div className="wn__actions">
          {days.map((name, day) => {
            const bit = 1 << day;
            return (
              <label key={name} className="wn__row">
                <input
                  type="checkbox"
                  checked={(draft.weekdays & bit) !== 0}
                  onChange={() => setDraft({ ...draft, weekdays: draft.weekdays ^ bit })}
                />
                <bdi>{name}</bdi>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="wn__actions">
        <label className="wn__label">
          {t("network.mobility.create.time")}
          <input
            className="wn__input"
            type="time"
            dir="ltr"
            value={draft.pickupTime}
            onChange={(e) => setDraft({ ...draft, pickupTime: e.target.value })}
          />
        </label>
        <label className="wn__label">
          {t("network.mobility.create.window")}
          <input
            className="wn__input"
            type="number"
            inputMode="numeric"
            dir="ltr"
            min={MOBILITY_LIMITS.windowMinutesMin}
            max={MOBILITY_LIMITS.windowMinutesMax}
            value={draft.windowMinutes}
            onChange={(e) => setDraft({ ...draft, windowMinutes: Number(e.target.value) })}
          />
        </label>
      </div>
      {draft.circleId === "" ? null : members.kind === "loading" ? (
        <p className="wn__hint">{t("network.mobility.create.members.loading")}</p>
      ) : (
        <>
          <label className="wn__label">
            {t("network.mobility.create.driver")}
            <select
              className="wn__input"
              value={draft.driver}
              onChange={(e) => setDraft({ ...draft, driver: e.target.value })}
            >
              <option value="self">{t("network.mobility.create.driver.self")}</option>
              {active.map((m) => (
                <option key={m.waslaCode} value={m.waslaCode}>
                  {m.firstName ?? t("network.preview.noName")}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="wn__field" data-routine-passengers="">
            <legend className="wn__label">{t("network.mobility.create.passengers")}</legend>
            {draft.driver === "self" ? null : (
              <label className="wn__row">
                <input
                  type="checkbox"
                  checked={draft.passengers.includes("self")}
                  onChange={() => toggle("self")}
                />
                <span>{t("network.mobility.create.passengers.self")}</span>
              </label>
            )}
            {dependents.map((d) => (
              <label key={d.id} className="wn__row">
                <input
                  type="checkbox"
                  checked={draft.passengers.includes(`dep:${d.id}`)}
                  onChange={() => toggle(`dep:${d.id}`)}
                />
                <bdi>{d.firstName}</bdi>
              </label>
            ))}
            {active
              .filter((m) => m.waslaCode !== draft.driver)
              .map((m) => (
                <label key={m.waslaCode} className="wn__row">
                  <input
                    type="checkbox"
                    checked={draft.passengers.includes(`code:${m.waslaCode}`)}
                    onChange={() => toggle(`code:${m.waslaCode}`)}
                  />
                  <bdi>{m.firstName ?? t("network.preview.noName")}</bdi>
                </label>
              ))}
          </fieldset>
        </>
      )}
      <div className="wn__actions">
        <button
          type="submit"
          className="wn__btn wn__btn--primary"
          disabled={busy || command === null}
        >
          {t("network.mobility.create.submit")}
        </button>
        <button type="button" className="wn__btn" onClick={onCancel}>
          {t("network.mobility.create.cancel")}
        </button>
      </div>
    </form>
  );
}

export interface RoutineCreateFormProps {
  readonly dependents: readonly MobilityDependent[];
  readonly busy: boolean;
  readonly onSubmit: (command: RoutineCreateCommand) => void;
  readonly onCancel: () => void;
  readonly language: MiniAppLanguage;
  readonly trustApi: Pick<TrustNetworkApi, "overview" | "circle">;
  readonly tileTemplate?: string;
}

/** الحالةُ والقراءات — والرسمُ في `RoutineCreateView`، والخريطةُ تحلُّ محلَّه أثناءَ الاختيار. */
export function RoutineCreateForm({
  dependents,
  busy,
  onSubmit,
  onCancel,
  language,
  trustApi,
  tileTemplate,
}: RoutineCreateFormProps) {
  const t = useMemo(() => miniAppTranslator(language), [language]);
  const [draft, setDraft] = useState<RoutineDraft>(EMPTY_DRAFT);
  const [circles, setCircles] = useState<CircleOptions>({ kind: "loading" });
  const [members, setMembers] = useState<MemberOptions>({ kind: "idle" });
  const [picking, setPicking] = useState<"pickup" | "dropoff" | null>(null);

  useEffect(() => {
    let live = true;
    void trustApi.overview().then((result) => {
      if (!live) return;
      setCircles(
        result.ok
          ? {
              kind: "ready",
              circles: result.value.circles
                .filter((c) => c.isOwner)
                .map((c) => ({ id: c.id, name: c.name })),
            }
          : { kind: "failed" },
      );
    });
    return () => {
      live = false;
    };
  }, [trustApi]);

  const circleId = draft.circleId;
  useEffect(() => {
    if (circleId === "") {
      setMembers({ kind: "idle" });
      return;
    }
    let live = true;
    setMembers({ kind: "loading" });
    void trustApi.circle(circleId).then((result) => {
      if (!live) return;
      setMembers({
        kind: "ready",
        members: result.ok && result.value.found ? result.value.circle.members : [],
      });
    });
    return () => {
      live = false;
    };
  }, [trustApi, circleId]);

  if (picking !== null) {
    const current = picking === "pickup" ? draft.pickup : draft.dropoff;
    const other = picking === "pickup" ? draft.dropoff : draft.pickup;
    return (
      <MapPinPicker
        center={current ?? other ?? cityMapCenter(null)}
        t={t}
        onPick={(point) => {
          setDraft(
            picking === "pickup" ? { ...draft, pickup: point } : { ...draft, dropoff: point },
          );
          setPicking(null);
        }}
        onCancel={() => setPicking(null)}
        {...(tileTemplate === undefined ? {} : { tileTemplate })}
      />
    );
  }

  return (
    <RoutineCreateView
      draft={draft}
      setDraft={setDraft}
      circles={circles}
      members={members}
      dependents={dependents}
      busy={busy}
      onPick={setPicking}
      onSubmit={onSubmit}
      onCancel={onCancel}
      language={language}
    />
  );
}
