/**
 * الغرض: عميلُ مسارَي المحوِ عندَ CORE (CORE ADR 0035، Core #153) — مسارُ Move Pro المستقلّ.
 *   • `POST /v1/account-links/erase {account_id, reason}`: أساسُ ربطِ حسابٍ ربطناه عبرَ `/v1/account-links`.
 *   • `POST /v1/legacy-identities/erase {legacy_id, reason}`: يُحرِّرُ اعتمادَ CORE على مفتاحِ Move القديم
 *     (`legacy_id` = `users.id`) ويمحو كلَّ قناةٍ لا يمسكُها ربطٌ نشطٌ في منتجٍ آخر. يعملُ بعدَ الفكِّ أيضًا.
 * الحالة: منفَّذٌ ومختبَرٌ بالوحدة؛ يُركِّبُه العاملُ خلفَ `MOVE_CORE_ERASURE=enabled` (مطفأٌ افتراضيًّا).
 * ينتمي إلى: packages/infrastructure/wasla
 * يستخدمه: apps/workers/src/container.ts · packages/application/privacy/core-erasure-dispatch.ts
 *
 * ## ما يحرسُه
 * - **لا اكتمالَ إلّا بـ`erasure_complete: true`.** `false` يعني قناةً محتجزةً (`retained`) تُفحَصُ لاحقًا.
 * - **لا قيمةَ خامٌ تُحفَظ.** ما يُقرأُ من الجوابِ معرّفاتُ CORE ونوعُ القناةِ والسبب؛ وخطأُ CORE يُختزَلُ إلى
 *   رمزِه (`code`) إن طابقَ نمطًا ضيّقًا، ولا يُنسَخُ نصُّه.
 * - **التصنيفُ كما في العقد:** `429` و`503` وشبكةٌ/مهلة ⇒ إعادة؛ `400`/`401`/`403`/`500` أو جسمٌ مخالف ⇒
 *   رفضٌ لا يصلحُه انتظار (CORE: `500` غيرُ قابلٍ للإعادة). و`502`/`504` من وسيطٍ ⇒ إعادة.
 * - **المنتجُ من الاعتماد:** رمزُ خدمةِ `wasla-move`؛ لا حقلَ منتجٍ في الجسم، ولا `Idempotency-Key`
 *   (الإدمبوتنسيّةُ طبيعيّةٌ عندَ CORE: الإعادةُ ⇒ `200` بأصفار).
 * - **الصادرُ عبرَ البوّابة** `createGuardedFetch("core-account-links")` إلى مضيفِ `CORE_API_BASE_URL` وحدَه.
 */

import { createGuardedFetch, EgressDeniedError } from "../../shared/wasla/egress-gate.ts";

export const CORE_ACCOUNT_LINK_ERASE_PATH = "/v1/account-links/erase";
export const CORE_LEGACY_IDENTITY_ERASE_PATH = "/v1/legacy-identities/erase";
export const CORE_ERASURE_TIMEOUT_MS = 10_000;

export type CoreErasureOperation = "account_link" | "legacy_identity";

const SYSTEMS = ["wasla-market", "wasla-move", "wasla-trust"] as const;
const ACCOUNT_CHANNELS = ["telegram", "phone", "email"] as const;
const LEGACY_CHANNELS = ["telegram", "phone", "email", "web", "partner_api"] as const;
const ACCOUNT_REASONS = [
  "active_link:wasla-market",
  "active_link:wasla-move",
  "active_link:wasla-trust",
  "legacy_id",
] as const;
const LEGACY_REASONS = [
  "active_link:wasla-market",
  "active_link:wasla-move",
  "active_link:wasla-trust",
] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ERROR_CODE = /^[A-Za-z0-9_.:-]{1,64}$/;

export interface ErasedIdentityLink {
  readonly identityLinkId: string;
  readonly channelType: string;
}

export interface RetainedIdentityLink extends ErasedIdentityLink {
  readonly reason: string;
}

