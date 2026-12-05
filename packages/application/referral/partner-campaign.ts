/**
 * الغرض: تتبّعُ حملاتِ استقطابِ الشركاءِ (`WR-47`) — من أيِّ منصّةٍ جاءَ زائرُ بوّابةِ الشركاءِ،
 *   وكم منهم فتحَ اللوحةَ وبدأ التسجيلَ وأكملَه. منطقٌ نقيٌّ: ترميزُ مصدرِ الحملةِ في معاملِ
 *   `start` لتيليجرامَ وفي عنوانِ اللوحةِ، وقراءتُه منهما، وتحقّقُ أحداثِ القمع.
 * الحالة: منفّذ فعلياً — البند `WR-47`.
 * ينتمي إلى: packages/application/referral
 * يُتوقع أن يستخدمه لاحقاً: `apps/gateway/src/routes/referral.ts` · `apps/gateway/src/routes/partners-webhook.ts` ·
 *   `packages/application/bots/partners-bot.ts` · `deploy/casaos/start-media/partner.js` (المرآةُ نفسُها بلا استيراد)
 *
 * قراراتٌ (`ADR 0310`):
 *   ١) **مصدرُ الحملةِ غيرُ معرّفِ المسوّقِ**: هذا يقولُ «من أيِّ منصّةٍ عرفَ الزائرُ برنامجَ الشركاء»،
 *      وكودُ الإحالةِ (`WR-45`) يقولُ «مَن أحالَ هذا السائقَ أو العميلَ». لا يلتقيانِ في جدولٍ
 *      ولا في معاملٍ: معاملُ `start` لبوتِ الشركاءِ يبدأُ بـ`partner` ولا يحملُ كوداً، وجدولُ
 *      الأحداثِ لا يعرفُ `referral_codes` ولا `referral_attributions`.
 *   ٢) **لا هويّةَ في الحدث**: عدّاداتٌ مجمَّعةٌ في Redis لا صفوفٌ؛ وبصمةُ الزائرِ هاشٌ بمفتاحٍ ويومٍ، فتُميَّزُ
 *      الزياراتُ الفريدةُ في اليومِ ولا يُتتبَّعُ إنسانٌ عبرَ الأيّامِ. ولا معرّفَ تيليجرامَ يُخزَّن.
 *   ٣) **قائمةٌ مغلقةٌ**: المصادرُ والمراحلُ والحملةُ أنماطٌ محدودةٌ، وما خرجَ عنها يُقرأُ `other`
 *      أو يُرفَضُ — لا نصٌّ حرٌّ يكتبُه مجهولٌ في القاعدة.
 */

/** المنصّاتُ المعروفةُ بترميزِها القصيرِ (حروفُ معاملِ `start` محدودةٌ بـ64). */
export const PARTNER_CAMPAIGN_SOURCES = {
  ig: "instagram",
  fb: "facebook",
  tt: "tiktok",
  tg: "telegram",
  wa: "whatsapp",
  xx: "other",
} as const;
export type PartnerCampaignSourceCode = keyof typeof PARTNER_CAMPAIGN_SOURCES;
export type PartnerCampaignSource = (typeof PARTNER_CAMPAIGN_SOURCES)[PartnerCampaignSourceCode];

/** مراحلُ القمعِ بترتيبِها: زيارةٌ ← ضغطُ زرِّ تيليجرامَ ← بدءُ البوتِ ← فتحُ اللوحةِ ← بدءُ التسجيلِ ← إكمالُه. */
export const PARTNER_CAMPAIGN_STAGES = [
  "landing_visit",
  "telegram_click",
  "bot_start",
  "panel_open",
  "register_start",
  "register_complete",
] as const;
export type PartnerCampaignStage = (typeof PARTNER_CAMPAIGN_STAGES)[number];

/** المراحلُ التي يُبلِغُ بها المتصفّحُ — `bot_start` من الويبهوكِ و`register_complete` من مسارِ التسجيلِ. */
export const CLIENT_REPORTED_STAGES: readonly PartnerCampaignStage[] = [
  "landing_visit",
  "telegram_click",
  "panel_open",
  "register_start",
];

/** مفتاحُ الحملةِ: حروفٌ صغيرةٌ وأرقامٌ و`_`، حتّى 24 — كـ`wr47_launch`. */
const CAMPAIGN_KEY = /^[a-z0-9_]{1,24}$/;

export interface PartnerCampaignRef {
  readonly source: PartnerCampaignSource;
  /** مفتاحُ الحملةِ أو `null` حينَ لا يُعرَف. */
  readonly campaign: string | null;
}

const SOURCE_BY_NAME: Readonly<Record<string, PartnerCampaignSource>> = {
  instagram: "instagram",
  ig: "instagram",
  facebook: "facebook",
  fb: "facebook",
  meta: "facebook",
  tiktok: "tiktok",
  tt: "tiktok",
  telegram: "telegram",
  tg: "telegram",
  whatsapp: "whatsapp",
  wa: "whatsapp",
};

