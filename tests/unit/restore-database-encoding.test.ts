/**
 * الغرض: حارسُ العلّةِ المقيسةِ في 2026-12-07: تمرينُ الاستعادةِ كان يُنشئُ القاعدةَ
 *   المستهدَفةَ بـ`template template0` وحدَها، فترثُ ترميزَ العنقودِ الافتراضيَّ
 *   (`SQL_ASCII` على العنقودِ الذي قِيسَ عليه)، فيسقطُ `COPY` على نصوصٍ عربيّةٍ
 *   سليمةٍ في المصدرِ بـ`invalid byte sequence for encoding "UTF8"`.
 * الحالة: مُنفَّذ · مُختبَر (وحدةٌ بلا قاعدة).
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { createRestoreDatabaseStatement } from "../../packages/infrastructure/backup/index.ts";

describe("عبارةُ إنشاءِ قاعدةِ تمرينِ الاستعادة", () => {
  it("تنسخُ ترميزَ المصدرِ وترتيبَه صراحةً", () => {
    const sql = createRestoreDatabaseStatement("waslah_drill", {
      encoding: "UTF8",
      collate: "C.UTF-8",
    });
    expect(sql).toContain("template template0");
    expect(sql).toContain("encoding 'UTF8'");
    expect(sql).toContain("locale 'C.UTF-8'");
  });

  it("لا تسمحُ بحقنٍ عبرَ اسمِ القاعدةِ أو الترميز", () => {
    const sql = createRestoreDatabaseStatement('x"; drop database y; --', {
      encoding: "UTF8'; drop database z; --",
      collate: "C",
    });
    expect(sql).not.toMatch(/drop database y;\s*--'/);
    // الاقتباسُ المزدوجُ داخلَ المعرِّفِ يُضاعَفُ لا يُترَكُ مفتوحاً.
    expect(sql.match(/"/g)?.length).toBe(4);
    expect(sql).toContain('"x""; drop database y; --"');
    expect(sql).toContain("encoding 'UTF8''; drop database z; --'");
  });

  it("تحفظُ ترميزاً غيرَ UTF8 إن كان المصدرُ كذلك — لا تُفرَضُ سياسةٌ على المستخدم", () => {
    const sql = createRestoreDatabaseStatement("d", { encoding: "LATIN1", collate: "C" });
    expect(sql).toContain("encoding 'LATIN1'");
  });
});
