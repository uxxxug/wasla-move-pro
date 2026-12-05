/**
 * الغرض: عدّاداتُ قمعِ حملاتِ الشركاءِ (`WR-47`) في Redis القائمِ (المجلّدُ الدائمُ `wasla_redisdata`)
 *   لا في جدولٍ: حدثٌ قبلَ التسجيلِ لا مدينةَ له، والقاعدةُ 0.4 (`city_id not null`) لا تُستثنى بتعليق.
 *   عدٌّ مجمَّعٌ بلا صفوفٍ لأفرادٍ: مجموعٌ لكلِّ (منصّةٍ، حملةٍ، مرحلةٍ)، وآخرُ لكلِّ يومٍ، وتقديرُ
 *   زوّارٍ فريدينَ (HyperLogLog) من بصمةٍ يوميّةٍ متبدّلةٍ — فلا هويّةَ تُخزَّنُ ولا تُستعادُ.
 * الحالة: منفّذ فعلياً — البند `WR-47` (`ADR 0310`).
 * ينتمي إلى: packages/infrastructure/referral
 *
 * القراءةُ للمالكِ: `HGETALL waslah:pcamp:v1:totals` (والأيّامُ `waslah:pcamp:v1:day:<YYYY-MM-DD>`).
 * الفشلُ يُعادُ `false` ولا يُرمى: التتبّعُ لا يُسقِطُ رحلةَ زائرٍ.
 */

import type {
  PartnerCampaignEvent,
  PartnerCampaignStage,
  PartnerCampaignStore,
} from "../../application/referral/partner-campaign.ts";
import { riyadhDayOf } from "../../application/referral/partner-campaign.ts";
import type { RedisClient } from "../redis/upstash.ts";

/** بادئةٌ مستقلّةٌ عن الحدودِ والجلساتِ فلا يمحوها مسحُ أحدِهما. */
export const PARTNER_CAMPAIGN_PREFIX = "waslah:pcamp:v1";

/** حقلُ العدّادِ: `<منصّة>|<حملة أو ->|<مرحلة>`. */
export function partnerCampaignField(event: PartnerCampaignEvent): string {
  return `${event.source}|${event.campaign ?? "-"}|${event.stage}`;
}

export interface PartnerCampaignFunnelRow {
  readonly source: string;
  readonly campaign: string;
  readonly stage: PartnerCampaignStage;
  readonly events: number;
  /** تقديرُ «زائرٍ-يومٍ» فريدٍ (HyperLogLog) — `null` للمراحلِ الخادميّةِ بلا بصمةٍ. */
  readonly uniqueVisitorDays: number | null;
}

export interface PartnerCampaignCounterStore extends PartnerCampaignStore {
  funnel(): Promise<readonly PartnerCampaignFunnelRow[] | null>;
}

function rowsFrom(
  totals: ReadonlyMap<string, number>,
  uniques: ReadonlyMap<string, number>,
): PartnerCampaignFunnelRow[] {
  return [...totals.entries()]
    .map(([field, events]) => {
      const [source = "", campaign = "-", stage = ""] = field.split("|");
      return {
        source,
        campaign,
        stage: stage as PartnerCampaignStage,
        events,
        uniqueVisitorDays: uniques.get(field) ?? null,
      };
    })
    .sort((a, b) => (a.source + a.stage).localeCompare(b.source + b.stage));
}

export function createRedisPartnerCampaignStore(
  redis: RedisClient,
  now: () => Date = () => new Date(),
): PartnerCampaignCounterStore {
  return {
    record: async (event) => {
      const field = partnerCampaignField(event);
      const day = riyadhDayOf(now());
      const totals = await redis.command([
        "HINCRBY",
        `${PARTNER_CAMPAIGN_PREFIX}:totals`,
        field,
        1,
      ]);
      if (!totals.ok) return false;
      await redis.command(["HINCRBY", `${PARTNER_CAMPAIGN_PREFIX}:day:${day}`, field, 1]);
      if (event.visitorHash !== null) {
        await redis.command(["PFADD", `${PARTNER_CAMPAIGN_PREFIX}:u:${field}`, event.visitorHash]);
      }
      return true;
    },
    funnel: async () => {
      const raw = await redis.command(["HGETALL", `${PARTNER_CAMPAIGN_PREFIX}:totals`]);
      if (!raw.ok) return null;
      const totals = new Map<string, number>();
      const flat = Array.isArray(raw.value) ? (raw.value as unknown[]) : [];
      for (let i = 0; i + 1 < flat.length; i += 2) {
        totals.set(String(flat[i]), Number(flat[i + 1]) || 0);
      }
      const uniques = new Map<string, number>();
      for (const field of totals.keys()) {
        const count = await redis.command(["PFCOUNT", `${PARTNER_CAMPAIGN_PREFIX}:u:${field}`]);
        const value = count.ok ? Number(count.value) : 0;
        if (value > 0) uniques.set(field, value);
      }
      return rowsFrom(totals, uniques);
    },
  };
}

/** بديلُ الذاكرةِ حينَ لا Redis (التطويرُ والاختبار) — نفسُ العقدِ. */
export function createMemoryPartnerCampaignStore(): PartnerCampaignCounterStore {
  const totals = new Map<string, number>();
  const visitors = new Map<string, Set<string>>();
  return {
    record: async (event) => {
      const field = partnerCampaignField(event);
      totals.set(field, (totals.get(field) ?? 0) + 1);
      if (event.visitorHash !== null) {
        const set = visitors.get(field) ?? new Set<string>();
        set.add(event.visitorHash);
        visitors.set(field, set);
      }
      return true;
    },
    funnel: async () =>
      rowsFrom(totals, new Map([...visitors.entries()].map(([field, set]) => [field, set.size]))),
  };
}
