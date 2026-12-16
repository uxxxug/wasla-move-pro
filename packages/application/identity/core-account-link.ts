/**
 * الغرض: `WR-87` — ربطُ حسابِ Move Pro بطبقةِ ربطِ الحساباتِ في CORE ربطًا حقيقيًّا:
 *   قراءةُ الحالة، والربطُ بفعلٍ صريحٍ ومعرّفٍ مُتحقَّق، والفكُّ الصريح، والفكُّ بعدَ حكمِ مراجعةٍ في CORE.
 * الحالة: منفّذ فعلياً — `WR-87`. العقد: `docs/wasla-pro/19-identity-link.md` §«WR-87».
 * ينتمي إلى: packages/application/identity
 * يُستخدم من: `apps/gateway/src/routes/move-core-link.ts` و`scripts/core-account-link-review-unlink.ts`.
 *
 * ## قراراتُ المالكِ المُنفَّذةُ هنا (التوجيه §4.1)
 * - **معرّفٌ مُتحقَّقٌ حرفيٌّ وفعلٌ صريح:** لا ربطَ إلّا بـ`initData` تيليجرامَ موقَّعٍ طازجٍ في جسمِ الطلب،
 *   ومعرّفُ تيليجرامَ فيه **يساوي** معرّفَ الجلسة. لا اسمَ ولا هاتفَ ولا بريدَ «يشبهُ».
 * - **التعارضُ حالةٌ مركزيّةٌ في CORE:** ردُّ `409` يحملُ `review_case_id`، فيُسجَّلُ كما هوَ ويُعرَضُ،
 *   ولا يُبنى في Move طابورُ مراجعةٍ موازٍ ولا يُعادُ الطلبُ آليًّا.
 * - **لا دمجَ ولا فكَّ آليّ:** الفكُّ إمّا طلبُ صاحبِ الحسابِ نفسِه، وإمّا فعلُ مشغِّلٍ صريحٌ بعدَ أن حكمَ
 *   مراجِعُ CORE بـ`upheld` في حالةٍ تخصُّ ذلك الحسابَ عينَه.
 * - **ما قالَه CORE يُسجَّلُ بعدَ جوابِه:** الكتابةُ المحليّةُ تلي ردَّ CORE ولا تسبقُه، فلا مرآةَ تدّعي ربطًا
 *   لم يقبلْه CORE.
 */

import type {
  AccountLinkOutcome,
  CoreAccountLink,
  CoreAccountLinkResult,
  CoreAccountLinkReviewCase,
} from "../../infrastructure/wasla/core-account-link-client.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { TelegramIdentityVerifier } from "./ports.ts";

/** المنفذُ إلى CORE — يطابقُه `createCoreAccountLinkClient`. */
export interface CoreAccountLinkPort {
  link(input: {
    accountId: string;
    channelType: "telegram";
    externalId: string;
    verifiedAt: string;
    correlationId?: string;
  }): Promise<AccountLinkOutcome<CoreAccountLinkResult>>;
  unlink(
    accountId: string,
    reason: string,
    correlationId?: string,
  ): Promise<AccountLinkOutcome<CoreAccountLink>>;
  readReviewCase(
    reviewCaseId: string,
    correlationId?: string,
  ): Promise<AccountLinkOutcome<CoreAccountLinkReviewCase>>;
}

export type CoreLinkState = "linked" | "conflict" | "unlinked";

export interface CoreLinkMirror {
  readonly state: CoreLinkState;
  readonly account_link_id: string | null;
  readonly identity_id: string | null;
  readonly basis_channel: "telegram" | null;
  readonly basis_verified_at: string | null;
  readonly review_case_id: string | null;
  readonly blocking_account_link_id: string | null;
  readonly linked_at: string | null;
  readonly unlinked_at: string | null;
  readonly updated_at: string;
}

export type CoreLinkAction = "linked" | "link_repeated" | "conflict" | "unlinked";
export type CoreLinkReason = "account_request" | "review_upheld";

export interface CoreLinkRecord {
  readonly userId: string;
  readonly action: CoreLinkAction;
  readonly actor: "account" | "operator";
  readonly accountLinkId?: string;
  readonly identityId?: string;
  readonly verifiedAt?: string;
  readonly reviewCaseId?: string;
  readonly reasonCode?: CoreLinkReason;
}

