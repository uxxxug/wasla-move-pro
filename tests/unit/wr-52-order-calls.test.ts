/**
 * الغرض: `WR-52` (ADR 0314) — وحداتُ المكالمةِ بلا قاعدة: أوراقُ TURN (الإعدادُ والإصدارُ
 *   وتصفيةُ الخوادم)، وقراءةُ حدثِ المكالمةِ من نسخةٍ أخرى، وقراءةُ `order_call_json`،
 *   وحالةُ الاستخدام: لا رنينَ قبلَ أوراقِ المُرحِّل، والإنهاءُ مسموحٌ والميزةُ مطفأة.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { readCallSignal } from "../../apps/gateway/src/realtime/chat-channel.ts";
import { readPeerCallEvent } from "../../apps/gateway/src/routes/internal-offers-signal.ts";
import {
  endOrderCall,
  type OrderCallDeps,
  type OrderCallStore,
  startOrderCall,
} from "../../packages/application/messaging/order-call.ts";
import { readCallView } from "../../packages/infrastructure/messaging/order-call-store.ts";
import {
  createTurnIssuer,
  readTurnConfig,
} from "../../packages/infrastructure/messaging/turn-credentials.ts";
import { ok } from "../../packages/shared/result/index.ts";

const ORDER = "11111111-2222-4333-8444-555555555555";
const CALL = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const KEY_ID = "0123456789abcdef0123456789abcdef";

describe("WR-52 — أوراقُ TURN", () => {
  it("الإعدادُ: معرّفٌ بـ32 خانةً ورمزٌ — وإلّا فالمكالماتُ موقوفة", () => {
    expect(readTurnConfig({})).toBeNull();
    expect(
      readTurnConfig({ CALLS_TURN_KEY_ID: "short", CALLS_TURN_KEY_TOKEN: "x".repeat(40) }),
    ).toBeNull();
    expect(readTurnConfig({ CALLS_TURN_KEY_ID: KEY_ID, CALLS_TURN_KEY_TOKEN: "tiny" })).toBeNull();
    expect(
      readTurnConfig({ CALLS_TURN_KEY_ID: KEY_ID, CALLS_TURN_KEY_TOKEN: "t".repeat(40) }),
    ).toEqual({
      keyId: KEY_ID,
      keyToken: "t".repeat(40),
      ttlSeconds: 3600,
    });
  });

  it("الإصدار: نداءٌ واحدٌ لـCloudflare بالمفتاح، ويُسقِطُ STUN والمنفذَ 53", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const issuer = createTurnIssuer(
      { keyId: KEY_ID, keyToken: "secret-token-0123456789", ttlSeconds: 3600 },
      {
        fetchImpl: async (input, init) => {
          calls.push({ url: String(input), init });
          return Response.json({
            iceServers: [
              { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] },
              {
                urls: [
                  "turn:turn.cloudflare.com:3478?transport=udp",
                  "turn:turn.cloudflare.com:53?transport=udp",
                  "turns:turn.cloudflare.com:443?transport=tcp",
                ],
                username: "user",
                credential: "cred",
              },
            ],
          });
        },
      },
    );
    const servers = await issuer();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${KEY_ID}/credentials/generate-ice-servers`,
    );
    expect(calls[0]?.init?.method).toBe("POST");
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe(
      "Bearer secret-token-0123456789",
    );
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ ttl: 3600 });
    expect(servers).toEqual([
      {
        urls: [
          "turn:turn.cloudflare.com:3478?transport=udp",
          "turns:turn.cloudflare.com:443?transport=tcp",
        ],
        username: "user",
        credential: "cred",
      },
    ]);
  });

  it("فشلُ Cloudflare أو ردٌّ بلا TURN ⇒ null (لا رنين)", async () => {
    const config = { keyId: KEY_ID, keyToken: "secret-token-0123456789", ttlSeconds: 3600 };
    expect(
      await createTurnIssuer(config, {
        fetchImpl: async () => new Response("no", { status: 401 }),
      })(),
    ).toBeNull();
    expect(
      await createTurnIssuer(config, {
        fetchImpl: async () =>
          Response.json({ iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] }),
      })(),
    ).toBeNull();
    expect(
      await createTurnIssuer(config, {
        fetchImpl: async () => {
          throw new Error("network");
        },
      })(),
    ).toBeNull();
  });
});

describe("WR-52 — حدثُ المكالمةِ بينَ النسخ", () => {
  it("الحالةُ والإشارةُ الصالحتانِ تُقرآن", () => {
    expect(readPeerCallEvent(ORDER, { type: "state", call_id: CALL, state: "active" })).toEqual({
      type: "state",
      orderId: ORDER,
      callId: CALL,
      state: "active",
    });
    expect(
      readPeerCallEvent(ORDER, {
        type: "signal",
        call_id: CALL,
        from_role: "driver",
        data: { type: "bye" },
      }),
    ).toEqual({
      type: "signal",
      orderId: ORDER,
      callId: CALL,
      fromRole: "driver",
      data: { type: "bye" },
    });
  });

  it("الدورُ والحالةُ والنوعُ والحجمُ خارجَ العقدِ ⇒ null", () => {
    expect(readPeerCallEvent(ORDER, { type: "state", call_id: CALL, state: "weird" })).toBeNull();
    expect(readPeerCallEvent(ORDER, { type: "state", call_id: "x", state: "ended" })).toBeNull();
    expect(
      readPeerCallEvent(ORDER, {
        type: "signal",
        call_id: CALL,
        from_role: "admin",
        data: { type: "offer" },
      }),
    ).toBeNull();
    expect(readPeerCallEvent(ORDER, { type: "other" })).toBeNull();
    expect(readCallSignal({ orderId: ORDER, callId: CALL, data: [] })).toBeNull();
    expect(
      readCallSignal({
        orderId: ORDER,
        callId: CALL,
        data: { type: "offer", sdp: "x".repeat(17_000) },
      }),
    ).toBeNull();
  });
});

describe("WR-52 — قراءةُ order_call_json", () => {
  const base = {
    id: CALL,
    state: "ended",
    outcome: "completed",
    caller_role: "rider",
    outgoing: false,
    created_at: "2026-11-19T10:00:00Z",
    answered_at: "2026-11-19T10:00:05Z",
    ended_at: "2026-11-19T10:01:10Z",
    ring_seconds: 45,
  };
  it("الصالحُ يُقرأ", () => {
    expect(readCallView(base)).toEqual({
      id: CALL,
      state: "ended",
      outcome: "completed",
      callerRole: "rider",
      outgoing: false,
      createdAt: "2026-11-19T10:00:00.000Z",
      answeredAt: "2026-11-19T10:00:05.000Z",
      endedAt: "2026-11-19T10:01:10.000Z",
      ringSeconds: 45,
    });
  });
  it("حالةٌ أو نتيجةٌ أو دورٌ مجهولٌ ⇒ null", () => {
    expect(readCallView({ ...base, state: "paused" })).toBeNull();
    expect(readCallView({ ...base, outcome: "exploded" })).toBeNull();
    expect(readCallView({ ...base, caller_role: "admin" })).toBeNull();
    expect(readCallView({ ...base, outgoing: "yes" })).toBeNull();
    expect(readCallView(null)).toBeNull();
  });
});

describe("WR-52 — حالةُ استخدامِ المكالمة", () => {
  const view = {
    id: CALL,
    state: "ringing" as const,
    outcome: null,
    callerRole: "rider" as const,
    outgoing: true,
    createdAt: "2026-11-19T10:00:00.000Z",
    answeredAt: null,
    endedAt: null,
    ringSeconds: 45,
  };
  function deps(over: Partial<OrderCallDeps> = {}, touched: string[] = []): OrderCallDeps {
    const store: OrderCallStore = {
      start: async () => {
        touched.push("start");
        return ok({ status: "started" as const, call: view });
      },
      answer: async () => ok({ call: { ...view, state: "active" as const } }),
      end: async () => {
        touched.push("end");
        return ok({ call: { ...view, state: "ended" as const, outcome: "missed" as const } });
      },
      get: async () => ok({ call: null, myRole: "rider" as const }),
    };
    return {
      sessions: {
        read: async () =>
          ok({
            telegramUserId: "42",
            bot: "rider",
            sessionId: "s",
            issuedAtSeconds: 0,
            expiresAtSeconds: 9e9,
          }),
      } as unknown as OrderCallDeps["sessions"],
      store,
      issueIceServers: async () => [{ urls: ["turn:t:3478"], username: "u", credential: "c" }],
      enabled: true,
      now: () => new Date(),
      ...over,
    };
  }

  it("لا أوراقَ مُرحِّل ⇒ CALL_RELAY_UNAVAILABLE ولا تُمَسُّ القاعدة (لا رنينَ لمكالمةٍ لا تتّصل)", async () => {
    const touched: string[] = [];
    const result = await startOrderCall(deps({ issueIceServers: async () => null }, touched), {
      accessToken: "tok",
      orderId: ORDER,
    });
    expect(result).toEqual({ ok: false, error: "CALL_RELAY_UNAVAILABLE" });
    expect(touched).toEqual([]);
  });

  it("الميزةُ مطفأة ⇒ لا بدء؛ والإنهاءُ يبقى مسموحاً", async () => {
    const touched: string[] = [];
    const d = deps({ enabled: false }, touched);
    expect(await startOrderCall(d, { accessToken: "tok", orderId: ORDER })).toEqual({
      ok: false,
      error: "CALLS_DISABLED",
    });
    const ended = await endOrderCall(d, {
      accessToken: "tok",
      orderId: ORDER,
      callId: CALL,
      reason: "cancel",
    });
    expect(ended.ok).toBe(true);
    expect(touched).toEqual(["end"]);
  });

  it("البدءُ يبثُّ «ترنّ» ويُعيدُ خوادمَ ICE", async () => {
    const signals: unknown[] = [];
    const result = await startOrderCall(deps({ onChanged: (s) => signals.push(s) }), {
      accessToken: "tok",
      orderId: ORDER,
    });
    expect(result.ok && result.value.iceServers.length).toBe(1);
    expect(signals).toEqual([{ orderId: ORDER, callId: CALL, state: "ringing" }]);
  });
});
