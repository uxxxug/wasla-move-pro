/**
 * `WR-55` (ADR 0317) — السائقونَ المفضّلونَ والمحادثةُ المباشرةُ بينَ الراكبِ والسائق.
 *
 * الحكمُ كلُّه في القاعدة (`20261120150000`): من يكتبُ ومتى، ومن يُفضَّلُ (سائقٌ جمعَه بالراكبِ
 * طلبٌ فقط)، وإعداداتُ العلاقة. هذه الطبقةُ تتحقّقُ من الجلسةِ وشكلِ المدخلِ ثمَّ تُمرِّرُ.
 * الرسائلُ والمكالمةُ نفسُها تمرُّ بـ`order-chat.ts`/`order-call.ts` بمخزنٍ آخر (`*_direct_*`).
 */

import { err, ok, type Result } from "../../shared/result/index.ts";
import type { MiniAppSessionReader } from "../identity/ports.ts";

export const DIRECT_CHAT_PUBLIC_ERROR_CODES = [
  "SESSION_REQUIRED",
  "SESSION_EXPIRED",
  "SESSION_INVALID",
  "SESSION_NOT_AVAILABLE",
  "MALFORMED",
  "NOT_FOUND",
  "CHAT_NOT_FOUND",
  "ACTION_INVALID",
  "SETTING_INVALID",
  "DIRECT_STORE_NOT_AVAILABLE",
] as const;

export type DirectChatPublicErrorCode = (typeof DIRECT_CHAT_PUBLIC_ERROR_CODES)[number];

export type DirectThreadAction = "open" | "favorite" | "unfavorite";
export type DirectThreadSetting = "allow_driver_anytime" | "on_the_way" | "accept_offline";

export const DIRECT_THREAD_ACTIONS: readonly DirectThreadAction[] = [
  "open",
  "favorite",
  "unfavorite",
];
export const DIRECT_THREAD_SETTINGS: readonly DirectThreadSetting[] = [
  "allow_driver_anytime",
  "on_the_way",
  "accept_offline",
];

/** أقصى عددٍ من الطلباتِ في سؤالِ «سائقو رحلاتي» — صفحةُ السجلِّ لا تتجاوزُه. */
export const RIDE_DRIVERS_MAX = 100;

/** حالُ العلاقةِ كما تُعيدُها القاعدة (`direct_thread_state_json`) — تُمرَّرُ للعميلِ كما هي. */
export type DirectThreadState = Readonly<Record<string, unknown>>;
export type DirectListItem = Readonly<Record<string, unknown>>;

export type DirectStoreRejection =
  | "NOT_FOUND"
  | "CHAT_NOT_FOUND"
  | "ACTION_INVALID"
  | "SETTING_INVALID";

export type DirectStoreError =
  | { readonly rejection: DirectStoreRejection }
  | { readonly reason: "STORE_ERROR" | "MALFORMED_RESULT" };

export interface DirectChatStore {
  thread(input: {
    readonly telegramUserId: string;
    readonly orderId: string | null;
    readonly driverId: string | null;
    readonly action: DirectThreadAction;
  }): Promise<
    Result<
      { readonly threadId: string | null; readonly state: DirectThreadState | null },
      DirectStoreError
    >
  >;
  setting(input: {
    readonly telegramUserId: string;
    readonly threadId: string;
    readonly setting: DirectThreadSetting;
    readonly enabled: boolean;
  }): Promise<Result<{ readonly state: DirectThreadState }, DirectStoreError>>;
  riderThreads(input: {
    readonly telegramUserId: string;
  }): Promise<Result<readonly DirectListItem[], DirectStoreError>>;
  driverClients(input: {
    readonly telegramUserId: string;
  }): Promise<Result<readonly DirectListItem[], DirectStoreError>>;
  rideDrivers(input: {
    readonly telegramUserId: string;
    readonly orderIds: readonly string[];
  }): Promise<Result<readonly DirectListItem[], DirectStoreError>>;
}

