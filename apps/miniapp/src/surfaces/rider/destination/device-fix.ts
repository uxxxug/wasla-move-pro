/**
 * # قراءةُ موقعِ الجهازِ الحديثة — `LOC-TRUST-01`
 *
 * **الغرض:** «استخدم موقعي الحالي» كانَ يقرأُ `LocationManager.getLocation` وحدَه ثمّ يرمي
 * الدقّة. وعلى Telegram لـAndroid يُعيدُ ذلكَ موقعاً **راكداً** لا يتحدّثُ ما لم يُحرِّكْ
 * خدمةَ الموقعِ مصدرٌ آخر (Telegram-Mini-Apps/issues#56)، ولا يحملُ طابعاً زمنيّاً — فظهرَت
 * في PRD-008 نقطةٌ قربَ معلَمٍ بعيدٍ عن الراكبِ ولم يكنْ في الشاشةِ ما يُنذِر.
 *
 * فالترتيبُ هنا (`ADR 0031` §4 يُسمّي واجهةَ المتصفّحِ بديلاً):
 * ١) **`navigator.geolocation` أوّلاً** بـ`maximumAge: 0` و`enableHighAccuracy`: قراءةٌ جديدةٌ
 *    لا مُخبَّأة، ومعها الدقّةُ وطابعُ الالتقاطِ من المصدرِ نفسِه.
 * ٢) إن تعذّرَت (لا واجهةَ · رفضٌ · مهلة) فـTelegram — **ودقّتُه محفوظةٌ** وطابعُه `null`
 *    (حداثةٌ غيرُ مُثبَتة) فلا تبلغُ القراءةُ `GOOD` في سياسةِ `assessDeviceFix` أبداً.
 *
 * **ما لا يفعلُه عن قصد:** لا يُخبِّئُ قراءةً ولا يحفظُها، ولا يكتبُ إحداثيّةً في سجلٍّ أو
 * قياسٍ (لا PII). ولا يختلقُ موقعاً عندَ التعذّر: السببُ يُعادُ كما هو.
 *
 * **الحالة:** منفّذ فعلياً. **ينتمي إلى:** surfaces/rider/destination.
 */
import { initLocation, requestLocation } from "../../../tg/index.ts";
import { type DeviceFixResult, readBrowserFix } from "./browser-fix.ts";

export type { DeviceFix, DeviceFixResult } from "./browser-fix.ts";

/** `GeolocationPositionError.PERMISSION_DENIED`. */
const BROWSER_PERMISSION_DENIED = 1;

/**
 * `WR-51` (كشفَه E2E) — رفضَ الراكبُ إذنَ المتصفّحِ ثمّ لم يكنْ Telegram قادراً (إصدارٌ قديم أو
 * سطحُ مكتب): السببُ الحقيقيُّ «لم يُسمَح» لا «إصدارُك لا يتيح». وما سوى «لا مُضيفَ قادر» يبقى كما هو.
 */
export function refusalAfterBrowser(reason: string, browserDenied: boolean): string {
  const hostCannot =
    reason === "unsupported-version" || reason === "missing-api" || reason === "no-telegram";
  return browserDenied && hostCannot ? "browser-declined" : reason;
}

/** القراءةُ الافتراضيّة للشاشتين: المتصفّحُ أوّلاً ثمّ Telegram. */
export async function readFreshDeviceFix(): Promise<DeviceFixResult> {
  let browserDenied = false;
  const browser = await readBrowserFix(undefined, (code) => {
    if (code === BROWSER_PERMISSION_DENIED) browserDenied = true;
  });
  if (browser !== null) return browser;
  const inited = await initLocation();
  if (!inited.ok) return { ok: false, reason: refusalAfterBrowser(inited.reason, browserDenied) };
  const read = await requestLocation();
  if (!read.ok) return { ok: false, reason: read.reason };
  return {
    ok: true,
    lat: read.value.latitude,
    lng: read.value.longitude,
    accuracyM: read.value.horizontalAccuracy,
    // Telegram لا يُعيدُ طابعاً: لا يُختلَقُ «الآن» — الحداثةُ غيرُ مُثبَتة.
    capturedAtMs: null,
  };
}
