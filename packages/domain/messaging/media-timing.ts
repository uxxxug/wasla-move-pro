/**
 * الغرض: `WR-73` (ADR 0335) — قياسُ مدّةِ الصوتِ والفيديو من **محتوى الملفّ** على الخادم، لا من
 *   تصريحِ العميل ولا من رقمِ رأسٍ واحد. المدّةُ المُقاسةُ هي **الأكبرُ** بينَ كلِّ الأدلّةِ الزمنيّةِ
 *   التي يقرؤها المشغِّلُ نفسُه:
 *   - MP4/MOV: `mvhd` و`mdhd` و`elst` و`mehd`، ومجموعُ `stts` (+ أكبرُ `ctts`) لكلِّ مسار، ومجموعُ
 *     مدَدِ العيّناتِ في كلِّ `moof/traf/trun` (الصيغةُ المجزّأة) بقيمِها الافتراضيّةِ من `tfhd`/`trex`
 *     وبدايتِها من `tfdt`.
 *   - WebM/Matroska: `Info/Duration` إن وُجِدَت، ونهايةُ كلِّ كتلةٍ = طابعُها (`Cluster/Timecode` +
 *     الإزاحةُ النسبيّة) + مدّتُها **المُثبَتة** (`BlockDuration` أو `DefaultDuration` أو عيّناتُ حزمةِ
 *     Opus) — يشملُ العناقيدَ مجهولةَ الحجمِ التي يكتبُها `MediaRecorder`. آخرُ إطارٍ في أيِّ مسارٍ
 *     بلا نهايةٍ مُثبَتة ⇒ `null` (لا يُعَدُّ طابعُ بدايتِه نهايةً للملفّ).
 *   - Ogg/Opus: مجموعُ مدَدِ الحِزَمِ من بايتِ TOC، وأكبرُ `granule_position`، مطروحًا منهما `pre-skip`.
 * الإغلاقُ عندَ الشكّ: أيُّ بنيةٍ زمنيّةٍ مشوَّهةٍ أو ناقصةٍ أو غيرِ مدعومةٍ ⇒ `null`، والمستدعي يرفضُ
 *   الملفَّ بـ`duration`. لا يُرجِعُ هذا الملفُّ مدّةً «مجهولةً» أبدًا.
 * الحالة: منفّذ فعلياً — دوالُّ نقيّة.
 * ينتمي إلى: packages/domain/messaging
 * يُستخدم من: `packages/domain/messaging/direct-chat-media.ts` (المحادثةُ المباشرة — `WR-73`، ADR 0335)
 *   و`packages/domain/messaging/chat-media.ts` (`inspectChatMedia` لمحادثةِ الطلب — `WR-74`، ADR 0336).
 */

const u16be = (b: Uint8Array, o: number) => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const u32be = (b: Uint8Array, o: number) =>
  (((b[o] ?? 0) << 24) >>> 0) +
  (((b[o + 1] ?? 0) << 16) | ((b[o + 2] ?? 0) << 8) | (b[o + 3] ?? 0));
const i32be = (b: Uint8Array, o: number) => u32be(b, o) | 0;
const u64be = (b: Uint8Array, o: number) => u32be(b, o) * 2 ** 32 + u32be(b, o + 4);
const u32le = (b: Uint8Array, o: number) =>
  ((b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16)) + (b[o + 3] ?? 0) * 2 ** 24;
const u16le = (b: Uint8Array, o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);

const ascii = (b: Uint8Array, o: number, n: number) => {
  let s = "";
  for (let i = 0; i < n; i++) s += String.fromCharCode(b[o + i] ?? 0);
  return s;
};

class Malformed extends Error {}
const fail = (): never => {
  throw new Malformed();
};

/* ------------------------------------------------------------------ MP4 / MOV */

interface Box {
  readonly type: string;
  readonly start: number;
  readonly payload: number;
  readonly end: number;
}

