// The ATS scan: a job post's skills against the PDF's text, and whether that text comes through at all.
import { useEffect, useMemo, useRef, useState } from "react";
import type { PrintedLine } from "./analyze";
import { keywords, mentioner, planSkill, rankRows, readback, type Problem, type Term } from "./ats";
import type { Job } from "./jobpost";
import { Ranking } from "./Ranking";
import { formTargets, type Spot } from "./locate";
import type { ResumeData, SkillItem } from "./model";
import { Icon, toast } from "./ui";

export type Read = { raw: string; lines: PrintedLine[]; data?: ResumeData };
export type AtsState = Job & { editing: boolean; text: boolean };

type Fix = (target: Omit<Problem, "key" | "text">) => void;
type Update = (fn: (data: ResumeData) => ResumeData) => void;

const useProblems = (read: Read | null) => useMemo(() => (read?.data ? readback(read.data, read.raw, read.lines) : []), [read]);
/** A page with no text on it: nothing to pass or fail. */
const blank = (read: Read | null) => !!read && !read.raw.trim();
const verdict = (read: Read | null, problems: Problem[]) =>
  !read ? "Reading your PDF…" : problems.length ? `${problems.length} ${problems.length === 1 ? "thing" : "things"} to check` : blank(read) ? "Nothing to read yet" : !read.data ? "" : "Reads cleanly";

const has = (t: Term) => t.status === "found" || t.status === "variant";

/** The post's skills, without the dismissed ones, and how many of them the page has. */
function useSkills(read: Read | null, job: Job) {
  const all = useMemo(() => (read && (job.post.trim() || job.extra.trim()) ? keywords(job.post, read.raw, read.data, job.extra) : []), [read, job.post, job.extra]);
  const skills = all.filter((t) => !job.ignored.includes(t.key));
  const tally = (preferred: boolean) => {
    const list = skills.filter((t) => t.preferred === preferred);
    return { on: list.filter(has).length, of: list.length };
  };
  const required = tally(false), nice = tally(true);
  const main = required.of ? { ...required, label: "required skills" } : { ...nice, label: "nice-to-have" };
  return { all, skills, required, nice, main };
}

/** The line under Check and export that leads here. */
export function AtsSummary({ read, job, onOpen }: { read: Read | null; job: Job; onOpen: () => void }) {
  const problems = useProblems(read);
  const { main } = useSkills(read, job);
  const short = main.on < main.of;
  const ok = !!read?.data && !blank(read) && !problems.length && !short;
  return (
    <div className="ats-summary">
      <strong>ATS scan</strong>
      <span className={problems.length ? "verdict warn" : ok ? "verdict ok" : "verdict"}>{ok && <Icon name="check" />}
        {[main.of > 0 && `${main.on} of ${main.of} ${main.label}`, verdict(read, problems)].filter(Boolean).join(" · ")}</span>
      <button className="btn mini" onClick={onOpen}>Open ATS scan</button>
    </div>
  );
}

