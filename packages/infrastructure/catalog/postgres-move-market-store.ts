/**
 * الغرض: مخزنُ سوقِ Move عبرَ الشبكة — كلُّ نداءٍ عبارةٌ واحدةٌ لدالّةِ `move_*`
 *   (`20261215150100_wr_89_move_api_parties.sql`)، والحكمُ كلُّه داخلَ الدالّة.
 * الحالة: منفّذ فعلياً — `WR-89` الشريحة 2.
 * ينتمي إلى: infrastructure/catalog
 * يُستخدم من: `apps/gateway/src/index.ts` عبرَ حقنِ التبعيات، و`tests/integration/move-market-api.test.ts`.
 */

import type {
  MoveCommand,
  MoveMarketStore,
  MoveStoreFailure,
} from "../../application/catalog/move-market.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";

export const MOVE_SQL = {
  catalog: "select move_catalog($1::uuid) as r",
  explore: "select move_explore($1::uuid, $2::text, $3::text, $4::uuid, $5::integer) as r",
  offering: "select move_find_offering($1::uuid, $2::uuid) as r",
  booking: "select move_find_booking($1::uuid, $2::uuid) as r",
  overview: "select move_overview($1::uuid) as r",
  create_offering: "select move_create_offering($1::uuid, $2::text, $3::text::jsonb) as r",
  set_offering_status: "select move_set_offering_status($1::uuid, $2::uuid, $3::text) as r",
  add_availability:
    "select move_add_offering_availability($1::uuid, $2::uuid, $3::timestamptz, $4::timestamptz) as r",
  book_offering:
    "select move_book_offering($1::uuid, $2::uuid, $3::timestamptz, $4::timestamptz, $5::text) as r",
  reschedule_booking:
    "select move_reschedule_booking($1::uuid, $2::uuid, $3::timestamptz, $4::timestamptz, $5::text) as r",
  transition_booking: "select move_transition_booking($1::uuid, $2::uuid, $3::text) as r",
  rate_booking: "select move_rate_booking($1::uuid, $2::uuid, $3::integer) as r",
  resources: "select move_my_resources($1::uuid) as r",
  register_resource:
    "select move_register_resource($1::uuid, $2::text, $3::text, $4::integer) as r",
  link_resource: "select move_link_offering_resource($1::uuid, $2::uuid, $3::uuid) as r",
  unlink_resource: "select move_unlink_offering_resource($1::uuid, $2::uuid, $3::uuid) as r",
  retire_resource: "select move_retire_resource($1::uuid, $2::uuid) as r",
} as const;

const FAILED: MoveStoreFailure = { code: "MOVE_STORE_FAILED" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function commandCall(command: MoveCommand): { statement: string; params: readonly unknown[] } {
  switch (command.type) {
    case "create_offering":
      return {
        statement: MOVE_SQL.create_offering,
        params: [command.kindCode, JSON.stringify(command.attributes)],
      };
    case "set_offering_status":
      return { statement: MOVE_SQL.set_offering_status, params: [command.offeringId, command.to] };
    case "add_availability":
      return {
        statement: MOVE_SQL.add_availability,
        params: [command.offeringId, command.startsAt, command.endsAt],
      };
    case "book_offering":
      return {
        statement: MOVE_SQL.book_offering,
        params: [command.offeringId, command.startsAt, command.endsAt, command.idempotencyKey],
      };
    case "reschedule_booking":
      return {
        statement: MOVE_SQL.reschedule_booking,
        params: [command.bookingId, command.startsAt, command.endsAt, command.idempotencyKey],
      };
    case "transition_booking":
      return { statement: MOVE_SQL.transition_booking, params: [command.bookingId, command.to] };
    case "rate_booking":
      return { statement: MOVE_SQL.rate_booking, params: [command.bookingId, command.score] };
    case "register_resource":
      return {
        statement: MOVE_SQL.register_resource,
        params: [command.kind, command.subjectRef, command.turnaroundMinutes],
      };
    case "link_resource":
      return {
        statement: MOVE_SQL.link_resource,
        params: [command.offeringId, command.resourceId],
      };
    case "unlink_resource":
      return {
        statement: MOVE_SQL.unlink_resource,
        params: [command.offeringId, command.resourceId],
      };
    case "retire_resource":
      return { statement: MOVE_SQL.retire_resource, params: [command.resourceId] };
  }
}

export function createPostgresMoveMarketStore(sql: Sql): MoveMarketStore {
  const one = async (
    userId: string,
    statement: string,
    params: readonly unknown[],
  ): Promise<Result<unknown, MoveStoreFailure>> => {
    if (!UUID.test(userId)) return err(FAILED);
    try {
      const rows = await sql.unsafe<{ r: unknown }[]>(statement, [userId, ...params] as never[]);
      const value = rows[0]?.r;
      return value === undefined || value === null ? err(FAILED) : ok(value);
    } catch {
      // نصُّ خطأِ القاعدةِ لا يُمرَّرُ إلى الأعلى: عطلٌ مصنَّفٌ وحدَه.
      return err(FAILED);
    }
  };
  return {
    catalog: (userId) => one(userId, MOVE_SQL.catalog, []),
    explore: (userId, q) => one(userId, MOVE_SQL.explore, [q.domain, q.kind, q.after, q.limit]),
    offering: (userId, offeringId) => one(userId, MOVE_SQL.offering, [offeringId]),
    booking: (userId, bookingId) => one(userId, MOVE_SQL.booking, [bookingId]),
    overview: (userId) => one(userId, MOVE_SQL.overview, []),
    resources: (userId) => one(userId, MOVE_SQL.resources, []),
    command: (userId, command) => {
      const call = commandCall(command);
      return one(userId, call.statement, call.params);
    },
  };
}
