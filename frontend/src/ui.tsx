import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const PATHS = {
  grip: "M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  trash: "M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3",
  plus: "M12 5v14M5 12h14",
  back: "M19 12H5M11 6l-6 6 6 6",
  history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 8v4l3 2",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  pencil: "M4 20h4L20 8l-4-4L4 16zM14 6l4 4",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
  download: "M12 4v12M7 11l5 5 5-5M4 20h16",
  chevron: "M9 6l6 6-6 6",
  left: "M15 6l-6 6 6 6",
  right: "M9 6l6 6-6 6",
  close: "M6 6l12 12M18 6L6 18",
  warn: "M12 4 2.5 20h19zM12 10v4M12 17h.01",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  page: "M7 3h7l4 4v14H7zM14 3v4h4",
  check: "M5 12l5 5 9-10",
  pause: "M9 5v14M15 5v14",
  play: "M8 5l11 7-11 7z",
  help: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM9.700 9.500a2.300 2.300 0 1 1 3.400 2c-.700.400-1.100.900-1.100 1.700M12 16.500h.01",
  monitor: "M4 5h16v11H4zM9 20h6M12 16v4",
  sun: "M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M4.900 4.900l1.400 1.400M17.700 17.700l1.400 1.400M4.900 19.100l1.400-1.400M17.700 6.300l1.400-1.400",
  moon: "M20 14.500A8 8 0 0 1 9.500 4a8 8 0 1 0 10.500 10.500z",
};
export type IconName = keyof typeof PATHS;

export const Icon = ({ name }: { name: IconName }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);

export function IconButton({ icon, label, onClick, disabled, hint, tabIndex }: {
  icon: IconName; label: string; onClick: (el: HTMLButtonElement) => void; disabled?: boolean; hint?: string; tabIndex?: number;
}) {
  // aria-disabled keeps the button focusable when a row reaches the top or bottom.
  return (
    <button type="button" className="btn ghost icon-only" aria-label={label} title={hint ? `${label} (${hint})` : label} tabIndex={tabIndex} aria-disabled={disabled || undefined}
      onClick={(e) => !disabled && onClick(e.currentTarget)}>
      <Icon name={icon} />
    </button>
  );
}

