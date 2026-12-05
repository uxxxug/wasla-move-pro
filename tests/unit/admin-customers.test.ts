/**
 * الغرض: `WR-49` — صفحتا العملاءِ في اللوحة تُعرَضانِ بلا قاعدة: التقييمانِ في الاتّجاهَينِ
 *   في قسمَينِ منفصلَين، والوسومُ بأسمائِها العربيّة، والنصُّ الواردُ من المستخدمِ مُهرَّب،
 *   والتنقّلُ يحملُ «العملاء» بعدَ «السائقون».
 * الحالة: اختبار وحدة.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import {
  type CustomerDetailData,
  type CustomerRow,
  NAV_ITEMS,
  renderCustomerDetailPage,
  renderCustomersPage,
} from "../../apps/admin-dashboard/src/index.ts";

const RIDER_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const DRIVER_ID = "33333333-3333-4333-8333-333333333333";
const ORDER_ID = "44444444-4444-4444-8444-444444444444";

const row: CustomerRow = {
  riderId: RIDER_ID,
  userId: USER_ID,
  fullName: "سارة <script>",
  telegramId: "123456",
  telegramUsername: "sara",
  phone: "+966500000009",
  cityCode: "JED",
  isBlocked: false,
  isErased: false,
  alsoDriver: false,
  ratingAverage: 4.5,
  ratingCount: 2,
  givenAverage: 3,
  givenCount: 1,
  totalOrders: 3,
  completedOrders: 2,
  cancelledOrders: 1,
  lastOrderAt: "2026-11-10T09:00:00Z",
  registeredAt: "2026-10-01T09:00:00Z",
};

const detail: CustomerDetailData = {
  profile: {
    ...row,
    languageCode: "ar",
    cityNameAr: "جدة",
    driverId: null,
    storedRatingAverage: 4.5,
    storedRatingCount: 2,
    flaggedReceived: 0,
    activeOrders: 0,
    emergencyContactName: null,
    emergencyContactPhone: null,
    offersNotifications: true,
    updatesNotifications: false,
    savedPlaces: [{ kind: "home", label: "البيت" }],
    referral: null,
  },
  orders: [],
  ratingsReceived: [
    {
      ratingId: "r1",
      orderId: ORDER_ID,
      stars: 4,
      comment: "<img src=x>",
      tags: ["punctuality", "unknown_tag"],
      isFlagged: false,
      createdAt: "2026-11-10T09:00:00Z",
      driverId: DRIVER_ID,
      driverName: "خالد",
    },
  ],
  ratingsGiven: [],
  tickets: [],
  csrfToken: "a".repeat(64),
  now: new Date("2026-11-11T09:00:00Z"),
  ordersLimit: 30,
  ratingsLimit: 50,
  ticketsLimit: 20,
};

describe("WR-49 · لوحة العملاء", () => {
  it("«العملاء» في التنقّل بعدَ «السائقون» مباشرةً", () => {
    const paths = NAV_ITEMS.map((item) => item.path);
    expect(paths.indexOf("/admin/customers")).toBe(paths.indexOf("/admin/drivers") + 1);
  });

  it("القائمةُ تربطُ كلَّ عميلٍ بصفحتِه وتعرضُ التقييمَينِ وتُهرِّبُ الاسم", () => {
    const html = renderCustomersPage({
      rows: [row],
      cities: [],
      filters: { cityId: null, status: null, low: false, query: null },
      totals: { total: 1, blocked: 0, withOrders: 1, averageReceived: 4.5, averageGiven: 3 },
      total: 1,
      limit: 100,
      lowBelow: 3.5,
      now: new Date("2026-11-11T09:00:00Z"),
    });
    expect(html).toContain(`href="/admin/customers/${RIDER_ID}"`);
    expect(html).toContain("سارة &lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("تقييم السائقين له");
    expect(html).toContain("تقييمه للسائقين");
  });

  it("الصفحةُ تفصلُ الاتّجاهَين وتُهرِّبُ التعليقَ وتُترجِمُ الوسمَ المعروف", () => {
    const html = renderCustomerDetailPage(detail);
    expect(html).toContain("تقييم السائقين للعميل");
    expect(html).toContain("لم يقيّم هذا العميلُ أيَّ سائقٍ بعد.");
    expect(html).toContain("&lt;img src=x&gt;");
    expect(html).not.toContain("<img src=x>");
    expect(html).toContain("الالتزام بالوقت · unknown_tag");
    expect(html).toContain(`href="/admin/drivers/${DRIVER_ID}"`);
    expect(html).toContain(`action="/admin/users/${USER_ID}/blocked"`);
    expect(html).toContain("المنزل: البيت");
  });
});
