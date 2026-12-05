/**
 * الغرض: WR-65 (ADR 0327) — محوّلُ «اطلب من دائرتي أولًا»: دالّتانِ في القاعدةِ لا غير.
 *   `circle_first_availability` للعدِّ الحيّ، و`open_circle_priority_round` لفتحِ الجولة 0.
 *   كلاهما `security definer` يناديه دورُ الخدمةِ وحدَه، والجوابُ يُقرأُ بمحلّلٍ صارمٍ في
 *   طبقةِ التطبيق — شكلٌ غيرُ متوقَّعٍ إخفاقٌ لا أصفار.
 * الحالة: منفّذ — 2026-11-30.
 * ينتمي إلى: packages/infrastructure/network
 */

import {
  type CircleFirstStore,
  type CircleFirstStoreFailure,
  parseCircleFirstAvailability,
  parseCirclePriorityOutcome,
} from "../../application/network/circle-first.ts";
import { err, ok } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";

export const CIRCLE_FIRST_AVAILABILITY_SQL =
  "select circle_first_availability($1::uuid, $2::text) as r";
export const OPEN_CIRCLE_PRIORITY_SQL = "select open_circle_priority_round($1::uuid) as r";

const FAILED: CircleFirstStoreFailure = { code: "CIRCLE_FIRST_STORE_FAILED" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createCircleFirstStore(sql: Sql): CircleFirstStore {
  const one = async (statement: string, params: readonly unknown[]): Promise<unknown> => {
    try {
      const rows = await sql.unsafe<{ r: unknown }[]>(statement, params as never[]);
      return rows[0]?.r ?? null;
    } catch {
      return null;
    }
  };
  return {
    availability: async (userId, service) => {
      if (!UUID.test(userId)) return err(FAILED);
      const parsed = parseCircleFirstAvailability(
        await one(CIRCLE_FIRST_AVAILABILITY_SQL, [userId, service]),
      );
      return parsed === null ? err(FAILED) : ok(parsed);
    },
    openPriorityRound: async (orderId) => {
      if (!UUID.test(orderId)) return err(FAILED);
      const parsed = parseCirclePriorityOutcome(await one(OPEN_CIRCLE_PRIORITY_SQL, [orderId]));
      return parsed === null ? err(FAILED) : ok(parsed);
    },
  };
}
