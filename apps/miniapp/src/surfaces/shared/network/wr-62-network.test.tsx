/**
 * الغرض: إثباتُ «شبكتي» في الواجهة — قراءةُ ردودِ البطاقةِ والتحقّقِ بلا تخمين، وتصنيفُ الفشل
 *   (`503`/`429`)، ورسمُ QR من الرمزِ الموقَّع، وأوّلُ رسمٍ للمكوّنَين، والعزلُ تحتَ `[data-wasla-network]` — WR-62 (ADR 0325).
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network
 *
 * حدٌّ معلَن: لا بيئةَ DOM في المستودع؛ يُقاسُ القرارُ (القراءةُ والتصنيفُ) وأوّلُ رسمٍ من الخادم.
 * والتحقّقُ اليدويُّ بكاميرا حقيقيّةٍ داخلَ تيليجرام خارجَ هذا الاختبار.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MINIAPP_LANGUAGES,
  miniAppDictionary,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/index.ts";
import { ApiError, ApiNetworkError } from "../../../api/client.ts";
import { surfaceWaslaCode } from "../../../routing/RoleRouter.tsx";
import {
  type CardState,
  type CopyState,
  copyWaslaCode,
  loadWaslaCardState,
  MyWaslaCard,
  MyWaslaCardView,
  waslaQrPicture,
} from "./MyWaslaCard.tsx";
import { ContactPreview, NetworkResolve } from "./NetworkResolve.tsx";
import {
  failureOf,
  type NetworkResult,
  parseResolveOutcome,
  parseWaslaCard,
  type WaslaCard,
} from "./network-api.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ar = miniAppTranslator("ar");
/** رمزُ QR بطولِ الرمزِ الحقيقيِّ (`WQ1.` + ٦١ حرفًا = ٦٥ بايتًا). */
const TOKEN = `WQ1.${"A".repeat(61)}`;
const CARD = {
  wasla_code: "WSL-7K3M-9QXP-4",
  qr_token: TOKEN,
  qr_token_version: 2,
  qr_rotated_at: "2026-11-30T09:00:00.000Z",
};
const never = () => new Promise<never>(() => {});

describe("WR-62 — قراءةُ ردِّ البطاقة", () => {
  it("الشكلُ الكاملُ يُقرأُ بأسمائه", () => {
    expect(parseWaslaCard(CARD)).toEqual({
      waslaCode: "WSL-7K3M-9QXP-4",
      qrToken: TOKEN,
      qrTokenVersion: 2,
      qrRotatedAt: "2026-11-30T09:00:00.000Z",
    });
    expect(parseWaslaCard({ ...CARD, qr_rotated_at: null })?.qrRotatedAt).toBeNull();
  });

  it("حقلٌ غائبٌ أو بنوعٍ آخرَ ⇒ لا بطاقة (لا نصفَ بطاقة)", () => {
    for (const bad of [
      null,
      [],
      "x",
      { ...CARD, wasla_code: "" },
      { ...CARD, qr_token: 1 },
      { ...CARD, qr_token_version: 1.5 },
      { ...CARD, qr_token_version: "2" },
      { ...CARD, qr_rotated_at: 5 },
    ]) {
      expect(parseWaslaCard(bad)).toBeNull();
    }
  });
});

