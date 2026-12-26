// Pure checks on a resume and its printed page (tested in test/logic.test.ts).
import type { Spot } from "./locate.ts";
import { itemName, pageLines, type PageLine, uid, unmark, type Bullet, type Item, type ResumeData, type Section, type SectionType } from "./model.ts";

export type PrintedLine = { page: number; text: string };

const sectionsOf = (d: ResumeData) => d.sections.map((s) => ({ type: s.type, id: s.id, items: s.items as Item[] }));
const bulletsOf = (item: Item): Bullet[] => ("bullets" in item ? item.bullets : []);

// ---------------------------------------------------------------- the printed page

export const linesOver = (lines: PrintedLine[]) => lines.filter((l) => l.page > 1 && /[\p{L}\p{N}]/u.test(l.text)).length; // not a bullet dot alone

// Letters and digits only, so ligatures, curly quotes, dashes and hyphenation don't matter.
const letters = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export type Printed = { bullet: Bullet; entry: string; lines: number; lastWords: string[]; page: number; spot: Spot };

/** Where each printed bullet fell on the page. A bullet that can't be found is left out rather than guessed. */
export function printedBullets(data: ResumeData, lines: PrintedLine[]): Printed[] {
  const ends: number[] = [];
  let all = "";
  for (const line of lines) ends.push((all += letters(line.text)).length);
  const found: Printed[] = [];
  let from = 0;
  for (const s of sectionsOf(data))
    for (const item of s.items)
      for (const bullet of bulletsOf(item)) {
        const want = letters(unmark(bullet.text));
        if (bullet.hidden || !want) continue;
        const at = all.indexOf(want, from);
        if (at < 0) continue;
        from = at + want.length;
        const first = ends.findIndex((end) => end > at);
        const last = ends.findIndex((end) => end >= from);
        found.push({
          bullet, entry: itemName(item, s.type), lines: last - first + 1,
          page: lines[last].page, spot: { jump: s.id, item: item.id, bullet: bullet.id },
          lastWords: lines[last].text.split(/\s+/).filter((w) => letters(w)),
        });
      }
  return found;
}

/** The bullets to trim from: those running past page one, else (only other text does) the last one printed. */
export function trimSpots(printed: Printed[]): Spot[] {
  const past = printed.filter((p) => p.page > 1);
  return (past.length ? past : printed.slice(-1)).map((p) => p.spot);
}

// ---------------------------------------------------------------- writing

export type Suggestion = {
  key: string; text: string; entry?: string; bulletId?: string;
  /** Where exactly, by id: two entries may share a name. */
  spot?: Spot;
  /** For a note about several places, each with its own way there. */
  each?: { key: string; text: string; spot: Spot }[];
};

// May, June and July are never shortened, so they say nothing about the style.
const DATE_STYLES: [string, RegExp][] = [
  ["full", /\b(January|February|March|April|August|September|October|November|December)\.? ?\d{4}/i],
  ["short", /\b(Jan|Feb|Mar|Apr|Aug|Sept?|Oct|Nov|Dec)\.? ?\d{4}/i],
  ["numbers", /\b\d{1,2}\/\d{4}\b/],
];
const quote = (s: string) => `“${s.length > 48 ? `${s.slice(0, 47).trimEnd()}…` : s}”`;

