/**
 * الغرض: منطقُ بوتِ «شركاء وصلة» (`WASLA Partners`) — بوتٌ ثالثٌ مستقلٌّ للمسوّقينَ وحدَهم:
 *   يرحّبُ، ويشرحُ، ويفتحُ لوحةَ الشركاءِ القائمةَ (`/partner`) زرَّ `web_app` داخلَ تيليجرامَ.
 *   لا يسجّلُ سائقاً ولا عميلاً، ولا يكتبُ حالةً، ولا يحسبُ عمولةً: التسجيلُ واللوحةُ والإحالاتُ
 *   كلُّها في منظومةِ الإحالاتِ القائمةِ خلفَ `/partner` بجلسةِ `initData` الموقَّعةِ.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: packages/application/bots
 * يُتوقع أن يستخدمه لاحقاً: `apps/gateway/src/bots/partners/index.ts`
 *
 * دالّةٌ نقيّةٌ من التحديثِ إلى الردِّ — لا شبكةَ ولا ساعةَ ولا قاعدةَ — فيُختبَرُ كلُّ أمرٍ وكلُّ
 * لغةٍ بلا تيليجرام. والنصوصُ كلُّها من قاموسِ البوتاتِ (`partners.*`) بالعربيّةِ والإنجليزيّةِ
 * والأرديّةِ، ولغةُ الردِّ من وسمِ عميلِ تيليجرامَ (`from.language_code`).
 */

import { SUPPORTED_LANGUAGES } from "../../domain/i18n-translation/index.ts";
import { initialLanguageFromHint, translate } from "../../shared/i18n/index.ts";
import {
  type PartnerCampaignRef,
  partnerCampaignFromStartPayload,
  partnerPanelUrlWithCampaign,
} from "../referral/partner-campaign.ts";
import { marketerRecruitCodeFromPayload } from "../referral/referral-links.ts";

/** الأوامرُ الثلاثةُ المعلنةُ في قائمةِ البوتِ. */
export const PARTNERS_BOT_COMMANDS = ["start", "help", "partner"] as const;
export type PartnersBotCommand = (typeof PARTNERS_BOT_COMMANDS)[number];

/** اسمُ البوتِ في تيليجرامَ — هويّةٌ واحدةٌ بكلِّ اللغاتِ كما أمرَ المالكُ. */
export const PARTNERS_BOT_DISPLAY_NAME = "WASLA Partners | شركاء وصلة";

/** معرّفُ مصدرِ المصادقةِ لجلساتِ هذا البوتِ (`VerifiedTelegramIdentity.bot`). */
export const PARTNERS_BOT_AUDIENCE = "partners";

/** مسارُ لوحةِ الشركاءِ القائمةِ على نطاقِ الميني‌آبِ — لا لوحةٌ ثانيةٌ. */
export const PARTNER_PANEL_PATH = "/partner";

/** عنوانُ لوحةِ الشركاءِ من أصلِ الميني‌آبِ: `https://<host>/partner` — أو `null` بلا أصلٍ صالح. */
export function partnerPanelUrl(miniAppOrigin: string | null): string | null {
  if (miniAppOrigin === null) return null;
  try {
    const url = new URL(miniAppOrigin);
    if (url.protocol !== "https:") return null;
    return `${url.origin}${PARTNER_PANEL_PATH}`;
  } catch {
    return null;
  }
}

/** ما يحتاجُه المنطقُ من تحديثِ تيليجرامَ — حقولٌ قليلةٌ لا الكائنُ كاملاً. */
interface PartnersUpdateShape {
  readonly message?: {
    readonly text?: unknown;
    readonly chat?: { readonly id?: unknown; readonly type?: unknown };
    readonly from?: {
      readonly id?: unknown;
      readonly language_code?: unknown;
      readonly is_bot?: unknown;
    };
  };
}

/** ردٌّ واحدٌ يُرسَلُ بـ`sendMessage`. */
export interface PartnersBotReply {
  readonly chatId: string;
  readonly text: string;
  readonly language: string;
  /** لوحةُ أزرارٍ مضمَّنةٌ بزرِّ `web_app` واحدٍ — أو بلا زرٍّ حينَ لا عنوانَ للّوحة. */
  readonly replyMarkup: {
    readonly inline_keyboard: readonly (readonly {
      readonly text: string;
      readonly web_app: { readonly url: string };
    }[])[];
  } | null;
  /** الأمرُ الذي أنتجَ الردَّ — للسجلِّ (بلا معرّفاتٍ ولا نصِّ المستخدم). */
  readonly command: PartnersBotCommand | "other";
  /** `WR-47`: مصدرُ الحملةِ من معاملِ `/start partner-<src>` — أو `null`. يُمرَّرُ إلى عنوانِ اللوحة. */
  readonly campaign: PartnerCampaignRef | null;
  /**
   * `WR-48`: كودُ صاحبِ الدعوةِ من `/start partner_<CODE>` — أو `null`. يُسجَّلُ زيارةً
   * بهويّةِ المُرسِلِ (`fromId`) خادميّاً، ويُمرَّرُ إلى اللوحةِ `?inv=CODE` احتياطاً.
   */
  readonly inviteCode: string | null;
  /** معرّفُ المُرسِلِ منَ التحديثِ الموثَّقِ بسرِّ الويبهوك — لا يُعرَضُ ولا يُسجَّلُ خاماً. */
  readonly fromId: string | null;
}

