// "Update in other versions": a bullet fixed here, sent to the copies the person picks.
import { useEffect, useRef, useState } from "react";
import { api, type SharedCopy } from "./api";
import type { Bullet, ResumeData } from "./model";
import { fail, Modal, toast } from "./ui";

const texts = (d: ResumeData) =>
  new Map(d.sections.flatMap((s) => ("items" in s ? s.items : []).flatMap((i) => ("bullets" in i ? i.bullets : []).map((b) => [b.id, b.text] as const))));

type Open = { bullet: Bullet; copies: SharedCopy[]; was?: string; back: HTMLElement | null };

export function useSharedBullets(id: string, initial: ResumeData, flush: () => Promise<void>) {
  const [shared, setShared] = useState<Record<string, SharedCopy[]>>({});
  const [open, setOpen] = useState<Open | null>(null);
  const baseline = useRef(texts(initial)); // how each bullet read when this version was opened
  const load = () => api.shared(id).then((s) => (setShared(s), s));
  useEffect(() => void load().catch(() => {}), [id]); // without it the button just doesn't show

  async function start(bullet: Bullet, back: HTMLElement | null) {
    try {
      await flush();
      const copies = ((await load())[bullet.id] ?? []).filter((c) => c.text !== bullet.text);
      if (copies.length) setOpen({ bullet, copies, was: baseline.current.get(bullet.id), back });
      else toast("The other versions already read like this.");
    } catch (e) {
      fail(e);
    }
  }

  const button = (bullet: Bullet) =>
    bullet.text.trim() && shared[bullet.id]?.some((c) => c.mode === "form" && c.text !== bullet.text) ? (
      <button type="button" className="btn ghost share-bullet" onClick={(e) =>
        void start(bullet, e.currentTarget.closest(".line-row")?.querySelector("textarea") ?? null)}>
        Update in other versions…
      </button>
    ) : null;

  async function apply({ bullet, copies, was, back }: Open, picked: Set<string>) {
    const chosen = copies.filter((c) => picked.has(c.versionId));
    const { updated, skipped } = await api.updateShared(id, bullet.id, chosen.map((c) => ({ versionId: c.versionId, was: c.text, text: bullet.text })));
    baseline.current.set(bullet.id, bullet.text);
    setOpen(null);
    await load().catch(() => {});
    requestAnimationFrame(() => back?.focus({ preventScroll: true })); // the button may be gone
    const count = (n: number) => `${n} other version${n === 1 ? "" : "s"}`;
    const note = skipped.length ? ` ${skipped.length} left alone: changed since you looked.` : "";
    const undo = () =>
      void api.updateShared(id, bullet.id, chosen.filter((c) => updated.includes(c.versionId)).map((c) => ({ versionId: c.versionId, was: bullet.text, text: c.text })))
        .then(async (out) => {
          if (was !== undefined) baseline.current.set(bullet.id, was); // still ticked next time
          await load();
          toast(out.skipped.length ? `Put back in ${count(out.updated.length)}. The rest changed since, so they were left.` : `Put back in ${count(out.updated.length)}.`);
        }, fail);
    toast(`Updated in ${count(updated.length)}.${note}`, { undo: updated.length ? undo : undefined });
  }

  return {
    button,
    /** Bullets just copied in from elsewhere: they read as they did there. */
    borrowed: (added: Bullet[]) => {
      for (const b of added) baseline.current.set(b.id, b.text);
      void flush().then(load).catch(() => {});
    },
    reset: (data: ResumeData) => void (baseline.current = texts(data)),
    dialog: open && <SharedDialog {...open} onClose={() => setOpen(null)} onApply={(picked) => apply(open, picked)} />,
  };
}

function SharedDialog({ bullet, copies, was, onClose, onApply }: Open & { onClose: () => void; onApply: (picked: Set<string>) => Promise<void> }) {
  // Only copies that still read the way this one did are ticked: a different wording may be on purpose.
  const [picked, setPicked] = useState(() => new Set(copies.filter((c) => c.mode === "form" && c.text === was).map((c) => c.versionId)));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal title="Update in other versions" onClose={() => !pending && onClose()}>
      <div className="modal-body">
        <p className="muted">New text</p>
        <p className="share-new">{bullet.text}</p>
        <ul className="share-list" tabIndex={0} aria-label="Other versions with this bullet">
          {copies.map((c) => (
            <li key={c.versionId}>
              <label>
                <input type="checkbox" disabled={c.mode !== "form" || pending} checked={picked.has(c.versionId)} onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(c.versionId);
                  else next.delete(c.versionId);
                  setPicked(next);
                }} />
                <span>
                  <strong>{c.name}</strong>
                  {c.mode !== "form" ? <em>Edited as LaTeX, so it can't be updated here</em> : c.text !== was && <em>Worded differently</em>}
                  <span className="muted">Now: {c.text || "(empty)"}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {error && <div className="notice error" role="alert"><p>{error}</p></div>}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" autoFocus aria-disabled={pending || undefined} onClick={() => !pending && onClose()}>Cancel</button>
        <button type="button" className="btn primary" disabled={!picked.size} aria-disabled={pending || undefined} onClick={() => {
          if (pending) return;
          setPending(true);
          setError("");
          onApply(picked).catch((e: Error) => {
            setError(e.message);
            setPending(false);
          });
        }}>{pending ? "Updating…" : picked.size ? `Update ${picked.size} version${picked.size === 1 ? "" : "s"}` : "Update"}</button>
      </div>
    </Modal>
  );
}
