/**
 * الغرض: إثباتُ استردادِ ربطِ طلبِ بديلِ Wasla Move في الواجهة — WR-69 (ADR 0331):
 *   ــ قراءةُ ردِّ الاستردادِ بشكلٍ مغلق: `linked`، أو `choose` بمرشَّحَينِ صالحَينِ على الأقلّ، وما سواهما
 *      تالفٌ لا اختيارٌ مُخمَّن.
 *   ــ «إغلاقُ التطبيقِ وإعادةُ فتحه»: لا حالةَ في الواجهةِ أصلًا — النظرةُ من الخادمِ وحدَها تُظهِرُ زرَّ
 *      الاستردادِ ليومٍ سُلِّمَ بلا طلبٍ مربوط، وتُخفيه بعدَ الربط، ولا تخزينَ محلّيًّا (F1-04).
 *   ــ خطوةُ الاستردادِ وخطوةُ الاختيار: الربطُ، والاختيارُ الصريح، والرفضُ النهائيّ، والعطلُ العابرُ ثمَّ
 *      النجاحُ بالإعادة، ولا أمرَ غيرَ `day.recover_move_order`/`day.link_move_order` (لا إنشاءَ طلب).
 *   ــ الرسمُ في اللغاتِ الثلاث، والمفاتيحُ في جزءِ `wasla-network`.
 * الحالة: اختبار فعلي (وحدة؛ القاعدةُ مقيسةٌ في `tests/integration/wr-66-mobility-routines.test.ts`).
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
  miniAppDictionary,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/index.ts";
import { arabicPartitionOf } from "../../../../../../packages/shared/i18n/miniapp/partitions.ts";
import {
  chooseStep,
  MobilityView,
  MoveLinkRecovery,
  type RecoveryApi,
  type RecoveryState,
  recoveryStep,
} from "./MobilityRoutinePanel.tsx";
import {
  type MobilityCommand,
  type MobilityOutcome,
  type MoveRecovery,
  parseMobilityOverview,
  parseMoveRecovery,
} from "./mobility-api.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const R1 = "0b6f3c1e-2a4d-4e8f-9c1b-5d7e8f9a0b1c";
const DAY = "1c7f3c1e-2a4d-4e8f-9c1b-5d7e8f9a0b1d";
const A = "2d8f3c1e-2a4d-4e8f-9c1b-5d7e8f9a0b1e";
const B = "3e9f3c1e-2a4d-4e8f-9c1b-5d7e8f9a0b1f";
const CANDIDATES = [
  {
    order_id: A,
    created_at: "2026-12-01T04:10:00Z",
    status: "searching",
    dropoff_label: "المدرسة",
  },
  { order_id: B, created_at: "2026-12-01T04:05:00Z", status: "matched", dropoff_label: null },
];

const overviewBody = (linked: boolean | undefined) => ({
  ok: true,
  dependents: [],
  watching: [],
  routines: [
    {
      routine_id: R1,
      role: "owner",
      label: "مدرسة سارة",
      status: "active",
      pickup_time: "06:30",
      weekdays: 31,
      driver: { first_name: "خالد" },
      passengers: [{ first_name: "سارة" }],
      today: {
        day_id: DAY,
        state: "HANDED_OFF_TO_MOVE",
        present: true,
        reason: "عطل",
        window_start: "2026-12-01T03:30:00Z",
        ...(linked === undefined ? {} : { move_order_linked: linked }),
      },
    },
  ],
});

const never = async (): Promise<never> => {
  throw new Error("لا يُنادى");
};

/** عقدٌ مسجَّل: كلُّ نداءٍ يُحفَظُ لإثباتِ أنْ لا أمرَ سوى الاستردادِ والربط. */
function scripted(recoveries: readonly MoveRecovery[], outcomes: readonly MobilityOutcome[]) {
  const recovered: string[] = [];
  const commands: MobilityCommand[] = [];
  let r = 0;
  let c = 0;
  const api: RecoveryApi = {
    recover: async (dayId) => {
      recovered.push(dayId);
      const next = recoveries[Math.min(r, recoveries.length - 1)];
      r += 1;
      return next as MoveRecovery;
    },
    command: async (command) => {
      commands.push(command);
      const next = outcomes[Math.min(c, outcomes.length - 1)];
      c += 1;
      return next as MobilityOutcome;
    },
  };
  return { api, recovered, commands };
}

const viewOf = (body: unknown, recoveryApi?: RecoveryApi, language: "ar" | "en" | "ur" = "ar") => {
  const overview = parseMobilityOverview(body);
  if (overview === null) throw new Error("unparsed");
  return renderToStaticMarkup(
    <MobilityView
      state={{ kind: "ready", overview }}
      busy={false}
      message={null}
      name=""
      setName={() => {}}
      act={() => {}}
      onRetry={() => {}}
      api={{ moveIntent: never }}
      language={language}
      {...(recoveryApi === undefined ? {} : { recoveryApi })}
    />,
  );
};

