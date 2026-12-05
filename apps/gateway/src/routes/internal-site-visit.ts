/**
 * الغرض: `WR-58` (ADR 0320) — `POST /internal/site-visit`: نسخةُ طلبِ صفحةٍ يبعثُها خادمُ صفحاتِ
 *   التطبيقِ المصغَّرِ (`mirror` في nginx) لكلِّ زيارةٍ، فيُعَدُّ زائرُ الموقعِ ولو لم يدخلْ بوتاً.
 * الحالة: منفّذ فعلياً — 2026-11-22.
 * ينتمي إلى: apps/gateway/src/routes
 *
 * ## لماذا بلا سرٍّ
 *
 * `/internal/*` محجوبٌ في الواجهةِ العامّةِ (`public_front` في HAProxy) فلا يبلغُه إلّا من على
 * الشبكةِ الداخليّة، والمسارُ لا يقرأُ شيئاً ولا يكشفُ شيئاً: أسوأُ ما يفعلُه طالبٌ داخليٌّ عابثٌ
 * أن يزيدَ عدّاً، وحدُّ العنوانِ يُقيِّدُه. والجوابُ `204` فوراً والتسجيلُ بعدَه — نسخةُ المرآةِ
 * لا تؤخِّرُ الصفحةَ الأصليّةَ أصلاً، والمهلةُ عندَ nginx ثانيةٌ واحدة.
 *
 * ## المكان (`WR-59`، ADR 0321)
 *
 * `CF-IPCountry` و`CF-IPCity` تضبطُهما حافّةُ Cloudflare وتطمسُ ما يرسلُه العميل، وتنقلُهما مرآةُ
 * nginx. يُعَدّانِ عدّاً مُجمَّعاً للدولةِ والمدينةِ ولا يُربَطانِ بزائر.
 */

import { Hono } from "hono";
import {
  isAutomatedAgent,
  isPageNavigation,
  siteChannelOf,
  siteVisitorIdentity,
  type VisitCounterStore,
  type VisitPlace,
  visitPlaceOf,
} from "../../../../packages/application/visits/visitor-counts.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { clientAddress } from "../rate-limit/guard.ts";

export interface InternalSiteVisitDependencies {
  readonly store: VisitCounterStore;
  readonly perAddress?: RateLimiter;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
}

/** يقرّرُ ويسجّلُ — مفصولٌ عن المسارِ ليُختبَرَ وليُعيدَ أداةُ الاستيرادِ استعمالَه. */
export async function recordSiteVisit(
  store: VisitCounterStore,
  input: {
    readonly path: string;
    readonly forwardedFor: string | undefined;
    readonly agent: string | undefined;
    readonly fetchDest: string | undefined;
    readonly at?: Date;
    /** من ترويساتِ الحافّة؛ غائبٌ في الاستيرادِ من السجلّ (لا مكانَ فيه). */
    readonly place?: VisitPlace;
  },
): Promise<"recorded" | "skipped" | "failed"> {
  const channel = siteChannelOf(input.path);
  if (channel === null) return "skipped";
  if (isAutomatedAgent(input.agent)) return "skipped";
  if (!isPageNavigation(input.fetchDest)) return "skipped";
  const address = clientAddress(input.forwardedFor);
  // بلا `X-Forwarded-For` فالطلبُ لم يمرَّ بالحافّةِ — فحصُ صحّةٍ داخليٌّ لا زائر.
  if (address === "unknown") return "skipped";
  const ok = await store.record(
    channel,
    siteVisitorIdentity(address, input.agent ?? ""),
    input.at,
    input.place,
  );
  return ok ? "recorded" : "failed";
}

export function createInternalSiteVisitRoutes(deps: InternalSiteVisitDependencies) {
  const app = new Hono();

  app.post("/internal/site-visit", async (c) => {
    const forwardedFor = c.req.header("x-forwarded-for");
    if (deps.perAddress !== undefined) {
      const decision = await deps.perAddress.hit(`site-visit:${clientAddress(forwardedFor)}`);
      if (!decision.allowed) return c.body(null, 204);
    }
    const input = {
      path: c.req.header("x-visit-path") ?? "",
      forwardedFor,
      agent: c.req.header("user-agent"),
      fetchDest: c.req.header("sec-fetch-dest"),
      place: visitPlaceOf(c.req.header("cf-ipcountry"), c.req.header("cf-ipcity")),
    };
    void recordSiteVisit(deps.store, input)
      .then((outcome) => {
        if (outcome === "failed") deps.log?.("site_visit.record_failed", {});
      })
      .catch(() => deps.log?.("site_visit.record_failed", {}));
    return c.body(null, 204);
  });

  return app;
}
