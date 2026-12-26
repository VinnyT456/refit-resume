// What a system reading the PDF's text would get, and how that compares with a job post (tested in test/logic.test.ts).
import { printedBullets, type PrintedLine } from "./analyze.ts";
import { GROUPS } from "./skills.ts";
import { formTargets } from "./locate.ts";
import { blankSection, itemName, unmark, type Item, type ResumeData, type Section, type SkillItem } from "./model.ts";

export type Problem = { key: string; text: string; field?: string; entry?: string; bulletId?: string };

// ---------------------------------------------------------------- readback

// Typesetting turns -- into a dash and straight quotes into curly ones; neither is a fault.
const read = (s: string) =>
  s.normalize("NFKC").replace(/[\u2010-\u2015\u2212]|-{2,3}/g, "-").replace(/``|''|[\u201C\u201D]/g, '"').replace(/[\u2018\u2019`]/g, "'")
    .replace(/\s+/g, " ").trim().toLowerCase();

const HEADINGS: Partial<Record<string, RegExp>> = {
  education: /educat|academic|training/i,
  experience: /experience|employment|work|career|professional|background|internship|leadership|volunteer|research|activit/i,
  projects: /project|portfolio/i,
  skills: /skill|technolog|competenc|tools|language|proficienc|certif/i,
};
const SUGGEST: Partial<Record<string, string>> = { education: "Education", experience: "Experience", projects: "Projects", skills: "Technical Skills" };
// Words a list after "experience with" may hold that name no skill.
const NOT_SKILL = new Set("a an the our your we you other similar strong modern various related equivalent bachelor bachelor's master master's degree computer science engineering communication teamwork leadership monday friday english spanish texas california york remote hybrid university college company team teams product products business customers".split(" "));
const address = (url: string) => url.replace(/^(mailto:|tel:)|^https?:\/\/(www\.)?|^www\.|\/+$/gi, "");

/** Only what did not come through. Blank fields are reported elsewhere. */
export function readback(data: ResumeData, raw: string, lines: PrintedLine[]): Problem[] {
  const out: Problem[] = [];
  // A hyphen at a line end is either part of the word or added to break it: accept both.
  const pages = [raw.replace(/-\n/g, "-"), raw.replace(/-\n/g, "")].map(read);
  const lost = (value: string) => {
    const want = read(unmark(value));
    return !!want && !pages.some((p) => p.includes(want));
  };

  if (/[\uFFFD\uE000-\uF8FF]|\(cid:\d+\)/.test(raw)) out.push({ key: "chars", text: "Some characters are stored as unreadable symbols. Retype anything pasted from elsewhere." });
  for (const [field, label] of [["name", "Full name"], ["email", "Email"], ["phone", "Phone"]] as const)
    if (lost(data.header[field])) out.push({ key: field, text: `Your ${label.toLowerCase()} isn't in the PDF's text as you typed it`, field: label });
  for (const link of data.header.links) {
    const url = address(link.url.trim());
    const spelledOut = /\S\.\p{L}{2,}|@/u.test(link.label); // a label that is an address will be read as one
    if (url && link.label.trim() && !spelledOut && !pages.some((p) => p.includes(read(url))))
      out.push({ key: link.id, text: `The “${link.label.trim()}” link shows only that label, so its address isn't in the text. Use the address as the label.` });
  }

  for (const section of data.sections) {
    const items = section.items as Item[];
    if (!items.some((i) => itemName(i, section.type).trim())) continue;
    const standard = HEADINGS[section.type];
    if (standard && !standard.test(section.title))
      out.push({ key: `head-${section.id}`, text: `The heading “${section.title}” is unusual; a system may not know what's under it. Try “${SUGGEST[section.type]}”.` });
    for (const item of items) {
      const fields = "organization" in item ? [item.title, item.organization, item.date] : "name" in item ? [item.name, item.date]
        : section.type === "custom" && "values" in item ? section.fields.filter((f) => f.slot !== "link").map((f) => item.values[f.id] ?? "") : [];
      const gone = fields.filter(lost);
      if (gone.length) out.push({ key: item.id, text: `“${gone[0]}” isn't in the PDF's text as you typed it`, entry: itemName(item, section.type) });
    }
  }

  const found = new Set(printedBullets(data, lines).map((p) => p.bullet.id));
  for (const section of data.sections)
    for (const item of section.type === "custom" && section.bullets === false ? [] : (section.items as Item[]))
      for (const b of "bullets" in item ? item.bullets : [])
        if (!b.hidden && /[\p{L}\p{N}]/u.test(b.text) && !found.has(b.id))
          out.push({ key: b.id, text: `A bullet under ${itemName(item, section.type) || "an entry"} didn't come through whole or in order`, entry: itemName(item, section.type), bulletId: b.id });
  return out;
}

