import type { Spot } from "./locate";
// Types from CONTRACT.md plus the pure list/placement logic (tested in test/logic.test.ts).
export type Link = { id: string; label: string; url: string };
export type Bullet = { id: string; text: string; hidden?: boolean };
export type Header = { name: string; phone: string; email: string; location: string; links: Link[] };

export type EducationItem = { id: string; organization: string; location: string; title: string; date: string; bullets: Bullet[] };
export type ExperienceItem = { id: string; title: string; date: string; organization: string; location: string; bullets: Bullet[] };
export type ProjectItem = { id: string; name: string; tech: string; date: string; url: string; bullets: Bullet[] };
export type SkillItem = { id: string; label: string; value: string };
export type TextItem = { id: string; text: string };
// A section the user lays out: each field says where on an entry's heading it prints.
export type Slot = "title" | "detail" | "right" | "sub" | "subright" | "link";
export type CustomField = { id: string; label: string; slot: Slot };
export type CustomItem = { id: string; values: Record<string, string>; bullets: Bullet[] };
export type CustomSection = { id: string; title: string; type: "custom"; fields: CustomField[]; bullets?: boolean; items: CustomItem[] };

export type Section =
  | { id: string; title: string; type: "education"; items: EducationItem[] }
  | { id: string; title: string; type: "experience"; items: ExperienceItem[] }
  | { id: string; title: string; type: "projects"; items: ProjectItem[] }
  | { id: string; title: string; type: "skills"; items: SkillItem[] }
  | { id: string; title: string; type: "text"; items: TextItem[] }
  | CustomSection;
export type SectionType = Section["type"];
export type Item = Section["items"][number];

export type ResumeData = { header: Header; sections: Section[] };
export type VersionMeta = { id: string; name: string; mode: "form" | "source"; createdAt: string; updatedAt: string; hasOriginal: boolean };
export type Version = VersionMeta & { data: ResumeData; source: string | null };
export type SnapshotMeta = { id: string; label: string; createdAt: string };
export type SnapshotState = SnapshotMeta & { mode: "form" | "source"; source: string | null; data: ResumeData };

export const uid = () => crypto.randomUUID();

export const blankBullet = (text = ""): Bullet => ({ id: uid(), text });
export const blankLink = (): Link => ({ id: uid(), label: "", url: "" });

export function blankItem(type: SectionType): Item {
  const id = uid();
  switch (type) {
    case "education": return { id, organization: "", location: "", title: "", date: "", bullets: [] };
    case "experience": return { id, title: "", date: "", organization: "", location: "", bullets: [blankBullet()] };
    case "projects": return { id, name: "", tech: "", date: "", url: "", bullets: [blankBullet()] };
    case "skills": return { id, label: "", value: "" };
    case "text": return { id, text: "" };
    case "custom": return { id, values: {}, bullets: [blankBullet()] };
  }
}

export const SECTION_KINDS: Record<SectionType, { title: string; noun: string; hint: string }> = {
  education: { title: "Education", noun: "school", hint: "Schools and degrees" },
  experience: { title: "Experience", noun: "job", hint: "Jobs, internships, volunteering" },
  projects: { title: "Projects", noun: "project", hint: "Things you built or led" },
  skills: { title: "Technical Skills", noun: "skill line", hint: "Grouped lists of skills" },
  text: { title: "Additional", noun: "paragraph", hint: "A summary or other plain paragraphs" },
  custom: { title: "Awards", noun: "entry", hint: "Choose what each entry has and where it goes" },
};

