/**
 * الغرض: يُثبِتُ `single-flight` + `dirty` + حارسَ الترتيبِ لقراءةِ `GET /v1/driver/job`
 *   (`WR-61` · المجموعةُ 1 · الإصلاحُ 5): لا نداءَ ثانٍ متزامنٌ، وطلبُ تحديثٍ أثناءَ نداءٍ
 *   جارٍ يُنفِّذُ نداءً لاحقاً **واحداً** ولا يُسقِطُ التحديثَ الأحدثَ، والأقدمُ لا يغلبُ.
 * الحالة: منفَّذٌ فعليّاً — `WR-61`.
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/job
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { clearPreboot } from "../../../identity/preboot.ts";
import { clearSession, setSession } from "../../../identity/session.ts";
import {
  lastLocationBroadcastPolicy,
  onLocationBroadcastPolicy,
  resetLocationBroadcastPolicy,
} from "../location/broadcast-api.ts";
import {
  readDriverActiveJob,
  refreshDriverActiveJob,
  resetDriverJobFlightForTests,
} from "./job-api.ts";
import type { ApiLocationBroadcast } from "./job-contract.ts";
import { createSequenceGuard, createSingleFlight } from "./single-flight.ts";

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** يُفرِغُ طابورَ المهامِّ الدقيقةِ — تسويةُ نداءٍ وإطلاقُ لاحقِه يقعانِ فيه. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

/** جالبٌ مُتحكَّمٌ به: كلُّ نداءٍ وعدٌ مؤجَّلٌ يُحسَمُ من الاختبار. */
function controlledFetcher<T>() {
  const calls: Deferred<T>[] = [];
  return {
    calls,
    fetcher: () => {
      const d = deferred<T>();
      calls.push(d);
      return d.promise;
    },
  };
}

describe("single-flight — لا نداءَ ثانٍ متزامن", () => {
  it("قراءاتٌ متزامنةٌ تنضمُّ إلى نداءٍ واحد", async () => {
    const { calls, fetcher } = controlledFetcher<string>();
    const applied: string[] = [];
    const flight = createSingleFlight(fetcher, (v) => applied.push(v));

    const a = flight.read();
    const b = flight.read();
    const c = flight.read();
    expect(calls.length).toBe(1);

    calls[0]?.resolve("v1");
    expect(await Promise.all([a, b, c])).toEqual(["v1", "v1", "v1"]);
    expect(applied).toEqual(["v1"]);
    await flush();
    expect(calls.length).toBe(1);
  });

  it("بلا طلبٍ لا نداءَ: لا مؤقّتَ ولا استطلاعَ دوريٌّ", async () => {
    const { calls, fetcher } = controlledFetcher<string>();
    createSingleFlight(fetcher, () => undefined);
    await flush();
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.length).toBe(0);
  });
});

