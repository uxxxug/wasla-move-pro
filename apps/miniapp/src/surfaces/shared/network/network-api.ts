/**
 * الغرض: عميلُ «شبكتي» — بطاقةُ وصلة (`GET /v1/me/wasla-card` · `POST …/rotate`) والتحقّقُ من هويّةٍ
 *   (`POST /v1/network/resolve`) — WR-62 (ADR 0325).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network (حزمةُ `wasla-network` المؤجَّلة)
 * يُستخدم من: `MyWaslaCard.tsx` و`NetworkResolve.tsx`.
 *
 * الحكمُ كلُّه في الخادم: هنا قراءةُ الشكلِ وحدَها. حقلٌ غريبٌ ⇒ `malformed` لا تخمين، ولا يُرسَمُ
 * نصفُ بطاقة. ونتيجةُ «لم يُعثر» **واحدةٌ** لكلِّ أسبابِها (`No Block Oracle`): العميلُ لا يملكُ
 * ولا يعرضُ سببًا لم يُرسِله الخادم.
 */

import { ApiError, apiFetch } from "../../../api/client.ts";

export interface WaslaCard {
  readonly waslaCode: string;
  readonly qrToken: string;
  readonly qrTokenVersion: number;
  readonly qrRotatedAt: string | null;
}

export interface NetworkContact {
  readonly firstName: string | null;
  readonly role: "rider" | "driver";
  readonly verification: "verified" | "unverified" | null;
  readonly city: string;
}

/** ما تعرفُه الشاشةُ عن الفشل — لا رسالةَ خادمٍ تُعرَضُ حرفيًّا. */
export type NetworkFailure = "qr_unavailable" | "rate_limited" | "malformed" | "failed";

export type NetworkResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: NetworkFailure };

export type ResolveOutcome =
  | { readonly found: false }
  | { readonly found: true; readonly contact: NetworkContact };

export type ResolveQuery = { readonly waslaCode: string } | { readonly qrToken: string };

type Raw = Readonly<Record<string, unknown>>;

function record(value: unknown): Raw | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Raw)
    : null;
}

export function parseWaslaCard(body: unknown): WaslaCard | null {
  const raw = record(body);
  if (raw === null) return null;
  const { wasla_code, qr_token, qr_token_version, qr_rotated_at } = raw;
  if (typeof wasla_code !== "string" || wasla_code.length === 0) return null;
  if (typeof qr_token !== "string" || qr_token.length === 0) return null;
  if (typeof qr_token_version !== "number" || !Number.isInteger(qr_token_version)) return null;
  if (qr_rotated_at !== null && typeof qr_rotated_at !== "string") return null;
  return {
    waslaCode: wasla_code,
    qrToken: qr_token,
    qrTokenVersion: qr_token_version,
    qrRotatedAt: qr_rotated_at,
  };
}

export function parseResolveOutcome(body: unknown): ResolveOutcome | null {
  const raw = record(body);
  if (raw === null) return null;
  if (raw.found === false) return { found: false };
  if (raw.found !== true) return null;
  const contact = record(raw.contact);
  if (contact === null) return null;
  const { first_name, role_badge, verification, city } = contact;
  if (first_name !== null && typeof first_name !== "string") return null;
  if (role_badge !== "rider" && role_badge !== "driver") return null;
  if (verification !== null && verification !== "verified" && verification !== "unverified")
    return null;
  if (typeof city !== "string") return null;
  return {
    found: true,
    contact: { firstName: first_name, role: role_badge, verification, city },
  };
}

/** `503 WASLA_QR_UNAVAILABLE` ⇒ QR غيرُ متاحٍ الآن؛ `429` ⇒ تجاوزُ الحدّ؛ وما سواهما فشلٌ عامّ. */
export function failureOf(error: unknown): NetworkFailure {
  if (error instanceof ApiError) {
    if (error.status === 503 && error.code === "WASLA_QR_UNAVAILABLE") return "qr_unavailable";
    if (error.status === 429) return "rate_limited";
  }
  return "failed";
}

async function call<T>(
  run: () => Promise<unknown>,
  parse: (body: unknown) => T | null,
): Promise<NetworkResult<T>> {
  try {
    const parsed = parse(await run());
    return parsed === null ? { ok: false, failure: "malformed" } : { ok: true, value: parsed };
  } catch (error) {
    return { ok: false, failure: failureOf(error) };
  }
}

export function readWaslaCard(): Promise<NetworkResult<WaslaCard>> {
  return call(() => apiFetch<unknown>("/v1/me/wasla-card"), parseWaslaCard);
}

export function rotateWaslaCard(): Promise<NetworkResult<WaslaCard>> {
  return call(
    () => apiFetch<unknown>("/v1/me/wasla-card/rotate", { method: "POST" }),
    parseWaslaCard,
  );
}

export function resolveNetworkContact(query: ResolveQuery): Promise<NetworkResult<ResolveOutcome>> {
  const body = "waslaCode" in query ? { wasla_code: query.waslaCode } : { qr_token: query.qrToken };
  return call(
    () => apiFetch<unknown>("/v1/network/resolve", { method: "POST", body }),
    parseResolveOutcome,
  );
}

export interface NetworkApi {
  readonly read: typeof readWaslaCard;
  readonly rotate: typeof rotateWaslaCard;
  readonly resolve: typeof resolveNetworkContact;
}

export const NETWORK_API: NetworkApi = {
  read: readWaslaCard,
  rotate: rotateWaslaCard,
  resolve: resolveNetworkContact,
};