/** كودُ الدعوةِ في `/start partner_ABC123` — لا غيرُه منَ الأوامرِ يحملُه. */
export function partnersStartInviteOf(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const parts = text.trim().split(/\s+/);
  const name = ((parts[0] ?? "").slice(1).split("@")[0] ?? "").toLowerCase();
  if (name !== "start") return null;
  return marketerRecruitCodeFromPayload(parts[1]);
}

/** عنوانُ اللوحةِ معَ كودِ الدعوةِ `?inv=CODE` — الكودُ العامُّ وحدَه. */
export function partnerPanelUrlWithInvite(
  panelUrl: string | null,
  code: string | null,
): string | null {
  if (panelUrl === null || code === null) return panelUrl;
  try {
    const url = new URL(panelUrl);
    url.searchParams.set("inv", code);
    return url.toString();
  } catch {
    return panelUrl;
  }
}

/** مصدرُ الحملةِ في `/start partner-ig-wr47_launch` — لا غيرُه منَ الأوامرِ يحملُه. */
export function partnersStartCampaignOf(text: unknown): PartnerCampaignRef | null {
  if (typeof text !== "string") return null;
  const parts = text.trim().split(/\s+/);
  const name = ((parts[0] ?? "").slice(1).split("@")[0] ?? "").toLowerCase();
  if (name !== "start") return null;
  return partnerCampaignFromStartPayload(parts[1]);
}

/** يقرأُ الأمرَ من نصِّ الرسالةِ: `/start` و`/start partner` و`/partner@OVVVOG_BOT`… */
export function partnersCommandOf(text: unknown): PartnersBotCommand | "other" | null {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return "other";
  const head = trimmed.slice(1).split(/\s+/)[0] ?? "";
  const name = (head.split("@")[0] ?? "").toLowerCase();
  return (PARTNERS_BOT_COMMANDS as readonly string[]).includes(name)
    ? (name as PartnersBotCommand)
    : "other";
}

const BODY_KEY: Readonly<Record<PartnersBotCommand | "other", string>> = {
  start: "partners.welcome",
  help: "partners.help",
  partner: "partners.partner",
  other: "partners.other",
};

/**
 * الردُّ على تحديثٍ — أو `null` لما لا يُجابُ: تحديثٌ بلا رسالةٍ نصّيّةٍ، أو محادثةٌ غيرُ خاصّةٍ
 * (البوتُ لا يعملُ في القروباتِ)، أو مُرسِلٌ هوَ بوتٌ.
 */
export function partnersBotReply(
  update: unknown,
  options: { readonly panelUrl: string | null },
): PartnersBotReply | null {
  if (typeof update !== "object" || update === null) return null;
  const message = (update as PartnersUpdateShape).message;
  if (message === undefined || message === null) return null;
  if (message.from?.is_bot === true) return null;
  const chatId = message.chat?.id;
  if (typeof chatId !== "number" && typeof chatId !== "string") return null;
  if (message.chat?.type !== "private") return null;
  const command = partnersCommandOf(message.text);
  if (command === null) return null;
  const hint = typeof message.from?.language_code === "string" ? message.from.language_code : null;
  const language = initialLanguageFromHint(hint);
  const campaign = command === "start" ? partnersStartCampaignOf(message.text) : null;
  const inviteCode = command === "start" ? partnersStartInviteOf(message.text) : null;
  const text = translate(
    language,
    inviteCode === null ? BODY_KEY[command] : "partners.welcome_invited",
  );
  const panelUrl = partnerPanelUrlWithInvite(
    partnerPanelUrlWithCampaign(options.panelUrl, campaign),
    inviteCode,
  );
  const rawFrom = message.from?.id;
  const fromId =
    (typeof rawFrom === "number" && Number.isSafeInteger(rawFrom) && rawFrom > 0) ||
    (typeof rawFrom === "string" && /^[0-9]{1,19}$/.test(rawFrom))
      ? String(rawFrom)
      : null;
  const replyMarkup =
    panelUrl === null
      ? null
      : {
          inline_keyboard: [
            [
              {
                text: translate(language, "partners.open_button"),
                web_app: { url: panelUrl },
              },
            ],
          ],
        };
  return {
    chatId: String(chatId),
    text,
    language,
    replyMarkup,
    command,
    campaign,
    inviteCode,
    fromId,
  };
}

/** وصفُ أمرٍ في قائمةِ تيليجرامَ بلغةٍ. */
export function partnersBotCommandsFor(
  language: string,
): readonly { readonly command: PartnersBotCommand; readonly description: string }[] {
  return PARTNERS_BOT_COMMANDS.map((command) => ({
    command,
    description: translate(language, `partners.command.${command}`),
  }));
}

/** ملفُّ البوتِ في تيليجرامَ بكلِّ لغةٍ مدعومةٍ (`setMyDescription` · `setMyShortDescription`). */
export interface PartnersBotProfile {
  readonly language: string;
  readonly description: string;
  readonly shortDescription: string;
  readonly menuButtonText: string;
}

export function partnersBotProfiles(): readonly PartnersBotProfile[] {
  return SUPPORTED_LANGUAGES.map((language) => ({
    language,
    description: translate(language, "partners.profile.description"),
    shortDescription: translate(language, "partners.profile.short"),
    menuButtonText: translate(language, "partners.menu_button"),
  }));
}