describe("single-flight + dirty — طلبُ تحديثٍ أثناءَ نداءٍ جارٍ", () => {
  it("يُنفِّذُ نداءً لاحقاً واحداً ولا يُسقِطُ التحديثَ الأحدث", async () => {
    const { calls, fetcher } = controlledFetcher<string>();
    const applied: string[] = [];
    const flight = createSingleFlight(fetcher, (v) => applied.push(v));

    const first = flight.read();
    const refreshed = flight.refresh();
    // لا نداءَ ثانٍ متزامنٌ ما دامَ الأوّلُ في الطريق.
    expect(calls.length).toBe(1);

    calls[0]?.resolve("before-write");
    expect(await first).toBe("before-write");
    await flush();
    // بعدَ انتهاءِ الجاري: نداءٌ لاحقٌ **واحد**.
    expect(calls.length).toBe(2);

    calls[1]?.resolve("after-write");
    expect(await refreshed).toBe("after-write");
    // آخرُ ما طُبِّقَ هو الأحدثُ — لم يُسقَطْ.
    expect(applied).toEqual(["before-write", "after-write"]);
    await flush();
    expect(calls.length).toBe(2);
  });

  it("طلباتُ تحديثٍ كثيرةٌ أثناءَ نداءٍ جارٍ تُجمَعُ في نداءٍ لاحقٍ واحد", async () => {
    const { calls, fetcher } = controlledFetcher<number>();
    const flight = createSingleFlight(fetcher, () => undefined);

    void flight.read();
    const r1 = flight.refresh();
    const r2 = flight.refresh();
    const r3 = flight.refresh();
    expect(calls.length).toBe(1);

    calls[0]?.resolve(1);
    await flush();
    expect(calls.length).toBe(2);
    calls[1]?.resolve(2);
    expect(await Promise.all([r1, r2, r3])).toEqual([2, 2, 2]);
    await flush();
    expect(calls.length).toBe(2);
  });

  it("قراءةٌ تنضمُّ أثناءَ النداءِ اللاحقِ ولا تفتحُ ثالثاً", async () => {
    const { calls, fetcher } = controlledFetcher<string>();
    const flight = createSingleFlight(fetcher, () => undefined);

    void flight.read();
    const refreshed = flight.refresh();
    calls[0]?.resolve("a");
    await flush();
    expect(calls.length).toBe(2);
    const joined = flight.read();
    expect(calls.length).toBe(2);
    calls[1]?.resolve("b");
    expect(await refreshed).toBe("b");
    expect(await joined).toBe("b");
  });

  it("فشلُ النداءِ الجاري لا يُلغي التحديثَ المطلوبَ بعدَه", async () => {
    const { calls, fetcher } = controlledFetcher<string>();
    const applied: string[] = [];
    const flight = createSingleFlight(fetcher, (v) => applied.push(v));

    const first = flight.read();
    const refreshed = flight.refresh();
    calls[0]?.reject(new Error("network"));
    await expect(first).rejects.toThrow("network");
    await flush();
    expect(calls.length).toBe(2);
    calls[1]?.resolve("fresh");
    expect(await refreshed).toBe("fresh");
    expect(applied).toEqual(["fresh"]);
  });

  it("فشلُ النداءِ اللاحقِ يُرفَضُ لكلِّ منتظريه ولا يُطبَّقُ، ولا يُعلِّقُ ما بعدَه", async () => {
    const { calls, fetcher } = controlledFetcher<string>();
    const applied: string[] = [];
    const flight = createSingleFlight(fetcher, (v) => applied.push(v));

    const first = flight.read();
    const r1 = flight.refresh();
    const r2 = flight.refresh();
    calls[0]?.resolve("before");
    expect(await first).toBe("before");
    await flush();
    expect(calls.length).toBe(2);
    // المعالجانِ يُعلَّقانِ قبلَ الفشلِ: كلا المنتظرَين يُرفَضُ بالسببِ نفسِه.
    const outcomes = Promise.allSettled([r1, r2]);
    calls[1]?.reject(new Error("trailing-down"));
    const [o1, o2] = await outcomes;
    expect(o1?.status).toBe("rejected");
    expect(o2?.status).toBe("rejected");
    expect(o1?.status === "rejected" ? String(o1.reason) : "").toContain("trailing-down");
    expect(o2?.status === "rejected" ? String(o2.reason) : "").toContain("trailing-down");
    expect(applied).toEqual(["before"]);
    await flush();
    expect(calls.length).toBe(2);
    // بعدَ الفشلِ لا نداءَ عالقٌ: القراءةُ التاليةُ تفتحُ نداءً جديداً.
    const next = flight.read();
    expect(calls.length).toBe(3);
    calls[2]?.resolve("recovered");
    expect(await next).toBe("recovered");
    expect(applied).toEqual(["before", "recovered"]);
  });

  it("كلُّ المنتظرينَ يُحسَمونَ ولا يبقى وعدٌ معلَّق", async () => {
    const { calls, fetcher } = controlledFetcher<number>();
    const flight = createSingleFlight(fetcher, () => undefined);
    const settled: string[] = [];
    const track = (name: string, p: Promise<number>) =>
      p.then(
        (v) => settled.push(`${name}:${v}`),
        () => settled.push(`${name}:x`),
      );

    const all = [
      track("read1", flight.read()),
      track("read2", flight.read()),
      track("refresh1", flight.refresh()),
      track("refresh2", flight.refresh()),
    ];
    calls[0]?.resolve(1);
    await flush();
    // الجاري حُسِمَ لقارئَيه، والتحديثانِ ينتظرانِ اللاحقَ وحدَه.
    expect([...settled].sort()).toEqual(["read1:1", "read2:1"]);
    expect(calls.length).toBe(2);
    calls[1]?.resolve(2);
    await Promise.all(all);
    expect([...settled].sort()).toEqual(["read1:1", "read2:1", "refresh1:2", "refresh2:2"]);
    await flush();
    expect(calls.length).toBe(2);
    // لا علَمَ اتّساخٍ باقٍ: تحديثٌ جديدٌ يفتحُ نداءً فوراً لا ينتظرُ لاحقاً لن يأتي.
    const again = flight.refresh();
    expect(calls.length).toBe(3);
    calls[2]?.resolve(3);
    expect(await again).toBe(3);
  });

  it("`read()` أثناءَ تحديثٍ معلَّقٍ ينضمُّ إلى الجاري لا إلى اللاحق، ولا يفتحُ نداءً", async () => {
    const { calls, fetcher } = controlledFetcher<string>();
    const flight = createSingleFlight(fetcher, () => undefined);

    const mount = flight.read();
    const refreshed = flight.refresh();
    const joined = flight.read();
    expect(calls.length).toBe(1);
    calls[0]?.resolve("current");
    expect(await mount).toBe("current");
    expect(await joined).toBe("current");
    await flush();
    expect(calls.length).toBe(2);
    calls[1]?.resolve("after-write");
    expect(await refreshed).toBe("after-write");
  });

  it("تحديثٌ بلا نداءٍ جارٍ يفتحُ نداءً فوراً", async () => {
    const { calls, fetcher } = controlledFetcher<string>();
    const flight = createSingleFlight(fetcher, () => undefined);
    const r = flight.refresh();
    expect(calls.length).toBe(1);
    calls[0]?.resolve("x");
    expect(await r).toBe("x");
  });
});