export const SLOTS: Record<Slot, string> = {
  title: "Title (bold, left)", detail: "Beside the title (italic)", right: "Right side", sub: "Second line, left",
  subright: "Second line, right", link: "Web link on the title",
};
const LAYOUTS = {
  "Like Projects": [["Title", "title"], ["Details", "detail"], ["Date", "right"], ["Link", "link"]],
  "Like Experience": [["Role", "title"], ["Dates", "right"], ["Organization", "sub"], ["Location", "subright"]],
  "Name and date": [["Name", "title"], ["Date", "right"]],
  "Bullets only": [],
} satisfies Record<string, [string, Slot][]>;
export type LayoutName = keyof typeof LAYOUTS;
export const LAYOUT_NAMES = Object.keys(LAYOUTS) as LayoutName[];
export const layoutFields = (name: LayoutName): CustomField[] => (LAYOUTS[name] as [string, Slot][]).map(([label, slot]) => ({ id: uid(), label, slot }));

export const blankSection = (type: SectionType): Section =>
  ({ id: uid(), title: SECTION_KINDS[type].title, type, items: [blankItem(type)],
    ...(type === "custom" ? { fields: layoutFields("Like Projects"), bullets: true } : {}) }) as Section;

export function itemName(item: Item, type?: SectionType): string {
  // Education leads with the school, experience with the job title.
  if ("organization" in item) return (type === "education" ? [item.organization, item.title] : [item.title, item.organization]).filter(Boolean).join(", ");
  if ("name" in item) return item.name;
  if ("values" in item) return Object.values(item.values).find((v) => v.trim()) ?? "";
  if ("value" in item) return [item.label, item.value].filter(Boolean).join(": ");
  return unmark(item.text);
}

/** Move one element. Out-of-range moves return the same array. */
export function move<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = list.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Drop `dragId` before or after `overId`. */
export function reorder<T extends { id: string }>(list: T[], dragId: string, overId: string, after: boolean): T[] {
  const from = list.findIndex((x) => x.id === dragId);
  let to = list.findIndex((x) => x.id === overId);
  if (from < 0 || to < 0 || from === to) return list;
  if (after) to += 1;
  if (from < to) to -= 1;
  return move(list, from, to);
}

export type Target =
  | { kind: "header"; field: "name" | "phone" | "email" | "location" }
  | { kind: "link" }
  | { kind: "bullet"; sectionId: string; itemId: string }
  | { kind: "item"; sectionId: string }
  | { kind: "extra" };

export const EXTRA_TITLE = "Additional";
const join = (a: string, b: string) => (a ? `${a} ${b}` : b);

/** Put a piece of unplaced import text somewhere. Returns `data` unchanged if the target no longer exists. */
export function placeText(data: ResumeData, text: string, t: Target): ResumeData {
  const bare = text.replace(/^mailto:/i, "");
  if (t.kind === "header")
    return { ...data, header: { ...data.header, [t.field]: join(data.header[t.field], t.field === "email" ? bare : text) } };
  if (t.kind === "link") {
    const link = { id: uid(), label: bare, url: /^\S+\.\S+$/.test(text) ? text : "" };
    return { ...data, header: { ...data.header, links: [...data.header.links, link] } };
  }
  if (t.kind === "extra") {
    const found = data.sections.find((s) => s.type === "text" && s.title === EXTRA_TITLE);
    if (found) return placeText(data, text, { kind: "item", sectionId: found.id });
    const section: Section = { id: uid(), title: EXTRA_TITLE, type: "text", items: [{ id: uid(), text }] };
    return { ...data, sections: [...data.sections, section] };
  }
  let placed = false;
  const sections = data.sections.map((s): Section => {
    if (s.id !== t.sectionId) return s;
    if (t.kind === "item") {
      placed = true;
      const item = blankItem(s.type) as Record<string, unknown>;
      if (s.type === "custom") {
        if (!s.fields.length) item.bullets = [blankBullet(text)];
        else Object.assign(item, { values: { [s.fields[0].id]: text }, bullets: [] });
      } else {
        item[{ education: "organization", experience: "title", projects: "name", skills: "value", text: "text" }[s.type]] = text;
        if ("bullets" in item) item.bullets = [];
      }
      return { ...s, items: [...s.items, item] } as Section;
    }
    return {
      ...s,
      items: s.items.map((it) => {
        if (it.id !== t.itemId || !("bullets" in it)) return it;
        placed = true;
        return { ...it, bullets: [...it.bullets, blankBullet(text)] };
      }),
    } as Section;
  });
  return placed ? { ...data, sections } : data;
}

