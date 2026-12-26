import { useEffect, useRef, useState } from "react";
import { api, type Imported } from "../api";
import { EXTRA_TITLE, freeName, itemName, NAME_TAKEN, nameTaken, placeText, SECTION_KINDS, uid, type ResumeData, type Target, type Version } from "../model";
import { PaneSwitch, Viewer } from "../Preview";
import { facts } from "../VersionCard";
import { printedAt, type Spot } from "../locate";
import { ResumeForm, spotOf } from "../ResumeForm";
import { clearToasts, Confirm, fail, Icon, takeFocus, toast } from "../ui";

type Piece = { id: string; text: string };

export function Review({ result, fileName, taken, onCancel, onSaved }: {
  result: Imported; fileName: string; /** Names already in use. */ taken: string[]; onCancel: () => void; onSaved: (v: Version) => void;
}) {
  const [data, setData] = useState<ResumeData>(result.data);
  const [pieces, setPieces] = useState<Piece[]>(() => result.unplaced.map((text) => ({ id: uid(), text })));
  const [name, setName] = useState(() => freeName(result.data.header.name.trim() ? `${result.data.header.name.trim()} resume` : fileName.replace(/\.pdf$/i, ""), taken));
  const duplicate = nameTaken(name, taken);
  const [saving, setSaving] = useState(false);
  const [front, setFront] = useState(false); // which pane shows when zoomed to one
  const [leaving, setLeaving] = useState(false);
  const [cursor, setCursor] = useState<Spot | null>(null); // the field being corrected, for the preview to follow
  useEffect(() => clearToasts, []);
  const latest = useRef(data);
  latest.current = data;

  const restore = (p: Piece, at: number) => setPieces((list) => [...list.slice(0, at), p, ...list.slice(at)]);
  const drop = (p: Piece) => setPieces((list) => list.filter((x) => x.id !== p.id));

  function discard(p: Piece) {
    const at = pieces.indexOf(p);
    drop(p);
    toast("Text discarded.", { undo: () => restore(p, at) });
  }

  function place(p: Piece, target: Target, where: string) {
    const next = placeText(data, p.text.trim(), target);
    if (next === data) return fail("That spot no longer exists. Pick another.");
    const before = data;
    const at = pieces.indexOf(p);
    setData(next);
    drop(p);
    toast(`Added to ${where}.`, {
      // Only safe while nothing else changed since placing.
      undo: () => {
        if (latest.current !== next) return void setTimeout(() => fail("You've edited since then, so this can't be undone here. Change it in the forms below."));
        setData(before);
        restore(p, at);
      },
    });
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      onSaved(await api.create({ name: name.trim(), data, importId: result.importId }));
      toast("Version saved.");
    } catch (e) {
      fail(e);
      setSaving(false);
    }
  }

  const left = pieces.length;
  return (
    <div className="screen">
      <header className="topbar">
        <button className="btn ghost" onClick={() => setLeaving(true)}><Icon name="back" /> Cancel import</button>
        <h1 tabIndex={-1} ref={takeFocus}>Check what we read</h1>
        <span className="spacer" />
        <label className="name-label">
          Name this version
          <input value={name} aria-describedby={duplicate ? "name-taken" : undefined} onChange={(e) => setName(e.target.value)} />
        </label>
        {duplicate && <p className="field-hint" id="name-taken" role="status"><Icon name="warn" /> {NAME_TAKEN}</p>}
        <button className="btn primary" disabled={left > 0 || !name.trim() || duplicate} aria-disabled={saving || undefined} onClick={save}>
          {saving ? "Saving…" : left > 0 ? `Place ${left} ${left === 1 ? "piece" : "pieces"} to save` : "Save version"}
        </button>
      </header>
      <main className="split">
        <PaneSwitch front={front} setFront={setFront} />
        <div className="pane forms" inert={saving}>
          <h2 className="read-title">Found in your file</h2>
          <p className="read-summary">{facts(data).map(([label, n]) => `${n} ${label.toLowerCase()}`).join(" · ") || "No entries yet"}</p>
          <p className="intro">Open “Your original PDF” on the right to compare. Fix anything that was misread, then save.</p>
          {left > 0 ? (
            <section className="unplaced" aria-label="Text that still needs a place">
              <h2>{left} {left === 1 ? "piece of text needs" : "pieces of text need"} a place</h2>
              <p>We couldn't tell where this belongs. Add each one to your resume or discard it, then you can save.</p>
              <ul>
                {pieces.map((p) => (
                  <PieceRow key={p.id} piece={p} data={data}
                    onText={(text) => setPieces((list) => list.map((x) => (x.id === p.id ? { ...x, text } : x)))}
                    onPlace={(t, where) => place(p, t, where)} onDiscard={() => discard(p)} />
                ))}
              </ul>
            </section>
          ) : result.unplaced.length > 0 && <p className="notice ok"><Icon name="check" /> All extra text is sorted. You can save.</p>}
          <div onFocus={(e) => { const spot = spotOf(e.target); if (spot) setCursor(spot); }}>
            <ResumeForm data={data} update={setData} openAll />
          </div>
        </div>
        <Viewer front={front} setFront={setFront} input={{ data }} original={() => api.importedPdf(result.importId)}
          mark={cursor ? { id: JSON.stringify(cursor), find: (runs) => printedAt(data, runs, cursor) } : undefined} />
      </main>
      {leaving && (
        <Confirm title="Cancel this import?" action="Discard import" cancel="Keep checking" danger onClose={() => setLeaving(false)} onConfirm={onCancel}>
          <p>Nothing has been saved yet. Your PDF file isn't touched, so you can import it again.</p>
        </Confirm>
      )}
    </div>
  );
}

