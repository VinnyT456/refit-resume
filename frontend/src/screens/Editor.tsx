import { useEffect, useMemo, useRef, useState } from "react";
import { changed, linesOver } from "../analyze";
import { api, ApiError, type CompileInput } from "../api";
import { saveFile, SHOW_FILE, type Saved } from "../export";
import { loadJob, saveJob } from "../jobpost";
import { freeName, isBlank, NAME_TAKEN, nameTaken, NOTHING_TO_EXPORT, type ResumeData, type SnapshotMeta, type SnapshotState, type Version } from "../model";
import { Ats, AtsSummary, type AtsState, type Read } from "../AtsPanel";
import { ExportPanel, type PageStatus } from "../ExportPanel";
import { goToLine, LatexEditor } from "../LatexEditor";
import { formTargets, locate, printedAt, printedLine, sourceTargets, type Hit, type Spot } from "../locate";
import { PaneSwitch, Viewer } from "../Preview";
import { Extras, ResumeForm, spotOf } from "../ResumeForm";
import { Saver } from "../saver";
import { useSharedBullets } from "../Shared";
import { useOtherVersions } from "../Versions";
import { clearToasts, Confirm, fail, Icon, IconButton, Prompt, takeFocus, toast, useShortcuts, when } from "../ui";

export type Guard = { dirty: () => boolean; flush: () => Promise<void> };
type Patch = { name?: string; data?: ResumeData; source?: string };
type Dialog = null | "snapshot" | "tailor" | "detach" | "attach" | "leave" | { restore: SnapshotMeta };

export type Side = "edit" | "ats" | "export";

