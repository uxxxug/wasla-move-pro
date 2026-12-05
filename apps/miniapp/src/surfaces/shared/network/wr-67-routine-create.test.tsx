/**
 * الغرض: إثباتُ إغلاقِ بنودِ WR-66 المؤجَّلة في الواجهة — WR-67 (ADR 0329):
 *   ــ نموذجُ إنشاءِ الجدول: المسودّةُ إلى جسمِ `routine.create` بالمفاتيحِ المغلقةِ التي يقبلُها
 *      الخادمُ حرفًا (يُمرَّرُ إلى `parseMobilityCommand` نفسِه)، وكلُّ نقصٍ ⇒ لا جسم.
 *   ــ الرسمُ في اللغاتِ الثلاث: الحقولُ، وخياراتُ السائقِ والركّابِ من أعضاءِ الدائرةِ النشطين وحدَهم
 *      (لا رمزَ يُكتَبُ يدويًّا — No Block Oracle)، وحالُ «لا دائرة».
 *   ــ «اطلب الرحلة الآن» في بديلِ Wasla Move: يظهرُ حينَ يُمرَّرُ المُعبِّئُ ويُسلِّمُ النيّةَ كما هي، ويغيبُ
 *      في سطحِ السائق. وتدفّقُ الراكب: الوجهةُ تُختارُ فتُصادَقُ في شاشتِها.
 *   ــ المفاتيحُ في اللغاتِ الثلاثِ وفي جزءِ `wasla-network`، ووسمُ النوعِ في مركزِ الإشعارات.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network
 *
 * حدٌّ معلَن (كما في `wr-66-mobility.test.tsx`): لا بيئةَ DOM في المستودع؛ يُقاسُ القرارُ وأوّلُ رسم.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { parseMobilityCommand } from "../../../../../../packages/application/network/mobility-routine.ts";
import {
  MINIAPP_LANGUAGES,
  type MiniAppLanguage,
  miniAppDictionary,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/index.ts";
import { arabicPartitionOf } from "../../../../../../packages/shared/i18n/miniapp/partitions.ts";
import { kindKey } from "../../rider/notifications/notifications-view.ts";
import { initialRiderFlow, riderFlowReducer, riderFlowView } from "../../rider/rider-flow.ts";
import { MoveFallback } from "./MobilityRoutinePanel.tsx";
import type { MoveIntent } from "./mobility-api.ts";
import { MOBILITY_REJECTIONS } from "./mobility-api.ts";
import {
  type CircleOptions,
  EMPTY_DRAFT,
  type MemberOptions,
  RoutineCreateView,
  type RoutineDraft,
  routineCommandOf,
  weekdayNames,
} from "./RoutineCreateForm.tsx";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const CIRCLE = "0b6f3c1e-2a4d-4e8f-9c1b-5d7e8f9a0b1c";
const DEP = "1c7f3c1e-2a4d-4e8f-9c1b-5d7e8f9a0b1d";
const DAY = "2d8f3c1e-2a4d-4e8f-9c1b-5d7e8f9a0b1e";
const KHALID = "WSL-7K2M-9QXA";
const BADR = "WSL-3PZN-4HTE";

const FULL: RoutineDraft = {
  ...EMPTY_DRAFT,
  circleId: CIRCLE,
  label: "مدرسة سارة",
  pickup: { lat: 21.5, lng: 39.2 },
  pickupLabel: "البيت",
  dropoff: { lat: 21.6, lng: 39.1 },
  dropoffLabel: "المدرسة",
  pickupTime: "06:45",
  driver: KHALID,
  passengers: [`dep:${DEP}`, `code:${BADR}`],
};

const READY: CircleOptions = { kind: "ready", circles: [{ id: CIRCLE, name: "العائلة" }] };
const MEMBERS: MemberOptions = {
  kind: "ready",
  members: [
    { waslaCode: KHALID, firstName: "خالد", role: "driver", status: "active" },
    { waslaCode: BADR, firstName: "بدر", role: "rider", status: "active" },
    { waslaCode: "WSL-9ZZZ-1AAA", firstName: "مدعوّ", role: "rider", status: "invited" },
  ],
};

const form = (
  language: MiniAppLanguage,
  draft: RoutineDraft = FULL,
  circles: CircleOptions = READY,
  members: MemberOptions = MEMBERS,
) =>
  renderToStaticMarkup(
    <RoutineCreateView
      draft={draft}
      setDraft={() => {}}
      circles={circles}
      members={members}
      dependents={[{ id: DEP, firstName: "سارة" }]}
      busy={false}
      onPick={() => {}}
      onSubmit={() => {}}
      onCancel={() => {}}
      language={language}
    />,
  );

describe("WR-67 — المسودّةُ إلى `routine.create`", () => {
  it("المسودّةُ الكاملةُ ⇒ جسمٌ يقبلُه محلّلُ الخادمِ نفسُه حرفًا", () => {
    const command = routineCommandOf(FULL);
    expect(command).toEqual({
      command: "routine.create",
      circle_id: CIRCLE,
      label: "مدرسة سارة",
      pickup: { lat: 21.5, lng: 39.2, label: "البيت" },
      dropoff: { lat: 21.6, lng: 39.1, label: "المدرسة" },
      weekdays: 31,
      pickup_time: "06:45",
      window_minutes: 30,
      driver_code: KHALID,
      passengers: [{ dependent_id: DEP }, { wasla_code: BADR }],
    });
    const parsed = parseMobilityCommand(command);
    expect(parsed?.command).toBe("routine.create");
  });

  it("أنا السائق ⇒ `driver_self` لا رمز، و«أنا» راكبًا يُحذَفُ من السائقِ الراكب", () => {
    const command = routineCommandOf({
      ...FULL,
      driver: "self",
      passengers: [`dep:${DEP}`, `code:${KHALID}`],
    });
    expect(command?.driver_self).toBe(true);
    expect(command && "driver_code" in command).toBe(false);
    expect(command?.passengers).toEqual([{ dependent_id: DEP }, { wasla_code: KHALID }]);
    expect(parseMobilityCommand(command)?.command).toBe("routine.create");
    // السائقُ لا يُرسَلُ راكبًا في جدولِه.
    const driving = routineCommandOf({ ...FULL, passengers: [`code:${KHALID}`, `code:${BADR}`] });
    expect(driving?.passengers).toEqual([{ wasla_code: BADR }]);
  });

  const broken: [string, Partial<RoutineDraft>][] = [
    ["بلا دائرة", { circleId: "" }],
    ["بلا اسم", { label: "   " }],
    ["اسمٌ أطولُ من حدِّه", { label: "س".repeat(61) }],
    ["بلا التقاطٍ على الخريطة", { pickup: null }],
    ["بلا اسمِ وجهة", { dropoffLabel: "" }],
    ["بلا أيّام", { weekdays: 0 }],
    ["وقتٌ غيرُ قانونيّ", { pickupTime: "25:00" }],
    ["نافذةٌ دونَ الحدّ", { windowMinutes: 5 }],
    ["نافذةٌ فوقَ الحدّ", { windowMinutes: 121 }],
    ["نافذةٌ تعبرُ منتصفَ الليل", { pickupTime: "23:50", windowMinutes: 30 }],
    ["بلا ركّاب", { passengers: [] }],
    ["الراكبُ الوحيدُ هوَ السائق", { passengers: [`code:${KHALID}`] }],
  ];
  for (const [name, patch] of broken) {
    it(`${name} ⇒ لا جسم`, () => {
      expect(routineCommandOf({ ...FULL, ...patch })).toBeNull();
    });
  }
});

describe("WR-67 — نموذجُ الإنشاءِ في اللغاتِ الثلاث", () => {
  for (const language of MINIAPP_LANGUAGES) {
    it(`${language}: الحقولُ كلُّها، والخياراتُ من الأعضاءِ النشطين وحدَهم`, () => {
      const t = miniAppTranslator(language);
      const html = form(language);
      for (const key of [
        "network.mobility.create.title",
        "network.mobility.create.circle",
        "network.mobility.create.label",
        "network.mobility.create.pickup",
        "network.mobility.create.dropoff",
        "network.mobility.create.days",
        "network.mobility.create.time",
        "network.mobility.create.window",
        "network.mobility.create.driver",
        "network.mobility.create.passengers",
        "network.mobility.create.submit",
      ])
        expect(html).toContain(t(key));
      expect(html).toContain("العائلة");
      expect(html).toContain("خالد");
      expect(html).toContain("بدر");
      expect(html).toContain("سارة");
      expect(html).not.toContain("مدعوّ");
      // لا حقلَ رمزٍ يُكتَبُ يدويًّا: الرمزُ قيمةُ خيارٍ من أعضاءِ الدائرةِ وحدَها، والمدعوُّ غائب.
      expect(html.replace(/<option (?:selected )?value="WSL-[0-9A-Z-]+"/g, "")).not.toContain(
        "WSL-",
      );
      expect(html).not.toContain("WSL-9ZZZ-1AAA");
      for (const name of weekdayNames(language)) expect(html).toContain(name);
      expect(html).toContain('type="submit" class="wn__btn wn__btn--primary"');
      expect(html).not.toMatch(/type="submit"[^>]*disabled/);
      // لا صنفَ خارجَ `wn__` في النموذج (العزلُ عن `global.css`).
      for (const cls of html.match(/class="([^"]+)"/g) ?? [])
        expect(cls).toMatch(/^class="wn__[a-z-_ ]+"$/);
    });
  }

  it("مسودّةٌ ناقصةٌ ⇒ زرُّ الإنشاءِ معطَّل", () => {
    expect(form("ar", { ...FULL, pickup: null })).toMatch(/type="submit"[^>]*disabled/);
  });

  it("لا دائرةَ أملكُها ⇒ إرشادٌ إلى «شبكة الثقة» بلا نموذج", () => {
    const html = form("en", EMPTY_DRAFT, { kind: "ready", circles: [] });
    expect(html).toContain(miniAppTranslator("en")("network.mobility.create.circle.none"));
    expect(html).not.toContain('data-routine-create="form"');
  });

  it("أعضاءُ الدائرةِ قيدَ التحميل ⇒ لا خياراتِ سائقٍ بعد", () => {
    const html = form("ur", FULL, READY, { kind: "loading" });
    expect(html).toContain(miniAppTranslator("ur")("network.mobility.create.members.loading"));
    expect(html).not.toContain("data-routine-passengers");
  });
});

const INTENT: MoveIntent = {
  pickup: { lat: 21.5, lng: 39.2, label: "البيت" },
  dropoff: { lat: 21.6, lng: 39.1, label: "المدرسة" },
};
const API = { moveIntent: async () => ({ ok: true as const, value: INTENT }) };

describe("WR-67 — «اطلب الرحلة الآن» في بديلِ Wasla Move", () => {
  for (const language of MINIAPP_LANGUAGES) {
    it(`${language}: يظهرُ الزرُّ حينَ يُمرَّرُ المُعبِّئ، ويغيبُ في سطحِ السائق`, () => {
      const t = miniAppTranslator(language);
      const withFill = renderToStaticMarkup(
        <MoveFallback dayId={DAY} api={API} t={t} initial={INTENT} onRequestRide={() => {}} />,
      );
      expect(withFill).toContain(t("network.mobility.move.request"));
      expect(withFill).toContain("data-mobility-move-request");
      expect(withFill).not.toContain(t("network.mobility.move.next"));
      const driver = renderToStaticMarkup(
        <MoveFallback dayId={DAY} api={API} t={t} initial={INTENT} />,
      );
      expect(driver).toContain(t("network.mobility.move.next"));
      expect(driver).not.toContain("data-mobility-move-request");
    });
  }

  it("تدفّقُ الراكب: الوجهةُ من النيّةِ تُختارُ فتُفتَحُ شاشةُ الوجهةِ بنقطتِها للمصادقة", () => {
    const state = riderFlowReducer(initialRiderFlow("network"), {
      type: "choose",
      chosen: {
        label: INTENT.dropoff.label,
        lat: INTENT.dropoff.lat,
        lng: INTENT.dropoff.lng,
        service: "transport",
      },
    });
    expect(riderFlowView(state)).toEqual({
      screen: "destination",
      chosen: { label: "المدرسة", lat: 21.6, lng: 39.1, service: "transport" },
    });
  });

  it("المركِّبُ يعبّئُ الالتقاطَ ويربطُ الطلبَ الجديدَ باليومِ بعدَ إنشائه", () => {
    const root = read("../../rider/RiderRoot.tsx");
    expect(root).toContain("onRequestRide={requestMoveRide}");
    expect(root).toContain("onOrderCreated={linkMoveOrder}");
    expect(root).toContain('command: "day.link_move_order"');
    expect(root).toContain('import("../shared/network/mobility-api.ts")');
    expect(read("../../rider/search/SearchScreen.tsx")).toContain(
      "orderCreated.current?.(response.orderId);",
    );
    // سطحُ السائقِ لا يُعبِّئُ شيئًا.
    expect(read("../../driver/network/DriverNetworkScreen.tsx")).not.toContain("onRequestRide");
  });
});

describe("WR-67 — المفاتيحُ والوسم", () => {
  it("مفاتيحُ النموذجِ والرفضِ والبديلِ في اللغاتِ الثلاثِ وفي جزءِ wasla-network", () => {
    const keys = [
      ...MOBILITY_REJECTIONS.map((r) => `network.mobility.rejected.${r}`),
      "network.mobility.create.open",
      "network.mobility.create.done",
      "network.mobility.create.cancel",
      "network.mobility.create.circle.choose",
      "network.mobility.create.circle.none",
      "network.mobility.create.place.label",
      "network.mobility.create.place.pick",
      "network.mobility.create.place.change",
      "network.mobility.create.place.set",
      "network.mobility.create.driver.self",
      "network.mobility.create.passengers.self",
      "network.mobility.create.members.loading",
      "network.mobility.move.request",
      "network.mobility.move.linked",
    ];
    for (const language of MINIAPP_LANGUAGES) {
      const dict = miniAppDictionary(language);
      for (const key of keys)
        expect({ language, key, ok: Boolean(dict[key]) }).toMatchObject({ ok: true });
    }
    for (const key of keys) expect(arabicPartitionOf(key)).toBe("wasla-network");
  });

  it("منتقي الخريطةِ يجدُ نصوصَه في اللغاتِ الثلاث (جزءُ rider-destination مستورَدٌ في النموذج)", () => {
    for (const language of MINIAPP_LANGUAGES) {
      const dict = miniAppDictionary(language);
      for (const key of ["rider.place.map.prompt", "rider.place.map.use", "rider.place.map.cancel"])
        expect(dict[key]).toBeTruthy();
    }
    expect(read("./RoutineCreateForm.tsx")).toContain("ar-parts/rider-destination.ts");
  });

  it("نوعُ الإشعارِ موسومٌ في مركزِ الإشعاراتِ باللغاتِ الثلاث", () => {
    expect(kindKey("mobility_driver_apology")).toBe(
      "rider.notifications.kind.mobility_driver_apology",
    );
    for (const language of MINIAPP_LANGUAGES)
      expect(
        miniAppDictionary(language)["rider.notifications.kind.mobility_driver_apology"],
      ).toBeTruthy();
  });

  it("حبرُ حقولِ الشبكةِ يرجحُ قاعدةَ الحقولِ العامّةِ (لا نصَّ فاتحًا على أبيضَ في السمةِ الداكنة)", () => {
    const network = read("../../../styles/wasla-network/network.css");
    const global = read("../../../styles/global.css");
    // القاعدةُ العامّةُ بوزنِ (0,2,1) قائمة، فيلزمُ ما يزيدُ عليها: الحاويةُ والصنفُ (0,3,0).
    expect(global).toContain('input:not([type="checkbox"]):not([type="radio"]),');
    expect(network).toMatch(
      /\[data-wasla-network\]\.wn \.wn__input \{\s*color: var\(--wn-color-neutral-ink-primary\);\s*\}/,
    );
    // وعزلُ الأنماطِ باقٍ: لا صنفَ `wn-`/`wn__` في الورقةِ العامّة.
    expect(global).not.toMatch(/\.wn(__|-)/);
  });
});