export function writingChecks(data: ResumeData, printed: Printed[]): Suggestion[] {
  const out: Suggestion[] = [];
  for (const p of printed) {
    const at = { entry: p.entry, bulletId: p.bullet.id, spot: p.spot };
    const name = quote(unmark(p.bullet.text).trim());
    if (p.lines === 2 && p.lastWords.length <= 2)
      out.push({ key: `short-${p.bullet.id}`, text: `${name} spills onto a second line for just “${p.lastWords.join(" ")}”`, ...at });
    if (p.lines >= 3) out.push({ key: `long-${p.bullet.id}`, text: `${name} runs to ${p.lines} lines`, ...at });
  }

  const starts = new Map<string, { word: string; each: NonNullable<Suggestion["each"]> }>();
  const styles = new Map<string, { seen: string; times: number; spot: Spot }>();
  for (const s of sectionsOf(data))
    for (const item of s.items) {
      const date = "date" in item ? item.date : "";
      for (const [style, pattern] of DATE_STYLES) {
        const seen = date.match(pattern)?.[0];
        if (!seen) continue;
        const was = styles.get(style);
        if (was) was.times++;
        else styles.set(style, { seen, times: 1, spot: { jump: s.id, item: item.id, field: "Dates" } });
      }
      for (const b of bulletsOf(item)) {
        const word = unmark(b.text).trim().match(/^\p{L}{3,}/u)?.[0];
        if (b.hidden || !word) continue;
        const key = word.toLowerCase();
        const start = starts.get(key) ?? { word, each: [] };
        start.each.push({ key: b.id, text: quote(unmark(b.text).trim()), spot: { jump: s.id, item: item.id, bullet: b.id } });
        starts.set(key, start);
      }
    }
  for (const [key, { word, each }] of starts)
    if (each.length >= 3) out.push({ key: `verb-${key}`, text: `${each.length} bullets start with “${word}”`, each });
  if (styles.size > 1) {
    const found = [...styles.values()];
    const odd = found.reduce((a, b) => (b.times <= a.times ? b : a));
    out.push({ key: "dates", text: `Dates are written in different ways: ${found.map((v) => `“${v.seen}”`).join(" and ")}`, spot: odd.spot });
  }
  return out;
}

// ---------------------------------------------------------------- compare

/** Longest common subsequence, as a list of kept (0), only in a (-1) and only in b (1). */
export function diff(a: string[], b: string[]): { side: -1 | 0 | 1; text: string }[] {
  const size = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      size[i][j] = a[i] === b[j] ? size[i + 1][j + 1] + 1 : Math.max(size[i + 1][j], size[i][j + 1]);
  const out: { side: -1 | 0 | 1; text: string }[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && a[i] === b[j]) { out.push({ side: 0, text: a[i] }); i++; j++; }
    else if (j >= b.length || (i < a.length && size[i + 1][j] >= size[i][j + 1])) out.push({ side: -1, text: a[i++] });
    else out.push({ side: 1, text: b[j++] });
  }
  return out;
}

export type Difference = { heading: string; entry?: string; short?: string; here: string[]; there: string[] };

/** What differs on the two pages, grouped by heading and by the job, school or project it falls under. */
export function compare(here: ResumeData, there: ResumeData): Difference[] {
  const lines = (d: ResumeData) => pageLines(d).filter((l) => l.text);
  const a = lines(here), b = lines(there);
  const ids = new Set(a.map((l) => l.entry?.id));
  const shared = new Set(b.map((l) => l.entry?.id).filter((id) => id && ids.has(id)));
  // The same entry is matched by id, or else by name, so a line never pairs up with another job's.
  const keys = (list: PageLine[]) => {
    const seen = new Map<string, string[]>();
    return list.map(({ entry }) => {
      if (!entry) return "";
      if (shared.has(entry.id)) return entry.id;
      const name = `${entry.type} ${entry.name}`;
      const same = seen.get(name) ?? [];
      if (!same.includes(entry.id)) seen.set(name, [...same, entry.id]);
      return `${name} ${seen.get(name)!.indexOf(entry.id)}`;
    });
  };
  const ka = keys(a), kb = keys(b);
  const groups = new Map<string, Difference>();
  let i = 0, j = 0;
  for (const { side } of diff(a.map((l, n) => `${ka[n]}\u0000${l.text}`), b.map((l, n) => `${kb[n]}\u0000${l.text}`))) {
    if (!side) { i++; j++; continue; }
    const line = side < 0 ? a[i] : b[j];
    const key = (side < 0 ? ka[i++] : kb[j++]) || line.section || "";
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { heading: line.section ?? "DETAILS", entry: line.entry?.name, short: line.entry?.short, here: [], there: [] }));
    (side < 0 ? group.here : group.there).push(line.text);
  }
  return [...groups.values()];
}

