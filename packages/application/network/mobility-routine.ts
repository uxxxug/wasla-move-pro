/**
 * الغرض: حالاتُ استخدامِ رحلاتِ الدائرةِ المتكرّرة `MobilityRoutineModule` (`WR-66` · ADR 0328،
 *   المرحلة 1B): الجداولُ الأسبوعيّة، وآلةُ الحالةِ اليوميّة، وتأكيدُ الصباح، واعتذارُ السائقِ الطارئُ
 *   ببديلِ Wasla Move، والتابعُ المُدار، ومنعُ تداخلِ نافذتينِ للسائق، ومشاهدُ الحالة.
 * الحالة: منفّذ فعلياً — `WR-66`.
 * ينتمي إلى: application/network
 * يُستخدم من: `apps/gateway/src/routes/trust-network.ts`.
 *
 * ## الحدُّ بينَ الطبقات
 *   القاعدةُ تحكمُ (`mobility_overview` و`mobility_command` و`mobility_move_intent`): الملكيّةُ
 *   والأهليّةُ والحظرُ والحدودُ والانتقالاتُ والتداخل. هذه الطبقةُ تتحقّقُ من شكلِ المُدخَلِ قبلَ أن
 *   يبلغَ القاعدة (قائمةٌ مغلقةٌ ومفاتيحُ مُعلَنةٌ وأطوالٌ ومعرّفاتٌ قانونيّة)، وسببٌ خارجَ القائمةِ
 *   المغلقةِ عطلٌ لا نجاح (`Fail-Closed`).
 *
 * ## Wasla Move لا يُعادُ بناؤه
 *   `day.move_intent` يُعيدُ الالتقاطَ والوجهةَ ليومٍ سُلِّمَ وحدَه، والعميلُ يُرسلُ الطلبَ عبرَ
 *   `POST /v1/rides` القائمِ بمساره المعتادِ (التسعيرُ والتحذيرُ المسبقُ والإسنادُ كما هي)، ثمَّ يربطُه
 *   بـ`day.link_move_order`.
 *
 * ## No Block Oracle
 *   شخصٌ مجهولٌ أو محجوبٌ أو حظرَ السائلَ في `viewer.*` يعودُ `{ found: false }` حرفًا، ورمزٌ
 *   معيبُ الشكلِ يمرُّ إلى القاعدةِ فارغًا فيلقى الجوابَ نفسَه.
 */

import { parseWaslaCode } from "../../domain/identity/wasla-code.ts";
import {
  isWeekdayMask,
  MOBILITY_LIMITS,
  minutesOfDay,
  ROUTINE_DAY_STATES,
} from "../../domain/mobility/routine-day.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";

export const MOBILITY_COMMANDS = [
  "dependent.add",
  "dependent.remove",
  "routine.create",
  "routine.pause",
  "routine.resume",
  "routine.end",
  "viewer.grant",
  "viewer.revoke",
  "day.checkin",
  "day.confirm",
  "day.apologize",
  "day.complete",
  "day.cancel",
  "day.link_move_order",
  // `WR-69` (ADR 0331) — استردادُ الربطِ بعدَ إغلاقِ التطبيق: الخادمُ يعرفُ اليومَ المعلَّقَ ومرشَّحَه.
  "day.recover_move_order",
] as const;
export type MobilityCommandName = (typeof MOBILITY_COMMANDS)[number];

export interface MobilityCommand {
  readonly command: MobilityCommandName;
  readonly args: Readonly<Record<string, unknown>>;
}

export interface MobilityMoveIntentRequest {
  readonly command: "day.move_intent";
  readonly day_id: string;
}

/** أسبابُ الرفضِ من القاعدة — قائمةٌ مغلقة. */
export const MOBILITY_REASONS = [
  "ACTOR_UNAVAILABLE",
  "INVALID",
  "ROUTINE_NOT_FOUND",
  "DAY_NOT_FOUND",
  "DEPENDENT_NOT_FOUND",
  "CIRCLE_NOT_FOUND",
  "ORDER_NOT_FOUND",
  "DEPENDENT_LIMIT",
  "ROUTINE_LIMIT",
  "VIEWER_LIMIT",
  "DRIVER_NOT_ELIGIBLE",
  "PASSENGER_NOT_ELIGIBLE",
  "NOT_ELIGIBLE",
  "DRIVER_OVERLAP",
  "INVALID_TRANSITION",
  // `WR-69` — لا طلبَ مرشَّحًا للاسترداد، وطلبٌ مربوطٌ بيومٍ آخر.
  "NO_MOVE_ORDER",
  "ORDER_ALREADY_LINKED",
] as const;
export type MobilityReason = (typeof MOBILITY_REASONS)[number];

export interface MobilityStoreFailure {
  readonly code: "MOBILITY_STORE_FAILED";
}

