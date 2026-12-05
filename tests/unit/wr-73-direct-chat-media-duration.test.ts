/**
 * الغرض: `WR-73` (ADR 0335) — اختباراتٌ عدائيّةٌ على مدّةِ الصوتِ والفيديو في المحادثةِ المباشرة:
 *   المدّةُ تُقاسُ من محتوى الملفّ على الخادم، وتصريحُ العميلِ لا يُثبِتُ شيئًا.
 *   ١. MP4 مجزّأٌ (`moof/trun`) فوقَ 30 ثانيةً بلا مدّةٍ في الرأس، والعميلُ يصرّحُ بـ30 ⇒ مرفوض.
 *   ٢. WebM بلا `Duration` بعناقيدَ مجهولةِ الحجم حتّى 40 ثانية ⇒ مرفوض.
 *   ٢ب. WebM: آخرُ إطارٍ قربَ حدِّ 30 ث بلا نهايةٍ مُثبَتة ⇒ مرفوض (طابعُ البدايةِ ليس نهاية)، ومدّةُ
 *       الإطارِ الأخيرِ الفعليّةُ (`BlockDuration`/`DefaultDuration`/TOC لـOpus) تُحسَبُ بعدَ طابعِه.
 *   ٣. رأسٌ يكذب (`mvhd` = 20 ث وجدولُ العيّنات = 40 ث) ⇒ مرفوض: الأكبرُ يحكم.
 *   ٤. بنيةٌ زمنيّةٌ غيرُ قابلةٍ للقياس ⇒ مرفوض حتّى لو صرّحَ العميلُ بمدّةٍ مقبولة.
 *   ٥. الصوت: Ogg/Opus وWebM فوقَ 120 ث ⇒ مرفوض، وتحتَها مقبولٌ بالمدّةِ المُقاسة.
 *   ٦. محادثةُ الطلبِ لم تتغيّر (حدودُها وسلوكُها كما كانا).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inspectChatMedia } from "../../packages/domain/messaging/chat-media.ts";
import { inspectDirectChatMedia } from "../../packages/domain/messaging/direct-chat-media.ts";
import { measureMediaDurationMs } from "../../packages/domain/messaging/media-timing.ts";
import { mp4, oggOpus, webm } from "../helpers/synthetic-media.ts";

const DURATION = { ok: false, reason: "duration" } as const;
const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(import.meta.dir, "../fixtures/chat-media", name)));
const clusters60 = Array.from({ length: 13 }, (_, i) => ({ at: i * 5000, blocks: [0] }));
/** 40 جزءًا × ثانيةٌ واحدة (timescale 1000) = 40 ثانية. */
const forty = Array.from({ length: 40 }, () => ({ samples: 1, duration: 1000 }));

describe("WR-73 — MP4 المجزّأ: المدّةُ من `moof/trun` لا من التصريح", () => {
  it("فيديو مجزّأ 40 ث بلا مدّةٍ في الرأسِ والعميلُ يصرّحُ بـ30 ث ⇒ مرفوض", () => {
    const bytes = mp4({ fragments: forty });
    expect(measureMediaDurationMs(bytes)).toBe(40_000);
    expect(inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 30_000 })).toEqual(
      DURATION,
    );
    expect(inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 1_000 })).toEqual(
      DURATION,
    );
  });

  it("المدّةُ الافتراضيّةُ في `tfhd` أو `trex` تُحتسَبُ كذلك", () => {
    for (const durationIn of ["tfhd", "trex"] as const) {
      const bytes = mp4({ fragments: forty, durationIn });
      expect(measureMediaDurationMs(bytes)).toBe(40_000);
      expect(inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 30_000 })).toEqual(
        DURATION,
      );
    }
  });

  it("بلا `tfdt`: الأجزاءُ تتراكمُ ولا تُعَدُّ كلٌّ منها من الصفر", () => {
    const bytes = mp4({ fragments: forty, tfdt: false });
    expect(measureMediaDurationMs(bytes)).toBe(40_000);
  });

  it("مدّةُ العيّنةِ غيرُ مكتوبةٍ في أيِّ موضع ⇒ غيرُ قابلةٍ للقياس ⇒ مرفوض مع تصريحٍ مقبول", () => {
    const bytes = mp4({ fragments: forty, durationIn: "none" });
    expect(measureMediaDurationMs(bytes)).toBeNull();
    expect(inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 10_000 })).toEqual(
      DURATION,
    );
  });

  it("مقطعٌ مجزّأ 25 ث يُقبَلُ بمدّتِه المُقاسة، والتصريحُ المخالفُ يُتجاهَل", () => {
    const bytes = mp4({
      fragments: Array.from({ length: 25 }, () => ({ samples: 1, duration: 1000 })),
    });
    const verdict = inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 2_000 });
    expect(verdict).toMatchObject({ ok: true, kind: "video", durationMs: 25_000 });
  });

  it("الحدُّ بلا هامش: 30 ث تمامًا مقبولة، و30.001 ث مرفوضة", () => {
    const exact = mp4({ timescale: 1000, fragments: [{ samples: 30, duration: 1000 }] });
    expect(inspectDirectChatMedia({ kind: "video", bytes: exact }).ok).toBe(true);
    const over = mp4({ timescale: 1000, fragments: [{ samples: 30_001, duration: 1 }] });
    expect(inspectDirectChatMedia({ kind: "video", bytes: over })).toEqual(DURATION);
  });

  it("بلا عيّناتٍ إطلاقًا (تهيئةٌ بلا أجزاء) ⇒ مرفوض", () => {
    const bytes = mp4({ fragments: [] });
    expect(measureMediaDurationMs(bytes)).toBeNull();
    expect(inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 5_000 })).toEqual(
      DURATION,
    );
  });
});

