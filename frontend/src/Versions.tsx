// Borrowing from other versions, and comparing with one.
import { useEffect, useState, type ReactNode } from "react";
import { borrow, borrowable, compare, partners, diff, unborrow, type Borrowable, type Want } from "./analyze";
import { api, type LibraryVersion } from "./api";
import { itemName, SECTION_KINDS, type Bullet, type Item, type ResumeData } from "./model";
import type { Update } from "./ResumeForm";
import { fail, Icon, Modal, toast } from "./ui";

export function useOtherVersions(id: string, data: ResumeData, update: Update, onBorrowed: (added: Bullet[]) => void) {
  const [library, setLibrary] = useState<LibraryVersion[]>([]);
  const [want, setWant] = useState<Want | null>(null);
  const [comparing, setComparing] = useState(false);
  const load = () => api.library().then(setLibrary);
  useEffect(() => void load().catch(() => {}), [id]); // without it the buttons just don't show
  const others = library.filter((v) => v.id !== id && v.mode === "form");

  const button = (w: Want): ReactNode =>
    borrowable(data, library, w, id).length > 0 && (
      <button type="button" className="btn ghost borrow" onClick={() => void load().then(() => setWant(w), fail)}>
        <Icon name="copy" /> From another version…
      </button>
    );

  function add(w: Want, values: (Bullet | Item)[]) {
    let added: string[] = [];
    let after = data;
    update((d) => {
      const out = borrow(d, w, values);
      added = out.added;
      return (after = out.data);
    });
    const everything = (d: ResumeData) => d.sections.flatMap((s) => (s.items as Item[]).flatMap((i) => [i, ...("bullets" in i ? i.bullets : [])]));
    onBorrowed(everything(after).filter((x): x is Bullet => added.includes(x.id) && !("bullets" in x) && "text" in x));
    toast(`Added ${values.length === 1 ? "1 item" : `${values.length} items`}.`, { undo: () => update((d) => unborrow(d, after, added, w)) });
    // The button may have gone with the last thing it offered, so go to what arrived.
    requestAnimationFrame(() => {
      const bullet = document.querySelector<HTMLElement>(`[data-bullet="${CSS.escape(added[0])}"] textarea`);
      const entry = [...document.querySelectorAll<HTMLElement>(".entry-toggle")].find((el) => !w.itemId && el.querySelector(".entry-name")?.textContent === itemName(values[0] as Item, w.type));
      (bullet ?? entry)?.focus();
    });
  }

  return {
    button,
    compare: others.length ? () => void load().then(() => setComparing(true), fail) : undefined,
    dialogs: (
      <>
        {want && <BorrowDialog want={want} found={borrowable(data, library, want, id)} onClose={() => setWant(null)}
          onAdd={(values) => { setWant(null); add(want, values); }} />}
        {comparing && <CompareDialog here={data} others={others} onClose={() => setComparing(false)} />}
      </>
    ),
  };
}

function BorrowDialog({ want, found, onAdd, onClose }: {
  want: Want; found: Borrowable[]; onAdd: (values: (Bullet | Item)[]) => void; onClose: () => void;
}) {
  const [picked, setPicked] = useState(() => new Set<string>());
  const noun = want.itemId ? "bullet" : SECTION_KINDS[want.type].noun;
  return (
    <Modal title={`Add a ${noun} from another version`} onClose={onClose}>
      <div className="modal-body">
        <ul className="share-list" tabIndex={0} aria-label="What the other versions have">
          {found.map((f) => (
            <li key={f.key}>
              <label>
                <input type="checkbox" checked={picked.has(f.key)} onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(f.key);
                  else next.delete(f.key);
                  setPicked(next);
                }} />
                <span>
                  <strong>{f.label}</strong>
                  <span className="muted">{[f.detail, `in ${f.from}`].filter(Boolean).join(", ")}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" autoFocus onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" disabled={!picked.size} onClick={() => onAdd(found.filter((f) => picked.has(f.key)).map((f) => f.value))}>
          {picked.size ? `Add ${picked.size}` : "Add"}
        </button>
      </div>
    </Modal>
  );
}

/** One line, with the words that the other side doesn't have marked. */
function Marked({ text, against, side }: { text: string; against?: string; side: -1 | 1 }) {
  if (against === undefined) return <p>{text}</p>;
  const [a, b] = side < 0 ? [text, against] : [against, text];
  return (
    <p>
      {diff(a.split(" "), b.split(" ")).filter((w) => !w.side || w.side === side).map((w, i) => (
        <span key={i}>{w.side ? <mark>{w.text}</mark> : w.text} </span>
      ))}
    </p>
  );
}

function CompareDialog({ here, others, onClose }: { here: ResumeData; others: LibraryVersion[]; onClose: () => void }) {
  const [other, setOther] = useState(others[0]?.id);
  const chosen = others.find((v) => v.id === other);
  const found = chosen ? compare(here, chosen.data) : [];
  return (
    <Modal title="Compare versions" onClose={onClose}>
      <div className="modal-body compare-body" tabIndex={0} role="region" aria-label="Differences">
        <div className="field">
          <label htmlFor="compare-with">Compare this version with</label>
          <select id="compare-with" value={other} onChange={(e) => setOther(e.target.value)}>
            {others.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </div>
        {found.length === 0 && <p>They print the same text.</p>}
        {found.map((d, i) => {
          const [mine, theirs] = partners(d.here, d.there);
          const moved = JSON.stringify([...d.here].sort()) === JSON.stringify([...d.there].sort());
          const bare = (t?: string) => t?.replace(/^- /, "");
          return (
            <section key={i}>
              <h3>{d.heading}</h3>
              {d.entry && <h4>{d.entry}</h4>}
              {moved ? <p className="muted">Same text, different order.</p> : <>
                {d.here.length > 0 && <div className="side-here"><strong>This version</strong>{d.here.map((t, n) => <Marked key={n} text={bare(t)!} against={bare(mine[n])} side={-1} />)}</div>}
                {d.there.length > 0 && <div className="side-there"><strong>{chosen!.name}</strong>{d.there.map((t, n) => <Marked key={n} text={bare(t)!} against={bare(theirs[n])} side={1} />)}</div>}
              </>}
            </section>
          );
        })}
      </div>
      <div className="modal-actions"><button type="button" className="btn primary" autoFocus onClick={onClose}>Done</button></div>
    </Modal>
  );
}
