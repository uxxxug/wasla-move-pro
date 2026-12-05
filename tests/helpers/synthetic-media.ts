/**
 * الغرض: `WR-73` (ADR 0335) — بُناةُ ملفّاتِ وسائطَ اصطناعيّةٍ صغيرةٍ للاختباراتِ العدائيّة على
 *   قياسِ المدّة: MP4 مجزّأٌ (`moof/trun`) أو ثابتٌ (`stts`)، وWebM بلا `Duration` بعناقيدَ
 *   مجهولةِ الحجم، وOgg/Opus. بنيةٌ زمنيّةٌ حقيقيّةٌ ببايتاتِ وسائطَ وهميّة — لا تُشغَّل، تُفحَص.
 * الحالة: منفّذ فعلياً — أداةُ اختبار.
 * ينتمي إلى: tests/helpers
 * يُستخدم من: `tests/unit/wr-73-direct-chat-media-duration.test.ts` ·
 *   `tests/integration/wr-73-direct-chat-media.test.ts`.
 */

const u8 = (...v: number[]) => Uint8Array.from(v);
const be32 = (n: number) => u8((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
const be16 = (n: number) => u8((n >>> 8) & 0xff, n & 0xff);
const le32 = (n: number) => u8(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
const ascii = (s: string) => new TextEncoder().encode(s);

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const box = (type: string, ...body: Uint8Array[]) => {
  const payload = concat(...body);
  return concat(be32(8 + payload.length), ascii(type), payload);
};
const full = (type: string, version: number, flags: number, ...body: Uint8Array[]) =>
  box(type, u8(version, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff), ...body);

export interface Mp4Options {
  readonly handler?: "vide" | "soun";
  readonly timescale?: number;
  /** مدّةُ `mvhd`/`mdhd` بوحدةِ timescale (0 = «غيرُ معروفة» كما يكتبُ MediaRecorder). */
  readonly headerDuration?: number;
  /** جدولُ `stts` الثابت: `[count, delta]`. */
  readonly stts?: ReadonlyArray<readonly [number, number]>;
  /** أجزاءُ `moof`: لكلٍّ منها عددُ العيّناتِ ومدّةُ كلٍّ منها. */
  readonly fragments?: ReadonlyArray<{ readonly samples: number; readonly duration: number }>;
  /** كيف تُكتَبُ مدّةُ العيّنةِ في الأجزاء: داخلَ `trun`، أو افتراضيّةٌ في `tfhd`/`trex`، أو لا شيء. */
  readonly durationIn?: "trun" | "tfhd" | "trex" | "none";
  /** `tfdt` لكلِّ جزء (افتراضيًّا: يُكتَبُ بالبدايةِ الصحيحة). */
  readonly tfdt?: boolean;
}

export function mp4(options: Mp4Options = {}): Uint8Array {
  const handler = options.handler ?? "vide";
  const ts = options.timescale ?? 1000;
  const dur = options.headerDuration ?? 0;
  const fragments = options.fragments ?? [];
  const durationIn = options.durationIn ?? "trun";
  const stts = options.stts ?? [];
  const ftyp = box("ftyp", ascii("isom"), be32(0x200), ascii("isomiso6mp41"));
  const mvhd = full("mvhd", 0, 0, be32(0), be32(0), be32(ts), be32(dur), new Uint8Array(80));
  const tkhd = full(
    "tkhd",
    0,
    3,
    be32(0),
    be32(0),
    be32(1),
    be32(0),
    be32(dur),
    new Uint8Array(60),
  );
  const mdhd = full("mdhd", 0, 0, be32(0), be32(0), be32(ts), be32(dur), be16(0x55c4), be16(0));
  const hdlr = full("hdlr", 0, 0, be32(0), ascii(handler), new Uint8Array(12), u8(0));
  const sttsBox = full(
    "stts",
    0,
    0,
    be32(stts.length),
    ...stts.flatMap(([c, d]) => [be32(c), be32(d)]),
  );
  const stbl = box("stbl", full("stsd", 0, 0, be32(0)), sttsBox);
  const minf = box("minf", stbl);
  const trak = box("trak", tkhd, box("mdia", mdhd, hdlr, minf));
  const trex = full(
    "trex",
    0,
    0,
    be32(1),
    be32(1),
    be32(durationIn === "trex" ? (fragments[0]?.duration ?? 0) : 0),
    be32(0),
    be32(0),
  );
  // trex بمدّةٍ صفريّةٍ عندَ غيرِ "trex": الجزءُ يحملُ مدّتَه بنفسِه أو لا شيء.
  const mvex =
    fragments.length > 0 ? box("mvex", durationIn === "none" ? new Uint8Array() : trex) : null;
  const moov = mvex === null ? box("moov", mvhd, trak) : box("moov", mvhd, trak, mvex);
  let start = 0;
  const moofs = fragments.map((f, i) => {
    const tfhdFlags = durationIn === "tfhd" ? 0x020008 : 0x020000;
    const tfhd =
      durationIn === "tfhd"
        ? full("tfhd", 0, tfhdFlags, be32(1), be32(f.duration))
        : full("tfhd", 0, tfhdFlags, be32(1));
    const tfdt = options.tfdt === false ? new Uint8Array() : full("tfdt", 0, 0, be32(start));
    const trunFlags = durationIn === "trun" ? 0x000101 : 0x000001;
    const perSample =
      durationIn === "trun" ? Array.from({ length: f.samples }, () => be32(f.duration)) : [];
    const trun = full("trun", 0, trunFlags, be32(f.samples), be32(0), ...perSample);
    start += f.samples * f.duration;
    return box("moof", full("mfhd", 0, 0, be32(i + 1)), box("traf", tfhd, tfdt, trun));
  });
  const mdat = box("mdat", new Uint8Array(16));
  return concat(ftyp, moov, ...moofs, mdat);
}

/* ---------------------------------------------------------------- WebM */

const vsize = (n: number) => {
  if (n < 0x7f) return u8(0x80 | n);
  if (n < 0x3fff) return u8(0x40 | (n >> 8), n & 0xff);
  if (n < 0x1fffff) return u8(0x20 | (n >> 16), (n >> 8) & 0xff, n & 0xff);
  return u8(0x10 | (n >>> 24), (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
};
const idBytes = (id: number) => {
  const out: number[] = [];
  let v = id;
  while (v > 0) {
    out.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return Uint8Array.from(out);
};
const el = (id: number, ...body: Uint8Array[]) => {
  const payload = concat(...body);
  return concat(idBytes(id), vsize(payload.length), payload);
};
const unknownSize = (id: number, ...body: Uint8Array[]) =>
  concat(idBytes(id), u8(0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff), ...body);
const uint = (id: number, n: number) => el(id, be32(n));
const f64 = (id: number, n: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, n);
  return el(id, b);
};

export interface WebmBlock {
  /** الإزاحةُ النسبيّةُ عن طابعِ العنقود (ms). */
  readonly rel: number;
  readonly track?: number;
  /** `BlockDuration` (ms) — يكتبُ الكتلةَ `BlockGroup` بدلَ `SimpleBlock`. */
  readonly durationMs?: number;
  /** بايتُ TOC لحزمةِ Opus (الافتراضيُّ 0x78 = إطارٌ واحدٌ 20 ms). */
  readonly opusToc?: number;
  /** عددُ الإطاراتِ المرصوصة (lacing بحجمٍ ثابت). */
  readonly laced?: number;
}

export interface WebmTrack {
  readonly number: number;
  readonly type: number;
  readonly codec: string;
  /** `DefaultDuration` بالملّي ثانية. */
  readonly defaultDurationMs?: number;
}

export interface WebmOptions {
  readonly trackType?: 1 | 2;
  /** الافتراضيّ: `A_OPUS` للصوت و`V_VP8` للفيديو. */
  readonly codec?: string;
  /** `DefaultDuration` للمسارِ 1 بالملّي ثانية — يُحذَفُ إن لم يُعطَ (كما يفعلُ MediaRecorder). */
  readonly defaultDurationMs?: number;
  /** مساراتٌ إضافيّةٌ بعدَ المسارِ 1. */
  readonly extraTracks?: readonly WebmTrack[];
  /** `Info/Duration` بالملّي ثانية — يُحذَفُ إن لم يُعطَ (كما يفعلُ MediaRecorder). */
  readonly declaredDurationMs?: number;
  /** عناقيد: بدايةُ كلٍّ منها بالملّي ثانية، وكتلُه (إزاحةٌ نسبيّةٌ أو وصفٌ كامل). */
  readonly clusters: ReadonlyArray<{
    readonly at: number;
    readonly blocks: ReadonlyArray<number | WebmBlock>;
  }>;
  readonly unknownSizeClusters?: boolean;
  /** `Segment` بحجمٍ معلوم (الافتراضيُّ مجهول، كما يكتبُه MediaRecorder). */
  readonly knownSizeSegment?: boolean;
  /** بايتاتٌ بعدَ نهايةِ `Segment`. */
  readonly trailing?: Uint8Array;
}

const trackEntry = (t: WebmTrack) =>
  el(
    0xae,
    el(0xd7, u8(t.number)),
    el(0x83, u8(t.type)),
    el(0x86, ascii(t.codec)),
    ...(t.defaultDurationMs === undefined ? [] : [uint(0x23e383, t.defaultDurationMs * 1_000_000)]),
  );

export function webm(options: WebmOptions): Uint8Array {
  const header = el(0x1a45dfa3, el(0x4282, ascii("webm")));
  const info = el(
    0x1549a966,
    uint(0x2ad7b1, 1_000_000),
    ...(options.declaredDurationMs === undefined ? [] : [f64(0x4489, options.declaredDurationMs)]),
  );
  const type = options.trackType ?? 1;
  const all: WebmTrack[] = [
    {
      number: 1,
      type,
      codec: options.codec ?? (type === 2 ? "A_OPUS" : "V_VP8"),
      ...(options.defaultDurationMs === undefined
        ? {}
        : { defaultDurationMs: options.defaultDurationMs }),
    },
    ...(options.extraTracks ?? []),
  ];
  const codecOf = new Map(all.map((t) => [t.number, t.codec]));
  const tracks = el(0x1654ae6b, ...all.map(trackEntry));
  const blockBytes = (spec: WebmBlock) => {
    const track = spec.track ?? 1;
    const frames = spec.laced ?? 1;
    const frame =
      codecOf.get(track) === "A_OPUS" ? u8(spec.opusToc ?? 0x78, 0, 0) : new Uint8Array(4);
    const lacing = frames > 1 ? u8(0x84 | 0x04, frames - 1) : u8(0x80);
    const body = concat(
      u8(0x80 | track),
      be16(spec.rel & 0xffff),
      lacing.subarray(0, 1),
      ...(frames > 1 ? [lacing.subarray(1)] : []),
      ...Array.from({ length: frames }, () => frame),
    );
    if (spec.durationMs === undefined) return el(0xa3, body);
    // `Block` لا يحملُ بتَّ keyframe.
    body[1 + 2] = (body[1 + 2] as number) & 0x7f;
    return el(0xa0, el(0xa1, body), uint(0x9b, spec.durationMs));
  };
  const clusters = options.clusters.map((c) => {
    const body = [
      uint(0xe7, c.at),
      ...c.blocks.map((b) => blockBytes(typeof b === "number" ? { rel: b } : b)),
    ];
    return options.unknownSizeClusters === false
      ? el(0x1f43b675, ...body)
      : unknownSize(0x1f43b675, ...body);
  });
  const segment = options.knownSizeSegment
    ? el(0x18538067, info, tracks, ...clusters)
    : unknownSize(0x18538067, info, tracks, ...clusters);
  return concat(header, segment, options.trailing ?? new Uint8Array(0));
}

/* ---------------------------------------------------------------- Ogg/Opus */

function oggPage(
  serial: number,
  seq: number,
  granule: number,
  type: number,
  packets: Uint8Array[],
) {
  const lacing: number[] = [];
  for (const p of packets) {
    let n = p.length;
    while (n >= 255) {
      lacing.push(255);
      n -= 255;
    }
    lacing.push(n);
  }
  return concat(
    ascii("OggS"),
    u8(0, type),
    le32(granule),
    le32(0),
    le32(serial),
    le32(seq),
    le32(0),
    u8(lacing.length),
    Uint8Array.from(lacing),
    ...packets,
  );
}

/** Ogg/Opus بحِزَمِ 20 ms (TOC = 0x78: CELT FB 20 ms، إطارٌ واحد). */
export function oggOpus(options: {
  readonly packets: number;
  readonly granule?: number;
}): Uint8Array {
  const head = concat(ascii("OpusHead"), u8(1, 1), be16(0).reverse(), le32(48_000), u8(0, 0, 0));
  const tags = concat(ascii("OpusTags"), le32(0), le32(0));
  const pages = [oggPage(7, 0, 0, 2, [head]), oggPage(7, 1, 0, 0, [tags])];
  let seq = 2;
  const per = 50;
  for (let i = 0; i < options.packets; i += per) {
    const n = Math.min(per, options.packets - i);
    const last = i + n >= options.packets;
    const granule = last && options.granule !== undefined ? options.granule : (i + n) * 960;
    pages.push(
      oggPage(
        7,
        seq++,
        granule,
        last ? 4 : 0,
        Array.from({ length: n }, () => u8(0x78, 0, 0)),
      ),
    );
  }
  return concat(...pages);
}