/** صناديقُ المستوى في `[start, end)` — أيُّ حجمٍ يتجاوزُ الحدَّ أو يقلُّ عن الرأسِ مشوَّه. */
function boxes(b: Uint8Array, start: number, end: number): Box[] {
  const out: Box[] = [];
  let at = start;
  while (at < end) {
    if (end - at < 8) fail();
    let size = u32be(b, at);
    const type = ascii(b, at + 4, 4);
    let header = 8;
    if (size === 1) {
      if (end - at < 16) fail();
      size = u64be(b, at + 8);
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header || at + size > end) fail();
    out.push({ type, start: at, payload: at + header, end: at + size });
    at += size;
  }
  return out;
}

const child = (b: Uint8Array, parent: Box, type: string): Box | undefined =>
  boxes(b, parent.payload, parent.end).find((x) => x.type === type);
const children = (b: Uint8Array, parent: Box, type: string): Box[] =>
  boxes(b, parent.payload, parent.end).filter((x) => x.type === type);

const need = (box: Box, bytes: number) => {
  if (box.end - box.payload < bytes) fail();
};

/** المدّةُ المعلنةُ في رأسٍ زمنيّ (`mvhd`/`mdhd`) بوحدةِ الملّي ثانية، أو `null` إن كانت «غيرَ معروفة». */
function headerDuration(b: Uint8Array, box: Box): { timescale: number; ms: number | null } {
  const v = b[box.payload] ?? 0;
  let timescale: number;
  let duration: number;
  let unknown: boolean;
  if (v === 1) {
    need(box, 32);
    timescale = u32be(b, box.payload + 20);
    duration = u64be(b, box.payload + 24);
    unknown =
      u32be(b, box.payload + 24) === 0xffffffff && u32be(b, box.payload + 28) === 0xffffffff;
  } else {
    need(box, 20);
    timescale = u32be(b, box.payload + 12);
    duration = u32be(b, box.payload + 16);
    unknown = duration === 0xffffffff;
  }
  if (timescale === 0) fail();
  return { timescale, ms: unknown || duration === 0 ? null : (duration / timescale) * 1000 };
}

interface Mp4Track {
  readonly id: number;
  readonly timescale: number;
  readonly media: boolean;
  /** مجموعُ مدَدِ العيّناتِ في الجدولِ الثابت (`stts`) + أكبرُ إزاحةِ عرض. */
  staticTicks: number;
  staticSamples: number;
  /** نهايةُ آخرِ جزءٍ مقروءٍ في الصيغةِ المجزّأة (وحدةُ المسار). */
  fragmentEnd: number;
  fragmentMax: number;
  fragmentSamples: number;
  defaultDuration: number | null;
}