export interface MobilityStore {
  readonly overview: (viewerId: string) => Promise<Result<unknown, MobilityStoreFailure>>;
  readonly command: (
    viewerId: string,
    command: MobilityCommandName,
    args: Readonly<Record<string, unknown>>,
  ) => Promise<Result<unknown, MobilityStoreFailure>>;
  readonly moveIntent: (
    viewerId: string,
    dayId: string,
  ) => Promise<Result<unknown, MobilityStoreFailure>>;
}

export type MobilityPublicError = "NETWORK_STORE_NOT_AVAILABLE" | MobilityReason;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function record(body: unknown): Record<string, unknown> | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  return body as Record<string, unknown>;
}

function exactKeys(body: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(body).every((key) => allowed.includes(key));
}

function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || Array.from(trimmed).length > max) return null;
  return trimmed;
}

/** رمزٌ قانونيٌّ أو نصٌّ فارغٌ يلقى في القاعدةِ «غيرَ موجود» كأيِّ رمزٍ بلا صاحب. */
function codeOrBlank(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 32) return "";
  const parsed = parseWaslaCode(value.trim());
  return parsed.ok ? parsed.value : "";
}

function place(value: unknown): { lat: number; lng: number; label: string } | null {
  const input = record(value);
  if (input === null || !exactKeys(input, ["lat", "lng", "label"])) return null;
  const { lat, lng } = input;
  if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  if (typeof lng !== "number" || !Number.isFinite(lng) || lng < -180 || lng > 180) return null;
  const label = boundedText(input.label, MOBILITY_LIMITS.placeLabelMax);
  return label === null ? null : { lat, lng, label };
}

function passenger(value: unknown): Record<string, unknown> | null {
  const input = record(value);
  if (input === null || Object.keys(input).length !== 1) return null;
  if (input.self === true) return { self: true };
  if (isUuid(input.dependent_id)) return { dependent_id: input.dependent_id };
  if (typeof input.wasla_code === "string") return { wasla_code: codeOrBlank(input.wasla_code) };
  return null;
}

function routineCreate(input: Record<string, unknown>): MobilityCommand | null {
  const allowed = [
    "command",
    "circle_id",
    "label",
    "pickup",
    "dropoff",
    "weekdays",
    "pickup_time",
    "window_minutes",
    "driver_code",
    "driver_self",
    "passengers",
  ];
  if (!exactKeys(input, allowed) || !isUuid(input.circle_id)) return null;
  const label = boundedText(input.label, MOBILITY_LIMITS.labelMax);
  const pickup = place(input.pickup);
  const dropoff = place(input.dropoff);
  if (label === null || pickup === null || dropoff === null) return null;
  if (!isWeekdayMask(input.weekdays)) return null;
  const start = minutesOfDay(input.pickup_time);
  const windowMinutes = input.window_minutes ?? MOBILITY_LIMITS.windowMinutesDefault;
  if (
    start === null ||
    typeof windowMinutes !== "number" ||
    !Number.isInteger(windowMinutes) ||
    windowMinutes < MOBILITY_LIMITS.windowMinutesMin ||
    windowMinutes > MOBILITY_LIMITS.windowMinutesMax ||
    start + windowMinutes > 24 * 60
  )
    return null;
  const self = input.driver_self === true;
  if (self === (input.driver_code !== undefined)) return null;
  if (input.driver_self !== undefined && typeof input.driver_self !== "boolean") return null;
  const list = input.passengers;
  if (
    !Array.isArray(list) ||
    list.length === 0 ||
    list.length > MOBILITY_LIMITS.passengersPerRoutine
  )
    return null;
  const passengers: Record<string, unknown>[] = [];
  for (const item of list) {
    const parsed = passenger(item);
    if (parsed === null) return null;
    passengers.push(parsed);
  }
  return {
    command: "routine.create",
    args: {
      circle_id: input.circle_id,
      label,
      pickup,
      dropoff,
      weekdays: input.weekdays,
      pickup_time: input.pickup_time,
      window_minutes: windowMinutes,
      ...(self ? { driver_self: true } : { driver_code: codeOrBlank(input.driver_code) }),
      passengers,
    },
  };
}

/**
 * يتحقّقُ من جسمِ `POST /v1/network/mobility/commands`. `null` لكلِّ شكلٍ غيرِ معلَن — مفتاحٌ زائدٌ
 * أو أمرٌ مجهولٌ أو معرّفٌ غيرُ قانونيٍّ أو نصٌّ أطولُ من حدِّه.
 */
