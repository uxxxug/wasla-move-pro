/**
 * الغرض: مخزنُ رحلاتِ الدائرةِ المتكرّرة — ثلاثُ عباراتٍ، كلٌّ منها نداءٌ واحدٌ لدالّةٍ في القاعدة
 *   (`mobility_overview` و`mobility_command` و`mobility_move_intent`، `WR-66` · ADR 0328).
 * الحالة: منفّذ فعلياً — `WR-66` (المرحلة 1B).
 * ينتمي إلى: infrastructure/network
 * يُستخدم من: `apps/gateway/src/index.ts` عبرَ حقنِ التبعيات.
 *
 * عبارةٌ واحدةٌ لكلِّ نداءٍ في كلِّ فرع: لا يختلفُ عددُ الاستعلاماتِ بينَ «غيرُ موجودٍ» و«حظرَك»
 * (`No Block Oracle`)، والحكمُ كلُّه داخلَ الدالّة.
 */

import type {
  MobilityCommandName,
  MobilityStore,
  MobilityStoreFailure,
} from "../../application/network/mobility-routine.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";

export const MOBILITY_OVERVIEW_SQL = "select mobility_overview($1::uuid) as r";
export const MOBILITY_COMMAND_SQL =
  "select mobility_command($1::uuid, $2::text, $3::text::jsonb) as r";
export const MOBILITY_MOVE_INTENT_SQL = "select mobility_move_intent($1::uuid, $2::uuid) as r";

const FAILED: MobilityStoreFailure = { code: "MOBILITY_STORE_FAILED" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createMobilityStore(sql: Sql): MobilityStore {
  const one = async (
    statement: string,
    params: readonly unknown[],
  ): Promise<Result<unknown, MobilityStoreFailure>> => {
    try {
      const rows = await sql.unsafe<{ r: unknown }[]>(statement, params as never[]);
      const value = rows[0]?.r;
      return value === undefined || value === null ? err(FAILED) : ok(value);
    } catch {
      return err(FAILED);
    }
  };
  return {
    overview: (viewerId) =>
      UUID.test(viewerId) ? one(MOBILITY_OVERVIEW_SQL, [viewerId]) : Promise.resolve(err(FAILED)),
    command: (viewerId: string, command: MobilityCommandName, args) =>
      UUID.test(viewerId)
        ? one(MOBILITY_COMMAND_SQL, [viewerId, command, JSON.stringify(args)])
        : Promise.resolve(err(FAILED)),
    moveIntent: (viewerId, dayId) =>
      UUID.test(viewerId) && UUID.test(dayId)
        ? one(MOBILITY_MOVE_INTENT_SQL, [viewerId, dayId])
        : Promise.resolve(err(FAILED)),
  };
}