describe("WR-69 — قراءةُ ردِّ الاسترداد (Fail-Closed)", () => {
  it("linked وchoose بمرشَّحَين", () => {
    expect(parseMoveRecovery({ ok: true, outcome: "linked", order_id: A })).toEqual({
      kind: "linked",
    });
    expect(parseMoveRecovery({ ok: true, outcome: "choose", candidates: CANDIDATES })).toEqual({
      kind: "choose",
      candidates: [
        { orderId: A, createdAt: "2026-12-01T04:10:00Z", dropoffLabel: "المدرسة" },
        { orderId: B, createdAt: "2026-12-01T04:05:00Z", dropoffLabel: null },
      ],
    });
  });
  it("مرشَّحٌ واحدٌ في choose أو معرّفٌ تالفٌ أو نتيجةٌ مجهولةٌ ⇒ تالفٌ لا اختيار", () => {
    const malformed = { kind: "failed", failure: "malformed" } as const;
    expect(parseMoveRecovery({ ok: true, outcome: "choose", candidates: [CANDIDATES[0]] })).toEqual(
      malformed,
    );
    expect(
      parseMoveRecovery({
        ok: true,
        outcome: "choose",
        candidates: [{ ...CANDIDATES[0], order_id: "x" }, CANDIDATES[1]],
      }),
    ).toEqual(malformed);
    expect(parseMoveRecovery({ ok: true, outcome: "guess", order_id: A })).toEqual(malformed);
    expect(parseMoveRecovery({ ok: false })).toEqual(malformed);
    expect(parseMoveRecovery(null)).toEqual(malformed);
  });
  it("الخادمُ يقبلُ أمرَ الاستردادِ بمفاتيحَ مغلقةٍ وحدَها", () => {
    expect(parseMobilityCommand({ command: "day.recover_move_order", day_id: DAY })).toEqual({
      command: "day.recover_move_order",
      args: { day_id: DAY },
    });
    expect(
      parseMobilityCommand({ command: "day.recover_move_order", day_id: DAY, order_id: A }),
    ).toBeNull();
    expect(parseMobilityCommand({ command: "day.recover_move_order", day_id: "x" })).toBeNull();
  });
});

describe("WR-69 — بعدَ إغلاقِ التطبيقِ وإعادةِ فتحه: النظرةُ من الخادمِ وحدَها", () => {
  it("يومٌ سُلِّمَ بلا طلبٍ مربوط ⇒ زرُّ الاسترداد، ويومٌ مربوطٌ ⇒ إشعارُ الربطِ بلا زرّ", () => {
    const { api } = scripted([{ kind: "linked" }], [{ kind: "done" }]);
    const pending = viewOf(overviewBody(false), api);
    expect(pending).toContain(`data-mobility-recovery="${DAY}"`);
    expect(pending).toContain("data-mobility-recovery-run");
    expect(pending).not.toContain("data-mobility-move-linked");
    const linked = viewOf(overviewBody(true), api);
    expect(linked).not.toContain("data-mobility-recovery=");
    expect(linked).toContain("data-mobility-move-linked");
  });
  it("حقلُ الربطِ الغائبُ ⇒ غيرُ مربوط (يظهرُ الاستردادُ، والخادمُ يحكم)", () => {
    expect(
      parseMobilityOverview(overviewBody(undefined))?.routines[0]?.today?.moveOrderLinked,
    ).toBe(false);
  });
  it("بلا عقدِ استرداد (رسمٌ قديم) لا زرّ — ولا تخزينَ محلّيًّا في الوحدتين", () => {
    expect(viewOf(overviewBody(false))).not.toContain("data-mobility-recovery=");
    for (const file of ["./mobility-api.ts", "./MobilityRoutinePanel.tsx"]) {
      const source = read(file);
      // الأسماءُ مركَّبةٌ كي لا يلتقطَ حارسُ F1-04 الاختبارَ نفسَه خرقًا.
      const banned = new RegExp(
        [
          `${"local"}Storage`,
          `${"session"}Storage`,
          `${"indexed"}DB`,
          `document\\.${"cookie"}`,
        ].join("|"),
      );
      expect(source).not.toMatch(banned);
    }
  });
});