export type Check = { key: string; text: string; field?: string; entry?: string; spot?: Spot };

export const badEmail = (v: string) => !!v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

/** A web address needs a dot and an ending: "linkedin.com/in/you", with or without https://. */
export const badUrl = (v: string) => !!v.trim() &&
  !/^(mailto:[^\s@]+@[^\s@]+|tel:\+?[\d().-]+|(https?:\/\/)?[^\s/:?#]+\.[^\s/:?#]{2,}(:\d+)?([/?#]\S*)?)$/i.test(v.trim());

/** What is wrong with a link, or "". Templates ship targets like "linkedin.com/in/..." behind text that looks right. */
export const urlProblem = (v: string) =>
  badUrl(v) ? "doesn't look like a web address"
  : /(\.{3,}|…)(?=[/?#]|$)/.test(v.trim()) ? "is incomplete, so the link won't open" : "";

/** Things that are easy to send by mistake. `field` or `entry` says where to fix it. */
export function checks(data: ResumeData): Check[] {
  const found: Check[] = [];
  for (const [key, field] of [["name", "Full name"], ["email", "Email"], ["phone", "Phone"]] as const)
    if (!data.header[key].trim()) found.push({ key, text: `No ${field.toLowerCase()}`, field });
  const email = data.header.email.trim();
  if (badEmail(email)) found.push({ key: "email", text: `“${email}” doesn't look like an email address`, field: "Email" });
  const link = (key: string, url: string, spot: Spot) => {
    const problem = urlProblem(url);
    if (problem) found.push({ key: `url ${key}`, text: `“${url.trim()}” ${problem}`, spot });
  };
  for (const l of data.header.links) link(l.id, l.url, { jump: "details", item: l.id, field: "Web address" });
  for (const s of data.sections) {
    if (s.type === "projects") for (const p of s.items) link(p.id, p.url, { jump: s.id, item: p.id, field: "Project link (optional)" });
    if (s.type === "custom")
      for (const it of s.items)
        for (const f of s.fields)
          if (f.slot === "link") link(`${it.id} ${f.id}`, it.values[f.id] ?? "", { jump: s.id, item: it.id, field: f.label || "Unnamed field" });
    if (s.type === "skills" || s.type === "text" || s.type === "custom") continue;
    for (const item of s.items) {
      const entry = itemName(item, s.type);
      if (entry && !item.date.trim()) found.push({ key: item.id, text: `No dates for ${entry}`, entry });
    }
  }
  return found;
}

export function bulletCounts(data: ResumeData): { shown: number; hidden: number } {
  const all = data.sections.flatMap((s) => (s.items as Item[]).flatMap((it) => ("bullets" in it ? it.bullets : []))).filter((b) => b.text.trim());
  const hidden = all.filter((b) => b.hidden).length;
  return { shown: all.length - hidden, hidden };
}

export const NAME_TAKEN = "Another version has this name.";
export const nameTaken = (name: string, taken: string[]) => taken.some((n) => n.trim().toLowerCase() === name.trim().toLowerCase());

/** Nothing on the page: not worth sending to anyone. */
export const NOTHING_TO_EXPORT = "Nothing to export yet. Add your name or an entry first.";
export const isBlank = (data: ResumeData) => !plainText(data).trim();

/** `base`, numbered if another version already has that name. */
export function freeName(base: string, taken: string[]): string {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()));
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  return name;
}

/** Text without the stars that mark bold and italic. Same rule as the typesetter (backend latex.py). */
export const unmark = (s: string) => s.replace(/(?<![\w*])(\*{1,3})(?=[^\s*])(.+?)(?<=[^\s*])\1(?![\w*])/g, "$2");

/** A line of the page, with the section and (for jobs, schools, projects and the like) the entry it sits under. */
export type PageLine = { text: string; section?: string; entry?: { id: string; type: SectionType; name: string; short: string } };

/** The page in page order, without hidden bullets. */
export function pageLines({ header, sections }: ResumeData): PageLine[] {
  const line = (...parts: string[]) => parts.map((p) => p.trim()).filter(Boolean).join(" | ");
  const out: PageLine[] = [{ text: header.name.trim() }, { text: line(header.phone, header.email, header.location, ...header.links.map((l) => l.url || l.label)) }];
  for (const s of sections) {
    const section = s.title.trim().toUpperCase();
    const body: PageLine[] = [];
    for (const it of s.items as Item[]) {
      const name = itemName(it, s.type);
      const short = "organization" in it ? (s.type === "education" ? it.organization : it.title) || name : name;
      const dated = "values" in it || "date" in it;
      const add = (text: string) => body.push({ text, section, entry: dated ? { id: it.id, type: s.type, name, short } : undefined });
      const bullets = (list: Bullet[]) => list.filter((b) => !b.hidden && b.text.trim()).forEach((b) => add(`- ${unmark(b.text).trim()}`));
      if (s.type === "custom" && "values" in it) {
        add(line(...s.fields.map((f) => it.values[f.id] ?? "")));
        if (s.bullets !== false) bullets(it.bullets);
      } else if ("value" in it) add([it.label, it.value].map((p) => p.trim()).filter(Boolean).join(": "));
      else if (!("bullets" in it)) add(unmark(it.text).trim());
      else if ("date" in it) {
        add(line(name, "tech" in it ? it.tech : "", "location" in it ? it.location : "", it.date));
        bullets(it.bullets);
      }
    }
    if (body.some((l) => l.text)) out.push({ text: "" }, { text: section, section }, ...body.filter((l) => l.text));
  }
  return out;
}

/** The page as text. */
export function plainText(data: ResumeData): string {
  return pageLines(data).map((l) => l.text).filter((l, i) => l || i > 1).join("\n").trim() + "\n";
}

/**
 * Turns bold (2) or italic (1) on or off for the words at `from`–`to`, as the stars the typesetter reads.
 * Null if there is no word there, or if the stars would end up printed.
 */
export function toggleMark(text: string, from: number, to: number, bit: 1 | 2): { text: string; from: number; to: number } | null {
  const word = /[\p{L}\p{N}_]/u;
  while (from < to && /\s/.test(text[from])) from++;
  while (to > from && /\s/.test(text[to - 1])) to--;
  while (from > 0 && word.test(text[from - 1])) from--;
  while (to < text.length && word.test(text[to])) to++;
  if (from === to) return null;
  const marked = [...text.matchAll(/(?<![\w*])(\*{1,3})(?=[^\s*])(.+?)(?<=[^\s*])\1(?![\w*])/g)]
    .map((m) => ({ start: m.index, end: m.index + m[0].length, stars: m[1].length, inner: m[2] }))
    .filter((m) => m.start < to && m.end > from);
  let start = from, end = to, inner = text.slice(from, to), stars: number = bit;
  if (marked.length === 1 && marked[0].start <= from && marked[0].end >= to) {
    // Inside a marked run: the whole run changes.
    ({ start, end, inner } = marked[0]);
    stars = marked[0].stars ^ bit;
  } else if (marked.length) {
    start = Math.min(from, ...marked.map((m) => m.start));
    end = Math.max(to, ...marked.map((m) => m.end));
    inner = unmark(text.slice(start, end));
  }
  const after = text.slice(0, start) + "*".repeat(stars) + inner + "*".repeat(stars) + text.slice(end);
  if (unmark(after) !== unmark(text)) return null;
  return { text: after, from: start + stars, to: start + stars + inner.length };
}
