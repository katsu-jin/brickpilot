import { useEffect, useRef } from 'preact/hooks';
import type { Toast } from '../core/state/store';
import { store } from './runtime';

export const TOAST_MS = 4000;

/**
 * Short notes over the bottom nav (04-APP §7): behaviour results and why a run stopped.
 * The stack's height (plus its gap) is published as `--toast-lift`, so a screen with controls at
 * its foot (Map) can lift them clear while a toast is up.
 */
export function Toasts() {
  const list = store.toasts.value;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement.style;
    const ro = new ResizeObserver(() => {
      const h = el.offsetHeight;
      root.setProperty('--toast-lift', h ? `${h + 8}px` : '0px');
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.removeProperty('--toast-lift');
    };
  }, []);
  return (
    <div class="toasts" ref={ref} aria-live="polite" data-testid="toasts">
      {list.map((t) => (
        <ToastNote key={t.id} t={t} />
      ))}
    </div>
  );
}

function ToastNote({ t }: { t: Toast }) {
  useEffect(() => {
    const id = setTimeout(() => store.dismissToast(t.id), TOAST_MS);
    return () => clearTimeout(id);
  }, [t.id]);
  if (t.action) {
    const { label, run } = t.action;
    return (
      <div class={`toast toast-${t.tone} has-action`} data-testid="toast">
        <span class="toast-dot" aria-hidden="true" />
        <span class="toast-text">{t.text}</span>
        <button
          type="button"
          class="toast-action"
          onClick={() => {
            run();
            store.dismissToast(t.id);
          }}
          data-testid="toast-action"
        >
          {label}
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      class={`toast toast-${t.tone}`}
      onClick={() => store.dismissToast(t.id)}
      data-testid="toast"
    >
      <span class="toast-dot" aria-hidden="true" />
      {t.text}
      <span class="sr-only"> (tap to dismiss)</span>
    </button>
  );
}