describe("WR-73 — MP4 الثابت: الرأسُ لا يغلبُ جدولَ العيّنات", () => {
  it("`mvhd` يعلنُ 20 ث وجدولُ `stts` يحملُ 40 ث ⇒ مرفوض", () => {
    const bytes = mp4({ headerDuration: 20_000, stts: [[40, 1000]] });
    expect(measureMediaDurationMs(bytes)).toBe(40_000);
    expect(inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 20_000 })).toEqual(
      DURATION,
    );
  });

  it("رأسٌ يعلنُ 40 ث وجدولٌ قصير ⇒ مرفوض: الأكبرُ يحكم", () => {
    const bytes = mp4({ headerDuration: 40_000, stts: [[10, 1000]] });
    expect(inspectDirectChatMedia({ kind: "video", bytes })).toEqual(DURATION);
  });

  it("صندوقٌ مبتورٌ داخلَ `moov` ⇒ غيرُ قابلٍ للقياس", () => {
    const bytes = mp4({ fragments: forty }).slice(0, 120);
    expect(measureMediaDurationMs(bytes)).toBeNull();
  });
});

describe("WR-73 — WebM بلا `Duration`: المدّةُ من طوابعِ الكتلِ ونهاياتِها المُثبَتة", () => {
  const clusters40 = Array.from({ length: 9 }, (_, i) => ({ at: i * 5000, blocks: [0, 2500] }));
  // آخرُ كتلة: 8×5000 + 2500 = 42.5 ث، وكلُّ إطارٍ 40 ms (`DefaultDuration`).

  it("فيديو 42.54 ث بعناقيدَ مجهولةِ الحجمِ والعميلُ يصرّحُ بـ30 ث ⇒ مرفوض", () => {
    const bytes = webm({ clusters: clusters40, defaultDurationMs: 40 });
    expect(measureMediaDurationMs(bytes)).toBe(42_540);
    expect(inspectChatMedia({ kind: "video", bytes, declaredDurationMs: 30_000 }).ok).toBe(true);
    expect(inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 30_000 })).toEqual(
      DURATION,
    );
  });

  it("`Duration` يعلنُ 10 ث والكتلُ تمتدُّ إلى 42.5 ث ⇒ مرفوض", () => {
    const bytes = webm({ clusters: clusters40, defaultDurationMs: 40, declaredDurationMs: 10_000 });
    expect(inspectDirectChatMedia({ kind: "video", bytes })).toEqual(DURATION);
  });

  it("عناقيدُ معلومةُ الحجمِ كذلك، ومقطعٌ قصيرٌ بنهايةٍ مُثبَتةٍ يُقبَلُ بمدّتِه", () => {
    const short = webm({
      clusters: [
        { at: 0, blocks: [0, 1000] },
        { at: 2000, blocks: [0, 3000] },
      ],
      defaultDurationMs: 40,
      unknownSizeClusters: false,
    });
    expect(measureMediaDurationMs(short)).toBe(5_040);
    expect(
      inspectDirectChatMedia({ kind: "video", bytes: short, declaredDurationMs: 29_000 }),
    ).toMatchObject({
      ok: true,
      durationMs: 5_040,
    });
  });

  it("بلا أيِّ كتلة ⇒ غيرُ قابلٍ للقياس ⇒ مرفوض مع تصريحٍ مقبول", () => {
    const bytes = webm({ clusters: [] });
    expect(measureMediaDurationMs(bytes)).toBeNull();
    expect(inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 5_000 })).toEqual(
      DURATION,
    );
  });
});

