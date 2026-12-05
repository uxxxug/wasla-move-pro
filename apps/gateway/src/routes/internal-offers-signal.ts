/**
 * الغرض: مسارُ الإشارةِ الداخليُّ للوحةِ العروضِ — نداءٌ من شوطِ تسليمِ
 *   الإشعاراتِ (العاملُ) إلى البوابةِ: «هل السائقُ متصلٌ؟ بُثَّتْ لهُ إشارةُ
 *   اللوحِ». `LOAD-01 Recovery` (المرحلة 6-استكمال — الجدارُ الثاني).
 * الحالة: منفَّذٌ فعليّاً — إشارةُ العروضِ كانَ بلا مستدعي (كودٌ ميتٌ).
 * ينتمي إلى: apps/gateway/src/routes
 * يُستخدم من: `apps/workers/src/jobs/deliver-notifications.ts` عبرَ التبعيةِ.
 *
 * ## ولِمَ سرٌّ مشتركٌ ومهلةٌ قصيرةٌ
 *
 * هذا مسارُ خدمةٍ لخدمةٍ لا مسارَ عميلٍ: لا جلسةَ ولا رمزَ مستخدمٍ — سِرٌّ
 * مشتركٌ بينَ العاملِ والبوابةِ (`INTERNAL_SIGNAL_SECRET`) في ترويسةٍ، ومهلةُ
 * نداءٍ قصيرةٌ عندَ الطالبِ (2ث) كي لا يُعلَّقَ شوطُ التسليمِ على بوابةٍ
 * بطيئةٍ: فشلُ الإشارةِ = «لم تُبَثّ» (بطاقةُ البوتِ تنالُ فرصتها) لا فشلَ
 * صفٍّ. و`emitted: false` للغيرِ متصلٍ — فالانتظارُ للمتصلِ وحدَهُ.
 *
 * ## وما لا يفعلُه هذا المسارُ عن قصدٍ
 *
 *   ــ **لا يُغيّرُ حالةَ عرضٍ ولا صفَّ صادرٍ**: بثُّ إشارةٍ تحديثٍ فحسب.
 *   ــ **لا يقبلَ معرّفَ سائقٍ منَ الجسمِ**: الهويةَ يحلُّها الطالبُ (العاملُ)
 *      من القاعدةِ — هنا معرّفُ تيليجرامَ المستخرَجُ لا يُصدَّقُ منَ الغيبِ.
 *   ــ **لا يُخفّي انقطاعَ القناةِ**: غيابُ السرِّ = `503` معلَنٌ (المسارُ
 *      معطَّلٌ لا مفتوحٌ لكلِّ أحدٍ).
 */
import { Hono } from "hono";
import { type OrderCallEvent, readCallSignal } from "../realtime/chat-channel.ts";

