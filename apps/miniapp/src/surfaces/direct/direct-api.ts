/**
 * `WR-55` (ADR 0317) — عميلُ «السائقونَ المفضّلون» و«عملائي» فوقَ `/v1/direct/*`.
 *
 * الحكمُ كلُّه في الخادم: من يُفضَّلُ، ومن يكتبُ ومتى. هنا قراءةُ الشكلِ وحدَها،
 * وكلُّ حقلٍ غريبٍ يُسقِطُ صفَّه (لا تخمين) بدلَ أن يرسمَ بطاقةً نصفَ صحيحة.
 */

import { apiFetch } from "../../api/client.ts";
import { type DirectThreadView, parseDirectThread } from "../chat/order-chat-client.ts";

export type DirectAction = "open" | "favorite" | "unfavorite";
export type DirectSetting = "allow_driver_anytime" | "on_the_way" | "accept_offline";

/** صفٌّ في «سائقوني المفضّلون». */
export interface FavoriteDriverItem {
  readonly threadId: string;
  readonly driverId: string;
  readonly firstName: string | null;
  readonly vehicleType: string | null;
  readonly ratingAverage: number | null;
  readonly ratingCount: number;
  readonly state: DirectThreadView;
}

/** صفٌّ في «عملائي» — الاسمُ الأوّلُ وعددُ الرحلاتِ معاً فقط (لا هاتفَ ولا عنوان). */
export interface DirectClientItem {
  readonly threadId: string;
  readonly firstName: string | null;
  readonly favorite: boolean;
  readonly ridesTogether: number;
  readonly state: DirectThreadView;
}

/** سائقُ رحلةٍ في السجلّ — يُرسَمُ تحتَ بطاقتِها مع «مراسلة» و«مفضّلة». */
export interface RideDriverItem {
  readonly orderId: string;
  readonly driverId: string;
  readonly firstName: string | null;
  readonly favorite: boolean;
  readonly threadId: string | null;
}

export interface DirectList<T> {
  readonly items: readonly T[];
  readonly callsEnabled: boolean;
}

export interface OpenedThread {
  readonly threadId: string;
  readonly state: DirectThreadView | null;
}

type Raw = Readonly<Record<string, unknown>>;

function record(value: unknown): Raw | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Raw)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

export function parseFavoriteDriver(value: unknown): FavoriteDriverItem | null {
  const row = record(value);
  if (row === null) return null;
  const threadId = text(row.thread_id);
  const driverId = text(row.driver_id);
  const state = parseDirectThread(row.state);
  if (threadId === null || driverId === null || state === null) return null;
  return {
    threadId,
    driverId,
    firstName: text(row.first_name),
    vehicleType: text(row.vehicle_type),
    ratingAverage: num(row.rating_average),
    ratingCount: Math.max(0, Math.trunc(num(row.rating_count) ?? 0)),
    state,
  };
}

export function parseDirectClient(value: unknown): DirectClientItem | null {
  const row = record(value);
  if (row === null) return null;
  const threadId = text(row.thread_id);
  const state = parseDirectThread(row.state);
  if (threadId === null || state === null) return null;
  return {
    threadId,
    firstName: text(row.first_name),
    favorite: row.favorite === true,
    ridesTogether: Math.max(0, Math.trunc(num(row.rides_together) ?? 0)),
    state,
  };
}

export function parseRideDriver(value: unknown): RideDriverItem | null {
  const row = record(value);
  if (row === null) return null;
  const orderId = text(row.order_id);
  const driverId = text(row.driver_id);
  if (orderId === null || driverId === null) return null;
  return {
    orderId,
    driverId,
    firstName: text(row.first_name),
    favorite: row.favorite === true,
    threadId: text(row.thread_id),
  };
}

function listOf<T>(body: unknown, parse: (value: unknown) => T | null): DirectList<T> {
  const root = record(body);
  const items = Array.isArray(root?.items) ? root.items : [];
  const calls = record(root?.calls);
  return {
    items: items.map(parse).filter((item): item is T => item !== null),
    callsEnabled: calls?.enabled === true,
  };
}

export async function listFavoriteDrivers(): Promise<DirectList<FavoriteDriverItem>> {
  return listOf(await apiFetch<unknown>("/v1/direct/threads"), parseFavoriteDriver);
}

export async function listDirectClients(): Promise<DirectList<DirectClientItem>> {
  return listOf(await apiFetch<unknown>("/v1/direct/clients"), parseDirectClient);
}

/** أقصى عددٍ يقبلُه الخادم في سؤالٍ واحد (`RIDE_DRIVERS_MAX`). */
export const RIDE_DRIVERS_BATCH = 100;

export async function listRideDrivers(
  orderIds: readonly string[],
): Promise<readonly RideDriverItem[]> {
  const unique = [...new Set(orderIds)].slice(0, RIDE_DRIVERS_BATCH);
  if (unique.length === 0) return [];
  const body = await apiFetch<unknown>(
    `/v1/direct/ride-drivers?orders=${encodeURIComponent(unique.join(","))}`,
  );
  return listOf(body, parseRideDriver).items;
}

export async function openDirectThread(
  target: { readonly orderId: string } | { readonly driverId: string },
  action: DirectAction,
): Promise<OpenedThread | null> {
  const body = await apiFetch<unknown>("/v1/direct/open", {
    method: "POST",
    body: {
      ...("orderId" in target ? { order_id: target.orderId } : { driver_id: target.driverId }),
      action,
    },
  });
  const root = record(body);
  const threadId = text(root?.thread_id);
  if (threadId === null) return null;
  return { threadId, state: parseDirectThread(root?.state) };
}

export async function setDirectSetting(
  threadId: string,
  setting: DirectSetting,
  enabled: boolean,
): Promise<DirectThreadView | null> {
  const body = await apiFetch<unknown>(`/v1/direct/${encodeURIComponent(threadId)}/settings`, {
    method: "POST",
    body: { setting, enabled },
  });
  return parseDirectThread(record(body)?.state);
}
