import { flushSync } from "react-dom";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError, OfflineError, type CompileInput } from "./api";
import type { PageStatus } from "./ExportPanel";
import type { Hit } from "./locate";
import { PdfView, type Mark } from "./pdf";
import { announce, Icon, useShortcuts } from "./ui";

type Problem = { message: string; line: number | null; log: string; offline: boolean };

/** Compiles `input` (debounced), ignores out-of-date responses, and keeps the last good PDF on failure. */
export function LivePreview({ input, onJumpToLine, onStatus, onProblem, onPick, mark }: {
  mark?: Mark;
  input: CompileInput; onJumpToLine?: (line: number) => void; onStatus?: (status: PageStatus | null) => void;
  onProblem?: (problem: { line: number | null; message: string } | null) => void;
  onPick?: (hit: Hit) => void;
}) {
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [{ pages, page2, lines, raw, of }, setStatus] = useState<PageStatus & { of?: Uint8Array }>({ pages: 0, page2: "", lines: [], raw: "" });
  const drawn = useCallback((pages: number, page2: string, lines: PageStatus["lines"], raw: string, of: Uint8Array) => setStatus({ pages, page2, lines, raw, of }), []);
  const key = JSON.stringify(input);
  const latest = useRef(key);
  latest.current = key;
  const flight = useRef({ count: 0, sent: "", seq: 0, shown: 0 });
  const life = useRef(new AbortController());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    life.current = new AbortController();
    flight.current = { count: 0, sent: "", seq: 0, shown: 0 };
    return () => { life.current.abort(); clearTimeout(timer.current); };
  }, []);

  // Up to two compiles run at once, so a new edit never waits behind a stale one. Nothing is
  // cancelled on the next keystroke, or continuous typing would never render.
  async function send() {
    const state = flight.current;
    const { signal } = life.current;
    if (signal.aborted || state.count >= 2 || latest.current === state.sent) return;
    const compiled = (state.sent = latest.current);
    const seq = ++state.seq;
    state.count++;
    try {
      const out = await api.compile({ ...JSON.parse(compiled), live: true }, signal);
      if (signal.aborted) return;
      if (seq > state.shown) {
        state.shown = seq;
        setPdf(out.pdf);
        setWarnings(out.warnings);
        setProblem(null);
      }
    } catch (e) {
      if (signal.aborted) return;
      if (compiled === latest.current) { // only report the newest text, not a half-typed state
        state.shown = seq; // an older success arriving late must not clear this
        const offline = e instanceof OfflineError;
        setProblem({
          message: e instanceof Error ? e.message : String(e),
          line: e instanceof ApiError ? e.line : null,
          log: e instanceof ApiError ? e.log : "",
          offline,
        });
        if (offline) timer.current = setTimeout(() => setAttempt((a) => a + 1), 4000);
      }
    }
    state.count--;
    if (latest.current !== state.sent) send();
    else if (state.count === 0) setBusy(false);
  }

  useEffect(() => {
    setBusy(true);
    clearTimeout(timer.current);
    // Straight away when idle; while one is compiling, gather a few keystrokes first.
    timer.current = setTimeout(send, flight.current.count ? 60 : 0);
  }, [key]);

  useEffect(() => {
    if (!attempt) return;
    setBusy(true);
    flight.current.sent = "";
    send();
  }, [attempt]);

  // The status line changes on every keystroke, so it isn't read out. A new page count is.
  const told = useRef(0);
  useEffect(() => {
    if (busy || problem || !pages) return;
    if (told.current && told.current !== pages) announce(`Your resume is now ${pages === 1 ? "1 page" : `${pages} pages`}.`);
    told.current = pages;
  }, [busy, problem, pages]);

  useEffect(() => onProblem?.(problem), [problem]);

  // Only report a count that matches what is typed now.
  useEffect(() => onStatus?.(busy || problem || !pages || of !== pdf ? null : { pages, page2, lines, raw }), [busy, problem, pages, lines, of, pdf]);

  return (
    <div className="preview">
      <div className="preview-status">
        {busy ? <><span className="spinner" /> Updating preview…</> : problem ? "Preview is out of date" : pages > 0 && !raw.trim() ? <>Nothing on the page yet{"data" in input && !input.data.header.name.trim() && ". Add your name to start."}</> : <><Icon name="check" /> Preview is up to date{pages > 0 && ` · ${pages === 1 ? "1 page" : `${pages} pages`}`}{onPick && <span className="pick-hint"> · Click text to edit it</span>}</>}
      </div>
      {problem && (
        <div className="notice error" role="alert">
          <strong>{problem.offline ? "Can't reach Refit's background service." : "The preview couldn't be updated."}</strong>
          <p>
            {problem.offline ? "Your text is still here. Trying again every few seconds." : problem.message.replace(/([^.!?])$/, "$1.")}
            {pdf ? " Showing the last version that worked." : ""}
          </p>
          <div className="notice-actions">
            <button className="btn" onClick={() => setAttempt((a) => a + 1)}>Try again</button>
            {problem.line !== null && onJumpToLine && <button className="btn" onClick={() => onJumpToLine(problem.line!)}>Go to line {problem.line}</button>}
          </div>
          {problem.log && <details><summary>Technical details</summary><pre>{problem.log}</pre></details>}
        </div>
      )}
      {/* Always in the page: a live region that arrives with its text is often not read out. */}
      <div role="status">
        {!problem && warnings.length > 0 && (
          <div className="notice warn">
            <Icon name="warn" />
            <div>
              <strong>Check before sending</strong>
              <ul>{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </div>
          </div>
        )}
      </div>
      {pdf ? <PdfView bytes={pdf} label="Resume preview" onPages={drawn} onPick={onPick} mark={mark} readable /> : !problem && (
        <div className="paper-placeholder">
          <p>Typesetting your resume…</p>
          <p className="muted">The very first preview can take a minute or two. After that it's quick.</p>
        </div>
      )}
    </div>
  );
}