export interface CoreErasureResult {
  readonly erasureComplete: boolean;
  /** `legacy_identity` وحدَها؛ و`null` في `account_link`. */
  readonly legacyReleased: boolean | null;
  readonly erased: readonly ErasedIdentityLink[];
  readonly retained: readonly RetainedIdentityLink[];
}

export type CoreErasureOutcome =
  | { readonly kind: "ok"; readonly status: number; readonly value: CoreErasureResult }
  /** `429`/`503`/شبكة/مهلة — `retryAfterSeconds` من الترويسةِ إن وُجدت. */
  | {
      readonly kind: "retry";
      readonly status: number;
      readonly code: string;
      readonly retryAfterSeconds: number | null;
    }
  /** `400`/`401`/`403`/`404`/`500` أو جسمٌ يخالفُ العقد أو بوّابةُ صادر. */
  | { readonly kind: "rejected"; readonly status: number; readonly code: string };

export interface CoreErasureClient {
  erase(
    operation: CoreErasureOperation,
    subjectKey: string,
    reason: string,
    correlationId?: string,
  ): Promise<CoreErasureOutcome>;
}

export interface CoreErasureClientConfig {
  readonly baseUrl: string;
  readonly bearerToken: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

function within(value: string, max: number): boolean {
  return value.length >= 1 && value.length <= max;
}

function erasedList(value: unknown, channels: readonly string[]): ErasedIdentityLink[] | null {
  if (!Array.isArray(value)) return null;
  const out: ErasedIdentityLink[] = [];
  for (const item of value) {
    if (item === null || typeof item !== "object") return null;
    const { identity_link_id: id, channel_type: channel } = item as Record<string, unknown>;
    if (typeof id !== "string" || !UUID.test(id)) return null;
    if (typeof channel !== "string" || !channels.includes(channel)) return null;
    out.push({ identityLinkId: id, channelType: channel });
  }
  return out;
}

function retainedList(
  value: unknown,
  channels: readonly string[],
  reasons: readonly string[],
): RetainedIdentityLink[] | null {
  const base = erasedList(value, channels);
  if (base === null || !Array.isArray(value)) return null;
  const out: RetainedIdentityLink[] = [];
  for (const [i, link] of base.entries()) {
    const reason = (value[i] as Record<string, unknown>).reason;
    if (typeof reason !== "string" || !reasons.includes(reason)) return null;
    out.push({ ...link, reason });
  }
  return out;
}

/** `AccountBasisErasure` حرفًا؛ أيُّ نقصٍ أو قيمةٍ خارجَ المفرداتِ ⇒ `null` (مخالفةُ عقد). */
export function parseAccountBasisErasure(
  body: unknown,
  accountId: string,
): CoreErasureResult | null {
  if (body === null || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  if (o.account_id !== accountId) return null;
  // CORE يستنبطُ المنتجَ من الاعتماد: غيرُ `wasla-move` يعني رمزًا خاطئًا لا نجاحًا.
  if (typeof o.system !== "string" || !SYSTEMS.includes(o.system as (typeof SYSTEMS)[number]))
    return null;
  if (o.system !== "wasla-move") return null;
  if (typeof o.link_ended !== "boolean" || typeof o.erasure_complete !== "boolean") return null;
  for (const k of ["erased_account_links", "erased_review_cases"]) {
    const n = o[k];
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) return null;
  }
  const erased = erasedList(o.erased_identity_links, ACCOUNT_CHANNELS);
  const retained = retainedList(o.retained_identity_links, ACCOUNT_CHANNELS, ACCOUNT_REASONS);
  if (erased === null || retained === null) return null;
  // «مكتمل» مع قناةٍ محتجزةٍ تناقضٌ: يُقرأُ مخالفةً لا اكتمالًا.
  if (o.erasure_complete && retained.length > 0) return null;
  return { erasureComplete: o.erasure_complete, legacyReleased: null, erased, retained };
}

/** `LegacyIdentityErasure` حرفًا. لا يحملُ المفتاحَ ولا قيمةً: أيُّ حقلٍ آخرَ يُتجاهَلُ ولا يُحفَظ. */
export function parseLegacyIdentityErasure(body: unknown): CoreErasureResult | null {
  if (body === null || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  if (typeof o.legacy_released !== "boolean" || typeof o.erasure_complete !== "boolean")
    return null;
  const erased = erasedList(o.erased_identity_links, LEGACY_CHANNELS);
  const retained = retainedList(o.retained_identity_links, LEGACY_CHANNELS, LEGACY_REASONS);
  if (erased === null || retained === null) return null;
  if (o.erasure_complete && retained.length > 0) return null;
  return {
    erasureComplete: o.erasure_complete,
    legacyReleased: o.legacy_released,
    erased,
    retained,
  };
}

/** رمزُ خطأِ CORE (`{code, …}`) إن طابقَ نمطًا ضيّقًا — وإلّا `HTTP_<status>`. لا يُنسَخُ النصّ. */
export function errorCodeOf(raw: string, status: number): string {
  try {
    const body = JSON.parse(raw) as { code?: unknown } | null;
    const code = body?.code;
    if (typeof code === "string" && ERROR_CODE.test(code)) return code;
  } catch {
    // يُختزَلُ إلى الحالةِ أدناه.
  }
  return `HTTP_${status}`;
}

/** `retry-after` بالثواني (عددٌ أو تاريخ HTTP) — وإلّا `null`. */
export function retryAfterSeconds(header: string | null, nowMs: number): number | null {
  if (header === null) return null;
  const trimmed = header.trim();
  if (/^\d{1,6}$/.test(trimmed)) return Number(trimmed);
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - nowMs) / 1000));
}