function measureMp4(b: Uint8Array): number | null {
  const top = boxes(b, 0, b.length);
  const moovs = top.filter((x) => x.type === "moov");
  if (moovs.length !== 1) return null;
  const moov = moovs[0] as Box;
  const evidence: number[] = [];

  const mvhd = child(b, moov, "mvhd");
  if (mvhd === undefined) return null;
  const movie = headerDuration(b, mvhd);
  if (movie.ms !== null) evidence.push(movie.ms);

  const tracks = new Map<number, Mp4Track>();
  for (const trak of children(b, moov, "trak")) {
    const tkhd = child(b, trak, "tkhd");
    const mdia = child(b, trak, "mdia");
    if (tkhd === undefined || mdia === undefined) return null;
    need(tkhd, 24);
    const id = u32be(b, tkhd.payload + ((b[tkhd.payload] ?? 0) === 1 ? 20 : 12));
    const mdhd = child(b, mdia, "mdhd");
    const hdlr = child(b, mdia, "hdlr");
    if (mdhd === undefined || hdlr === undefined) return null;
    need(hdlr, 12);
    const handler = ascii(b, hdlr.payload + 8, 4);
    const media = headerDuration(b, mdhd);
    if (media.ms !== null) evidence.push(media.ms);
    const track: Mp4Track = {
      id,
      timescale: media.timescale,
      media: handler === "vide" || handler === "soun",
      staticTicks: 0,
      staticSamples: 0,
      fragmentEnd: 0,
      fragmentMax: 0,
      fragmentSamples: 0,
      defaultDuration: null,
    };
    if (tracks.has(id)) return null;
    tracks.set(id, track);

    const edts = child(b, trak, "edts");
    const elst = edts === undefined ? undefined : child(b, edts, "elst");
    if (elst !== undefined) {
      need(elst, 8);
      const v = b[elst.payload] ?? 0;
      const count = u32be(b, elst.payload + 4);
      const entry = v === 1 ? 20 : 12;
      if (8 + count * entry > elst.end - elst.payload) fail();
      let total = 0;
      for (let i = 0; i < count; i++) {
        const at = elst.payload + 8 + i * entry;
        total += v === 1 ? u64be(b, at) : u32be(b, at);
      }
      if (total > 0) evidence.push((total / movie.timescale) * 1000);
    }

    const minf = child(b, mdia, "minf");
    const stbl = minf === undefined ? undefined : child(b, minf, "stbl");
    if (stbl === undefined) return null;
    const stts = child(b, stbl, "stts");
    if (stts === undefined) return null;
    need(stts, 8);
    const entries = u32be(b, stts.payload + 4);
    if (8 + entries * 8 > stts.end - stts.payload) fail();
    for (let i = 0; i < entries; i++) {
      const at = stts.payload + 8 + i * 8;
      const count = u32be(b, at);
      track.staticSamples += count;
      track.staticTicks += count * u32be(b, at + 4);
    }
    const ctts = child(b, stbl, "ctts");
    if (ctts !== undefined && track.staticSamples > 0) {
      need(ctts, 8);
      const v = b[ctts.payload] ?? 0;
      const n = u32be(b, ctts.payload + 4);
      if (8 + n * 8 > ctts.end - ctts.payload) fail();
      let maxOffset = 0;
      for (let i = 0; i < n; i++) {
        const at = ctts.payload + 8 + i * 8 + 4;
        maxOffset = Math.max(maxOffset, v === 1 ? i32be(b, at) : u32be(b, at));
      }
      track.staticTicks += maxOffset;
    }
  }
  if (tracks.size === 0) return null;

  const mvex = child(b, moov, "mvex");
  if (mvex !== undefined) {
    const mehd = child(b, mvex, "mehd");
    if (mehd !== undefined) {
      need(mehd, 8);
      const v = b[mehd.payload] ?? 0;
      if (v === 1) need(mehd, 12);
      const d = v === 1 ? u64be(b, mehd.payload + 4) : u32be(b, mehd.payload + 4);
      if (d > 0) evidence.push((d / movie.timescale) * 1000);
    }
    for (const trex of children(b, mvex, "trex")) {
      need(trex, 24);
      const track = tracks.get(u32be(b, trex.payload + 4));
      if (track === undefined) return null;
      track.defaultDuration = u32be(b, trex.payload + 12);
    }
  }

  for (const moof of top.filter((x) => x.type === "moof")) {
    for (const traf of children(b, moof, "traf")) {
      const tfhd = child(b, traf, "tfhd");
      if (tfhd === undefined) return null;
      need(tfhd, 8);
      const flags = u32be(b, tfhd.payload) & 0xffffff;
      const track = tracks.get(u32be(b, tfhd.payload + 4));
      if (track === undefined) return null;
      let at = tfhd.payload + 8;
      if (flags & 0x01) at += 8;
      if (flags & 0x02) at += 4;
      let defaultDuration = track.defaultDuration;
      if (flags & 0x08) {
        if (at + 4 > tfhd.end) fail();
        defaultDuration = u32be(b, at);
      }
      const tfdt = child(b, traf, "tfdt");
      let time = track.fragmentEnd;
      if (tfdt !== undefined) {
        need(tfdt, 8);
        const v = b[tfdt.payload] ?? 0;
        if (v === 1) need(tfdt, 12);
        time = v === 1 ? u64be(b, tfdt.payload + 4) : u32be(b, tfdt.payload + 4);
      }
      for (const trun of children(b, traf, "trun")) {
        need(trun, 8);
        const tf = u32be(b, trun.payload) & 0xffffff;
        const count = u32be(b, trun.payload + 4);
        let p = trun.payload + 8;
        if (tf & 0x001) p += 4;
        if (tf & 0x004) p += 4;
        const fields = [0x100, 0x200, 0x400, 0x800].filter((f) => tf & f).length;
        if (p + count * fields * 4 > trun.end) fail();
        if (!(tf & 0x100) && count > 0 && defaultDuration === null) return null;
        let maxCto = 0;
        for (let i = 0; i < count; i++) {
          let q = p;
          let duration = defaultDuration ?? 0;
          if (tf & 0x100) {
            duration = u32be(b, q);
            q += 4;
          }
          if (tf & 0x200) q += 4;
          if (tf & 0x400) q += 4;
          if (tf & 0x800) maxCto = Math.max(maxCto, i32be(b, q));
          p += fields * 4;
          time += duration;
        }
        track.fragmentSamples += count;
        track.fragmentMax = Math.max(track.fragmentMax, time + maxCto);
      }
      track.fragmentEnd = time;
    }
  }

  let measuredMedia = false;
  for (const track of tracks.values()) {
    const samples = track.staticSamples + track.fragmentSamples;
    const ticks = Math.max(track.staticTicks, track.fragmentMax);
    if (samples > 0) evidence.push((ticks / track.timescale) * 1000);
    if (track.media && samples > 0 && ticks > 0) measuredMedia = true;
  }
  if (!measuredMedia) return null;
  return Math.max(...evidence);
}

