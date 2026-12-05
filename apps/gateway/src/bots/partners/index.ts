/**
 * الغرض: ضبطُ ملفِّ بوتِ «شركاء وصلة» عند تيليجرامَ عند الإقلاعِ — الاسمُ والوصفُ والأوامرُ
 *   الثلاثةُ وزرُّ القائمةِ الدائمُ (`web_app` إلى `/partner`) — من الكودِ لا يدويّاً من BotFather،
 *   فيُستعادُ كلُّه بعدَ تبديلِ الرمزِ.
 * الحالة: منفّذ فعلياً — `WR-46` · `ADR 0309`.
 * ينتمي إلى: apps/gateway/src/bots/partners
 * يستخدمه: apps/gateway/src/index.ts عند الإقلاعِ (غيرُ حاجزٍ: فشلُه يُسجَّلُ ولا يُسقِطُ البوابة).
 *
 * لا يلمسُ هذا الملفُّ ويبهوكاً: `setWebhook` لهذا البوتِ خطوةُ نشرٍ مرّةً واحدةً بسرِّه المستقلِّ،
 * ولا يُنادى `setWebhook` لبوتَي السائقِ والعميلِ من هنا أبداً.
 *
 * وتيليجرامُ يحدُّ معدَّلَ `setMyName`/`setMyDescription` تشدّداً، وكلُّ نسخةِ بوّابةٍ تُقلِعُ تنادي
 * هذا: فيُقرأُ الحاليُّ أوّلاً ولا يُكتَبُ إلّا ما اختلفَ.
 */

import {
  PARTNERS_BOT_DISPLAY_NAME,
  partnersBotCommandsFor,
  partnersBotProfiles,
} from "../../../../../packages/application/bots/partners-bot.ts";
import { createTelegramApi } from "../../../../../packages/infrastructure/notification/telegram-client.ts";

/** منفذُ ملفِّ البوتِ — grammY في الإنتاجِ ومزدوجٌ في الاختبارِ. `language` = `null` للافتراضيِّ. */
export interface PartnersProfileApi {
  getName(language: string | null): Promise<string>;
  setName(name: string, language: string | null): Promise<void>;
  getDescription(language: string | null): Promise<string>;
  setDescription(text: string, language: string | null): Promise<void>;
  getShortDescription(language: string | null): Promise<string>;
  setShortDescription(text: string, language: string | null): Promise<void>;
  setCommands(
    commands: readonly { readonly command: string; readonly description: string }[],
    language: string | null,
  ): Promise<void>;
  setMenuButton(text: string, url: string): Promise<void>;
}

function lang(language: string | null): Record<string, never> {
  // نوعُ grammY يقيّدُ `language_code` بقائمةٍ ثابتةٍ؛ ولغاتُنا رموزُ ISO صحيحةٌ (ar/en/ur).
  return (language === null ? {} : { language_code: language }) as never;
}

export function grammyPartnersProfileApi(token: string): PartnersProfileApi {
  const api = createTelegramApi(token);
  return {
    getName: async (l) => (await api.getMyName(lang(l))).name,
    setName: async (name, l) => {
      await api.setMyName(name, lang(l));
    },
    getDescription: async (l) => (await api.getMyDescription(lang(l))).description,
    setDescription: async (text, l) => {
      await api.setMyDescription(text, lang(l));
    },
    getShortDescription: async (l) => (await api.getMyShortDescription(lang(l))).short_description,
    setShortDescription: async (text, l) => {
      await api.setMyShortDescription(text, lang(l));
    },
    setCommands: async (commands, l) => {
      await api.setMyCommands(
        commands.map((c) => ({ command: c.command, description: c.description })),
        lang(l),
      );
    },
    setMenuButton: async (text, url) => {
      await api.setChatMenuButton({ menu_button: { type: "web_app", text, web_app: { url } } });
    },
  };
}

/** ما كُتِبَ فعلاً — للسجلِّ والاختبارِ. */
export interface PartnersProfileOutcome {
  readonly written: readonly string[];
}

/**
 * يضبطُ الملفَّ كاملاً. والعربيّةُ هيَ الافتراضيُّ (بلا لغةٍ) لأنّها لغةُ التشغيلِ، فصاحبُ عميلٍ
 * بلغةٍ رابعةٍ يرى العربيّةَ لا فراغاً.
 */
export async function registerPartnersBotProfile(
  api: PartnersProfileApi,
  panelUrl: string,
): Promise<PartnersProfileOutcome> {
  const written: string[] = [];
  const profiles = partnersBotProfiles();
  const arabic = profiles.find((p) => p.language === "ar") ?? profiles[0];
  const targets: readonly { readonly language: string | null; readonly source: string }[] = [
    { language: null, source: "ar" },
    ...profiles.map((p) => ({ language: p.language, source: p.language })),
  ];

  for (const target of targets) {
    const profile = profiles.find((p) => p.language === target.source) ?? arabic;
    if (profile === undefined) continue;
    const tag = target.language ?? "default";
    // الاسمُ واحدٌ بكلِّ اللغاتِ، فيُضبَطُ للافتراضيِّ وحدَه ويرثُه الباقي.
    if (target.language === null && (await api.getName(null)) !== PARTNERS_BOT_DISPLAY_NAME) {
      await api.setName(PARTNERS_BOT_DISPLAY_NAME, null);
      written.push(`name:${tag}`);
    }
    if ((await api.getDescription(target.language)) !== profile.description) {
      await api.setDescription(profile.description, target.language);
      written.push(`description:${tag}`);
    }
    if ((await api.getShortDescription(target.language)) !== profile.shortDescription) {
      await api.setShortDescription(profile.shortDescription, target.language);
      written.push(`short:${tag}`);
    }
    await api.setCommands(partnersBotCommandsFor(target.source), target.language);
    written.push(`commands:${tag}`);
  }
  await api.setMenuButton(arabic?.menuButtonText ?? "", panelUrl);
  written.push("menu_button");
  return { written };
}
