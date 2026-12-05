/**
 * `WR-55` (ADR 0317) — صفُّ إعدادٍ بمفتاحِ تشغيلٍ (`role="switch"`): عنوانٌ وشرحٌ ومفتاح.
 * المفتاحُ لا يتقدّمُ على الخادم: يُعطَّلُ أثناءَ الحفظِ ويُرسَمُ من الحالِ العائدة.
 */

export interface DirectSwitchProps {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  readonly busy: boolean;
  readonly onToggle: () => void;
}

export function DirectSwitch({ id, label, hint, checked, busy, onToggle }: DirectSwitchProps) {
  return (
    <div className="dc__setting">
      <span className="dc__setting-text">
        <label className="dc__setting-label" htmlFor={id}>
          {label}
        </label>
        <span className="dc__setting-hint">{hint}</span>
      </span>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-busy={busy}
        disabled={busy}
        className={checked ? "dc__switch dc__switch--on" : "dc__switch"}
        onClick={() => onToggle()}
      >
        <span className="dc__switch-knob" />
      </button>
    </div>
  );
}