describe("WR-62 — قراءةُ ردِّ التحقّق (No Block Oracle)", () => {
  it("«لم يُعثر» واحدةٌ بلا سبب، و«عُثر» يحملُ الحقولَ الأربعَ وحدَها", () => {
    expect(parseResolveOutcome({ found: false, reason: "blocked" })).toEqual({ found: false });
    const found = parseResolveOutcome({
      found: true,
      contact: {
        first_name: "سارة",
        role_badge: "driver",
        verification: "verified",
        city: "جدة",
        user_id: "leak",
        telegram_id: 1,
      },
    });
    expect(found).toEqual({
      found: true,
      contact: { firstName: "سارة", role: "driver", verification: "verified", city: "جدة" },
    });
    expect(JSON.stringify(found)).not.toMatch(/leak|telegram/);
  });

  it("شكلٌ غريبٌ ⇒ `null` (يُعرَضُ فشلًا لا تخمينًا)", () => {
    const contact = { first_name: null, role_badge: "rider", verification: null, city: "جدة" };
    expect(parseResolveOutcome({ found: true, contact })?.found).toBe(true);
    for (const bad of [
      {},
      { found: "yes" },
      { found: true },
      { found: true, contact: { ...contact, role_badge: "admin" } },
      { found: true, contact: { ...contact, verification: "maybe" } },
      { found: true, contact: { ...contact, city: null } },
      { found: true, contact: { ...contact, first_name: 3 } },
    ]) {
      expect(parseResolveOutcome(bad)).toBeNull();
    }
  });

  it("تصنيفُ الفشل: `503 WASLA_QR_UNAVAILABLE` · `429` · وما سواهما عامّ", () => {
    expect(failureOf(new ApiError(503, "WASLA_QR_UNAVAILABLE", "x"))).toBe("qr_unavailable");
    expect(failureOf(new ApiError(503, "SOMETHING_ELSE", "x"))).toBe("failed");
    expect(failureOf(new ApiError(429, "RATE_LIMITED", "x", 60))).toBe("rate_limited");
    expect(failureOf(new ApiError(500, "INTERNAL", "x"))).toBe("failed");
    expect(failureOf(new ApiNetworkError("offline"))).toBe("failed");
    expect(failureOf(new Error("boom"))).toBe("failed");
  });
});

describe("WR-62 — رسمُ QR", () => {
  it("الرمزُ الحقيقيُّ الطولِ ⇒ الإصدارُ 5 (37×37) وهامشٌ هادئ، ومسارٌ غيرُ فارغ", () => {
    const picture = waslaQrPicture(TOKEN);
    expect(picture).not.toBeNull();
    expect(picture?.size).toBe(37 + 8);
    expect(picture?.d.length).toBeGreaterThan(100);
    expect(picture?.d.startsWith("M")).toBe(true);
  });

  it("رمزٌ أطولُ من سعةِ الإصدار 10 ⇒ لا صورةَ وهميّة", () => {
    expect(waslaQrPicture("X".repeat(400))).toBeNull();
  });
});

describe("WR-62 — أوّلُ رسمٍ للمكوّنَين", () => {
  for (const language of MINIAPP_LANGUAGES) {
    const t = miniAppTranslator(language);

    it(`بطاقتي: حالةُ التحميلِ مُعلَنةٌ ولا QR قبلَ الرد · ${language}`, () => {
      const html = renderToStaticMarkup(
        <MyWaslaCard language={language} api={{ read: never, rotate: never }} />,
      );
      expect(html).toContain(t("network.card.title"));
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain(t("network.card.loading"));
      expect(html).not.toContain("<svg");
    });

    it(`التحقّق: حقلُ المعرّفِ بوسمٍ مربوط، ولا زرَّ مسحٍ بلا قدرة · ${language}`, () => {
      const html = renderToStaticMarkup(
        <NetworkResolve language={language} api={{ resolve: never }} canScan={() => false} />,
      );
      expect(html).toContain(t("network.resolve.title"));
      expect(html).toContain(t("network.resolve.label"));
      expect(html).toContain(t("network.resolve.submit"));
      expect(html).not.toContain(`>${t("network.resolve.scan")}</button>`);
      const id = /<input[^>]*id="([^"]+)"/.exec(html)?.[1];
      expect(id).toBeTruthy();
      expect(html).toContain(`for="${id}"`);
    });
  }

  it("زرُّ المسحِ يظهرُ حينَ تتوفّرُ القدرة (`scanQr`)", () => {
    const html = renderToStaticMarkup(
      <NetworkResolve language="ar" api={{ resolve: never }} canScan={() => true} />,
    );
    expect(html).toContain(`>${ar("network.resolve.scan")}</button>`);
  });

  it("المعاينة: الاسمُ معزولُ الاتّجاهِ والشارةُ والمدينة، وبلا اسمٍ نصٌّ بديل", () => {
    const html = renderToStaticMarkup(
      <ContactPreview
        language="ar"
        contact={{ firstName: "Sara", role: "driver", verification: "verified", city: "جدة" }}
      />,
    );
    expect(html).toContain("<bdi>Sara</bdi>");
    expect(html).toContain("wn__badge wn__badge--verified");
    expect(html).toContain(ar("network.preview.role.driver"));
    expect(html).toContain("جدة");
    const anonymous = renderToStaticMarkup(
      <ContactPreview
        language="ar"
        contact={{ firstName: null, role: "rider", verification: null, city: "مكة" }}
      />,
    );
    expect(anonymous).toContain(ar("network.preview.noName"));
    expect(anonymous).not.toContain("wn__badge--verified");
  });
});

