/**
 * الغرض: منفذُ منظومةِ الإحالاتِ — نداءُ دوالِّ القاعدةِ الذرّيّةِ وحدَها
 *   (`20261110120100_referral_functions.sql`) عبر `Sql`، بلا منطقٍ يحاكيها في
 *   TypeScript. كلُّ قيمةٍ تجاريّةٍ (نصابٌ، مبلغٌ، أجلُ صرفٍ) تُقرأُ من
 *   `platform_settings` داخلَ الدوالِّ لا هنا (القاعدة 0.3).
 * الحالة: منفّذ فعلياً — مُختبَرٌ وظيفيّاً على قاعدةِ الاختبارِ المحليّةِ
 *   (`docs/evidence/referral/rpc-functional-tests-20261110.txt`).
 * ينتمي إلى: packages/infrastructure/referral
 */

import type {
  BindOutcome,
  CommissionStatus,
  DriverMarketerProvision,
  IndependentMarketerRegistration,
  IndependentRegistrationFailure,
  MarketerReferralItem,
  MarketerSummary,
  RecruitItem,
  RecruitmentPanel,
  ReferralChannel,
  ReferralKind,
  ReferralStore,
  ResolvedReferralCode,
} from "../../application/referral/ports.ts";
import { isValidReferralCode } from "../../application/referral/referral-links.ts";
import type { Result } from "../../shared/result/index.ts";
import { err, ok } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";

const TELEGRAM_ID_PATTERN = /^[0-9]{1,19}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RawJsonb = Record<string, unknown>;

interface RawLedger {
  readonly pending?: unknown;
  readonly under_review?: unknown;
  readonly approved?: unknown;
  readonly paid?: unknown;
  readonly reversed?: unknown;
  readonly rejected?: unknown;
  readonly currency?: unknown;
}

interface RawBreakdown {
  readonly total?: unknown;
  readonly qualified?: unknown;
  readonly in_progress?: unknown;
  readonly no_completed_orders?: unknown;
  readonly paid_subscribers?: unknown;
}