export function Field({ label, value, onChange, placeholder, multiline, hideLabel, check, tidy }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean; hideLabel?: boolean;
  check?: (v: string) => string;
  /** Applied on leaving the field. */
  tidy?: (v: string) => string;
}) {
  const id = useId();
  const [left, setLeft] = useState(false); // hints wait until the field has been left once
  const hint = left ? check?.(value.trim()) : "";
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 2}px`;
    };
    fit();
    const watch = new ResizeObserver(() => el.clientWidth && fit());
    watch.observe(el.parentElement!);
    return () => watch.disconnect();
  }, [value]);
  return (
    <div className="field">
      <label htmlFor={id} className={hideLabel ? "sr-only" : undefined}>{label}</label>
      {multiline ? (
        <textarea id={id} ref={area} rows={1} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input id={id} value={value} placeholder={placeholder} autoComplete="off" onChange={(e) => onChange(e.target.value)}
          onBlur={() => { if (tidy && tidy(value) !== value) onChange(tidy(value)); setLeft(true); const problem = check?.(value.trim()); if (problem) announce(`${label}: ${problem}`); }}
          aria-invalid={hint ? true : undefined} aria-describedby={hint ? `${id}-hint` : undefined} />
      )}
      {hint && <p className="field-hint" id={`${id}-hint`}><Icon name="warn" /> {hint}</p>}
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const el = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    el.showModal();
    return () => {
      el.close();
      opener?.focus?.();
    };
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={heading} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2 id={heading}>{title}</h2>
      {children}
    </dialog>
  );
}

export function Confirm({ title, children, action, cancel = "Cancel", danger, onConfirm, onClose }: {
  title: string; children: ReactNode; action: string; cancel?: string; danger?: boolean; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="modal-body">{children}</div>
      <div className="modal-actions">
        <button className="btn" autoFocus onClick={onClose}>{cancel}</button>
        <button className={`btn ${danger ? "danger" : "primary"}`} onClick={() => { onClose(); onConfirm(); }}>{action}</button>
      </div>
    </Modal>
  );
}

/** Stays open until the request succeeds, so a failure never loses what was typed. */
export function Prompt({ title, label, initial, action, onSubmit, onClose }: {
  title: string; label: string; initial: string; action: string; onSubmit: (v: string) => Promise<unknown>; onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => input.current?.select(), []);
  return (
    <Modal title={title} onClose={() => !pending && onClose()}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (!value.trim() || pending) return;
        setPending(true);
        setError("");
        try {
          await onSubmit(value.trim());
          onClose();
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          setPending(false);
        }
      }}>
        <div className="field">
          <label htmlFor={id}>{label}</label>
          <input id={id} ref={input} value={value} autoFocus autoComplete="off" readOnly={pending} onChange={(e) => setValue(e.target.value)} />
        </div>
        {error && <div className="notice error" role="alert"><p>{error}</p></div>}
        <div className="modal-actions">
          <button type="button" className="btn" aria-disabled={pending || undefined} onClick={() => !pending && onClose()}>Cancel</button>
          <button className="btn primary" disabled={!value.trim()} aria-disabled={pending || undefined}>{pending ? "Working…" : action}</button>
        </div>
      </form>
    </Modal>
  );
}

/** ⌘ on a Mac, where Ctrl moves the text cursor (Ctrl+B, F, E); Ctrl elsewhere. */
export const modKey = (e: { metaKey: boolean; ctrlKey: boolean }) =>
  /Mac/.test(navigator.userAgent) ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;

/** Keyboard shortcuts such as "mod+shift+h". Ignored while a dialog is open. */
export function useShortcuts(map: Record<string, () => void>) {
  const current = useRef(map);
  current.current = map;
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!modKey(e)) return;
      const run = current.current[`mod+${e.shiftKey ? "shift+" : ""}${e.key.toLowerCase()}`];
      if (!run) return;
      if (e.key.toLowerCase() === "z" && (e.target as Element).closest?.("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      if (!document.querySelector("dialog[open]")) run();
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);
}

// App-level undo: structural changes (add, move, remove) newest last. Typing keeps the field's own undo.
const undos: (() => void)[] = [];
export function remember(undo: () => void): () => void {
  const once = () => {
    const at = undos.indexOf(once);
    if (at < 0) return;
    undos.splice(at, 1);
    undo();
  };
  undos.push(once);
  if (undos.length > 50) undos.shift();
  return once;
}

type Action = { label: string; run: () => void };
type Toast = { id: number; text: string; undo?: () => void; action?: Action; error?: boolean };
let pushToast: (t: Omit<Toast, "id">) => void = () => {};
let dropStale = () => {};
export const toast = (text: string, opts: { undo?: () => void; action?: Action; error?: boolean } = {}) =>
  pushToast({ text, ...opts, undo: opts.undo && remember(opts.undo) });
/** For when a screen or its content goes: its undos and errors go too. A "saved" or "created" note stays. */
export const clearToasts = () => {
  undos.length = 0;
  dropStale();
};
export const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e), { error: true });

export function announce(text: string) {
  const el = document.getElementById("announcer");
  if (el) el.textContent = text;
}

export function Toaster() {
  const [t, setT] = useState<Toast | null>(null);
  const [held, setHeld] = useState({ over: false, focus: false }); // a message stays while pointed at or focused
  useEffect(() => {
    let n = 0;
    pushToast = (next) => {
      setHeld({ over: false, focus: false }); // the new message isn't the one being read
      setT({ ...next, id: ++n });
    };
    dropStale = () => setT((shown) => (shown && !shown.undo && !shown.error ? shown : null));
  }, []);
  useShortcuts({
    "mod+z": () => {
      // Inside a text field the browser's own undo runs instead (see below).
      undos[undos.length - 1]?.();
      setT(null);
    },
  });
  useEffect(() => {
    if (!t || t.error || held.over || held.focus) return;
    const timer = setTimeout(() => setT(null), t.undo || t.action ? 10000 : 4000);
    return () => clearTimeout(timer);
  }, [t, held]);
  return (
    <>
      <div id="announcer" className="sr-only" aria-live="polite" />
      <div className="toast-slot" role="status">
        {t && (
          <div className={`toast ${t.error ? "error" : ""}`} key={t.id}
            onMouseEnter={() => setHeld((h) => ({ ...h, over: true }))} onMouseLeave={() => setHeld((h) => ({ ...h, over: false }))}
            onFocus={() => setHeld((h) => ({ ...h, focus: true }))}
            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setHeld((h) => ({ ...h, focus: false }))}>
            <span>{t.text}</span>
            {t.action && <button className="btn" onClick={() => { t.action!.run(); setT(null); }}>{t.action.label}</button>}
            {t.undo && <button className="btn" onClick={() => { t.undo!(); setT(null); }}>Undo</button>}
            <IconButton icon="close" label="Dismiss message" onClick={() => setT(null)} />
          </div>
        )}
      </div>
    </>
  );
}

export function when(iso: string): string {
  const date = new Date(iso);
  const mins = Math.round((Date.now() - date.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const time = date.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `yesterday at ${time}`;
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return `${date.toLocaleDateString("en", { month: "short", day: "numeric", year })} at ${time}`;
}

/** As a ref: move focus here when a screen appears, so it isn't left on nothing. */
export const takeFocus = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

/** A used control often takes itself off screen. Focus then goes to the nearest thing left around it, not nowhere. */
export function keepFocus() {
  let trail: Element[] = []; // the focused element and what holds it, kept because they can't be asked once it is gone
  const shown = (el: Element) => el.isConnected && el.getClientRects().length > 0;
  const stranded = () => trail.length > 0 && document.activeElement === document.body && !shown(trail[0]);
  const rescue = () => {
    if (!stranded()) return;
    const dialog = document.querySelector("dialog[open]");
    const headings = (el: Element) => {
      const named = el.matches("section, dialog, main, [role=region]");
      return el.querySelectorAll<HTMLElement>(named ? "h1, h2, h3" : ":scope > h1, :scope > h2, :scope > h3");
    };
    const near = trail.slice(1).filter((el) => !dialog || dialog.contains(el)).flatMap((el) => [...headings(el)]);
    const screen = dialog ? [...headings(dialog)] : [...document.querySelectorAll<HTMLElement>("main.home, .topbar h1, h1")];
    for (const to of [...near, ...screen].filter(shown)) {
      if (!to.hasAttribute("tabindex")) to.tabIndex = -1;
      to.focus({ preventScroll: true });
      if (document.activeElement === to) return; // one behind an inert or hidden parent refuses
    }
  };
  document.addEventListener("focusin", (e) => {
    trail = [];
    for (let el = e.target as Element | null; el && el !== document.body; el = el.parentElement) trail.push(el);
  });
  // Someone who clicked away from a control that is still there is not to be pulled back later.
  document.addEventListener("focusout", () => requestAnimationFrame(() => {
    if (document.activeElement === document.body && trail.length && shown(trail[0]) && !trail[0].matches(":disabled")) trail = [];
  }));
  // Two frames, so a screen that knows a better place (the next bullet, the button that opened a dialog) goes first.
  new MutationObserver(() => { if (stranded()) requestAnimationFrame(() => requestAnimationFrame(rescue)); })
    .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden", "open"] });
}