/** For each line, the one on the other side that shares the most words with it, if any shares enough to compare. */
export function partners(here: string[], there: string[]): [here: (string | undefined)[], there: (string | undefined)[]] {
  const words = (s: string) => new Set(s.split(" ").filter((w) => w !== "-"));
  const scored = here.flatMap((h, i) => there.map((t, j) => {
    const x = words(h), y = words(t);
    return { i, j, score: [...x].filter((w) => y.has(w)).length / Math.max(x.size, y.size, 1) };
  })).filter((p) => p.score >= 0.3).sort((p, q) => q.score - p.score);
  const mine: (string | undefined)[] = here.map(() => undefined), theirs: (string | undefined)[] = there.map(() => undefined);
  for (const { i, j } of scored) if (mine[i] === undefined && theirs[j] === undefined) { mine[i] = there[j]; theirs[j] = here[i]; }
  return [mine, theirs];
}

type State = { mode: "form" | "source"; source: string | null; data: ResumeData };

/** One line on what `now` did to `older`, for the history list. */
export function changed(older: State, now: State): string {
  const count = (n: number, what: string) => (n ? `${n} ${what}` : "");
  if (older.mode !== now.mode) return now.mode === "source" ? "Switched to LaTeX" : "Switched to the form";
  if (now.mode === "source") {
    const sides = diff((older.source ?? "").split("\n"), (now.source ?? "").split("\n"));
    const n = Math.max(sides.filter((l) => l.side < 0).length, sides.filter((l) => l.side > 0).length);
    return n ? `LaTeX: ${n} ${n === 1 ? "line" : "lines"} changed` : "No text changes";
  }
  const groups = compare(older.data, now.data);
  if (!groups.length) {
    // The pages read the same, but the stars for bold and italic may not.
    const stars = (d: ResumeData) => d.sections.flatMap((s) => (s.items as Item[]).flatMap((i) => ("bullets" in i ? i.bullets.map((b) => b.text) : "text" in i ? [i.text] : [])))
      .filter((t) => t.includes("*")).join("\n");
    return stars(older.data) === stars(now.data) ? "No text changes" : "Bold or italic changed";
  }
  const titles = new Map([...older.data.sections, ...now.data.sections].map((s) => [s.title.trim().toUpperCase(), s.title.trim()]));
  const names = [...new Set(groups.map((g) => g.heading))];
  const name = (heading: string) => titles.get(heading) ?? "Details";
  const all = (side: "here" | "there") => JSON.stringify(groups.flatMap((g) => g[side]).sort());
  if (all("here") === all("there")) return `Reordered ${names.slice(0, 2).map(name).join(" and ")}`;
  const parts = names.map((heading) => {
    const mine = groups.filter((g) => g.heading === heading);
    let edited = 0, added = 0, removed = 0;
    for (const g of mine) {
      const gone = g.here.filter((l) => l !== heading).length, came = g.there.filter((l) => l !== heading).length;
      const both = Math.min(gone, came);
      edited += both;
      added += came - both;
      removed += gone - both;
    }
    // One job, school or project: name it, which says more than the section does.
    const [only] = mine.length === 1 && mine[0].short ? mine : [];
    if (only) {
      const lines = [...only.here, ...only.there];
      if (lines.every((l) => l.startsWith("- "))) {
        const n = [edited, added, removed].find(Boolean)!;
        const [first, ...rest] = [[edited, "changed"], [added, "added"], [removed, "removed"]].filter(([count]) => count);
        return `${[`${first[0]} ${n === 1 ? "bullet" : "bullets"} ${first[1]}`, ...rest.map(([c, w]) => `${c} ${w}`)].join(", ")} in ${only.short}`;
      }
      const header = (side: string[]) => side.some((l) => !l.startsWith("- "));
      if (!only.here.length && header(only.there)) return `Added ${only.short}`;
      if (!only.there.length && header(only.here)) return `Removed ${only.short}`;
    }
    const what = [count(edited, "changed"), count(added, "added"), count(removed, "removed")].filter(Boolean).join(", ");
    return only ? `${what} in ${only.short}` : `${name(heading)}: ${what || "heading changed"}`;
  });
  return [...parts.slice(0, 2), ...(parts.length > 2 ? [`+${parts.length - 2} more`] : [])].join(" · ");
}

// ---------------------------------------------------------------- borrow from another version

