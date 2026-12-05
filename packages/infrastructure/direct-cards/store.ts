/**
 * الغرض: `WR-75` (ADR 0337) — مخزنُ البطاقاتِ التنفيذيّة: عبارتان، كلٌّ منهما نداءٌ واحدٌ لدالّةٍ في القاعدة
 *   (`direct_cards_view` و`direct_card_command`). عبارةٌ واحدةٌ في كلِّ فرع: لا يختلفُ عددُ الاستعلاماتِ بينَ
 *   «غيرُ موجودٍ» و«حظرَك» (`No Block Oracle`).
 * الحالة: منفّذ فعلياً — `WR-75`.
 * ينتمي إلى: infrastructure/direct-cards
 * يُستخدم من: `apps/gateway/src/index.ts` عبرَ حقنِ التبعيات.
 */

import type { DirectCardsStore } from "../../application/direct-cards/index.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";

export const DIRECT_CARDS_VIEW_SQL = "select direct_cards_view($1::bigint, $2::uuid) as r";
export const DIRECT_CARD_COMMAND_SQL =
  "select direct_card_command($1::bigint, $2::uuid, $3::text, $4::uuid, $5::text, $6::text, $7::text::jsonb) as r";

const TELEGRAM_ID = /^[1-9][0-9]{0,18}$/;

export function createDirectCardsStore(sql: Sql): DirectCardsStore {
  const one = async (
    statement: string,
    params: readonly unknown[],
  ): Promise<Result<unknown, "FAILED">> => {
    try {
      const rows = await sql.unsafe<{ r: unknown }[]>(statement, params as never[]);
      const value = rows[0]?.r;
      return value === undefined || value === null ? err("FAILED") : ok(value);
    } catch {
      return err("FAILED");
    }
  };
  return {
    view: (telegramUserId, threadId) =>
      TELEGRAM_ID.test(telegramUserId)
        ? one(DIRECT_CARDS_VIEW_SQL, [telegramUserId, threadId])
        : Promise.resolve(err("FAILED")),
    command: (telegramUserId, threadId, request) => {
      if (!TELEGRAM_ID.test(telegramUserId)) return Promise.resolve(err("FAILED"));
      const args: Record<string, string> = {};
      if (request.reason !== null) args.reason = request.reason;
      if (request.orderId !== null) args.order_id = request.orderId;
      return one(DIRECT_CARD_COMMAND_SQL, [
        telegramUserId,
        threadId,
        request.type,
        request.ref,
        request.action,
        request.expectedState,
        JSON.stringify(args),
      ]);
    },
  };
}
