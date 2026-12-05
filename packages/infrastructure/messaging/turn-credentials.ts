/**
 * الغرض: `WR-52` (ADR 0314) — إصدارُ خوادمِ ICE (TURN) بأوراقِ اعتمادٍ قصيرةِ العمرِ من
 *   Cloudflare Realtime TURN لكلِّ طرفٍ عندَ بدءِ المكالمةِ أو الردِّ عليها.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: packages/infrastructure/messaging
 * يُستخدم من: `apps/gateway/src/index.ts`.
 *
 * لا يُسجَّلُ المفتاحُ ولا الأوراقُ الصادرة. والفشلُ يُعادُ `null` فيرفضُ المسارُ بدءَ المكالمةِ
 * بـ`CALL_RELAY_UNAVAILABLE` بدلَ رنينٍ لا يتّصل.
 */

import type { IceServer, IceServerIssuer } from "../../application/messaging/order-call.ts";
import { createGuardedFetch, type FetchLike } from "../../shared/wasla/egress-gate.ts";

export interface TurnConfig {
  readonly keyId: string;
  readonly keyToken: string;
  /** عمرُ الأوراقِ بالثواني — ساعةٌ تكفي لأطولِ مكالمةٍ معقولةٍ في مشوار. */
  readonly ttlSeconds: number;
}

const KEY_ID_PATTERN = /^[0-9a-f]{32}$/i;

/** `CALLS_TURN_KEY_ID` + `CALLS_TURN_KEY_TOKEN` — غيابُ أحدِهما ⇒ `null` (المكالماتُ موقوفة). */
export function readTurnConfig(
  env: Readonly<Record<string, string | undefined>>,
): TurnConfig | null {
  const keyId = env.CALLS_TURN_KEY_ID?.trim() ?? "";
  const keyToken = env.CALLS_TURN_KEY_TOKEN?.trim() ?? "";
  if (!KEY_ID_PATTERN.test(keyId) || keyToken.length < 16) return null;
  return { keyId, keyToken, ttlSeconds: 3600 };
}

function readServers(value: unknown): readonly IceServer[] | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = (value as { iceServers?: unknown }).iceServers;
  const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
  const servers: IceServer[] = [];
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) continue;
    const { urls, username, credential } = entry as Record<string, unknown>;
    const urlList = (Array.isArray(urls) ? urls : [urls]).filter(
      (url): url is string => typeof url === "string" && /^(turns?|stun):/.test(url),
    );
    // مُرحِّلٌ وحدَه: منافذُ 53 تحجبُها متصفّحاتٌ كثيرةٌ فتُسقَط، ولا STUN لأنَّ السياسةَ relay.
    const usable = urlList.filter((url) => !/^stun:/.test(url) && !/:53(\?|$)/.test(url));
    if (usable.length === 0 || typeof username !== "string" || typeof credential !== "string")
      continue;
    servers.push({ urls: usable, username, credential });
  }
  return servers.length === 0 ? null : servers;
}

export function createTurnIssuer(
  config: TurnConfig,
  options?: { readonly fetchImpl?: FetchLike; readonly timeoutMs?: number },
): IceServerIssuer {
  const doFetch = createGuardedFetch("cloudflare-calls-turn", options?.fetchImpl);
  const timeoutMs = options?.timeoutMs ?? 4000;
  return async () => {
    try {
      const response = await doFetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${config.keyId}/credentials/generate-ice-servers`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${config.keyToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ ttl: config.ttlSeconds }),
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (!response.ok) return null;
      return readServers(await response.json());
    } catch {
      return null;
    }
  };
}
