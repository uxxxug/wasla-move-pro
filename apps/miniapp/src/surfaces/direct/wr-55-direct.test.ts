/**
 * الغرض: إثباتُ أحكامِ `WR-55` (ADR 0317) النقيّةِ في التطبيقِ المصغَّر:
 *   رجوعُ الهاتفِ الجذريّ، وهبوطُ إشعاراتِ المحادثةِ المباشرة، وآلةُ «عملائي» لدى
 *   السائق، وقُرّاءُ ردودِ `/v1/direct/*` الدفاعيّة، وأحكامُ العرض.
 * الحالة: منفَّذٌ فعليّاً — `WR-55`.
 */

import { describe, expect, it } from "bun:test";
import {
  decodeMiniAppTarget,
  encodeMiniAppTarget,
} from "../../../../../packages/shared/miniapp-link/index.ts";
import { INITIAL_ROOT_BACK, ROOT_EXIT_WINDOW_MS, rootBackStep } from "../../shell/root-back.ts";
import { parseDirectThread } from "../chat/order-chat-client.ts";
import {
  type DriverFlowAction,
  type DriverFlowState,
  driverFlowHandlers,
  driverFlowReducer,
  driverFlowView,
  initialDriverFlow,
} from "../driver/driver-flow.ts";
import { driverEntryView } from "../driver/entry-view.ts";
import { isDefaultRiderEntry, riderEntryState } from "../rider/entry-view.ts";
import { parseDirectClient, parseFavoriteDriver, parseRideDriver } from "./direct-api.ts";
import { byRecentActivity, clockText, initialOf, stillAhead } from "./direct-view.ts";

const THREAD = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
const DRIVER = "0f8fad5b-d9cb-469f-a165-70867728950e";
const ORDER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

function wireState(overrides: Record<string, unknown> = {}) {
  return {
    thread_id: THREAD,
    my_role: "rider",
    writable: true,
    reason: null,
    favorite: true,
    started: true,
    driver_available: false,
    rider_allows_driver_anytime: true,
    on_the_way_until: null,
    driver_accepts_offline: true,
    driver_can_write_until: null,
    unread: 2,
    last_seq: 9,
    last_message_at: "2026-11-20T10:00:00.000Z",
    ...overrides,
  };
}

describe("WR-55 — رجوعُ الهاتفِ في الشاشاتِ الجذريّة", () => {
  it("خارجَ الرئيسيّةِ ⇒ الرئيسيّة، بلا تسليحٍ للخروج", () => {
    const step = rootBackStep(INITIAL_ROOT_BACK, { atHome: false, now: 1_000 });
    expect(step.outcome).toBe("home");
    expect(step.state.armedAt).toBeNull();
  });

  it("في الرئيسيّة: الأولى تنبيهٌ، والثانيةُ داخلَ النافذةِ خروج", () => {
    const first = rootBackStep(INITIAL_ROOT_BACK, { atHome: true, now: 1_000 });
    expect(first.outcome).toBe("hint");
    const second = rootBackStep(first.state, {
      atHome: true,
      now: 1_000 + ROOT_EXIT_WINDOW_MS,
    });
    expect(second.outcome).toBe("exit");
    expect(second.state).toEqual(INITIAL_ROOT_BACK);
  });

  it("الثانيةُ بعدَ انقضاءِ النافذةِ تنبيهٌ جديدٌ لا خروج", () => {
    const first = rootBackStep(INITIAL_ROOT_BACK, { atHome: true, now: 1_000 });
    const late = rootBackStep(first.state, {
      atHome: true,
      now: 1_000 + ROOT_EXIT_WINDOW_MS + 1,
    });
    expect(late.outcome).toBe("hint");
    expect(late.state.armedAt).toBe(1_000 + ROOT_EXIT_WINDOW_MS + 1);
  });

  it("الانتقالُ إلى تبويبٍ آخرَ يُلغي التسليح", () => {
    const armed = rootBackStep(INITIAL_ROOT_BACK, { atHome: true, now: 1_000 });
    const away = rootBackStep(armed.state, { atHome: false, now: 1_100 });
    expect(away.state).toEqual(INITIAL_ROOT_BACK);
    expect(rootBackStep(away.state, { atHome: true, now: 1_200 }).outcome).toBe("hint");
  });
});

