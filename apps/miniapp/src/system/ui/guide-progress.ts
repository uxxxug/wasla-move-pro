/**
 * الغرض: تقدّمُ الإرشادِ لكلِّ مستخدمٍ — البند `WR-46`. ما رآه من جولاتٍ (فلا تتكرّرُ) وكم مرّةً
 *   ظهرَ تذكيرٌ محدودُ العدد (تذكيرُ «متوفر» ثلاثَ مرّاتٍ فحسب).
 * الحالة: منفّذ فعلياً — البند `WR-46`.
 * ينتمي إلى: apps/miniapp/src/system/ui
 * يُستخدم من: جولاتِ السائق (التسجيلُ و«اربح معنا» وتذكيرُ «متوفر» وأوّلُ عرض).
 *
 * قراراتٌ:
 *   ١) الحفظُ في `CloudStorage` لتيليجرام عبرَ طبقةِ `tg/` — مخزنٌ لكلِّ مستخدمٍ ولكلِّ بوت،
 *      يبقى بعدَ إغلاقِ التطبيقِ ويتبعُ الحسابَ لا الجهاز. لا `localStorage` (حاجزُ
 *      `check-session-storage-policy`)، ولا شيءَ من هذا يمسُّ الجلسة.
 *   ٢) خارجَ تيليجرام (أو إن تعذّرَ المخزن) يبقى التقدّمُ في الذاكرةِ لهذه الصفحةِ فحسب — ولا
 *      يُعطِّلُ ذلك شيئاً: الإرشادُ زخرفةٌ لا شرطٌ لطلب.
 *   ٣) «جلسةٌ جديدةٌ حقيقيّة» = تحميلُ صفحةِ التطبيقِ المصغَّر. علمٌ في الوحدةِ يُطالَبُ به مرّةً
 *      لكلِّ مفتاحٍ في كلِّ تحميل — فإعادةُ رسمِ شاشةٍ أو العودةُ إلى تبويبٍ لا تُعَدُّ جلسة.
 *   ٤) القراءةُ والكتابةُ مُتسلسِلتان ومخبوءتان: قراءةٌ واحدةٌ لكلِّ تحميل، وكلُّ تعديلٍ يُبنى على
 *      آخرِ قيمةٍ فلا يضيعُ عدٌّ بين كتابتين متزامنتين.
 */

import { cloudStorageGet, cloudStorageSet } from "../../tg/index.ts";

/** مفتاحُ `CloudStorage` (حروفٌ وأرقامٌ و`_-` فحسب). */
export const GUIDE_PROGRESS_KEY = "wasla_guide_v1";

/** ما تحفظُه: جولاتٌ رُئيَت، وعدّاداتُ تذكيراتٍ محدودة. */
export interface GuideProgress {
  readonly seen: readonly string[];
  readonly counts: Readonly<Record<string, number>>;
}

export const EMPTY_GUIDE_PROGRESS: GuideProgress = { seen: [], counts: {} };

const ID = /^[a-z][a-z0-9._-]{0,47}$/;

/** قراءةٌ متسامحة: قيمةٌ تالفةٌ أو غريبةٌ تُقرأُ فراغاً لا عطلاً. */
export function parseGuideProgress(raw: string | null | undefined): GuideProgress {
  if (typeof raw !== "string" || raw === "") return EMPTY_GUIDE_PROGRESS;
  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== "object" || value === null) return EMPTY_GUIDE_PROGRESS;
    const record = value as { seen?: unknown; counts?: unknown };
    const seen = Array.isArray(record.seen)
      ? record.seen.filter((x): x is string => typeof x === "string" && ID.test(x))
      : [];
    const counts: Record<string, number> = {};
    if (typeof record.counts === "object" && record.counts !== null) {
      for (const [key, count] of Object.entries(record.counts as Record<string, unknown>)) {
        if (ID.test(key) && typeof count === "number" && Number.isInteger(count) && count >= 0) {
          counts[key] = Math.min(count, 1000);
        }
      }
    }
    return { seen: [...new Set(seen)], counts };
  } catch {
    return EMPTY_GUIDE_PROGRESS;
  }
}

export function serializeGuideProgress(progress: GuideProgress): string {
  return JSON.stringify({ seen: progress.seen, counts: progress.counts });
}

export function hasSeenGuide(progress: GuideProgress, id: string): boolean {
  return progress.seen.includes(id);
}

export function guideCount(progress: GuideProgress, id: string): number {
  return progress.counts[id] ?? 0;
}

export function markGuideSeen(progress: GuideProgress, id: string): GuideProgress {
  if (!ID.test(id) || progress.seen.includes(id)) return progress;
  return { ...progress, seen: [...progress.seen, id] };
}

export function bumpGuideCount(progress: GuideProgress, id: string): GuideProgress {
  if (!ID.test(id)) return progress;
  return { ...progress, counts: { ...progress.counts, [id]: guideCount(progress, id) + 1 } };
}

// ─── الجلسة ──────────────────────────────────────────────────────────────────

const claimedThisLoad = new Set<string>();

/**
 * أوّلُ مطالبةٍ بمفتاحٍ في هذا التحميلِ ⇒ `true`، وما بعدَها ⇒ `false`. هذا ما يجعلُ التذكيرَ
 * «مرّةً لكلِّ جلسةٍ جديدة» لا «مرّةً لكلِّ رسم».
 */
export function claimGuideSession(id: string): boolean {
  if (claimedThisLoad.has(id)) return false;
  claimedThisLoad.add(id);
  return true;
}

/** للاختبار وحدَه: يُعيدُ حالَ «تحميلٍ جديد». */
export function resetGuideSessionForTest(): void {
  claimedThisLoad.clear();
}

// ─── المخزن ──────────────────────────────────────────────────────────────────

export interface GuideProgressPort {
  readonly read: () => Promise<string | null>;
  readonly write: (value: string) => Promise<boolean>;
}

/** `CloudStorage` لتيليجرام — تعذّرُه يُقرأُ «لا شيءَ محفوظ» ولا يرمي. */
export const cloudGuideProgressPort: GuideProgressPort = {
  read: async () => {
    const outcome = await cloudStorageGet(GUIDE_PROGRESS_KEY);
    return outcome.ok ? outcome.value : null;
  },
  write: async (value) => (await cloudStorageSet(GUIDE_PROGRESS_KEY, value)).ok,
};

export interface GuideProgressStore {
  readonly load: () => Promise<GuideProgress>;
  readonly update: (change: (current: GuideProgress) => GuideProgress) => Promise<GuideProgress>;
}

export function createGuideProgressStore(port: GuideProgressPort): GuideProgressStore {
  let current: GuideProgress | null = null;
  let loading: Promise<GuideProgress> | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const load = (): Promise<GuideProgress> => {
    if (current !== null) return Promise.resolve(current);
    if (loading === null) {
      loading = port
        .read()
        .catch(() => null)
        .then((raw) => {
          current ??= parseGuideProgress(raw);
          return current;
        });
    }
    return loading;
  };

  const update = (change: (value: GuideProgress) => GuideProgress): Promise<GuideProgress> => {
    const next = queue.then(async () => {
      const before = await load();
      const after = change(before);
      current = after;
      if (after !== before) await port.write(serializeGuideProgress(after)).catch(() => false);
      return after;
    });
    queue = next.catch(() => undefined);
    return next;
  };

  return { load, update };
}

/** مخزنُ التطبيقِ الواحد — قراءةٌ واحدةٌ لكلِّ تحميل. */
export const guideProgressStore: GuideProgressStore =
  createGuideProgressStore(cloudGuideProgressPort);
