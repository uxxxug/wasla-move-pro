/**
 * الغرض: إرسالُ طلباتِ المحوِ المعلَّقةِ إلى CORE وتسجيلُ ما أجابَ به (`WR-87`، CORE ADR 0035).
 *   `erase_my_account` يُودِعُ طلبَين دائمَين (`account_link` و`legacy_identity`) في معاملتِه؛ وهذه
 *   الحالةُ تحجزُ المستحقَّ منها وتنادي CORE وتسجّلُ الانتقال: `complete` · `retained` · إعادة · `failed_contract`.
 *   و`legacy_identity` بعدَ 2026-12-19 (CORE ADR 0037، مسارُه أُزيل): العميلُ يرفضُه محلّيًّا
 *   (`LEGACY_IDENTITY_RETIRED`) فيُسجَّلُ `failed_contract` ظاهرًا ليدٍ — لا اكتمالَ مزعومًا. وكفُّ
 *   `erase_my_account` عن إيداعِه هجرةُ Supabase مؤجَّلةٌ (خارجَ نطاقِ هذا التغيير، قرارُ المالك).
 * الحالة: منفَّذ فعلياً؛ يُركِّبُه العاملُ خلفَ `MOVE_CORE_ERASURE=enabled` (مطفأٌ افتراضيًّا).
 * ينتمي إلى: packages/application/privacy
 * يُستخدم من: apps/workers/src/container.ts · tests/unit/core-erasure-dispatch.test.ts
 *
 * ## القواعد
 *   - **لا اكتمالَ إلّا بـ`erasure_complete: true`.** `false` ⇒ `retained` ويُعادُ الفحصُ بمهلةٍ متزايدة؛
 *     فقد يفكُّ المنتجُ الآخرُ ربطَه أو يمحوه، وتكرارُ النداءِ هوَ إعادةُ الفحص (العقد).
 *   - **الإعادةُ لا تفسد:** CORE إدمبوتنتيّ (الإعادةُ ⇒ `200` بأصفار)، والتسجيلُ في القاعدةِ يرفضُ
 *     الكتابةَ فوقَ حالةٍ نهائيّة.
 *   - **الرفضُ نهائيٌّ يحتاجُ يدًا:** `400`/`401`/`403`/`500`/مخالفةُ عقد ⇒ `failed_contract`، ويُرفَعُ في السجلّ.
 *   - **لا قيمةَ خامٌ** في السجلِّ ولا في التقرير: معرّفُ الطلبِ والعمليّةُ والحالةُ فقط.
 */

import type { Result } from "../../shared/result/index.ts";
import type { PortFailureError } from "../ports/index.ts";

export type CoreErasureOperation = "account_link" | "legacy_identity";

/** سببٌ ثابتٌ يُرسَلُ إلى CORE — لا نصَّ من المستخدم. */
export const CORE_ERASURE_REASON = "move_account_erased";
/** حدُّ الدفعةِ ومهلةُ الإيجار: تقنيّان، لا سياسةَ احتفاظ. */
export const CORE_ERASURE_BATCH = 20;
export const CORE_ERASURE_LEASE_SECONDS = 120;

export interface ClaimedCoreErasure {
  readonly id: string;
  readonly operation: CoreErasureOperation;
  readonly subjectKey: string;
  readonly state: "pending" | "retained";
  /** بعدَ زيادةِ الحجزِ الحاليّ (1 في أوّلِ محاولة). */
  readonly attempts: number;
}

export interface CoreErasureRecord {
  readonly id: string;
  readonly outcome: "complete" | "retained" | "retry" | "failed_contract";
  readonly httpStatus: number | null;
  readonly errorCode: string | null;
  readonly legacyReleased: boolean | null;
  readonly erasedLinks: number;
  readonly retainedLinks: readonly {
    readonly identity_link_id: string;
    readonly channel_type: string;
    readonly reason: string;
  }[];
  readonly nextAttemptAt: Date | null;
  readonly now: Date;
}

export interface CoreErasureStore {
  claim(
    limit: number,
    now: Date,
    leaseSeconds: number,
  ): Promise<Result<readonly ClaimedCoreErasure[], PortFailureError>>;
  record(entry: CoreErasureRecord): Promise<Result<void, PortFailureError>>;
}

/** يطابقُه `createCoreErasureClient` بنيويًّا. */
export type CoreErasurePortOutcome =
  | {
      readonly kind: "ok";
      readonly status: number;
      readonly value: {
        readonly erasureComplete: boolean;
        readonly legacyReleased: boolean | null;
        readonly erased: readonly {
          readonly identityLinkId: string;
          readonly channelType: string;
        }[];
        readonly retained: readonly {
          readonly identityLinkId: string;
          readonly channelType: string;
          readonly reason: string;
        }[];
      };
    }
  | {
      readonly kind: "retry";
      readonly status: number;
      readonly code: string;
      readonly retryAfterSeconds: number | null;
    }
  | { readonly kind: "rejected"; readonly status: number; readonly code: string };