const asNumber = (value: unknown): number => {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const asString = (value: unknown): string => (typeof value === "string" ? value : "");

function breakdownFrom(raw: RawBreakdown | undefined): {
  total: number;
  qualified: number;
  inProgress: number;
  noCompletedOrders: number;
  paidSubscribers?: number;
} {
  return {
    total: asNumber(raw?.total),
    qualified: asNumber(raw?.qualified),
    inProgress: asNumber(raw?.in_progress),
    noCompletedOrders: asNumber(raw?.no_completed_orders),
    ...(raw?.paid_subscribers === undefined
      ? {}
      : { paidSubscribers: asNumber(raw.paid_subscribers) }),
  };
}

/** `jsonb` قد يُعادُ كنصٍّ من بعض المحرّكات — يُقبَلُ الوجهانِ. */
async function callRpc(
  sql: Sql,
  statement: string,
  params: readonly (string | number | null)[],
): Promise<RawJsonb | null> {
  const rows = await sql.unsafe<{ readonly result: unknown }[]>(statement, [...params]);
  const result = rows[0]?.result;
  if (result === null || result === undefined) return null;
  if (typeof result === "string") {
    try {
      return JSON.parse(result) as RawJsonb;
    } catch {
      return null;
    }
  }
  return typeof result === "object" && result !== null ? (result as RawJsonb) : null;
}

export function createReferralStore(sql: Sql): ReferralStore {
  return {
    resolveCode: async (code) => {
      if (!isValidReferralCode(code)) return ok(null);
      let result: RawJsonb | null;
      try {
        result = await callRpc(sql, "select referral_resolve_code($1::text) as result", [code]);
      } catch {
        return err("STORE_ERROR");
      }
      if (result === null || result.ok !== true) {
        const error = asString(result?.error);
        if (error === "CODE_NOT_FOUND" || error === "MARKETER_SUSPENDED") return err(error);
        return err("STORE_ERROR");
      }
      const resolved: ResolvedReferralCode = {
        ok: true,
        code: asString(result.code),
        cityId: asString(result.city_id),
        marketerId: asString(result.marketer_id),
        kind: result.kind === "driver" ? "driver" : "independent",
        displayName: asString(result.display_name),
      };
      return ok(resolved);
    },

    recordVisit: async (input) => {
      try {
        await callRpc(
          sql,
          `select referral_record_visit(
             $1::text, $2::referral_channel, $3::text, $4::text, $5::bigint, $6::text
           ) as result`,
          [
            input.code,
            input.channel,
            input.target,
            input.visitorHash,
            input.telegramId !== null && TELEGRAM_ID_PATTERN.test(input.telegramId)
              ? input.telegramId
              : null,
            input.campaignKey,
          ],
        );
        return ok(true);
      } catch {
        return err("STORE_ERROR");
      }
    },

    recordStart: async (input) => {
      let result: RawJsonb | null;
      try {
        result = await callRpc(
          sql,
          `select referral_record_start($1::bigint, $2::text, $3::referral_channel, $4::text) as result`,
          [input.telegramId, input.code, input.channel, input.campaignKey],
        );
      } catch {
        return err("STORE_ERROR");
      }
      if (result === null) return err("STORE_ERROR");
      if (result.ok === true) return ok(true);
      const error = asString(result.error);
      if (error === "CODE_NOT_FOUND" || error === "MARKETER_SUSPENDED") return err(error);
      return err("STORE_ERROR");
    },

    bindUser: async (input) => {
      let result: RawJsonb | null;
      try {
        // المعرفُ الجانبيُّ للمستخدمِ يُقرأُ منَ القاعدةِ لا منَ الطلبِ: التسجيلُ
        // نفسُهُ كتبَهُ فورَ قبلِها، والنداءُ يتحقّقُ من تطابقِ المعرّفَينِ.
        result = await callRpc(
          sql,
          `select referral_bind_user(
             $1::bigint,
             (select id from users where telegram_id = $1::bigint limit 1),
             $2::text, $3::referral_channel, $4::text
           ) as result`,
          [input.telegramId, input.kind, input.source, input.campaignKey],
        );
      } catch {
        return err("STORE_ERROR");
      }
      if (result === null) return err("STORE_ERROR");
      if (result.ok !== true) {
        const error = asString(result.error);
        if (error === "USER_NOT_FOUND" || error === "KIND_INVALID") return err(error);
        return err("STORE_ERROR");
      }
      if (result.bound === true) {
        const outcome: BindOutcome = {
          bound: true,
          marketerId: asString(result.marketer_id),
          code: asString(result.code),
        };
        return ok(outcome);
      }
      const reason = asString(result.reason);
      const skipped:
        | "ALREADY_ATTRIBUTED"
        | "SELF_REFERRAL"
        | "NO_PENDING_REFERRAL"
        | "CODE_NO_LONGER_VALID" =
        reason === "ALREADY_ATTRIBUTED" ||
        reason === "SELF_REFERRAL" ||
        reason === "NO_PENDING_REFERRAL" ||
        reason === "CODE_NO_LONGER_VALID"
          ? reason
          : "NO_PENDING_REFERRAL";
      return ok({ bound: false, reason: skipped });
    },

    ensureDriverMarketer: async (driverId) => {
      if (!UUID_PATTERN.test(driverId)) return err("DRIVER_NOT_FOUND");
      let result: RawJsonb | null;
      try {
        result = await callRpc(sql, "select referral_ensure_driver_marketer($1::uuid) as result", [
          driverId,
        ]);
      } catch {
        return err("STORE_ERROR");
      }
      if (result === null) return err("STORE_ERROR");
      if (result.ok !== true) {
        const error = asString(result.error);
        if (error === "DRIVER_NOT_FOUND" || error === "USER_NOT_FOUND") return err(error);
        return err("STORE_ERROR");
      }
      const provision: DriverMarketerProvision = {
        ok: true,
        created: result.created === true,
        marketerId: asString(result.marketer_id),
        code: typeof result.code === "string" && result.code !== "" ? result.code : null,
      };
      return ok(provision);
    },

    ensureDriverMarketerByTelegram: async (telegramId) => {
      if (!TELEGRAM_ID_PATTERN.test(telegramId)) return ok(null);
      let result: RawJsonb | null;
      try {
        result = await callRpc(
          sql,
          `select referral_ensure_driver_marketer(
             (select d.id from drivers d join users u on u.id = d.user_id
               where u.telegram_id = $1::bigint
               order by d.created_at limit 1)
           ) as result`,
          [telegramId],
        );
      } catch {
        return err("STORE_ERROR");
      }
      if (result === null) return err("STORE_ERROR");
      // لا سائقَ على هذهِ الهويّةِ: ليست خطأً — مسارُ المستقلِّ مسارٌ آخر.
      if (result.ok !== true && asString(result.error) === "DRIVER_NOT_FOUND") {
        return ok(null);
      }
      if (result.ok !== true) return err("STORE_ERROR");
      return ok({
        ok: true,
        created: result.created === true,
        marketerId: asString(result.marketer_id),
        code: typeof result.code === "string" && result.code !== "" ? result.code : null,
      });
    },

    recordCompletedOrder: async (orderId) => {
      if (!UUID_PATTERN.test(orderId)) return err("ORDER_NOT_FOUND");
      let result: RawJsonb | null;
      try {
        result = await callRpc(sql, "select referral_record_completed_order($1::uuid) as result", [
          orderId,
        ]);
      } catch {
        return err("STORE_ERROR");
      }
      if (result === null) return err("STORE_ERROR");
      if (result.ok !== true) {
        const error = asString(result.error);
        if (error === "ORDER_NOT_FOUND" || error === "ORDER_NOT_COMPLETED") return err(error);
        return err("STORE_ERROR");
      }
      const results = Array.isArray(result.results) ? (result.results as readonly unknown[]) : [];
      return ok(results);
    },

    marketerSummary: async (telegramId) => {
      if (!TELEGRAM_ID_PATTERN.test(telegramId)) return err("STORE_ERROR");
      let result: RawJsonb | null;
      try {
        result = await callRpc(
          sql,
          // `WR-46`: الدالّةُ لا تُعيدُ نوعَ المسوّقِ، فكانَ كلُّ شريكٍ سائقٍ يُعرَضُ «مستقلّاً»
          // (مدّةُ صرفِ المستقلِّ لا مدّةُ السائقِ وبلا خيارِ الاشتراكات). يُضافُ النوعُ من الصفِّ
          // نفسِه هنا بلا تغييرِ الدالّةِ — والغيابُ يبقى ملخّصاً فارغاً كما كان.
          `select referral_marketer_summary(x.id) || jsonb_build_object('kind', m.kind) as result
             from (select (select id from referral_marketers
                            where telegram_id = $1::bigint limit 1) as id) x
             left join referral_marketers m on m.id = x.id`,
          [telegramId],
        );
      } catch {
        return err("STORE_ERROR");
      }
      if (result === null || result.ok !== true) return err("STORE_ERROR");
      // لا سجلَّ تسويقيَّ على هذه الهويّةِ: الدالّةُ تُعيدُ ملخّصاً فارغاً بلا كودٍ.
      if (asString(result.code) === "") return ok(null);
      const rawVisits = (result.visits ?? {}) as RawBreakdown & {
        readonly unique_visitors?: unknown;
        readonly without_registration?: unknown;
      };
      const ledger = (result.ledger ?? {}) as RawLedger;
      const summary: MarketerSummary = {
        ok: true,
        code: asString(result.code),
        marketerKind: result.kind === "driver" ? "driver" : "independent",
        visits: {
          total: asNumber(rawVisits.total),
          uniqueVisitors: asNumber(rawVisits.unique_visitors),
          withoutRegistration: asNumber(rawVisits.without_registration),
        },
        registrations: asNumber(result.registrations),
        drivers: breakdownFrom(result.drivers as RawBreakdown | undefined),
        customers: breakdownFrom(result.customers as RawBreakdown | undefined),
        paidDrivers: asNumber(result.paid_drivers),
        ledger: {
          pending: asNumber(ledger.pending),
          underReview: asNumber(ledger.under_review),
          approved: asNumber(ledger.approved),
          paid: asNumber(ledger.paid),
          reversed: asNumber(ledger.reversed),
          rejected: asNumber(ledger.rejected),
          currency: asString(ledger.currency) || "SAR",
        },
      };
      return ok(summary);
    },

    marketerReferrals: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.marketerTelegramId)) return err("STORE_ERROR");
      let result: RawJsonb | null;
      try {
        result = await callRpc(
          sql,
          `select referral_marketer_referrals(
             (select id from referral_marketers where telegram_id = $1::bigint limit 1),
             $2::text, $3::int, $4::int
           ) as result`,
          [input.marketerTelegramId, input.kind, input.limit, input.offset],
        );
      } catch {
        return err("STORE_ERROR");
      }
      if (result === null) return err("STORE_ERROR");
      if (result.ok !== true) return err("KIND_INVALID");
      const rawItems = Array.isArray(result.items) ? (result.items as readonly RawJsonb[]) : [];
      const items: readonly MarketerReferralItem[] = rawItems.map((item) => ({
        kind: (item.kind === "driver" ? "driver" : "customer") as ReferralKind,
        displayName: asString(item.display_name),
        completedOrders: asNumber(item.completed_orders),
        requiredOrders: asNumber(item.required_orders),
        qualified: item.qualified === true,
        paidSubscriber: item.paid_subscriber === true,
        attributedAt: asString(item.attributed_at),
      }));
      return ok(items);
    },

    registerIndependentMarketer: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.telegramId)) return err("STORE_ERROR");
      let result: RawJsonb | null;
      try {
        result = await callRpc(
          sql,
          `select referral_register_independent_marketer(
             $1::bigint, $2::uuid, $3::text, $4::text, $5::text
           ) as result`,
          [input.telegramId, input.cityId, input.fullName, input.email, input.phone],
        );
      } catch {
        return err("STORE_ERROR");
      }
      if (result === null) return err("STORE_ERROR");
      if (result.ok !== true) {
        const error = asString(result.error);
        if (
          error === "NAME_INVALID" ||
          error === "EMAIL_INVALID" ||
          error === "PHONE_INVALID" ||
          error === "CITY_NOT_AVAILABLE"
        ) {
          return err(error as IndependentRegistrationFailure);
        }
        return err("STORE_ERROR");
      }
      const registration: IndependentMarketerRegistration = {
        ok: true,
        created: result.created === true,
        marketerId: asString(result.marketer_id),
        code: typeof result.code === "string" && result.code !== "" ? result.code : null,
        recruited: result.recruited === true,
      };
      return ok(registration);
    },

    recordRecruitStart: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.telegramId)) return err("STORE_ERROR");
      if (!isValidReferralCode(input.code)) return err("CODE_NOT_FOUND");
      let result: RawJsonb | null;
      try {
        result = await callRpc(
          sql,
          `select referral_record_recruit_start($1::bigint, $2::text, $3::text) as result`,
          [input.telegramId, input.code, input.campaignKey],
        );
      } catch {
        return err("STORE_ERROR");
      }
      if (result === null) return err("STORE_ERROR");
      if (result.ok === true) {
        return ok({
          deduplicated: result.deduplicated === true,
          self: result.self === true,
          alreadyMarketer: result.already_marketer === true,
        });
      }
      const error = asString(result.error);
      if (error === "CODE_NOT_FOUND" || error === "MARKETER_SUSPENDED") return err(error);
      return err("STORE_ERROR");
    },

    marketerRecruitment: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.marketerTelegramId)) return err("STORE_ERROR");
      let result: RawJsonb | null;
      try {
        result = await callRpc(
          sql,
          `select case when x.id is null then null
                       else referral_marketer_recruitment_panel(x.id, $2::int, $3::int) end as result
             from (select (select id from referral_marketers
                            where telegram_id = $1::bigint limit 1) as id) x`,
          [input.marketerTelegramId, input.limit, input.offset],
        );
      } catch {
        return err("STORE_ERROR");
      }
      if (result === null) return ok(null);
      if (result.ok !== true) return err("STORE_ERROR");
      const stats = (result.stats ?? {}) as RawJsonb;
      const rewards = (result.rewards ?? {}) as RawJsonb;
      const rawItems = Array.isArray(result.items) ? (result.items as readonly RawJsonb[]) : [];
      const items: readonly RecruitItem[] = rawItems.map((item) => ({
        displayName: asString(item.display_name),
        partnerCode: asString(item.partner_code),
        qualifiedDrivers: asNumber(item.qualified_drivers),
        qualifiedCustomers: asNumber(item.qualified_customers),
        qualifiedTotal: asNumber(item.qualified_total),
        required: asNumber(item.required),
        progress:
          item.progress === "completed"
            ? "completed"
            : item.progress === "in_progress"
              ? "in_progress"
              : "none",
        recruitActive: item.recruit_active === true,
        rewardStatus:
          typeof item.reward_status === "string" ? (item.reward_status as CommissionStatus) : null,
        joinedAt: asString(item.joined_at),
      }));
      const panel: RecruitmentPanel = {
        code: asString(result.code),
        required: asNumber(result.required),
        reward: asNumber(result.reward),
        opened: asNumber(result.opened),
        stats: {
          registered: asNumber(stats.registered),
          approved: asNumber(stats.approved),
          started: asNumber(stats.started),
          zeroQualified: asNumber(stats.zero_qualified),
          inProgress: asNumber(stats.in_progress),
          completed: asNumber(stats.completed),
        },
        rewards: {
          dueCount: asNumber(rewards.due_count),
          dueAmount: asNumber(rewards.due_amount),
          paidCount: asNumber(rewards.paid_count),
          paidAmount: asNumber(rewards.paid_amount),
          currency: asString(rewards.currency) || "SAR",
        },
        items,
      };
      return ok(panel);
    },
  };
}

export type { ReferralChannel, ReferralKind, ReferralStore, Result };
