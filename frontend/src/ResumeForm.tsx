import { insert } from "./LatexEditor";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { Want } from "./analyze";
import { Design } from "./CustomSection";
import type { Spot } from "./locate";
import { badEmail, urlProblem,
  blankBullet, blankItem, blankLink, blankSection, itemName, SECTION_KINDS, toggleMark,
  type Bullet, type CustomField, type CustomItem, type Item, type ResumeData, type Section, type SectionType,
} from "./model";
import { SortableList, type RowParts } from "./Sortable";
import { Field, Icon, remember, toast, modKey } from "./ui";

const checkEmail = (v: string) => (badEmail(v) ? "This doesn't look like an email address." : "");
const checkUrl = (v: string) => (urlProblem(v) ? `This ${urlProblem(v)}.` : "");

/** Move to the first field of what was just added, in the list right before its "Add" button. */
function focusNew(button: Element) {
  requestAnimationFrame(() => button.previousElementSibling?.lastElementChild?.querySelector<HTMLElement>("input, textarea")?.focus());
}

/** Undo for something just added: only while it is still untouched, so typed text is never thrown away. */
function undoAdd<T extends { id: string }>(added: T, change: (fn: (list: T[]) => T[]) => void) {
  const blank = JSON.stringify(added);
  return () => change((list) => {
    const now = list.find((x) => x.id === added.id);
    if (!now) return list;
    if (JSON.stringify(now) === blank) return list.filter((x) => x !== now);
    setTimeout(() => toast("Not undone: you've typed in it since. Use its remove button."));
    return list;
  });
}

export type Update = (fn: (data: ResumeData) => ResumeData) => void;

/** What the editor adds from other versions. The import review has none, so nothing. */
export const Extras = createContext<{ bullet: (bullet: Bullet) => ReactNode; borrow: (want: Want) => ReactNode }>({ bullet: () => null, borrow: () => null });

/** Which place in the resume a focused form control writes to. */
export function spotOf(target: EventTarget): Spot | null {
  const el = target as HTMLInputElement, card = el.closest<HTMLElement>("[data-jump]");
  if (!card || !el.matches("input:not([type=checkbox]), textarea")) return null;
  const bullet = el.closest<HTMLElement>("[data-bullet]")?.dataset.bullet;
  const title = el.classList.contains("section-title");
  return {
    jump: card.dataset.jump!, item: el.closest<HTMLElement>("[data-item]")?.dataset.item, bullet,
    field: bullet || title ? undefined : el.labels?.[0]?.textContent?.trim(),
  };
}

