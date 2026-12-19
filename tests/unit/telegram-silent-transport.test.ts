/**
 * الغرض: `F-MP-RT-1` — `TELEGRAM_TRANSPORT=silent` يعني **صفرَ نداءٍ** إلى
 *   `api.telegram.org`: لا إرسالَ ولا `getMe` ولا تسجيلَ أوامرَ ولا ملفَّ بوتِ الشركاء
 *   ولا بوّابةَ القروب ولا مُرسِلَ العامل. وأنّ الإنتاجَ يرفضُ الصمتَ في المصنعِ أيضاً،
 *   وأنّ كلَّ نقطةِ دخولٍ تختارُ الناقلَ قبلَ بناءِ حاويتِها.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: tests/unit
 * يُتوقع أن يستخدمه لاحقاً: CI (`bun test tests/unit`).
 * ملاحظات مستقبلية: كلُّ مُنشئِ واجهةِ تلغرامَ جديدٍ يُضافُ إلى «المسارات» أدناه.
 *
 * **ولماذا يُعَدُّ `globalThis.fetch` لا ناقلٌ مُمرَّر؟** لأنّ العيبَ المُغلَقَ ههنا مساراتٌ
 * لم يكن يُمرَّرُ إليها شيء؛ فالعدُّ على الناقلِ العامِّ يرى كلَّ ما يخرجُ من العمليّة.
 * والضابطُ الموجبُ (الناقلُ الحقيقيُّ يُعَدُّ نداؤه) يُثبِتُ أنّ العدّادَ يرى فعلاً.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  grammyPartnersProfileApi,
  registerPartnersBotProfile,
} from "../../apps/gateway/src/bots/partners/index.ts";
import {
  grammyCommandRegistrar,
  registerBotCommands,
} from "../../apps/gateway/src/bots/shared/register-commands.ts";
import { grammyWarningSender } from "../../apps/workers/src/container.ts";
import { grammyTelegramSender } from "../../packages/infrastructure/notification/telegram-api-sender.ts";
import { grammyBroadcastApi } from "../../packages/infrastructure/notification/telegram-broadcast-sender.ts";
import {
  activeTelegramTransport,
  botUsernameProvider,
  createTelegramApi,
  resetTelegramGuardForTests,
  resetTelegramTransportForTests,
  selectTelegramTransport,
} from "../../packages/infrastructure/notification/telegram-client.ts";
import { grammyGroupJoinGate } from "../../packages/infrastructure/notification/telegram-join-gate.ts";
import { grammyLiveLocationChannel } from "../../packages/infrastructure/notification/telegram-live-location.ts";
import { grammyNoticeApi } from "../../packages/infrastructure/notification/telegram-notice-sender.ts";

const TOKEN = "123456:silent-transport-test-token";
const ROOT = join(import.meta.dir, "..", "..");

let calls: string[] = [];
const originalFetch = globalThis.fetch;

function installCountingFetch(): void {
  calls = [];
  globalThis.fetch = (async (input: unknown) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push(url);
    return new Response(
      JSON.stringify({ ok: true, result: { message_id: 1, username: "x_bot" } }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
  }) as unknown as typeof fetch;
}

const telegramCalls = (): string[] => calls.filter((u) => u.includes("api.telegram.org"));

/** كلُّ مسارٍ كانَ يخرجُ إلى تلغرامَ في الوضعِ الصامت قبلَ الإصلاح، ومعه ما سواه من مُنشئي `Api`. */
async function exerciseEveryTelegramPath(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};

  const sender = grammyTelegramSender(TOKEN);
  out["sender.sendMessage"] = await sender.sendMessage("42", "مرحبا", undefined);
  out["sender.sendPhoto"] = await sender.sendPhoto("42", "file", "c", undefined);
  out["sender.sendLocation"] = await sender.sendLocation("42", 24.7, 46.7);

  out["botUsernameProvider"] = await botUsernameProvider(TOKEN)();

  await registerBotCommands("driver", grammyCommandRegistrar(TOKEN), {
    mode: "miniapp",
    miniAppUrl: "https://app.example.test",
  });
  out["registerBotCommands"] = "done";

  out["partnersProfile"] = await registerPartnersBotProfile(
    grammyPartnersProfileApi(TOKEN),
    "https://app.example.test/partners",
  );

  const gate = grammyGroupJoinGate(TOKEN);
  out["gate.approve"] = await gate.approve("-100123", "42");
  out["gate.isGroupAdmin"] = await gate.isGroupAdmin?.("-100123", "42");
  out["gate.messageUser"] = await gate.messageUser("42", "نص");
  out["gate.registrationLink"] = await gate.registrationLink();

  out["workers.warning"] = await grammyWarningSender(TOKEN).send({ chatId: "42", text: "تحذير" });

  // بقيّةُ مُنشئي `Api`: تُبنى ويُنادى أبسطُ ما فيها؛ فإن خرجَ نداءٌ عدَّه العدّاد.
  const api = createTelegramApi(TOKEN);
  out["api.getMe"] = await api.getMe();
  out["api.setMyCommands"] = await api.setMyCommands([{ command: "start", description: "s" }]);
  void grammyNoticeApi(TOKEN);
  void grammyBroadcastApi(TOKEN);
  void grammyLiveLocationChannel(TOKEN);
  return out;
}

