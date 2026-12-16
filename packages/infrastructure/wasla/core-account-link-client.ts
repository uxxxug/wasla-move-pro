/**
 * الغرض: عميلُ طبقةِ ربطِ الحساباتِ في CORE (`/v1/account-links`، CORE ADR 0027).
 *    البندُ: `ADR 0341` §3، الدفعة 2 (تعليمةُ المالكِ `O-9`).
 * الحالة: منفّذٌ ومختبَرٌ بالوحدة، **غيرُ مُركَّبٍ** في أيِّ عمليّة. لا رايةَ تُفعَّلُ في هذه الدفعة، وتركيبُه
 *    خلفَ رايةٍ مطفأةٍ دفعةٌ لاحقة (`ADR 0339` المبدأ 6).
 * ينتمي إلى: packages/infrastructure/wasla
 *
 * ## ما يحرسُه هذا العميلُ ولماذا
 *
 * - **Move Pro مصدرُ حقيقةِ حساباتِه.** `account_id` هوَ معرّفُ الحسابِ عندَنا (`users.id`) ولا يصيرُ معرّفَ CORE.
 *   ومعرّفُ الربطِ (`account_link_id`) ومعرّفُ الهويّةِ في CORE (`identity_id`) يُقرآنِ ولا يُستعمَلانِ مفتاحًا محليًّا.
 * - **لا ربطَ بتشابهِ البيانات.** الطلبُ يحملُ قناةً **تحقّقنا منها** ووقتَ التحقّق (`verified_at`) ولا يُرسَلُ بلا ذلك.
 *   واسمٌ أو هاتفٌ «يشبهُ» لا يكفي لنداءِ هذا العميل.
 * - **CORE لا يدمجُ الحسابات.** ردُّ `409` يعني أنّ الحسابَ مربوطٌ بهويّةٍ أخرى أو العكس، ويعودُ هنا تعارضًا صريحًا
 *   (`conflict`) يُحالُ إلى مسارٍ بشريٍّ مدقَّق (`B-2`). لا يُعادُ ولا يُفكُّ الربطُ القديمُ آليًّا.
 * - **المنتجُ من الاعتمادِ لا من الجسم.** CORE يستنبطُ `system` من رمزِ خدمةِ Move، فلا يُرسَلُ حقلُ منتجٍ في الجسم.
 * - **الصادرُ عبرَ البوّابة.** النداءُ يمرُّ من `createGuardedFetch("core-account-links")`، فلا يخرجُ إلّا إلى المضيفِ
 *   المضبوطِ في `CORE_API_BASE_URL` (`W-6` · `ADR 0086`).
 */

import { createGuardedFetch, EgressDeniedError } from "../../shared/wasla/egress-gate.ts";

export const CORE_ACCOUNT_LINKS_PATH = "/v1/account-links";
export const CORE_ACCOUNT_LINK_TIMEOUT_MS = 5_000;

export type AccountLinkChannel = "telegram" | "phone" | "email";

export interface CoreAccountLink {
  readonly accountLinkId: string;
  readonly identityId: string;
  readonly system: "wasla-market" | "wasla-move" | "wasla-trust";
  readonly accountId: string;
  readonly basisChannelType: AccountLinkChannel;
  readonly basisVerifiedAt: string;
  readonly status: "active" | "unlinked";
  readonly linkedAt: string;
  readonly unlinkedAt: string | null;
}

export interface CoreAccountLinkResult extends CoreAccountLink {
  readonly created: boolean;
  readonly identityCreated: boolean;
}

