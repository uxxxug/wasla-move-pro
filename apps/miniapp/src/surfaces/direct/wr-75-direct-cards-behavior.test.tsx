/**
 * الغرض: `WR-75` (ADR 0337) — سلوكُ `DirectThreadCards` مركَّبًا فعلًا (Preact فوقَ `test/mini-dom.ts`):
 *   فشلُ الشبكة ⇒ «إعادة المحاولة» تُرسِلُ **المعرّفَ نفسَه**، وفعلٌ جديدٌ ⇒ معرّفٌ جديد؛ `already` إشعارٌ بلا قراءةٍ تُخفيه؛
 *   `STATE_CHANGED` قراءةٌ صامتة؛ فشلُ القراءةِ بعدَ نجاحٍ يمحو البيانَ القديم؛ `404` ⇒ لا شيء؛ و`refreshKey` قراءةٌ طازجة.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces/direct
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { miniAppTranslator } from "../../../../../packages/shared/i18n/miniapp/core.ts";
import { installMiniDom, type MiniDocument, type MiniElement } from "../../../test/mini-dom.ts";
import { DirectThreadCards } from "./DirectThreadCards.tsx";
import type {
  CardActionInput,
  CardActionResult,
  CardsApi,
  CardsSnapshot,
  CardView,
} from "./direct-cards-api.ts";
import { directCardsLabels } from "./direct-cards-labels.ts";

const t = miniAppTranslator("ar");
const labels = directCardsLabels(t, "rider.favorites.cards");
const THREAD = "33333333-3333-4333-8333-333333333333";
const DAY: CardView = {
  type: "routine_day",
  ref: "11111111-1111-4111-8111-111111111111",
  label: "الذهاب للعمل",
  state: "CHECKIN_OPEN",
  present: null,
  windowStart: "2026-12-03T04:30:00Z",
  windowEnd: "2026-12-03T05:00:00Z",
  actions: ["day.checkin_present", "day.checkin_absent", "day.cancel"],
};
const snap = (cards: readonly CardView[]): CardsSnapshot => ({ role: "rider", cards });

let dom: { readonly document: MiniDocument; readonly uninstall: () => void };
let root: MiniElement;

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
}

async function mount(api: CardsApi, refreshKey = 0): Promise<void> {
  await act(async () => {
    render(
      h(DirectThreadCards, { threadId: THREAD, labels, language: "ar", refreshKey, api }),
      root as unknown as Element,
    );
  });
  await settle();
}

const buttons = () => root.querySelectorAll("button");
const button = (text: string) => buttons().find((b) => b.textContent === text) ?? null;
async function click(text: string): Promise<void> {
  const el = button(text);
  expect(el).not.toBeNull();
  await act(async () => {
    el?.click();
  });
  await settle();
}

beforeEach(() => {
  dom = installMiniDom();
  root = dom.document.createElement("div");
  dom.document.body.appendChild(root);
});

afterEach(async () => {
  await act(async () => {
    render(null, root as unknown as Element);
  });
  dom.uninstall();
});

/** منفذٌ مسجَّل: قراءاتٌ متتابعةٌ ونتائجُ أفعالٍ متتابعة. */
function scripted(
  reads: (CardsSnapshot | null | Error)[],
  acts: (CardActionResult | Error)[] = [],
): CardsApi & { readonly sent: CardActionInput[]; readCount: () => number } {
  const sent: CardActionInput[] = [];
  let r = 0;
  return {
    sent,
    readCount: () => r,
    read: async () => {
      const next = reads[Math.min(r, reads.length - 1)];
      r += 1;
      if (next instanceof Error) throw next;
      return next ?? null;
    },
    act: async (_thread, input) => {
      sent.push(input);
      const next = acts.shift();
      if (next === undefined || next instanceof Error) throw next ?? new Error("network");
      return next;
    },
  };
}

describe("WR-75 — سلوكُ البطاقاتِ مركَّبة", () => {
  it("فشلُ الشبكة ⇒ «إعادة المحاولة» بالمعرّفِ نفسِه، ثمَّ فعلٌ جديدٌ بمعرّفٍ جديد", async () => {
    const api = scripted([snap([DAY])], [new Error("network"), { kind: "done" }, { kind: "done" }]);
    await mount(api);
    await click(labels.actions.present);
    expect(root.textContent).toContain(labels.actionFailed);
    await click(labels.retry);
    expect(api.sent.length).toBe(2);
    expect(api.sent[1]).toEqual(api.sent[0] as CardActionInput);
    expect(api.sent[0]?.clientActionId).toMatch(/^[0-9a-f]{24}$/);
    expect(root.textContent).not.toContain(labels.actionFailed);
    await click(labels.actions.absent);
    expect(api.sent[2]?.clientActionId).not.toBe(api.sent[0]?.clientActionId);
    expect(api.sent[0]?.expectedState).toBe("CHECKIN_OPEN");
  });

  it("`already` ⇒ إشعارٌ هادئٌ ثمَّ قراءةٌ طازجة؛ `STATE_CHANGED` ⇒ قراءةٌ صامتةٌ بلا إشعار", async () => {
    const api = scripted([snap([DAY])], [{ kind: "already" }, { kind: "state_changed" }]);
    await mount(api);
    await click(labels.actions.present);
    expect(root.textContent).toContain(labels.already);
    expect(api.readCount()).toBe(2);
    await click(labels.actions.present);
    expect(root.textContent).not.toContain(labels.already);
    expect(root.textContent).not.toContain(labels.rejected);
    expect(api.readCount()).toBe(3);
  });

  it("رفض ⇒ نصُّ الرفضِ بلا «إعادة المحاولة»", async () => {
    const api = scripted([snap([DAY])], [{ kind: "rejected", code: "ACTION_NOT_ALLOWED" }]);
    await mount(api);
    await click(labels.actions.present);
    expect(root.textContent).toContain(labels.rejected);
    expect(button(labels.retry)).toBeNull();
  });

  it("فشلُ القراءةِ بعدَ نجاحٍ يمحو البيانَ القديم، و`refreshKey` يقرأُ من جديد", async () => {
    const api = scripted([snap([DAY]), new Error("down"), snap([DAY])]);
    await mount(api, 0);
    expect(root.textContent).toContain(DAY.label);
    await mount(api, 1);
    expect(root.textContent).not.toContain(DAY.label);
    expect(root.textContent).toContain(labels.failed);
    await click(labels.retry);
    expect(root.textContent).toContain(DAY.label);
  });

  it("`404` (الرايةُ مطفأة) ⇒ لا شيءَ يُرسَم؛ والاختفاءُ بعدَ ظهورٍ بلا أثر", async () => {
    const api = scripted([null]);
    await mount(api);
    expect(root.textContent).toBe("");
    const later = scripted([snap([DAY]), null]);
    await mount(later, 0);
    expect(root.textContent).toContain(DAY.label);
    await mount(later, 1);
    expect(root.textContent).toBe("");
  });

  it("الإلغاءُ يفتحُ حقلَ سببٍ (≤140) ولا يُرسِلُ شيئًا قبلَه", async () => {
    const api = scripted([snap([DAY])], [{ kind: "done" }]);
    await mount(api);
    await click(labels.actions.cancel);
    expect(api.sent.length).toBe(0);
    const input = root.querySelector(".dcc__input");
    expect(input?.getAttribute("maxlength") ?? input?.getAttribute("maxLength")).toBe("140");
  });
});