/** اسمُ مصدرٍ من `utm_source` أو ترميزٍ قصيرٍ — ما لا يُعرَفُ يُقرأُ `other`، والفراغُ `null`. */
export function partnerCampaignSourceOf(raw: unknown): PartnerCampaignSource | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().toLowerCase();
  if (name === "") return null;
  return SOURCE_BY_NAME[name] ?? "other";
}

/** مفتاحُ حملةٍ صالحٌ أو `null`. */
export function partnerCampaignKeyOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase();
  return CAMPAIGN_KEY.test(key) ? key : null;
}

/** المرحلةُ إن كانت من القائمةِ المغلقةِ. */
export function partnerCampaignStageOf(raw: unknown): PartnerCampaignStage | null {
  return typeof raw === "string" && (PARTNER_CAMPAIGN_STAGES as readonly string[]).includes(raw)
    ? (raw as PartnerCampaignStage)
    : null;
}

function sourceCodeOf(source: PartnerCampaignSource): PartnerCampaignSourceCode {
  const entry = Object.entries(PARTNER_CAMPAIGN_SOURCES).find(([, name]) => name === source);
  return (entry?.[0] ?? "xx") as PartnerCampaignSourceCode;
}

/**
 * معاملُ `start` لبوتِ الشركاءِ: `partner` وحدَه، أو `partner-<src>` أو `partner-<src>-<campaign>`.
 * لا كودَ إحالةٍ فيه البتّة (القرارُ ١).
 */
export function partnerStartPayload(ref: PartnerCampaignRef | null): string {
  if (ref === null) return "partner";
  const code = sourceCodeOf(ref.source);
  return ref.campaign === null ? `partner-${code}` : `partner-${code}-${ref.campaign}`;
}

/** قراءةُ معاملِ `start` — `null` حينَ لا مصدرَ (الرابطُ العامُّ `partner` أو نصٌّ آخر). */
export function partnerCampaignFromStartPayload(payload: unknown): PartnerCampaignRef | null {
  if (typeof payload !== "string") return null;
  const match = /^partner-([a-z]{2})(?:-([a-z0-9_]{1,24}))?$/.exec(payload.trim());
  if (match === null) return null;
  const code = match[1] as string;
  if (!(code in PARTNER_CAMPAIGN_SOURCES)) return null;
  return {
    source: PARTNER_CAMPAIGN_SOURCES[code as PartnerCampaignSourceCode],
    campaign: match[2] ?? null,
  };
}

/** عنوانُ اللوحةِ معَ مصدرِ الحملةِ (`?src=ig&cmp=wr47_launch`) — فلا يضيعُ المصدرُ بعدَ تيليجرام. */
export function partnerPanelUrlWithCampaign(
  panelUrl: string | null,
  ref: PartnerCampaignRef | null,
): string | null {
  if (panelUrl === null || ref === null) return panelUrl;
  try {
    const url = new URL(panelUrl);
    url.searchParams.set("src", sourceCodeOf(ref.source));
    if (ref.campaign !== null) url.searchParams.set("cmp", ref.campaign);
    return url.toString();
  } catch {
    return panelUrl;
  }
}

/** حدثٌ تحقَّقَ منه — ما يُكتَبُ في `partner_campaign_events`. */
export interface PartnerCampaignEvent {
  readonly source: PartnerCampaignSource;
  readonly campaign: string | null;
  readonly stage: PartnerCampaignStage;
  /** بصمةُ زائرٍ يوميّةٌ (هاشٌ بمفتاحٍ) أو `null`. */
  readonly visitorHash: string | null;
}

/** المنفذُ — الكتابةُ وقراءةُ القمعِ. فشلُ الكتابةِ لا يُسقِطُ رحلةَ المستخدمِ أبداً. */
export interface PartnerCampaignStore {
  record(event: PartnerCampaignEvent): Promise<boolean>;
}

/** جسمُ حدثٍ من المتصفّحِ ← حدثٌ صالحٌ أو `null` (مرحلةٌ لا يُبلِغُ بها المتصفّحُ تُرفَض). */
export function clientCampaignEventOf(
  body: unknown,
  visitorHash: string | null,
): PartnerCampaignEvent | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const stage = partnerCampaignStageOf(record.stage);
  if (stage === null || !CLIENT_REPORTED_STAGES.includes(stage)) return null;
  const source = partnerCampaignSourceOf(record.src);
  if (source === null) return null;
  return { source, campaign: partnerCampaignKeyOf(record.cmp), stage, visitorHash };
}

/** يومُ الرياضِ (`YYYY-MM-DD`) — تتبدّلُ عندَه بصمةُ الزائرِ فلا تتبّعَ عبرَ الأيّام. */
export function riyadhDayOf(now: Date): string {
  return new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