/** Take back what was borrowed, but only what is still as it arrived. A changed entry keeps all its bullets. */
export function unborrow(now: ResumeData, arrived: ResumeData, added: string[], want: Want): ResumeData {
  const all = (d: ResumeData) => sectionsOf(d).flatMap((s) => s.items.flatMap((i) => [i, ...bulletsOf(i)]));
  const was = new Map(all(arrived).filter((x) => added.includes(x.id)).map((x) => [x.id, JSON.stringify(x)]));
  const gone = (x: { id: string }) => was.get(x.id) === JSON.stringify(x);
  const sections = now.sections.map((s) => {
    const items = s.items as Item[];
    return {
      ...s,
      items: want.itemId
        ? items.map((i) => ("bullets" in i ? { ...i, bullets: i.bullets.filter((b) => !gone(b)) } : i))
        : items.filter((i) => !gone(i)),
    } as Section;
  });
  return { ...now, sections };
}

export type Library = { id: string; name: string; mode: string; data: ResumeData }[];
/** `sectionId` for a whole entry, `itemId` for bullets under one. */
export type Want = { type: SectionType; sectionId?: string; itemId?: string };
export type Borrowable = { key: string; from: string; label: string; detail: string; value: Bullet | Item };

const same = (s: string) => unmark(s).trim().toLowerCase();

/** Entries (or, with `itemId`, bullets) that other versions have and this one doesn't. */
export function borrowable(here: ResumeData, library: Library, want: Want, selfId: string): Borrowable[] {
  // Sections the user laid out differ from each other, so only the same one (copies share ids) lends to it.
  const own = want.type === "custom" ? sectionsOf(here).find((s) => s.id === want.sectionId || s.items.some((i) => i.id === want.itemId))?.id : undefined;
  const fits = (s: { type: SectionType; id: string }) => s.type === want.type && (!own || s.id === own);
  const mine = sectionsOf(here).filter(fits).flatMap((s) => s.items);
  const myBullets = mine.flatMap(bulletsOf);
  const seen = new Set([
    ...(want.itemId ? myBullets.flatMap((b) => [b.id, same(b.text)]) : mine.flatMap((i) => [i.id, same(itemName(i, want.type))])),
  ]);
  const found: (Borrowable & { rank: number })[] = [];
  for (const v of library) {
    if (v.id === selfId || v.mode !== "form") continue;
    for (const s of sectionsOf(v.data)) {
      if (!fits(s)) continue;
      for (const item of s.items) {
        const name = itemName(item, s.type);
        const candidates: (Bullet | Item)[] = want.itemId ? bulletsOf(item) : [item];
        for (const value of candidates) {
          const text = want.itemId ? (value as Bullet).text : name;
          if (!text.trim() || seen.has(value.id) || seen.has(same(text))) continue;
          seen.add(value.id).add(same(text));
          const count = bulletsOf(value as Item).length;
          found.push({
            key: `${v.id}-${value.id}`, from: v.name, value, label: unmark(text),
            detail: want.itemId ? name : count ? `${count} bullet${count === 1 ? "" : "s"}` : "",
            rank: item.id === want.itemId ? 0 : 1,
          });
        }
      }
    }
  }
  return found.sort((a, b) => a.rank - b.rank);
}

/** Put them in. Ids are kept, so later shared updates still match, unless this version already uses one. */
export function borrow(data: ResumeData, want: Want, picked: (Bullet | Item)[]): { data: ResumeData; added: string[] } {
  const used = new Set(sectionsOf(data).flatMap((s) => s.items.flatMap((i) => [i.id, ...bulletsOf(i).map((b) => b.id)])));
  const added: string[] = [];
  const take = <T extends { id: string }>(x: T): T => {
    const id = used.has(x.id) ? uid() : x.id;
    used.add(id);
    added.push(id);
    return { ...x, id };
  };
  const bullet = (b: Bullet): Bullet => take({ id: b.id, text: b.text });
  const values = picked.map((v) =>
    want.itemId ? bullet(v as Bullet) : "bullets" in v ? take({ ...v, bullets: v.bullets.map(bullet) }) : take(v as Item));
  const sections = data.sections.map((s) => {
    const items = s.items as Item[];
    if (want.itemId ? !items.some((i) => i.id === want.itemId) : s.id !== want.sectionId) return s;
    return {
      ...s,
      items: want.itemId
        ? items.map((i) => (i.id === want.itemId && "bullets" in i ? { ...i, bullets: [...i.bullets, ...(values as Bullet[])] } : i))
        : [...items, ...(values as Item[])],
    } as Section;
  });
  return { data: { ...data, sections }, added };
}
