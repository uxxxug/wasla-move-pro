/**
 * الغرض: `WR-50` (ADR 0312) — «فتح محادثة» مع أيِّ سائقٍ أو عميلٍ من صفحاتِ اللوحة: زرُّ رابطٍ إلى
 *   بوتِ الدعمِ في كلِّ صفّ، وقسمُ «تواصل» بنموذجِ إرسالٍ في صفحةِ الشخص، ومسارُ الإرسالِ
 *   `POST /admin/users/:id/message` بحدودِه (CSRF · UUID · طولُ النص · عودةٌ داخلَ اللوحةِ وحدَها).
 * الحالة: اختبار وحدة.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import {
  type ContactOptions,
  contactNotice,
  renderCustomersPage,
  renderDriversPage,
} from "../../apps/admin-dashboard/src/index.ts";
import { contactSection } from "../../apps/admin-dashboard/src/pages/contact.ts";
import type { AdminAuthPort } from "../../apps/gateway/src/admin/auth.ts";
import {
  ADMIN_SESSION_COOKIE,
  csrfTokenFor,
  sha256Hex,
} from "../../apps/gateway/src/admin/auth.ts";
import {
  type AdminSupportChatPort,
  createAdminUiRoutes,
} from "../../apps/gateway/src/routes/admin-ui.ts";
import type { PanelSendResult } from "../../packages/application/support/live-chat.ts";
import { ok } from "../../packages/shared/result/index.ts";

const CSRF = "a".repeat(64);
const USER_ID = "55555555-5555-4555-8555-555555555555";
const DRIVER_ID = "44444444-4444-4444-8444-444444444444";
const RIDER_ID = "11111111-1111-4111-8111-111111111111";
const LINK = (id: string) => `https://t.me/channel_wasla_bot?start=u_${id}`;
const CONTACT: ContactOptions = { chatLink: LINK, canSend: true };

describe("WR-50 · أزرارُ «فتح محادثة» في القوائم", () => {
  const driverRow = {
    driverId: DRIVER_ID,
    userId: USER_ID,
    fullName: "سائق",
    telegramId: "9100",
    phone: null,
    cityCode: "JED",
    verificationStatus: "approved",
    isBlocked: false,
    isAvailable: false,
    ratingAverage: null,
    ratingCount: 0,
    services: [],
    subscription: null,
    completedOrders: 0,
    registeredAt: "2026-11-01T09:00:00Z",
  } as const;
  const driversPage = (contact?: ContactOptions) =>
    renderDriversPage({
      cities: [],
      filters: { cityId: null, verification: null, query: null },
      csrfToken: CSRF,
      total: 1,
      limit: 200,
      rows: [driverRow],
      ...(contact === undefined ? {} : { contact }),
    });

  it("قائمةُ السائقين: زرٌّ لكلِّ سائقٍ إلى بوتِ الدعمِ على معرّفِ المستخدم", () => {
    const html = driversPage(CONTACT);
    expect(html).toContain(`href="${LINK(USER_ID)}"`);
    expect(html).toContain("فتح محادثة");
  });

  it("بلا بوتِ دعمٍ: القائمةُ كما كانت", () => {
    expect(driversPage()).not.toContain("فتح محادثة");
  });

  it("قائمةُ العملاء: عمودُ «تواصل»، والممسوحُ بلا زرّ", () => {
    const base = {
      riderId: RIDER_ID,
      userId: USER_ID,
      fullName: "سارة",
      telegramId: "123",
      telegramUsername: null,
      phone: null,
      cityCode: "JED",
      isBlocked: false,
      isErased: false,
      alsoDriver: false,
      ratingAverage: null,
      ratingCount: 0,
      givenAverage: null,
      givenCount: 0,
      totalOrders: 0,
      completedOrders: 0,
      cancelledOrders: 0,
      lastOrderAt: null,
      registeredAt: "2026-10-01T09:00:00Z",
    };
    const erasedId = "66666666-6666-4666-8666-666666666666";
    const html = renderCustomersPage({
      rows: [base, { ...base, riderId: erasedId, userId: erasedId, isErased: true }],
      cities: [],
      filters: { cityId: null, status: null, low: false, query: null },
      totals: { total: 2, blocked: 0, withOrders: 0, averageReceived: null, averageGiven: null },
      total: 2,
      limit: 100,
      lowBelow: 3.5,
      now: new Date("2026-11-11T09:00:00Z"),
      contact: CONTACT,
    });
    expect(html).toContain(`<th scope="col">تواصل</th>`);
    expect(html).toContain(`href="${LINK(USER_ID)}"`);
    expect(html).not.toContain(LINK(erasedId));
  });
});

describe("WR-50 · قسمُ «تواصل» في صفحةِ الشخص", () => {
  const options = {
    userId: USER_ID,
    name: "سائق <b>",
    back: `/admin/drivers/${DRIVER_ID}`,
    csrfToken: CSRF,
  };

  it("زرٌّ ونموذجُ إرسالٍ يعودُ إلى الصفحةِ نفسِها، والاسمُ مُهرَّب", () => {
    const html = contactSection(CONTACT, options);
    expect(html).toContain(`href="${LINK(USER_ID)}"`);
    expect(html).toContain(`action="/admin/users/${USER_ID}/message"`);
    expect(html).toContain(`name="back" value="/admin/drivers/${DRIVER_ID}"`);
    expect(html).toContain("سائق &lt;b&gt;");
    expect(html).not.toContain("<b>");
  });

  it("حسابُ المسؤولِ بلا تيليجرام ⇒ الزرُّ وحدَه · الممسوحُ ⇒ لا تواصل · بلا بوتٍ ⇒ لا قسم", () => {
    const linkOnly = contactSection({ chatLink: LINK, canSend: false }, options);
    expect(linkOnly).toContain("فتح محادثة");
    expect(linkOnly).not.toContain("<form");
    expect(contactSection(CONTACT, { ...options, isErased: true })).not.toContain("<form");
    expect(contactSection(undefined, options)).toBe("");
  });

  it("رموزُ النتيجةِ نصوصٌ عربيّةٌ، والمجهولُ رسالةٌ عامّة", () => {
    expect(contactNotice("sent").kind).toBe("ok");
    expect(contactNotice("saved").kind).toBe("error");
    expect(contactNotice("ACTOR_NOT_AUTHORIZED").text).toContain("صلاحية");
    expect(contactNotice("<x>").text).toBe("تعذّر الإرسال. حاول مرة أخرى.");
  });
});

const SESSION_TOKEN = "session-token-for-contact-test";
const SESSION_HASH = sha256Hex(SESSION_TOKEN);

function authDouble(telegramId: string | null = "9001"): AdminAuthPort {
  const unused = async (): Promise<never> => {
    throw new Error("لم يكن ينبغي نداؤه");
  };
  return {
    issueCode: unused,
    consumeCode: unused,
    openSession: unused,
    closeSession: async () => ok({ ok: true as const, value: 1 }),
    touchSession: async () =>
      ok({
        ok: true as const,
        value: {
          userId: "62798701-aaa5-494b-a7dd-04bab10c9101",
          cityId: "11111111-1111-1111-1111-111111111111",
          telegramId,
          fullName: "مسؤول",
        },
      }),
  } as unknown as AdminAuthPort;
}

function routes(
  result: PanelSendResult | "absent",
  telegramId: string | null = "9001",
): { app: ReturnType<typeof createAdminUiRoutes>; calls: string[][] } {
  const calls: string[][] = [];
  const supportChat: AdminSupportChatPort = {
    chatLink: LINK,
    send:
      result === "absent"
        ? null
        : async (staff, user, text) => {
            calls.push([staff, user, text]);
            return result;
          },
  };
  const app = createAdminUiRoutes({
    sql: (() => Promise.resolve([])) as never,
    auth: authDouble(telegramId),
    codeSender: { send: async () => true },
    supportChat,
  });
  return { app, calls };
}

async function post(
  app: ReturnType<typeof createAdminUiRoutes>,
  fields: Record<string, string>,
  userId = USER_ID,
  withCsrf = true,
): Promise<Response> {
  const body = new FormData();
  if (withCsrf) body.set("csrf", csrfTokenFor(SESSION_HASH));
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return app.request(`/users/${userId}/message`, {
    method: "POST",
    body,
    headers: { cookie: `${ADMIN_SESSION_COOKIE}=${SESSION_TOKEN}` },
  });
}

describe("WR-50 · مسارُ الإرسالِ من اللوحة", () => {
  const back = `/admin/customers/${RIDER_ID}`;

  it("يمرِّرُ تيليجرامَ المسؤولِ من الجلسةِ والمستخدمَ والنصَّ، ويعودُ إلى الصفحةِ بـ sent", async () => {
    const { app, calls } = routes({ ok: true, delivered: true, userName: "سارة" });
    const response = await post(app, { back, text: "مرحباً" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${back}?chat=sent`);
    expect(calls).toEqual([["9001", USER_ID, "مرحباً"]]);
  });

  it("تعذُّرُ الإيصالِ ⇒ saved · رفضُ القاعدةِ ⇒ رمزُه", async () => {
    const saved = routes({ ok: true, delivered: false, userName: "سارة" });
    expect((await post(saved.app, { back, text: "x" })).headers.get("location")).toBe(
      `${back}?chat=saved`,
    );
    const denied = routes({ ok: false, error: "ACTOR_NOT_AUTHORIZED" });
    expect((await post(denied.app, { back, text: "x" })).headers.get("location")).toBe(
      `${back}?chat=ACTOR_NOT_AUTHORIZED`,
    );
  });

  it("عودةٌ خارجَ صفحاتِ الأشخاص تُستبدَل — لا تحويلَ مفتوح", async () => {
    const { app } = routes({ ok: true, delivered: true, userName: "سارة" });
    const response = await post(app, { back: "https://evil.example/x", text: "مرحباً" });
    expect(response.headers.get("location")).toBe("/admin/drivers?chat=sent");
  });

  it("نصٌّ فارغٌ أو أطولُ من الحدّ، أو معرّفٌ فاسد ⇒ لا نداء", async () => {
    const { app, calls } = routes({ ok: true, delivered: true, userName: "سارة" });
    expect((await post(app, { back, text: "  " })).headers.get("location")).toBe(
      `${back}?chat=MESSAGE_INVALID`,
    );
    expect((await post(app, { back, text: "x".repeat(4001) })).headers.get("location")).toBe(
      `${back}?chat=MESSAGE_INVALID`,
    );
    expect((await post(app, { back, text: "x" }, "not-a-uuid")).headers.get("location")).toBe(
      `${back}?chat=TARGET_NOT_FOUND`,
    );
    expect(calls).toHaveLength(0);
  });

  it("بلا بوتِ دعمٍ أو حسابُ المسؤولِ بلا تيليجرام ⇒ UNAVAILABLE", async () => {
    const absent = routes("absent");
    expect((await post(absent.app, { back, text: "x" })).headers.get("location")).toBe(
      `${back}?chat=UNAVAILABLE`,
    );
    const noTg = routes({ ok: true, delivered: true, userName: "سارة" }, null);
    expect((await post(noTg.app, { back, text: "x" })).headers.get("location")).toBe(
      `${back}?chat=UNAVAILABLE`,
    );
    expect(noTg.calls).toHaveLength(0);
  });

  it("بلا CSRF ⇒ رفضٌ بلا نداء", async () => {
    const { app, calls } = routes({ ok: true, delivered: true, userName: "سارة" });
    const response = await post(app, { back, text: "x" }, USER_ID, false);
    expect(response.status).not.toBe(303);
    expect(calls).toHaveLength(0);
  });
});
