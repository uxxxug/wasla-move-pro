/**
 * الغرض: SEC-10 — حكمُ وضعِ دورِ القاعدةِ عندَ الإقلاع وقراءةُ السياسة، بلا قاعدة.
 * الحالة: اختبارُ وحدةٍ فعليّ؛ القياسُ على قاعدةٍ حقيقيّةٍ في
 *   `tests/integration/runtime-role-least-privilege.test.ts`.
 * ينتمي إلى: tests/unit · `SEC-10` · `ADR 0343`.
 */

import { describe, expect, it } from "bun:test";
import {
  type DbRolePosture,
  judgeDbRolePosture,
  parseDbRuntimeRolePolicy,
} from "../../packages/infrastructure/db/runtime-role-posture.ts";

const runtime: DbRolePosture = {
  role: "wasla_move_runtime",
  superuser: false,
  bypassRls: true,
  ownedPublicTables: 0,
  truncatablePublicTables: 0,
  canCreateInPublic: false,
};

describe("runtime-role-posture", () => {
  it("دورُ التشغيلِ الأدنى بلا مخالفة (BYPASSRLS مُعلَنٌ ولا يُحكَمُ هنا)", () => {
    expect(judgeDbRolePosture(runtime)).toEqual([]);
  });

  it("كلُّ صفةٍ مرفوضةٍ تُسمّى وحدَها", () => {
    expect(judgeDbRolePosture({ ...runtime, superuser: true })).toEqual(["SUPERUSER"]);
    expect(judgeDbRolePosture({ ...runtime, ownedPublicTables: 1 })).toEqual([
      "OWNS_PUBLIC_TABLES",
    ]);
    expect(judgeDbRolePosture({ ...runtime, truncatablePublicTables: 1 })).toEqual([
      "CAN_TRUNCATE",
    ]);
    expect(judgeDbRolePosture({ ...runtime, canCreateInPublic: true })).toEqual([
      "CAN_CREATE_IN_PUBLIC",
    ]);
  });

  it("السياسة: الغيابُ report، وقيمةٌ مجهولةٌ تُرفَض لا تُخمَّن", () => {
    expect(parseDbRuntimeRolePolicy(undefined)).toEqual({ ok: true, value: "report" });
    expect(parseDbRuntimeRolePolicy("")).toEqual({ ok: true, value: "report" });
    expect(parseDbRuntimeRolePolicy("enforce")).toEqual({ ok: true, value: "enforce" });
    expect(parseDbRuntimeRolePolicy("Enforce").ok).toBe(false);
    expect(parseDbRuntimeRolePolicy("on").ok).toBe(false);
  });
});
