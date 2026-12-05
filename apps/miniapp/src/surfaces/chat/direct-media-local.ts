/**
 * الغرض: `WR-73` (ADR 0335، الخيار «أ» المعتمد) — وسائطُ المحادثةِ المباشرة تُجلَبُ **بجلسةِ
 * المستخدمِ الفعليّة** ثمّ تُعرَضُ من نسخةٍ محلّيّة:
 *   ١. يُطلَبُ رابطُ القراءة (`/v1/direct/:id/chat/attachments/:aid`) بالجلسة كما كان.
 *   ٢. تُجلَبُ البايتاتُ من ذلك الرابطِ **بترويسةِ `Authorization`** عبرَ `apiFetch` نفسِه (فحصُ
 *      الجلسةِ واستردادُها وقراءةُ الرفضِ كما هي) — فالرابطُ وحدَه لا يفتحُ شيئًا في البوّابة.
 *   ٣. يُعرَضُ الملفُّ من `blob:` محلّيٍّ — `<img>`/`<audio>`/`<video>` لا ترسلُ ترويسات، فلا
 *      يُعطى لها رابطُ البوّابةِ أصلًا.
 * لا كوكيز ولا `localStorage` (`F1-04`): النسخةُ في ذاكرةِ الصفحةِ وحدَها، وتُبطَلُ عندَ إخراجِها.
 *
 * ## حدودُ الذاكرة
 *   - النسخةُ صالحةٌ لإعادةِ الاستعمالِ `LOCAL_COPY_TTL_MS` (60 ث) ثمّ يلزمُ طلبٌ جديدٌ يُعيدُ الخادمُ
 *     فيه فحصَ العضويّةِ والحظر؛ والنسخةُ السابقةُ تُبطَلُ (`revokeObjectURL`) حينَ تُستبدَل.
 *   - ميزانيّةٌ بالبايت (`LOCAL_COPY_BUDGET_BYTES`، 48 MiB ≈ فيديوانِ بالحدِّ الأقصى): الأقدمُ
 *     استعمالًا يُخرَجُ ويُبطَلُ رابطُه أوّلًا. الملفُّ الواحدُ ≤ 20 MiB بحدِّ الخادم.
 *   - طلبانِ متزامنانِ للملفِّ نفسِه ⇒ تنزيلٌ واحد.
 *
 * ## ما لا يفعلُه
 *   - لا يرسلُ الجلسةَ إلى أيِّ عنوانٍ غيرِ `/v1/direct/media/` على البوّابةِ نفسِها: رابطٌ بشكلٍ
 *     آخرَ يُرفَضُ قبلَ الشبكة.
 *   - لا يشغّلُ شيئًا: التشغيلُ قرارُ الواجهةِ بعدَ لمسةِ المستخدم.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 * يُستخدم من: `order-chat-client.ts` (`directChatApi.attachmentUrl` وحدَه؛ محادثةُ الطلبِ كما هي).
 */

import type { ChatAttachmentLink } from "./order-chat-client.ts";

export const LOCAL_COPY_TTL_MS = 60_000;
export const LOCAL_COPY_BUDGET_BYTES = 48 * 1024 * 1024;
const MEDIA_PATH = /^\/v1\/direct\/media\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/;

export interface DirectMediaLocalDeps {
  /** رابطُ القراءةِ من البوّابة (JSON) بالجلسة. */
  readonly fetchLink: (
    orderId: string,
    attachmentId: string,
  ) => Promise<{ readonly url: string; readonly mimeType: string }>;
  /** البايتاتُ من رابطِ البوّابةِ بترويسةِ الجلسة. */
  readonly fetchBytes: (path: string) => Promise<Blob>;
  readonly createUrl?: (blob: Blob) => string;
  readonly revokeUrl?: (url: string) => void;
  readonly now?: () => number;
  readonly budgetBytes?: number;
  readonly ttlMs?: number;
}

interface Entry {
  readonly url: string;
  readonly bytes: number;
  readonly mimeType: string;
  readonly fetchedAt: number;
  lastUsed: number;
}

export interface DirectMediaLocal {
  readonly attachmentUrl: (orderId: string, attachmentId: string) => Promise<ChatAttachmentLink>;
  /** مجموعُ بايتاتِ النسخِ المحفوظة — للاختبار والقياس. */
  readonly heldBytes: () => number;
  /** إبطالُ كلِّ النسخ. */
  readonly clear: () => void;
}

export function createDirectMediaLocal(deps: DirectMediaLocalDeps): DirectMediaLocal {
  const now = deps.now ?? Date.now;
  const createUrl = deps.createUrl ?? ((blob: Blob) => URL.createObjectURL(blob));
  const revokeUrl = deps.revokeUrl ?? ((url: string) => URL.revokeObjectURL(url));
  const budget = deps.budgetBytes ?? LOCAL_COPY_BUDGET_BYTES;
  const ttl = deps.ttlMs ?? LOCAL_COPY_TTL_MS;
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Promise<ChatAttachmentLink>>();

  const held = () => {
    let total = 0;
    for (const entry of entries.values()) total += entry.bytes;
    return total;
  };
  const drop = (key: string) => {
    const entry = entries.get(key);
    if (entry === undefined) return;
    entries.delete(key);
    revokeUrl(entry.url);
  };
  const fit = (incoming: number, keep: string) => {
    while (held() + incoming > budget) {
      let oldest: string | null = null;
      let oldestUse = Number.POSITIVE_INFINITY;
      for (const [key, entry] of entries) {
        if (key !== keep && entry.lastUsed < oldestUse) {
          oldest = key;
          oldestUse = entry.lastUsed;
        }
      }
      if (oldest === null) return;
      drop(oldest);
    }
  };
  const linkOf = (entry: Entry): ChatAttachmentLink => ({
    url: entry.url,
    expiresAt: new Date(entry.fetchedAt + ttl).toISOString(),
    mimeType: entry.mimeType,
  });

  const download = async (orderId: string, attachmentId: string, key: string) => {
    const link = await deps.fetchLink(orderId, attachmentId);
    if (!MEDIA_PATH.test(link.url)) throw new Error("DIRECT_MEDIA_LINK_SHAPE");
    const raw = await deps.fetchBytes(link.url);
    const blob = raw.type === link.mimeType ? raw : new Blob([raw], { type: link.mimeType });
    drop(key);
    fit(blob.size, key);
    const at = now();
    const entry: Entry = {
      url: createUrl(blob),
      bytes: blob.size,
      mimeType: link.mimeType,
      fetchedAt: at,
      lastUsed: at,
    };
    entries.set(key, entry);
    return linkOf(entry);
  };

  return {
    attachmentUrl: (orderId, attachmentId) => {
      const key = `${orderId}/${attachmentId}`;
      const known = entries.get(key);
      if (known !== undefined && now() - known.fetchedAt < ttl) {
        known.lastUsed = now();
        return Promise.resolve(linkOf(known));
      }
      const pending = inflight.get(key);
      if (pending !== undefined) return pending;
      // رفضُ الخادمِ (حظرٌ أو انتهاءٌ أو حذف) يُخرِجُ النسخةَ القديمةَ أيضًا: لا تبقى في الذاكرة.
      const started = download(orderId, attachmentId, key)
        .catch((error: unknown) => {
          drop(key);
          throw error;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, started);
      return started;
    },
    heldBytes: held,
    clear: () => {
      for (const key of [...entries.keys()]) drop(key);
    },
  };
}
