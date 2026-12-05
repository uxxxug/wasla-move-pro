/**
 * الغرض: `WR-75` (ADR 0337) — رسمُ البطاقاتِ التنفيذيّة في الغرفةِ المباشرة:
 *   كلُّ حالة (تحميل · نجاح · `already` · رفض · فشلُ شبكة · `404` ⇒ لا شيء · فشلُ القراءة ⇒ لا بيانَ قديم)،
 *   والأفعالُ لكلِّ دور، وبطاقةُ البديلِ لا تصلُ السائق، والنصوصُ في ar/en/ur.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces/direct
 *
 * حدٌّ معلَن: لا بيئةَ DOM في المستودع؛ يُرسَمُ `DirectThreadCardsView` (الرسمُ الصافي) بـ`renderToStaticMarkup`،
 * ويُقاسُ توصيلُ «إعادة المحاولة بالمعرّفِ نفسِه» نصًّا هنا وسلوكًا في فحصِ Playwright الآليّ (`docs/evidence/ui/`).
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import ar from "../../../../../packages/shared/i18n/miniapp/ar.json";
import en from "../../../../../packages/shared/i18n/miniapp/en.json";
import ur from "../../../../../packages/shared/i18n/miniapp/ur.json";
import {
  DirectThreadCardsView,
  type DirectThreadCardsViewProps,
  type ViewState,
} from "./DirectThreadCards.tsx";
import type { CardView } from "./direct-cards-api.ts";
import { parseCards } from "./direct-cards-api.ts";
import { directCardsLabels } from "./direct-cards-labels.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const DICTS = { ar, en, ur } as const;
const t = (lang: keyof typeof DICTS) => (key: string) =>
  (DICTS[lang] as Record<string, string>)[key] ?? `!!${key}`;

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
const ORDER: CardView = {
  type: "move_order",
  source: "order",
  ref: "22222222-2222-4222-8222-222222222222",
  label: null,
  order: { orderId: "22222222-2222-4222-8222-222222222222", status: "matched" },
  actions: [],
};

function render(
  view: ViewState,
  extra: Partial<DirectThreadCardsViewProps> = {},
  lang: keyof typeof DICTS = "ar",
  prefix: "rider.favorites.cards" | "driver.clients.cards" = "rider.favorites.cards",
) {
  const noop = () => {};
  return renderToStaticMarkup(
    <DirectThreadCardsView
      view={view}
      labels={directCardsLabels(t(lang), prefix)}
      language={lang}
      busy={null}
      notice={null}
      draft={null}
      choose={null}
      onOpenOrder={noop}
      onRetryRead={noop}
      onRetryAction={noop}
      onDraft={noop}
      onStart={noop}
      {...extra}
    />,
  );
}

const ready = (cards: readonly CardView[], role: "rider" | "driver" = "rider"): ViewState => ({
  kind: "ready",
  snapshot: { role, cards },
});

describe("WR-75 — حالاتُ الرسم", () => {
  it("التحميل: نصُّ التحميلِ وحدَه مع aria-busy، بلا بطاقة", () => {
    const html = render({ kind: "loading" });
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain(ar["rider.favorites.cards.loading"]);
    expect(html).not.toContain("dcc__card");
  });

  it("`404` (الرايةُ مطفأة أو الغرفةُ غائبة) ⇒ لا شيءَ يُرسَم", () => {
    expect(render({ kind: "none" })).toBe("");
    expect(render(ready([]))).toBe("");
  });

  it("فشلُ القراءة ⇒ خطأٌ وزرُّ إعادة، ولا بيانَ قديمًا", () => {
    const html = render({ kind: "failed" });
    expect(html).toContain('role="alert"');
    expect(html).toContain(ar["rider.favorites.cards.retry"]);
    expect(html).not.toContain("dcc__card");
    expect(html).not.toContain(DAY.label);
  });

  it("النجاح: بطاقةُ اليومِ بأفعالِ المالكِ ونافذتِها، وبطاقةُ الطلبِ بحالتِه وزرِّ «فتح الطلب» وحدَه", () => {
    const html = render(ready([DAY, ORDER]));
    expect(html).toContain(DAY.label);
    for (const key of ["action.present", "action.absent", "action.cancel", "action.openOrder"]) {
      expect(html).toContain(
        (ar as Record<string, string>)[`rider.favorites.cards.${key}`] ?? "!!",
      );
    }
    expect(html).toContain(ar["rider.favorites.cards.orderStatus.matched"]);
    expect(html).not.toContain(`>${ar["rider.favorites.cards.action.confirm"]}</button>`);
    expect((html.match(/dcc__card/g) ?? []).length).toBe(2);
  });

  it("السائق: تأكيدٌ واعتذارٌ فقط، ولا «إكمال» ولا ربط", () => {
    const driverDay: CardView = { ...DAY, actions: ["day.confirm", "day.apologize"] };
    const html = render(ready([driverDay], "driver"), {}, "ar", "driver.clients.cards");
    expect(html).toContain(ar["driver.clients.cards.action.confirm"]);
    expect(html).toContain(ar["driver.clients.cards.action.apologize"]);
    expect(html).not.toContain(`>${ar["driver.clients.cards.action.present"]}</button>`);
    expect(html).not.toContain(`>${ar["driver.clients.cards.action.link"]}`);
  });

  it("`already` ورفضٌ وفشلُ شبكة: إشعارٌ لكلٍّ، والشبكةُ وحدَها تعرضُ «إعادة المحاولة»", () => {
    const already = render(ready([DAY]), { notice: "already" });
    expect(already).toContain(ar["rider.favorites.cards.already"]);
    const rejected = render(ready([DAY]), { notice: "rejected" });
    expect(rejected).toContain(ar["rider.favorites.cards.rejected"]);
    expect(rejected).not.toContain(ar["rider.favorites.cards.retry"]);
    const network = render(ready([DAY]), { notice: "network" });
    expect(network).toContain(ar["rider.favorites.cards.actionFailed"]);
    expect(network).toContain(ar["rider.favorites.cards.retry"]);
  });

  it("أثناءَ التنفيذ: الأزرارُ معطّلةٌ (لا نقرٌ مزدوج)", () => {
    const html = render(ready([DAY]), { busy: DAY.ref });
    expect(html).toContain('aria-busy="true"');
    expect((html.match(/ disabled[ >]/g) ?? []).length).toBe(DAY.actions.length);
  });

  it("نموذجُ السبب: سقفُ 140 حرفًا، والإرسالُ معطّلٌ وهو فارغ", () => {
    const html = render(ready([DAY]), { draft: { ref: DAY.ref, action: "day.cancel", text: "" } });
    expect(html).toContain('maxlength="140"');
    expect(html).toMatch(/type="submit" disabled/);
  });

  it("اختيارُ البديل: المرشّحونَ بحالاتِهم", () => {
    const handoff: CardView = {
      type: "move_order",
      source: "handoff",
      ref: DAY.ref,
      label: DAY.label,
      order: null,
      actions: ["day.recover_move_order"],
    };
    const html = render(ready([handoff]), {
      choose: { ref: DAY.ref, candidates: [{ orderId: "o1", status: "searching" }] },
    });
    expect(html).toContain(ar["rider.favorites.cards.chooseTitle"]);
    expect(html).toContain(ar["rider.favorites.cards.orderStatus.searching"]);
  });
});

describe("WR-75 — بطاقةُ البديلِ لا تصلُ السائق ولو أرسلَها الخادمُ خطأً", () => {
  it("parseCards يُسقطُ `source: handoff` لدورِ السائق", () => {
    const raw = {
      role: "driver",
      cards: [
        {
          type: "move_order",
          source: "handoff",
          ref: DAY.ref,
          label: "x",
          order: null,
          actions: [],
        },
      ],
    };
    expect(parseCards(raw)?.cards.length).toBe(0);
    expect(parseCards({ ...raw, role: "rider" })?.cards.length).toBe(1);
  });

  it("يُسقِطُ بطاقةً غريبةً وفعلًا لا يعرفُه، ودورًا غيرَ معروف", () => {
    const day = { ...DAY };
    const parsed = parseCards({
      role: "driver",
      cards: [day, { ...day, actions: ["day.complete"] }, { type: "delivery", ref: DAY.ref }],
    });
    expect(parsed?.cards.map((c) => c.type)).toEqual(["routine_day"]);
    expect(parseCards({ role: "admin", cards: [] })).toBeNull();
  });
});

describe("WR-75 — ar/en/ur: كلُّ نصٍّ موجودٌ في البادئتين", () => {
  for (const lang of ["ar", "en", "ur"] as const) {
    for (const prefix of ["rider.favorites.cards", "driver.clients.cards"] as const) {
      it(`${lang} · ${prefix}`, () => {
        const html = render(ready([DAY, ORDER]), { notice: "network" }, lang, prefix);
        expect(html).not.toContain("!!");
        expect(render({ kind: "failed" }, {}, lang, prefix)).not.toContain("!!");
      });
    }
  }
});

describe("WR-75 — التوصيل", () => {
  it("إعادةُ المحاولة تُعيدُ الإدخالَ نفسَه (بمعرّفِه)، ومعرّفٌ جديدٌ لكلِّ فعلٍ جديد فقط", () => {
    const src = read("./DirectThreadCards.tsx");
    expect(src).toContain("pendingRetry.current = input;");
    expect(src).toContain("if (again !== null) void run(again);");
    expect((src.match(/newClientActionId\(\)/g) ?? []).length).toBe(1);
  });

  it("فشلُ القراءة يمحو البيانَ القديم، و`refreshKey` (إشارةُ `cards:changed`) قراءةٌ طازجة", () => {
    const src = read("./DirectThreadCards.tsx");
    expect(src).toContain('setView({ kind: "failed" });');
    expect(src).toContain("}, [load, refreshKey]);");
    const panel = read("./DirectThreadPanel.tsx");
    expect(panel).toContain("onCardsChanged");
  });
});
