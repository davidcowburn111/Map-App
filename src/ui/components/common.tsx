import type { ComponentChildren } from 'preact';

export function Segmented<T extends string>(props: { value: T; options: { value: T; label: ComponentChildren }[]; onChange: (v: T) => void; small?: boolean; label?: string }) {
  return (
    <div class={`segmented ${props.small ? 'small' : ''}`} role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button role="radio" aria-checked={o.value === props.value} class={o.value === props.value ? 'on' : ''} onClick={() => props.onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Chip(props: { on?: boolean; color?: string; onClick?: () => void; children: ComponentChildren; testId?: string }) {
  return (
    <button
      class={`chip ${props.on ? 'on' : ''}`}
      style={props.on && props.color ? { background: props.color, borderColor: props.color, color: '#fff' } : props.color ? { borderColor: props.color } : undefined}
      onClick={props.onClick}
      data-testid={props.testId}
    >
      {props.color && !props.on && <i class="dot" style={{ background: props.color }} />}
      {props.children}
    </button>
  );
}

export function Field(props: { label: string; children: ComponentChildren; hint?: string }) {
  return (
    <label class="field">
      <span class="field-label">{props.label}</span>
      {props.children}
      {props.hint && <span class="hint">{props.hint}</span>}
    </label>
  );
}

export function Toggle(props: { checked: boolean; onChange: (v: boolean) => void; label: ComponentChildren; hint?: string; testId?: string }) {
  return (
    <label class="toggle">
      <span>
        {props.label}
        {props.hint && <small class="hint block">{props.hint}</small>}
      </span>
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange((e.currentTarget as HTMLInputElement).checked)} data-testid={props.testId} />
      <i />
    </label>
  );
}

export function Progress(props: { value: number; total: number; color?: string }) {
  const pct = props.total ? Math.min(100, (props.value / props.total) * 100) : 0;
  return (
    <div class="progress" aria-label={`${props.value} of ${props.total}`}>
      <span style={{ width: `${pct}%`, background: props.color }} />
    </div>
  );
}

export function Stars(props: { value?: number; onChange?: (v: number) => void }) {
  return (
    <span class="stars">
      {[1, 2, 3, 4, 5].map((n) => (
        <button type="button" class={(props.value ?? 0) >= n ? 'on' : ''} onClick={() => props.onChange?.(props.value === n ? 0 : n)} disabled={!props.onChange} aria-label={`${n} stars`}>
          ★
        </button>
      ))}
    </span>
  );
}

export function Empty(props: { children: ComponentChildren }) {
  return <div class="empty">{props.children}</div>;
}
