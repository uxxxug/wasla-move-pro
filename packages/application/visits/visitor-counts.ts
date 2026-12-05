/**
 * الغرض: `WR-58` (ADR 0320) — عدُّ زوّارِ البوتاتِ الثلاثةِ (الراكبُ والسائقُ والشركاء) وزوّارِ
 *   الموقعِ `app.waslareev.dpdns.org` لكلِّ شهرٍ ويومٍ — للوحةِ الإدارةِ.
 * الحالة: منفّذ فعلياً — 2026-11-22.
 * ينتمي إلى: packages/application/visits
 *
 * ## لماذا عدٌّ تقديريٌّ بلا صفوفٍ
 *
 * الزائرُ قبلَ التسجيلِ لا مدينةَ له، والقاعدةُ 0.4 (`city_id not null`) لا تُستثنى بتعليقٍ
 * (السابقةُ: عدّاداتُ حملاتِ الشركاءِ `WR-47`). فالعدُّ في Redis القائمِ (AOF، `noeviction`):
 * HyperLogLog لكلِّ (قناةٍ، شهرٍ) و(قناةٍ، يومٍ) يُضافُ إليه **بصمةُ HMAC** لا الهويّةُ، والسجلُّ
 * الاحتماليُّ لا يحفظُ البصمةَ نفسَها بل أقصى مواضعِ بِتّاتِها — فلا عنوانَ ولا معرّفَ تيليجرامَ
 * يُخزَّنُ أو يُستعادُ. وخطؤه المعياريُّ نحوُ 0.81% — مقبولٌ لسؤالِ «كم زارَنا هذا الشهر».
 *
 * ## ما يُعَدُّ «زيارةً»
 *
 * - **الموقع**: كلُّ طلبِ صفحةٍ (لا ملفِّ أصولٍ) يصلُ خادمَ الصفحاتِ عبرَ حافّةِ Cloudflare —
 *   `/start` (صفحةُ البدءِ) و`/partner` (لوحةُ الشركاءِ) وما سواهما التطبيقُ المصغَّر. والبصمةُ
 *   من (العنوانِ، المتصفّحِ)، فيُعَدُّ الزائرُ ولو لم يدخلْ أيَّ بوتٍ. والزواحفُ ومعايناتُ الروابطِ
 *   مستبعدةٌ بنصِّ المتصفّح.
 * - **البوت**: كلُّ تحديثٍ من إنسانٍ (رسالةٌ أو زرٌّ أو طلبُ انضمامٍ) يقبلُه ويبهوكُ البوتِ.
 *
 * ## من أين زارونا (`WR-59`، ADR 0321)
 *
 * دولةُ زائرِ الموقعِ ومدينتُه من ترويستَي حافّةِ Cloudflare (`CF-IPCountry` و`CF-IPCity`،
 * «Add visitor location headers»): عدٌّ مُجمَّعٌ (HyperLogLog لكلِّ دولةٍ ولكلِّ مدينةٍ في الشهر)
 * لا موقعَ لزائرٍ بعينِه. وتيليجرامُ لا يرسلُ موقعَ مستخدمِ البوت، فالتوزيعُ للموقعِ وحدَه.
 */

import { createHmac } from "node:crypto";

export const SITE_CHANNELS = ["site:start", "site:app", "site:partner"] as const;
export const BOT_CHANNELS = ["bot:rider", "bot:driver", "bot:partners"] as const;
export const VISIT_CHANNELS = [...SITE_CHANNELS, ...BOT_CHANNELS] as const;

export type SiteChannel = (typeof SITE_CHANNELS)[number];
export type BotChannel = (typeof BOT_CHANNELS)[number];
export type VisitChannel = (typeof VISIT_CHANNELS)[number];

/** البوتُ كما تسمّيه مساراتُ الويبهوك (`driver` · `rider` · `partners`). */
export type VisitBot = "rider" | "driver" | "partners";

export function botChannelOf(bot: VisitBot): BotChannel {
  return `bot:${bot}`;
}

const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