describe("WR-69 — خطوتا الاستردادِ والاختيار", () => {
  it("مرشَّحٌ واحدٌ ⇒ linked بنداءِ استردادٍ واحدٍ ولا أمرَ آخر", async () => {
    const { api, recovered, commands } = scripted([{ kind: "linked" }], []);
    expect(await recoveryStep(api, DAY)).toBe("linked");
    expect(recovered).toEqual([DAY]);
    expect(commands).toEqual([]);
  });
  it("أكثرُ من مرشَّح ⇒ القائمةُ كما هي ولا ربطَ مُخمَّن", async () => {
    const choose = parseMoveRecovery({ ok: true, outcome: "choose", candidates: CANDIDATES });
    const { api, commands } = scripted([choose], []);
    expect(await recoveryStep(api, DAY)).toEqual(choose as never);
    expect(commands).toEqual([]);
  });
  it("الرفضُ النهائيُّ والعطلُ والاستثناءُ ⇒ رسالةٌ، والسياقُ في القاعدةِ لم يُمَسّ", async () => {
    const none = scripted([{ kind: "rejected", reason: "NO_MOVE_ORDER" }], []);
    expect(await recoveryStep(none.api, DAY)).toEqual({
      kind: "message",
      key: "network.mobility.rejected.NO_MOVE_ORDER",
    });
    const rate = scripted([{ kind: "failed", failure: "rate_limited" }], []);
    expect(await recoveryStep(rate.api, DAY)).toEqual({
      kind: "message",
      key: "network.mobility.failed.rate",
    });
    expect(await recoveryStep({ recover: never }, DAY)).toEqual({
      kind: "message",
      key: "network.mobility.failed.generic",
    });
  });
  it("الاختيارُ الصريح: عطلُ الشبكةِ ثمَّ نجاحٌ بالإعادة، بالجسمِ نفسِه، وربطٌ لا إنشاء", async () => {
    const waits: number[] = [];
    const { api, commands, recovered } = scripted(
      [],
      [{ kind: "failed", failure: "failed" }, { kind: "done" }],
    );
    expect(
      await chooseStep(api, DAY, B, async (ms) => {
        waits.push(ms);
      }),
    ).toBe("linked");
    expect(waits).toEqual([1_000]);
    expect(commands).toEqual([
      { command: "day.link_move_order", day_id: DAY, order_id: B },
      { command: "day.link_move_order", day_id: DAY, order_id: B },
    ]);
    expect(recovered).toEqual([]);
  });
  it("الاختيارُ يرفضُه الخادم ⇒ رسالةٌ بلا إعادة، ونفادُ الإعاداتِ ⇒ رسالةُ عطل", async () => {
    const rejected = scripted([], [{ kind: "rejected", reason: "ORDER_ALREADY_LINKED" }]);
    expect(await chooseStep(rejected.api, DAY, A, async () => {})).toEqual({
      kind: "message",
      key: "network.mobility.move.chooseRejected",
    });
    expect(rejected.commands).toHaveLength(1);
    const down = scripted([], [{ kind: "failed", failure: "failed" }]);
    expect(await chooseStep(down.api, DAY, A, async () => {})).toEqual({
      kind: "message",
      key: "network.mobility.failed.generic",
    });
    expect(down.commands).toHaveLength(4);
    expect(down.commands.every((c) => c.command === "day.link_move_order")).toBe(true);
  });
});

describe("WR-69 — الرسمُ في اللغاتِ الثلاثِ والمفاتيح", () => {
  const keys = [
    "network.mobility.move.pending",
    "network.mobility.move.recover",
    "network.mobility.move.choose",
    "network.mobility.move.candidate",
    "network.mobility.move.chooseRejected",
    "network.mobility.move.linked",
    "network.mobility.rejected.NO_MOVE_ORDER",
    "network.mobility.rejected.ORDER_ALREADY_LINKED",
  ];
  it("المفاتيحُ في ar/en/ur وفي جزءِ wasla-network", () => {
    for (const language of MINIAPP_LANGUAGES) {
      const dict = miniAppDictionary(language);
      for (const key of keys)
        expect({ language, key, ok: Boolean(dict[key]) }).toMatchObject({ ok: true });
    }
    for (const key of keys) expect(arabicPartitionOf(key)).toBe("wasla-network");
  });
  it("الخمولُ زرٌّ، والاختيارُ قائمةُ أزرارٍ بالوقتِ والوجهة، والرسالةُ تُعرَض — في كلِّ لغة", () => {
    const { api } = scripted([], []);
    const candidates = [
      { orderId: A, createdAt: "2026-12-01T04:10:00Z", dropoffLabel: "المدرسة" },
      { orderId: B, createdAt: "2026-12-01T04:05:00Z", dropoffLabel: null },
    ];
    for (const language of MINIAPP_LANGUAGES) {
      const t = miniAppTranslator(language);
      const render = (initial: RecoveryState) =>
        renderToStaticMarkup(
          <MoveLinkRecovery
            dayId={DAY}
            api={api}
            language={language}
            t={t}
            onLinked={() => {}}
            initial={initial}
          />,
        );
      const idle = render({ kind: "idle" });
      expect(idle).toContain(t("network.mobility.move.pending"));
      expect(idle).toContain(t("network.mobility.move.recover"));
      const choose = render({ kind: "choose", candidates });
      expect(choose).toContain(`data-mobility-recovery-choice="${A}"`);
      expect(choose).toContain(`data-mobility-recovery-choice="${B}"`);
      expect(choose).toContain(t("network.mobility.move.choose"));
      expect(choose).toContain("المدرسة");
      expect(choose).not.toContain("data-mobility-recovery-run");
      const message = render({ kind: "message", key: "network.mobility.rejected.NO_MOVE_ORDER" });
      expect(message).toContain(t("network.mobility.rejected.NO_MOVE_ORDER"));
      expect(message).toContain("data-mobility-recovery-run");
      expect(viewOf(overviewBody(false), api, language)).toContain(
        t("network.mobility.move.recover"),
      );
    }
  });
});
