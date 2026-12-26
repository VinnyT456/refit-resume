// Which of your versions shows the most of this job post's skills.
import { useEffect, useMemo, useState } from "react";
import { api, ApiError, type LibraryVersion } from "./api";
import { asks, rank, textHas, versionText, type Ranked, type Term } from "./ats";
import { loadJob, type Job } from "./jobpost";
import { pdfText } from "./pdf";
import { Confirm, Icon } from "./ui";

// Typesetting takes a moment, so each LaTeX version's text is kept while its source is the same.
const typeset = new Map<string, { source: string; text: string | null }>(); // null: it doesn't build

export function Ranking({ versionId, name, current, job, busy, onOpen }: {
  versionId: string; name: string;
  /** This version's own results, from its PDF, so its row matches the scores above. */
  current: Term[]; job: Job; busy: boolean; onOpen: (id: string, job: Job) => void;
}) {
  const [library, setLibrary] = useState<LibraryVersion[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  const [replace, setReplace] = useState<Ranked | null>(null);
  const load = () => { setFailed(false); api.library().then(setLibrary, () => setFailed(true)); };
  useEffect(load, []);

  const others = useMemo(() => (library ?? []).filter((v) => v.id !== versionId), [library, versionId]);
  const latex = useMemo(() => others.filter((v) => v.mode === "source"), [others]);
  const [printed, setPrinted] = useState<Record<string, string | null>>({}); // null: its LaTeX didn't build

  useEffect(() => {
    const stop = new AbortController();
    (async () => {
      for (const v of latex) { // one at a time, to leave room for the preview
        let text: string | null = null;
        try {
          const { source } = await api.get(v.id);
          let kept = typeset.get(v.id);
          if (kept?.source !== source) {
            try {
              const { pdf } = await api.compile({ source: source! }, stop.signal);
              typeset.set(v.id, (kept = { source: source!, text: await pdfText(pdf) }));
            } catch (e) {
              if (!(e instanceof ApiError && e.status === 422)) throw e; // may work next time
              typeset.set(v.id, (kept = { source: source!, text: null }));
            }
          }
          text = kept.text;
        } catch {
          // reported in the list below
        }
        if (stop.signal.aborted) return;
        setPrinted((now) => ({ ...now, [v.id]: text }));
      }
    })();
    return () => stop.abort();
  }, [latex]);

  // Forms can be read straight from their data; LaTeX only from the typeset page.
  const texts = useMemo(() => others.flatMap((v) => {
    if (v.mode === "form") return [{ id: v.id, name: v.name, has: versionText(v.data) }];
    const text = printed[v.id];
    return text == null ? [] : [{ id: v.id, name: v.name, has: textHas(text) }];
  }), [others, printed]);
  const wants = useMemo(() => asks(job.post, job.extra), [job.post, job.extra]);
  const rows = useMemo(() => rank([
    { id: versionId, name, terms: current.map((t) => ({ key: t.key, name: t.covered ?? t.term, preferred: t.preferred, on: t.status === "found" || t.status === "variant" })) },
    ...texts.map((v) => ({ id: v.id, name: v.name, terms: wants.map((w) => { const hit = v.has(w); return { key: w.key, name: hit ?? w.name, preferred: w.preferred, on: hit !== undefined }; }) })),
  ], job.ignored, versionId), [current, texts, wants, job.ignored, versionId, name]);

  if (failed) return <p className="muted">Couldn't load your other versions. <button type="button" className="link" onClick={load}>Try again</button></p>;
  if (!others.length) return null;
  const waiting = latex.filter((v) => printed[v.id] === undefined);
  const broken = latex.filter((v) => printed[v.id] === null);
  const mine = new Set(rows.find((r) => r.id === versionId)!.terms.filter((t) => t.on).map((t) => t.key));
  const few = (list: string[]) => list.slice(0, 4).join(", ") + (list.length > 4 ? ` and ${list.length - 4} more` : "");

  const me = rows.find((r) => r.id === versionId)!;
  const tied = rows.filter((r) => r.rank === me.rank).length > 1;
  const nth = `${me.rank}${["th", "st", "nd", "rd"][me.rank % 100 > 10 && me.rank % 100 < 14 ? 0 : me.rank % 10] ?? "th"}`;
  const standing = waiting.length ? "Reading…" : `this one is ${tied ? "tied " : ""}${nth} of ${rows.length}`;

  function open(row: Ranked) {
    const theirs = loadJob(row.id);
    if (!theirs.post && !theirs.extra) return onOpen(row.id, job);
    if (theirs.post === job.post && theirs.extra === job.extra) return onOpen(row.id, { ...job, ignored: [...new Set([...theirs.ignored, ...job.ignored])] });
    setReplace(row);
  }

  return (
    <section>
      <details className="fold">
        <summary><Icon name="chevron" /><strong>Your versions for this post</strong><span className="verdict">{standing}</span></summary>
        <div className="fold-body">
      <ol className="ranking">
        {rows.filter((r, i) => all || i < 3 || r.id === versionId).map((r) => {
          const also = r.terms.filter((t) => t.on && !mine.has(t.key)).map((t) => t.name);
          const lacks = r.terms.filter((t) => !t.on && mine.has(t.key)).map((t) => t.name);
          return (
            <li key={r.id} value={r.rank} aria-current={r.id === versionId || undefined}>
              <span className="rank">{r.rank}</span>
              <div>
                <p><strong>{r.name}</strong>{r.id === versionId && <span className="muted"> · this version</span>}</p>
                <p className="muted">{[r.required[1] && `${r.required[0]} of ${r.required[1]} required`, r.preferred[1] && `${r.preferred[0]} of ${r.preferred[1]} nice-to-have`].filter(Boolean).join(" · ")}</p>
                {also.length > 0 && <p>Also shows {few(also)}</p>}
                {lacks.length > 0 && <p>Lacks {few(lacks)}</p>}
              </div>
              {r.id !== versionId && <button type="button" className="btn" aria-disabled={busy || undefined} onClick={() => !busy && open(r)} aria-label={`Open ${r.name}`}>Open</button>}
            </li>
          );
        })}
      </ol>
      {!all && rows.length > 3 && <button type="button" className="link" onClick={() => setAll(true)}>Show all {rows.length}</button>}
      {waiting.length > 0 && <p className="muted" role="status">Reading {waiting.map((v) => v.name).join(", ")}…</p>}
      {broken.length > 0 && <p className="muted">Not ranked, its LaTeX doesn't build: {broken.map((v) => v.name).join(", ")}.</p>}
        </div>
      </details>
      {replace && (
        <Confirm title="Replace its job post?" action="Replace and open" onClose={() => setReplace(null)} onConfirm={() => onOpen(replace.id, job)}>
          <p>“{replace.name}” has a different job post saved. Opening it from here replaces that with this one.</p>
        </Confirm>
      )}
    </section>
  );
}