describe("WR-73 — WebM: آخرُ إطارٍ قربَ حدِّ 30 ث بلا نهايةٍ مُثبَتة (مراجعة #810)", () => {
  // آخرُ إطارٍ يبدأُ عندَ 29.9 ث — طابعُ بدايتِه أقلُّ من الحدّ، ونهايتُه غيرُ معلومة.
  const nearLimit = [
    { at: 0, blocks: [0, 10_000, 20_000] },
    { at: 29_000, blocks: [0, 900] },
  ];

  it("فيديو بلا `BlockDuration` ولا `DefaultDuration`: آخرُ إطارٍ عندَ 29.9 ث ⇒ غيرُ مُثبَت ⇒ مرفوض والعميلُ يصرّحُ بـ29.9 ث", () => {
    const bytes = webm({ clusters: nearLimit });
    expect(measureMediaDurationMs(bytes)).toBeNull();
    expect(inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 29_900 })).toEqual(
      DURATION,
    );
  });

  it("ولا يُنقذُه `Info/Duration` المعلنُ 29.95 ث: الإعلانُ ليس إثباتًا لنهايةِ آخرِ إطار", () => {
    const bytes = webm({ clusters: nearLimit, declaredDurationMs: 29_950 });
    expect(measureMediaDurationMs(bytes)).toBeNull();
    expect(inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 29_950 })).toEqual(
      DURATION,
    );
  });

  it("الإطاراتُ قبلَ الأخيرِ لا تُنقذُ نهايةَ الأخير: كلُّها بمدّةٍ والأخيرُ بلا مدّة ⇒ مرفوض", () => {
    const bytes = webm({
      clusters: [
        {
          at: 0,
          blocks: [
            { rel: 0, durationMs: 40 },
            { rel: 29_000, durationMs: 40 },
          ],
        },
        { at: 29_000, blocks: [{ rel: 900 }] },
      ],
    });
    expect(measureMediaDurationMs(bytes)).toBeNull();
  });

  it("`BlockDuration` الصفرُ ليس نهايةً مُثبَتة ⇒ مرفوض", () => {
    const bytes = webm({
      clusters: [
        {
          at: 29_000,
          blocks: [
            { rel: 0, durationMs: 40 },
            { rel: 900, durationMs: 0 },
          ],
        },
      ],
    });
    expect(measureMediaDurationMs(bytes)).toBeNull();
  });

  it("آخرُ إطارٍ يبدأُ عندَ 29.9 ث ومدّتُه الفعليّةُ 200 ms (`BlockDuration`) ⇒ 30.1 ث ⇒ مرفوض", () => {
    const bytes = webm({
      clusters: [
        {
          at: 29_000,
          blocks: [
            { rel: 0, durationMs: 40 },
            { rel: 900, durationMs: 200 },
          ],
        },
      ],
    });
    expect(measureMediaDurationMs(bytes)).toBe(30_100);
    expect(inspectDirectChatMedia({ kind: "video", bytes, declaredDurationMs: 29_900 })).toEqual(
      DURATION,
    );
  });

  it("وبمدّةٍ فعليّةٍ 100 ms ⇒ 30.0 ث بالضبط ⇒ مقبولٌ عندَ الحدّ (الحدُّ لم يُخفَّض)", () => {
    const bytes = webm({
      clusters: [
        {
          at: 29_000,
          blocks: [
            { rel: 0, durationMs: 40 },
            { rel: 900, durationMs: 100 },
          ],
        },
      ],
    });
    expect(measureMediaDurationMs(bytes)).toBe(30_000);
    expect(inspectDirectChatMedia({ kind: "video", bytes })).toMatchObject({
      ok: true,
      durationMs: 30_000,
    });
  });

  it("`DefaultDuration` 150 ms وآخرُ طابعٍ 29.9 ث ⇒ 30.05 ث ⇒ مرفوض", () => {
    const bytes = webm({ clusters: nearLimit, defaultDurationMs: 150 });
    expect(measureMediaDurationMs(bytes)).toBe(30_050);
    expect(inspectDirectChatMedia({ kind: "video", bytes })).toEqual(DURATION);
  });

  it("كتلةٌ مرصوصةٌ بثلاثةِ إطاراتٍ × `DefaultDuration` 40 ms عندَ 29.9 ث ⇒ 30.02 ث ⇒ مرفوض", () => {
    const bytes = webm({
      clusters: [{ at: 29_000, blocks: [{ rel: 900, laced: 3 }] }],
      defaultDurationMs: 40,
    });
    expect(measureMediaDurationMs(bytes)).toBe(30_020);
  });

  it("كتلةُ فيديو مرصوصةٌ بلا أيِّ مدّة ⇒ غيرُ قابلةٍ للقياس ولو لم تكن الأخيرة", () => {
    const bytes = webm({
      clusters: [
        {
          at: 0,
          blocks: [
            { rel: 0, laced: 3 },
            { rel: 1000, durationMs: 40 },
          ],
        },
      ],
    });
    expect(measureMediaDurationMs(bytes)).toBeNull();
  });

  it("فيديو + صوت Opus: الصوتُ مُثبَتٌ والفيديو الأخيرُ بلا نهاية ⇒ مرفوض", () => {
    const bytes = webm({
      clusters: [
        {
          at: 29_000,
          blocks: [{ rel: 0, track: 2 }, { rel: 900 }, { rel: 980, track: 2 }],
        },
      ],
      extraTracks: [{ number: 2, type: 2, codec: "A_OPUS" }],
    });
    expect(measureMediaDurationMs(bytes)).toBeNull();
  });

  it("فيديو + صوت Opus: كلاهما مُثبَت، والصوتُ يمتدُّ بعدَ آخرِ إطارِ فيديو إلى 30.04 ث ⇒ مرفوض", () => {
    const bytes = webm({
      clusters: [
        {
          at: 29_000,
          blocks: [
            { rel: 900, durationMs: 40 },
            { rel: 980, track: 2, opusToc: 0x7b },
          ],
        },
      ],
      // 0x7b = CELT FB 20 ms، رمزُ 3 بعددِ إطاراتٍ 3 ⇒ 60 ms.
      extraTracks: [{ number: 2, type: 2, codec: "A_OPUS" }],
    });
    // حزمةٌ برمزِ 3 تحتاجُ بايتَ العدّ: u8(0x7b, 0, 0) ⇒ عددٌ صفريّ ⇒ مشوَّهة ⇒ مرفوض.
    expect(measureMediaDurationMs(bytes)).toBeNull();
    const ok = webm({
      clusters: [
        {
          at: 29_000,
          blocks: [
            { rel: 900, durationMs: 40 },
            { rel: 980, track: 2, opusToc: 0x79 },
          ],
        },
      ],
      // 0x79 = CELT FB 20 ms، رمزُ 1 (إطاران) ⇒ 40 ms ⇒ 29.98 + 0.04 = 30.02 ث.
      extraTracks: [{ number: 2, type: 2, codec: "A_OPUS" }],
    });
    expect(measureMediaDurationMs(ok)).toBe(30_020);
    expect(inspectDirectChatMedia({ kind: "video", bytes: ok })).toEqual(DURATION);
  });

  it("صوتُ WebM بغيرِ Opus وبلا مدّة ⇒ لا يُحَدُّ بالكتلةِ التالية ⇒ مرفوض", () => {
    const bytes = webm({
      trackType: 2,
      codec: "A_VORBIS",
      clusters: [{ at: 0, blocks: [0, 20, 40] }],
    });
    expect(measureMediaDurationMs(bytes)).toBeNull();
  });

  it("إغلاقٌ عندَ الشكّ: مسارُ ترجمة، أو كتلةٌ لمسارٍ غيرِ مُعلَن، أو بايتاتٌ بعدَ `Segment` ⇒ مرفوض", () => {
    const base = { clusters: [{ at: 0, blocks: [0, 1000] }], defaultDurationMs: 40 } as const;
    expect(measureMediaDurationMs(webm(base))).toBe(1_040);
    expect(
      measureMediaDurationMs(
        webm({ ...base, extraTracks: [{ number: 2, type: 0x11, codec: "S_TEXT/UTF8" }] }),
      ),
    ).toBeNull();
    expect(
      measureMediaDurationMs(
        webm({ ...base, clusters: [{ at: 0, blocks: [0, { rel: 1000, track: 3 }] }] }),
      ),
    ).toBeNull();
    expect(measureMediaDurationMs(webm({ ...base, knownSizeSegment: true }))).toBe(1_040);
    expect(
      measureMediaDurationMs(
        webm({
          ...base,
          knownSizeSegment: true,
          trailing: webm({ ...base, clusters: clusters60 }),
        }),
      ),
    ).toBeNull();
  });

  it("تسجيلُ Chromium الحقيقيّ (Opus بلا `DefaultDuration`) يبقى مقبولًا: النهايةُ من TOC", () => {
    const bytes = fixture("chromium-recorded.webm");
    expect(measureMediaDurationMs(bytes)).toBe(2_460);
    expect(inspectDirectChatMedia({ kind: "voice", bytes })).toMatchObject({
      ok: true,
      durationMs: 2_460,
    });
  });
});