/** The forms for a whole resume. Every change goes through a functional update so undo can't clobber later edits. */
export function ResumeForm({ data, update, openAll }: { data: ResumeData; update: Update; /** Start with every entry open. */ openAll?: boolean }) {
  // Which entries are open. Entries start closed so sections are easy to scan and reorder.
  const [open, setOpen] = useState<Set<string>>(() => new Set(openAll ? data.sections.flatMap((s) => s.items.map((i) => i.id)) : []));
  const toggle = (id: string, to?: boolean) =>
    setOpen((s) => {
      const next = new Set(s);
      if (to ?? !next.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });
  const [closed, setClosed] = useState<Set<string>>(() => new Set());

  const header = data.header;
  const setHeader = (key: "name" | "phone" | "email" | "location", value: string) =>
    update((d) => ({ ...d, header: { ...d.header, [key]: value } }));
  const setSections = (fn: (s: Section[]) => Section[]) => update((d) => ({ ...d, sections: fn(d.sections) }));

  return (
    <div className="resume-form" onFocus={(e) => {
      // Browsers don't scroll a field that is only hidden behind a sticky bar: the jump bar, or the tabs above it.
      const jump = e.currentTarget.querySelector(".jump")!;
      const pane = e.currentTarget.closest(".pane");
      // Not the card itself: a click on its blank space focuses it, and moving then puts another row under the pointer.
      if (!pane || jump.contains(e.target) || e.target.matches("[data-jump]")) return;
      const stuck = [jump, pane.querySelector(".side-tabs")].filter((bar) => bar && getComputedStyle(bar).position === "sticky");
      const covered = Math.max(...stuck.map((bar) => bar!.getBoundingClientRect().bottom)) - e.target.getBoundingClientRect().top;
      if (covered > 0) pane.scrollTop -= covered + 8;
    }}>
      <nav className="jump" aria-label="Jump to">
        {[["details", "Details"], ...data.sections.map((s) => [s.id, s.title || "Untitled"])].map(([id, title]) => (
          <button key={id} className="btn ghost" onClick={(e) => {
            const target = e.currentTarget.closest(".resume-form")!.querySelector<HTMLElement>(`[data-jump="${id}"]`)!;
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: "start" });
          }}>{title}</button>
        ))}
        <button className="btn ghost to-preview" onClick={() => document.querySelector<HTMLElement>(".pane.viewer")?.focus()}>Preview</button>
      </nav>
      <section className="card" data-jump="details" tabIndex={-1} aria-label="Your details">
        <h2>Your details</h2>
        <div className="grid">
          <Field label="Full name" value={header.name} onChange={(v) => setHeader("name", v)} />
          <Field label="Email" check={checkEmail} value={header.email} onChange={(v) => setHeader("email", v)} />
          <Field label="Phone" value={header.phone} onChange={(v) => setHeader("phone", v)} />
          <Field label="Location" value={header.location} placeholder="City, State" onChange={(v) => setHeader("location", v)} />
        </div>
        <h3>Links</h3>
        <SortableList items={header.links} noun="link" name={(l) => l.label || l.url} className="compact"
          onChange={(fn) => update((d) => ({ ...d, header: { ...d.header, links: fn(d.header.links) } }))}>
          {(link, { handle, controls }, set) => (
            <div className="line-row" data-item={link.id}>
              {handle}
              <div className="grid pair grow">
                <Field label="Text shown" check={(v) => (v && !link.url.trim() ? "Add a web address, or this prints as plain text." : "")} value={link.label} placeholder="linkedin.com/in/you" onChange={(label) => set({ ...link, label })} />
                <Field label="Web address" check={checkUrl} value={link.url} placeholder="https://" onChange={(url) => set({ ...link, url })} />
              </div>
              {controls}
            </div>
          )}
        </SortableList>
        <button className="btn add" onClick={(e) => {
          focusNew(e.currentTarget);
          const next = blankLink();
          const links = (fn: (l: typeof header.links) => typeof header.links) => update((d) => ({ ...d, header: { ...d.header, links: fn(d.header.links) } }));
          links((l) => [...l, next]);
          remember(undoAdd(next, links));
        }}>
          <Icon name="plus" /> Add link
        </button>
      </section>

      <SortableList items={data.sections} onChange={setSections} noun="section" name={(s) => s.title} className="sections">
        {(section, parts, setSection) => (
          <SectionCard section={section} parts={parts} set={setSection} update={(fn) =>
            setSections((list) => list.map((s) => (s.id === section.id ? fn(s) : s)))}
            isClosed={closed.has(section.id)}
            toggleClosed={() => setClosed((c) => {
              const next = new Set(c);
              if (!next.delete(section.id)) next.add(section.id);
              return next;
            })}
            open={open} toggle={toggle} />
        )}
      </SortableList>

      <div className="add-section">
        <h2>Add a section</h2>
        <div className="choices">
          {(Object.keys(SECTION_KINDS) as SectionType[]).map((type) => (
            <button key={type} className="choice" onClick={() => {
              const next = blankSection(type);
              setSections((list) => [...list, next]);
              toggle(next.items[0].id, true);
              if (type === "custom") requestAnimationFrame(() => {
                const design = document.querySelector<HTMLDetailsElement>(`[data-jump="${next.id}"] .design`)!;
                design.open = true;
                design.scrollIntoView({ block: "start" });
                design.closest("section")!.querySelector<HTMLInputElement>(".section-title")!.select();
              });
              toast(`Added “${next.title}” at the end.`, { undo: undoAdd(next, setSections) });
            }}>
              <strong><Icon name="plus" /> {type === "text" ? "Summary or text" : type === "custom" ? "Design your own" : SECTION_KINDS[type].title}</strong>
              <span>{SECTION_KINDS[type].hint}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function SectionCard({ section, parts, set, update, isClosed, toggleClosed, open, toggle }: {
  section: Section; parts: RowParts; set: (s: Section) => void; update: (fn: (s: Section) => Section) => void;
  isClosed: boolean; toggleClosed: () => void; open: Set<string>; toggle: (id: string, to?: boolean) => void;
}) {
  const kind = SECTION_KINDS[section.type];
  const extra = useContext(Extras);
  const setItems = (fn: (items: Item[]) => Item[]) => update((s) => ({ ...s, items: fn(s.items) }) as Section);
  const collapsible = section.type !== "skills" && section.type !== "text";
  const custom = section.type === "custom" ? section : undefined;
  return (
    <section className="card" data-jump={section.id} tabIndex={-1} aria-label={section.title || "Untitled section"}>
      <h2 className="sr-only">{section.title || "Untitled section"}</h2>
      <div className="section-head">
        {parts.handle}
        <button className={`btn ghost icon-only twist ${isClosed ? "" : "open"}`} aria-expanded={!isClosed}
          aria-label={`${isClosed ? "Show" : "Hide"} ${section.title || "section"}`} onClick={toggleClosed}>
          <Icon name="chevron" />
        </button>
        <input className="section-title" aria-label="Section heading (printed on the resume)" value={section.title}
          placeholder="Section heading" onChange={(e) => set({ ...section, title: e.target.value })} />
        {parts.controls}
      </div>
      {!isClosed && (
        <>
          {custom && <Design section={custom} update={update as unknown as Parameters<typeof Design>[0]["update"]} />}
          <SortableList items={section.items} onChange={setItems} noun={kind.noun} name={(it) => itemName(it, section.type)}
            className={collapsible ? "entries" : "compact"}>
            {(item, row, setItem) =>
              collapsible ? (
                <div className="entry" data-item={item.id}>
                  <div className="entry-head">
                    {row.handle}
                    <button className="entry-toggle" aria-expanded={open.has(item.id)} onClick={() => toggle(item.id)}>
                      <span className={`twist ${open.has(item.id) ? "open" : ""}`}><Icon name="chevron" /></span>
                      <span className="entry-text">
                        <span className="entry-name">{itemName(item, section.type) || <em>New {kind.noun}</em>}</span>
                        {"date" in item && item.date && <span className="entry-date">{item.date}</span>}
                      </span>
                    </button>
                    {row.controls}
                  </div>
                  {open.has(item.id) && (
                    <EntryFields label={itemName(item, section.type) || `New ${kind.noun}`} type={section.type} item={item} set={setItem} fields={custom?.fields} bulleted={custom?.bullets !== false} setBullets={(fn) =>
                      setItems((list) => list.map((x) => (x.id === item.id && "bullets" in x ? { ...x, bullets: fn(x.bullets) } : x)))} />
                  )}
                </div>
              ) : "value" in item ? (
                <div className="line-row" role="group" aria-label={item.label || `New ${kind.noun}`} data-item={item.id}>
                  {row.handle}
                  <div className="grid skill grow">
                    <Field label="Category" value={item.label} placeholder="Languages" onChange={(label) => setItem({ ...item, label })} />
                    <Field label="Skills" value={item.value} placeholder="Python, SQL, TypeScript" multiline onChange={(value) => setItem({ ...item, value })} />
                  </div>
                  {row.controls}
                </div>
              ) : "text" in item ? (
                <div className="line-row" data-item={item.id} onKeyDown={markKeys}>
                  {row.handle}
                  <div className="grow">
                    <Field label="Text" value={item.text} multiline onChange={(text) => setItem({ ...item, text })} />
                    <div className="bullet-tools"><MarkButtons /></div>
                  </div>
                  {row.controls}
                </div>
              ) : null
            }
          </SortableList>
          <button className="btn add" onClick={(e) => {
            focusNew(e.currentTarget);
            const next = blankItem(section.type);
            setItems((items) => [...items, next]);
            toggle(next.id, true);
            remember(undoAdd<Item>(next, setItems));
          }}>
            <Icon name="plus" /> Add {kind.noun}
          </button>
          {extra.borrow({ type: section.type, sectionId: section.id })}
        </>
      )}
    </section>
  );
}

/** Bold or italic on the words selected in this row, kept in the field's own undo history. */
function markSelection(row: Element, bit: 1 | 2) {
  const el = row.querySelector("textarea")!;
  const next = toggleMark(el.value, el.selectionStart, el.selectionEnd, bit);
  if (!next) return;
  const old = el.value;
  let from = 0, end = 0;
  while (from < old.length && old[from] === next.text[from]) from++;
  while (end < old.length - from && end < next.text.length - from && old[old.length - 1 - end] === next.text[next.text.length - 1 - end]) end++;
  insert(el, next.text.slice(from, next.text.length - end), from, old.length - end);
  el.setSelectionRange(next.from, next.to);
}
const markKeys = (e: React.KeyboardEvent<HTMLElement>) => {
  const bit = e.key === "b" ? 2 : e.key === "i" ? 1 : 0;
  if (!modKey(e) || e.shiftKey || e.altKey || !bit) return;
  e.preventDefault();
  markSelection(e.currentTarget, bit);
};
/** Shown while the row is in use. Not Tab stops: the keys above do the same. */
function MarkButtons() {
  const button = (bit: 1 | 2, name: string, key: string, face: React.ReactNode) => (
    <button type="button" className="btn ghost mini" tabIndex={-1} title={`${name} (⌘${key})`} aria-label={name}
      onMouseDown={(e) => e.preventDefault()} onClick={(e) => markSelection(e.currentTarget.closest(".line-row")!, bit)}>{face}</button>
  );
  return <span className="mark-buttons">{button(2, "Bold", "B", <b>B</b>)}{button(1, "Italic", "I", <i>I</i>)}</span>;
}

function EntryFields({ label: entry, type, item, set, setBullets, fields = [], bulleted }: {
  label: string; type: SectionType; item: Item; set: (i: Item) => void; setBullets: (fn: (b: Bullet[]) => Bullet[]) => void;
  fields?: CustomField[]; bulleted: boolean;
}) {
  const extra = useContext(Extras);
  if (!("bullets" in item)) return null;
  const field = (key: string, label: string, placeholder = "") => (
    <Field label={label} placeholder={placeholder} value={(item as unknown as Record<string, string>)[key]}
      tidy={key === "date" ? (v) => v.replace(/--/g, "–") : undefined}
      onChange={(v) => set({ ...item, [key]: v })} />
  );
  return (
    <div className="entry-body" role="group" aria-label={entry}>
      <div className="grid">
        {type === "custom" && fields.map((f) => (
          <Field key={f.id} label={f.label || "Unnamed field"} check={f.slot === "link" ? checkUrl : undefined} placeholder={f.slot === "link" ? "https://" : ""}
            value={(item as CustomItem).values[f.id] ?? ""}
            onChange={(v) => {
              // Kept in the order of the fields, so the entry is named after the first one.
              const all: Record<string, string> = { ...(item as CustomItem).values, [f.id]: v };
              const values = Object.fromEntries([...fields.map((x) => x.id), ...Object.keys(all)].filter((id) => id in all).map((id) => [id, all[id]]));
              set({ ...item, values } as Item);
            }} />
        ))}
        {type === "education" && <>
          {field("organization", "School")}
          {field("location", "Location", "City, State")}
          {field("title", "Degree or program", "BSc Computer Science")}
          {field("date", "Dates", "Aug. 2022 – May 2026")}
        </>}
        {type === "experience" && <>
          {field("title", "Job title")}
          {field("date", "Dates", "June 2024 – Present")}
          {field("organization", "Company or organization")}
          {field("location", "Location", "City, State or Remote")}
        </>}
        {type === "projects" && <>
          {field("name", "Project name")}
          {field("tech", "Tools used", "React, Postgres")}
          {field("date", "Dates", "Spring 2025")}
          <Field label="Project link (optional)" placeholder="https://" check={checkUrl} value={(item as { url: string }).url}
            onChange={(url) => set({ ...item, url } as Item)} />
        </>}
      </div>
      {bulleted && <>
      <h3>Bullet points</h3>
      <p className="mark-hint">Select words, then click <b>B</b> or <i>I</i> under the field, or use ⌘B or ⌘I. Bold shows here as **this**, italic as *this*.</p>
      <SortableList<Bullet> items={item.bullets} noun="bullet" name={(b) => b.text} className="compact"
        onChange={setBullets}>
        {(bullet, { handle, controls }, setBullet) => (
          <div className={bullet.hidden ? "line-row is-hidden" : "line-row"} data-bullet={bullet.id} onKeyDown={markKeys}>
            {handle}
            <div className="grow">
              <Field label="Bullet point" hideLabel multiline value={bullet.text} placeholder="What you did and what changed because of it"
                onChange={(text) => setBullet({ ...bullet, text })} />
              <div className="bullet-tools">
                <label className="hide-bullet">
                  <input type="checkbox" checked={!!bullet.hidden} onChange={(e) => setBullet({ ...bullet, hidden: e.target.checked || undefined })} />
                  Hide in this version
                </label>
                <MarkButtons />
              </div>
              {extra.bullet(bullet)}
            </div>
            {controls}
          </div>
        )}
      </SortableList>
      <button className="btn add" onClick={(e) => {
        focusNew(e.currentTarget);
        const next = blankBullet();
        setBullets((b) => [...b, next]);
        remember(undoAdd(next, setBullets));
      }}>
        <Icon name="plus" /> Add bullet
      </button>
      {extra.borrow({ type, itemId: item.id })}
      </>}
    </div>
  );
}
