/**
 * الغرض: اختباراتٌ **سلوكيّةٌ** لشاشةِ مَهمّةِ السائقِ (`WR-61` · مراجعةُ المالك): تُركِّبُ
 *   `JobScreen` الحقيقيَّ على Preact في «DOM» أدنى (`apps/miniapp/test/mini-dom.ts`) وتقودُه
 *   بنقرٍ ومفاتيحَ ومؤقّتاتٍ مُزيَّفة — مُهلةُ توستِ النجاحِ (4 ثوانٍ) وإغلاقُه بزرِّه، وتصفيرُه عندَ
 *   تغيُّرِ المَهمّة، وتنظيفُ مؤقّتِه عندَ الإزالة، وتدفّقُ الاستغاثةِ بخطوتَين بكلِّ حالاتِه والتركيز.
 * الحالة: منفَّذٌ فعليّاً — `WR-61`.
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/job
 *
 * ## ما لا يقيسُه عن قصدٍ — (`ح-5`)
 *
 *   ــ **لا مواضعَ ولا تداخلَ مرئيّاً**: «DOM» الأدنى بلا تخطيط؛ موضعُ التوستِ من المحادثةِ
 *      والاستغاثةِ يُقاسُ في متصفّحٍ آليٍّ (`docs/evidence/ui/WR-61-miniapp-fixes-20261130.md`).
 *   ــ **لا شبكةَ**: كلُّ نداءٍ يُحقَنُ في الشاشة، و`fetch` العامُّ مُعطَّلٌ طوالَ الاختبار.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from "bun:test";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { miniAppTranslator } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import {
  installMiniDom,
  type MiniDocument,
  type MiniElement,
  makeEvent,
} from "../../../../test/mini-dom.ts";
import type { SosSurfaceResponse, SosTriggerResponse } from "../../rider/sos/sos-contract.ts";
import { JobScreen, type JobScreenProps, SUCCESS_TOAST_MS } from "./JobScreen.tsx";
import type { ApiDriverJobAction, DriverActiveJobResponse } from "./job-contract.ts";

const t = miniAppTranslator("ar");

function response(
  orderId: string | null,
  action: ApiDriverJobAction = "MARK_ARRIVED",
): DriverActiveJobResponse {
  return {
    ok: true,
    server_time: "2026-11-30T09:00:00.000Z",
    location_broadcast: { reason: null, interval_seconds: null },
    job:
      orderId === null
        ? null
        : {
            order_id: orderId,
            status: action === "COMPLETE_RIDE" ? "in_progress" : "matched",
            service: "transport",
            next_action: action,
            matched_at: "2026-11-30T08:50:00.000Z",
            arrived_at: action === "MARK_ARRIVED" ? null : "2026-11-30T08:55:00.000Z",
            started_at: action === "COMPLETE_RIDE" ? "2026-11-30T08:58:00.000Z" : null,
            pickup: {
              label: "A",
              latitude: 21.5,
              longitude: 39.2,
              navigation_url: "https://maps.example/pickup",
            },
            dropoff: null,
            notes: null,
            rider: { first_name: "R", language_code: null },
            offer_mode: "fixed",
            offer_sar: 20,
          },
  };
}

const NO_NARRATIVE: SosSurfaceResponse = { ok: true, found: false, refusal: "NO_ACTIVE_RIDE" };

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

const ORIGINAL_FETCH = globalThis.fetch;
let dom: { readonly document: MiniDocument; readonly uninstall: () => void };
let root: MiniElement;

/** يُفرِغُ المهامَّ الدقيقةَ داخلَ `act` — تسويةُ الوعودِ المحقونةِ وإعادةُ الرسم. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
}

async function mount(props: Partial<JobScreenProps>): Promise<void> {
  await act(async () => {
    render(
      h(JobScreen, {
        language: "ar",
        readSafetyNarrative: async () => NO_NARRATIVE,
        ...props,
      }),
      root as unknown as Element,
    );
  });
  await settle();
}

async function click(el: MiniElement | null): Promise<void> {
  expect(el).not.toBeNull();
  await act(async () => {
    el?.click();
  });
  await settle();
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

const $ = (sel: string) => root.querySelector(sel);
const toastText = () => $(".djb__toast")?.textContent ?? null;

beforeEach(() => {
  jest.useFakeTimers();
  dom = installMiniDom();
  root = dom.document.createElement("div");
  dom.document.body.appendChild(root);
  // لا شبكةَ: غرفةُ المحادثةِ وما سواها لا يبلغانِ خادماً حقيقيّاً.
  globalThis.fetch = (() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;
});

afterEach(async () => {
  await act(async () => {
    render(null, root as unknown as Element);
  });
  globalThis.fetch = ORIGINAL_FETCH;
  jest.useRealTimers();
  dom.uninstall();
});

describe("توستُ النجاحِ — المهلةُ والإغلاقُ والتنظيف", () => {
  it(`يظهرُ بعدَ «وصلتُ» ويبقى حتّى ${SUCCESS_TOAST_MS}ms ثمَّ يُغلَقُ وحدَه`, async () => {
    let reads = 0;
    await mount({
      readJob: async () => response("o1", "MARK_ARRIVED"),
      refreshJob: async () => {
        reads += 1;
        return response("o1", "START_RIDE");
      },
      arrive: async () => undefined,
    });
    expect(toastText()).toBeNull();
    await click($(".djb__advance"));
    expect(reads).toBe(1);
    expect(toastText()).toBe(t("driver.job.done.MARK_ARRIVED"));
    // التوستُ داخلَ الغرفةِ الملتصقةِ وتحتَ شريطِ المحادثة — لا فوقَها ولا فوقَ الاستغاثة.
    expect($(".djb__chat-dock")?.contains($(".djb__toast"))).toBe(true);
    expect($(".djb__sos--top")?.contains($(".djb__toast"))).toBe(false);

    await advance(SUCCESS_TOAST_MS - 1);
    expect(toastText()).toBe(t("driver.job.done.MARK_ARRIVED"));
    await advance(1);
    expect(toastText()).toBeNull();
  });

  it("زرُّ الإغلاقِ يُغلِقُه فوراً، ولا يعودُ بانقضاءِ المهلة", async () => {
    await mount({
      readJob: async () => response("o1", "MARK_ARRIVED"),
      refreshJob: async () => response("o1", "START_RIDE"),
      arrive: async () => undefined,
    });
    await click($(".djb__advance"));
    const close = $(".ui-toast__close");
    expect(close?.getAttribute("aria-label")).toBe(t("driver.job.toast.dismiss"));
    await click(close);
    expect(toastText()).toBeNull();
    await advance(SUCCESS_TOAST_MS * 2);
    expect(toastText()).toBeNull();
  });

  it("تغيُّرُ المَهمّةِ (`orderId` آخر) يُصفِّرُ نتيجةَ الفعلِ والتوست", async () => {
    let refresh = 0;
    await mount({
      readJob: async () => response("o1", "MARK_ARRIVED"),
      refreshJob: async () => {
        refresh += 1;
        return refresh === 1 ? response("o1", "START_RIDE") : response("o2", "MARK_ARRIVED");
      },
      arrive: async () => undefined,
      start: async () => undefined,
    });
    await click($(".djb__advance"));
    expect(toastText()).toBe(t("driver.job.done.MARK_ARRIVED"));
    // «ابدأ الرحلةَ» تنجحُ، والقراءةُ بعدَها تعيدُ **مَهمّةً أخرى**: لا يُقالُ نجاحُ السابقةِ عليها.
    await click($(".djb__advance"));
    expect(refresh).toBe(2);
    expect($(".djb__advance")?.textContent).toBe(t("driver.job.action.MARK_ARRIVED"));
    expect(toastText()).toBeNull();
    expect($(".djb__error")).toBeNull();
    expect($(".djb__summary")).toBeNull();
    await advance(SUCCESS_TOAST_MS);
    expect(toastText()).toBeNull();
  });

  it("خطأُ فعلِ مَهمّةٍ سابقةٍ لا يبقى على شاشةِ المَهمّةِ الجديدة", async () => {
    let reads = 0;
    await mount({
      readJob: async () => {
        reads += 1;
        return reads === 1 ? response("o1", "MARK_ARRIVED") : response("o2", "MARK_ARRIVED");
      },
      // `JOB_NOT_FOUND` يُعيدُ القراءةَ من القاعدة — وهي تقولُ مَهمّةً أخرى.
      arrive: async () => {
        throw Object.assign(new Error("gone"), { code: "JOB_NOT_FOUND" });
      },
    });
    await click($(".djb__advance"));
    expect(reads).toBe(2);
    expect($(".djb__advance")?.getAttribute("data-nudge")).toContain("job-advance-o2-");
    expect($(".djb__error")).toBeNull();
  });

  it("انتهاءُ المَهمّةِ (`job: null`) يُبقي نتيجةَ «أنهِ الرحلة» وزرَّ الملخّص (ADR 0249)", async () => {
    const completed: string[] = [];
    await mount({
      readJob: async () => response("o1", "COMPLETE_RIDE"),
      refreshJob: async () => response(null),
      complete: async () => undefined,
      onCompleted: (id) => completed.push(id),
    });
    await click($(".djb__advance"));
    expect(completed).toEqual(["o1"]);
    expect($(".djb__done")?.textContent).toBe(t("driver.job.done.COMPLETE_RIDE"));
    await click($(".djb__summary"));
    expect(completed).toEqual(["o1", "o1"]);
  });

  it("إزالةُ الشاشةِ والتوستُ ظاهرٌ تُلغي مؤقّتَه: لا مؤقّتَ معلّقٌ بعدَ الإزالة", async () => {
    await mount({
      readJob: async () => response("o1", "MARK_ARRIVED"),
      refreshJob: async () => response("o1", "START_RIDE"),
      arrive: async () => undefined,
    });
    await click($(".djb__advance"));
    expect(toastText()).not.toBeNull();
    expect(jest.getTimerCount()).toBeGreaterThan(0);
    await act(async () => {
      render(null, root as unknown as Element);
    });
    expect(root.childNodes.length).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe("الاستغاثةُ بخطوتَين — كلُّ الحالاتِ والتركيز (ADR 0324)", () => {
  const ready = { readJob: async () => response("o1", "MARK_ARRIVED") };
  const sosButton = () => $(".djb__sos--top")?.querySelector(".djb__sos-button") ?? null;

  it("اللمسةُ الأولى تُسلِّحُ ولا تُرسِل، والتركيزُ ينتقلُ إلى زرِّ التأكيدِ الموصوفِ بالسؤال", async () => {
    let calls = 0;
    await mount({
      ...ready,
      triggerSos: async () => {
        calls += 1;
        return { ok: true, accepted: true, incidentId: "i1", created: true };
      },
    });
    expect(sosButton()?.textContent).toBe(t("driver.job.sos.label"));
    await click(sosButton());
    expect(calls).toBe(0);
    const group = $(".djb__sos-confirm");
    const question = $(".djb__sos-question");
    expect(question?.textContent).toBe(t("driver.job.sos.confirmQuestion"));
    const qid = question?.getAttribute("id") ?? "";
    expect(qid).not.toBe("");
    const confirm = group?.querySelector(".djb__sos-button") ?? null;
    expect(confirm?.textContent).toBe(t("driver.job.sos.confirmSend"));
    expect(confirm?.getAttribute("aria-describedby")).toBe(qid);
    expect(dom.document.activeElement).toBe(confirm);
    expect($(".djb__sos-cancel")?.textContent).toBe(t("driver.job.sos.confirmCancel"));
  });

  it("لا مهلةَ إلغاءٍ تلقائيّة: يبقى مُسلَّحاً بمرورِ الوقت", async () => {
    await mount(ready);
    await click(sosButton());
    await advance(10 * 60_000);
    expect($(".djb__sos-confirm")).not.toBeNull();
  });

  it("«تراجع» يعيدُ الزرَّ ويعيدُ التركيزَ إليه بلا إرسال", async () => {
    let calls = 0;
    await mount({
      ...ready,
      triggerSos: async () => {
        calls += 1;
        return { ok: true, accepted: true, incidentId: "i1", created: true };
      },
    });
    await click(sosButton());
    await click($(".djb__sos-cancel"));
    expect($(".djb__sos-confirm")).toBeNull();
    expect(sosButton()?.textContent).toBe(t("driver.job.sos.label"));
    expect(dom.document.activeElement).toBe(sosButton());
    expect(calls).toBe(0);
  });

  it("`Escape` على زرِّ التأكيدِ أو «تراجع» تراجعٌ كالزرِّ الظاهر، وغيرُه لا", async () => {
    let calls = 0;
    await mount({
      ...ready,
      triggerSos: async () => {
        calls += 1;
        return { ok: true, accepted: true, incidentId: "i1", created: true };
      },
    });
    for (const target of [".djb__sos-button", ".djb__sos-cancel"]) {
      await click(sosButton());
      const el = $(".djb__sos-confirm")?.querySelector(target) ?? null;
      // مفتاحٌ آخرُ لا يتراجع.
      await act(async () => {
        el?.dispatchEvent(makeEvent("keydown", { key: "Tab" }));
      });
      await settle();
      expect($(".djb__sos-confirm")).not.toBeNull();
      await act(async () => {
        el?.dispatchEvent(makeEvent("keydown", { key: "Escape" }));
      });
      await settle();
      expect($(".djb__sos-confirm")).toBeNull();
      expect(dom.document.activeElement).toBe(sosButton());
    }
    expect(calls).toBe(0);
  });

  it("التأكيدُ يُرسِلُ مرّةً: «جارٍ الإرسال» معطَّلٌ، ثمَّ «أُرسِلَ» معطَّلٌ وسردُ البلاغِ يُعادُ من القاعدة", async () => {
    const pending = deferred<SosTriggerResponse>();
    let calls = 0;
    let narrativeReads = 0;
    await mount({
      ...ready,
      readSafetyNarrative: async () => {
        narrativeReads += 1;
        return NO_NARRATIVE;
      },
      triggerSos: () => {
        calls += 1;
        return pending.promise;
      },
    });
    const before = narrativeReads;
    await click(sosButton());
    await click($(".djb__sos-confirm")?.querySelector(".djb__sos-button") ?? null);
    expect(calls).toBe(1);
    const busy = sosButton();
    expect(busy?.textContent).toBe(t("driver.job.sos.sending"));
    expect(busy?.disabled).toBe(true);
    expect(busy?.getAttribute("aria-busy")).toBe("true");
    await click(busy);
    expect(calls).toBe(1);

    pending.resolve({ ok: true, accepted: true, incidentId: "i1", created: true });
    await settle();
    expect($(".djb__sos-sent")?.textContent).toBe(t("driver.job.sos.sent"));
    expect($(".djb__sos-sent")?.getAttribute("role")).toBe("status");
    expect(sosButton()?.disabled).toBe(true);
    expect(narrativeReads).toBe(before + 1);
    await click(sosButton());
    expect(calls).toBe(1);
  });

  it("بلاغٌ قائمٌ (`created: false`) يُقالُ «بلاغُك الأوّلُ قائمٌ» لا «أُرسِل»", async () => {
    await mount({
      ...ready,
      triggerSos: async () => ({ ok: true, accepted: true, incidentId: "i1", created: false }),
    });
    await click(sosButton());
    await click($(".djb__sos-confirm")?.querySelector(".djb__sos-button") ?? null);
    expect($(".djb__sos-sent")?.textContent).toBe(t("driver.job.sos.alreadyOpen"));
    expect(sosButton()?.disabled).toBe(true);
  });

  it("الرفضُ يُقالُ تنبيهاً ويبقى الزرُّ متاحاً لتسليحٍ جديد", async () => {
    await mount({
      ...ready,
      triggerSos: async () => ({ ok: true, accepted: false, refusal: "CITY_NOT_READY" }),
    });
    await click(sosButton());
    await click($(".djb__sos-confirm")?.querySelector(".djb__sos-button") ?? null);
    expect($(".djb__sos-refusal")?.textContent).toBe(t("driver.job.sos.refused"));
    expect($(".djb__sos-refusal")?.getAttribute("role")).toBe("alert");
    expect(sosButton()?.disabled).toBe(false);
    await click(sosButton());
    expect($(".djb__sos-confirm")).not.toBeNull();
  });

  it("فشلُ الطلبِ يُقالُ تنبيهاً ويبقى الزرُّ متاحاً", async () => {
    await mount({
      ...ready,
      triggerSos: async () => {
        throw Object.assign(new Error("offline"), { code: "NETWORK" });
      },
    });
    await click(sosButton());
    await click($(".djb__sos-confirm")?.querySelector(".djb__sos-button") ?? null);
    expect($(".djb__sos-failed")?.textContent).toBe(t("driver.job.sos.failed"));
    expect($(".djb__sos-failed")?.getAttribute("role")).toBe("alert");
    expect(sosButton()?.disabled).toBe(false);
    expect(sosButton()?.textContent).toBe(t("driver.job.sos.label"));
  });
});