export interface CoreLinkStoreFailure {
  readonly code: "CORE_LINK_STORE_FAILED" | "ACCOUNT_NOT_FOUND" | "INVALID_REQUEST";
}

/** المرآةُ المحليّة — يطابقُها `createPostgresCoreAccountLinkStore`. */
export interface CoreAccountLinkStore {
  read(userId: string): Promise<Result<CoreLinkMirror | null, CoreLinkStoreFailure>>;
  record(entry: CoreLinkRecord): Promise<Result<CoreLinkMirror | null, CoreLinkStoreFailure>>;
}

export interface CoreAccountLinkDeps {
  readonly store: CoreAccountLinkStore;
  readonly core: CoreAccountLinkPort;
  readonly verifier: TelegramIdentityVerifier;
  readonly now: () => Date;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
}

export interface CoreLinkViewer {
  readonly userId: string;
  readonly telegramUserId: string;
}

/** رموزُ الرفضِ العامّة — مغلقةٌ، وكلٌّ منها حالةُ HTTP في المسار. */
export type CoreLinkError =
  | "ACCOUNT_NOT_FOUND"
  | "INVALID_BODY"
  | "TELEGRAM_PROOF_REJECTED"
  | "TELEGRAM_IDENTITY_MISMATCH"
  | "CORE_LINK_CONFLICT"
  | "CORE_LINK_NOT_FOUND"
  | "CORE_LINK_REJECTED"
  | "CORE_LINK_UNAVAILABLE"
  | "CORE_LINK_STORE_FAILED"
  | "REVIEW_CASE_NOT_FOUND"
  | "REVIEW_CASE_NOT_UPHELD";

export interface CoreReviewView {
  readonly review_case_id: string;
  readonly status: string;
  readonly decision: string | null;
  readonly conflict_kind: string;
}

export interface CoreLinkView {
  readonly link: CoreLinkMirror | null;
  /** حالةُ المراجعةِ عندَ CORE — `null` إن لا تعارض، أو إن تعذّرت القراءةُ (`review_unavailable`). */
  readonly review: CoreReviewView | null;
  readonly review_unavailable?: true;
}

function storeError(e: CoreLinkStoreFailure): CoreLinkError {
  return e.code === "ACCOUNT_NOT_FOUND" ? "ACCOUNT_NOT_FOUND" : "CORE_LINK_STORE_FAILED";
}

function reviewView(c: CoreAccountLinkReviewCase): CoreReviewView {
  return {
    review_case_id: c.reviewCaseId,
    status: c.status,
    decision: c.decision,
    conflict_kind: c.conflictKind,
  };
}

/** `GET`: المرآةُ، ومعها حالةُ المراجعةِ من CORE حيًّا إن كانَ تعارض. */
export async function readCoreLink(
  deps: CoreAccountLinkDeps,
  userId: string,
  correlationId?: string,
): Promise<Result<CoreLinkView, CoreLinkError>> {
  const mirror = await deps.store.read(userId);
  if (!mirror.ok) return err(storeError(mirror.error));
  const link = mirror.value;
  if (link === null || link.state !== "conflict" || link.review_case_id === null) {
    return ok({ link, review: null });
  }
  const review = await deps.core.readReviewCase(link.review_case_id, correlationId);
  if (review.kind !== "ok") {
    deps.log?.("core_link.review_read_failed", { outcome: review.kind });
    return ok({ link, review: null, review_unavailable: true });
  }
  return ok({ link, review: reviewView(review.value) });
}

/** نصُّ `initData` في جسمِ الطلبِ وحدَه — لا حقلَ هويّةٍ منفصلٌ يُقبَل. */
export function parseLinkBody(body: unknown): { initData: string } | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  const initData = (body as Record<string, unknown>).initData;
  if (keys.length !== 1 || typeof initData !== "string") return null;
  if (initData.length < 1 || initData.length > 4096) return null;
  return { initData };
}

export function parseUnlinkBody(body: unknown): { reason: "account_request" } | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  const reason = (body as Record<string, unknown>).reason;
  if (keys.length !== 1 || reason !== "account_request") return null;
  return { reason };
}

