/**
 * الغرض: WR-56 (ADR 0318) — زرُّ «توثيقِ جميعِ السائقين غيرِ الموثَّقين» في صفحةِ السائقين:
 *   العرضُ (العددُ والتأكيدُ وCSRF ونطاقُ المدينة)، ورسالةُ النتيجة، وحصرُ العودةِ داخلَ
 *   `/admin/`، ونصُّ الهجرة (المنتظرون وحدَهم، عبرَ دالّةِ التوثيقِ نفسِها، بقفلٍ، بلا صلاحيةٍ عامّة).
 * الحالة: اختبار وحدة.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import {
  bulkVerificationNotice,
  type CityOption,
  renderDriversPage,
} from "../../apps/admin-dashboard/src/index.ts";
import { ROUTE_POLICIES } from "../../apps/gateway/src/rate-limit/policy.ts";
import { adminBackPath } from "../../apps/gateway/src/routes/admin-ui.ts";

const CITIES: readonly CityOption[] = [
  { id: "11111111-1111-1111-1111-111111111111", code: "JED", nameAr: "جدة" },
];
const CSRF = "b".repeat(64);

function page(pendingCount: number | undefined, cityId: string | null = null): string {
  return renderDriversPage({
    cities: CITIES,
    filters: { cityId, verification: null, query: null },
    csrfToken: CSRF,
    total: 0,
    limit: 200,
    rows: [],
    ...(pendingCount === undefined ? {} : { pendingCount }),
  });
}

describe("WR-56 — قسمُ التوثيقِ الجماعيّ", () => {
  it("يعرضُ الزرَّ بعددِ المنتظرين وتأكيدٍ وCSRF ويُرسلُ إلى المسارِ الجماعيّ", () => {
    const html = page(7);
    expect(html).toContain("التوثيق الجماعي");
    expect(html).toContain('action="/admin/drivers/verify-pending"');
    expect(html).toContain(`name="csrf" value="${CSRF}"`);
    expect(html).toContain("توثيق جميع السائقين غير الموثَّقين (7)");
    expect(html).toMatch(/data-confirm="[^"]*\(7\)[^"]*دفعةً واحدة؟"/);
    expect(html).not.toContain('type="hidden" name="city"');
    // القسمُ قبلَ القائمة.
    expect(html.indexOf("التوثيق الجماعي")).toBeLessThan(html.indexOf("القائمة"));
  });

  it("فلترُ المدينةِ يحصرُ الدفعةَ فيها ويُسمّيها", () => {
    const html = page(3, CITIES[0]?.id ?? "");
    expect(html).toContain(`name="city" value="${CITIES[0]?.id}"`);
    expect(html).toContain("بانتظار التوثيق في جدة (3)");
  });

  it("لا منتظرين ⇒ لا زرّ، وجملةٌ صريحة", () => {
    const html = page(0);
    expect(html).not.toContain("verify-pending");
    expect(html).toContain("لا يوجد سائقون بانتظار التوثيق الآن.");
  });

  it("بلا عدد ⇒ الصفحةُ كما كانت", () => {
    expect(page(undefined)).not.toContain("التوثيق الجماعي");
  });
});

describe("WR-56 — رسالةُ النتيجة", () => {
  it("نجاحٌ بالعدّادات", () => {
    const notice = bulkVerificationNotice({ code: "ok", verified: "12", remaining: "0" });
    expect(notice.kind).toBe("ok");
    expect(notice.text).toContain("عددُ السائقين الموثَّقين: 12");
    expect(notice.text).not.toContain("بقيَ");
  });

  it("المتبقّي ونقصُ الوثائقِ يُقالان", () => {
    const notice = bulkVerificationNotice({
      code: "ok",
      verified: "500",
      incompleteDocuments: "2",
      failed: "1",
      remaining: "40",
    });
    expect(notice.text).toContain("لنقصِ وثائقَ");
    expect(notice.text).toContain("تعذّرَ توثيقُهم: 1");
    expect(notice.text).toContain("بقيَ بانتظارِ التوثيق: 40");
  });

  it("لا أحدَ وُثِّق وبعضُهم رُفض ⇒ خطأ", () => {
    expect(
      bulkVerificationNotice({ code: "ok", verified: "0", incompleteDocuments: "3" }).kind,
    ).toBe("error");
  });

  it("قيمٌ عبثيّةٌ في الاستعلامِ تُقرأُ صفراً، والرموزُ معروفة", () => {
    const notice = bulkVerificationNotice({ code: "ok", verified: "<b>", remaining: "-5" });
    expect(notice.text).toContain("لم يُوثَّق أيُّ سائق");
    expect(notice.text).not.toContain("<b>");
    expect(bulkVerificationNotice({ code: "NOT_ADMIN" }).text).toContain("صلاحيةَ التوثيق");
    expect(bulkVerificationNotice({ code: "x" }).kind).toBe("error");
  });
});

describe("WR-56 — العودةُ داخلَ اللوحةِ وحدَها", () => {
  it("يقبلُ مساراتِ /admin/ ويرفضُ الخارجيّة", () => {
    expect(adminBackPath("/admin/drivers")).toBe("/admin/drivers");
    expect(adminBackPath("/admin/drivers/44444444-4444-4444-4444-444444444444")).toBe(
      "/admin/drivers/44444444-4444-4444-4444-444444444444",
    );
    expect(adminBackPath("/admin/drivers?city=1&verification=pending")).toBe(
      "/admin/drivers?city=1&verification=pending",
    );
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/admin//evil",
      "/x",
      "javascript:1",
    ]) {
      expect(adminBackPath(bad)).toBe("/admin/drivers");
    }
    expect(adminBackPath(null)).toBe("/admin/drivers");
  });
});

describe("WR-56 — المسارُ والهجرة", () => {
  it("المسارُ مُصنَّفٌ في سجلِّ المعدَّل", () => {
    expect(
      ROUTE_POLICIES.some((p) => p.method === "POST" && p.path === "/admin/drivers/verify-pending"),
    ).toBe(true);
  });

  it("الدالّةُ: المنتظرون غيرُ المحظورين، عبرَ دالّةِ التوثيقِ نفسِها، بقفل، بلا صلاحيةٍ عامّة", () => {
    const sqlText = readFileSync(
      "supabase/migrations/20261121090000_wr_56_admin_verify_pending_drivers.sql",
      "utf8",
    );
    expect(sqlText).toContain("-- migration-phase: expand");
    expect(sqlText).toContain("d.verification_status = 'pending'");
    expect(sqlText).toContain("not u.is_blocked");
    expect(sqlText).toContain(
      "admin_set_driver_verification(p_actor_user_id, v_driver_id, 'verified', null)",
    );
    expect(sqlText).toContain("for update of d skip locked");
    expect(sqlText).toContain("'admin.drivers_bulk_verified'");
    expect(sqlText).toMatch(
      /revoke all on function admin_verify_pending_drivers\(uuid, uuid\)\s+from public, anon, authenticated;/,
    );
    expect(sqlText).not.toMatch(/\bbegin;|\bcommit;/i);
  });
});