function PieceRow({ piece, data, onText, onPlace, onDiscard }: {
  piece: Piece; data: ResumeData; onText: (t: string) => void; onPlace: (t: Target, where: string) => void; onDiscard: () => void;
}) {
  const target = (t: Target) => JSON.stringify(t);
  return (
    <li>
      <textarea aria-label="Unplaced text" rows={Math.min(6, Math.max(2, Math.ceil(piece.text.length / 60)))} value={piece.text} onChange={(e) => onText(e.target.value)} />
      <div className="piece-actions">
        <select value="" aria-label="Add this text to" disabled={!piece.text.trim()} onChange={(e) => {
          const option = e.target.selectedOptions[0];
          onPlace(JSON.parse(e.target.value), option.dataset.where!);
        }}>
          <option value="" disabled>Add to…</option>
          {data.sections.map((s) => (
            <optgroup key={s.id} label={s.title || "Untitled section"}>
              <option value={target({ kind: "item", sectionId: s.id })} data-where={s.title}>
                As a new {SECTION_KINDS[s.type].noun}
              </option>
              {s.items.map((it, i) => "bullets" in it && (
                <option key={it.id} value={target({ kind: "bullet", sectionId: s.id, itemId: it.id })} data-where={itemName(it, s.type) || s.title}>
                  Bullet under {(itemName(it, s.type) || `${SECTION_KINDS[s.type].noun} ${i + 1}`).slice(0, 50)}
                </option>
              ))}
            </optgroup>
          ))}
          <optgroup label="Your details">
            {(["name", "email", "phone", "location"] as const).map((field) => (
              <option key={field} value={target({ kind: "header", field })} data-where={`your ${field}`}>
                {field[0].toUpperCase() + field.slice(1)}
              </option>
            ))}
            <option value={target({ kind: "link" })} data-where="your links">A link</option>
          </optgroup>
          <optgroup label="Somewhere else">
            <option value={target({ kind: "extra" })} data-where={`the “${EXTRA_TITLE}” section`}>An “{EXTRA_TITLE}” section</option>
          </optgroup>
        </select>
        <button className="btn" onClick={onDiscard}>Discard</button>
      </div>
    </li>
  );
}