export function parseMobilityCommand(
  body: unknown,
): MobilityCommand | MobilityMoveIntentRequest | null {
  const input = record(body);
  if (input === null || typeof input.command !== "string") return null;
  const dayId = input.day_id;
  const routineId = input.routine_id;

  switch (input.command) {
    case "dependent.add": {
      if (!exactKeys(input, ["command", "first_name"])) return null;
      const name = boundedText(input.first_name, MOBILITY_LIMITS.dependentNameMax);
      return name === null ? null : { command: "dependent.add", args: { first_name: name } };
    }
    case "dependent.remove":
      if (!exactKeys(input, ["command", "dependent_id"]) || !isUuid(input.dependent_id))
        return null;
      return { command: "dependent.remove", args: { dependent_id: input.dependent_id } };
    case "routine.create":
      return routineCreate(input);
    case "routine.pause":
    case "routine.resume":
    case "routine.end":
      if (!exactKeys(input, ["command", "routine_id"]) || !isUuid(routineId)) return null;
      return { command: input.command, args: { routine_id: routineId } };
    case "viewer.grant":
    case "viewer.revoke":
      if (!exactKeys(input, ["command", "routine_id", "wasla_code"]) || !isUuid(routineId))
        return null;
      if (typeof input.wasla_code !== "string") return null;
      return {
        command: input.command,
        args: { routine_id: routineId, wasla_code: codeOrBlank(input.wasla_code) },
      };
    case "day.checkin":
      if (!exactKeys(input, ["command", "day_id", "present"]) || !isUuid(dayId)) return null;
      if (typeof input.present !== "boolean") return null;
      return { command: "day.checkin", args: { day_id: dayId, present: input.present } };
    case "day.confirm":
    case "day.complete":
      if (!exactKeys(input, ["command", "day_id"]) || !isUuid(dayId)) return null;
      return { command: input.command, args: { day_id: dayId } };
    case "day.apologize":
    case "day.cancel": {
      if (!exactKeys(input, ["command", "day_id", "reason"]) || !isUuid(dayId)) return null;
      const reason = boundedText(input.reason, MOBILITY_LIMITS.reasonMax);
      return reason === null ? null : { command: input.command, args: { day_id: dayId, reason } };
    }
    case "day.link_move_order":
      if (!exactKeys(input, ["command", "day_id", "order_id"]) || !isUuid(dayId)) return null;
      if (!isUuid(input.order_id)) return null;
      return { command: "day.link_move_order", args: { day_id: dayId, order_id: input.order_id } };
    case "day.recover_move_order":
      if (!exactKeys(input, ["command", "day_id"]) || !isUuid(dayId)) return null;
      return { command: "day.recover_move_order", args: { day_id: dayId } };
    case "day.move_intent":
      if (!exactKeys(input, ["command", "day_id"]) || !isUuid(dayId)) return null;
      return { command: "day.move_intent", day_id: dayId };
    default:
      return null;
  }
}

export const MOBILITY_NOT_FOUND = Object.freeze({ found: false as const });

export type MobilityCommandResponse =
  | { readonly found: false }
  | {
      readonly ok: true;
      readonly routine_id?: string;
      readonly dependent_id?: string;
      readonly pickup?: unknown;
      readonly dropoff?: unknown;
      readonly outcome?: MoveLinkOutcome;
      readonly order_id?: string;
      readonly candidates?: readonly MoveOrderCandidate[];
    };

/** `WR-69` — نتيجةُ الربطِ أو الاسترداد: رُبِطَ بطلبٍ معيّن، أو يلزمُ اختيارٌ صريحٌ بينَ مرشَّحين. */
export type MoveLinkOutcome = "linked" | "choose";

/** مرشَّحٌ للاختيار — طلبُ المالكِ نفسِه وحدَه (القاعدةُ تُرشِّحُ، وهذه الطبقةُ تتحقّقُ من الشكل). */
export interface MoveOrderCandidate {
  readonly order_id: string;
  readonly created_at: string;
  readonly status: string;
  readonly dropoff_label: string | null;
}

const MAX_CANDIDATES = 5;

function candidateOf(value: unknown): MoveOrderCandidate | null {
  const row = record(value);
  if (row === null || !isUuid(row.order_id)) return null;
  if (typeof row.created_at !== "string" || typeof row.status !== "string") return null;
  const label = row.dropoff_label;
  if (label !== null && label !== undefined && typeof label !== "string") return null;
  return {
    order_id: row.order_id,
    created_at: row.created_at,
    status: row.status,
    dropoff_label: typeof label === "string" ? label : null,
  };
}

/**
 * `WR-69` — نجاحُ الربطِ أو الاستردادِ بشكلٍ مغلق: `linked` بمعرّفٍ قانونيّ، أو `choose` بقائمةٍ من
 * مرشَّحَينِ إلى خمسة. وما سوى ذلك عطلٌ لا نجاح (`Fail-Closed`) — لا يُعرَضُ اختيارٌ مُخمَّن.
 */