export function Editor({ initial, start = "edit", guard, onBack, onOpen }: {
  initial: Version; start?: Side; guard: React.RefObject<Guard | null>; onBack: () => void; onOpen: (v: Version, start?: Side) => void;
}) {
  const [side, setSide] = useState<Side>(start);
  const [cursor, setCursor] = useState<Spot | null>(null); // the field being written in, for the preview to follow
  const [texLine, setTexLine] = useState(0); // the same for LaTeX mode: the line the caret is on
  const [status, setStatus] = useState<PageStatus | null>(null);
  const [version, setVersion] = useState(initial);
  const [saver] = useState(() => new Saver<Patch>((patch) => api.update(initial.id, patch)));
  const [, setTick] = useState(0);
  const [busy, setBusy] = useState("");
  const [exported, setExported] = useState<Saved | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [history, setHistory] = useState(false);
  const [front, setFront] = useState(false); // which pane shows when zoomed to one
  const [trimming, setTrimming] = useState(false); // picking bullets to hide, with the count kept in view
  const [takenNames, setOthers] = useState<string[]>([]); // names already used by other versions
  const nameAtFocus = useRef(initial.name);
  useEffect(() => void api.list().then((all) => setOthers(all.filter((v) => v.id !== initial.id).map((v) => v.name)), () => {}), []);
  const [preview, setPreview] = useState<{ id: string; title: string; snapshot: SnapshotMeta; input: CompileInput } | null>(null);
  const [saved, setSaved] = useState(0); // bumps when a snapshot is taken, so History reloads
  const [problem, setProblem] = useState<{ line: number | null; message: string } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const lastName = useRef(initial.name); // what to fall back to if the name box is left empty
  const latest = useRef(version);
  latest.current = version;
  const id = version.id;
  const source = version.mode === "source";
  useEffect(() => { setCursor(null); setTexLine(0); }, [source]);
  const shared = useSharedBullets(id, initial.data, () => saver.flush());
  const others = useOtherVersions(id, version.data, (fn) => update(fn), shared.borrowed);
  // Kept while you switch sides, and for next time.
  const [ats, setAts] = useState<AtsState>(() => {
    const job = loadJob(initial.id);
    return { ...job, editing: !job.post && !job.extra, text: false };
  });
  useEffect(() => saveJob(initial.id, ats), [ats.post, ats.extra, ats.ignored]);
  const [read, setRead] = useState<Read | null>(null); // the last finished page, so the check doesn't blink on each keystroke

  useEffect(() => {
    saver.onChange = () => setTick((t) => t + 1);
    guard.current = { dirty: () => saver.dirty, flush: () => saver.flush() };
    return () => {
      guard.current = null;
      saver.dispose();
      clearToasts();
    };
  }, [saver, guard]);

  /** Apply an edit locally and queue it. Server responses never overwrite what is being typed. */
  function edit(change: (v: Version) => Version, pick: (v: Version) => Patch) {
    const next = change(latest.current);
    latest.current = next;
    setVersion(next);
    setPreview(null);
    setExported(null); // that file no longer matches
    saver.schedule(pick(next));
  }
  const update = (fn: (d: ResumeData) => ResumeData) => edit((v) => ({ ...v, data: fn(v.data) }), (v) => ({ data: v.data }));

  // Only work that swaps or leaves the content locks the editor; an export leaves you typing.
  const [locked, setLocked] = useState(false);

  async function run(what: string, task: () => Promise<void>, lock = true) {
    setBusy(what);
    if (lock) setLocked(true); // an export must not unlock a restore that is still running
    try {
      await task();
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
      if (lock) setLocked(false);
      // Locking drops focus. Put it on the heading rather than leaving it nowhere.
      requestAnimationFrame(() => document.activeElement === document.body && takeFocus(document.querySelector(".topbar h1")));
    }
  }

  /** Save first, lock the editor, then swap in the version the backend returns. */
  const replace = (what: string, request: () => Promise<Version>, done: string) =>
    run(what, async () => {
      clearToasts(); // pending "undo" actions belong to the content being replaced
      await saver.flush();
      const next = await request();
      latest.current = next;
      setVersion(next);
      setExported(null);
      shared.reset(next.data);
      closeHistory();
      toast(done);
    });

  const back = () =>
    run("Saving…", async () => {
      try {
        await saver.flush();
        onBack();
      } catch {
        setDialog("leave");
      }
    });

  // What Export would send: the snapshot being viewed, or else the version. LaTeX is the user's own, so never "blank".
  const shownData = preview ? ("data" in preview.input ? preview.input.data : undefined) : version.mode === "source" ? undefined : version.data;
  const blank = !!shownData && isBlank(shownData);

  const exportAs = (ext: "pdf" | "tex") =>
    !busy && (blank ? toast(NOTHING_TO_EXPORT) : run(ext === "pdf" ? "Preparing PDF…" : "Preparing .tex…", async () => {
      // Exports what is on screen: the snapshot being viewed, or else the version as typed, never the last preview.
      const v = latest.current;
      const input = preview?.input ?? (v.mode === "source" ? { source: v.source ?? "" } : { data: v.data });
      const name = preview ? `${v.name} (${labelOf(preview.snapshot)} snapshot)` : v.name;
      let bytes: Uint8Array;
      if (ext === "pdf")
        bytes = (await api.compile(input).catch((e: Error) => {
          throw new Error(`PDF not exported. Fix the preview error first: ${e.message}`);
        })).pdf;
      else bytes = new TextEncoder().encode("source" in input ? input.source : (await api.latex(input.data)).source);
      const file = await saveFile(name, ext, bytes);
      if (!file) return;
      if (ext === "pdf") setExported(file);
      toast(`${ext === "pdf" ? "PDF" : "LaTeX file"} saved ${file.where}`, {
        action: file.reveal && { label: SHOW_FILE, run: () => void file.reveal!().catch(fail) },
      });
    }, false));


  function closeHistory() {
    setHistory(false);
    setPreview(null);
  }
  const toggleHistory = () => (history ? closeHistory() : setHistory(true));

  const show = (s: SnapshotMeta) =>
    api.readSnapshot(id, s.id).then((old) =>
      setPreview({ id: s.id, snapshot: s, title: `${labelOf(s)}, ${when(s.createdAt)}`,
        input: old.mode === "source" ? { source: old.source ?? "" } : { data: old.data } }), fail);

  useShortcuts({
    "mod+s": () => void saver.flush().then(() => toast("Saved."), fail),
    "mod+e": () => void exportAs("pdf"),
    "mod+shift+h": toggleHistory,
  });

  // Each side keeps its own scroll position, so looking at the checks doesn't lose your place.
  const scrolled = useRef({ edit: 0, ats: 0, export: 0 });
  const unrestored = useRef(0); // the place to return to once the page's checks are back
  useEffect(() => { if (status && status.pages <= 1) setTrimming(false); }, [status]); // it fits: done
  function showSide(next: Side, fromPanel = false) {
    if (next !== "edit") setTrimming(false);
    const pane = document.querySelector<HTMLElement>(".pane.forms")!;
    scrolled.current[side] = pane.scrollTop;
    setSide(next);
    // Some checks wait for the page; until it is redrawn the panel is too short to scroll back to.
    unrestored.current = next === "export" && !status ? scrolled.current.export : 0;
    requestAnimationFrame(() => {
      pane.scrollTop = scrolled.current[next];
      // the button that brought you here went with its panel
      if (fromPanel && document.activeElement === document.body) pane.querySelector<HTMLElement>('.side-tabs [aria-pressed="true"]')?.focus({ preventScroll: true });
    });
  }

  /** Back to the forms, with the thing to fix on screen and focused. */
  function fix({ field, entry, bulletId }: { field?: string; entry?: string; bulletId?: string }) {
    if (side !== "edit") showSide("edit");
    requestAnimationFrame(() => {
      const forms = document.querySelector(".pane.forms")!;
      const named = (el: Element) => el.querySelector(".entry-name")?.textContent === entry;
      const toggle = entry ? [...forms.querySelectorAll<HTMLButtonElement>(".entry-toggle")].find(named) : undefined;
      if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
      requestAnimationFrame(() => {
        const label = [...forms.querySelectorAll("label")].find((l) => l.textContent?.trim() === field);
        const target = toggle ?? (label?.control as HTMLElement | undefined);
        const row = bulletId ? forms.querySelector<HTMLElement>(`[data-bullet="${CSS.escape(bulletId)}"] textarea`) : null;
        (row ?? target)?.scrollIntoView({ block: "center" });
        (row ?? target)?.focus({ preventScroll: true });
      });
    });
  }

  function jumpToLine(line: number) {
    if (side !== "edit") showSide("edit");
    requestAnimationFrame(() => area.current && goToLine(area.current, line));
  }

  /** A click on the page: show where that text is written. */
  function jumpTo(hit: Hit) {
    if (source) {
      const line = locate(sourceTargets(version.source ?? ""), hit);
      if (line) jumpToLine(line);
      return;
    }
    const spot = locate(formTargets(version.data), hit);
    if (spot) reveal(spot);
  }

  /** Open whatever hides the field, then focus it. One frame per thing that has to appear.
   *  `also` are places to open on the way, without moving to them. */
  function reveal({ jump, item, field, bullet }: Spot, also: Spot[] = []) {
    if (side !== "edit") showSide("edit");
    const forms = () => document.querySelector(".pane.forms")!;
    const cardOf = (id: string) => forms().querySelector<HTMLElement>(`[data-jump="${CSS.escape(id)}"]`);
    const card = () => cardOf(jump);
    // once each: a second click would close it again
    const once = (key: (s: Spot) => string) => [...new Map(also.map((s) => [key(s), s])).values()];
    const open = (el?: Element | null) => el?.getAttribute("aria-expanded") === "false" && (el as HTMLElement).click();
    const row = () => (item ? card()?.querySelector<HTMLElement>(`[data-item="${CSS.escape(item)}"]`) : card());
    requestAnimationFrame(() => {
      open(card()?.querySelector(".section-head .twist"));
      for (const s of once((s) => s.jump)) if (s.jump !== jump) open(cardOf(s.jump)?.querySelector(".section-head .twist"));
      requestAnimationFrame(() => {
        if (item) open(row()?.querySelector(".entry-toggle"));
        for (const s of once((s) => s.item!)) if (s.item !== item) open(cardOf(s.jump)?.querySelector(`[data-item="${CSS.escape(s.item!)}"] .entry-toggle`));
        requestAnimationFrame(() => {
          const scope = row();
          const label = [...(scope?.querySelectorAll("label") ?? [])].find((l) => l.textContent?.trim() === field);
          const target = (bullet ? scope?.querySelector<HTMLElement>(`[data-bullet="${CSS.escape(bullet)}"] textarea`) : null)
            ?? (label?.control as HTMLElement | undefined) ?? card()?.querySelector<HTMLElement>(".section-title");
          (target?.closest("[data-bullet]") ?? target)?.scrollIntoView({ block: "center" }); // a bullet keeps its "Hide" box in view
          target?.focus({ preventScroll: true });
        });
      });
    });
  }

  /** Back to the forms. If the LaTeX says more than they can hold, ask before leaving any of it behind. */
  const attach = () =>
    run("Switching…", async () => {
      clearToasts();
      await saver.flush();
      try {
        const next = await api.attach(id);
        latest.current = next;
        setVersion(next);
        shared.reset(next.data);
        setProblem(null);
        closeHistory();
        toast("Back to forms, with your changes.");
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409)) throw e;
        setDialog("attach");
      }
    });

  return (
    <div className="screen">
      <header className="topbar">
        <button className="btn ghost" onClick={back}><Icon name="back" /> All versions</button>
        <h1 className="sr-only" tabIndex={-1} ref={takeFocus}>{version.name}</h1>
        <input className="version-name" aria-label="Name of this version (not printed)" title={version.name} value={version.name}
          onChange={(e) => {
            const name = e.target.value;
            latest.current = { ...latest.current, name };
            setVersion(latest.current);
            if (name.trim()) {
              lastName.current = name;
              saver.schedule({ name });
            }
          }}
          onFocus={() => (nameAtFocus.current = version.name)}
          onBlur={() => {
            // Checked on leaving, not per keystroke: "General" is on the way to "General roles".
            let name = version.name.trim() ? version.name : lastName.current;
            if (name !== nameAtFocus.current && nameTaken(name, takenNames)) {
              name = freeName(name.trim(), takenNames);
              saver.schedule({ name });
              toast(`${NAME_TAKEN} Saved as “${name}”.`);
            }
            if (name === version.name) return;
            lastName.current = name;
            latest.current = { ...latest.current, name };
            setVersion(latest.current);
          }} />
        <div className={`save-state ${saver.state}`} role={saver.state === "error" ? "alert" : undefined}>
          {saver.state === "saved" && <><Icon name="check" /> Saved</>}
          {(saver.state === "pending" || saver.state === "saving") && "Saving…"}
          {saver.state === "error" && (
            <><Icon name="warn" /> <span title={saver.error}>Not saved. Don't quit yet</span>
              <button className="btn" onClick={() => saver.flush().catch(fail)}>Retry</button></>
          )}
        </div>
        <span className="spacer" />
        {busy && <span className="busy" role="status"><span className="spinner" /> {busy}</span>}
        <button className="btn" aria-disabled={!!busy || undefined} onClick={() => !busy && setDialog("snapshot")}>Save snapshot</button>
        <button className="btn" aria-expanded={history} title="History (⌘⇧H)" onClick={toggleHistory}><Icon name="history" /> History</button>
        <button className="btn" aria-disabled={!!busy || blank || undefined} onClick={() => exportAs("tex")}>Export .tex</button>
        <button className={side === "export" ? "btn" : "btn primary"} aria-disabled={!!busy || blank || undefined} title="Export PDF (⌘E)" onClick={() => exportAs("pdf")}><Icon name="download" /> {preview ? "Export snapshot" : "Export PDF"}</button>
      </header>

      <main className="split" inert={locked}>
        <PaneSwitch front={front} setFront={setFront} />
        <div className={source && side === "edit" ? "pane forms coding" : side === "export" ? "pane forms docked" : "pane forms"} inert={history}>
          <div className="tabs side-tabs" role="group" aria-label="Edit, scan or export">
            <button aria-pressed={side === "edit"} onClick={() => showSide("edit")}>Edit</button>
            <button aria-pressed={side === "ats"} onClick={() => showSide("ats")}>ATS scan</button>
            <button aria-pressed={side === "export"} onClick={() => showSide("export")}>Check and export</button>
          </div>
          {side === "export" && (
            <ExportPanel name={preview ? `${version.name} (${labelOf(preview.snapshot)} snapshot)` : version.name} onTrim={(spots) => { setTrimming(true); if (spots.length) reveal(spots[0], spots.slice(1)); else showSide("edit", true); }}
              data={preview ? ("data" in preview.input ? preview.input.data : undefined) : source ? undefined : version.data}
              status={status} saved={exported} busy={!!busy}
              ats={<AtsSummary read={read} job={ats} onOpen={() => showSide("ats", true)} />}
              onCompare={source || preview ? undefined : others.compare} snapshot={!!preview} onExport={exportAs} onTailor={() => setDialog("tailor")} onFix={fix} onShow={reveal} />
          )}
          {side === "ats" && (
            <Ats onNext={() => showSide("export", true)} read={read} data={source ? undefined : version.data} state={ats} onChange={(next) => setAts((a) => ({ ...a, ...next }))}
              onFix={preview ? undefined : fix} onShow={preview || source ? undefined : reveal} update={preview || source ? undefined : update}
              versions={preview ? undefined : {
                id, name: version.name, busy: !!busy,
                onOpen: (other, job) => void run("Opening…", async () => {
                  await saver.flush();
                  const opened = await api.get(other);
                  saveJob(other, job);
                  onOpen(opened, "ats");
                }),
              }} />
          )}
          {/* Hidden rather than removed, so open entries stay open. */}
          <div className="side-edit" hidden={side !== "edit"} onFocus={(e) => {
            const spot = source ? null : spotOf(e.target);
            if (spot) setCursor(spot);
          }}>
          {trimming && !source && !preview && status && status.pages > 1 && (
            <div className="trim-bar">
              <span role="status">{linesOver(status.lines) > 0 ? `About ${linesOver(status.lines)} ${linesOver(status.lines) === 1 ? "line" : "lines"} over one page` : `${status.pages} pages`}</span>
              <button type="button" className="btn mini" onClick={() => showSide("export", true)}>Back to check</button>
            </div>
          )}
          {source ? (
            <LatexEditor area={area} onLine={setTexLine} value={version.source ?? ""} problem={preview ? null : problem} onBack={attach}
              onChange={(text) => edit((v) => ({ ...v, source: text }), () => ({ source: text }))} />
          ) : (
            <>
              <Extras.Provider value={{ bullet: shared.button, borrow: others.button }}><ResumeForm data={version.data} update={update} /></Extras.Provider>
              <div className="advanced">
                <button className="btn ghost" onClick={() => setDialog("detach")}>Advanced: edit LaTeX…</button>
              </div>
            </>
          )}
          </div>
        </div>

        <Viewer front={front} setFront={setFront} mark={side !== "edit" || preview || history ? undefined
          : source ? (texLine ? { id: `tex ${texLine}`, find: (runs) => printedLine(version.source ?? "", runs, texLine) } : undefined)
          : cursor ? { id: JSON.stringify(cursor), find: (runs) => printedAt(version.data, runs, cursor) } : undefined} onStatus={(s) => {
          setStatus(s);
          const top = unrestored.current;
          if (s && top) {
            unrestored.current = 0;
            requestAnimationFrame(() => (document.querySelector(".pane.forms")!.scrollTop = top));
          }
          // kept with the data it was made from, so newer typing isn't compared with an older page
          if (s) setRead({ raw: s.raw, lines: s.lines, data: preview ? ("data" in preview.input ? preview.input.data : undefined) : source ? undefined : version.data });
        }} onProblem={setProblem} input={preview?.input ?? (source ? { source: version.source ?? "" } : { data: version.data })}
          original={version.hasOriginal ? () => api.original(id) : undefined} onJumpToLine={source && !preview ? jumpToLine : undefined} onPick={preview || history ? undefined : jumpTo}
          banner={preview && (
            <div className="notice ok previewing" role="status">
              <p><strong>Snapshot:</strong> {preview.title}. Your version is unchanged.</p>
              <button className="btn primary" onClick={() => setDialog({ restore: preview.snapshot })}>Restore this</button>
              <button className="btn" onClick={() => setPreview(null)}>Back to current</button>
            </div>
          )} />

        {history && <History id={id} now={version} onClose={closeHistory} onRestore={(s) => setDialog({ restore: s })} onPreview={show}
          previewing={preview?.id} refresh={saver.state + busy + saved} />}
      </main>

      {shared.dialog}
      {others.dialogs}
      {dialog === "snapshot" && (
        <Prompt title="Save a snapshot" label="Name it so you can find it later" action="Save snapshot"
          initial={`Saved ${new Date().toLocaleDateString("en", { month: "short", day: "numeric" })}`}
          onClose={() => setDialog(null)}
          onSubmit={async (label) => {
            await saver.flush();
            await api.snapshot(id, label);
            setSaved((n) => n + 1);
            toast(`Snapshot “${label}” saved.`);
          }} />
      )}
      {dialog === "tailor" && (
        <Prompt title="Tailor a copy" label="Name for the copy" initial={freeName(`${version.name} copy`, takenNames)} action="Create and open"
          onClose={() => setDialog(null)} onSubmit={async (name) => {
            if (nameTaken(name, [...takenNames, version.name])) throw new Error(NAME_TAKEN);
            await saver.flush();
            onOpen(await api.duplicate(id, name));
            toast(`Created “${name}”. You're editing the copy.`);
          }} />
      )}
      {dialog === "detach" && (
        <Confirm title="Edit the LaTeX yourself?" action="Switch to LaTeX" onClose={() => setDialog(null)}
          onConfirm={() => replace("Switching…", () => api.detach(id), "Now editing LaTeX.")}>
          <p>LaTeX is the code that lays out your resume. Most people never need to touch it.</p>
          <p><strong>The forms are off until you switch back.</strong> You'll edit the code directly, and a mistake can stop the preview from building.</p>
          <p>A snapshot is saved first. “Back to forms” brings the forms back, keeping your edits where they can.</p>
        </Confirm>
      )}
      {dialog === "attach" && (
        <Confirm title="Some of your LaTeX can't go into the forms" action="Use the forms as they were" cancel="Keep editing LaTeX"
          onClose={() => setDialog(null)} onConfirm={() => replace("Switching…", () => api.attach(id, true), "Back to forms. Your LaTeX is in History.")}>
          <p>You've changed something the forms have no place for, such as the layout commands.</p>
          <p><strong>The forms would come back as they were before you switched to LaTeX.</strong> Your code is saved in History first, so nothing is lost.</p>
        </Confirm>
      )}
      {typeof dialog === "object" && dialog && (
        <Confirm title="Restore this snapshot?" action="Restore" onClose={() => setDialog(null)}
          onConfirm={() => replace("Restoring…", () => api.restore(id, dialog.restore.id), "Snapshot restored.")}>
          <p>This version will go back to “{labelOf(dialog.restore)}” from {when(dialog.restore.createdAt)}.</p>
          <p>What you have now is saved as a snapshot first, so you can switch back.</p>
        </Confirm>
      )}
      {dialog === "leave" && (
        <Confirm title="Your latest changes aren't saved" action="Leave and lose them" cancel="Stay here" danger onClose={() => setDialog(null)} onConfirm={onBack}>
          <p>{saver.error}</p>
          <p><strong>Your latest changes are only on this screen, so don't quit yet.</strong> Stay here and saving retries automatically.</p>
        </Confirm>
      )}
    </div>
  );
}

