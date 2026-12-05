/**
 * الغرض: `WR-39` — منفذُ القاعدةِ لدالتَي المحوِ الفوريِّ لملفّاتِ المحادثةِ
 *   (`claim_order_chat_media_purge` · `complete_order_chat_media_purge` من هجرةِ
 *   `20261104100000`). يُبنى منهُ — معَ حذفِ المخزنِ — منفذُ `mediaPurge`
 *   الذي تناديَهُ طبقةُ التطبيقِ بعدَ إتمامِ محوِ الحسابِ.
 * الحالة: منفَّذٌ فعليًّا — `WR-39`.
 * ينتمي إلى: packages/infrastructure/privacy
 * يُستخدم من: `apps/gateway/src/index.ts`
 */

import type {
  ErasureChatMediaPurgeDeps,
  ErasureChatMediaPurgeItem,
} from "../../application/privacy/erasure-media-purge.ts";
import { err, ok } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";

/** منفذُ القاعدةِ: الالتقاطُ والإتمامُ — العزلُ شرطٌ في الدالتَينِ أنفسِهما. */
export function createErasureChatMediaPurgeSqlStore(sql: Sql): {
  claim: (userId: string, limit: number) => Promise<readonly ErasureChatMediaPurgeItem[]>;
  complete: (userId: string, ids: readonly string[]) => Promise<void>;
} {
  return {
    claim: async (userId, limit) => {
      const rows = await sql.unsafe<{ result: unknown }[]>(
        "select claim_order_chat_media_purge($1::uuid, $2::integer) as result",
        [userId, limit],
      );
      const raw = rows[0]?.result;
      if (!Array.isArray(raw)) return [];
      const items: ErasureChatMediaPurgeItem[] = [];
      for (const entry of raw) {
        if (typeof entry !== "object" || entry === null) continue;
        const { id, object_path: objectPath } = entry as Record<string, unknown>;
        if (typeof id !== "string" || typeof objectPath !== "string") continue;
        items.push({ id, objectPath });
      }
      return items;
    },
    complete: async (userId, ids) => {
      await sql.unsafe("select complete_order_chat_media_purge($1::uuid[], $2::uuid) as result", [
        ids as never,
        userId,
      ]);
    },
  };
}

/**
 * `WR-73` (ADR 0335) — منفذُ القاعدةِ لمحوِ ملفّاتِ المحادثةِ المباشرة (`claim_direct_chat_media_purge`
 * · `complete_direct_chat_media_purge` من `20261210120000`). العزلُ في الدالّتَين: رافعُ الملفِّ، أو
 * طرفٌ في غرفةٍ زالت بمحوِه — لا غير.
 */
export function createErasureDirectChatMediaPurgeSqlStore(sql: Sql): {
  claim: (userId: string, limit: number) => Promise<readonly ErasureChatMediaPurgeItem[]>;
  complete: (userId: string, ids: readonly string[]) => Promise<void>;
} {
  return {
    claim: async (userId, limit) => {
      const rows = await sql.unsafe<{ result: unknown }[]>(
        "select claim_direct_chat_media_purge($1::uuid, $2::integer) as result",
        [userId, limit],
      );
      const raw = rows[0]?.result;
      if (!Array.isArray(raw)) return [];
      const items: ErasureChatMediaPurgeItem[] = [];
      for (const entry of raw) {
        if (typeof entry !== "object" || entry === null) continue;
        const { id, object_path: objectPath } = entry as Record<string, unknown>;
        if (typeof id !== "string" || typeof objectPath !== "string") continue;
        items.push({ id, objectPath });
      }
      return items;
    },
    complete: async (userId, ids) => {
      await sql.unsafe("select complete_direct_chat_media_purge($1::uuid[], $2::uuid) as result", [
        ids as never,
        userId,
      ]);
    },
  };
}

