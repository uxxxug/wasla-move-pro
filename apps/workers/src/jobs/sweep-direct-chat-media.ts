/**
 * الغرض: `WR-73` (ADR 0335) — مكنسةُ ملفّاتِ المحادثةِ المباشرة: تحذفُ من الدلوِ الخاصِّ
 *   (`direct-chat-media`) ما لا يجوزُ بقاؤه، ثمّ تُتِمُّ السجلَّ في القاعدة:
 *   - `orphan_pending`: حجزٌ معلَّقٌ أقدمُ من 15 دقيقة (رفعٌ أو ربطٌ فشل).
 *   - `message_gone`: ملفٌّ حُذفت رسالتُه أو زالت غرفتُه (محوُ حساب).
 *   - `retention`: بلغَ 30 يوماً من وقتِ رفعِه (`expires_at` ثابتٌ لا يُمدَّد).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/workers/src/jobs
 * يُستخدم من: `apps/workers/src/container.ts` (مهمّةٌ عامّةٌ تُسجَّلُ حينَ يُهيَّأُ المخزن).
 *
 * ## الحذفُ ملفّاً ملفّاً، وإعادةُ المحاولة
 *   كلُّ ملفٍّ يُحذَفُ وحدَه: فشلُ واحدٍ لا يحبسُ الدفعة. ما نجحَ يُتَمُّ سجلُّه، وما فشلَ يُعَدُّ
 *   ويُؤجَّلُ في القاعدة (`fail_direct_chat_media_sweep`: تباعدٌ أُسّيٌّ حتّى 6 ساعات) ثمّ يُلتقَطُ
 *   ثانيةً. لا يُعلَّمُ ملفٌّ «محذوفاً» وهو في المخزن. والترتيبُ «احذف الملفَّ ثمّ السجلّ»: إن سقطَ
 *   العاملُ بينهما أعادَ الشوطُ التالي الالتقاط، والحذفُ متكرّرٌ بلا ضرر.
 *   لا يُسجَّلُ مسارٌ ولا رابط — أعدادٌ فقط.
 */

import type { Sql } from "../../../../packages/infrastructure/db/client.ts";
import { ok, type Result } from "../../../../packages/shared/result/index.ts";

export interface DirectChatMediaSweepItem {
  readonly id: string;
  readonly objectPath: string;
  readonly reason: "orphan_pending" | "message_gone" | "retention";
}

export interface DirectChatMediaSweepDeps {
  claim(limit: number): Promise<readonly DirectChatMediaSweepItem[]>;
  complete(ids: readonly string[]): Promise<void>;
  /** يُعَدُّ الفشلُ ويُؤجَّلُ الالتقاطُ التالي — الرمزُ مصنَّفٌ (`[A-Z_]`) لا نصُّ خطأ. */
  fail(ids: readonly string[], error: string): Promise<void>;
  remove(objectPaths: readonly string[]): Promise<Result<void, string>>;
}

export interface DirectChatMediaSweepReport {
  readonly claimed: number;
  readonly removed: number;
  readonly failed: number;
  readonly byReason: Readonly<Record<DirectChatMediaSweepItem["reason"], number>>;
}

export const DIRECT_CHAT_MEDIA_SWEEP_BATCH = 100;

export async function sweepDirectChatMedia(
  deps: DirectChatMediaSweepDeps,
): Promise<Result<DirectChatMediaSweepReport, string>> {
  const items = await deps.claim(DIRECT_CHAT_MEDIA_SWEEP_BATCH);
  const byReason = { orphan_pending: 0, message_gone: 0, retention: 0 };
  for (const item of items) byReason[item.reason] += 1;
  if (items.length === 0) return ok({ claimed: 0, removed: 0, failed: 0, byReason });

  const done: string[] = [];
  const failed = new Map<string, string[]>();
  for (const item of items) {
    const removed = await deps.remove([item.objectPath]);
    if (removed.ok) {
      done.push(item.id);
    } else {
      const code = /^[A-Z_]{1,40}$/.test(removed.error) ? removed.error : "STORE_FAILED";
      failed.set(code, [...(failed.get(code) ?? []), item.id]);
    }
  }
  if (done.length > 0) await deps.complete(done);
  let failedCount = 0;
  for (const [code, ids] of failed) {
    failedCount += ids.length;
    await deps.fail(ids, code);
  }
  return ok({ claimed: items.length, removed: done.length, failed: failedCount, byReason });
}

const REASONS = new Set(["orphan_pending", "message_gone", "retention"]);

/** منفذُ القاعدةِ لدوالِّ `20261210120000` (`claim_…`/`complete_…`/`fail_…`). */
export function createDirectChatMediaSweepStore(
  sql: Sql,
): Pick<DirectChatMediaSweepDeps, "claim" | "complete" | "fail"> {
  return {
    claim: async (limit) => {
      const rows = await sql.unsafe<{ result: unknown }[]>(
        "select claim_direct_chat_media_sweep($1::integer) as result",
        [limit],
      );
      const raw = rows[0]?.result;
      if (!Array.isArray(raw)) return [];
      const items: DirectChatMediaSweepItem[] = [];
      for (const entry of raw) {
        if (typeof entry !== "object" || entry === null) continue;
        const { id, object_path: objectPath, reason } = entry as Record<string, unknown>;
        if (
          typeof id !== "string" ||
          typeof objectPath !== "string" ||
          typeof reason !== "string" ||
          !REASONS.has(reason)
        ) {
          continue;
        }
        items.push({ id, objectPath, reason: reason as DirectChatMediaSweepItem["reason"] });
      }
      return items;
    },
    complete: async (ids) => {
      await sql.unsafe("select complete_direct_chat_media_sweep($1::uuid[]) as result", [
        ids as never,
      ]);
    },
    fail: async (ids, error) => {
      await sql.unsafe("select fail_direct_chat_media_sweep($1::uuid[], $2::text) as result", [
        ids as never,
        error,
      ]);
    },
  };
}