function linkOutcomeOf(row: Record<string, unknown>): MobilityCommandResponse | null {
  if (row.outcome === "linked") {
    return isUuid(row.order_id) ? { ok: true, outcome: "linked", order_id: row.order_id } : null;
  }
  if (row.outcome !== "choose" || !Array.isArray(row.candidates)) return null;
  if (row.candidates.length < 2 || row.candidates.length > MAX_CANDIDATES) return null;
  const candidates: MoveOrderCandidate[] = [];
  for (const item of row.candidates) {
    const candidate = candidateOf(item);
    if (candidate === null) return null;
    candidates.push(candidate);
  }
  return { ok: true, outcome: "choose", candidates };
}

function outcomeOf(
  value: unknown,
  keys: readonly string[],
): Result<MobilityCommandResponse, MobilityPublicError> {
  const row = record(value);
  if (row === null || typeof row.ok !== "boolean") return err("NETWORK_STORE_NOT_AVAILABLE");
  if (row.ok !== true) {
    const reason = row.reason;
    if (reason === "NOT_FOUND") return ok(MOBILITY_NOT_FOUND);
    if (typeof reason === "string" && (MOBILITY_REASONS as readonly string[]).includes(reason)) {
      return err(reason as MobilityReason);
    }
    return err("NETWORK_STORE_NOT_AVAILABLE");
  }
  const extra: Record<string, unknown> = {};
  for (const key of keys) if (row[key] !== undefined && row[key] !== null) extra[key] = row[key];
  return ok({ ok: true, ...extra });
}

/** ينفّذُ أمرًا واحدًا أو يقرأُ نيّةَ Move. سببٌ خارجَ القائمةِ المغلقةِ عطلٌ لا نجاح. */
export async function runMobilityCommand(
  store: MobilityStore,
  viewerId: string,
  request: MobilityCommand | MobilityMoveIntentRequest,
): Promise<Result<MobilityCommandResponse, MobilityPublicError>> {
  if (request.command === "day.move_intent") {
    const intent = await store.moveIntent(viewerId, request.day_id);
    if (!intent.ok) return err("NETWORK_STORE_NOT_AVAILABLE");
    return outcomeOf(intent.value, ["pickup", "dropoff"]);
  }
  const outcome = await store.command(viewerId, request.command, request.args);
  if (!outcome.ok) return err("NETWORK_STORE_NOT_AVAILABLE");
  if (request.command === "day.link_move_order" || request.command === "day.recover_move_order") {
    const row = record(outcome.value);
    if (row?.ok === true) {
      // نشرُ الشيفرةِ قبلَ الهجرة: الدالّةُ السابقةُ تردُّ `{ ok: true }` وحدَه للربطِ الصريح — شكلٌ معلومٌ
      // يُقبَلُ كما كان. والاستردادُ أمرٌ جديدٌ لا شكلَ سابقًا له، فغيابُ `outcome` فيه عطل.
      if (request.command === "day.link_move_order" && row.outcome === undefined)
        return ok({ ok: true });
      const linked = linkOutcomeOf(row);
      return linked === null ? err("NETWORK_STORE_NOT_AVAILABLE") : ok(linked);
    }
  }
  return outcomeOf(outcome.value, ["routine_id", "dependent_id"]);
}

/** نظرةُ التنقّل: شكلٌ غيرُ متوقَّعٍ أو حالةُ يومٍ مجهولةٌ عطلٌ لا قائمةٌ فارغة. */
export async function readMobilityOverview(
  store: MobilityStore,
  viewerId: string,
): Promise<Result<Record<string, unknown>, MobilityPublicError>> {
  const result = await store.overview(viewerId);
  if (!result.ok) return err("NETWORK_STORE_NOT_AVAILABLE");
  const row = record(result.value);
  if (row === null) return err("NETWORK_STORE_NOT_AVAILABLE");
  if (row.ok !== true) {
    return row.reason === "ACTOR_UNAVAILABLE"
      ? err("ACTOR_UNAVAILABLE")
      : err("NETWORK_STORE_NOT_AVAILABLE");
  }
  const { dependents, routines, watching } = row;
  if (!Array.isArray(dependents) || !Array.isArray(routines) || !Array.isArray(watching)) {
    return err("NETWORK_STORE_NOT_AVAILABLE");
  }
  const states = ROUTINE_DAY_STATES as readonly string[];
  const knownState = (day: unknown): boolean => {
    const value = record(day);
    return value === null || (typeof value.state === "string" && states.includes(value.state));
  };
  if (!watching.every(knownState)) return err("NETWORK_STORE_NOT_AVAILABLE");
  if (!routines.every((r) => knownState(record(r)?.today ?? null)))
    return err("NETWORK_STORE_NOT_AVAILABLE");
  return ok({ dependents, routines, watching });
}