export interface InternalOffersSignalDependencies {
  /** `LOAD-01 Recovery` — فحصُ الاتصالِ وبثُّ الإشارةِ (قناةُ العروضِ). */
  readonly isDriverConnected: (telegramUserId: string) => boolean;
  readonly notifyDriver: (telegramUserId: string) => void;
  /** السرُّ المشتركُ — غيابُه يعطّلُ المسارَ (503) لا يفتحُه لكلِّ أحدٍ. */
  readonly secret: string | null;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
  /** ADR 0287 — غرفةُ أحداثِ رحلةِ الراكبِ؛ غيابُها = المسارُ غيرُ مُركَّبٍ. */
  readonly rider?: {
    readonly isRiderConnected: (telegramUserId: string) => boolean;
    readonly notifyRider: (telegramUserId: string, orderId: string) => void;
  };
  /**
   * تعدُّدُ النسخ (2026-10-30) — معرّفُ هذه العمليّة: إشارةٌ تحملُ `origin` مساويًا له صدرت
   * منها هي (`realtime/peer-signal.ts`) فتُتجاهَلُ كي لا يتكرّرَ البثّ.
   */
  readonly origin?: string;
  /** إشارةُ «جديدٌ» في محادثةِ طلبٍ وردت من نسخةٍ أخرى؛ غيابُها = المسارُ غيرُ مُركَّب. */
  readonly chat?: {
    readonly publish: (signal: { readonly orderId: string; readonly lastSeq: number }) => void;
    /** `WR-52` — حدثُ مكالمةٍ من نسخةٍ أخرى (`call` في الجسم). */
    readonly publishCall?: (event: OrderCallEvent) => void;
    /** `WR-75` — تغيّرُ بطاقاتِ غرفةٍ مباشرةٍ من نسخةٍ أخرى (`cards: true` في الجسم). */
    readonly publishCards?: (orderId: string) => void;
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createInternalOffersSignalRoutes(deps: InternalOffersSignalDependencies) {
  const app = new Hono();

  app.post("/internal/realtime/offers-signal", async (c) => {
    if (deps.secret === null || deps.secret.length < 16) {
      deps.log?.("internal_offers_signal.disabled", {});
      return c.json({ ok: false, error: "INTERNAL_SIGNAL_NOT_CONFIGURED" }, 503);
    }
    const provided = c.req.header("x-internal-secret") ?? "";
    // مقارنةٌ ثابتةُ الزمنِ: السرُّ لا يُتَسَرَّبُ بتوقيتِ المقارنةِ.
    if (provided.length !== deps.secret.length || !timingSafeEqual(provided, deps.secret)) {
      deps.log?.("internal_offers_signal.rejected", {});
      return c.json({ ok: false, error: "UNAUTHORIZED" }, 401);
    }

    const body = await c.req.json().catch(() => null);
    const telegramUserId = (body as Record<string, unknown> | null)?.telegram_user_id;
    if (typeof telegramUserId !== "string" || !/^\d{1,20}$/.test(telegramUserId)) {
      return c.json({ ok: false, error: "TELEGRAM_USER_ID_INVALID" }, 422);
    }

    const connected = deps.isDriverConnected(telegramUserId);
    if (!connected) return c.json({ ok: true, emitted: false });
    deps.notifyDriver(telegramUserId);
    return c.json({ ok: true, emitted: true });
  });

  /**
   * ADR 0287 — «هل الراكبُ متصلٌ؟ بُثَّ لهُ `trip:update`». الجوابُ `emitted`
   * يعني أنَّ في الغرفةِ عميلًا لحظةَ البثِّ — لا أنَّ الحدثَ وصلَ: الوصولُ
   * بالإقرارِ وحدَه.
   */
  const rider = deps.rider;
  if (rider !== undefined) {
    app.post("/internal/realtime/rider-trip-signal", async (c) => {
      if (deps.secret === null || deps.secret.length < 16) {
        deps.log?.("internal_rider_trip_signal.disabled", {});
        return c.json({ ok: false, error: "INTERNAL_SIGNAL_NOT_CONFIGURED" }, 503);
      }
      const provided = c.req.header("x-internal-secret") ?? "";
      if (provided.length !== deps.secret.length || !timingSafeEqual(provided, deps.secret)) {
        deps.log?.("internal_rider_trip_signal.rejected", {});
        return c.json({ ok: false, error: "UNAUTHORIZED" }, 401);
      }
      const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
      const telegramUserId = body?.telegram_user_id;
      const orderId = body?.order_id;
      if (typeof telegramUserId !== "string" || !/^\d{1,20}$/.test(telegramUserId)) {
        return c.json({ ok: false, error: "TELEGRAM_USER_ID_INVALID" }, 422);
      }
      if (typeof orderId !== "string" || !UUID_RE.test(orderId)) {
        return c.json({ ok: false, error: "ORDER_ID_INVALID" }, 422);
      }
      if (isOwnEcho(body)) return c.json({ ok: true, emitted: false });
      if (!rider.isRiderConnected(telegramUserId)) return c.json({ ok: true, emitted: false });
      rider.notifyRider(telegramUserId, orderId);
      return c.json({ ok: true, emitted: true });
    });
  }

  /**
   * تعدُّدُ النسخ — إشارةُ محادثةٍ من نسخةٍ أخرى: تُبَثُّ في غرفةِ الطلبِ المحلّيّة. لا تحملُ نصًّا
   * ولا مرسلًا (كقناةِ المحادثةِ نفسِها)، فالعميلُ يسترجعُ من القاعدةِ بعدها.
   */
  const chat = deps.chat;
  if (chat !== undefined) {
    app.post("/internal/realtime/chat-signal", async (c) => {
      if (deps.secret === null || deps.secret.length < 16) {
        return c.json({ ok: false, error: "INTERNAL_SIGNAL_NOT_CONFIGURED" }, 503);
      }
      const provided = c.req.header("x-internal-secret") ?? "";
      if (provided.length !== deps.secret.length || !timingSafeEqual(provided, deps.secret)) {
        deps.log?.("internal_chat_signal.rejected", {});
        return c.json({ ok: false, error: "UNAUTHORIZED" }, 401);
      }
      const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
      const orderId = body?.order_id;
      const lastSeq = body?.last_seq;
      if (typeof orderId !== "string" || !UUID_RE.test(orderId)) {
        return c.json({ ok: false, error: "ORDER_ID_INVALID" }, 422);
      }
      // `WR-75` — تغيّرُ بطاقاتِ غرفةٍ مباشرة: لا حمولة، والحكمُ لكلِّ مقبسٍ في القناة.
      if (body?.cards === true) {
        if (isOwnEcho(body)) return c.json({ ok: true, emitted: false });
        chat.publishCards?.(orderId);
        return c.json({ ok: true, emitted: chat.publishCards !== undefined });
      }
      // `WR-52` — حدثُ مكالمةٍ بدلَ إشارةِ رسالة.
      if (body?.call !== undefined) {
        const event = readPeerCallEvent(orderId, body.call);
        if (event === null) return c.json({ ok: false, error: "CALL_EVENT_INVALID" }, 422);
        if (isOwnEcho(body)) return c.json({ ok: true, emitted: false });
        chat.publishCall?.(event);
        return c.json({ ok: true, emitted: chat.publishCall !== undefined });
      }
      if (typeof lastSeq !== "number" || !Number.isSafeInteger(lastSeq) || lastSeq < 0) {
        return c.json({ ok: false, error: "LAST_SEQ_INVALID" }, 422);
      }
      if (isOwnEcho(body)) return c.json({ ok: true, emitted: false });
      chat.publish({ orderId, lastSeq });
      return c.json({ ok: true, emitted: true });
    });
  }

  function isOwnEcho(body: Record<string, unknown> | null): boolean {
    return deps.origin !== undefined && body?.origin === deps.origin;
  }

  return app;
}

/** `WR-52` — قراءةُ حدثِ المكالمةِ الواردِ من نسخةٍ أخرى؛ الإشارةُ بالفحصِ نفسِه في القناة. */
export function readPeerCallEvent(orderId: string, value: unknown): OrderCallEvent | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (raw.type === "state") {
    const callId = raw.call_id;
    const state = raw.state;
    if (typeof callId !== "string" || !UUID_RE.test(callId)) return null;
    if (state !== "ringing" && state !== "active" && state !== "ended") return null;
    return { type: "state", orderId: orderId.toLowerCase(), callId: callId.toLowerCase(), state };
  }
  // `WR-53` — الحضورُ و«يكتب…» من نسخةٍ أخرى.
  if (raw.type === "presence" || raw.type === "typing") {
    const role = raw.from_role;
    if (role !== "rider" && role !== "driver") return null;
    if (raw.type === "typing")
      return { type: "typing", orderId: orderId.toLowerCase(), fromRole: role };
    if (typeof raw.active !== "boolean") return null;
    return { type: "presence", orderId: orderId.toLowerCase(), fromRole: role, active: raw.active };
  }
  if (raw.type === "signal") {
    const role = raw.from_role;
    if (role !== "rider" && role !== "driver") return null;
    const signal = readCallSignal({ orderId, callId: raw.call_id, data: raw.data });
    if (signal === null) return null;
    return { type: "signal", ...signal, fromRole: role };
  }
  return null;
}

/** مقارنةٌ ثابتةُ الزمنِ — لا تتسربُ بالتوقيتِ. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
