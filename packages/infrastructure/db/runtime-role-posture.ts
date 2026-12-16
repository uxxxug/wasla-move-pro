/**
 * الغرض: SEC-10 (شطرُ الإقلاع) — قياسُ الدورِ الذي تتّصلُ به العمليّةُ فعلًا، لا الدورِ الذي
 *   تقولُه الوثائق. هجرةُ `20261225100000_sec_10_runtime_role_least_privilege.sql` تُنشئُ
 *   `wasla_move_runtime`، لكنَّ `DATABASE_URL` يبقى بيدِ المالك؛ فبلا هذا القياسِ لا يعرفُ
 *   أحدٌ من السجلِّ أيُّ دورٍ يكتبُ في الإنتاج.
 * الحالة: منفّذ فعلياً — 2026-12-16. مختبرٌ في
 *   `tests/unit/runtime-role-posture.test.ts` (الحكم) و
 *   `tests/integration/runtime-role-least-privilege.test.ts` (القياسُ على قاعدةٍ حقيقيّة).
 * ينتمي إلى: infrastructure/db
 * يُستخدم من: `apps/gateway/src/index.ts` و`apps/workers/src/index.ts` عندَ الإقلاع.
 *
 * ## السياسة (`DB_RUNTIME_ROLE_POLICY`)
 * - `report` (الافتراض): يُسجَّلُ الوضعُ وحدَه؛ لا يتغيّرُ سلوكُ الإقلاعِ اليومَ، لأنّ الإنتاجَ
 *   ما زالَ على `postgres` حتى يُنفِّذَ المالكُ `deploy/casaos/DB-ROLES-ROLLOUT.md`.
 * - `enforce`: يرفضُ الإقلاعَ إن كانَ الدورُ خارقًا، أو يملكُ جدولًا في `public`، أو يملكُ
 *   `TRUNCATE` على جدولٍ واحد، أو `CREATE` على المخطّط. يُضبَطُ بعدَ تبديلِ `DATABASE_URL`.
 * - قيمةٌ أخرى تُرفَضُ عندَ الإقلاع (لا افتراضَ صامت).
 *
 * لا يقرأُ هذا الملفُّ كلمةَ سرٍّ ولا يُسجِّلُ الرابط: اسمُ الدورِ وأعدادٌ فقط.
 */

import type { TransactionSql } from "postgres";
import type { Sql } from "./client.ts";

/** اتّصالٌ أو معاملة: الاختبارُ يقيسُ داخلَ `set local role`. */
type Queryable = Sql | TransactionSql<Record<string, never>>;

export type DbRuntimeRolePolicy = "report" | "enforce";

export interface DbRolePosture {
  readonly role: string;
  readonly superuser: boolean;
  readonly bypassRls: boolean;
  readonly ownedPublicTables: number;
  readonly truncatablePublicTables: number;
  readonly canCreateInPublic: boolean;
}

export type DbRoleViolation =
  | "SUPERUSER"
  | "OWNS_PUBLIC_TABLES"
  | "CAN_TRUNCATE"
  | "CAN_CREATE_IN_PUBLIC";

export function parseDbRuntimeRolePolicy(
  raw: string | undefined,
): { ok: true; value: DbRuntimeRolePolicy } | { ok: false; detail: string } {
  if (raw === undefined || raw === "") return { ok: true, value: "report" };
  if (raw === "report" || raw === "enforce") return { ok: true, value: raw };
  return { ok: false, detail: "DB_RUNTIME_ROLE_POLICY: report | enforce" };
}

/** الحكمُ منطقٌ خالص: ما يُخالفُ دورَ تشغيلٍ أقلَّ صلاحيةً. */
export function judgeDbRolePosture(posture: DbRolePosture): readonly DbRoleViolation[] {
  const v: DbRoleViolation[] = [];
  if (posture.superuser) v.push("SUPERUSER");
  if (posture.ownedPublicTables > 0) v.push("OWNS_PUBLIC_TABLES");
  if (posture.truncatablePublicTables > 0) v.push("CAN_TRUNCATE");
  if (posture.canCreateInPublic) v.push("CAN_CREATE_IN_PUBLIC");
  return v;
}

/**
 * قراءةٌ واحدةٌ من الكتالوج بدورِ الجلسةِ الحاليّ (`current_user`).
 *
 * `owned` يعدُّ الجداولَ التي يملكُها الدورُ **أو أيُّ دورٍ هو عضوٌ فيه** (`pg_has_role(..., 'MEMBER')`):
 * العضويّةُ بلا وراثةٍ (`noinherit` أو `with inherit false`) لا تُظهِرُ `TRUNCATE` في
 * `has_table_privilege`، لكنّها تسمحُ بـ`set role` إلى المالكِ ثمّ DDL. و`MEMBER` أوسعُ من `USAGE`
 * عمدًا لهذا السبب (ملاحظةُ مراجعةِ #76).
 */
export async function readDbRolePosture(sql: Queryable): Promise<DbRolePosture> {
  const rows = await sql<
    {
      role: string;
      superuser: boolean;
      bypass_rls: boolean;
      owned: number;
      truncatable: number;
      can_create: boolean;
    }[]
  >`
    select r.rolname as role,
           r.rolsuper as superuser,
           r.rolbypassrls as bypass_rls,
           (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind in ('r', 'p')
               and pg_has_role(r.oid, c.relowner, 'MEMBER')) as owned,
           (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relkind in ('r', 'p')
               and has_table_privilege(c.oid, 'TRUNCATE')) as truncatable,
           has_schema_privilege('public', 'CREATE') as can_create
      from pg_roles r
     where r.rolname = current_user
  `;
  const row = rows[0];
  if (row === undefined) throw new Error("db role posture: current_user not in pg_roles");
  return {
    role: row.role,
    superuser: row.superuser,
    bypassRls: row.bypass_rls,
    ownedPublicTables: row.owned,
    truncatablePublicTables: row.truncatable,
    canCreateInPublic: row.can_create,
  };
}

export interface DbRolePostureOutcome {
  readonly posture: DbRolePosture;
  readonly violations: readonly DbRoleViolation[];
  /** `true` ⇔ السياسةُ `enforce` وفي الوضعِ مخالفة: على المُنادي أن يرفضَ الإقلاع. */
  readonly refuseBoot: boolean;
}

export async function checkDbRolePosture(
  sql: Sql,
  policy: DbRuntimeRolePolicy,
): Promise<DbRolePostureOutcome> {
  const posture = await readDbRolePosture(sql);
  const violations = judgeDbRolePosture(posture);
  return { posture, violations, refuseBoot: policy === "enforce" && violations.length > 0 };
}