describe("WR-73 — الصوت: المدّةُ من المحتوى كذلك", () => {
  it("Ogg/Opus: 130 ث من الحِزَم و`granule` الأخيرُ مزوَّرٌ صغيرًا ⇒ مرفوض", () => {
    const bytes = oggOpus({ packets: 6500, granule: 48_000 });
    expect(measureMediaDurationMs(bytes)).toBe(130_000);
    expect(inspectDirectChatMedia({ kind: "voice", bytes, declaredDurationMs: 60_000 })).toEqual(
      DURATION,
    );
  });

  it("Ogg/Opus: 10 ث يُقبَلُ بمدّتِه المُقاسةِ لا المصرَّح بها", () => {
    const bytes = oggOpus({ packets: 500 });
    expect(
      inspectDirectChatMedia({ kind: "voice", bytes, declaredDurationMs: 1_000 }),
    ).toMatchObject({
      ok: true,
      kind: "voice",
      durationMs: 10_000,
    });
  });

  it("WebM صوتيّ بلا `Duration` فوقَ 120 ث والعميلُ يصرّحُ بـ60 ث ⇒ مرفوض", () => {
    const bytes = webm({
      trackType: 2,
      clusters: Array.from({ length: 27 }, (_, i) => ({ at: i * 5000, blocks: [0] })),
    });
    // نهايةُ آخرِ حزمةٍ من TOC: 130 ث + 20 ms.
    expect(measureMediaDurationMs(bytes)).toBe(130_020);
    expect(inspectDirectChatMedia({ kind: "voice", bytes, declaredDurationMs: 60_000 })).toEqual(
      DURATION,
    );
  });

  it("MP4 صوتيٌّ مجزّأ فوقَ 120 ث بلا مدّةٍ في الرأس ⇒ مرفوض", () => {
    const bytes = mp4({ handler: "soun", fragments: [{ samples: 125, duration: 1000 }] });
    expect(inspectDirectChatMedia({ kind: "voice", bytes, declaredDurationMs: 60_000 })).toEqual(
      DURATION,
    );
  });

  it("صوتٌ غيرُ قابلٍ للقياس ⇒ مرفوض مع تصريحٍ مقبول", () => {
    const bytes = mp4({
      handler: "soun",
      fragments: [{ samples: 5, duration: 1000 }],
      durationIn: "none",
    });
    expect(inspectDirectChatMedia({ kind: "voice", bytes, declaredDurationMs: 5_000 })).toEqual(
      DURATION,
    );
  });
});

describe("WR-73 — حدودُ نطاقِ الإصلاح", () => {
  it("محادثةُ الطلب (WR-74 · ADR 0336): التصريحُ لا يدخلُ الحكم — المدّةُ من الحاويةِ وحدَها", () => {
    const bytes = mp4({ fragments: [{ samples: 5, duration: 1000 }] });
    expect(inspectChatMedia({ kind: "video", bytes, declaredDurationMs: 5_000 })).toMatchObject({
      ok: true,
      durationSource: "container",
    });
    const unmeasurable = mp4({ fragments: [{ samples: 5, duration: 1000 }] }).slice(0, 120);
    expect(
      inspectChatMedia({ kind: "video", bytes: unmeasurable, declaredDurationMs: 5_000 }).ok,
    ).toBe(false);
  });
});
