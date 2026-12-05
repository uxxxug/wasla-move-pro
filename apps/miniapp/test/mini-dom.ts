/**
 * الغرض: «DOM» أدنى يكفي Preact لتركيبِ مكوِّنٍ حقيقيٍّ في `bun test` وقيادتِه بنقرٍ ومفاتيحَ
 *   ومؤقّتاتٍ — اختباراتٌ سلوكيّةٌ لا نصّيّة (`WR-61`)، **بلا تبعيّةٍ جديدة**.
 * الحالة: منفَّذٌ فعليّاً — `WR-61`.
 * ينتمي إلى: apps/miniapp/test
 * يُستخدم من: `apps/miniapp/src/surfaces/driver/job/job-screen-behavior.test.tsx`
 *
 * ## ما لا يفعلُه عن قصدٍ — (`ح-5`)
 *
 *   ــ **لا تخطيطَ ولا أنماطَ محسوبة**: لا مقاساتٍ ولا مواضع؛ تلكَ للمتصفّحِ الآليِّ.
 *   ــ **لا يُثبَّتُ عامّاً**: `installMiniDom()` يُعيدُ دالّةَ إزالةٍ تُعيدُ ما كانَ على `globalThis`.
 */

type Listener = (event: MiniEvent) => void;

export interface MiniEvent {
  readonly type: string;
  readonly key?: string | undefined;
  target: MiniNode | null;
  currentTarget: MiniNode | null;
  defaultPrevented: boolean;
  propagationStopped: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

export class MiniNode {
  nodeType: number;
  nodeName: string;
  parentNode: MiniElement | null = null;
  childNodes: MiniNode[] = [];
  ownerDocument: MiniDocument | null = null;
  constructor(nodeType: number, nodeName: string) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
  }
  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): MiniNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling(): MiniNode | null {
    const p = this.parentNode;
    if (p === null) return null;
    return p.childNodes[p.childNodes.indexOf(this) + 1] ?? null;
  }
  get previousSibling(): MiniNode | null {
    const p = this.parentNode;
    if (p === null) return null;
    const i = p.childNodes.indexOf(this);
    return i > 0 ? (p.childNodes[i - 1] ?? null) : null;
  }
  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join("");
  }
  remove(): void {
    this.parentNode?.removeChild(this);
  }
}

export class MiniText extends MiniNode {
  data: string;
  constructor(data: string) {
    super(3, "#text");
    this.data = data;
  }
  override get textContent(): string {
    return this.data;
  }
  get nodeValue(): string {
    return this.data;
  }
  set nodeValue(v: string) {
    this.data = v;
  }
}

export class MiniElement extends MiniNode {
  readonly localName: string;
  readonly tagName: string;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> & { setProperty(k: string, v: string): void } = {
    setProperty(k: string, v: string) {
      this[k] = v;
    },
  } as Record<string, string> & { setProperty(k: string, v: string): void };
  private readonly listeners = new Map<string, Set<Listener>>();
  /** خصائصُ الحقولِ التي يكتبُها Preact خاصيّةً لا سمة. */
  value = "";
  checked = false;
  disabled = false;
  /** مخزنُ معالِجاتِ Preact (`dom.l`) — يُتركُ له. */
  l?: unknown;

  constructor(tag: string) {
    super(1, tag.toUpperCase());
    this.localName = tag.toLowerCase();
    this.tagName = tag.toUpperCase();
  }

  get className(): string {
    return this.attributes.get("class") ?? "";
  }
  set className(v: string) {
    this.attributes.set("class", v);
  }
  get id(): string {
    return this.attributes.get("id") ?? "";
  }
  set id(v: string) {
    this.attributes.set("id", v);
  }
  get type(): string {
    return this.attributes.get("type") ?? "";
  }
  set type(v: string) {
    this.attributes.set("type", v);
  }