describe("WR-55 — روابطُ الإشعارات", () => {
  it("«direct_<id>» لكلا الجمهورَين، و«favorites»/«clients» شاشاتٌ بلا معرّف", () => {
    for (const audience of ["rider", "driver"] as const) {
      const raw = encodeMiniAppTarget({ audience, screen: "direct", id: THREAD });
      expect(raw).toBe(`direct_${THREAD}`);
      expect(decodeMiniAppTarget(raw, audience)).toEqual({
        audience,
        screen: "direct",
        id: THREAD,
      });
    }
    expect(decodeMiniAppTarget("favorites", "rider")).toEqual({
      audience: "rider",
      screen: "favorites",
    });
    expect(decodeMiniAppTarget("clients", "driver")).toEqual({
      audience: "driver",
      screen: "clients",
    });
    // لا تبادُل: شاشةُ جمهورٍ لا تُفتَحُ في سطحِ الآخر.
    expect(decodeMiniAppTarget("favorites", "driver")).toBeNull();
    expect(decodeMiniAppTarget("clients", "rider")).toBeNull();
    expect(decodeMiniAppTarget("direct_not-a-uuid!", "rider")).toBeNull();
  });

  it("الراكبُ: «favorites» ⇒ القائمة، و«direct_<id>» ⇒ الغرفةُ بعينِها، وكلاهما ليس هبوطاً افتراضيّاً", () => {
    const list = riderEntryState("favorites");
    expect(list.favorites).toEqual({ threadId: null });
    expect(isDefaultRiderEntry(list)).toBe(false);
    const room = riderEntryState(`direct_${THREAD}`);
    expect(room.favorites).toEqual({ threadId: THREAD });
    expect(room.followed).toBeNull();
    expect(isDefaultRiderEntry(room)).toBe(false);
    expect(isDefaultRiderEntry(riderEntryState(null))).toBe(true);
  });

  it("السائقُ: «clients» و«direct_<id>»", () => {
    expect(driverEntryView("clients")).toEqual({ kind: "clients" });
    expect(driverEntryView(`direct_${THREAD}`)).toEqual({ kind: "direct", threadId: THREAD });
  });
});

describe("WR-55 — «عملائي» في آلةِ السائق", () => {
  function harness(state: DriverFlowState) {
    let current = state;
    const dispatch = (action: DriverFlowAction) => {
      current = driverFlowReducer(current, action);
    };
    return {
      go: driverFlowHandlers(dispatch),
      get view() {
        return driverFlowView(current);
      },
    };
  }

  // WR-62 (ADR 0325 · الخيارُ A): «عملائي» قسمٌ داخلَ «شبكتي»، فالرجوعُ من الغرفةِ إليها — لا تيليجرام.
  it("إشعارٌ مباشرٌ ⇒ الغرفةُ مفتوحةً، والرجوعُ: «شبكتي» (وفيها عملائي) — لا تيليجرام", () => {
    const h = harness(initialDriverFlow({ kind: "direct", threadId: THREAD }));
    expect(h.view).toEqual({
      screen: "flow",
      flow: { kind: "client", threadId: THREAD, openChat: true },
    });
    h.go.back();
    expect(h.view).toEqual({ screen: "root", tab: "network" });
  });

  it("من «عملائي» (في «شبكتي») تُفتَحُ غرفةُ عميلٍ بلا فتحٍ تلقائيٍّ للمحادثة", () => {
    const h = harness(initialDriverFlow({ kind: "account" }));
    h.go.openClients();
    expect(h.view).toEqual({ screen: "root", tab: "network" });
    h.go.openClient(THREAD);
    expect(h.view).toEqual({
      screen: "flow",
      flow: { kind: "client", threadId: THREAD, openChat: false },
    });
    h.go.back();
    expect(h.view).toEqual({ screen: "root", tab: "network" });
  });

  it("فتحُ غرفةِ عميلٍ من غيرِ «عملائي» مرفوض (لا قفزَ إلى غرفةٍ من شاشةٍ أخرى)", () => {
    const h = harness(initialDriverFlow({ kind: "offers" }));
    h.go.openClient(THREAD);
    expect(h.view).toEqual({ screen: "root", tab: "offers" });
  });
});

