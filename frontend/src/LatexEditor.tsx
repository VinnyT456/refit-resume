// The LaTeX side: line numbers, colours, an outline, find, and the way back to the forms.
import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Icon, IconButton, modKey } from "./ui";
import { complete, type Choice } from "./latexComplete";

const TOKEN = /((?<!\\)%.*$)|(\\(?:[a-zA-Z@]+\*?|.))|([{}[\]])|(\$[^$]*\$)/g;
const KINDS = ["tex-comment", "tex-command", "tex-brace", "tex-math"];

const Line = memo(function Line({ text }: { text: string }) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    const kind = KINDS[m.slice(1).findIndex((g) => g !== undefined)];
    out.push(text.slice(at, m.index), <span key={m.index} className={kind}>{m[0]}</span>);
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return <>{text ? out : "\u200b"}</>;
});

/** Typing through the browser keeps its own undo working. */
export function insert(el: HTMLTextAreaElement, text: string, from = el.selectionStart, to = el.selectionEnd) {
  el.focus();
  el.setSelectionRange(from, to);
  document.execCommand("insertText", false, text);
}

const lineStart = (value: string, at: number) => value.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (value: string, at: number) => (value.indexOf("\n", at) + 1 || value.length + 1) - 1;

export function goToLine(el: HTMLTextAreaElement, line: number) {
  const lines = el.value.split("\n");
  const start = lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
  el.focus({ preventScroll: true });
  // A caret, not the line selected: the next key typed must not replace it.
  const at = start + (lines[line - 1]?.match(/^\s*/)![0].length ?? 0);
  el.setSelectionRange(at, at);
  // A selection set by code goes unnoticed by onSelect until a key comes up; the line marker needs it.
  el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
  el.closest(".latex-scroll")?.querySelectorAll(".latex-line")[line - 1]?.scrollIntoView({ block: "center" });
}