/**
 * `WR-73` — محوٌ واحدٌ فوقَ مخازنَ عدّة (وسائطُ الطلبِ ثمّ المباشرة): كلُّ مخزنٍ يلتقطُ ويحذفُ
 * ويُتِمُّ صفوفَه وحدَه، والدفعةُ لا تخلطُ مساراتِ دلوَين. الترتيبُ «الملفُّ ثمّ السجلّ» محفوظٌ
 * لكلِّ دفعة؛ وفشلُ مخزنٍ لا يُتِمُّ سجلَّه فيُلتقَطُ ثانيةً.
 *
 * ## التزامن — بلا حالةٍ مشتركة
 * المنفذُ المدمجُ واحدٌ يخدمُ كلَّ طلباتِ المحوِ المتزامنة، فلا يحفظُ «آخرَ دفعة». بدلًا من ذلك
 * **يحملُ كلُّ عنصرٍ وجهتَه**: `claim` يوسمُ المعرّفَ والمسارَ برقمِ المخزنِ الذي التقطَه
 * (`<رقم>|<القيمةُ الأصليّة>`)، و`remove`/`complete` يقرآنِ الوسمَ ويُعيدانِ القيمةَ الأصليّةَ إلى
 * ذلك المخزنِ وحدَه. فدفعتانِ متزامنتانِ لحسابَين لا تتقاطعانِ في شيء، وكلٌّ منهما تُتِمُّ دفعتَها
 * هي بمعرّفِ صاحبِها (والعزلُ بالمالكِ شرطٌ في دالّتَي القاعدةِ أنفسِهما).
 *   - دفعةٌ تخلطُ وسمَين، أو عنصرٌ بلا وسمٍ صالح: `remove` ⇒ `BATCH_MISMATCH` بلا حذف،
 *     و`complete` ⇒ استثناءٌ (فيقولُ `purgeErasureChatMedia` «مؤجَّل» ولا يعدُّها محذوفة).
 *     لا يحدثُ هذا من مسارِ التطبيق؛ هو حارسٌ لا مسارُ تنظيفٍ مؤجَّل.
 */
const TAG_SEPARATOR = "|";

function tag(index: number, value: string): string {
  return `${index}${TAG_SEPARATOR}${value}`;
}

/** رقمُ المخزنِ والقيمُ الأصليّة — أو `null` إن خلطَت الدفعةُ وسمَين أو جاءَ عنصرٌ بلا وسم. */
function untag(
  values: readonly string[],
  parts: number,
): { readonly index: number; readonly values: readonly string[] } | null {
  let index: number | null = null;
  const out: string[] = [];
  for (const value of values) {
    const at = value.indexOf(TAG_SEPARATOR);
    if (at <= 0) return null;
    const head = value.slice(0, at);
    if (!/^\d+$/.test(head)) return null;
    const n = Number(head);
    if (n >= parts) return null;
    if (index !== null && index !== n) return null;
    index = n;
    out.push(value.slice(at + 1));
  }
  return index === null ? null : { index, values: out };
}

export function combineErasureChatMediaPurge(
  parts: readonly ErasureChatMediaPurgeDeps[],
): ErasureChatMediaPurgeDeps {
  return {
    claim: async (userId, limit) => {
      for (const [index, part] of parts.entries()) {
        const items = await part.claim(userId, limit);
        if (items.length > 0) {
          return items.map((item) => ({
            id: tag(index, item.id),
            objectPath: tag(index, item.objectPath),
          }));
        }
      }
      return [];
    },
    remove: async (paths) => {
      if (paths.length === 0) return ok(undefined);
      const routed = untag(paths, parts.length);
      if (routed === null) return err("BATCH_MISMATCH");
      return (parts[routed.index] as ErasureChatMediaPurgeDeps).remove(routed.values);
    },
    complete: async (userId, ids) => {
      if (ids.length === 0) return;
      const routed = untag(ids, parts.length);
      if (routed === null) throw new Error("BATCH_MISMATCH");
      await (parts[routed.index] as ErasureChatMediaPurgeDeps).complete(userId, routed.values);
    },
  };
}
