/**
 * الغرض: `WR-87` — تحويلُ جوابِ CORE إلى انتقالٍ مسجَّل: لا اكتمالَ إلّا بـ`erasure_complete: true`
 *   بلا محتجَز، والمحتجَزُ يُعادُ فحصُه، والإعادةُ بمهلةٍ متزايدة، والرفضُ نهائيّ، وفشلُ التسجيلِ لا يُعَدُّ نجاحًا.
 * الحالة: اختبارُ وحدةٍ فعليّ بمنافذَ مزدوجة؛ لا شبكة ولا قاعدة.
 * ينتمي إلى: tests/unit · `WR-87` · CORE ADR 0035.
 */

import { describe, expect, it } from "bun:test";
import { PortFailureError } from "../../packages/application/ports/index.ts";
import {
  type ClaimedCoreErasure,
  CORE_ERASURE_REASON,
  type CoreErasurePortOutcome,
  type CoreErasureRecord,
  dispatchCoreErasures,
  retainedRecheckSeconds,
  retryDelaySeconds,
} from "../../packages/application/privacy/core-erasure-dispatch.ts";

const NOW = new Date("2026-12-16T00:00:00Z");
const LINK = "9b0f4c7e-1111-4111-8111-111111111111";

function harness(
  claimed: readonly ClaimedCoreErasure[],
  answer: (c: ClaimedCoreErasure) => CoreErasurePortOutcome,
  opts: { recordFails?: boolean; claimFails?: boolean } = {},
) {
  const records: CoreErasureRecord[] = [];
  const calls: { op: string; key: string; reason: string; corr: string | undefined }[] = [];
  return {
    records,
    calls,
    run: () =>
      dispatchCoreErasures({
        now: () => NOW,
        store: {
          claim: async () =>
            opts.claimFails
              ? { ok: false, error: new PortFailureError("core_erasure.claim", "down") }
              : { ok: true, value: claimed },
          record: async (e) => {
            records.push(e);
            return opts.recordFails
              ? { ok: false, error: new PortFailureError("core_erasure.record", "down") }
              : { ok: true, value: undefined };
          },
        },
        core: {
          erase: async (op, key, reason, corr) => {
            calls.push({ op, key, reason, corr });
            const hit = claimed.find((c) => c.subjectKey === key && c.operation === op);
            if (hit === undefined) throw new Error("unexpected erase call");
            return answer(hit);
          },
        },
      }),
  };
}

const req = (over: Partial<ClaimedCoreErasure> = {}): ClaimedCoreErasure => ({
  id: "r1",
  operation: "account_link",
  subjectKey: "acct-1",
  state: "pending",
  attempts: 1,
  ...over,
});

const okValue = (over: Partial<Extract<CoreErasurePortOutcome, { kind: "ok" }>["value"]> = {}) =>
  ({
    kind: "ok",
    status: 200,
    value: { erasureComplete: true, legacyReleased: null, erased: [], retained: [], ...over },
  }) as const;