describe("WR-62 — مفاتيحُ «شبكتي» في اللغاتِ الثلاث", () => {
  it("كلُّ مفتاحِ `network.*` في العربيّةِ موجودٌ غيرُ فارغٍ في الإنجليزيّةِ والأرديّة، بالعناصرِ نفسِها", () => {
    const base = miniAppDictionary("ar");
    const keys = Object.keys(base).filter((k) => k.startsWith("network."));
    expect(keys.length).toBeGreaterThan(30);
    for (const language of MINIAPP_LANGUAGES) {
      const dictionary = miniAppDictionary(language);
      for (const key of keys) {
        const value = dictionary[key];
        expect(value?.trim(), `${key} @ ${language}`).toBeTruthy();
        const holes = (s: string) => [...s.matchAll(/\{[a-z]+\}/g)].map((m) => m[0]).sort();
        expect(holes(value ?? ""), `${key} @ ${language}`).toEqual(holes(base[key] ?? ""));
      }
    }
    for (const key of ["rider.tabs.network", "driver.tabs.network", "driver.network.title"]) {
      for (const language of MINIAPP_LANGUAGES) {
        expect(miniAppDictionary(language)[key]?.trim(), `${key} @ ${language}`).toBeTruthy();
      }
    }
  });
});

describe("WR-62 — العزلُ والتأجيل", () => {
  it("شاشتا التبويبِ حاويتانِ بـ`[data-wasla-network]` وتستوردانِ الأوراقَ المعزولة", () => {
    for (const path of [
      "../../rider/network/NetworkRootScreen.tsx",
      "../../driver/network/DriverNetworkScreen.tsx",
    ]) {
      const src = read(path);
      expect(src).toContain('data-wasla-network=""');
      // يُبنى المسارُ هنا ولا يُكتَبُ حرفًا: حارسُ العزلِ يعدُّ كلَّ ملفٍّ يحملُ النصَّ مستورِدًا.
      for (const sheet of ["tokens", "network"]) {
        expect(src).toContain(`import "../../../styles/wasla-network/${sheet}.css";`);
      }
    }
  });

  it("الجذرانِ يحمِّلانِ «شبكتي» كسولًا — لا استيرادَ ثابتًا لشاشتَيها", () => {
    const rider = read("../../rider/RiderRoot.tsx");
    const driver = read("../../driver/DriverRoot.tsx");
    expect(rider).toContain('network: () => import("./network/NetworkRootScreen.tsx")');
    expect(rider).not.toMatch(/^import[^;]*network\/NetworkRootScreen/m);
    expect(driver).toContain('import("./network/DriverNetworkScreen.tsx")');
    expect(driver).not.toMatch(/^import[^;]*network\/DriverNetworkScreen/m);
  });

  it("المفضّلون والعملاءُ والإحالاتُ أقسامٌ بشاشاتِها نفسِها — لا نسخةَ ثانية", () => {
    expect(read("../../rider/network/NetworkRootScreen.tsx")).toContain(
      'import("../favorites/FavoritesScreen.tsx")',
    );
    const driver = read("../../driver/network/DriverNetworkScreen.tsx");
    expect(driver).toContain('import("../referrals/ReferralsScreen.tsx")');
    expect(driver).toContain('import("../clients/ClientsScreen.tsx")');
  });
});