/* ------------------------------------------------------------------ WebM / Matroska */

const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const TRACK_NUMBER = 0xd7;
const TRACK_TYPE = 0x83;
const DEFAULT_DURATION = 0x23e383;
const CLUSTER = 0x1f43b675;
const TIMECODE = 0xe7;
const SIMPLE_BLOCK = 0xa3;
const BLOCK_GROUP = 0xa0;
const BLOCK = 0xa1;
const BLOCK_DURATION = 0x9b;
const DURATION = 0x4489;
const TIMECODE_SCALE = 0x2ad7b1;
const CODEC_ID = 0x86;
/** معرّفاتُ المستوى الأوّلِ داخلَ `Segment` — تُنهي العنقودَ مجهولَ الحجم. */
const LEVEL1 = new Set([
  0x114d9b74,
  INFO,
  TRACKS,
  CLUSTER,
  0x1c53bb6b,
  0x1043a770,
  0x1254c367,
  0x1941a469,
]);

function vint(
  b: Uint8Array,
  at: number,
  keepMarker: boolean,
): { value: number; length: number; unknown: boolean } {
  const first = b[at];
  if (first === undefined || first === 0) fail();
  let length = 1;
  while (length <= 8 && !((first as number) & (0x80 >> (length - 1)))) length++;
  if (length > 8 || at + length > b.length) fail();
  let value = keepMarker ? (first as number) : (first as number) & (0xff >> length);
  let allOnes = value === 0xff >> length;
  for (let i = 1; i < length; i++) {
    const byte = b[at + i] as number;
    value = value * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  return { value, length, unknown: !keepMarker && allOnes };
}

interface Ebml {
  readonly id: number;
  readonly data: number;
  /** `null` = حجمٌ مجهول. */
  readonly end: number | null;
}

function element(b: Uint8Array, at: number, limit: number): Ebml {
  const id = vint(b, at, true);
  const size = vint(b, at + id.length, false);
  const data = at + id.length + size.length;
  if (data > limit) fail();
  if (size.unknown) return { id: id.value, data, end: null };
  const end = data + size.value;
  if (end > limit) fail();
  return { id: id.value, data, end };
}

function uintOf(b: Uint8Array, from: number, to: number): number {
  if (to - from > 8) fail();
  let v = 0;
  for (let i = from; i < to; i++) v = v * 256 + (b[i] as number);
  return v;
}

function floatOf(b: Uint8Array, from: number, to: number): number {
  const view = new DataView(b.buffer, b.byteOffset + from, to - from);
  if (to - from === 4) return view.getFloat32(0);
  if (to - from === 8) return view.getFloat64(0);
  return fail();
}

/**
 * نهايةُ كلِّ إطارٍ يجبُ أن تكونَ **مُثبَتة**، لا مُفترَضةً صفرًا: طابعُ البدايةِ وحدَه لا يُثبِتُ أين
 * ينتهي الإطار. مصادرُ النهايةِ المقبولة، بهذا الترتيب:
 *   ١. `BlockDuration` (> 0) في `BlockGroup`.
 *   ٢. `DefaultDuration` (> 0) للمسار × عددِ الإطاراتِ في الكتلة.
 *   ٣. مسارُ `A_OPUS` بكتلةٍ غيرِ مُرصوصة (بلا lacing): عددُ العيّناتِ من بايتِ TOC في الحزمةِ نفسِها.
 * وما عدا ذلك «غيرُ مُثبَت»:
 *   - في مسارِ الصوت: يُرفَضُ الملفُّ مهما كان موضعُ الكتلة — الإطارُ الصوتيُّ يحملُ مدّتَه في
 *     محتواه، ولا يحدُّه طابعُ الكتلةِ التالية.
 *   - في مسارِ الفيديو: الإطارُ يُعرَضُ حتى الإطارِ التالي في مساره، فلا يُعتَدُّ بنهايتِه إلّا إن
 *     كان **آخرَ** إطارٍ في المسار — وعندئذٍ يُرفَضُ الملفّ (`null`)، فلا تُقبَلُ مدّةٌ تنتهي عندَ
 *     بدايةِ آخرِ إطار. وكتلةُ فيديو مُرصوصةٌ بلا مدّةٍ تُرفَضُ كذلك.
 * والإغلاقُ عندَ الشكّ: مسارٌ غيرُ الصوتِ والفيديو، أو كتلةٌ لمسارٍ غيرِ مُعلَن، أو `Segment` متداخل،
 * أو بايتاتٌ بعدَ نهايةِ `Segment` المعلومة ⇒ `null`.
 */
function measureWebm(b: Uint8Array): number | null {
  const header = element(b, 0, b.length);
  if (header.id !== 0x1a45dfa3 || header.end === null) return null;
  const segment = element(b, header.end, b.length);
  if (segment.id !== SEGMENT) return null;
  if (segment.end !== null && segment.end !== b.length) return null;
  const segEnd = segment.end ?? b.length;

  let scale = 1_000_000;
  let declaredDuration: number | null = null;
  const tracks = new Map<
    number,
    { readonly type: number; readonly codec: string; readonly def: number }
  >();
  /** لكلِّ مسار: أكبرُ بدايةٍ رآها، وهل نهايةُ كلِّ كتلةٍ بتلك البدايةِ مُثبَتة. */
  const last = new Map<number, { startNs: number; proven: boolean }>();
  let maxEndNs = -1;
  let blocks = 0;

  const block = (
    from: number,
    to: number,
    cluster: number | null,
    durationTicks: number | null,
  ) => {
    if (cluster === null) fail();
    const trackNo = vint(b, from, false);
    const track = tracks.get(trackNo.value);
    if (track === undefined) fail();
    const t = track as { readonly type: number; readonly codec: string; readonly def: number };
    const p = from + trackNo.length;
    if (p + 3 > to) fail();
    const rel = (u16be(b, p) << 16) >> 16;
    const flags = b[p + 2] as number;
    const laced = (flags & 0x06) !== 0;
    let frames = 1;
    if (laced) {
      if (p + 4 > to) fail();
      frames = (b[p + 3] as number) + 1;
    }
    const startNs = ((cluster as number) + rel) * scale;
    let lengthNs: number | null = null;
    if (durationTicks !== null && durationTicks > 0) lengthNs = durationTicks * scale;
    else if (t.def > 0) lengthNs = frames * t.def;
    else if (t.codec === "A_OPUS" && !laced) {
      const samples = opusPacketSamples(b.subarray(p + 3, to));
      if (samples > 0) lengthNs = (samples * 1_000_000_000) / 48_000;
    }
    if (lengthNs === null && (t.type === 2 || laced)) fail();
    blocks++;
    const proven = lengthNs !== null;
    maxEndNs = Math.max(maxEndNs, startNs + (lengthNs ?? 0));
    const seen = last.get(trackNo.value);
    if (seen === undefined || startNs > seen.startNs) last.set(trackNo.value, { startNs, proven });
    else if (startNs === seen.startNs) seen.proven = seen.proven && proven;
  };

  let at = segment.data;
  while (at < segEnd) {
    const el = element(b, at, segEnd);
    if (el.id === SEGMENT || el.id === 0x1a45dfa3) return null;
    if (el.id === INFO || el.id === TRACKS) {
      if (el.end === null) return null;
    }
    if (el.id === INFO) {
      let p = el.data;
      while (p < (el.end as number)) {
        const c = element(b, p, el.end as number);
        if (c.end === null) return null;
        if (c.id === TIMECODE_SCALE) scale = uintOf(b, c.data, c.end);
        if (c.id === DURATION) declaredDuration = floatOf(b, c.data, c.end);
        p = c.end;
      }
      if (scale <= 0) return null;
      at = el.end as number;
      continue;
    }
    if (el.id === TRACKS) {
      let p = el.data;
      while (p < (el.end as number)) {
        const entry = element(b, p, el.end as number);
        if (entry.end === null) return null;
        if (entry.id === TRACK_ENTRY) {
          let number = -1;
          let type = -1;
          let def = 0;
          let codec = "";
          let q = entry.data;
          while (q < entry.end) {
            const c = element(b, q, entry.end);
            if (c.end === null) return null;
            if (c.id === TRACK_NUMBER) number = uintOf(b, c.data, c.end);
            if (c.id === TRACK_TYPE) type = uintOf(b, c.data, c.end);
            if (c.id === DEFAULT_DURATION) def = uintOf(b, c.data, c.end);
            if (c.id === CODEC_ID) codec = ascii(b, c.data, c.end - c.data).replace(/\0+$/, "");
            q = c.end;
          }
          if (number < 1 || tracks.has(number)) return null;
          if (type !== 1 && type !== 2) return null;
          tracks.set(number, { type, codec, def });
        }
        p = entry.end;
      }
      at = el.end as number;
      continue;
    }
    if (el.id === CLUSTER) {
      const limit = el.end ?? segEnd;
      let cluster: number | null = null;
      let p = el.data;
      while (p < limit) {
        const id = vint(b, p, true).value;
        if (el.end === null && LEVEL1.has(id)) break;
        const c = element(b, p, limit);
        if (c.end === null) return null;
        if (c.id === TIMECODE) cluster = uintOf(b, c.data, c.end);
        else if (c.id === SIMPLE_BLOCK) block(c.data, c.end, cluster, null);
        else if (c.id === BLOCK_GROUP) {
          let blockAt: Ebml | null = null;
          let duration: number | null = null;
          let q = c.data;
          while (q < c.end) {
            const g = element(b, q, c.end);
            if (g.end === null) return null;
            if (g.id === BLOCK) {
              if (blockAt !== null) return null;
              blockAt = g;
            }
            if (g.id === BLOCK_DURATION) duration = uintOf(b, g.data, g.end);
            q = g.end;
          }
          if (blockAt === null) return null;
          block(blockAt.data, blockAt.end as number, cluster, duration);
        }
        p = c.end;
      }
      at = p;
      continue;
    }
    if (el.end === null) return null;
    at = el.end;
  }

  if (blocks === 0 || maxEndNs <= 0) return null;
  for (const tail of last.values()) if (!tail.proven) return null;
  const measured = maxEndNs / 1_000_000;
  const declared = declaredDuration === null ? 0 : (declaredDuration * scale) / 1_000_000;
  if (!Number.isFinite(declared)) return null;
  return Math.max(measured, declared);
}

/* ------------------------------------------------------------------ Ogg / Opus */

/** عددُ العيّناتِ (48 kHz) في حزمةِ Opus من بايتِ TOC — RFC 6716 §3.1. */
function opusPacketSamples(packet: Uint8Array): number {
  if (packet.length === 0) return 0;
  const toc = packet[0] as number;
  const config = toc >> 3;
  let frame: number;
  if (config < 12) frame = [480, 960, 1920, 2880][config % 4] as number;
  else if (config < 16) frame = [480, 960][config % 2] as number;
  else frame = [120, 240, 480, 960][config % 4] as number;
  const code = toc & 3;
  if (code === 0) return frame;
  if (code === 1 || code === 2) return frame * 2;
  if (packet.length < 2) fail();
  const count = (packet[1] as number) & 0x3f;
  if (count === 0) fail();
  return frame * count;
}

function measureOgg(b: Uint8Array): number | null {
  let at = 0;
  let serial: number | null = null;
  let packetIndex = 0;
  let pending: Uint8Array[] = [];
  let preSkip = 0;
  let samples = 0;
  let maxGranule = 0;
  let audioPackets = 0;
  while (at < b.length) {
    if (b.length - at < 27 || ascii(b, at, 4) !== "OggS" || b[at + 4] !== 0) return null;
    const pageSerial = u32le(b, at + 14);
    if (serial === null) serial = pageSerial;
    else if (serial !== pageSerial) return null;
    const granuleLo = u32le(b, at + 6);
    const granuleHi = u32le(b, at + 10);
    const segments = b[at + 26] as number;
    const tableEnd = at + 27 + segments;
    if (tableEnd > b.length) return null;
    let body = tableEnd;
    for (let i = 0; i < segments; i++) body += b[at + 27 + i] as number;
    if (body > b.length) return null;
    if (!(granuleLo === 0xffffffff && granuleHi === 0xffffffff)) {
      maxGranule = Math.max(maxGranule, granuleHi * 2 ** 32 + granuleLo);
    }
    let p = tableEnd;
    for (let i = 0; i < segments; i++) {
      const lacing = b[at + 27 + i] as number;
      pending.push(b.subarray(p, p + lacing));
      p += lacing;
      if (lacing < 255) {
        const length = pending.reduce((n, x) => n + x.length, 0);
        const packet = new Uint8Array(length);
        let o = 0;
        for (const part of pending) {
          packet.set(part, o);
          o += part.length;
        }
        pending = [];
        if (packetIndex === 0) {
          if (packet.length < 19 || ascii(packet, 0, 8) !== "OpusHead") return null;
          preSkip = u16le(packet, 10);
        } else if (packetIndex === 1) {
          if (ascii(packet, 0, 8) !== "OpusTags") return null;
        } else {
          samples += opusPacketSamples(packet);
          audioPackets++;
        }
        packetIndex++;
      }
    }
    at = body;
  }
  if (audioPackets === 0) return null;
  const total = Math.max(samples, maxGranule) - preSkip;
  if (total <= 0) return null;
  return total / 48;
}

/* ------------------------------------------------------------------ الواجهة */

/**
 * مدّةُ الوسيطِ بالملّي ثانية، مُقاسةً من محتواه — أو `null` إن تعذّرَ التحقّقُ منها، وعندئذٍ يجبُ
 * رفضُ الملفّ. لا تعتمدُ على أيِّ قيمةٍ يرسلُها العميل.
 */
export function measureMediaDurationMs(bytes: Uint8Array): number | null {
  try {
    if (bytes.length >= 12 && ascii(bytes, 4, 4) === "ftyp") return measureMp4(bytes);
    if (bytes.length >= 4 && u32be(bytes, 0) === 0x1a45dfa3) return measureWebm(bytes);
    if (bytes.length >= 4 && ascii(bytes, 0, 4) === "OggS") return measureOgg(bytes);
    return null;
  } catch (error) {
    if (error instanceof Malformed || error instanceof RangeError) return null;
    throw error;
  }
}