describe("core-erasure-dispatch", () => {
  it("مكتمل ⇒ complete بلا موعدٍ تالٍ، والسببُ ثابتٌ والارتباطُ بمعرّفِ الطلب", async () => {
    const h = harness([req()], () =>
      okValue({ erased: [{ identityLinkId: LINK, channelType: "telegram" }] }),
    );
    const r = await h.run();
    expect(r).toEqual({
      ok: true,
      value: { claimed: 1, complete: 1, retained: 0, retried: 0, failed: 0, recordFailures: 0 },
    });
    expect(h.calls[0]).toEqual({
      op: "account_link",
      key: "acct-1",
      reason: CORE_ERASURE_REASON,
      corr: "move-erasure-r1",
    });
    expect(h.records[0]).toMatchObject({
      outcome: "complete",
      httpStatus: 200,
      erasedLinks: 1,
      retainedLinks: [],
      nextAttemptAt: null,
    });
  });

  it("محتجَز ⇒ retained بقائمةِ الأسباب وإعادةِ فحصٍ بعدَ ساعة", async () => {
    const h = harness([req()], () =>
      okValue({
        erasureComplete: false,
        retained: [
          { identityLinkId: LINK, channelType: "phone", reason: "active_link:wasla-market" },
        ],
      }),
    );
    await h.run();
    expect(h.records[0]).toMatchObject({
      outcome: "retained",
      legacyReleased: null,
      retainedLinks: [
        { identity_link_id: LINK, channel_type: "phone", reason: "active_link:wasla-market" },
      ],
      nextAttemptAt: new Date(NOW.getTime() + 3600_000),
    });
  });

  it("legacy_identity بعدَ إزالةِ مسارِه (CORE ADR 0037) ⇒ failed_contract ظاهرٌ لا اكتمالٌ مزعوم", async () => {
    const h = harness([req({ operation: "legacy_identity" })], () => ({
      kind: "rejected",
      status: 0,
      code: "LEGACY_IDENTITY_RETIRED",
    }));
    const r = await h.run();
    expect(r).toEqual({
      ok: true,
      value: { claimed: 1, complete: 0, retained: 0, retried: 0, failed: 1, recordFailures: 0 },
    });
    expect(h.records[0]).toMatchObject({
      outcome: "failed_contract",
      httpStatus: null,
      errorCode: "LEGACY_IDENTITY_RETIRED",
      legacyReleased: null,
      nextAttemptAt: null,
    });
  });

  it("erasure_complete=false بلا محتجَز ⇒ إعادة INCOMPLETE_WITHOUT_REASON لا اكتمال", async () => {
    const h = harness([req()], () => okValue({ erasureComplete: false }));
    await h.run();
    expect(h.records[0]).toMatchObject({
      outcome: "retry",
      errorCode: "INCOMPLETE_WITHOUT_REASON",
    });
  });

  it("429 مع retry-after ⇒ retry بالمهلةِ الأطول؛ الشبكة ⇒ httpStatus null", async () => {
    const h = harness([req({ attempts: 1 }), req({ id: "r2", subjectKey: "acct-2" })], (c) =>
      c.id === "r1"
        ? { kind: "retry", status: 429, code: "rate_limited", retryAfterSeconds: 300 }
        : { kind: "retry", status: 0, code: "NETWORK", retryAfterSeconds: null },
    );
    const r = await h.run();
    expect(r.ok && r.value.retried).toBe(2);
    expect(h.records[0]).toMatchObject({
      outcome: "retry",
      httpStatus: 429,
      nextAttemptAt: new Date(NOW.getTime() + 300_000),
    });
    expect(h.records[1]).toMatchObject({ httpStatus: null, errorCode: "NETWORK" });
  });

  it("رفض ⇒ failed_contract نهائيّ بلا موعد", async () => {
    const h = harness([req()], () => ({ kind: "rejected", status: 500, code: "HTTP_500" }));
    const r = await h.run();
    expect(r.ok && r.value.failed).toBe(1);
    expect(h.records[0]).toMatchObject({ outcome: "failed_contract", nextAttemptAt: null });
  });

  it("فشلُ التسجيل يُعَدُّ recordFailures لا نجاحًا؛ فشلُ الحجزِ يُعادُ خطأً", async () => {
    const h = harness([req()], () => okValue(), { recordFails: true });
    const r = await h.run();
    expect(r.ok && r.value).toMatchObject({ complete: 0, recordFailures: 1 });
    const c = harness([], () => okValue(), { claimFails: true });
    expect((await c.run()).ok).toBe(false);
  });

  it("المهل: تضاعفٌ بسقف، وretry-after يرفعُها ولا يتجاوزُ يومًا", () => {
    expect(retryDelaySeconds(1, null)).toBe(60);
    expect(retryDelaySeconds(3, null)).toBe(240);
    expect(retryDelaySeconds(50, null)).toBe(6 * 3600);
    expect(retryDelaySeconds(1, 10)).toBe(60);
    expect(retryDelaySeconds(1, 10 ** 9)).toBe(24 * 3600);
    expect(retainedRecheckSeconds(1)).toBe(3600);
    expect(retainedRecheckSeconds(20)).toBe(24 * 3600);
  });
});