describe("F-MP-RT-1 — TELEGRAM_TRANSPORT=silent يعني صفرَ نداءٍ إلى api.telegram.org", () => {
  beforeEach(() => {
    resetTelegramTransportForTests();
    resetTelegramGuardForTests();
    installCountingFetch();
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetTelegramTransportForTests();
    resetTelegramGuardForTests();
  });

  it("كلُّ المساراتِ في الوضعِ الصامت: صفرُ نداء، ومعرّفاتُ رسائلَ سالبةٌ لا تلتبسُ بحقيقيّة", async () => {
    selectTelegramTransport({ telegramTransport: "silent", env: "development" });
    expect(activeTelegramTransport()).toBe("silent");

    const out = await exerciseEveryTelegramPath();

    expect(calls).toEqual([]);
    expect(Number(out["sender.sendMessage"])).toBeLessThan(0);
    expect(Number(out["sender.sendPhoto"])).toBeLessThan(0);
    // `getMe` الصامتُ بلا اسمٍ، فيسقطُ مُعطي الهويّةِ إلى `null` لا إلى اسمٍ مختلَق.
    expect(out["botUsernameProvider"]).toBeNull();
    expect(out["gate.isGroupAdmin"]).toBe(false);
  });

  it("ناقلٌ مُمرَّرٌ صراحةً لا يُفتحُ في الوضعِ الصامت (الدفاعُ الثاني)", async () => {
    selectTelegramTransport({ telegramTransport: "silent", env: "test" });
    let injected = 0;
    const api = createTelegramApi(TOKEN, {
      fetchImpl: (async () => {
        injected += 1;
        return new Response("{}");
      }) as unknown as typeof fetch,
    });
    await api.sendMessage(42, "x");
    expect(injected).toBe(0);
    expect(calls).toEqual([]);
  });

  it("ضابطٌ موجب: في الوضعِ الحقيقيِّ يرى العدّادُ النداءَ إلى api.telegram.org", async () => {
    selectTelegramTransport({ telegramTransport: "real", env: "development" });
    await grammyTelegramSender(TOKEN).sendMessage("42", "x", undefined);
    await botUsernameProvider(TOKEN)();
    expect(telegramCalls().length).toBe(2);
  });

  it("الإنتاجُ يرفضُ الصمتَ في المصنعِ أيضاً، ولا يتغيّرُ الناقلُ بعدَ الرفض", () => {
    expect(() =>
      selectTelegramTransport({ telegramTransport: "silent", env: "production" }),
    ).toThrow(/TELEGRAM_TRANSPORT/);
    expect(activeTelegramTransport()).toBe("real");
    expect(() =>
      selectTelegramTransport({ telegramTransport: "real", env: "production" }),
    ).not.toThrow();
  });
});

describe("F-MP-RT-1 — كلُّ نقطةِ دخولٍ تختارُ الناقلَ قبلَ بناءِ حاويتِها", () => {
  const entries = [
    { file: "apps/gateway/src/index.ts", build: "buildContainer(config" },
    { file: "apps/workers/src/index.ts", build: "buildWorkerContainer(config.value" },
    { file: "apps/admin/src/index.ts", build: "buildAdminContainer(config.value" },
  ] as const;

  for (const entry of entries) {
    it(`${entry.file}: selectTelegramTransport قبلَ ${entry.build}`, () => {
      const source = readFileSync(join(ROOT, entry.file), "utf8");
      const select = source.search(/^\s*selectTelegramTransport\(config(\.value)?\);/m);
      const build = source.indexOf(entry.build);
      expect(select).toBeGreaterThan(-1);
      expect(build).toBeGreaterThan(-1);
      expect(select).toBeLessThan(build);
    });
  }

  it("حاويةُ العاملِ تحترمُ TELEGRAM_TRANSPORT ولا تبني مُرسِلاً حقيقيّاً دائماً", () => {
    const source = readFileSync(join(ROOT, "apps/workers/src/container.ts"), "utf8");
    expect(source).toContain('config.telegramTransport === "silent" ? silentTelegramSender()');
    expect(source).not.toMatch(
      /withOutboundResilience\(grammyTelegramSender\(config\.(driver|rider)BotToken\)/,
    );
  });
});