/**
 * `POST link`: التحقّقُ من `initData` ← المطابقةُ بالجلسة ← CORE ← المرآة.
 * `201`/`200` من CORE ⇒ `linked`/`link_repeated`؛ `409` ⇒ `conflict` بحالةِ المراجعة.
 */
export async function linkCoreAccount(
  deps: CoreAccountLinkDeps,
  viewer: CoreLinkViewer,
  initData: string,
  correlationId?: string,
): Promise<Result<CoreLinkView, CoreLinkError>> {
  const proof = deps.verifier.verify(initData, Math.floor(deps.now().getTime() / 1000));
  if (!proof.ok) {
    deps.log?.("core_link.proof_rejected", { reason: proof.error.reason });
    return err("TELEGRAM_PROOF_REJECTED");
  }
  // المعرّفُ المُتحقَّقُ **حرفيًّا** — لا تطبيعَ ولا مقارنةَ أرقامٍ تقبلُ صفرًا بادئًا.
  if (proof.value.telegramUserId !== viewer.telegramUserId) {
    deps.log?.("core_link.identity_mismatch", {});
    return err("TELEGRAM_IDENTITY_MISMATCH");
  }
  const verifiedAt = new Date(proof.value.authDateSeconds * 1000).toISOString();
  const outcome = await deps.core.link({
    accountId: viewer.userId,
    channelType: "telegram",
    externalId: proof.value.telegramUserId,
    verifiedAt,
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  if (outcome.kind === "conflict") {
    if (outcome.reviewCaseId === null) {
      // CORE يفتحُ حالةً لكلِّ تعارض؛ غيابُ معرّفِها مخالفةُ عقدٍ لا تعارضٌ نُخزِّنُه بلا مرجع.
      deps.log?.("core_link.conflict_without_case", {});
      return err("CORE_LINK_REJECTED");
    }
    const recorded = await deps.store.record({
      userId: viewer.userId,
      action: "conflict",
      actor: "account",
      reviewCaseId: outcome.reviewCaseId,
      ...(outcome.blockingAccountLinkId === null
        ? {}
        : { accountLinkId: outcome.blockingAccountLinkId }),
    });
    if (!recorded.ok) return err(storeError(recorded.error));
    const review = await deps.core.readReviewCase(outcome.reviewCaseId, correlationId);
    return ok({
      link: recorded.value,
      review: review.kind === "ok" ? reviewView(review.value) : null,
      ...(review.kind === "ok" ? {} : { review_unavailable: true as const }),
    });
  }
  if (outcome.kind === "retry") {
    deps.log?.("core_link.core_unavailable", {});
    return err("CORE_LINK_UNAVAILABLE");
  }
  if (outcome.kind !== "ok") {
    deps.log?.("core_link.core_rejected", { outcome: outcome.kind });
    return err("CORE_LINK_REJECTED");
  }
  if (outcome.value.accountId !== viewer.userId || outcome.value.system !== "wasla-move") {
    deps.log?.("core_link.core_answered_other_account", {});
    return err("CORE_LINK_REJECTED");
  }
  const recorded = await deps.store.record({
    userId: viewer.userId,
    action: outcome.value.created ? "linked" : "link_repeated",
    actor: "account",
    accountLinkId: outcome.value.accountLinkId,
    identityId: outcome.value.identityId,
    verifiedAt: outcome.value.basisVerifiedAt,
  });
  if (!recorded.ok) return err(storeError(recorded.error));
  return ok({ link: recorded.value, review: null });
}

/** `POST unlink`: صاحبُ الحسابِ يطلبُ فكَّ ربطِه بنفسِه — فعلٌ صريحٌ بسببٍ من قائمةٍ مغلقة. */
export async function unlinkCoreAccount(
  deps: CoreAccountLinkDeps,
  userId: string,
  correlationId?: string,
): Promise<Result<CoreLinkView, CoreLinkError>> {
  const mirror = await deps.store.read(userId);
  if (!mirror.ok) return err(storeError(mirror.error));
  const outcome = await deps.core.unlink(userId, "account_request", correlationId);
  if (outcome.kind === "not_found") return err("CORE_LINK_NOT_FOUND");
  if (outcome.kind === "retry") return err("CORE_LINK_UNAVAILABLE");
  if (outcome.kind !== "ok") {
    deps.log?.("core_link.unlink_rejected", { outcome: outcome.kind });
    return err("CORE_LINK_REJECTED");
  }
  const recorded = await deps.store.record({
    userId,
    action: "unlinked",
    actor: "account",
    reasonCode: "account_request",
  });
  if (!recorded.ok) return err(storeError(recorded.error));
  return ok({ link: recorded.value, review: null });
}

/**
 * فعلُ المشغِّلِ بعدَ حكمِ مراجعةٍ في CORE — **صريحٌ ومُسمّى**، لا يُستدعى من مسارٍ عامٍّ ولا من مُشغِّل:
 *   ١. الحالةُ تخصُّنا (CORE يُجيبُ غيرَها `404`) وحُكِمَ فيها `upheld`.
 *   ٢. مرآةُ الحسابِ الطالبِ (`account_id` في الحالة) في `conflict` بالحالةِ نفسِها، وفيها الربطُ الحاجبُ
 *      الذي سمّاه CORE.
 *   ٣. المشغِّلُ يُسمّي الحسابَ الحاجبَ، و**ربطُه النشطُ عندَ CORE هوَ الربطُ الحاجبُ عينُه** (مساواةُ معرّف).
 *   ٤. فكُّه عندَ CORE بسببٍ يُسمّي الحالة، ثمّ سطرٌ في سجلِّ الإلحاق (`operator` · `review_upheld`).
 * ولا يُعادُ ربطُ الطالبِ آليًّا: صاحبُه يربطُ بفعلِه الصريحِ بعدَها.
 */
export async function unlinkAfterReview(
  deps: Pick<CoreAccountLinkDeps, "store" | "log"> & {
    readonly core: CoreAccountLinkPort & {
      read(accountId: string, correlationId?: string): Promise<AccountLinkOutcome<CoreAccountLink>>;
    };
  },
  input: { readonly reviewCaseId: string; readonly blockingAccountId: string },
  correlationId?: string,
): Promise<Result<{ unlinkedAccountId: string; requestingAccountId: string }, CoreLinkError>> {
  const review = await deps.core.readReviewCase(input.reviewCaseId, correlationId);
  if (review.kind === "not_found") return err("REVIEW_CASE_NOT_FOUND");
  if (review.kind === "retry") return err("CORE_LINK_UNAVAILABLE");
  if (review.kind !== "ok") return err("CORE_LINK_REJECTED");
  if (review.value.status !== "resolved_upheld" || review.value.decision !== "upheld") {
    return err("REVIEW_CASE_NOT_UPHELD");
  }
  const requester = await deps.store.read(review.value.accountId);
  if (!requester.ok) return err(storeError(requester.error));
  const mirror = requester.value;
  if (
    mirror === null ||
    mirror.state !== "conflict" ||
    mirror.review_case_id !== input.reviewCaseId ||
    mirror.blocking_account_link_id === null
  ) {
    return err("REVIEW_CASE_NOT_FOUND");
  }
  const blocking = await deps.core.read(input.blockingAccountId, correlationId);
  if (blocking.kind === "retry") return err("CORE_LINK_UNAVAILABLE");
  if (
    blocking.kind !== "ok" ||
    blocking.value.status !== "active" ||
    blocking.value.accountLinkId !== mirror.blocking_account_link_id
  ) {
    deps.log?.("core_link.review_blocking_mismatch", { outcome: blocking.kind });
    return err("CORE_LINK_NOT_FOUND");
  }
  const unlinked = await deps.core.unlink(
    input.blockingAccountId,
    `review_upheld:${input.reviewCaseId}`,
    correlationId,
  );
  if (unlinked.kind === "not_found") return err("CORE_LINK_NOT_FOUND");
  if (unlinked.kind === "retry") return err("CORE_LINK_UNAVAILABLE");
  if (unlinked.kind !== "ok") return err("CORE_LINK_REJECTED");
  const recorded = await deps.store.record({
    userId: input.blockingAccountId,
    action: "unlinked",
    actor: "operator",
    reviewCaseId: input.reviewCaseId,
    reasonCode: "review_upheld",
  });
  if (!recorded.ok) return err(storeError(recorded.error));
  return ok({
    unlinkedAccountId: input.blockingAccountId,
    requestingAccountId: review.value.accountId,
  });
}