/** نتيجةٌ مغلقةُ المفردات: لا يُقرأُ نثرٌ لتقريرِ ما بعدَها. */
export type AccountLinkOutcome<T> =
  | { readonly kind: "ok"; readonly value: T }
  /** `404`: لا ربطَ نشطَ لهذا الحساب. */
  | { readonly kind: "not_found" }
  /**
   * `409`: تعارضٌ لا يُحلُّ آليًّا — CORE يفتحُ له حالةَ مراجعةٍ مركزيّةً (CORE ADR 0031) ويُعيدُ
   * معرّفَها في `details.review_case_id`. غيابُه (جسمٌ قديمٌ أو معيب) يبقى `null` صريحًا لا تخمينًا.
   */
  | {
      readonly kind: "conflict";
      readonly detail: string;
      readonly reviewCaseId: string | null;
      /** `details.account_link_id`: الربطُ القائمُ الحاجب (غائبٌ في `verified_channel_inactive`). */
      readonly blockingAccountLinkId: string | null;
    }
  /** `400`/`401`/`403` أو جسمٌ لا يطابقُ العقد: لا يصلحُه انتظار. */
  | { readonly kind: "rejected"; readonly status: number; readonly detail: string }
  /** شبكةٌ أو مهلةٌ أو `429`/`5xx`: يُعادُ لاحقًا. */
  | { readonly kind: "retry"; readonly detail: string };

export interface LinkAccountInput {
  /** معرّفُ الحسابِ في Move Pro (`users.id`). */
  readonly accountId: string;
  readonly channelType: AccountLinkChannel;
  /** المعرّفُ الحرفيُّ للقناةِ كما تحقّقنا منه — لا قيمةٌ مُطبَّعةٌ ولا مُخمَّنة. */
  readonly externalId: string;
  /** وقتُ تحقّقِنا من القناة، ISO-8601. */
  readonly verifiedAt: string;
  readonly correlationId?: string;
}