const LABELS: Record<string, string> = {
  Autosave: "Automatic snapshot",
  "Before detach": "Before switching to LaTeX",
  "Before restore": "Before restoring an earlier snapshot",
  "Before forms": "LaTeX, before going back to forms",
  "Before shared update": "Before an update from another version",
};
const labelOf = (s: SnapshotMeta) => LABELS[s.label] ?? s.label;

function History({ id, now, refresh, previewing, onPreview, onRestore, onClose }: {
  id: string; now: Version; refresh: unknown; previewing?: string; onPreview: (s: SnapshotMeta) => void; onRestore: (s: SnapshotMeta) => void; onClose: () => void;
}) {
  const [list, setList] = useState<SnapshotState[] | null>(null);
  // What happened after each was saved: against the one above it, or what is open now.
  const rows = useMemo(() => list?.map((s, i) => {
    const after = i ? list[i - 1] : now;
    let summary = changed(s, after);
    if (s.mode !== after.mode && (s.label === "Before detach" || s.label === "Before forms")) summary = ""; // the label says it
    if (summary === "No text changes") summary = "";
    // The snapshot holds the state from before these changes, and the words have to say so.
    const auto = s.label === "Autosave";
    return { ...s, title: auto && summary ? `Before: ${summary}` : labelOf(s), detail: !auto && summary ? `Afterwards: ${summary}` : "" };
  }), [list, now]);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector("button")?.focus({ preventScroll: true });
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector("dialog[open]") && close.current();
    addEventListener("keydown", esc);
    return () => { removeEventListener("keydown", esc); opener?.focus?.(); };
  }, []);
  useEffect(() => {
    let stale = false;
    api.snapshots(id).then(
      (l) => !stale && (setList(l), setError("")),
      (e: Error) => !stale && setError(e.message),
    );
    return () => { stale = true; };
  }, [id, refresh, attempt]);
  return (
    <aside ref={panel} className="history" aria-label="History">
      <div className="history-head">
        <h2>History</h2>
        <IconButton icon="close" label="Close history" onClick={onClose} />
      </div>
      <p className="muted">Snapshots are saved as you work and before anything big. Each says what changed after it was saved.</p>
      {error && <div className="notice error" role="alert"><p>{error}</p><button className="btn" onClick={() => setAttempt((a) => a + 1)}>Try again</button></div>}
      {!list && !error && <p className="muted">Loading…</p>}
      {list?.length === 0 && <p>No snapshots yet. Use “Save snapshot” to keep a point you can return to.</p>}
      <ul>
        {rows?.map((s) => (
          <li key={s.id}>
            <div>
              <strong>{s.title}</strong>
              {s.detail && <span>{s.detail}</span>}
              <span className="muted">{when(s.createdAt)}</span>
            </div>
            <button className="btn" aria-pressed={previewing === s.id} aria-label={`View ${s.title}, ${when(s.createdAt)}`} onClick={() => onPreview(s)}>View</button>
            <button className="btn" aria-label={`Restore ${s.title}, ${when(s.createdAt)}`} onClick={() => onRestore(s)}>Restore</button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
