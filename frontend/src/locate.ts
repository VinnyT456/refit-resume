// Click on the page, land where that text is written. No LaTeX positions needed: the words on the
// page are matched against the fields (or code lines) they came from, in printed order.
import type { ResumeData } from "./model";

/** A piece of pdf.js text content. */
export type Run = { str: string; transform: number[]; width: number; height: number };
export type Hit = { run: string; before: string; at: number };
/** Where to go in the forms. `jump` is "details" or a section id. */
export type Spot = { jump: string; item?: string; field?: string; bullet?: string };
export type Target<T> = { text: string; to: T };

/** Letters and digits only, so ligatures, small caps, hyphenation and spacing don't matter. */
const norm = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The text under a point (PDF coordinates), and everything printed before it. */
export function pick(runs: Run[], x: number, y: number, earlier = ""): Hit | null {
  let before = earlier;
  for (const r of runs) {
    const [, , , d, left, base] = r.transform;
    const h = r.height || Math.abs(d);
    if (norm(r.str) && x >= left - 3 && x <= left + r.width + 3 && y >= base - h * 0.35 && y <= base + h)
      return { run: r.str, before, at: Math.min(1, Math.max(0, (x - left) / (r.width || 1))) };
    before += r.str;
  }
  return null;
}

const count = (hay: string, needle: string) => hay.split(needle).length - 1;

export function locate<T>(targets: Target<T>[], { run, before, at }: Hit): T | null {
  const i = which(targets.map((t) => norm(t.text)), run, norm(before), at);
  return i < 0 ? null : targets[i].to;
}

/** `locate` with the texts already normalised, for asking about many runs at once. */
function which(texts: string[], run: string, earlier: string, at: number): number {
  // The whole run; else its parts, nearest to the click first (one run can span several fields).
  const near = (parts: string[]) => {
    let seen = 0;
    return parts
      .map((p) => { const middle = (seen + p.length / 2) / (run.length || 1); seen += p.length + 1; return { p, far: Math.abs(middle - at) }; })
      .sort((a, b) => a.far - b.far)
      .map((x) => x.p);
  };
  for (const piece of [run, ...near(run.split(/[|,:;•]/)), ...near(run.split(/\s+/))]) {
    const needle = norm(piece);
    if (needle.length < 2) continue;
    // Said more than once: the k-th time on the page is the k-th time it was written.
    const hits = texts.flatMap((t, i) => Array<number>(count(t, needle)).fill(i));
    if (hits.length) return hits[Math.min(count(earlier, needle), hits.length - 1)];
  }
  return -1;
}

/** The other way round: which runs on the page print the targets the first of `levels` picks out.
 *  A later level is tried when an earlier one has nothing on the page. */
function seek<T>(targets: Target<T>[], runs: Run[], levels: ((to: T) => boolean)[]): number[] {
  const all = targets.map((t) => norm(t.text));
  const before: string[] = [];
  runs.reduce((seen, r) => (before.push(seen), seen + norm(r.str)), "");
  for (const fits of levels) {
    const texts = all.filter((_, i) => fits(targets[i].to));
    if (!texts.length) continue;
    const prints = (i: number) => {
      const { str } = runs[i];
      // cheap test first, as which() reads every text: the run, or a part of it, must overlap a wanted text
      const parts = [str, ...str.split(/[|,:;•]/)].map(norm);
      if (!parts.some((p) => p.length > 1 && texts.some((t) => t.includes(p) || (t.length > 1 && p.includes(t))
        // edited in the middle since the page was set: the start or the end still agrees
        || (p.length >= 8 && (t.startsWith(p.slice(0, 8)) || t.endsWith(p.slice(-8))))))) return false;
      return [0.5, 0.05, 0.95].some((at) => { const t = which(all, str, before[i], at); return t >= 0 && fits(targets[t].to); });
    };
    const first = runs.findIndex((_, i) => prints(i));
    if (first < 0) continue;
    const found = [first];
    for (let i = first + 1; i < runs.length; i++) {
      if (!norm(runs[i].str)) continue;
      if (!prints(i)) break;
      found.push(i);
    }
    return found;
  }
  return [];
}