/** `YYYY-MM-DD` بتوقيتِ الرياض. */
export function riyadhDayKey(now: Date): string {
  return new Date(now.getTime() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

/** `YYYY-MM` بتوقيتِ الرياض. */
export function riyadhMonthKey(now: Date): string {
  return riyadhDayKey(now).slice(0, 7);
}

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isMonthKey(value: unknown): value is string {
  return typeof value === "string" && MONTH_PATTERN.test(value);
}

/** الشهرُ مُزاحاً بعددِ أشهرٍ (سالبٌ للسابق). */
export function shiftMonth(month: string, delta: number): string {
  const match = MONTH_PATTERN.exec(month);
  if (match === null) throw new Error("INVALID_MONTH");
  const index = Number(match[1]) * 12 + (Number(match[2]) - 1) + delta;
  const year = Math.floor(index / 12);
  const mon = (index % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(mon).padStart(2, "0")}`;
}

/** أيّامُ الشهرِ بالترتيبِ (`YYYY-MM-DD`). */
export function daysOfMonth(month: string): string[] {
  const match = MONTH_PATTERN.exec(month);
  if (match === null) throw new Error("INVALID_MONTH");
  const count = new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

/** امتدادُ ملفٍّ في آخرِ المسار — أصولٌ لا صفحات (`/favicon.ico`، `/manifest.json`…). */
const ASSET_PATH = /\.[a-z0-9]{1,8}$/i;

/**
 * قناةُ الموقعِ لمسارِ طلبٍ، أو `null` لما ليس صفحةً (أصولٌ، وسائطُ صفحةِ البدءِ، مساراتُ خدمة).
 */
export function siteChannelOf(rawPath: string): SiteChannel | null {
  const path = (rawPath.split(/[?#]/)[0] ?? "").toLowerCase();
  if (!path.startsWith("/")) return null;
  if (path === "/start" || path === "/start/") return "site:start";
  if (path === "/partner" || path === "/partner/") return "site:partner";
  if (path.startsWith("/start/") || path.startsWith("/assets/")) return null;
  if (/^\/(v1|internal|admin|webhook|track|api|storage|socket\.io|metrics)(\/|$)/.test(path)) {
    return null;
  }
  if (path === "/health" || path === "/ready") return null;
  if (ASSET_PATH.test(path)) return null;
  return "site:app";
}

/**
 * متصفّحاتٌ آليّةٌ لا تُعَدُّ زوّاراً: الزواحفُ ومعايناتُ الروابطِ (تيليجرام وواتساب وفيسبوك…)
 * وأدواتُ سطرِ الأوامرِ. والنصُّ الفارغُ آليٌّ أيضاً (فحوصُ الصحّةِ لا تحملُ متصفّحاً).
 */
const AUTOMATED_AGENT =
  /bot\b|bot\/|crawl|spider|slurp|preview|externalhit|facebookcatalog|whatsapp|telegrambot|discord|slack|skype|embedly|quora|pinterest|vkshare|w3c_validator|curl\/|wget\/|python|httpx|aiohttp|go-http|okhttp|java\/|libwww|node-fetch|undici|axios|headlesschrome|lighthouse|pagespeed|uptime|monitor|haproxy|kube-probe|scan/i;

export function isAutomatedAgent(agent: string | undefined | null): boolean {
  const value = (agent ?? "").trim();
  return value === "" || AUTOMATED_AGENT.test(value);
}

/**
 * `Sec-Fetch-Dest` يقولُ ما يطلبُه المتصفّحُ: الصفحةُ `document` (أو `iframe` حينَ يُضمَّنُ
 * التطبيقُ في تيليجرام ويب). غيابُه — متصفّحاتٌ أقدمُ وبعضُ عروضِ الويبِ — لا يُسقِطُ الزيارة.
 */
export function isPageNavigation(fetchDest: string | undefined | null): boolean {
  if (fetchDest === undefined || fetchDest === null || fetchDest === "") return true;
  return fetchDest === "document" || fetchDest === "iframe";
}

/** بصماتُ الزائرِ الثلاثُ: لليومِ وللشهرِ ولِما مضى كلِّه («زائرٌ جديد»). */
export interface VisitorFingerprints {
  readonly day: string;
  readonly month: string;
  readonly ever: string;
}

/**
 * HMAC(مفتاحٌ خادميٌّ، نطاقٌ|هويّة). الهويّةُ لا تُخزَّنُ ولا تُرسَلُ: البصمةُ تدخلُ السجلَّ
 * الاحتماليَّ وحدَه. وبصمةُ الموقعِ واحدةٌ لقنواتِه الثلاثِ، وبصمةُ البوتِ واحدةٌ لبوتاتِه
 * الثلاثةِ — فاتّحادُ القنواتِ («كلُّ زوّارِ الموقع») يُحسَبُ بلا عدٍّ مزدوج.
 */
export function visitorFingerprints(key: string, now: Date, identity: string): VisitorFingerprints {
  const sign = (scope: string) =>
    createHmac("sha256", key).update(`${scope}|${identity}`).digest("hex").slice(0, 32);
  return {
    day: sign(`d|${riyadhDayKey(now)}`),
    month: sign(`m|${riyadhMonthKey(now)}`),
    ever: sign("e"),
  };
}

/** مفتاحُ البصماتِ مشتقٌّ من سرِّ الجلسةِ بوسمٍ خاصٍّ — لا يُعادُ استعمالُ السرِّ نفسِه. */
export function visitorHashKey(sessionSecret: string): string {
  return createHmac("sha256", sessionSecret).update("wr58:visitors").digest("hex");
}

/** هويّةُ زائرِ الموقعِ: العنوانُ الأوّلُ في `X-Forwarded-For` والمتصفّح (مقطوعاً). */
export function siteVisitorIdentity(address: string, agent: string): string {
  return `site|${address}|${agent.slice(0, 256)}`;
}

/** هويّةُ زائرِ البوتِ: معرّفُ تيليجرام (رقمٌ لا اسمٌ). */
export function botVisitorIdentity(telegramId: string): string {
  return `tg|${telegramId}`;
}

/** الدولةُ مجهولةً: `XX` من Cloudflare، و`T1` (Tor) يُعامَلُ مثلَها. */
export const UNKNOWN_COUNTRY = "XX";

/** مكانُ الزائرِ كما تقدّرُه حافّةُ Cloudflare من عنوانه — لا يُخزَّنُ إلّا عدّاً مُجمَّعاً. */
export interface VisitPlace {
  /** رمزُ ISO 3166-1 بحرفين كبيرين، أو `XX`. */
  readonly country: string;
  /** اسمُ المدينةِ كما أرسلَته الحافّة (إنجليزيّاً غالباً)، أو `null`. */
  readonly city: string | null;
}

const CITY_NAME = /^[\p{L}\p{M}][\p{L}\p{M} '’.-]{0,58}[\p{L}\p{M}.]?$/u;

/**
 * قيمُ الترويسةِ تصلُ بايتاتٍ تقرؤُها بيئةُ التشغيلِ latin1؛ فالمدينةُ ذاتُ الحروفِ غيرِ اللاتينيّةِ
 * (São Paulo) تُعادُ إلى UTF-8، وما لا يُشبِهُ اسمَ مدينةٍ يُسقَطُ ويبقى البلد.
 */
function cityFrom(raw: string | undefined | null): string | null {
  let value = (raw ?? "").trim();
  if (value === "") return null;
  const codes = [...value].map((ch) => ch.codePointAt(0) ?? 0);
  if (codes.some((c) => c > 0x7f) && codes.every((c) => c <= 0xff)) {
    try {
      const bytes = Uint8Array.from(codes);
      value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      // ليست UTF-8 — تبقى كما وصلت، والنمطُ يحكم.
    }
  }
  value = value.replace(/\s+/g, " ");
  return CITY_NAME.test(value) ? value : null;
}

/** يُطبِّعُ ترويستَي الحافّة. الدولةُ دائماً (`XX` إن غابت)، والمدينةُ إن صلحت. */
export function visitPlaceOf(
  country: string | undefined | null,
  city: string | undefined | null,
): VisitPlace {
  const code = (country ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || code === "XX" || code === "T1") {
    return { country: UNKNOWN_COUNTRY, city: null };
  }
  return { country: code, city: cityFrom(city) };
}

export interface VisitPlaceCity {
  readonly city: string;
  readonly uniqueVisitors: number;
}

export interface VisitPlaceCountry {
  /** رمزُ ISO أو `XX`. */
  readonly country: string;
  readonly uniqueVisitors: number;
  /** المدنُ من الأكثرِ زوّاراً؛ ومن لم تُعرَف مدينتُه يُعَدُّ في البلدِ وحدَه. */
  readonly cities: readonly VisitPlaceCity[];
}

export interface VisitDay {
  readonly day: string;
  readonly uniqueVisitors: number;
  readonly views: number;
}

export interface ChannelMonth {
  readonly channel: VisitChannel;
  /** زوّارٌ فريدونَ في الشهر (تقديرٌ، خطأٌ نحوُ 1%). */
  readonly uniqueVisitors: number;
  /** زوّارٌ لم يُرَوا قبلَ هذا الشهرِ قطّ (تقديريٌّ أيضاً). */
  readonly newVisitors: number;
  /** الزياراتُ كلُّها (صفحاتٌ للموقعِ، رسائلُ وأزرارٌ للبوت). */
  readonly views: number;
  readonly days: readonly VisitDay[];
}

export interface VisitMonthReport {
  readonly month: string;
  readonly channels: readonly ChannelMonth[];
  /** اتّحادُ قنواتِ الموقعِ — الزائرُ الواحدُ يُعَدُّ مرّةً ولو فتحَ الصفحتين. */
  readonly siteUnique: number;
  /** اتّحادُ البوتاتِ الثلاثة. */
  readonly botsUnique: number;
  /** زوّارُ الموقعِ الجددُ هذا الشهر (لم يُرَوا في أيِّ قناةٍ منه قبلُ). */
  readonly siteNew: number;
  readonly botsNew: number;
  readonly siteDays: readonly VisitDay[];
  readonly botsDays: readonly VisitDay[];
  /** زوّارُ الموقعِ الفريدونَ حسبَ الدولةِ ثمّ المدينة، من الأكثر؛ والمجهولُ آخراً. */
  readonly places: readonly VisitPlaceCountry[];
}

export interface VisitCounterStore {
  /** يسجّلُ زيارةً. الفشلُ `false` لا رميٌ: العدُّ لا يُسقِطُ رحلةَ زائر. */
  record(channel: VisitChannel, identity: string, at?: Date, place?: VisitPlace): Promise<boolean>;
  /** تقريرُ شهرٍ، أو `null` إن تعذّرت القراءة. */
  month(month: string): Promise<VisitMonthReport | null>;
  /** الأشهرُ التي فيها عدٌّ، من الأحدث. */
  months(): Promise<readonly string[] | null>;
}