export function Ats({ read, data, state, onChange, onFix, onShow, update, versions, onNext }: {
  /** The last finished page, with the data it was made from (none for a LaTeX-mode version). */
  read: Read | null;
  /** The forms as they are now. */
  data?: ResumeData;
  state: AtsState; onChange: (next: Partial<AtsState>) => void;
  /** The last three are absent while looking at a snapshot. */
  onFix?: Fix; onShow?: (spot: Spot) => void; update?: Update;
  /** For ranking this against your other versions; absent for a snapshot. */
  versions?: { id: string; name: string; busy: boolean; onOpen: (id: string, job: Job) => void };
  onNext: () => void;
}) {
  const problems = useProblems(read);
  const [adding, setAdding] = useState<string | null>(null);
  const pasted = !!(state.post.trim() || state.extra.trim());
  const { all, skills, required, nice, main } = useSkills(read, state);
  // read once per page, not on every keystroke in the post box
  const targets = useMemo(() => (read?.data ? formTargets(read.data).map((x) => ({ to: x.to, names: mentioner(x.text) })) : []), [read]);
  const heading = useRef<HTMLHeadingElement>(null);
  const settle = () => heading.current?.focus({ preventScroll: true });
  const dismissed = all.length - skills.length;

  function ignore(t: Term) {
    const before = state.ignored;
    onChange({ ignored: [...before, t.key] });
    settle();
    toast(`Removed “${t.term}” from this scan.`, { undo: () => onChange({ ignored: before }) });
  }

  /** Where the page shows a skill, and whether anything but the skills list backs it up. */
  function where(t: Term) {
    const spots = targets.filter((x) => t.names.some(x.names));
    if (!spots.length) return null;
    const sections = new Map(read!.data!.sections.map((s) => [s.id, s]));
    const label = (spot: Spot) => {
      if (spot.jump === "details") return "Your details";
      const section = sections.get(spot.jump)!;
      if (section.type === "skills") return "Skills list";
      return spot.bullet ? `${section.title} bullet` : section.title;
    };
    const seen = new Map<string, { spot: Spot; times: number }>();
    for (const { to } of spots) {
      const name = label(to), was = seen.get(name);
      seen.set(name, was ? { ...was, times: was.times + 1 } : { spot: to, times: 1 });
    }
    return (
      <p className="where">
        {[...seen].map(([name, { spot, times }]) => onShow
          ? <button key={name} type="button" onClick={() => onShow(spot)}>{name}{times > 1 && ` ×${times}`}</button>
          : <span key={name}>{name}{times > 1 && ` ×${times}`}</span>)}
        {spots.every((x) => sections.get(x.to.jump)?.type === "skills") && <em>Only listed. A bullet that uses it says more.</em>}
      </p>
    );
  }

  const row = (t: Term) => (
    <li key={t.key}>
      <div className="skill-name">
        <strong>{t.term}</strong> <span className="muted">{t.group}{t.preferred && has(t) && " · nice to have"}</span>
        {has(t) && where(t)}
      </div>
      {!has(t) && update && data && <button type="button" className="btn mini" aria-expanded={adding === t.key} onClick={() => setAdding(adding === t.key ? null : t.key)} aria-label={`I have this: ${t.term}`}>I have this</button>}
      <More term={t.term} onIgnore={() => ignore(t)} />
      {t.status === "variant" && <p>You wrote <b>{t.wrote}</b>; the post says <b>{t.term}</b>. Use the post's spelling.</p>}
      {t.covered && <p>Any one will do, and you have <b>{t.covered}</b>.</p>}
      {t.status === "hidden" && (
        <p>It's in a bullet you hid{t.entry ? ` under ${t.entry}` : ""}. {onFix && <button type="button" className="link" onClick={() => onFix(t)}>Show that bullet</button>}</p>
      )}
      {adding === t.key && update && data && (
        <Add term={t} data={data} update={update} onAdded={() => { setAdding(null); settle(); }}
          onCancel={(from) => { from.closest("li")?.querySelector<HTMLElement>("[aria-expanded]")?.focus(); setAdding(null); }} />
      )}
    </li>
  );
  /** Missing skills show the post's own words, once for all the skills a sentence names. */
  const quoted = (list: Term[]) => {
    const groups = new Map<string, Term[]>();
    for (const t of list) groups.set(t.sentence, [...(groups.get(t.sentence) ?? []), t]);
    return [...groups].map(([sentence, terms]) => (
      <div key={sentence}>
        {!(terms.length === 1 && sentence.replace(/[\s.•*-]/g, "").toLowerCase() === terms[0].term.replace(/[\s.]/g, "").toLowerCase())
          && <blockquote>“{sentence}”</blockquote>}
        <ul className="check-list skill-rows">{terms.map(row)}</ul>
      </div>
    ));
  };
  const part = (title: string, list: Term[], hint?: string) => list.length > 0 && (
    <section key={title}>
      <h3>{title === "On your page" && <Icon name="check" />}{title} · {list.length} {hint && <span className="muted">{hint}</span>}</h3>
      {list.some(has) ? <ul className="check-list skill-rows">{list.map(row)}</ul> : quoted(list)}
    </section>
  );
  const todo = skills.filter((t) => !has(t));

  return (
    <div className="ats">
      <div className="panel-head">
        <h2 ref={heading} tabIndex={-1}>ATS scan</h2>
        {pasted && !state.editing && <button className="btn mini" onClick={() => onChange({ editing: true })}>Edit job post</button>}
      </div>
      <p className="muted intro">Application systems read the text inside your PDF. This compares that text with the job post.</p>

      {(state.editing || !pasted) && (
        <div className="job">
          <label htmlFor="job-post">Job description or minimum qualifications</label>
          <textarea id="job-post" rows={9} value={state.post} placeholder="Paste it here" onChange={(e) => onChange({ post: e.target.value, editing: true })} />
          <label htmlFor="job-extra">Preferred qualifications <span className="muted">(optional)</span></label>
          <textarea id="job-extra" rows={4} value={state.extra} placeholder="Nice-to-have list, if the post has a separate one" onChange={(e) => onChange({ extra: e.target.value, editing: true })} />
          {pasted && <button className="btn primary" onClick={() => onChange({ editing: false })}>Done, hide the post</button>}
        </div>
      )}

      {!pasted ? <p className="muted">Paste a post to see which of its tools, languages and methods your resume shows.</p>
        : !read ? <p className="muted" role="status">Reading your PDF…</p>
        : all.length === 0 ? <p className="muted" role="status">No tools, languages or methods found in that text.</p>
        : (
          <>
            {main.of > 0 && (
              <div className="score" role="status">
                <p><span><strong>{main.on} of {main.of}</strong> {main.label}</span>{required.of > 0 && nice.of > 0 && <span className="muted">{nice.on} of {nice.of} nice-to-have</span>}</p>
                <progress value={main.on} max={main.of} aria-label={main.label} />
              </div>
            )}
            {skills.length > 0 && todo.length === 0 && <p className="notice ok"><Icon name="check" /> Every skill the post names is on your page.</p>}
            {part("Missing, required", todo.filter((t) => !t.preferred), "add the ones you have")}
            {part("Missing, nice to have", todo.filter((t) => t.preferred))}
            {part("Written differently", skills.filter((t) => t.status === "variant"))}
            {part("On your page", skills.filter((t) => t.status === "found"))}
            {dismissed > 0 && <p className="muted small">{dismissed} removed as not a skill. <button type="button" className="link" onClick={() => onChange({ ignored: [] })}>Bring back</button></p>}
            <p className="muted small">Skills and tools only, matched without AI, so niche ones can be missed. Add only what's true of you.</p>
            {versions && skills.length > 0 && (
              <Ranking versionId={versions.id} name={versions.name} busy={versions.busy} onOpen={versions.onOpen} current={all} job={state} />
            )}
          </>
        )}

      {read && (
        <details className="fold reads" open={problems.length > 0 || !pasted}>
          <summary><Icon name="chevron" /><strong>What a system reads</strong>
            <span className={problems.length ? "verdict warn" : read.data && !blank(read) ? "verdict ok" : "verdict"}>{read.data && !blank(read) && !problems.length && <Icon name="check" />}{verdict(read, problems)}</span></summary>
          <div className="fold-body">
            {problems.length > 0 ? (
              <ul className="check-list">
                {problems.map((p) => (
                  <li key={p.key}>
                    <span>{p.text}</span>
                    {onFix && (p.field || p.entry) && <button className="btn mini" onClick={() => onFix(p)} aria-label={`Fix: ${p.text}`}>Fix</button>}
                  </li>
                ))}
              </ul>
            ) : blank(read) ? <p>There's no text on the page yet.</p> : read.data && <p>Your name, contacts, entries and bullets all come through in the text.</p>}
            <details className="raw" open={state.text} onToggle={(e) => e.currentTarget.open !== state.text && onChange({ text: e.currentTarget.open })}>
              <summary>Show the text</summary>
              <pre tabIndex={0} aria-label="Text inside the PDF">{read.raw}</pre>
            </details>
          </div>
        </details>
      )}
      <button type="button" className="btn next" onClick={onNext}>Next: Check and export <Icon name="chevron" /></button>
    </div>
  );
}

/** The one rarely wanted thing on a skill row, kept out of the way. */
function More({ term, onIgnore }: { term: string; onIgnore: () => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => { if (menu.current) menu.current.open = false; };
    const outside = (e: PointerEvent) => !menu.current?.contains(e.target as Node) && close();
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      menu.current?.querySelector("summary")?.focus();
    };
    addEventListener("pointerdown", outside);
    addEventListener("keydown", escape);
    return () => { removeEventListener("pointerdown", outside); removeEventListener("keydown", escape); };
  }, [open]);
  return (
    <details className="more" ref={menu} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="btn ghost icon-only" aria-label={`More for ${term}`} title="More"><Icon name="more" /></summary>
      <button type="button" className="btn" onClick={onIgnore} aria-label={`${term} is not a skill, remove it`}>Not a skill</button>
    </details>
  );
}

