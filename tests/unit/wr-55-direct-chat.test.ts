/**
 * الغرض: `WR-55` (ADR 0317) — حكمُ تطبيقِ المحادثةِ المباشرةِ ومساراتِها بلا قاعدة:
 *   الجلسةُ أوّلاً، والمصدرُ طلبٌ **أو** سائقٌ لا كلاهما، والإعدادُ من قائمةٍ مغلقة،
 *   والتغييرُ يُنبِّهُ القناةَ الآنيّة، والمخزنُ الغائبُ 503 لا 500.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { createDirectChatRoutes } from "../../apps/gateway/src/routes/direct-chat.ts";
import type { MiniAppSessionReader } from "../../packages/application/identity/ports.ts";
import {
  type DirectChatDeps,
  type DirectChatStore,
  listDriverDirectClients,
  listRiderRideDrivers,
  openDirectThread,
  RIDE_DRIVERS_MAX,
  readDirectUuid,
  setDirectThreadSetting,
} from "../../packages/application/messaging/direct-chat.ts";
import { err, ok } from "../../packages/shared/result/index.ts";

const ORDER = "a1b2c3d4-e5f6-4890-abcd-ef1234567890";
const DRIVER = "0f8fad5b-d9cb-469f-a165-70867728950e";
const THREAD = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";

const sessions = {
  read: async (token: string) =>
    token === "good"
      ? ok({
          telegramUserId: "777000555",
          bot: "rider",
          sessionId: "s1",
          issuedAtSeconds: 0,
          expiresAtSeconds: 9_999_999_999,
        })
      : err({ code: "SESSION_REJECTED", reason: token === "old" ? "EXPIRED" : "BAD_SIGNATURE" }),
} as unknown as MiniAppSessionReader;

function harness(store: Partial<DirectChatStore> = {}) {
  const calls: Record<string, unknown>[] = [];
  const changed: string[] = [];
  const full: DirectChatStore = {
    thread: async (input) => {
      calls.push({ op: "thread", ...input });
      return ok({ threadId: THREAD, state: { thread_id: THREAD } });
    },
    setting: async (input) => {
      calls.push({ op: "setting", ...input });
      return ok({ state: { thread_id: THREAD } });
    },
    riderThreads: async (input) => {
      calls.push({ op: "riderThreads", ...input });
      return ok([]);
    },
    driverClients: async (input) => {
      calls.push({ op: "driverClients", ...input });
      return ok([{ thread_id: THREAD, first_name: "سالم" }]);
    },
    rideDrivers: async (input) => {
      calls.push({ op: "rideDrivers", ...input });
      return ok([]);
    },
    ...store,
  };
  const deps: DirectChatDeps = {
    sessions,
    store: full,
    now: () => new Date("2026-11-20T10:00:00.000Z"),
    onChanged: (threadId) => changed.push(threadId),
  };
  return { deps, calls, changed };
}

describe("WR-55 — readDirectUuid", () => {
  it("يقبلُ uuid بحروفٍ صغيرةٍ ويرفضُ غيرَه", () => {
    expect(readDirectUuid(` ${ORDER.toUpperCase()} `)).toBe(ORDER);
    expect(readDirectUuid("1")).toBeNull();
    expect(readDirectUuid(42)).toBeNull();
  });
});

describe("WR-55 — openDirectThread", () => {
  it("الجلسةُ أوّلاً: غائبةٌ ومنتهيةٌ ومزوّرةٌ برموزٍ مختلفة، ولا نداءَ للمخزن", async () => {
    const h = harness();
    const body = { order_id: ORDER };
    expect(await openDirectThread(h.deps, { accessToken: undefined, body })).toEqual(
      err("SESSION_REQUIRED"),
    );
    expect(await openDirectThread(h.deps, { accessToken: "old", body })).toEqual(
      err("SESSION_EXPIRED"),
    );
    expect(await openDirectThread(h.deps, { accessToken: "bad", body })).toEqual(
      err("SESSION_INVALID"),
    );
    expect(h.calls).toHaveLength(0);
  });

  it("المصدرُ واحدٌ: طلبٌ أو سائق — لا كلاهما ولا أيّهما", async () => {
    const h = harness();
    for (const body of [
      {},
      { order_id: ORDER, driver_id: DRIVER },
      { order_id: "nope" },
      { driver_id: 7 },
      "text",
    ]) {
      expect(await openDirectThread(h.deps, { accessToken: "good", body })).toEqual(
        err("MALFORMED"),
      );
    }
    expect(
      await openDirectThread(h.deps, {
        accessToken: "good",
        body: { order_id: ORDER, action: "block" },
      }),
    ).toEqual(err("ACTION_INVALID"));
    expect(h.calls).toHaveLength(0);
  });

  it("الفتحُ لا يُنبِّه، والمفضّلةُ تُنبِّهُ الطرفَين", async () => {
    const h = harness();
    const opened = await openDirectThread(h.deps, {
      accessToken: "good",
      body: { order_id: ORDER },
    });
    expect(opened.ok).toBe(true);
    expect(h.calls[0]).toEqual({
      op: "thread",
      telegramUserId: "777000555",
      orderId: ORDER,
      driverId: null,
      action: "open",
    });
    expect(h.changed).toHaveLength(0);
    await openDirectThread(h.deps, {
      accessToken: "good",
      body: { driver_id: DRIVER, action: "favorite" },
    });
    expect(h.changed).toEqual([THREAD]);
  });

  it("رفضُ المخزنِ يُنقَلُ برمزِه، وعطبُه 503", async () => {
    const rejecting = harness({ thread: async () => err({ rejection: "NOT_FOUND" }) });
    expect(
      await openDirectThread(rejecting.deps, {
        accessToken: "good",
        body: { order_id: ORDER },
      }),
    ).toEqual(err("NOT_FOUND"));
    const broken = harness({ thread: async () => err({ reason: "STORE_ERROR" }) });
    expect(
      await openDirectThread(broken.deps, { accessToken: "good", body: { order_id: ORDER } }),
    ).toEqual(err("DIRECT_STORE_NOT_AVAILABLE"));
  });
});

describe("WR-55 — setDirectThreadSetting", () => {
  it("الإعدادُ من القائمةِ المغلقةِ والقيمةُ منطقيّة", async () => {
    const h = harness();
    const call = (threadId: string | undefined, body: unknown) =>
      setDirectThreadSetting(h.deps, { accessToken: "good", threadId, body });
    expect(await call("x", { setting: "on_the_way", enabled: true })).toEqual(
      err("CHAT_NOT_FOUND"),
    );
    expect(await call(THREAD, { setting: "on_the_way", enabled: "yes" })).toEqual(err("MALFORMED"));
    expect(await call(THREAD, { setting: "mute_forever", enabled: true })).toEqual(
      err("SETTING_INVALID"),
    );
    expect(h.calls).toHaveLength(0);
    for (const setting of ["allow_driver_anytime", "on_the_way", "accept_offline"]) {
      expect((await call(THREAD, { setting, enabled: false })).ok).toBe(true);
    }
    expect(h.changed).toEqual([THREAD, THREAD, THREAD]);
  });
});

describe("WR-55 — القوائم", () => {
  it("سائقو رحلاتي: يُسقِطُ المكرّرَ والفارغ، ويرفضُ ما فوقَ الحدّ أو غيرَ المعرّف", async () => {
    const h = harness();
    const call = (orders: string | undefined) =>
      listRiderRideDrivers(h.deps, { accessToken: "good", orders });
    expect(await call(undefined)).toEqual(ok([]));
    expect(h.calls).toHaveLength(0);
    expect((await call(`${ORDER}, ${ORDER.toUpperCase()},,`)).ok).toBe(true);
    expect(h.calls[0]).toMatchObject({ op: "rideDrivers", orderIds: [ORDER] });
    expect(await call("1,2")).toEqual(err("MALFORMED"));
    const many = Array.from({ length: RIDE_DRIVERS_MAX + 1 }, () => ORDER).join(",");
    expect(await call(many)).toEqual(err("MALFORMED"));
  });

  it("عملائي: بالجلسةِ وحدَها، والهويّةُ من الرمزِ لا من المُدخل", async () => {
    const h = harness();
    const listed = await listDriverDirectClients(h.deps, { accessToken: "good" });
    expect(listed.ok).toBe(true);
    expect(h.calls[0]).toEqual({ op: "driverClients", telegramUserId: "777000555" });
  });
});

describe("WR-55 — مساراتُ /v1/direct", () => {
  it("بلا مخزنٍ ⇒ 503، وبلا رمزٍ ⇒ 401", async () => {
    const bare = createDirectChatRoutes({});
    expect((await bare.request("/v1/direct/threads")).status).toBe(503);
    const h = harness();
    const app = createDirectChatRoutes({ direct: h.deps });
    const res = await app.request("/v1/direct/threads");
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("فتحٌ صحيحٌ يُعيدُ الغرفة، وجسمٌ تالفٌ 422", async () => {
    const h = harness();
    const app = createDirectChatRoutes({ direct: h.deps });
    const okRes = await app.request("/v1/direct/open", {
      method: "POST",
      headers: { authorization: "Bearer good", "content-type": "application/json" },
      body: JSON.stringify({ order_id: ORDER, action: "favorite" }),
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      ok: true,
      thread_id: THREAD,
      state: { thread_id: THREAD },
    });
    const bad = await app.request("/v1/direct/open", {
      method: "POST",
      headers: { authorization: "Bearer good", "content-type": "application/json" },
      body: "{",
    });
    expect(bad.status).toBe(422);
  });

  it("القوائمُ تحملُ رايةَ المكالمات", async () => {
    const h = harness();
    const app = createDirectChatRoutes({ direct: h.deps });
    const res = await app.request("/v1/direct/clients", {
      headers: { authorization: "Bearer good" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { calls: { enabled: boolean }; items: unknown[] };
    expect(body.calls).toEqual({ enabled: false });
    expect(body.items).toHaveLength(1);
  });

  // كانَ «لا مسارَ رفعِ وسائطَ» (404) حتى `WR-73` (ADR 0335) الذي أضافَ وسائطَ المحادثةِ المباشرةِ
  // بجدولٍ ودلوٍ مستقلَّين؛ فالمقيسُ الآنَ أنَّ المسارَ **مُغلَقٌ** بلا مخزنِ وسائطَ مُهيَّأ — لا يقبلُ شيئًا.
  it("مسارُ رفعِ الوسائطِ مُغلَقٌ ما لم يُهيَّأ مخزنُ الوسائط (WR-73)", async () => {
    const h = harness();
    const app = createDirectChatRoutes({ direct: h.deps });
    const res = await app.request(`/v1/direct/${THREAD}/chat/media`, {
      method: "POST",
      headers: { authorization: "Bearer good" },
    });
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(false);
  });
});