describe("حارسُ الترتيبِ التسلسليِّ", () => {
  it("يُتجاهَلُ ردٌّ رقمُه أقدمُ من آخرِ ردٍّ مُطبَّق", () => {
    const guard = createSequenceGuard();
    expect(guard.accept(1)).toBe(true);
    expect(guard.accept(3)).toBe(true);
    expect(guard.accept(2)).toBe(false);
    expect(guard.accept(3)).toBe(false);
    expect(guard.accept(4)).toBe(true);
  });
});

// ─── على `job-api.ts` الحقيقيِّ: نداءاتُ الشبكةِ تُعَدُّ، والسياسةُ المنشورةُ هي الأحدث ───

const ORIGINAL_FETCH = globalThis.fetch;

function policyBody(policy: ApiLocationBroadcast): string {
  return JSON.stringify({
    ok: true,
    server_time: "2026-11-30T09:00:00.000Z",
    location_broadcast: policy,
    job: null,
  });
}

describe("readDriverActiveJob · refreshDriverActiveJob — GET /v1/driver/job", () => {
  let pending: Deferred<Response>[] = [];
  let urls: string[] = [];

  beforeEach(() => {
    pending = [];
    urls = [];
    clearSession();
    clearPreboot();
    setSession({ accessToken: "access-token-value", expiresAt: Date.now() + 600_000 });
    resetDriverJobFlightForTests();
    resetLocationBroadcastPolicy();
    globalThis.fetch = ((input: RequestInfo | URL) => {
      urls.push(String(input));
      const d = deferred<Response>();
      pending.push(d);
      return d.promise;
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    clearSession();
    clearPreboot();
    resetDriverJobFlightForTests();
    resetLocationBroadcastPolicy();
  });

  const respond = (i: number, policy: ApiLocationBroadcast) =>
    pending[i]?.resolve(
      new Response(policyBody(policy), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

  it("قراءاتُ التركيبِ المتزامنةُ (الجذرُ · الموافقةُ · الباثُّ · المَهمّةُ) نداءٌ واحد", async () => {
    const reads = [readDriverActiveJob(), readDriverActiveJob(), readDriverActiveJob()];
    await flush();
    expect(urls.filter((u) => u.endsWith("/v1/driver/job")).length).toBe(1);
    respond(0, { reason: "AVAILABLE", interval_seconds: 30 });
    await Promise.all(reads);
    expect(lastLocationBroadcastPolicy()).toEqual({ reason: "AVAILABLE", interval_seconds: 30 });
    await flush();
    expect(urls.length).toBe(1);
  });

  it("تبديلُ التوافرِ أثناءَ قراءةٍ جاريةٍ: نداءٌ لاحقٌ واحدٌ وسياستُه هي المنشورةُ أخيراً", async () => {
    const seen: (ApiBroadcastReasonOrNull | undefined)[] = [];
    const off = onLocationBroadcastPolicy((p) => seen.push(p.reason));

    const mount = readDriverActiveJob();
    await flush();
    const afterWrite = refreshDriverActiveJob();
    await flush();
    expect(urls.length).toBe(1);

    respond(0, { reason: null, interval_seconds: null });
    await mount;
    await flush();
    expect(urls.length).toBe(2);

    respond(1, { reason: "AVAILABLE", interval_seconds: 30 });
    await afterWrite;
    off();
    expect(seen).toEqual([null, "AVAILABLE"]);
    expect(lastLocationBroadcastPolicy()).toEqual({ reason: "AVAILABLE", interval_seconds: 30 });
    await flush();
    expect(urls.length).toBe(2);
  });
});

type ApiBroadcastReasonOrNull = ApiLocationBroadcast["reason"];