export interface DirectChatDeps {
  readonly sessions: MiniAppSessionReader;
  readonly store: DirectChatStore;
  readonly now: () => Date;
  /** تغيّرَ حالُ العلاقة (إعدادٌ أو مفضّلة): القناةُ الآنيّةُ تُنبِّهُ الطرفَين لإعادةِ القراءة. */
  readonly onChanged?: (threadId: string) => void;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readDirectUuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return UUID_PATTERN.test(trimmed) ? trimmed.toLowerCase() : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function identify(
  deps: DirectChatDeps,
  accessToken: string | undefined,
): Promise<Result<string, DirectChatPublicErrorCode>> {
  if (accessToken === undefined || accessToken.length === 0) return err("SESSION_REQUIRED");
  const session = await deps.sessions.read(accessToken, deps.now().getTime());
  if (!session.ok) {
    const reason = session.error.reason;
    if (reason === "EXPIRED") return err("SESSION_EXPIRED");
    if (reason === "NOT_CONFIGURED") return err("SESSION_NOT_AVAILABLE");
    return err("SESSION_INVALID");
  }
  return ok(session.value.telegramUserId);
}

function publicCodeFrom(error: DirectStoreError): DirectChatPublicErrorCode {
  return "rejection" in error ? error.rejection : "DIRECT_STORE_NOT_AVAILABLE";
}

/**
 * يفتحُ المحادثةَ المباشرةَ أو يُغيّرُ المفضّلة. المصدرُ طلبٌ (`order_id`) أو سائقٌ (`driver_id`)
 * — واحدٌ منهما لا كلاهما. القاعدةُ تقبلُ السائقَ إن جمعَه بالراكبِ طلبٌ أو علاقةٌ قائمة.
 */
export async function openDirectThread(
  deps: DirectChatDeps,
  input: { readonly accessToken: string | undefined; readonly body: unknown },
): Promise<
  Result<
    { readonly threadId: string | null; readonly state: DirectThreadState | null },
    DirectChatPublicErrorCode
  >
> {
  const who = await identify(deps, input.accessToken);
  if (!who.ok) return who;
  if (!isRecord(input.body)) return err("MALFORMED");
  const { order_id: rawOrder, driver_id: rawDriver, action: rawAction } = input.body;
  const orderId = rawOrder === undefined || rawOrder === null ? null : readDirectUuid(rawOrder);
  const driverId = rawDriver === undefined || rawDriver === null ? null : readDirectUuid(rawDriver);
  if ((rawOrder != null && orderId === null) || (rawDriver != null && driverId === null)) {
    return err("MALFORMED");
  }
  if ((orderId === null) === (driverId === null)) return err("MALFORMED");
  const action = rawAction === undefined ? "open" : rawAction;
  if (
    typeof action !== "string" ||
    !(DIRECT_THREAD_ACTIONS as readonly string[]).includes(action)
  ) {
    return err("ACTION_INVALID");
  }
  const result = await deps.store.thread({
    telegramUserId: who.value,
    orderId,
    driverId,
    action: action as DirectThreadAction,
  });
  if (!result.ok) return err(publicCodeFrom(result.error));
  if (result.value.threadId !== null && action !== "open") deps.onChanged?.(result.value.threadId);
  return ok(result.value);
}

export async function setDirectThreadSetting(
  deps: DirectChatDeps,
  input: {
    readonly accessToken: string | undefined;
    readonly threadId: string | undefined;
    readonly body: unknown;
  },
): Promise<Result<{ readonly state: DirectThreadState }, DirectChatPublicErrorCode>> {
  const who = await identify(deps, input.accessToken);
  if (!who.ok) return who;
  const threadId = readDirectUuid(input.threadId);
  if (threadId === null) return err("CHAT_NOT_FOUND");
  if (!isRecord(input.body)) return err("MALFORMED");
  const { setting, enabled } = input.body;
  if (typeof enabled !== "boolean") return err("MALFORMED");
  if (
    typeof setting !== "string" ||
    !(DIRECT_THREAD_SETTINGS as readonly string[]).includes(setting)
  ) {
    return err("SETTING_INVALID");
  }
  const result = await deps.store.setting({
    telegramUserId: who.value,
    threadId,
    setting: setting as DirectThreadSetting,
    enabled,
  });
  if (!result.ok) return err(publicCodeFrom(result.error));
  deps.onChanged?.(threadId);
  return ok(result.value);
}

export async function listRiderDirectThreads(
  deps: DirectChatDeps,
  input: { readonly accessToken: string | undefined },
): Promise<Result<readonly DirectListItem[], DirectChatPublicErrorCode>> {
  const who = await identify(deps, input.accessToken);
  if (!who.ok) return who;
  const result = await deps.store.riderThreads({ telegramUserId: who.value });
  return result.ok ? ok(result.value) : err(publicCodeFrom(result.error));
}

export async function listDriverDirectClients(
  deps: DirectChatDeps,
  input: { readonly accessToken: string | undefined },
): Promise<Result<readonly DirectListItem[], DirectChatPublicErrorCode>> {
  const who = await identify(deps, input.accessToken);
  if (!who.ok) return who;
  const result = await deps.store.driverClients({ telegramUserId: who.value });
  return result.ok ? ok(result.value) : err(publicCodeFrom(result.error));
}

/** `orders` قائمةُ معرّفاتٍ مفصولةٌ بفواصل (حتى `RIDE_DRIVERS_MAX`). المكرَّرُ والفارغُ يُسقَطان. */
export async function listRiderRideDrivers(
  deps: DirectChatDeps,
  input: { readonly accessToken: string | undefined; readonly orders: string | undefined },
): Promise<Result<readonly DirectListItem[], DirectChatPublicErrorCode>> {
  const who = await identify(deps, input.accessToken);
  if (!who.ok) return who;
  const parts = (input.orders ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length > RIDE_DRIVERS_MAX) return err("MALFORMED");
  const orderIds: string[] = [];
  for (const part of parts) {
    const id = readDirectUuid(part);
    if (id === null) return err("MALFORMED");
    if (!orderIds.includes(id)) orderIds.push(id);
  }
  if (orderIds.length === 0) return ok([]);
  const result = await deps.store.rideDrivers({ telegramUserId: who.value, orderIds });
  return result.ok ? ok(result.value) : err(publicCodeFrom(result.error));
}