describe("WR-62 — `503 WASLA_QR_UNAVAILABLE`: المعرّفُ النصّيُّ يبقى ويُخفى QR والتدوير (ADR 0325)", () => {
  const MY_CODE = "WSL-7421-K9M3-E";
  const unavailable = async (): Promise<NetworkResult<WaslaCard>> => ({
    ok: false,
    failure: "qr_unavailable",
  });
  const noop = () => {};
  const view = (
    state: CardState,
    language: (typeof MINIAPP_LANGUAGES)[number],
    copy: CopyState = "idle",
  ) =>
    renderToStaticMarkup(
      <MyWaslaCardView
        language={language}
        state={state}
        rotate="idle"
        copy={copy}
        onRetry={noop}
        onCopy={noop}
        onRotateAsk={noop}
        onRotateConfirm={noop}
        onRotateCancel={noop}
      />,
    );

  it("503 ⇒ `code_only` بمعرّفِ المشاهدِ المحمَّل، بنداءِ `read` وحدَه ولا نداءَ سواه", async () => {
    let reads = 0;
    const state = await loadWaslaCardState(
      {
        read: () => {
          reads++;
          return unavailable();
        },
      },
      MY_CODE,
    );
    expect(state).toEqual({ kind: "code_only", waslaCode: MY_CODE });
    expect(reads).toBe(1);
  });

  it("503 ومعرّفُ المشاهدِ غائبٌ ⇒ الرسالةُ وحدَها بلا رمزٍ مختلَق", async () => {
    expect(await loadWaslaCardState({ read: unavailable }, null)).toEqual({
      kind: "failed",
      failure: "qr_unavailable",
    });
  });

  it("السرُّ متوفّر ⇒ البطاقةُ الموقَّعةُ كما هي (معرّفُ الخادمِ لا معرّفُ المشاهد)، وفشلٌ آخرُ يبقى فشلًا", async () => {
    const card = parseWaslaCard(CARD);
    if (card === null) throw new Error("بطاقةٌ غيرُ مقروءة");
    expect(
      await loadWaslaCardState({ read: async () => ({ ok: true, value: card }) }, MY_CODE),
    ).toEqual({ kind: "ready", card });
    expect(
      await loadWaslaCardState({ read: async () => ({ ok: false, failure: "failed" }) }, MY_CODE),
    ).toEqual({ kind: "failed", failure: "failed" });
    expect(
      await loadWaslaCardState(
        { read: async () => ({ ok: false, failure: "rate_limited" }) },
        MY_CODE,
      ),
    ).toEqual({ kind: "failed", failure: "rate_limited" });
  });

  it("لا هويّةَ قبلَ المصادقة: الموجّهُ يمرّرُ المعرّفَ من مشاهدٍ مصادَقٍ وحدَه", () => {
    expect(
      surfaceWaslaCode({
        kind: "viewer",
        role: "rider",
        status: "active",
        languageCode: "ar",
        context: { surface: "rider", capabilities: ["rider"], waslaCode: MY_CODE },
      }),
    ).toBe(MY_CODE);
    expect(
      surfaceWaslaCode({
        kind: "viewer",
        role: "rider",
        status: "active",
        languageCode: "ar",
        context: { surface: "rider", capabilities: ["rider"], waslaCode: null },
      }),
    ).toBeNull();
    expect(surfaceWaslaCode({ kind: "unavailable" })).toBeNull();
  });

  it("لا طلبَ إضافيًّا ولا تخزينًا: البطاقةُ لا تنادي `/v1/me` ولا تكتبُ المعرّفَ في أيِّ مخزن", () => {
    const sources = [
      read("./MyWaslaCard.tsx"),
      read("./network-api.ts"),
      read("../../../routing/RoleRouter.tsx"),
    ].join("\n");
    expect(read("./MyWaslaCard.tsx")).not.toContain("apiFetch");
    expect(sources).not.toMatch(/apiFetch[^;]*["'`]\/v1\/me["'`]/);
    // التخزينُ المحلّيُّ وتخزينُ الجلسةِ يمنعُهما في كلِّ التطبيقِ حاجزُ `check-session-storage-policy`.
    expect(sources).not.toMatch(/SecureStorage|CloudStorage|setSession/);
  });

  it("النسخُ يكتبُ المعرّفَ نفسَه إلى الحافظة، ولا يرمي إن رفضَ الحافظُ أو غاب", async () => {
    const written: string[] = [];
    await copyWaslaCode(MY_CODE, {
      writeText: async (text: string) => {
        written.push(text);
      },
    });
    expect(written).toEqual([MY_CODE]);
    await copyWaslaCode(MY_CODE, { writeText: () => Promise.reject(new Error("denied")) });
    await copyWaslaCode(MY_CODE, undefined);
  });

  it("WR-63: نتيجةُ النسخِ صادقة — `true` بعدَ تأكيدِ الحافظةِ وحدَه، و`false` عندَ الرفضِ أو الغيابِ أو الرمي", async () => {
    expect(await copyWaslaCode(MY_CODE, { writeText: async () => {} })).toBe(true);
    expect(
      await copyWaslaCode(MY_CODE, { writeText: () => Promise.reject(new Error("denied")) }),
    ).toBe(false);
    expect(await copyWaslaCode(MY_CODE, undefined)).toBe(false);
    expect(
      await copyWaslaCode(MY_CODE, {
        writeText: () => {
          throw new Error("NotAllowedError");
        },
      }),
    ).toBe(false);
    expect(await copyWaslaCode(MY_CODE, {} as unknown as Pick<Clipboard, "writeText">)).toBe(false);
  });

  for (const language of MINIAPP_LANGUAGES) {
    const t = miniAppTranslator(language);
    it(`عرضُ \`code_only\`: المعرّفُ وزرُّ النسخِ ظاهران، ولا QR ولا زرَّ تدوير · ${language}`, () => {
      const html = view({ kind: "code_only", waslaCode: MY_CODE }, language);
      expect(html).toContain(MY_CODE);
      expect(html).toContain(t("network.card.codeLabel"));
      expect(html).toContain(t("network.card.copy"));
      expect(html).toContain(t("network.card.qrUnavailable"));
      expect(html).not.toContain("<svg");
      expect(html).not.toContain(t("network.card.rotate"));
      expect(html).not.toContain(t("network.card.rotateConfirm"));
      expect(view({ kind: "code_only", waslaCode: MY_CODE }, language, "copied")).toContain(
        t("network.card.copied"),
      );
    });

    it(`WR-63: رفضُ النسخِ لا يُعرَضُ «تم النسخ» بل رسالةُ نسخٍ يدويٍّ والمعرّفُ باقٍ · ${language}`, () => {
      const card = parseWaslaCard(CARD);
      if (card === null) throw new Error("بطاقةٌ غيرُ مقروءة");
      for (const state of [
        { kind: "code_only", waslaCode: MY_CODE } as const,
        { kind: "ready", card } as const,
      ]) {
        const html = view(state, language, "failed");
        expect(html).not.toContain(t("network.card.copied"));
        expect(html).toContain(t("network.card.copyFailed"));
        expect(html).toContain(t("network.card.copy"));
        expect(html).toContain(state.kind === "ready" ? card.waslaCode : MY_CODE);
        const idle = view(state, language, "idle");
        expect(idle).not.toContain(t("network.card.copied"));
        expect(idle).not.toContain(t("network.card.copyFailed"));
      }
    });

    it(`فشلُ QR بلا معرّفٍ للمشاهد: الرسالةُ وحدَها بلا رمزٍ ولا نسخٍ ولا QR · ${language}`, () => {
      const html = view({ kind: "failed", failure: "qr_unavailable" }, language);
      expect(html).toContain(t("network.card.qrUnavailable"));
      expect(html).not.toContain("WSL-");
      expect(html).not.toContain(t("network.card.copy"));
      expect(html).not.toContain("<svg");
    });

    it(`السرُّ متوفّر: QR والمعرّفُ والنسخُ والتدويرُ كما كانت · ${language}`, () => {
      const card = parseWaslaCard(CARD);
      if (card === null) throw new Error("بطاقةٌ غيرُ مقروءة");
      const html = view({ kind: "ready", card }, language);
      expect(html).toContain("<svg");
      expect(html).toContain(card.waslaCode);
      expect(html).toContain(t("network.card.copy"));
      expect(html).toContain(t("network.card.rotate"));
      expect(html).not.toContain(t("network.card.qrUnavailable"));
    });
  }
});
