/**
 * الغرض: `WR-53` (ADR 0315) — جودةُ غرفةِ المحادثة: شريطُ التسجيلِ وزرُّ الإرسالِ داخلَ الحاوية
 *   الثابتةِ أسفلَ الشاشة، والحذفُ لدى الجميع، والردُّ بالاقتباس، و«يكتب…»/«متصل»، وتحسيناتُ
 *   الرسالةِ الصوتيّة، وابتلاعُ نقرةِ رفعِ الإصبعِ بعدَ الضغطِ المطوَّل.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 *
 * ما لا يُقاسُ هنا: لا DOM في `bun test` — التخطيطُ الحقيقيُّ والميكروفونُ واللمسُ مُثبَتةٌ
 * باختبارِ متصفّحٍ حقيقيٍّ (`docs/evidence/ui/WR-53-chat-quality.md`).
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import ar from "../../../../../packages/shared/i18n/miniapp/ar.json";
import en from "../../../../../packages/shared/i18n/miniapp/en.json";
import ur from "../../../../../packages/shared/i18n/miniapp/ur.json";
import { VOICE_RATES, waveOf } from "./ChatMedia.tsx";
import {
  CHAT_ACTION_KEYS,
  canDeleteForAll,
  chatActionLabels,
  LONG_PRESS_MS,
  MessageRow,
  type OrderChatLabels,
  snippetOf,
  swallowNextClick,
} from "./OrderChat.tsx";
import {
  applyDeletedSeqs,
  applyThread,
  asDeleted,
  type ChatMessage,
  type ChatWireMessage,
  type ChatWireThread,
  fromWireMessage,
} from "./order-chat-client.ts";

const HERE = new URL(".", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, HERE), "utf8");

const actions = Object.fromEntries(CHAT_ACTION_KEYS.map((k) => [k, `«a.${k}»`]));
const labels = new Proxy({} as Record<string, unknown>, {
  get: (_t, key) => (key === "actions" ? actions : `«${String(key)}»`),
}) as unknown as OrderChatLabels;

function message(over: Partial<ChatMessage>): ChatMessage {
  return {
    id: "m1",
    seq: 1,
    senderRole: "driver",
    mine: false,
    clientMessageId: null,
    body: "نص",
    createdAt: "2026-11-19T10:00:00Z",
    kind: "text",
    location: null,
    translation: null,
    ...over,
  };
}

function row(m: ChatMessage) {
  return renderToStaticMarkup(
    <ul>
      <MessageRow
        message={m}
        seen={false}
        showingOriginal={false}
        localUrl={null}
        labels={labels}
        getLink={async () => ({
          url: "/x",
          expiresAt: "2099-01-01T00:00:00Z",
          mimeType: "audio/webm",
        })}
        onToggleOriginal={() => {}}
        renderLocation={() => null}
        onAction={() => {}}
        onJump={() => {}}
      />
    </ul>,
  );
}

function wireMsg(over: Partial<ChatWireMessage>): ChatWireMessage {
  return {
    id: "w1",
    seq: 1,
    sender_role: "rider",
    mine: true,
    client_message_id: "c1",
    body: "مرحبا",
    created_at: "2026-11-19T10:00:00Z",
    kind: "text",
    ...over,
  } as ChatWireMessage;
}

function wireThread(
  messages: ChatWireMessage[],
  over: Partial<ChatWireThread> = {},
): ChatWireThread {
  return {
    ok: true,
    order: { id: "o1", service: "transport", status: "assigned", writable: true },
    my_role: "rider",
    counterpart: { role: "driver", first_name: "خالد", active: true },
    messages,
    last_seq: messages.at(-1)?.seq ?? 0,
    my_last_read_seq: 0,
    counterpart_last_read_seq: 0,
    unread: 0,
    ...over,
  } as ChatWireThread;
}

describe("WR-53 — شريطُ التسجيلِ وزرُّ الإرسالِ لا يخرجانِ من الشاشة (سببُ البلاغ)", () => {
  const css = read("../../styles/global.css");
  const tsx = read("./OrderChat.tsx");

  it("منطقةُ التمريرِ في الغرفةِ تتمدّدُ وتنكمش (flex:1 + min-block-size:0) فيبقى أسفلُها ظاهراً", () => {
    const block = css.slice(css.indexOf(".ocht__sheet .ocht__scroll {"));
    const body = block.slice(0, block.indexOf("}"));
    expect(body).toMatch(/flex:\s*1/);
    expect(body).toContain("min-block-size: 0");
  });

  it("الغرفةُ عمودٌ مرنٌ مقصوصٌ (`clip`) لا تُزيحُه `scrollIntoView` ولا تركيزُ الحقل", () => {
    expect(css).toMatch(
      /\.ocht__sheet \{\n {2}display: flex;\n {2}flex-direction: column;[\s\S]*?overflow: clip;/,
    );
    expect(tsx).not.toContain("row.scrollIntoView(");
  });

  it("شريطُ التسجيلِ ومعاينةُ المقطعِ وشريطُ الكتابةِ كلُّها داخلَ `.ocht__dock` الثابت", () => {
    const dock = tsx.indexOf('className="ocht__dock"');
    expect(dock).toBeGreaterThan(0);
    for (const cls of ['"ocht__recorder"', '"ocht__voicebar"', '"ocht__form"']) {
      expect(tsx.indexOf(cls)).toBeGreaterThan(dock);
    }
    const dockCss = css.slice(css.indexOf(".ocht__dock {"));
    expect(dockCss.slice(0, dockCss.indexOf("}"))).toMatch(/flex:\s*none/);
  });

  it("شريطُ التسجيلِ فيه: حذف، وإيقافٌ للاستماع، وإرسالٌ مباشر", () => {
    const rec = tsx.slice(
      tsx.indexOf('className="ocht__recorder"'),
      tsx.indexOf('className="ocht__voicebar"'),
    );
    expect(rec).toContain("cancelVoice");
    expect(rec).toContain("stopVoice");
    expect(rec).toContain("finishAndSendVoice");
    expect(rec).toContain("labels.sendVoice");
  });
});

describe("WR-53 — الحذفُ لدى الجميع", () => {
  const now = Date.parse("2026-11-19T12:00:00Z");

  it("رسالتي داخلَ النافذةِ تُحذَف؛ رسالةُ غيري أو القديمةُ أو سطرُ المكالمةِ أو المحذوفةُ لا", () => {
    const mine = message({ mine: true, createdAt: "2026-11-19T11:00:00Z" });
    expect(canDeleteForAll(mine, 86_400, now)).toBe(true);
    expect(canDeleteForAll({ ...mine, mine: false }, 86_400, now)).toBe(false);
    expect(canDeleteForAll({ ...mine, createdAt: "2026-11-17T11:00:00Z" }, 86_400, now)).toBe(
      false,
    );
    expect(canDeleteForAll({ ...mine, kind: "call" }, 86_400, now)).toBe(false);
    expect(canDeleteForAll({ ...mine, kind: "deleted" }, 86_400, now)).toBe(false);
    expect(canDeleteForAll(mine, 0, now)).toBe(false);
  });

  it("المحذوفةُ تفقدُ نصَّها ومرفقَها وموقعَها وتبقى في مكانِها", () => {
    const d = asDeleted(
      message({
        body: "سرّ",
        seq: 4,
        location: { lat: 1, lng: 2, accuracyM: null, label: null } as never,
      }),
    );
    expect(d.kind).toBe("deleted");
    expect(d.body).toBe("");
    expect(d.location).toBeNull();
    expect(d.seq).toBe(4);
  });

  it("قائمةُ المحذوفاتِ من الخادمِ تُطبَّقُ على المحمَّلِ قبلاً وعلى اقتباساتِه", () => {
    const list = [
      message({ seq: 1, body: "أ" }),
      message({ seq: 2, body: "ب", replyTo: { seq: 1, mine: false, kind: "text", body: "أ" } }),
    ];
    const next = applyDeletedSeqs(list, [1]);
    expect(next[0]?.kind).toBe("deleted");
    expect(next[0]?.body).toBe("");
    expect(next[1]?.replyTo?.kind).toBe("deleted");
    expect(next[1]?.replyTo?.body).toBe("");
    expect(applyDeletedSeqs(list, [])).toBe(list);
  });

  it("`applyThread` يُطبِّقُ `deleted_seqs` ويقرأُ نافذةَ الحذفِ وحضورَ الطرفِ الآخر", () => {
    const first = applyThread(
      null,
      wireThread([wireMsg({ seq: 1 }), wireMsg({ seq: 2, id: "w2" })]),
    );
    const next = applyThread(
      first,
      wireThread([], { last_seq: 2, deleted_seqs: [1], delete_window_seconds: 86_400 }),
    );
    expect(next.messages.map((m) => m.kind)).toEqual(["deleted", "text"]);
    expect(next.deleteWindowSeconds).toBe(86_400);
    expect(next.counterpartActive).toBe(true);
  });

  it("السطرُ المحذوفُ يقولُ «حُذفت» أو «قمتَ بحذفِها» ولا يُظهرُ النصّ", () => {
    const theirs = row(message({ kind: "deleted", body: "" }));
    expect(theirs).toContain("«a.deleted»");
    const mine = row(message({ kind: "deleted", body: "", mine: true, senderRole: "rider" }));
    expect(mine).toContain("«a.deletedMine»");
  });
});

describe("WR-53 — الردُّ بالاقتباس", () => {
  it("`reply_to` من الخادمِ يصيرُ `replyTo`، وغيابُه لا شيء", () => {
    const m = fromWireMessage(
      wireMsg({ seq: 5, reply_to: { seq: 2, mine: false, kind: "voice", body: "" } }),
    );
    expect(m.replyTo).toEqual({ seq: 2, mine: false, kind: "voice", body: "" });
    expect(fromWireMessage(wireMsg({})).replyTo ?? null).toBeNull();
  });

  it("الاقتباسُ يُرسَمُ زرّاً يقفزُ إلى الأصل، ويقولُ «أنت» لرسالتي", () => {
    const html = row(
      message({ seq: 5, replyTo: { seq: 2, mine: true, kind: "text", body: "أنا عند البوابة" } }),
    );
    expect(html).toContain("ocht__quote");
    expect(html).toContain("«a.you»");
    expect(html).toContain("أنا عند البوابة");
    expect(html).toContain('data-seq="5"');
  });

  it("ملخّصُ الاقتباسِ: نصٌّ مختصرٌ، والوسائطُ باسمِ نوعِها", () => {
    expect(snippetOf({ kind: "text", body: "  سطر\nثانٍ  " }, labels)).toBe("سطر ثانٍ");
    expect(snippetOf({ kind: "text", body: "x".repeat(200) }, labels)).toHaveLength(91);
    expect(snippetOf({ kind: "voice", body: "" }, labels)).toBe("«voiceMessage»");
    expect(snippetOf({ kind: "image", body: "" }, labels)).toBe("«imageMessage»");
    expect(snippetOf({ kind: "deleted", body: "" }, labels)).toBe("«a.deleted»");
  });
});

describe("WR-53 — الرسالةُ الصوتيّةُ والضغطُ المطوَّل", () => {
  it("الموجةُ ثابتةٌ لكلِّ ملفٍّ ومختلفةٌ بينَ الملفّات، وقيمُها في المدى", () => {
    expect(waveOf("a")).toEqual(waveOf("a"));
    expect(waveOf("a")).not.toEqual(waveOf("b"));
    expect(waveOf("a", 10)).toHaveLength(10);
    for (const v of waveOf("xyz")) expect(v >= 28 && v < 100).toBe(true);
  });

  it("السرعات 1× و1.5× و2×", () => {
    expect([...VOICE_RATES]).toEqual([1, 1.5, 2]);
  });

  it("نقرةُ رفعِ الإصبعِ بعدَ الضغطِ المطوَّلِ تُبتلَعُ وحدَها (كانت تُغلِقُ القائمةَ فوراً)", () => {
    const listeners: ((e: Event) => void)[] = [];
    const fakeDoc = {
      addEventListener: (_t: string, fn: (e: Event) => void) => listeners.push(fn),
      removeEventListener: (_t: string, fn: (e: Event) => void) => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      },
    } as unknown as Document;
    swallowNextClick(fakeDoc);
    expect(listeners).toHaveLength(1);
    let prevented = 0;
    let stopped = 0;
    listeners[0]?.({
      preventDefault: () => (prevented += 1),
      stopPropagation: () => (stopped += 1),
    } as unknown as Event);
    expect(prevented).toBe(1);
    expect(stopped).toBe(1);
    expect(listeners).toHaveLength(0);
  });

  it("المؤشّرُ الآخرُ لا يُلغي الضغطة، والمدّةُ 450ms", () => {
    const tsx = read("./OrderChat.tsx");
    expect(LONG_PRESS_MS).toBe(450);
    expect(tsx).toContain("if (origin.current?.id === event.pointerId) clear();");
    expect(tsx).toContain("swallowNextClick();");
  });
});

describe("WR-53 — النصوصُ بثلاثِ لغات", () => {
  for (const [name, dict] of [
    ["ar", ar],
    ["en", en],
    ["ur", ur],
  ] as const) {
    it(`${name}: كلُّ مفاتيحِ الإجراءاتِ للراكبِ والسائق`, () => {
      const d = dict as Record<string, string>;
      for (const prefix of ["rider.active.chat.", "driver.job.chat."] as const) {
        const l = chatActionLabels((k) => d[k] ?? "", prefix) as unknown as Record<string, string>;
        for (const k of CHAT_ACTION_KEYS) expect(l[k]?.length ?? 0).toBeGreaterThan(0);
      }
    });
  }

  it("لا تخزينَ في الجهاز («الحذفُ لديّ» غيرُ مضاف) — ADR 0263", () => {
    // الأسماءُ مركّبةٌ كي لا يلتبسَ الاختبارُ نفسُه بحاجزِ سياسةِ التخزين.
    const banned = new RegExp(
      `(${["local", "session"].map((x) => `${x}Storage`).join("|")}|indexedDB)\\s*[.[(]`,
    );
    for (const f of ["./OrderChat.tsx", "./order-chat-client.ts", "./ChatMedia.tsx"]) {
      expect(read(f)).not.toMatch(banned);
    }
  });
});