  setAttribute(name: string, value: unknown): void {
    this.attributes.set(name, String(value));
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  setAttributeNS(_ns: string | null, name: string, value: unknown): void {
    this.setAttribute(name, value);
  }
  removeAttributeNS(_ns: string | null, name: string): void {
    this.removeAttribute(name);
  }

  appendChild<T extends MiniNode>(child: T): T {
    return this.insertBefore(child, null);
  }
  insertBefore<T extends MiniNode>(child: T, ref: MiniNode | null): T {
    child.parentNode?.removeChild(child);
    const at = ref === null ? -1 : this.childNodes.indexOf(ref);
    if (at < 0) this.childNodes.push(child);
    else this.childNodes.splice(at, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild<T extends MiniNode>(child: T): T {
    const at = this.childNodes.indexOf(child);
    if (at >= 0) this.childNodes.splice(at, 1);
    child.parentNode = null;
    return child;
  }
  replaceChild<T extends MiniNode>(child: MiniNode, old: T): T {
    this.insertBefore(child, old);
    return this.removeChild(old);
  }
  contains(node: MiniNode | null): boolean {
    for (let n: MiniNode | null = node; n !== null; n = n.parentNode) if (n === this) return true;
    return false;
  }

  addEventListener(type: string, fn: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(fn);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }
  /** فقاعةٌ من الهدفِ إلى الجذرِ — كما في المتصفّح، بلا طورِ التقاط. */
  dispatchEvent(event: MiniEvent): boolean {
    event.target = this;
    for (let n: MiniElement | null = this; n !== null; n = n.parentNode) {
      event.currentTarget = n;
      for (const fn of [...(n.listeners.get(event.type) ?? [])]) fn.call(n, event);
      if (event.propagationStopped) break;
    }
    return !event.defaultPrevented;
  }

  focus(): void {
    if (this.ownerDocument !== null) this.ownerDocument.activeElement = this;
  }
  blur(): void {
    if (this.ownerDocument?.activeElement === this) this.ownerDocument.activeElement = null;
  }
  click(): void {
    if (this.disabled) return;
    this.dispatchEvent(makeEvent("click"));
  }

  /** بحثٌ بالصنفِ وحدَه أو بالسمة: `.cls` · `[attr="v"]` · `tag`. */
  querySelectorAll(selector: string): MiniElement[] {
    const out: MiniElement[] = [];
    const match = matcher(selector);
    const walk = (n: MiniNode) => {
      for (const c of n.childNodes) {
        if (c instanceof MiniElement) {
          if (match(c)) out.push(c);
          walk(c);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector: string): MiniElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function matcher(selector: string): (el: MiniElement) => boolean {
  const cls = /^\.([\w-]+)$/.exec(selector);
  if (cls !== null) {
    const name = cls[1] as string;
    return (el) => el.className.split(/\s+/).includes(name);
  }
  const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
  if (attr !== null) {
    const [, name, value] = attr as unknown as [string, string, string | undefined];
    return (el) =>
      el.hasAttribute(name) && (value === undefined || el.getAttribute(name) === value);
  }
  const tag = selector.toLowerCase();
  return (el) => el.localName === tag;
}

/**
 * Preact يُصغِّرُ اسمَ الحدثِ (`onClick` ← `click`) **حينَ يجدُ `onclick` في العنصر** — كما في
 * المتصفّح. فتُعرَّفُ هذه الخصائصُ على النموذجِ فارغةً.
 */
for (const name of [
  "onclick",
  "onkeydown",
  "onkeyup",
  "onchange",
  "oninput",
  "onfocus",
  "onblur",
  "onsubmit",
  "onpointerdown",
  "onpointerup",
  "onscroll",
  "ontouchstart",
  "ontouchend",
]) {
  Object.defineProperty(MiniElement.prototype, name, { value: null, writable: true });
}

export function makeEvent(type: string, init: { key?: string } = {}): MiniEvent {
  return {
    type,
    key: init.key,
    target: null,
    currentTarget: null,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
  };
}

export class MiniDocument {
  activeElement: MiniElement | null = null;
  readonly body: MiniElement;
  constructor() {
    this.body = this.createElement("body");
  }
  createElement(tag: string): MiniElement {
    const el = new MiniElement(tag);
    el.ownerDocument = this;
    return el;
  }
  createElementNS(_ns: string | null, tag: string): MiniElement {
    return this.createElement(tag);
  }
  createTextNode(data: string): MiniText {
    const t = new MiniText(String(data));
    t.ownerDocument = this;
    return t;
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

/** يُثبِّتُ `document` (وما يلزمُ) على `globalThis` ويُعيدُ دالّةَ إزالةٍ تُعيدُ ما كان. */
export function installMiniDom(): {
  readonly document: MiniDocument;
  readonly uninstall: () => void;
} {
  const g = globalThis as Record<string, unknown>;
  const saved = {
    document: g.document,
    Node: g.Node,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
  };
  const document = new MiniDocument();
  g.document = document;
  g.Node = MiniNode;
  g.Element = MiniElement;
  g.HTMLElement = MiniElement;
  return {
    document,
    uninstall: () => {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete g[k];
        else g[k] = v;
      }
    },
  };
}