// ---------------------------------------------------------------- job post
// Skills only: tools, languages, methods. Teamwork, degrees, pay and work permits are never listed.

type Skill = { name: string; group: string; strict: Set<string>; exact: Map<string, string> };
const SKILLS = new Map<string, Skill>(); // lower-cased spelling -> the skill it names
for (const [group, list] of Object.entries(GROUPS))
  for (const entry of list.split("|")) {
    const spellings = entry.split("=");
    const skill: Skill = { name: spellings[0].replace(/^[~!]/, ""), group, strict: new Set(), exact: new Map() };
    for (const s of spellings) {
      const word = s.replace(/^[~!]/, "");
      const key = keyOf(word);
      SKILLS.set(key, skill);
      if (s.startsWith("~")) skill.strict.add(key);
      if (s.startsWith("!")) skill.exact.set(key, word);
    }
  }
function keyOf(s: string) { return s.toLowerCase().replace(/(?<=\p{L})-(?=\p{L})/gu, " "); }

const words = (text: string): string[] =>
  (text.match(/(?<![\p{L}\p{N}])\.?[\p{L}\p{N}][\p{L}\p{N}+#./&'’-]*/gu) ?? [])
    .map((w) => w.replace(/[./&'’-]+$/, ""))
    // Python/Java is two; CI/CD, PL/SQL, A/B and TCP/IP are one
    .flatMap((w) => (w.includes("/") && !SKILLS.has(keyOf(w)) ? w.split("/") : [w]))
    .flatMap((w) => (/-(based|driven|native|focused|related|like|level)$/i.test(w) ? [w.slice(0, w.lastIndexOf("-"))] : [w]));

export type Found = { skill: Skill | null; written: string; key: string; at: number };

// A pasted list's marker: left on, "- React" reads as a sentence's first word rather than a list item.
const MARKER = /^[\s•·▪◦‣●*–—-]+/;

/** The skills named in one stretch of text, longest name first. */
function scan(text: string): { all: string[]; found: Found[] } {
  text = text.replace(MARKER, "");
  const all = words(text);
  const found: Found[] = [];
  for (let i = 0; i < all.length; i++) {
    for (let n = Math.min(4, all.length - i); n > 0; n--) {
      const written = all.slice(i, i + n).join(" ");
      let key = keyOf(written);
      if (!SKILLS.has(key) && key.endsWith("s") && SKILLS.has(key.slice(0, -1))) key = key.slice(0, -1);
      const skill = SKILLS.get(key);
      if (!skill || (skill.strict.has(key) && !named(all, i, text))) continue;
      const spelled = skill.exact.get(key);
      if (spelled && written !== spelled && written !== `${spelled}s`) continue;
      found.push({ skill, written, key, at: i });
      i += n - 1;
      break;
    }
  }
  return { all, found };
}

/** Is an everyday word (Go, React, Excel…) being used as a tool's name here? */
function named(all: string[], i: number, text: string): boolean {
  const w = all[i];
  if (!/^\p{Lu}/u.test(w)) return false;
  if (/^(above|the|to|beyond|ahead|get|further)$/i.test(all[i + 1] ?? "")) return false; // "Go above and beyond"
  if (/^(R&D|C-)/.test(w)) return false;
  // in a list, alone, after "in/with/using", or anywhere but the first word of a sentence
  const listed = new RegExp(`(^|[,/(:•|]|\\b(and|or)\\b)\\s*${w}\\s*($|[,/).;|]|\\b(and|or)\\b)`).test(text);
  return listed || i > 0 || all.length <= 2;
}

// Shapes only a technology has: Node.js, C++, gRPC, OAuth2, iOS, .NET.
const TECH_SHAPE = /^\.?\p{L}[\p{L}\p{N}]*(\+\+|#)$|\p{L}\.(js|py|io|ai|net)$|^\p{Ll}+\p{Lu}|^\p{Lu}\p{Ll}+\p{Lu}[\p{L}\p{N}]*$/u;
const NOT_TECH = /^(PhD|BSc|MSc|BEng|MEng|McKinsey|LinkedIn|YouTube|PayPal|eBay|iPhone|iPad|macOS|GenZ|COVID|e\.g|i\.e)$/i;
// A list that follows these is a list of skills, so unfamiliar names in it count too.
const LEAD = /\b(experience (with|in|using)|proficien(t|cy) (with|in)|familiar(ity)? (with)?|knowledge of|skilled in|expertise (with|in)|such as|tools?( like)?|technologies|tech stack|our stack|frameworks?|languages|databases|platforms?)\b\s*:?/i;

// Only pay, benefits, work permit and equal-opportunity wording: "insurance claims" can be the job itself.
const BOILERPLATE = /equal (employment )?opportunity|without regard to|veteran|\bEOE\b|reasonable accommodation|salary|compensation (range|package)|pay range|\$\s?[\d,.]+k?\s?(-|–|to)\s?\$|401\s?\(?k|(health|dental|vision|medical)[^.]{0,40}insurance|paid time off|parental leave|background check|visa|sponsorship|authori[sz]ed to work|work authori[sz]ation|citizen(ship)?\b|security clearance/i;
const PREFERRED = /nice[- ]to[- ]have|preferred|bonus|a plus\b|desired|ideally/i;
// A heading is the whole line, so a short requirement is never mistaken for one.
const HEADING = /^\W*((job |key |minimum |basic |preferred |desired |required |nice[- ]to[- ]have )?(requirements?|qualifications?|responsibilities|skills( (and|&) experience)?|duties)|must[- ]haves?|nice[- ]to[- ]haves?|bonus( points)?|preferred|what you('ll| will) (do|bring|need)|what we('re| are) looking for|you (have|will)|your (role|responsibilities)|about you|who you are|what you('ll| will) be doing|(about )?the (role|job)|(tech |our |the )?(tech )?stack)\s*:?\s*$/i;
const ASIDE = /^\W*(about( us| the company| (?!the\b)[\w.&]+)?|who we are|our (company|story|mission|values|benefits)|benefits|what we offer|perks( (and|&) benefits)?|compensation( (and|&) benefits)?|why( join)?( [\w.&]+)?|eeo statement)\s*:?\s*$/i; // sections that ask for nothing
// Any other short title-like line ends a section that asks for nothing.
const TITLE = /^(\p{Lu}[^.,!?;]{0,50}:|(Your|What|Who|How|You)\b[^.,!?;]{0,40})$/u;
const straight = (s: string) => s.replace(/[\u2018\u2019]/g, "'").trim();

/** The runs joined by "or": the two around it, and more of the same kind listed before them. */
function alternatives(sentence: string): Found[][] {
  const out: Found[][] = [];
  for (const or of sentence.matchAll(/\bor\b/gi)) {
    const before = sentence.slice(0, or.index).split(",").filter((x) => x.trim());
    const after = sentence.slice(or.index + 2).split(/,|;|\(|\band\b|\bor\b|\.\s/)[0];
    const right = scan(after).found[0];
    if (!right || right.at > 1) continue;
    const run: Found[] = [];
    for (let k = before.length - 1; k >= 0; k--) {
      const { all, found } = scan(before[k]);
      const last = found[found.length - 1];
      if (!last || last.at + last.written.split(" ").length < all.length) break; // it must end the piece
      if (run.length && (last.skill!.group !== run[0].skill!.group || /\band\b/.test(before[k]))) break;
      run.unshift(last);
      if (found.length > 1 || last.at > 0) break; // the start of the list
    }
    if (run.length) out.push([...run, right]);
  }
  return out;
}

export type Term = {
  term: string; group: string; status: "found" | "variant" | "hidden" | "missing"; preferred: boolean;
  wrote?: string; entry?: string; bulletId?: string;
  /** Asked as "this or that": the one of them you have. */
  covered?: string;
  /** Stays the same however the term is shown, for remembering what was dismissed. */
  key: string;
  /** Where the post asks for it. */
  sentence: string;
  /** What "I have this" may add to the skills list. */
  add: string[];
  /** What to look for to see where the page shows it. */
  names: string[];
};

const same = (a: string, b: string) => keyOf(a).replace(/s$/, "") === keyOf(b).replace(/s$/, "");
/** The standard name, unless the post writes it some other way than case or a plural. */
const spelling = (name: string, written: string) => (same(name, written) ? name : written);

function onPage(text: string) {
  const known = new Map<string, string>(); // skill or word -> how it was written
  const { all, found } = scan(text.replace(/-\n/g, "-").replace(/\n/g, ", ")); // a new line starts a new item
  const flat = scan(text.replace(/-\n/g, "-").replace(/\n/g, " ")); // ...but a name may wrap
  const mended = /-\n/.test(text) ? scan(text.replace(/-\n/g, "").replace(/\n/g, " ")).found : []; // ...or be hyphenated
  for (const f of [...found, ...flat.found, ...mended]) if (!known.has(f.skill!.name)) known.set(f.skill!.name, f.written);
  for (const w of all) if (!known.has(keyOf(w))) known.set(keyOf(w), w);
  const run = ` ${keyOf(flat.all.join(" "))} `; // for names of several words the list doesn't know
  return { get: (key: string) => known.get(key) ?? (key.includes(" ") && run.includes(` ${key} `) ? key : undefined) };
}

/** Reads one piece of the resume once, then answers whether it names a skill. */
export function mentioner(text: string): (name: string) => boolean {
  const page = onPage(unmark(text));
  return (name) => page.get(SKILLS.get(keyOf(name))?.name ?? keyOf(name)) !== undefined;
}

// `options`: "Java, Python or C++" is one requirement that any of them meets.
export type Want = { name: string; group: string; key: string; written: string; preferred: boolean; options?: string[]; add: string[]; sentence: string };

// Words that say what kind of job it is. In a title, or before "engineer", they name the role, not something to have.
const KIND = new Set(["Frontend", "Backend", "Full Stack", "DevOps", "SRE", "QA", "UI", "UX", "Web Development", "Mobile Development", "Game Development"]);
const ROLE = /\b(engineer|developer|programmer|designer|analyst|scientist|architect|intern|manager|lead|consultant|specialist|administrator)s?\b/i;
/** "Senior Backend Engineer (Remote)": a role, with every word capitalised, unlike a requirement. */
function isJobTitle(line: string): boolean {
  if (/^\s*[•·▪◦‣●*–—-]/.test(line)) return false; // a list item asks for something
  const head = line.replace(/\([^)]*\)/g, " ").split(/\s[-–—|@]\s|\sat\s/)[0].trim();
  const all = head.split(/[\s,/]+/).filter(Boolean);
  return all.length <= 8 && !/[.!?:]/.test(head) && ROLE.test(head) && all.every((w) => /^([^\p{Ll}]|(of|and|the)$)/u.test(w));
}

/** Where the post names a role ("a Backend Engineer", "UI/UX designers"): the words that only say which kind. */
function roleWords(all: string[], found: Found[]): Set<Found> {
  const out = new Set<Found>();
  let next = -1; // where the role word, or a kind already tied to it, starts
  for (let i = all.length - 1, k = found.length - 1; i >= 0; i--) {
    if (ROLE.test(all[i])) next = i;
    const f = found[k];
    if (!f || f.at !== i) continue;
    k--;
    const gap = next - (i + f.written.split(" ").length);
    if (next < 0 || gap > 1 || !KIND.has(f.skill!.name)) continue;
    // "Experience as a Backend Developer" asks for it
    if (/^as$/i.test(all[i - 2] ?? "") && /experience/i.test(all.slice(0, i - 2).join(" "))) continue;
    out.add(f);
    next = i;
  }
  return out;
}

/** What a job post asks for, required first. `extra` is the nice-to-have box. */
export function asks(post: string, extra = "", limit = 60): Want[] {
  const wanted = new Map<string, Want>();
  const read = (text: string, allPreferred: boolean) => {
    let preferred = allPreferred, aside = false;
    for (const line of text.split("\n").map(straight)) {
      if (HEADING.test(line) || ASIDE.test(line)) {
        aside = !HEADING.test(line);
        if (!aside) preferred = allPreferred || PREFERRED.test(line);
        continue;
      }
      if (aside) {
        if (!TITLE.test(line)) continue;
        aside = false;
      }
      const title = isJobTitle(line);
      for (const sentence of line.split(/(?<=[.!?;])\s+/)) {
        if (BOILERPLATE.test(sentence)) continue;
        const nice = preferred || PREFERRED.test(sentence);
        const { all, found } = scan(sentence);
        const role = roleWords(all, found);
        const here = found.filter((f) => !role.has(f)).map((f) => ({ name: f.skill!.name, group: f.skill!.group, key: f.skill!.name, written: f.written, add: [spelling(f.skill!.name, f.written)] }));
        // unfamiliar names that are unmistakably technical, or listed where skills are listed
        const known = new Set(found.flatMap((f) => f.written.split(" ")));
        const lead = sentence.match(LEAD);
        const list = lead ? sentence.slice(lead.index! + lead[0].length).split(/,|\bor\b|\band\b|[()]/) : [];
        const listed = list.length > 1 || (lead && found.length === 0) ? list.map((x) => x.trim().replace(/[.:;]+$/, ""))
          .filter((x) => /^\p{Lu}[\p{L}\p{N}.+#-]*( \p{Lu}[\p{L}\p{N}.+#-]*)?$/u.test(x)) : [];
        for (const word of [...all.filter((w) => TECH_SHAPE.test(w) && !NOT_TECH.test(w)), ...listed]) {
          if (word.split(" ").some((w) => known.has(w) || NOT_SKILL.has(w.toLowerCase()))) continue;
          word.split(" ").forEach((w) => known.add(w));
          here.push({ name: word, group: "Also named", key: keyOf(word), written: word, add: [word] });
        }
        const choices = alternatives(sentence).filter((c) => !(role.size && c.every((f) => KIND.has(f.skill!.name))));
        const chosen = new Set(choices.flat().map((f) => f.skill!.name));
        const asked = [...here.filter((s) => !chosen.has(s.key)), ...choices.map((c) => {
          const options = c.map((f) => f.skill!.name);
          const name = `${options.slice(0, -1).join(", ")} or ${options[options.length - 1]}`;
          return { name, group: c[0].skill!.group, key: name, written: name, options, add: c.map((f) => spelling(f.skill!.name, f.written)) };
        })];
        for (const s of asked) {
          if (title && KIND.has(s.key)) continue;
          const was = wanted.get(s.key);
          // a required mention is the one worth quoting
          wanted.set(s.key, was && (nice || !was.preferred) ? was : { ...s, preferred: nice, sentence: sentence.replace(MARKER, "") });
        }
      }
    }
  };
  read(post, false);
  read(extra, true);
  return [...wanted.values()].sort((a, b) => Number(a.preferred) - Number(b.preferred)).slice(0, limit);
}

/** The skills a job post asks for, and whether the page has them. */
export function keywords(post: string, printed: string, data?: ResumeData, extra = "", limit = 60): Term[] {
  const page = onPage(printed);
  const hidden = (data?.sections ?? []).flatMap((s) => (s.items as Item[]).flatMap((item) =>
    ("bullets" in item ? item.bullets : []).filter((b) => b.hidden).map((b) => ({ b, entry: itemName(item, s.type), has: onPage(unmark(b.text)) }))));

  return asks(post, extra, limit)
    .map((want): Term => {
      const base = { term: want.name, group: want.group, preferred: want.preferred, key: want.key, sentence: want.sentence, add: want.add, names: [want.key] };
      const tucked = hidden.find((h) => (want.options ?? [want.key]).some((o) => h.has.get(o) !== undefined));
      const have = want.options?.find((o) => page.get(o) !== undefined);
      if (have) return { ...base, status: "found", covered: have, names: [have] };
      const there = page.get(want.key);
      if (there) {
        const exact = same(there, want.written) || there.toLowerCase().includes(want.written.toLowerCase());
        return { ...base, status: exact ? "found" : "variant", ...(exact ? {} : { term: want.written, wrote: there }) };
      }
      if (tucked) return { ...base, status: "hidden", entry: tucked.entry, bulletId: tucked.b.id };
      return { ...base, status: "missing" };
    });
}

// ---------------------------------------------------------------- "I have this"

// Words a skills row's label tends to use for each group of skills, best first.
const ROW: Record<string, RegExp[]> = {
  Languages: [/lang/i, /programming/i],
  "Frameworks and libraries": [/framework/i, /librar/i, /tech/i],
  "Data and databases": [/data/i, /tool|tech/i],
  "Cloud and DevOps": [/cloud|devops|infra/i, /tool|tech|platform/i],
  Tools: [/tool/i, /tech|software/i],
  "Methods and areas": [/method|concept|area|interest|expertise|core/i, /skill/i],
};

/** Skills rows, the likeliest home for a skill of this group first. */
export function rankRows(rows: SkillItem[], group: string): SkillItem[] {
  const fit = (r: SkillItem) => { const at = (ROW[group] ?? []).findIndex((x) => x.test(r.label)); return at < 0 ? 9 : at; };
  return [...rows].sort((a, b) => fit(a) - fit(b));
}

const list = (value: string) => value.split(",").map((x) => x.trim()).filter(Boolean);
const editRow = (data: ResumeData, rowId: string, fn: (value: string) => string): ResumeData => ({
  ...data,
  sections: data.sections.map((s) => (s.type === "skills" ? { ...s, items: s.items.map((i) => (i.id === rowId ? { ...i, value: fn(i.value) } : i)) } : s)),
});

export type Addition = { apply: (now: ResumeData) => ResumeData; undo: (now: ResumeData) => ResumeData };

/**
 * How to add a skill to a row, or with no row to a new one (starting a skills section if there is none).
 * Null when the row already has it. `apply` and `undo` are pure, so React may run them when it likes.
 */
export function planSkill(data: ResumeData, rowId: string | null, skill: string, group: string): Addition | null {
  const skills = (d: ResumeData) => d.sections.flatMap((s) => (s.type === "skills" ? s.items : []));
  if (rowId !== null) {
    const row = skills(data).find((i) => i.id === rowId);
    if (!row || list(row.value).some((x) => x.toLowerCase() === skill.toLowerCase())) return null;
    return {
      apply: (now) => editRow(now, rowId, (v) => (list(v).includes(skill) ? v : [...list(v), skill].join(", "))),
      undo: (now) => editRow(now, rowId, (v) => list(v).filter((x) => x !== skill).join(", ")), // nothing typed since
    };
  }
  const made = blankSection("skills") as Extract<Section, { type: "skills" }>;
  const row = { ...made.items[0], label: group === "Also named" ? "Skills" : group, value: skill };
  const into = data.sections.find((s) => s.type === "skills")?.id;
  return {
    apply: (now) => {
      if (skills(now).some((i) => i.id === row.id)) return now;
      return now.sections.some((s) => s.id === into)
        ? { ...now, sections: now.sections.map((s) => (s.id === into && s.type === "skills" ? { ...s, items: [...s.items, row] } : s)) }
        : { ...now, sections: [...now.sections, { ...made, items: [row] }] };
    },
    undo: (now) => {
      // the row goes only if nothing else was typed in it, and the section only if we made it
      const spare = (i: SkillItem) => i.id === row.id && list(i.value).every((x) => x === skill);
      return {
        ...now,
        sections: now.sections.flatMap((s) => {
          if (s.type !== "skills" || !s.items.some(spare)) return [s];
          const items = s.items.filter((i) => !spare(i));
          return items.length || s.id !== made.id ? [{ ...s, items }] : [];
        }),
      };
    },
  };
}

// ---------------------------------------------------------------- ranking versions

/** Reads printed text once, then says what it has of each thing asked for. */
export function textHas(text: string): (want: Want) => string | undefined {
  const page = onPage(text);
  // what it has, named: for "this or that", the one it matched
  return (want) => {
    const hit = (want.options ?? [want.key]).find((o) => page.get(o) !== undefined);
    return hit === undefined ? undefined : want.options ? hit : want.name;
  };
}

/** A version's printed text, from its forms (hidden bullets left out). */
export const versionText = (data: ResumeData) => textHas(formTargets(data).map((x) => unmark(x.text)).join("\n"));

export type Scored = { id: string; name: string; terms: { key: string; name: string; preferred: boolean; on: boolean }[] };
export type Ranked = Scored & { rank: number; required: [number, number]; preferred: [number, number] };

/** Most required skills first, then nice-to-have. Ties share a rank, the current version leading. */
export function rank(versions: Scored[], ignored: string[], current: string): Ranked[] {
  const counted: Ranked[] = versions.map((v) => {
    const terms = v.terms.filter((t) => !ignored.includes(t.key));
    const count = (preferred: boolean): [number, number] => {
      const list = terms.filter((t) => t.preferred === preferred);
      return [list.filter((t) => t.on).length, list.length];
    };
    return { ...v, terms, rank: 0, required: count(false), preferred: count(true) };
  });
  const better = (a: Ranked, b: Ranked) => b.required[0] - a.required[0] || b.preferred[0] - a.preferred[0];
  counted.sort((a, b) => better(a, b) || Number(b.id === current) - Number(a.id === current) || a.name.localeCompare(b.name));
  counted.forEach((v, i) => (v.rank = i && !better(counted[i - 1], v) ? counted[i - 1].rank : i + 1));
  return counted;
}