/** A form field's place on the page. Falls back to its entry, then its section, for what isn't printed
 *  (a new blank line, a hidden bullet). */
export function printedAt(data: ResumeData, runs: Run[], wanted: Spot): number[] {
  return seek(formTargets(data), runs, [
    (s) => s.jump === wanted.jump && s.item === wanted.item && s.bullet === wanted.bullet && s.field === wanted.field,
    (s) => !!wanted.item && s.jump === wanted.jump && s.item === wanted.item,
    (s) => s.jump === wanted.jump,
  ]);
}

/** A line of LaTeX's place on the page: the line itself, else the nearest one above that prints something. */
export function printedLine(source: string, runs: Run[], line: number): number[] {
  const targets = sourceTargets(source);
  const above = targets.filter((t) => t.to <= line).pop()?.to;
  return above === undefined ? [] : seek(targets, runs, [(to) => to === above]);
}

/** Every printed field, in the order the template prints them. */
export function formTargets(data: ResumeData): Target<Spot>[] {
  const out: Target<Spot>[] = [];
  const add = (text: string | undefined, to: Spot) => text?.trim() && out.push({ text, to });
  const { header } = data;
  const details = (field: string, item?: string): Spot => ({ jump: "details", field, item });
  add(header.name, details("Full name"));
  add(header.phone, details("Phone"));
  add(header.email, details("Email"));
  add(header.location, details("Location"));
  for (const l of header.links) add(l.label || l.url, details(l.label ? "Text shown" : "Web address", l.id));
  for (const s of data.sections) {
    add(s.title, { jump: s.id });
    for (const it of s.items) {
      const spot = (field?: string): Spot => ({ jump: s.id, item: it.id, field });
      const row = it as unknown as Record<string, string>;
      if (s.type === "skills") { add(row.label, spot("Category")); add(row.value, spot("Skills")); continue; }
      if (s.type === "text") { add(row.text, spot("Text")); continue; }
      if (s.type === "custom") {
        const values = (it as unknown as { values: Record<string, string> }).values;
        for (const slot of ["title", "detail", "right", "sub", "subright"])
          for (const f of s.fields) if (f.slot === slot) add(values[f.id], spot(f.label || "Unnamed field"));
      } else {
        const fields = {
          education: [["organization", "School"], ["location", "Location"], ["title", "Degree or program"], ["date", "Dates"]],
          experience: [["title", "Job title"], ["date", "Dates"], ["organization", "Company or organization"], ["location", "Location"]],
          projects: [["name", "Project name"], ["tech", "Tools used"], ["date", "Dates"]],
        }[s.type];
        for (const [key, label] of fields) add(row[key], spot(label));
        // a project with a link and no name prints the link
        if (s.type === "projects" && !row.name) add(row.url, spot("Project link (optional)"));
      }
      if ("bullets" in it && !(s.type === "custom" && s.bullets === false))
        for (const b of it.bullets) if (!b.hidden) add(b.text, { ...spot(), bullet: b.id });
    }
  }
  return out;
}

/** The lines of a .tex file that print something, as the words they print; `to` is the line number. */
export function sourceTargets(source: string): Target<number>[] {
  const lines = source.split("\n");
  const start = lines.findIndex((l) => /^\s*\\begin\{document\}/.test(l)) + 1;
  return lines.slice(start).flatMap((line, i) => {
    const text = line
      .replace(/(^|[^\\])%.*$/, "$1")
      .replace(/\\href\{[^{}]*\}/g, "")
      .replace(/\\(vspace|hspace|begin|end)\*?\{[^{}]*\}/g, "")
      .replace(/\\[a-zA-Z]+\*?/g, " ");
    return norm(text) ? [{ text, to: start + i + 1 }] : [];
  });
}