export interface CoreErasurePort {
  erase(
    operation: CoreErasureOperation,
    subjectKey: string,
    reason: string,
    correlationId?: string,
  ): Promise<CoreErasurePortOutcome>;
}

export interface CoreErasureDispatchReport {
  readonly claimed: number;
  readonly complete: number;
  readonly retained: number;
  readonly retried: number;
  readonly failed: number;
  readonly recordFailures: number;
}

const MINUTE = 60;
/** إعادةُ الشبكةِ/429/503: 1، 2، 4… دقائق بسقفِ 6 ساعات — ما لم يقل CORE `retry-after` أطول. */
export function retryDelaySeconds(attempts: number, retryAfter: number | null): number {
  const backoff = Math.min(MINUTE * 2 ** Math.max(0, attempts - 1), 6 * 60 * MINUTE);
  return retryAfter === null ? backoff : Math.max(backoff, Math.min(retryAfter, 24 * 60 * MINUTE));
}

/** إعادةُ فحصِ المحتجَز: ساعةٌ ثمّ ضعفُها بسقفِ يوم. توقيتٌ تشغيليٌّ لا مدّةُ احتفاظ. */
export function retainedRecheckSeconds(attempts: number): number {
  return Math.min(60 * MINUTE * 2 ** Math.max(0, attempts - 1), 24 * 60 * MINUTE);
}

export async function dispatchCoreErasures(deps: {
  readonly store: CoreErasureStore;
  readonly core: CoreErasurePort;
  readonly now: () => Date;
  readonly limit?: number;
}): Promise<Result<CoreErasureDispatchReport, PortFailureError>> {
  const startedAt = deps.now();
  const claimed = await deps.store.claim(
    deps.limit ?? CORE_ERASURE_BATCH,
    startedAt,
    CORE_ERASURE_LEASE_SECONDS,
  );
  if (!claimed.ok) return claimed;
  let complete = 0;
  let retained = 0;
  let retried = 0;
  let failed = 0;
  let recordFailures = 0;
  for (const request of claimed.value) {
    const answer = await deps.core.erase(
      request.operation,
      request.subjectKey,
      CORE_ERASURE_REASON,
      `move-erasure-${request.id}`,
    );
    const now = deps.now();
    const at = (seconds: number) => new Date(now.getTime() + seconds * 1000);
    let entry: CoreErasureRecord;
    if (answer.kind === "ok") {
      const done = answer.value.erasureComplete && answer.value.retained.length === 0;
      entry = {
        id: request.id,
        outcome: done ? "complete" : "retained",
        httpStatus: answer.status,
        errorCode: null,
        legacyReleased: answer.value.legacyReleased,
        erasedLinks: answer.value.erased.length,
        retainedLinks: done
          ? []
          : answer.value.retained.map((r) => ({
              identity_link_id: r.identityLinkId,
              channel_type: r.channelType,
              reason: r.reason,
            })),
        nextAttemptAt: done ? null : at(retainedRecheckSeconds(request.attempts)),
        now,
      };
      // `erasure_complete=false` بلا قائمةِ احتجاز: لا يُعلَنُ اكتمالٌ ولا يُخترَعُ سبب — إعادة.
      if (!answer.value.erasureComplete && answer.value.retained.length === 0) {
        entry = {
          ...entry,
          outcome: "retry",
          errorCode: "INCOMPLETE_WITHOUT_REASON",
          nextAttemptAt: at(retryDelaySeconds(request.attempts, null)),
        };
      }
    } else if (answer.kind === "retry") {
      entry = {
        id: request.id,
        outcome: "retry",
        httpStatus: answer.status === 0 ? null : answer.status,
        errorCode: answer.code,
        legacyReleased: null,
        erasedLinks: 0,
        retainedLinks: [],
        nextAttemptAt: at(retryDelaySeconds(request.attempts, answer.retryAfterSeconds)),
        now,
      };
    } else {
      entry = {
        id: request.id,
        outcome: "failed_contract",
        httpStatus: answer.status === 0 ? null : answer.status,
        errorCode: answer.code,
        legacyReleased: null,
        erasedLinks: 0,
        retainedLinks: [],
        nextAttemptAt: null,
        now,
      };
    }
    const saved = await deps.store.record(entry);
    if (!saved.ok) {
      // الإيجارُ ينقضي فيعودُ الطلبُ مستحقًّا؛ والنداءُ الثاني إدمبوتنتيٌّ عندَ CORE.
      recordFailures += 1;
      continue;
    }
    if (entry.outcome === "complete") complete += 1;
    else if (entry.outcome === "retained") retained += 1;
    else if (entry.outcome === "retry") retried += 1;
    else failed += 1;
  }
  return {
    ok: true,
    value: { claimed: claimed.value.length, complete, retained, retried, failed, recordFailures },
  };
}