export function LatexEditor({ value, onChange, area, problem, onBack, onLine }: {
  /** Told which line the caret settles on, for the preview to follow. */
  onLine: (line: number) => void;
  value: string; onChange: (text: string) => void; area: RefObject<HTMLTextAreaElement | null>;
  problem?: { line: number | null; message: string } | null; onBack: () => void;
}) {
  const [caret, setCaret] = useState({ line: 1, column: 1 });
  const [finding, setFinding] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // Waits a moment, so holding an arrow key doesn't search the page for every line passed.
  useEffect(() => {
    if (!focused) return;
    const timer = setTimeout(() => onLine(caret.line), 150);
    return () => clearTimeout(timer);
  }, [focused, caret.line]);
  const findBox = useRef<HTMLInputElement>(null);
  const leave = useRef<HTMLSpanElement>(null); // where Escape puts focus: just past the editor
  const [menu, setMenu] = useState<{ from: number; at: number; items: Choice[]; index: number } | null>(null);
  const popup = useRef<HTMLUListElement>(null);
  const lines = value.split("\n");
  const outline = lines.flatMap((text, i) => {
    const title = text.match(/^\s*\\section\{(.*)\}/)?.[1] ?? (/^\s*\\begin\{document\}/.test(text) ? "Start of the page" : undefined);
    return title ? [{ title, line: i + 1 }] : [];
  });
  const found = finding ? value.toLowerCase().split(finding.toLowerCase()).length - 1 : 0;

  const track = (el: HTMLTextAreaElement) => {
    const before = el.value.slice(0, el.selectionStart);
    setCaret({ line: before.split("\n").length, column: before.length - before.lastIndexOf("\n") });
  };
  useLayoutEffect(() => { if (finding !== null) findBox.current?.focus(); }, [finding === null]);
  // The textarea is as tall as the file, so keeping the typed line in view is the outer box's job.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el || document.activeElement !== el) return;
    const line = el.value.slice(0, el.selectionStart).split("\n").length - 1;
    el.closest(".latex-scroll")?.querySelectorAll(".latex-line")[line]?.scrollIntoView({ block: "nearest" });
  }, [value]);

  // The list sits under the caret, or over it when there is no room below. The <pre> has the same
  // layout as the textarea, so it is where the caret's position can be measured.
  useLayoutEffect(() => {
    const box = popup.current, el = area.current;
    if (!menu || !box || !el) return;
    const before = el.value.slice(0, menu.at).split("\n");
    const line = el.closest(".latex-scroll")!.querySelectorAll(".latex-line")[before.length - 1];
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let left = before[before.length - 1].length, node = walker.nextNode() as Text;
    while (left > node.length) { left -= node.length; node = walker.nextNode() as Text; }
    const range = document.createRange();
    range.setStart(node, left - 1);
    range.setEnd(node, left);
    const char = range.getBoundingClientRect(), grid = box.parentElement!.getBoundingClientRect();
    const view = el.closest(".latex-scroll")!.getBoundingClientRect();
    const above = char.bottom + box.offsetHeight > view.bottom && char.top - box.offsetHeight > view.top;
    box.style.top = `${(above ? char.top - box.offsetHeight : char.bottom) - grid.top}px`;
    box.style.left = `${Math.max(0, Math.min(char.right - grid.left, grid.width - box.offsetWidth - 8))}px`;
  }, [menu]);

  function suggest(el: HTMLTextAreaElement) {
    const found = el.selectionStart === el.selectionEnd ? complete(el.value, el.selectionStart) : null;
    setMenu(found && { ...found, at: el.selectionStart, index: 0 });
  }
  function accept(choice: Choice) {
    const el = area.current!;
    insert(el, choice.insert, menu!.from, menu!.at);
    el.setSelectionRange(el.selectionStart - choice.back, el.selectionStart - choice.back);
    suggest(el); // after \begin{ the environments are next
  }

  function find(step: 1 | -1) {
    const el = area.current!;
    if (!finding) return;
    const hay = value.toLowerCase(), needle = finding.toLowerCase();
    let at = step > 0 ? hay.indexOf(needle, el.selectionEnd) : hay.lastIndexOf(needle, el.selectionStart - 1);
    if (at < 0) at = step > 0 ? hay.indexOf(needle) : hay.lastIndexOf(needle);
    if (at < 0) return;
    el.setSelectionRange(at, at + needle.length);
    el.closest(".latex-scroll")!.querySelectorAll(".latex-line")[value.slice(0, at).split("\n").length - 1]?.scrollIntoView({ block: "center" });
    track(el);
  }

  function wrap(command: string) {
    const el = area.current!;
    const { selectionStart: from, selectionEnd: to } = el;
    insert(el, `\\${command}{${el.value.slice(from, to)}}`);
    if (from === to) el.setSelectionRange(from + command.length + 2, from + command.length + 2);
  }
  /** After the current line, ready to type between the braces. */
  function add(text: string, back: number) {
    const el = area.current!;
    const end = lineEnd(el.value, el.selectionEnd);
    insert(el, `\n${text}`, end, end);
    el.setSelectionRange(el.selectionStart - back, el.selectionStart - back);
  }
  function comment() {
    const el = area.current!;
    const from = lineStart(el.value, el.selectionStart), to = lineEnd(el.value, el.selectionEnd);
    const block = el.value.slice(from, to).split("\n");
    const off = block.every((l) => !l.trim() || /^\s*%/.test(l));
    const next = block.map((l) => (off ? l.replace(/^(\s*)% ?/, "$1") : l.trim() ? `% ${l}` : l)).join("\n");
    insert(el, next, from, to);
    el.setSelectionRange(from, from + next.length);
  }

  function keys(e: KeyboardEvent<HTMLTextAreaElement>) {
    const key = e.key.toLowerCase();
    if (menu && !e.metaKey && !e.ctrlKey) {
      const step = key === "arrowdown" ? 1 : key === "arrowup" ? -1 : 0;
      const take = key === "enter" || (key === "tab" && !e.shiftKey);
      if (step || take || key === "escape") {
        e.preventDefault();
        e.stopPropagation();
        if (step) setMenu({ ...menu, index: (menu.index + step + menu.items.length) % menu.items.length });
        else if (take) accept(menu.items[menu.index]);
        else setMenu(null);
        return;
      }
    }
    if (e.metaKey || e.ctrlKey) {
      const run = !modKey(e) ? undefined : key === "b" ? () => wrap("textbf") : key === "i" ? () => wrap("textit") : key === "/" ? comment
        : key === "f" ? () => { setFinding((f) => f ?? ""); findBox.current?.select(); } : undefined;
      if (run) { e.preventDefault(); e.stopPropagation(); run(); }
    } else if (key === "enter") {
      const el = e.currentTarget;
      const indent = el.value.slice(lineStart(el.value, el.selectionStart), el.selectionStart).match(/^[ \t]*/)![0];
      if (indent) { e.preventDefault(); insert(el, `\n${indent}`); }
    } else if (key === "tab" && !e.shiftKey) {
      e.preventDefault();
      const el = e.currentTarget;
      const field = el.value.slice(el.selectionEnd).match(/^\}+\s*\{/); // the next {} of the same command
      if (field) el.setSelectionRange(el.selectionEnd + field[0].length, el.selectionEnd + field[0].length);
      else insert(el, "  ");
    } else if (key === "escape") leave.current!.focus(); // a mere blur would let the next Tab come straight back
  }

  return (
    <div className="latex">
      <div className="latex-bar" role="toolbar" aria-label="LaTeX">
        <button type="button" className="btn ghost" title="Bold (⌘B)" onClick={() => wrap("textbf")}><b>B</b><span className="sr-only">Bold</span></button>
        <button type="button" className="btn ghost" title="Italic (⌘I)" onClick={() => wrap("textit")}><i>I</i><span className="sr-only">Italic</span></button>
        <button type="button" className="btn ghost" onClick={() => add("  \\resumeItem{}", 1)}><Icon name="plus" /> Bullet</button>
        <button type="button" className="btn ghost" onClick={() => add("\\section{}\n", 2)}><Icon name="plus" /> Section</button>
        <button type="button" className="btn ghost" title="Comment or uncomment lines (⌘/)" onClick={comment}>%<span className="sr-only">Comment or uncomment lines</span></button>
        <button type="button" className="btn ghost" title="Find (⌘F)" aria-expanded={finding !== null} onClick={() => setFinding(finding === null ? "" : null)}>Find</button>
        <span className="spacer" />
        <select aria-label="Jump to section" value="" onChange={(e) => goToLine(area.current!, Number(e.target.value))}>
          <option value="" disabled>Outline</option>
          {outline.map((o) => <option key={o.line} value={o.line}>{o.title}</option>)}
        </select>
        <button type="button" className="btn" onClick={onBack}><Icon name="back" /> Back to forms</button>
      </div>
      {finding !== null && (
        <div className="latex-find" role="search">
          <input ref={findBox} aria-label="Find in the LaTeX" value={finding} placeholder="Find" onChange={(e) => setFinding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); find(e.shiftKey ? -1 : 1); }
              if (e.key === "Escape") { setFinding(null); area.current!.focus(); }
            }} />
          <span className="muted" role="status">{finding ? `${found} ${found === 1 ? "match" : "matches"}` : ""}</span>
          <IconButton icon="up" label="Previous match" onClick={() => find(-1)} />
          <IconButton icon="down" label="Next match" onClick={() => find(1)} />
          <IconButton icon="close" label="Close find" onClick={() => setFinding(null)} />
        </div>
      )}
      <div className="latex-scroll">
        <div className="latex-grid">
          <pre aria-hidden="true">
            {lines.map((text, i) => (
              <div key={i} className={`latex-line${i + 1 === caret.line ? " here" : ""}${i + 1 === problem?.line ? " bad" : ""}`}><Line text={text} /></div>
            ))}
          </pre>
          <textarea onFocus={() => setFocused(true)} ref={area} aria-label="LaTeX source" aria-describedby="latex-leave" value={value} spellCheck={false} autoCorrect="off" autoCapitalize="off"
            aria-autocomplete="list" aria-controls={menu ? "latex-complete" : undefined} aria-activedescendant={menu ? `latex-choice-${menu.index}` : undefined}
            onSelect={(e) => { track(e.currentTarget); if (menu && e.currentTarget.selectionStart !== menu.at) setMenu(null); }}
            onBlur={() => setMenu(null)} onKeyDown={keys} onChange={(e) => { onChange(e.target.value); track(e.target); suggest(e.target); }} />
          {menu && (
            <ul ref={popup} id="latex-complete" className="latex-complete" role="listbox" aria-label="Completions">
              {menu.items.map((c, i) => (
                // mousedown would take focus from the textarea and close the list
                <li key={c.label} id={`latex-choice-${i}`} role="option" aria-selected={i === menu.index} onMouseDown={(e) => { e.preventDefault(); accept(c); }}>
                  <code>{c.label}</code><span>{c.hint}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="latex-status">
        <span>Line {caret.line} of {lines.length}, column {caret.column}</span>
        <span id="latex-leave" ref={leave} tabIndex={-1}>Esc, then Tab, to leave</span>
        {problem
          ? <button type="button" className="latex-problem" onClick={() => problem.line && goToLine(area.current!, problem.line)}>
              <Icon name="warn" /> {problem.line ? `Line ${problem.line}: ` : ""}{problem.message}
            </button>
          : <span>The preview recompiles as you type</span>}
      </div>
    </div>
  );
}
