import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './Icon';

export type Snap = 'peek' | 'half' | 'full';
const SNAP_VH: Record<Snap, number> = { peek: 30, half: 58, full: 92 };

export function BottomSheet(props: {
  title?: ComponentChildren;
  subtitle?: ComponentChildren;
  initial?: Snap;
  onClose: () => void;
  children: ComponentChildren;
  actions?: ComponentChildren;
  /** Keep the sheet short so the map stays usable (e.g. while placing a pin). */
  compact?: boolean;
  testId?: string;
}) {
  const [snap, setSnap] = useState<Snap>(props.initial ?? 'half');
  const [dragPx, setDragPx] = useState<number | null>(null);
  const startY = useRef(0);
  const startH = useRef(0);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => setSnap(props.initial ?? 'half'), [props.initial]);

  const onDown = (e: PointerEvent) => {
    startY.current = e.clientY;
    startH.current = ref.current?.getBoundingClientRect().height ?? 0;
    setDragPx(startH.current);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (dragPx == null) return;
    setDragPx(Math.max(80, Math.min(window.innerHeight * 0.94, startH.current + (startY.current - e.clientY))));
  };
  const onUp = () => {
    if (dragPx == null) return;
    const vh = (dragPx / window.innerHeight) * 100;
    setDragPx(null);
    if (vh < 20) return props.onClose();
    const best = (Object.keys(SNAP_VH) as Snap[]).reduce((a, b) => (Math.abs(SNAP_VH[b] - vh) < Math.abs(SNAP_VH[a] - vh) ? b : a));
    setSnap(best);
  };

  const height = dragPx != null ? `${dragPx}px` : props.compact ? 'auto' : `${SNAP_VH[snap]}dvh`;
  return (
    <div class={`sheet ${dragPx != null ? 'dragging' : ''} ${props.compact ? 'compact' : ''}`} style={{ height }} ref={ref} data-testid={props.testId} role="dialog">
      <div class="sheet-grab" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <span />
      </div>
      {(props.title || props.actions) && (
        <header class="sheet-head">
          <div class="sheet-titles">
            {props.title && <h2>{props.title}</h2>}
            {props.subtitle && <p class="muted">{props.subtitle}</p>}
          </div>
          {props.actions}
          <button class="icon-btn" aria-label="Close" onClick={props.onClose}>
            <Icon name="close" />
          </button>
        </header>
      )}
      <div class="sheet-body">{props.children}</div>
    </div>
  );
}