type Tab = "preview" | "original" | "both";

/** Zoomed far in there is room for one pane; this picks it. Shown only then. */
export function PaneSwitch({ front, setFront }: { front: boolean; setFront: (front: boolean) => void }) {
  return (
    <div className="tabs pane-switch" role="group" aria-label="Form or preview">
      <button aria-pressed={!front} onClick={() => setFront(false)}>Form</button>
      <button aria-pressed={front} onClick={() => setFront(true)}>Preview</button>
    </div>
  );
}

/** The live, typeset resume; the imported file sits behind a tab, or beside it, when there is one. */
export function Viewer({ input, original, onJumpToLine, onStatus, onProblem, onPick, banner, start = "preview", mark, front, setFront }: {
  front: boolean; setFront: (front: boolean) => void;
  mark?: Mark;
  start?: Tab; input: CompileInput; original?: () => Promise<Uint8Array>; onJumpToLine?: (line: number) => void; banner?: ReactNode;
  onStatus?: (status: PageStatus | null) => void; onProblem?: Parameters<typeof LivePreview>[0]["onProblem"]; onPick?: (hit: Hit) => void;
}) {
  const [tab, setTab] = useState<Tab>(start);
  const [opened, setOpened] = useState(start !== "preview"); // once loaded, the original stays mounted
  const pick = (next: Tab) => {
    setTab(next);
    if (next !== "preview") setOpened(true);
  };
  // A click on the page needs the form; where zoom or Side by side has put it away, bring it back first.
  const pane = useRef<HTMLDivElement>(null);
  const toForm = () => {
    const form = pane.current?.parentElement?.querySelector<HTMLElement>(":scope > .forms");
    if (form && !form.offsetParent) flushSync(() => (front ? setFront(false) : setTab("preview")));
  };
  const picked = onPick && ((hit: Hit) => { toForm(); onPick(hit); });
  const toLine = onJumpToLine && ((line: number) => { toForm(); onJumpToLine(line); });
  const viewing = !!banner;
  useEffect(() => { if (viewing) setTab("preview"); setFront(viewing); }, [viewing]);
  useShortcuts(original ? { "mod+\\": () => pick(tab === "preview" ? "original" : "preview") } : {});
  return (
    <div ref={pane} className={`pane viewer${tab === "both" ? " both" : ""}${front ? " front" : ""}`} tabIndex={0} role="region" aria-label="Preview">
      {banner}
      {original && (
        <div className="tabs" role="group" aria-label="What to show" title={"⌘\\ switches between preview and original"}>
          <button aria-pressed={tab === "preview"} onClick={() => pick("preview")}>{viewing ? "Snapshot" : "Live preview"}</button>
          <button aria-pressed={tab === "original"} onClick={() => pick("original")}>Your original PDF</button>
          <button aria-pressed={tab === "both"} onClick={() => pick("both")}>Side by side</button>
        </div>
      )}
      <div className="compare">
        {opened && original && <div hidden={tab === "preview"}><h2 className="pane-label">Your original PDF</h2><OriginalPdf load={original} /></div>}
        <div hidden={tab === "original"}><h2 className="pane-label">{viewing ? "Snapshot" : "Live preview"}</h2><LivePreview input={input} onJumpToLine={toLine} onStatus={onStatus} onProblem={onProblem} onPick={picked} mark={mark} /></div>
      </div>
    </div>
  );
}

/** A stored PDF fetched once (the originally imported file). */
export function OriginalPdf({ load }: { load: () => Promise<Uint8Array> }) {
  const [state, setState] = useState<{ bytes?: Uint8Array; error?: string }>({});
  const [attempt, setAttempt] = useState(0);
  const loader = useRef(load);
  useEffect(() => {
    let stale = false;
    setState({});
    loader.current().then(
      (bytes) => !stale && setState({ bytes }),
      (e: Error) => !stale && setState({ error: e.message }),
    );
    return () => { stale = true; };
  }, [attempt]);
  if (state.error)
    return (
      <div className="notice error" role="alert">
        <p>{state.error}</p>
        <button className="btn" onClick={() => setAttempt((a) => a + 1)}>Try again</button>
      </div>
    );
  return state.bytes ? <PdfView bytes={state.bytes} label="Original PDF" readable /> : <div className="paper-placeholder"><p>Opening your PDF…</p></div>;
}
