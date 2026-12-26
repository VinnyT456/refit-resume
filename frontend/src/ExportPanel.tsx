import type { ReactNode } from "react";
import { linesOver, printedBullets, trimSpots, writingChecks, type PrintedLine, type Suggestion } from "./analyze";
import type { Spot } from "./locate";
import { SHOW_FILE, type Saved } from "./export";
import { bulletCounts, checks, isBlank, NOTHING_TO_EXPORT, plainText, type ResumeData } from "./model";
import { fail, Icon, toast } from "./ui";

export type PageStatus = { pages: number; page2: string; lines: PrintedLine[]; raw: string };

/** What the Export side of the editor shows: what will be sent, what looks missing, and what to do with it. */
export function ExportPanel({ data, name, status, saved, busy, snapshot, ats, onCompare, onExport, onTailor, onFix, onShow, onTrim }: {
  /** Undefined for a LaTeX-mode version, where there are no forms to check. */
  data?: ResumeData; name: string; status: PageStatus | null; saved: Saved | null; busy: boolean; snapshot: boolean;
  ats: ReactNode; onCompare?: () => void;
  onExport: (ext: "pdf" | "tex") => void; onTailor: () => void; onTrim: (spots: Spot[]) => void; onFix: (target: { field?: string; entry?: string; bulletId?: string }) => void;
  onShow: (spot: Spot) => void;
}) {
  const found = data ? checks(data) : [];
  const blank = !!data && isBlank(data);
  const count = data && bulletCounts(data);
  const printed = data && status ? printedBullets(data, status.lines) : [];
  const suggestions = data && status ? writingChecks(data, printed) : [];
  const over = status && status.pages > 1 ? linesOver(status.lines) : 0;
  const copy = () => navigator.clipboard.writeText(plainText(data!)).then(
    () => toast("Copied as plain text."), () => fail("Couldn't copy. Try again."));
  const list = (title: string, items: (Suggestion & { field?: string })[], icon: "warn" | "pencil", fixable: (c: Suggestion) => unknown, hint?: string) => (
    <section aria-label={title}>
      <h3>{title} · {items.length} {hint && <span className="muted">{hint}</span>}</h3>
      <ul className="check-list">
        {items.map((c) => (
          <li key={c.key}>
            <span className={`row-icon ${icon}`}><Icon name={icon} /></span>
            <div className="row-text">
              {c.text}
              {c.each && (
                <ul className="each">
                  {c.each.map((e) => (
                    <li key={e.key}>
                      <span>{e.text}</span>
                      {!snapshot && <button className="btn mini" onClick={() => onShow(e.spot)} aria-label={`Fix: ${e.text}`}>Fix</button>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {!snapshot && !c.each && !!fixable(c) && <button className="btn mini" onClick={() => (c.spot ? onShow(c.spot) : onFix(c))} aria-label={`Fix: ${c.text}`}>Fix</button>}
          </li>
        ))}
      </ul>
    </section>
  );
  const long = !!status && status.pages > 1;
  return (
    <>
      <div className="export-panel">
        <div className="panel-head">
          <h2>{snapshot ? "Export this snapshot" : "Ready to send?"}</h2>
          {!blank && <span className="muted small">You can export at any point</span>}
        </div>

        {data && (found.length === 0
          ? <p className="notice ok"><Icon name="check" /> Contact details and dates are filled in.</p>
          : list("Worth a look", found, "warn", () => true))}

        <section aria-label="Length">
          <h3>Length {long && <span className="muted">your call</span>}</h3>
          <ul className="check-list">
            <li className="length">
              <span className="row-icon"><Icon name="page" /></span>
              <div className="row-text">
                <strong>{!status ? "Counting pages…" : status.pages === 1 ? "1 page" : `${status.pages} pages`}</strong>
                {long && <p>{over > 0 && `About ${over} ${over === 1 ? "line" : "lines"} over one page. `}Page 2 starts at “{status.page2}”. That's fine if you mean it to run long. For one page, you can hide bullets without deleting them.</p>}
                {count && <p className="muted">{count.shown} {count.shown === 1 ? "bullet" : "bullets"} printed{count.hidden > 0 && `, ${count.hidden} hidden in this version`}.</p>}
              </div>
              {long && data && !snapshot && <button className="btn mini" onClick={() => onTrim(trimSpots(printed))}>Choose bullets to hide</button>}
            </li>
          </ul>
        </section>

        {suggestions.length > 0 && list("Writing and layout", suggestions, "pencil", (c) => c.bulletId || c.spot, suggestions.length === 1 ? "suggestion" : "suggestions")}

        <section aria-label="Also">
          <h3>Also</h3>
          {ats}
          {onCompare && <button className="btn mini" onClick={onCompare}>Compare with another version…</button>}
        </section>
      </div>

      <div className="dock">
        <div className="export-actions">
          <button className="btn primary" aria-disabled={busy || blank || undefined} onClick={() => onExport("pdf")}><Icon name="download" /> Export PDF</button>
          {data && <button className="btn" aria-disabled={blank || undefined} onClick={() => (blank ? toast(NOTHING_TO_EXPORT) : copy())} title="For application forms that ask you to paste your resume"><Icon name="copy" /> Copy as text</button>}
          {!snapshot && <button className="btn" onClick={onTailor}>Tailor a copy</button>}
        </div>
        {saved ? (
          <p className="saved-to">
            <Icon name="check" /> Saved {saved.where}
            {saved.reveal && <button className="btn mini" onClick={() => saved.reveal!().catch(fail)}>{SHOW_FILE}</button>}
          </p>
        ) : <p className="muted saved-to">{blank ? NOTHING_TO_EXPORT : `Saves as “${name}.pdf”.`}</p>}
      </div>
    </>
  );
}