/** Pick which skill (for "this or that") and which row, then add it. */
function Add({ term, data, update, onAdded, onCancel }: { term: Term; data: ResumeData; update: Update; onAdded: () => void; onCancel: (from: HTMLElement) => void }) {
  const rows = rankRows(data.sections.flatMap((s) => (s.type === "skills" ? (s.items as SkillItem[]) : [])), term.group);
  const [skill, setSkill] = useState(term.add[0]);
  const [rowId, setRowId] = useState(rows[0]?.id ?? "");

  function add() {
    const plan = planSkill(data, rowId || null, skill, term.group);
    onAdded();
    if (!plan) return toast(`“${skill}” is already in that row.`);
    update(plan.apply);
    toast(`Added “${skill}” to your skills.`, { undo: () => update(plan.undo) });
  }

  return (
    <div className="add-skill">
      {term.add.length > 1 && (
        <label>Which one<select autoFocus value={skill} onChange={(e) => setSkill(e.target.value)}>{term.add.map((s) => <option key={s}>{s}</option>)}</select></label>
      )}
      {rows.length > 0 ? (
        <label>Add to<select autoFocus={term.add.length === 1} value={rowId} onChange={(e) => setRowId(e.target.value)}>{rows.map((r) => <option key={r.id} value={r.id}>{r.label || r.value.slice(0, 30) || "Unnamed row"}</option>)}</select></label>
      ) : <span className="muted">This starts a “Technical Skills” section.</span>}
      <button type="button" className="btn primary" autoFocus={!rows.length && term.add.length === 1} onClick={add}>Add {skill}</button>
      <button type="button" className="btn ghost" onClick={(e) => onCancel(e.currentTarget)}>Cancel</button>
    </div>
  );
}