describe("WR-55 — قُرّاءُ ردودِ /v1/direct", () => {
  it("حالةُ الغرفة: الأدوارُ والأسبابُ المجهولةُ لا تُختلَق", () => {
    const parsed = parseDirectThread(wireState({ reason: "made_up" }));
    expect(parsed?.reason).toBeNull();
    expect(parsed?.unread).toBe(2);
    expect(parseDirectThread(wireState({ my_role: "admin" }))).toBeNull();
    expect(parseDirectThread({ my_role: "rider" })).toBeNull();
    expect(parseDirectThread([])).toBeNull();
  });

  it("السائقُ المفضّل: الحقولُ الإلزاميّةُ وإلّا يُسقَطُ الصفّ", () => {
    const item = parseFavoriteDriver({
      thread_id: THREAD,
      driver_id: DRIVER,
      first_name: "سالم",
      vehicle_type: "sedan",
      rating_average: "4.8",
      rating_count: 12.7,
      state: wireState(),
    });
    expect(item).toMatchObject({
      threadId: THREAD,
      driverId: DRIVER,
      firstName: "سالم",
      ratingAverage: 4.8,
      ratingCount: 12,
    });
    expect(parseFavoriteDriver({ thread_id: THREAD, state: wireState() })).toBeNull();
    expect(parseFavoriteDriver({ thread_id: THREAD, driver_id: DRIVER, state: null })).toBeNull();
  });

  it("العميل: الاسمُ الأوّلُ وعددُ الرحلاتِ وحدَهما — والسالبُ صفر", () => {
    const item = parseDirectClient({
      thread_id: THREAD,
      first_name: "",
      favorite: true,
      rides_together: -3,
      phone: "+966500000000",
      state: wireState({ my_role: "driver" }),
    });
    expect(item).toEqual({
      threadId: THREAD,
      firstName: null,
      favorite: true,
      ridesTogether: 0,
      state: expect.objectContaining({ myRole: "driver" }),
    });
    expect(Object.keys(item ?? {})).not.toContain("phone");
  });

  it("سائقُ رحلةٍ في السجلّ: بلا غرفةٍ بعدُ ⇒ `threadId = null`", () => {
    expect(parseRideDriver({ order_id: ORDER, driver_id: DRIVER, favorite: false })).toEqual({
      orderId: ORDER,
      driverId: DRIVER,
      firstName: null,
      favorite: false,
      threadId: null,
    });
    expect(parseRideDriver({ order_id: ORDER })).toBeNull();
  });
});

describe("WR-55 — أحكامُ العرض", () => {
  const item = (name: string | null, at: string | null, unread = 0) => ({
    firstName: name,
    state: parseDirectThread(wireState({ last_message_at: at, unread })) ?? (null as never),
  });

  it("الأحدثُ رسالةً أوّلاً، ثمَّ غيرُ المقروء، ثمَّ الاسم", () => {
    const sorted = byRecentActivity([
      item("ب", null, 0),
      item("أ", null, 3),
      item("ج", "2026-11-20T09:00:00.000Z"),
      item("د", "2026-11-20T11:00:00.000Z"),
    ]);
    expect(sorted.map((x) => x.firstName)).toEqual(["د", "ج", "أ", "ب"]);
  });

  it("stillAhead: المستقبلُ وحدَه قائم", () => {
    const now = Date.parse("2026-11-20T10:00:00.000Z");
    expect(stillAhead("2026-11-20T10:30:00.000Z", now)).toBe(true);
    expect(stillAhead("2026-11-20T09:30:00.000Z", now)).toBe(false);
    expect(stillAhead("not-a-date", now)).toBe(false);
    expect(stillAhead(null, now)).toBe(false);
  });

  it("clockText بأرقامٍ لاتينيّةٍ، وغيرُ المقروءِ `null`", () => {
    expect(clockText("2026-11-20T10:30:00.000Z", "ar")).toMatch(/\d{2}:\d{2}/);
    expect(clockText("x", "ar")).toBeNull();
    expect(clockText(null, "en")).toBeNull();
  });

  it("initialOf: الحرفُ الأوّلُ كاملاً، والفارغُ `null`", () => {
    expect(initialOf("  سالم ")).toBe("س");
    expect(initialOf("omar")).toBe("O");
    expect(initialOf("   ")).toBeNull();
    expect(initialOf(null)).toBeNull();
  });
});
