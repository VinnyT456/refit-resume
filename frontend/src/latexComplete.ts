// What to offer while a LaTeX command is being typed. No DOM here, so it can be tested.

/** `insert` replaces what was typed; the caret lands `back` characters before its end. */
export type Choice = { label: string; insert: string; back: number; hint: string };

// name, number of {} arguments, hint
const COMMANDS: [string, number, string][] = [
  ["resumeItem", 1, "Bullet"], ["resumeSubheading", 4, "Two-line entry"], ["resumeProjectHeading", 2, "One-line entry"],
  ["resumeSubItem", 1, "Bullet"], ["resumeItemListStart", 0, "Open bullets"], ["resumeItemListEnd", 0, "Close bullets"],
  ["resumeSubHeadingListStart", 0, "Open entries"], ["resumeSubHeadingListEnd", 0, "Close entries"],
  ["section", 1, "Section heading"], ["textbf", 1, "Bold"], ["textit", 1, "Italic"], ["emph", 1, "Emphasis"],
  ["underline", 1, "Underline"], ["href", 2, "Link"], ["begin", 1, "Environment"], ["end", 1, "Close environment"],
  ["item", 0, "List item"], ["hfill", 0, "Push to the right"], ["vspace", 1, "Vertical space"], ["hspace", 1, "Horizontal space"],
  ["small", 0, "Smaller text"], ["footnotesize", 0, "Smaller still"], ["large", 0, "Larger text"], ["scshape", 0, "Small capitals"],
  ["newpage", 0, "New page"], ["textbar", 0, "Vertical bar"], ["textasciitilde", 0, "Tilde"],
];
const ENVIRONMENTS = ["itemize", "enumerate", "center", "description", "flushleft", "flushright"];
const LIMIT = 8;

export function complete(text: string, caret: number): { from: number; items: Choice[] } | null {
  const line = text.slice(text.lastIndexOf("\n", caret - 1) + 1, caret);
  if (/(^|[^\\])%/.test(line)) return null; // a comment
  const next = text[caret] ?? "";
  if (/[a-zA-Z]/.test(next)) return null; // in the middle of a word

  const env = line.match(/\\(begin|end)\{([a-zA-Z*]*)$/);
  if (env) {
    const [, kind, typed] = env;
    const indent = line.match(/^[ \t]*/)![0];
    const closed = next === "}";
    const items = ENVIRONMENTS.filter((e) => e.startsWith(typed)).map((name): Choice => {
      if (kind === "end" || closed) return { label: name, insert: closed ? name : `${name}}`, back: 0, hint: "Environment" };
      const list = name === "itemize" || name === "enumerate";
      const tail = `\n${indent}\\end{${name}}`;
      return { label: name, insert: `${name}}\n${indent}  ${list ? "\\item " : ""}${tail}`, back: tail.length, hint: "Environment" };
    });
    return items.length ? { from: caret - typed.length, items } : null;
  }

  const found = line.match(/(\\+)([a-zA-Z]+)$/);
  if (!found || found[1].length % 2 === 0) return null; // "\\" is a line break, not a command
  const typed = found[2];
  // Commands the file defines itself count too.
  const own = [...text.matchAll(/\\(?:re)?newcommand\*?\{?\\([a-zA-Z]+)\}?(?:\[(\d)\])?/g)]
    .map((m): [string, number, string] => [m[1], Number(m[2] ?? 0), "From this file"]);
  const all = [...COMMANDS, ...own.filter(([name]) => !COMMANDS.some((c) => c[0] === name))];
  const match = all.filter(([name]) => name.startsWith(typed));
  // Typed in full and nothing to add: leave Enter alone.
  if (match.some(([name, args]) => name === typed && !args)) return null;
  const indent = line.match(/^[ \t]*/)![0];
  const items = match.slice(0, LIMIT).map(([name, args, hint]): Choice => {
    if (next !== "{") {
      // Headings go on two lines, as the app prints them, so "Back to forms" can read them.
      const head = `${name}\n${indent}  `;
      if (name === "resumeSubheading") return { label: name, insert: `${head}{}{}{}{}`, back: 7, hint };
      if (name === "resumeProjectHeading") return { label: name, insert: `${head}{\\small \\textbf{}}{}`, back: 4, hint };
      // left open, so the list of environments comes next
      if (name === "begin" || name === "end") return { label: name, insert: `${name}{`, back: 0, hint };
    }
    const braces = next === "{" ? "" : "{}".repeat(args);
    return { label: name, insert: name + braces, back: braces ? braces.length - 1 : 0, hint };
  });
  return items.length ? { from: caret - typed.length, items } : null;
}
