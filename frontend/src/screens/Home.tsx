import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Deleted, type Imported } from "../api";
import { EditDemo } from "../EditDemo";
import { saveFile, SHOW_FILE } from "../export";
import { freeName, NAME_TAKEN, nameTaken, type Version, type VersionMeta, blankSection } from "../model";
import { announce, Confirm, fail, Icon, IconButton, Modal, Prompt, toast, useShortcuts, takeFocus } from "../ui";
import { Thumb, useCard, VersionCard } from "../VersionCard";
import { when } from "../ui";

type Dialog = null | { kind: "blank" } | { kind: "bin" } | { kind: "erase"; d: Deleted } | { kind: "rename" | "duplicate" | "delete"; v: VersionMeta };

export function Home({ onOpen, onImported }: { onOpen: (v: Version) => void; onImported: (r: Imported, fileName: string, taken: string[]) => void }) {
  const [list, setList] = useState<VersionMeta[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const backupPicker = useRef<HTMLInputElement>(null);

  const [bin, setBin] = useState<Deleted[]>([]);
  const load = useCallback(() => Promise.all([api.list(), api.deleted()]).then(
    ([l, d]) => { setList(l); setBin(d); setError(""); },
    (e: Error) => setError(e.message),
  ), []);
  useEffect(() => { load(); }, [load]);

  async function run(label: string, task: () => Promise<unknown>) {
    setBusy(label);
    try {
      await task();
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }

  const backUp = () => run("Backing up…", async () => {
    const day = new Date().toLocaleDateString("en-CA"); // 2026-12-22
    const file = await saveFile(`Refit backup ${day}`, "zip", await api.backup());
    if (file) toast(`Backup saved ${file.where}`, { action: file.reveal && { label: SHOW_FILE, run: () => void file.reveal!().catch(fail) } });
  });

  function restoreFrom(file: File | undefined) {
    if (!file || busy) return;
    run("Restoring…", async () => {
      const { added, skipped } = await api.restoreBackup(file);
      await load();
      const n = (count: number) => `${count} version${count === 1 ? "" : "s"}`;
      toast(added ? `Restored ${n(added)}.${skipped ? ` ${n(skipped)} already here.` : ""}` : "Everything in that backup is already here.");
    });
  }

  function importFile(file: File | undefined) {
    if (!file || busy) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return fail("That isn't a PDF. Choose a .pdf file.");
    if (file.size > 10 * 1024 * 1024) return fail("That PDF is over 10 MB. Export a smaller copy and try again.");
    run("Reading your PDF…", async () => onImported(await api.importPdf(file), file.name, (await api.list()).map((v) => v.name)));
  }
  const importRef = useRef(importFile);
  importRef.current = importFile;

  useEffect(() => {
    const isFile = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    // dragover repeats while a file is held over the window; hide shortly after it stops (WebKit's dragleave is unreliable).
    let hide: ReturnType<typeof setTimeout>;
    const over = (e: DragEvent) => {
      if (!isFile(e)) return;
      e.preventDefault();
      setDragging(true);
      clearTimeout(hide);
      hide = setTimeout(() => setDragging(false), 200);
    };
    const drop = (e: DragEvent) => {
      if (!isFile(e)) return;
      e.preventDefault();
      setDragging(false);
      importRef.current(e.dataTransfer!.files[0]);
    };
    addEventListener("dragover", over);
    addEventListener("drop", drop);
    return () => {
      removeEventListener("dragover", over);
      clearTimeout(hide);
      removeEventListener("drop", drop);
    };
  }, []);

  const pick = () => picker.current?.click();
  const names = (except?: string) => (list ?? []).filter((v) => v.id !== except).map((v) => v.name);
  const unique = (name: string, except?: string) => { if (nameTaken(name, names(except))) throw new Error(NAME_TAKEN); };
  const open = (v: VersionMeta) => run("Opening…", async () => onOpen(await api.get(v.id)));
  const empty = list?.length === 0;
  useShortcuts({ "mod+o": () => void (!busy && pick()), "mod+n": () => void (!busy && setDialog({ kind: "blank" })) });

  const footnote = (
    <p className="footnote">
      Everything stays on this computer.
      {!empty && <button className="btn ghost" aria-disabled={!!busy || undefined} onClick={backUp}>Back up…</button>}
      <button className="btn ghost" aria-disabled={!!busy || undefined} onClick={() => backupPicker.current?.click()}>Restore a backup…</button>
      {bin.length > 0 && <button className="btn ghost" onClick={() => setDialog({ kind: "bin" })}>Recently deleted ({bin.length})</button>}
    </p>
  );

  return (
    <div className="screen">
      <input ref={picker} type="file" accept="application/pdf,.pdf" hidden
        onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ""; }} />

      <input ref={backupPicker} type="file" accept="application/zip,.zip" hidden
        onChange={(e) => { restoreFrom(e.target.files?.[0]); e.target.value = ""; }} />

      <main className={empty ? "home first-run" : list?.length ? "home bench" : "home"} tabIndex={-1} ref={takeFocus}
        // Greyed-out buttons stay focusable while something runs, so their clicks are stopped here.
        onClickCapture={(e) => { if ((e.target as Element).closest("[aria-disabled]")) { e.preventDefault(); e.stopPropagation(); } }}>
        {error && (
          <div className="notice error" role="alert">
            <p>{error}</p>
            <button className="btn" onClick={load}>Try again</button>
          </div>
        )}
        {!list && !error && <p className="muted loading" role="status">Loading your versions…</p>}
        {empty && (
          <>
            <section className="hero welcome">
              <div className="hero-copy">
                <h1>One resume, recombined for every job.</h1>
                <p>Bring in the PDF you already have. Edit it in plain forms, watch it typeset as you type, and keep a version for each role.</p>
                <div className="hero-actions">
                  <button className="btn primary large" aria-disabled={!!busy || undefined} title="Import PDF (⌘O)" onClick={pick}><Icon name="upload" /> Import PDF</button>
                  <button className="btn large" aria-disabled={!!busy || undefined} title="Start blank (⌘N)" onClick={() => setDialog({ kind: "blank" })}><Icon name="plus" /> Start blank</button>
                </div>
                <p className="busy" role="status">{busy && <><span className="spinner" aria-hidden="true" /> {busy}</>}</p>
                <p className="fine">Or drop a PDF anywhere in this window. It needs selectable text (not a scan), in English.</p>
              </div>
              <EditDemo />
            </section>
            <dl className="how">
              <div><dt>Import</dt><dd>Your PDF's text, margins and spacing are read on this computer.</dd></div>
              <div><dt>Check</dt><dd>Compare with your file and fix anything that was misread.</dd></div>
              <div><dt>Tailor</dt><dd>Tailor a copy for each kind of job, then export a PDF.</dd></div>
            </dl>
          </>
        )}
        {!!list?.length && (
          <Bench versions={list} busy={busy} onOpen={open}
            create={<>
              <button className="btn" aria-disabled={!!busy || undefined} title="Import PDF (⌘O)" onClick={pick}><Icon name="upload" /> Import PDF</button>
              <button className="btn" aria-disabled={!!busy || undefined} title="Start blank (⌘N)" onClick={() => setDialog({ kind: "blank" })}><Icon name="plus" /> Start blank</button>
            </>}
            actions={(v) => <>
              <button className="btn" aria-disabled={!!busy || undefined} onClick={() => setDialog({ kind: "duplicate", v })}><Icon name="copy" /> Tailor a copy</button>
              <div className="bench-pair">
                <button className="btn" aria-disabled={!!busy || undefined} aria-label={`Rename ${v.name}`} onClick={() => setDialog({ kind: "rename", v })}><Icon name="pencil" /> Rename</button>
                <button className="btn" aria-disabled={!!busy || undefined} aria-label={`Delete ${v.name}`} onClick={() => setDialog({ kind: "delete", v })}><Icon name="trash" /> Delete</button>
              </div>
            </>}
            footer={footnote} />
        )}
        {empty && footnote}
      </main>

      {dragging && <div className="drop-overlay"><div><Icon name="upload" /> Drop your PDF to import it</div></div>}

      {dialog?.kind === "blank" && (
        <Prompt title="Start a blank version" label="Name for this version" initial={freeName("My resume", names())} action="Create"
          onClose={() => setDialog(null)} onSubmit={async (name) => { unique(name); onOpen(await api.create({ name, data: {
            header: { name: "", phone: "", email: "", location: "", links: [] },
            sections: (["education", "experience", "projects", "skills"] as const).map(blankSection),
          } })); }} />
      )}
      {dialog?.kind === "duplicate" && (
        <Prompt title="Tailor a copy" label="Name for the copy" initial={freeName(`${dialog.v.name} copy`, names())} action="Create and open"
          onClose={() => setDialog(null)} onSubmit={async (name) => {
            unique(name);
            onOpen(await api.duplicate(dialog.v.id, name));
            toast(`Created “${name}”. You're editing the copy.`);
          }} />
      )}
      {dialog?.kind === "rename" && (
        <Prompt title="Rename version" label="Name" initial={dialog.v.name} action="Rename"
          onClose={() => setDialog(null)} onSubmit={async (name) => {
            unique(name, dialog.v.id);
            await api.update(dialog.v.id, { name });
            await load();
          }} />
      )}
      {dialog?.kind === "delete" && (
        <Confirm title={`Delete “${dialog.v.name}”?`} action="Delete version" danger onClose={() => setDialog(null)}
          onConfirm={() => run("Deleting…", async () => {
            await api.remove(dialog.v.id);
            await load();
            toast(`Deleted “${dialog.v.name}”.`, {
              undo: () => void api.undelete(dialog.v.id).then(load, fail),
            });
            // The button that opened the dialog went with the card.
            requestAnimationFrame(() => document.activeElement === document.body && takeFocus(document.querySelector("main.home")));
          })}>
          <p>It moves to Recently deleted, where you can restore it for 30 days.</p>
        </Confirm>
      )}
      {dialog?.kind === "erase" && (
        <Confirm title={`Delete “${dialog.d.name}” forever?`} action="Delete forever" danger onClose={() => setDialog({ kind: "bin" })}
          onConfirm={() => run("Deleting…", async () => {
            await api.erase(dialog.d.id);
            await load();
            toast(`Deleted “${dialog.d.name}” forever.`);
          })}>
          <p>This removes the version, its history and its imported PDF. It can't be undone.</p>
        </Confirm>
      )}
      {dialog?.kind === "bin" && (
        <Modal title="Recently deleted" onClose={() => setDialog(null)}>
          <div className="modal-body">
            <p>Kept for 30 days, then removed for good along with their history.</p>
            {bin.length === 0 ? <p className="muted">Nothing here.</p> : (
              <ul className="bin">
                {bin.map((d) => (
                  <li key={d.id}>
                    <div><strong>{d.name}</strong><span className="muted">Deleted {when(d.deletedAt)}</span></div>
                    <button className="btn" aria-label={`Restore ${d.name}`} onClick={() => run("Restoring…", async () => {
                      await api.undelete(d.id);
                      await load();
                      announce(`Restored ${d.name}.`);
                    })}>Restore</button>
                    <button className="btn" aria-label={`Delete forever: ${d.name}`} onClick={() => setDialog({ kind: "erase", d })}>Delete forever</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="modal-actions"><button className="btn primary" autoFocus onClick={() => setDialog(null)}>Done</button></div>
        </Modal>
      )}
    </div>
  );
}

/** One version's page large, with its actions beside it and the others in a strip underneath. */
function Bench({ versions, busy, onOpen, create, actions, footer }: {
  versions: VersionMeta[]; busy: string; onOpen: (v: VersionMeta) => void;
  create: ReactNode; actions: (v: VersionMeta) => ReactNode; footer: ReactNode;
}) {
  const [picked, setPicked] = useState("");
  const [query, setQuery] = useState("");
  const count = versions.length;
  const searchable = count >= 6;
  const shown = searchable ? versions.filter((v) => v.name.toLowerCase().includes(query.trim().toLowerCase())) : versions;
  // The one on the stage is one the filter shows. With no match its actions go, so nothing acts on a filtered-out version.
  const current = shown.find((v) => v.id === picked) ?? shown[0] ?? versions.find((v) => v.id === picked) ?? versions[0];
  const row = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = row.current!;
    setMore({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
  }, []);
  useEffect(() => {
    const watch = new ResizeObserver(measure);
    watch.observe(row.current!);
    return () => watch.disconnect();
  }, [measure]);
  useEffect(measure, [shown.length, measure]);
  const move = (dir: number) => row.current!.scrollBy({ left: dir * row.current!.clientWidth * 0.8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  return (
    <>
      <Stage key={current.id} v={current} busy={busy} onOpen={() => onOpen(current)} actions={shown.length ? actions(current) : null} footer={footer} />
      <section className="shelf" aria-label="Your resume versions">
        <div className="shelf-head">
          <h2>Versions <span className="count">{count}</span></h2>
          {searchable && <input type="search" className="shelf-filter" aria-label="Filter versions by name" placeholder="Filter by name" value={query} onChange={(e) => setQuery(e.target.value)} />}
          <span className="spacer" />
          {(more.left || more.right) && <>
            <IconButton icon="left" label="Scroll to earlier versions" disabled={!more.left} onClick={() => move(-1)} />
            <IconButton icon="right" label="Scroll to more versions" disabled={!more.right} onClick={() => move(1)} />
          </>}
          {create}
        </div>
        {shown.length === 0 && <p className="shelf-empty">No version is called “{query.trim()}”.</p>}
        <ul ref={row} hidden={shown.length === 0} className={`versions${more.left ? " more-left" : ""}${more.right ? " more-right" : ""}`} onScroll={measure}
          onWheel={(e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; }}>
          {shown.map((v) => (
            <VersionCard key={v.id} v={v} selected={v.id === current.id} busy={!!busy}
              onClick={() => (v.id === current.id ? onOpen(v) : setPicked(v.id))} />
          ))}
        </ul>
      </section>
    </>
  );
}

function Stage({ v, busy, onOpen, actions, footer }: { v: VersionMeta; busy: string; onOpen: () => void; actions: ReactNode; footer: ReactNode }) {
  const card = useCard(v);
  return (
    <section className="stage">
      <div className="stage-art" aria-hidden="true" onClick={busy ? undefined : onOpen}><Thumb card={card} /></div>
      <div className="stage-side">
        <h1 title={v.name}>{v.name}</h1>
        <p className="muted">{card?.summary ?? "\u00a0"}</p>
        <p className="fine muted">
          Edited {when(v.updatedAt)}{card?.pages ? ` · ${card.pages} ${card.pages === 1 ? "page" : "pages"}` : ""}{v.hasOriginal && " · imported from your PDF"}
        </p>
        {/* Keeps its place while loading, and goes if there turns out to be nothing to count. */}
        {(!card || card.facts.length > 0) && <dl className="facts">
          {card?.facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>}
        <button className="btn primary large" aria-disabled={!!busy || undefined} onClick={onOpen}>Continue editing</button>
        {actions}
        <p className="busy" role="status">{busy && <><span className="spinner" aria-hidden="true" /> {busy}</>}</p>
        {footer}
      </div>
    </section>
  );
}