export function createCoreErasureClient(config: CoreErasureClientConfig): CoreErasureClient {
  const doFetch = createGuardedFetch("core-account-links", config.fetchImpl, { env: process.env });
  const timeoutMs = config.timeoutMs ?? CORE_ERASURE_TIMEOUT_MS;
  const root = config.baseUrl.replace(/\/+$/, "");

  return {
    async erase(operation, subjectKey, reason, correlationId) {
      if (!within(subjectKey, 200) || !within(reason, 500) || subjectKey.startsWith("erased:")) {
        return { kind: "rejected", status: 0, code: "LOCAL_VALIDATION" };
      }
      const path =
        operation === "account_link"
          ? CORE_ACCOUNT_LINK_ERASE_PATH
          : CORE_LEGACY_IDENTITY_ERASE_PATH;
      const body =
        operation === "account_link"
          ? { account_id: subjectKey, reason }
          : { legacy_id: subjectKey, reason };
      const headers: Record<string, string> = {
        authorization: `Bearer ${config.bearerToken}`,
        "content-type": "application/json",
      };
      if (correlationId !== undefined) headers["x-correlation-id"] = correlationId;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await doFetch(`${root}${path}`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof EgressDeniedError) {
          return { kind: "rejected", status: 0, code: "EGRESS_DENIED" };
        }
        return {
          kind: "retry",
          status: 0,
          code: controller.signal.aborted ? "TIMEOUT" : "NETWORK",
          retryAfterSeconds: null,
        };
      } finally {
        clearTimeout(timer);
      }
      const raw = await response.text().catch(() => "");
      if (response.status === 200) {
        let json: unknown;
        try {
          json = JSON.parse(raw);
        } catch {
          return { kind: "rejected", status: 200, code: "CONTRACT_MISMATCH" };
        }
        const value =
          operation === "account_link"
            ? parseAccountBasisErasure(json, subjectKey)
            : parseLegacyIdentityErasure(json);
        if (value === null) return { kind: "rejected", status: 200, code: "CONTRACT_MISMATCH" };
        return { kind: "ok", status: 200, value };
      }
      // `502`/`504` من وسيطٍ أمامَ CORE لا منه: إعادة. و`500` من CORE غيرُ قابلٍ للإعادة (العقد).
      if ([429, 502, 503, 504].includes(response.status)) {
        return {
          kind: "retry",
          status: response.status,
          code: errorCodeOf(raw, response.status),
          retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after"), Date.now()),
        };
      }
      return {
        kind: "rejected",
        status: response.status,
        code: errorCodeOf(raw, response.status),
      };
    },
  };
}
