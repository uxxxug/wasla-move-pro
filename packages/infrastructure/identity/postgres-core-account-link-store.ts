/**
 * الغرض: مرآةُ ربطِ CORE وسجلُّ إلحاقِه (`WR-87`) — كلُّ نداءٍ عبارةٌ واحدةٌ لدالّةِ `move_core_link_*`
 *   (`20261226100000_wr_87_core_account_links.sql`)، والحكمُ كلُّه داخلَ الدالّة.
 * الحالة: منفّذ فعلياً — `WR-87`.
 * ينتمي إلى: infrastructure/identity
 * يُستخدم من: `apps/gateway/src/index.ts` و`scripts/core-account-link-review-unlink.ts` و`tests/integration/`.
 */

import type {
  CoreAccountLinkStore,
  CoreLinkMirror,
  CoreLinkStoreFailure,
} from "../../application/identity/core-account-link.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";

export const CORE_LINK_SQL = {
  read: "select move_core_link_read($1::uuid) as r",
  record:
    "select move_core_link_record($1::uuid, $2::text, $3::text, $4::uuid, $5::uuid, $6::timestamptz, $7::uuid, $8::text) as r",
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FAILED: CoreLinkStoreFailure = { code: "CORE_LINK_STORE_FAILED" };

function answer(value: unknown): Result<CoreLinkMirror | null, CoreLinkStoreFailure> {
  if (value === null || typeof value !== "object") return err(FAILED);
  const o = value as { ok?: unknown; error?: unknown; link?: unknown };
  if (o.ok !== true) {
    if (o.error === "ACCOUNT_NOT_FOUND") return err({ code: "ACCOUNT_NOT_FOUND" });
    if (o.error === "INVALID_REQUEST") return err({ code: "INVALID_REQUEST" });
    return err(FAILED);
  }
  return ok((o.link ?? null) as CoreLinkMirror | null);
}

export function createPostgresCoreAccountLinkStore(sql: Sql): CoreAccountLinkStore {
  const one = async (statement: string, params: readonly unknown[]) => {
    try {
      const rows = await sql.unsafe<{ r: unknown }[]>(statement, params as never[]);
      return answer(rows[0]?.r);
    } catch {
      return err(FAILED);
    }
  };
  return {
    async read(userId) {
      if (!UUID.test(userId)) return err({ code: "ACCOUNT_NOT_FOUND" });
      return one(CORE_LINK_SQL.read, [userId]);
    },
    async record(entry) {
      if (!UUID.test(entry.userId)) return err({ code: "ACCOUNT_NOT_FOUND" });
      return one(CORE_LINK_SQL.record, [
        entry.userId,
        entry.action,
        entry.actor,
        entry.accountLinkId ?? null,
        entry.identityId ?? null,
        entry.verifiedAt ?? null,
        entry.reviewCaseId ?? null,
        entry.reasonCode ?? null,
      ]);
    },
  };
}
