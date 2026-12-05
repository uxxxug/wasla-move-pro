/**
 * الغرض: إثباتُ واجهةِ رحلاتِ الدائرةِ المتكرّرة — قراءةُ النظرةِ بلا تخمين (حالةٌ مجهولةٌ ⇒ رفض)، ونيّةُ
 *   Wasla Move، وتصنيفُ الرفض، وأنّ الأزرارَ تتبعُ الدورَ والحالةَ كما يقولُها الخادم، واكتمالُ المفاتيح
 *   باللغاتِ الثلاث — WR-66 (ADR 0328).
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network
 *
 * حدٌّ معلَن (كما في `wr-64-trust-network.test.tsx`): لا بيئةَ DOM في المستودع؛ يُقاسُ القرارُ وأوّلُ رسم.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MINIAPP_LANGUAGES,
  miniAppDictionary,
} from "../../../../../../packages/shared/i18n/miniapp/index.ts";
import { arabicPartitionOf } from "../../../../../../packages/shared/i18n/miniapp/partitions.ts";
import { type MobilityState, MobilityView, mobilityMessageKey } from "./MobilityRoutinePanel.tsx";
import {
  DAY_STATES,
  MOBILITY_REJECTIONS,
  type MobilityOverview,
  parseMobilityOverview,
  parseMoveIntent,
} from "./mobility-api.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const R1 = "0b6f3c1e-2a4d-4e8f-9c1b-5d7e8f9a0b1c";
const D1 = "1c7f3c1e-2a4d-4e8f-9c1b-5d7e8f9a0b1d";

const routine = (role: string, state: string | null, present: boolean | null = null) => ({
  routine_id: R1,
  role,
  label: "مدرسة سارة",
  status: "active",
  pickup_time: "06:30",
  weekdays: 31,
  driver: { first_name: "خالد" },
  passengers: [{ first_name: "سارة" }],
  today:
    state === null
      ? null
      : { day_id: D1, state, present, reason: null, window_start: "2026-12-01T03:30:00Z" },
});

const body = (routines: unknown[], watching: unknown[] = []) => ({
  ok: true,
  dependents: [{ dependent_id: D1, first_name: "سارة" }],
  routines,
  watching,
});

const view = (overview: MobilityOverview, message: string | null = null) =>
  renderToStaticMarkup(
    <MobilityView
      state={{ kind: "ready", overview } satisfies MobilityState}
      busy={false}
      message={message}
      name=""
      setName={() => {}}
      act={() => {}}
      onRetry={() => {}}
      api={{ moveIntent: async () => ({ ok: false, failure: "failed" }) }}
      language="ar"
    />,
  );

const parsed = (routines: unknown[], watching: unknown[] = []) => {
  const value = parseMobilityOverview(body(routines, watching));
  if (value === null) throw new Error("unparsed");
  return value;
};

describe("WR-66 — قراءةُ النظرة (Fail-Closed)", () => {
  it("يقرأُ الشكلَ الصحيح", () => {
    const value = parsed([routine("owner", "CHECKIN_OPEN")]);
    expect(value.routines[0]?.today?.state).toBe("CHECKIN_OPEN");
    expect(value.dependents).toEqual([{ id: D1, firstName: "سارة" }]);
  });
  it("حالةُ يومٍ مجهولةٌ أو دورٌ مجهولٌ أو ok مفقودٌ ⇒ null", () => {
    expect(parseMobilityOverview(body([routine("owner", "TELEPORTED")]))).toBeNull();
    expect(parseMobilityOverview(body([routine("viewer", "SCHEDULED")]))).toBeNull();
    expect(parseMobilityOverview({ ...body([]), ok: false })).toBeNull();
    expect(parseMobilityOverview(body([], [{ state: "NOPE", window_start: "x" }]))).toBeNull();
  });
  it("نيّةُ Move تتطلّبُ إحداثيّاتٍ رقميّة", () => {
    const place = { lat: 21.5, lng: 39.2, label: "البيت" };
    expect(parseMoveIntent({ ok: true, pickup: place, dropoff: place })?.pickup.label).toBe(
      "البيت",
    );
    expect(
      parseMoveIntent({ ok: true, pickup: { ...place, lat: "21" }, dropoff: place }),
    ).toBeNull();
  });
  it("رفضٌ من القائمةِ المغلقةِ له مفتاح، والنجاحُ بلا رسالة", () => {
    expect(mobilityMessageKey({ kind: "done" })).toBeNull();
    expect(mobilityMessageKey({ kind: "rejected", reason: "DRIVER_OVERLAP" })).toBe(
      "network.mobility.rejected.DRIVER_OVERLAP",
    );
    expect(mobilityMessageKey({ kind: "failed", failure: "rate_limited" })).toBe(
      "network.mobility.failed.rate",
    );
  });
});

describe("WR-66 — الأزرارُ تتبعُ الدورَ والحالة", () => {
  it("المالكُ في نافذةِ التأكيد: حضورٌ وغياب، لا تأكيدُ سائق", () => {
    const html = view(parsed([routine("owner", "CHECKIN_OPEN")]));
    expect(html).toContain("سيحضرون اليوم");
    expect(html).toContain("لن يحضروا اليوم");
    expect(html).not.toContain("أؤكد التوصيل");
    expect(html).toContain("ألغِ رحلة اليوم");
  });
  it("السائقُ بعد تأكيدِ الحضور: يؤكّدُ أو يعتذر، ولا يرى إيقافَ الجدول", () => {
    const html = view(parsed([routine("driver", "CHECKIN_OPEN", true)]));
    expect(html).toContain("أؤكد التوصيل");
    expect(html).toContain("أعتذر اليوم");
    expect(html).not.toContain("أنهِ الجدول");
  });
  it("يومٌ سُلِّمَ إلى Move: المالكُ يرى طلبَ البديل", () => {
    const html = view(parsed([routine("owner", "HANDED_OFF_TO_MOVE")]));
    expect(html).toContain("اطلب البديل من وصلة موف");
    expect(html).toContain('data-mobility-state="HANDED_OFF_TO_MOVE"');
  });
  it("المشاهدُ يرى الاسمَ الأوّلَ والحالةَ فقط", () => {
    const html = view(
      parsed(
        [],
        [
          {
            owner_first_name: "أمل",
            state: "DRIVER_CONFIRMED",
            window_start: "2026-12-01T03:30:00Z",
          },
        ],
      ),
    );
    expect(html).toContain("أمل");
    expect(html).toContain("أكدها السائق");
  });
  it("حالةٌ نهائيةٌ بلا أزرارِ يوم", () => {
    const html = view(parsed([routine("driver", "COMPLETED")]));
    expect(html).not.toContain("أعتذر اليوم");
    expect(html).not.toContain("أوصلتُهم");
  });
});

describe("WR-66 — المفاتيحُ والحزمة", () => {
  it("كلُّ مفاتيحِ الحالاتِ والرفضِ موجودةٌ باللغاتِ الثلاث، وفي جزءِ wasla-network", () => {
    const keys = [
      ...DAY_STATES.map((s) => `network.mobility.state.${s}`),
      ...MOBILITY_REJECTIONS.map((r) => `network.mobility.rejected.${r}`),
    ];
    for (const language of MINIAPP_LANGUAGES) {
      const dict = miniAppDictionary(language);
      for (const key of keys) expect(dict[key]).toBeTruthy();
    }
    for (const key of keys) expect(arabicPartitionOf(key)).toBe("wasla-network");
  });
  it("يُركَّبُ في شاشتَي «شبكتي» وحدَهما", () => {
    // `WR-67` (ADR 0329): سطحُ الراكبِ يمرِّرُ معَ اللغةِ تعبئةَ شاشةِ الطلبِ (`onRequestRide`) وحدَها؛
    // وسطحُ السائقِ يبقى بالعرضِ النصّيّ كما كان حرفًا.
    expect(read("../../driver/network/DriverNetworkScreen.tsx")).toContain(
      "<MobilityRoutinePanel language={language} />",
    );
    const rider = read("../../rider/network/NetworkRootScreen.tsx");
    expect(rider).toMatch(
      /<MobilityRoutinePanel\s+language=\{language\}\s+\{\.\.\.\(onRequestRide === undefined \? \{\} : \{ onRequestRide \}\)\}\s+\/>/,
    );
    expect(readFileSync("apps/miniapp/src/main.tsx", "utf8")).not.toContain("Mobility");
  });
});