export interface CoreAccountLinkClientConfig {
  readonly baseUrl: string;
  readonly bearerToken: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export const CORE_ACCOUNT_LINK_REVIEW_CASES_PATH = "/v1/account-link-review-cases";

export const REVIEW_CASE_STATUSES = [
  "open",
  "in_review",
  "awaiting_information",
  "resolved_upheld",
  "resolved_dismissed",
  "reopened",
] as const;
export type ReviewCaseStatus = (typeof REVIEW_CASE_STATUSES)[number];

/** ما يراه المنتجُ من حالةِ مراجعةٍ تخصُّه (`AccountLinkReviewService.view` عندَ CORE). */
export interface CoreAccountLinkReviewCase {
  readonly reviewCaseId: string;
  readonly accountId: string;
  readonly conflictKind: string;
  readonly status: ReviewCaseStatus;
  readonly decision: "upheld" | "dismissed" | null;
  readonly openedAt: string;
  readonly resolvedAt: string | null;
}

export interface CoreAccountLinkClient {
  link(input: LinkAccountInput): Promise<AccountLinkOutcome<CoreAccountLinkResult>>;
  read(accountId: string, correlationId?: string): Promise<AccountLinkOutcome<CoreAccountLink>>;
  unlink(
    accountId: string,
    reason: string,
    correlationId?: string,
  ): Promise<AccountLinkOutcome<CoreAccountLink>>;
  /** حالةُ مراجعةٍ فتحَها CORE لتعارضٍ لنا. حالةُ منتجٍ آخرَ تُجابُ `404` كالمعدوم. */
  readReviewCase(
    reviewCaseId: string,
    correlationId?: string,
  ): Promise<AccountLinkOutcome<CoreAccountLinkReviewCase>>;
}

const CHANNELS: readonly AccountLinkChannel[] = ["telegram", "phone", "email"];
const SYSTEMS = ["wasla-market", "wasla-move", "wasla-trust"] as const;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function text(value: string, max: number): boolean {
  return value.length >= 1 && value.length <= max;
}

/** رفضٌ محليٌّ قبلَ الشبكة: ما يرفضُه العقدُ لا يُرسَل. */
export function validateLinkInput(input: LinkAccountInput): string | null {
  if (!text(input.accountId, 200)) return "account_id: 1..200 حرفًا";
  if (!CHANNELS.includes(input.channelType)) return "channel_type: telegram | phone | email";
  if (!text(input.externalId, 200)) return "external_id: 1..200 حرفًا";
  if (!ISO_INSTANT.test(input.verifiedAt) || Number.isNaN(Date.parse(input.verifiedAt))) {
    return "verified_at: وقتٌ ISO-8601 — الربطُ بلا تحقّقٍ مُثبَتٍ لا يُرسَل";
  }
  return null;
}

function str(o: Record<string, unknown>, k: string): string | undefined {
  const v = o[k];
  return typeof v === "string" ? v : undefined;
}

/** قراءةُ `AccountLink` حرفًا كما في العقد؛ أيُّ نقصٍ يُقرأُ مخالفةً لا قيمةً افتراضيّة. */
export function parseAccountLink(body: unknown): CoreAccountLink | null {
  if (body === null || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  const accountLinkId = str(o, "account_link_id");
  const identityId = str(o, "identity_id");
  const system = str(o, "system");
  const accountId = str(o, "account_id");
  const basis = str(o, "basis_channel_type");
  const basisVerifiedAt = str(o, "basis_verified_at");
  const status = str(o, "status");
  const linkedAt = str(o, "linked_at");
  const unlinked = o.unlinked_at;
  if (
    accountLinkId === undefined ||
    identityId === undefined ||
    accountId === undefined ||
    basisVerifiedAt === undefined ||
    linkedAt === undefined ||
    !SYSTEMS.includes(system as (typeof SYSTEMS)[number]) ||
    !CHANNELS.includes(basis as AccountLinkChannel) ||
    (status !== "active" && status !== "unlinked") ||
    !(unlinked === null || typeof unlinked === "string")
  ) {
    return null;
  }
  return {
    accountLinkId,
    identityId,
    system: system as CoreAccountLink["system"],
    accountId,
    basisChannelType: basis as AccountLinkChannel,
    basisVerifiedAt,
    status,
    linkedAt,
    unlinkedAt: unlinked as string | null,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** قراءةُ حالةِ المراجعةِ حرفًا؛ أيُّ نقصٍ مخالفةٌ لا قيمةٌ افتراضيّة. */
export function parseReviewCase(body: unknown): CoreAccountLinkReviewCase | null {
  if (body === null || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  const reviewCaseId = str(o, "review_case_id");
  const accountId = str(o, "account_id");
  const conflictKind = str(o, "conflict_kind");
  const status = str(o, "status");
  const openedAt = str(o, "opened_at");
  const decision = o.decision;
  const resolvedAt = o.resolved_at;
  if (
    reviewCaseId === undefined ||
    accountId === undefined ||
    conflictKind === undefined ||
    openedAt === undefined ||
    !REVIEW_CASE_STATUSES.includes(status as ReviewCaseStatus) ||
    !(decision === null || decision === "upheld" || decision === "dismissed") ||
    !(resolvedAt === null || typeof resolvedAt === "string")
  ) {
    return null;
  }
  return {
    reviewCaseId,
    accountId,
    conflictKind,
    status: status as ReviewCaseStatus,
    decision,
    openedAt,
    resolvedAt,
  };
}

function conflictDetail(raw: string, key: "review_case_id" | "account_link_id"): string | null {
  try {
    const body = JSON.parse(raw) as { details?: Record<string, unknown> } | null;
    const id = body?.details?.[key];
    return typeof id === "string" && UUID.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** `details.review_case_id` من خطأِ CORE (`{code,message,details,…}`) — وإلّا `null`. */
export function reviewCaseIdFromConflict(raw: string): string | null {
  return conflictDetail(raw, "review_case_id");
}

function snippet(body: string): string {
  return body.trim().slice(0, 300);
}

export function createCoreAccountLinkClient(
  config: CoreAccountLinkClientConfig,
): CoreAccountLinkClient {
  const doFetch = createGuardedFetch("core-account-links", config.fetchImpl, { env: process.env });
  const timeoutMs = config.timeoutMs ?? CORE_ACCOUNT_LINK_TIMEOUT_MS;
  const root = config.baseUrl.replace(/\/+$/, "");
  const base = `${root}${CORE_ACCOUNT_LINKS_PATH}`;

  async function call<T>(
    url: string,
    init: { method: "GET" | "POST"; body?: unknown; correlationId?: string },
    parse: (body: unknown) => T | null,
    okStatuses: readonly number[],
  ): Promise<AccountLinkOutcome<T>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers: Record<string, string> = { authorization: `Bearer ${config.bearerToken}` };
    if (init.body !== undefined) headers["content-type"] = "application/json";
    if (init.correlationId !== undefined) headers["x-correlation-id"] = init.correlationId;
    let response: Response;
    try {
      response = await doFetch(url, {
        method: init.method,
        headers,
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: controller.signal,
      });
    } catch (error) {
      // مضيفٌ غيرُ المضبوطِ في `CORE_API_BASE_URL`: خطأُ ضبطٍ لا يُصلحُه انتظار.
      if (error instanceof EgressDeniedError) {
        return { kind: "rejected", status: 0, detail: `EGRESS_DENIED: ${error.message}` };
      }
      return {
        kind: "retry",
        detail: controller.signal.aborted
          ? `TIMEOUT: ${timeoutMs}ms`
          : `NETWORK: ${error instanceof Error ? error.message : String(error)}`,
      };
    } finally {
      clearTimeout(timer);
    }
    const raw = await response.text().catch(() => "");
    if (okStatuses.includes(response.status)) {
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return { kind: "retry", detail: `MALFORMED_BODY: HTTP ${response.status}` };
      }
      const value = parse(json);
      if (value === null) {
        return {
          kind: "rejected",
          status: response.status,
          detail: "CONTRACT_MISMATCH: جسمٌ لا يطابقُ العقد",
        };
      }
      return { kind: "ok", value };
    }
    if (response.status === 404) return { kind: "not_found" };
    if (response.status === 409) {
      return {
        kind: "conflict",
        detail: snippet(raw),
        reviewCaseId: reviewCaseIdFromConflict(raw),
        blockingAccountLinkId: conflictDetail(raw, "account_link_id"),
      };
    }
    if (response.status === 429 || response.status >= 500) {
      return { kind: "retry", detail: `HTTP ${response.status}: ${snippet(raw)}` };
    }
    return { kind: "rejected", status: response.status, detail: snippet(raw) };
  }

  return {
    async link(input) {
      const invalid = validateLinkInput(input);
      if (invalid !== null)
        return { kind: "rejected", status: 0, detail: `LOCAL_VALIDATION: ${invalid}` };
      return call(
        base,
        {
          method: "POST",
          body: {
            account_id: input.accountId,
            channel_type: input.channelType,
            external_id: input.externalId,
            verified_at: input.verifiedAt,
          },
          ...(input.correlationId === undefined ? {} : { correlationId: input.correlationId }),
        },
        (body) => {
          const link = parseAccountLink(body);
          const o = body as Record<string, unknown>;
          if (
            link === null ||
            typeof o.created !== "boolean" ||
            typeof o.identity_created !== "boolean"
          ) {
            return null;
          }
          return { ...link, created: o.created, identityCreated: o.identity_created };
        },
        [200, 201],
      );
    },
    async read(accountId, correlationId) {
      if (!text(accountId, 200)) {
        return { kind: "rejected", status: 0, detail: "LOCAL_VALIDATION: account_id: 1..200 حرفًا" };
      }
      return call(
        `${base}/${encodeURIComponent(accountId)}`,
        { method: "GET", ...(correlationId === undefined ? {} : { correlationId }) },
        parseAccountLink,
        [200],
      );
    },
    async unlink(accountId, reason, correlationId) {
      if (!text(accountId, 200) || !text(reason, 500)) {
        return {
          kind: "rejected",
          status: 0,
          detail: "LOCAL_VALIDATION: account_id 1..200 وreason 1..500",
        };
      }
      return call(
        `${base}/unlink`,
        {
          method: "POST",
          body: { account_id: accountId, reason },
          ...(correlationId === undefined ? {} : { correlationId }),
        },
        parseAccountLink,
        [200],
      );
    },
    async readReviewCase(reviewCaseId, correlationId) {
      if (!UUID.test(reviewCaseId)) {
        return { kind: "rejected", status: 0, detail: "LOCAL_VALIDATION: review_case_id: uuid" };
      }
      return call(
        `${root}${CORE_ACCOUNT_LINK_REVIEW_CASES_PATH}/${reviewCaseId}`,
        { method: "GET", ...(correlationId === undefined ? {} : { correlationId }) },
        parseReviewCase,
        [200],
      );
    },
  };
}
