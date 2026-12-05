/**
 * الغرض: قراءةٌ واحدةٌ في الطريقِ لا أكثرَ (`single-flight`) معَ علَمِ اتّساخٍ
 *   (`dirty`) وحارسِ ترتيبٍ تسلسليٍّ — لقراءةِ `GET /v1/driver/job` التي تتشاركُها
 *   شاشاتُ السائقِ وباثُّ الموقعِ (`WR-61` · المجموعةُ 1 · الإصلاحُ 5).
 * الحالة: منفَّذٌ فعليّاً — `WR-61`.
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/job
 * يُستخدم من: `job-api.ts` (`readDriverActiveJob` · `refreshDriverActiveJob`)
 * يحرسُه: apps/miniapp/src/surfaces/driver/job/single-flight.test.ts
 *
 * ## القواعدُ الثلاثُ
 *
 *   ١. **لا نداءَ ثانٍ متزامنٌ**: ما دامَ نداءٌ في الطريقِ فكلُّ قراءةٍ تنضمُّ إليه
 *      (`read`) ولا تفتحُ نداءً موازياً.
 *   ٢. **طلبُ تحديثٍ أثناءَ نداءٍ جارٍ لا يُسقَطُ**: `refresh` بعدَ كتابةٍ (توافرٌ،
 *      وصولٌ، بدءٌ، إنهاءٌ، قطعٌ) يحتاجُ حالاً **بعدَ** كتابتِه، والنداءُ الجاري
 *      ربّما خرجَ قبلَها. فيُرفَعُ علَمُ الاتّساخِ، وبعدَ انتهاءِ الجاري يُنفَّذُ
 *      **نداءٌ لاحقٌ واحدٌ** مهما كثُرَت الطلباتُ في أثنائه، ويُجابُ كلُّها بجوابِه.
 *   ٣. **الأقدمُ لا يغلبُ الأحدثَ**: لكلِّ نداءٍ رقمٌ متصاعدٌ، ولا يُطبَّقُ جوابٌ
 *      رقمُه أقدمُ من آخرِ جوابٍ طُبِّقَ.
 *
 * ## وما لا تفعلُه عن قصدٍ — (`ح-5`)
 *
 *   ــ **لا مؤقّتَ ولا استطلاعَ دوريٌّ**: لا تُنادي إلّا حينَ يُطلَبُ منها.
 *   ــ **لا تُعيدُ محاولةً**: فشلُ النداءِ يُرَدُّ إلى طالبِه كما هو.
 *   ــ **لا تُخزِّنُ جواباً**: الانضمامُ إلى نداءٍ جارٍ فحسبُ، لا ذاكرةَ بعدَه.
 */

export interface SingleFlight<T> {
  /** ينضمُّ إلى النداءِ الجاري إن وُجدَ، وإلّا يفتحُ نداءً. */
  read(): Promise<T>;
  /** يطلبُ حالاً بعدَ لحظتِه: نداءٌ جديدٌ، أو نداءٌ لاحقٌ واحدٌ بعدَ الجاري. */
  refresh(): Promise<T>;
}

interface Waiter<T> {
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
}

/**
 * `apply` يُنادى بجوابِ كلِّ نداءٍ ناجحٍ **أحدثَ** من آخرِ ما طُبِّقَ، قبلَ أن
 * يُرَدَّ الجوابُ إلى طالبيه.
 */
export function createSingleFlight<T>(
  fetcher: () => Promise<T>,
  apply: (value: T) => void,
): SingleFlight<T> {
  let issuedSeq = 0;
  const order = createSequenceGuard();
  let inFlight: Promise<T> | null = null;
  let dirty = false;
  let trailing: Waiter<T>[] = [];

  const settle = (): void => {
    inFlight = null;
    if (!dirty) return;
    dirty = false;
    const waiters = trailing;
    trailing = [];
    launch().then(
      (value) => {
        for (const waiter of waiters) waiter.resolve(value);
      },
      (reason: unknown) => {
        for (const waiter of waiters) waiter.reject(reason);
      },
    );
  };

  const launch = (): Promise<T> => {
    issuedSeq += 1;
    const seq = issuedSeq;
    const call = fetcher().then((value) => {
      if (order.accept(seq)) apply(value);
      return value;
    });
    inFlight = call;
    call.then(settle, settle);
    return call;
  };

  return {
    read: () => inFlight ?? launch(),
    refresh: () => {
      if (inFlight === null) return launch();
      dirty = true;
      return new Promise<T>((resolve, reject) => {
        trailing.push({ resolve, reject });
      });
    },
  };
}

/**
 * حارسُ الترتيبِ وحدَه — نقيٌّ ليُقاسَ: `accept(seq)` صادقٌ لمن رقمُه أحدثُ من
 * آخرِ ما قُبِلَ فحسبُ.
 */
export function createSequenceGuard(): { accept(seq: number): boolean } {
  let latest = 0;
  return {
    accept(seq: number): boolean {
      if (seq <= latest) return false;
      latest = seq;
      return true;
    },
  };
}
