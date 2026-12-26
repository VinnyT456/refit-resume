// Run: npm test  (Node 22.18+ strips the types itself)
import { formTargets, locate, pick, printedAt, printedLine, sourceTargets } from "../src/locate.ts";
import { complete } from "../src/latexComplete.ts";
import assert from "node:assert/strict";
import { isBlank, nameTaken, badUrl, urlProblem, move, reorder, placeText, blankSection, type ResumeData, bulletCounts, checks, plainText, freeName, toggleMark, unmark } from "../src/model.ts";
import { Saver } from "../src/saver.ts";
import { asks, keywords, mentioner, planSkill, rank, rankRows, readback, textHas, versionText } from "../src/ats.ts";
import { borrow, borrowable, changed, compare, partners, linesOver, printedBullets, trimSpots, unborrow, writingChecks } from "../src/analyze.ts";

const l = [{ id: "a" }, { id: "b" }, { id: "c" }];
const ids = (x: { id: string }[]) => x.map((i) => i.id).join("");

assert.equal(ids(move(l, 0, 2)), "bca");
assert.equal(move(l, 0, -1), l);
assert.equal(move(l, 2, 3), l);
assert.equal(ids(reorder(l, "a", "c", true)), "bca");
assert.equal(ids(reorder(l, "a", "c", false)), "bac");
assert.equal(ids(reorder(l, "c", "a", false)), "cab");
assert.equal(ids(reorder(l, "c", "a", true)), "acb");
assert.equal(reorder(l, "a", "a", true), l);
assert.equal(reorder(l, "x", "a", true), l);

const exp = blankSection("experience");
const skills = blankSection("skills");
const data: ResumeData = { header: { name: "Ada", phone: "", email: "", location: "", links: [] }, sections: [exp, skills] };
const has = (d: ResumeData, s: string) => JSON.stringify(d).includes(s);

for (const target of [
  { kind: "header", field: "name" },
  { kind: "header", field: "phone" },
  { kind: "link" },
  { kind: "bullet", sectionId: exp.id, itemId: exp.items[0].id },
  { kind: "item", sectionId: exp.id },
  { kind: "item", sectionId: skills.id },
  { kind: "extra" },
] as const) {
  const out = placeText(data, "PIECE", target);
  assert.ok(has(out, "PIECE"), `text lost for ${target.kind}`);
  assert.ok(!has(data, "PIECE"), "input mutated");
}
assert.equal(placeText(data, "Lovelace", { kind: "header", field: "name" }).header.name, "Ada Lovelace");
const mail = placeText(data, "mailto:a@b.io", { kind: "link" }).header.links.at(-1)!;
assert.deepEqual([mail.label, mail.url], ["a@b.io", "mailto:a@b.io"]);
assert.ok(!placeText(data, "mailto:a@b.io", { kind: "header", field: "email" }).header.email.includes("mailto:"));
assert.equal(placeText(data, "x", { kind: "item", sectionId: "gone" }), data);
assert.equal(placeText(data, "x", { kind: "bullet", sectionId: exp.id, itemId: "gone" }), data);
const twice = placeText(placeText(data, "one", { kind: "extra" }), "two", { kind: "extra" });
assert.equal(twice.sections.length, 3);
assert.equal(twice.sections[2].items.length, 2);

// Saver: edits during a save are sent afterwards; a failed save keeps the newest values.
const sent: object[] = [];
let fail = false;
let release = () => {};
const saver = new Saver<{ name?: string; data?: number }>(async (p) => {
  await new Promise<void>((r) => (release = r));
  if (fail) throw new Error("down");
  sent.push(p);
}, 10_000, 10_000);
saver.schedule({ data: 1 });
const first = saver.flush();
saver.schedule({ data: 2 });
release();
await new Promise((r) => setTimeout(r));
release();
await first;
assert.deepEqual(sent, [{ data: 1 }, { data: 2 }]);
assert.equal(saver.state, "saved");

fail = true;
saver.schedule({ name: "n", data: 3 });
const failing = saver.flush();
saver.schedule({ data: 4 });
release();
await assert.rejects(failing);
assert.equal(saver.state, "error");
assert.ok(saver.dirty);
fail = false;
const again = saver.flush();
release();
await again;
assert.deepEqual(sent.at(-1), { name: "n", data: 4 });
saver.dispose();
const shown: ResumeData = {
  header: { name: "A", phone: "", email: "a@b.co", location: "", links: [] },
  sections: [{ id: "s", title: "Experience", type: "experience", items: [
    { id: "i", title: "Dev", date: "", organization: "Acme", location: "", bullets: [{ id: "1", text: "kept" }, { id: "2", text: "secret", hidden: true }] },
  ] }],
};
assert.deepEqual(checks(shown).map((c) => c.text), ["No phone", "No dates for Dev, Acme"]);
assert.equal(checks({ ...shown, header: { ...shown.header, email: "jake@" } }).find((c) => c.key === "email")?.field, "Email");
assert.ok(nameTaken(" general ", ["General"]) && !nameTaken("General roles", ["General"]));
const nothing = { header: { name: "", phone: "", email: "", location: "", links: [] }, sections: [] };
assert.ok(isBlank(nothing) && !isBlank({ ...nothing, header: { ...nothing.header, name: "Jake" } }) && !isBlank(shown));
for (const ok of ["", "linkedin.com/in/jake", "https://github.com/jake", "www.x.io:80/a?b=1", "mailto:a@b.co", "tel:+1-555-0100"]) assert.ok(!badUrl(ok), ok);
for (const bad of ["github", "https://", "linkedin/in/jake", "https:/x.com", "my site.com", "jake."]) assert.ok(badUrl(bad), bad);
assert.equal(checks({ ...shown, header: { ...shown.header, links: [{ id: "l", label: "", url: "github" }] } }).find((c) => c.key === "url l")?.spot?.field, "Web address");
assert.equal(checks({ ...shown, sections: [{ id: "c", title: "Talks", type: "custom", fields: [{ id: "f", label: "Slides", slot: "link" }], items: [{ id: "t", values: { f: "nope" }, bullets: [] }] }] }).find((c) => c.key === "url t f")?.spot?.field, "Slides");
assert.deepEqual(bulletCounts(shown), { shown: 1, hidden: 1 });
assert.equal(plainText(shown), "A\na@b.co\n\nEXPERIENCE\nDev, Acme\n- kept\n");
// The printed page, writing, job posts, comparing and borrowing.
{
  const bullet = (id: string, text: string, hidden?: boolean) => ({ id, text, hidden });
  const job = (id: string, date: string, bullets: ReturnType<typeof bullet>[]) => ({ id, title: `Job ${id}`, date, organization: "Org", location: "", bullets });
  const resume = (...items: ReturnType<typeof job>[]): ResumeData => ({
    header: { name: "N", phone: "", email: "", location: "", links: [] },
    sections: [{ id: "s", title: "Experience", type: "experience", items }],
  });
  const one = resume(
    job("a", "Aug. 2018 -- May 2021", [bullet("1", "Built a **fast** file server in C++ and Node.js"), bullet("2", "Built tools"), bullet("3", "Built docs"), bullet("4", "Secret Rust work", true)]),
    job("b", "June 2020 -- Present", []),
  );
  const lines = [
    { page: 1, text: "• Built a fast ﬁle server in C++ and Node." },
    { page: 1, text: "js" },
    { page: 1, text: "• Built tools" },
    { page: 2, text: "• Built docs" },
  ];
  const printed = printedBullets(one, lines);
  assert.deepEqual(printed.map((p) => [p.bullet.id, p.lines]), [["1", 2], ["2", 1], ["3", 1]]);
  assert.equal(linesOver(lines), 1);
  assert.equal(linesOver([...lines, { page: 2, text: "•" }]), 1);
  const notes = writingChecks(one, printed).map((c) => c.key);
  assert.deepEqual(notes, ["short-1", "verb-built"]); // May and June don't make Jake's dates "mixed"
  assert.ok(writingChecks(resume(job("a", "Aug. 2018", []), job("b", "September 2019", [])), []).some((c) => c.key === "dates"));

  const two = resume(job("a", "Aug. 2018 -- May 2021", [bullet("1", "Built a slow server"), bullet("9", "Led the team")]), job("c", "2022", [bullet("1", "Other")]));
  const changed = compare(one, two);
  assert.ok(changed.some((d) => d.there.some((t) => t.includes("Led the team"))));
  assert.equal(compare(one, one).length, 0);

  const library = [{ id: "two", name: "Two", mode: "form", data: two }];
  const bullets = borrowable(one, library, { type: "experience", itemId: "a" }, "one");
  assert.deepEqual(bullets.map((b) => b.label), ["Led the team"]); // "Other" has the id of a bullet already here
  const entries = borrowable(one, library, { type: "experience", sectionId: "s" }, "one");
  assert.deepEqual(entries.map((b) => b.label), ["Job c, Org"]);
  const took = borrow(one, { type: "experience", sectionId: "s" }, entries.map((e) => e.value));
  const added = took.data.sections[0].items[2] as (typeof one.sections)[0]["items"][0] & { bullets: { id: string }[] };
  assert.equal(added.id, "c");
  assert.notEqual(added.bullets[0].id, "1"); // already used here, so it gets its own
  assert.equal((borrow(one, { type: "experience", itemId: "a" }, [bullets[0].value]).data.sections[0].items[0] as { bullets: unknown[] }).bullets.length, 5);

  // Undo after borrowing: untouched goes, anything edited stays whole.
  const entry = { type: "experience", sectionId: "s" } as const;
  assert.deepEqual(unborrow(took.data, took.data, took.added, entry), one);
  const edited = structuredClone(took.data);
  (edited.sections[0].items[2] as { title: string }).title = "Barista lead";
  assert.deepEqual(unborrow(edited, took.data, took.added, entry), edited);
  const under = { type: "experience", itemId: "a" } as const;
  const gotBullet = borrow(one, under, [bullets[0].value]);
  assert.deepEqual(unborrow(gotBullet.data, gotBullet.data, gotBullet.added, under), one);
}

// ATS: what comes back out of the PDF, and a job post against it.
{
  const data: ResumeData = {
    header: { name: "Ana O'Neil", phone: "555-0100", email: "ana_o@x.org", location: "", links: [{ id: "l", label: "LinkedIn", url: "https://linkedin.com/in/ana" }] },
    sections: [
      { id: "s", title: "Where I've Been", type: "experience", items: [{ id: "i", title: "Full-stack Developer", organization: "Acme", date: "May 2020 -- Present", location: "",
        bullets: [{ id: "b", text: "Built **Type**Script tools on Postgres" }, { id: "h", text: "Ran Kubernetes", hidden: true }] }] },
    ],
  };
  const raw = "Ana O’Neil\n555-0100 | ana_o@x.org | LinkedIn\nWhere I’ve Been\nFull-\nstack Developer May 2020 – Present\nAcme\n• Built TypeScript tools on Postgres\n";
  const lines = raw.split("\n").map((text) => ({ page: 1, text }));
  assert.deepEqual(readback(data, raw, lines).map((p) => p.key), ["l", "head-s"]);
  const shown = structuredClone(data);
  shown.header.links[0].label = "linkedin.com/in/ana";
  assert.deepEqual(readback(shown, raw.replace("| LinkedIn", "| linkedin.com/in/ana"), lines).map((p) => p.key), ["head-s"]);
  const broken = readback(data, raw.replace("ana_o@x.org", "ana o@x.org").replace("Acme", "Ac me").replace("• Built TypeScript", "• Built Type Scr\uE001pt"), []);
  assert.deepEqual(broken.map((p) => p.key), ["chars", "email", "l", "head-s", "i", "b"]);

}

// Job posts: skills only, required apart from nice-to-have, and no soft terms.
{
  const data = { header: { name: "A", phone: "", email: "", location: "", links: [] }, sections: [
    { id: "s", title: "Experience", type: "experience" as const, items: [{ id: "i", title: "Dev", organization: "Acme", date: "2024", location: "",
      bullets: [{ id: "h", text: "Ran Kubernetes", hidden: true }] }] }] };
  const page = "Jake Ryan\nLanguages: Java, Python, C/C++, SQL (Postgres), JS, R\nReact, Node.js, Docker, Git\nbuilt full-\nstack machine\nlearning tools. I go often.";
  const post = [
    "Senior Developer at Oracle",
    "About us",
    "We love Austin, teamwork and our React culture.",
    "Minimum Qualifications",
    "Bachelor's degree in Computer Science or related field",
    "Must be authorized to work in the US without visa sponsorship.",
    "Strong communication and leadership skills. Go above and beyond. R&D group.",
    "Experience with JavaScript, PostgreSQL, full stack and .NET.",
    "Proficiency in Python, Go or Rust",
    "Experience with machine learning, Kubernetes and tools such as Snowflake, Zylo and Retool",
    "Preferred Qualifications",
    "Terraform, gRPC and AWS.",
    "Benefits",
    "Excel at your own pace. Salary $90,000.",
  ].join("\n");
  const terms = keywords(post, page, data);
  const by = Object.fromEntries(terms.map((t) => [t.term, t]));
  assert.deepEqual(terms.filter((t) => !t.preferred).map((t) => t.term).sort(),
    [".NET", "JavaScript", "Kubernetes", "Machine Learning", "PostgreSQL", "Python, Go or Rust", "Retool", "Snowflake", "Zylo", "Full Stack"].sort());
  assert.deepEqual(terms.filter((t) => t.preferred).map((t) => t.term).sort(), ["AWS", "Terraform", "gRPC"]);
  assert.equal(by.JavaScript.wrote, "JS");
  assert.equal(by.PostgreSQL.wrote, "Postgres");
  assert.equal(by["Full Stack"].status, "found");
  assert.equal(by["Machine Learning"].status, "found");
  assert.equal(by.Kubernetes.status, "hidden");
  assert.equal(by.Kubernetes.bulletId, "h");
  assert.equal(by["Python, Go or Rust"].covered, "Python"); // one requirement, not three
  assert.equal(by["Python, Go or Rust"].status, "found");
  const names = (text: string) => keywords(text, "Python").map((t) => `${t.term}:${t.status}`);
  assert.deepEqual(names("Python or Java, Docker and AWS.").sort(), ["AWS:missing", "Docker:missing", "Python or Java:found"]);
  assert.deepEqual(names("Experience with PostgreSQL, Python or Java.").sort(), ["PostgreSQL:missing", "Python or Java:found"]);
  // ordinary words are not skills
  assert.deepEqual(names("Help us make products. The rest of the team works in unity during the workday.\nYou will lead assembly of a new team and take the helm.\nWe soap, sap and elk."), []);
  assert.deepEqual(names("Build REST APIs with Make and Helm.").sort(), ["Helm:missing", "Make:missing", "REST:missing"]);
  // headings about the reader hold requirements
  assert.deepEqual(names("About us\nWe use Docker.\nAbout you\nTerraform").map((n) => n.split(":")[0]), ["Terraform"]);
  assert.deepEqual(names("Benefits\nFree lunch.\nYour toolkit\nKafka").map((n) => n.split(":")[0]), ["Kafka"]);
  // only one box filled, no headings
  assert.deepEqual(keywords("", page, undefined, "Docker and Terraform").map((t) => [t.term, t.preferred, t.status]),
    [["Docker", true, "found"], ["Terraform", true, "missing"]]);
  assert.deepEqual(keywords("We value teamwork, curiosity, ownership and excellent written communication. PhD welcome.", page), []);
  assert.equal(keywords("Experience with React is required.", "We react quickly to Spring cleaning").find((t) => t.term === "React")?.status, "missing");
}

{
  // "|" marks the caret
  const at = (s: string) => complete(s.replace("|", ""), s.indexOf("|"));
  const apply = (s: string) => {
    const text = s.replace("|", ""), r = at(s)!, c = r.items[0];
    const out = text.slice(0, r.from) + c.insert + text.slice(s.indexOf("|"));
    const caret = r.from + c.insert.length - c.back;
    return out.slice(0, caret) + "|" + out.slice(caret);
  };
  assert.equal(apply("  \\resumeI|"), "  \\resumeItem{|}");
  assert.equal(apply("\\hr|"), "\\href{|}{}");
  assert.equal(apply("\\textb|{x}"), "\\textbf|{x}");
  assert.equal(apply("  \\begin{item|"), "  \\begin{itemize}\n    \\item |\n  \\end{itemize}");
  assert.equal(apply("\\end{cen|"), "\\end{center}|");
  assert.equal(apply("\\newcommand{\\myRole}[2]{}\n\\myR|"), "\\newcommand{\\myRole}[2]{}\n\\myRole{|}{}");
  // headings come out in the shape the forms can read back
  assert.equal(apply("  \\resumeSubh|"), "  \\resumeSubheading\n    {|}{}{}{}");
  assert.equal(apply("\\resumeProj|"), "\\resumeProjectHeading\n  {\\small \\textbf{|}}{}");
  assert.equal(apply("\\resumeSubh|{x}"), "\\resumeSubheading|{x}");
  // \begin leaves the brace open so the environments are offered next
  assert.equal(apply("\\beg|"), "\\begin{|");
  assert.equal(apply("\\begin{|"), "\\begin{itemize}\n  \\item |\n\\end{itemize}");
  assert.ok(!at("\\begin{tab|"));
  for (const none of ["plain|", "a \\\\hf|", "% \\tex|", "\\hfill|", "\\item|", "\\tex|tbf", "\\zzz|", "\\|"]) assert.equal(at(none), null, none);
  assert.ok(at("50\\% \\tex|")); // an escaped percent sign is not a comment
}

{
  const bullet = (id: string, text: string, hidden?: boolean) => ({ id, text, hidden });
  const job = (id: string, title: string, b: ReturnType<typeof bullet>[]) => ({ id, title, organization: "Acme", date: "2024", location: "Austin, TX", bullets: b });
  const data: ResumeData = {
    header: { name: "Ann Lee", phone: "", email: "ann@x.io", location: "", links: [] },
    sections: [
      { id: "e", type: "experience", title: "Experience", items: [
        job("a", "Intern", [bullet("h", "Built the **office** dashboard", true), bullet("1", "Built the **office** dashboard with React")]),
        job("b", "Engineer", [bullet("2", "Built the office dashboard with React")]),
      ] },
      { id: "s", type: "skills", title: "Skills", items: [{ id: "l", label: "Languages", value: "Python, Java" }] },
    ],
  };
  const targets = formTargets(data);
  const find = (run: string, before = "", at = 0) => locate(targets, { run, before, at });
  assert.deepEqual(find("Ann Lee"), { jump: "details", field: "Full name", item: undefined });
  assert.equal(find("EXPERIENCE")!.jump, "e");
  assert.equal(find("Built the of\ufb01ce dash-")!.bullet, "1"); // a ligature and a broken word
  assert.equal(find("Built the office dashboard with React", "Built the office dashboard with React")!.bullet, "2");
  assert.equal(find("Acme", "Intern 2024 Acme Engineer 2024")!.item, "b");
  assert.equal(find(": Python, Java", "", 0.9)!.field, "Skills");
  assert.equal(find("Intern 2024", "", 0.9)!.field, "Dates"); // two fields in one run
  assert.equal(find("zebra"), null);
  const linked = formTargets({ ...data, header: { ...data.header, links: [{ id: "g", label: "github.com/ann", url: "https://github.com/ann" }] },
    sections: [{ id: "p", type: "projects", title: "Projects", items: [{ id: "k", name: "", tech: "", date: "", url: "github.com/ann/kiln", bullets: [] }] }] });
  assert.equal(locate(linked, { run: "github.com/ann/kiln", before: "", at: 0 })!.item, "k");

  const tex = "\\newcommand{\\x}{Intern}\n\\begin{document}\n% Intern\n\\section{Experience}\n\\resumeSubheading\n  {Intern}{2024}\n  \\resumeItem{Cut costs 5\\% with \\textbf{SQL}} % Intern\n\\href{http://intern.io}{\\underline{site}}\n\\end{document}";
  const lines = sourceTargets(tex);
  const line = (run: string) => locate(lines, { run, before: "", at: 0 });
  assert.equal(line("Intern"), 6);
  assert.equal(line("Cut costs 5% with"), 7);
  assert.equal(line("SQL"), 7);
  assert.equal(line("site"), 8);

  const run = (str: string, x: number, y: number) => ({ str, transform: [10, 0, 0, 10, x, y], width: 50, height: 10 });
  const runs = [run("\u2022", 0, 100), run("first", 10, 100), run("second", 10, 80)];
  assert.deepEqual(pick(runs, 35, 84), { run: "second", before: "\u2022first", at: 0.5 });
  assert.equal(pick(runs, 200, 100), null);
}

{
  // an unfamiliar two-word name that is on the page
  const [zylo] = keywords("Experience with Zylo Cloud and Retool.", "Built dashboards in Zylo Cloud").filter((t) => t.term === "Zylo Cloud");
  assert.equal(zylo.status, "found");

  const terms = keywords("Requirements\nWe need Kubernetes in production.\nPython, Go or Rust.\nPostgres", "Python");
  const by = Object.fromEntries(terms.map((t) => [t.term, t]));
  assert.equal(by.Kubernetes.sentence, "We need Kubernetes in production.");
  assert.deepEqual(by["Python, Go or Rust"].add, ["Python", "Go", "Rust"]); // never the whole phrase
  assert.deepEqual(by["Python, Go or Rust"].names, ["Python"]);
  assert.deepEqual(by.PostgreSQL.add, ["Postgres"]); // the post's spelling, so it doesn't read as "written differently"
  assert.equal(by.Kubernetes.key, "Kubernetes");
  assert.ok(mentioner("Built a service in Go, on **K8s**")("Kubernetes"));
  assert.ok(!mentioner("Go above and beyond")("Go"));

  const empty: ResumeData = { header: { name: "A", phone: "", email: "", location: "", links: [] }, sections: [] };
  const values = (d: ResumeData) => d.sections.flatMap((s) => (s.type === "skills" ? s.items.map((i) => i.value) : []));
  const first = planSkill(empty, null, "Docker", "Cloud and DevOps")!;
  const made = first.apply(empty);
  assert.deepEqual(made.sections.map((s) => [s.type, s.title]), [["skills", "Technical Skills"]]);
  assert.deepEqual(first.apply(made), made); // safe to run twice
  assert.deepEqual(first.undo(made).sections, []);
  const rowId = (made.sections[0].items[0] as { id: string }).id;
  assert.equal(planSkill(made, rowId, "docker", "Cloud and DevOps"), null); // already there
  const more = planSkill(made, rowId, "Terraform", "Cloud and DevOps")!;
  assert.deepEqual(values(more.apply(made)), ["Docker, Terraform"]);
  assert.deepEqual(values(more.undo(more.apply(made))), ["Docker"]);
  // a skills section with no rows gets the row, not a second section
  const bare: ResumeData = { ...made, sections: [{ ...made.sections[0], items: [] } as ResumeData["sections"][number]] };
  const row = planSkill(bare, null, "Git", "Tools")!;
  assert.equal(row.apply(bare).sections.length, 1);
  assert.equal(row.undo(row.apply(bare)).sections.length, 1);
  assert.equal(keywords("• Experience with Kubernetes.", "x")[0].sentence, "Experience with Kubernetes.");
  const rows = [{ id: "1", label: "Languages", value: "" }, { id: "2", label: "Developer Tools", value: "" }, { id: "3", label: "Frameworks", value: "" }];
  assert.equal(rankRows(rows, "Frameworks and libraries")[0].id, "3");
  assert.equal(rankRows(rows, "Tools")[0].id, "2");
  assert.equal(rankRows(rows, "Cloud and DevOps")[0].id, "2");
}

{
  const wants = asks("Requirements\nDocker and Kafka.\nPython, Go or Rust.\nPreferred\nRedis");
  const data = (value: string, hidden = ""): ResumeData => ({
    header: { name: "A", phone: "", email: "", location: "", links: [] },
    sections: [
      { id: "s", title: "Skills", type: "skills", items: [{ id: "r", label: "Tools", value }] },
      { id: "e", title: "Experience", type: "experience", items: [{ id: "i", title: "Dev", organization: "X", location: "", date: "", bullets: [{ id: "b", text: hidden, hidden: true }] }] },
    ],
  } as ResumeData);
  const scored = (id: string, value: string, hidden?: string) => {
    const has = versionText(data(value, hidden));
    return { id, name: id, terms: wants.map((w) => ({ key: w.key, name: w.name, preferred: w.preferred, on: has(w) !== undefined })) };
  };
  const all = [scored("one", "Docker", "Kafka"), scored("two", "Docker, Rust, Redis"), scored("me", "Go, Docker"), scored("tie", "Kafka, Python")];
  const either = wants.find((w) => w.options)!;
  assert.equal(versionText(data("Rust"))(either), "Rust");
  const out = rank(all, [], "me");
  assert.deepEqual(out.map((v) => [v.id, v.rank, v.required[0], v.preferred[0]]), [["two", 1, 2, 1], ["me", 2, 2, 0], ["tie", 2, 2, 0], ["one", 4, 1, 0]]);
  const [top] = rank(all, ["Docker"], "me");
  assert.deepEqual([top.id, top.required], ["tie", [2, 2]]);
}

// a name the PDF broke with a hyphen
assert.equal(keywords("Kubernetes", "Ran Kuber-\nnetes")[0].status, "found");

{
  // text read from a PDF, as a LaTeX version is ranked
  const has = textHas("Ran Kuber-\nnetes and Rust\n");
  assert.deepEqual(asks("Kubernetes.\nPython, Go or Rust.\nDocker.").map(has), ["Kubernetes", "Rust", undefined]);
}

console.log("logic ok");

assert.equal(freeName("Jo resume", []), "Jo resume");
assert.equal(freeName("Jo resume", ["jo resume", "Jo resume 2"]), "Jo resume 3");
assert.equal(unmark("Built **a fast** *thing*, ***now***; C* and 5 * 3 * 2 and **kwargs"), "Built a fast thing, now; C* and 5 * 3 * 2 and **kwargs");

// The preview follows the cursor: which runs on the page print a field.
{
  const role = blankSection("experience");
  const item = role.items[0] as unknown as { id: string; title: string; organization: string; bullets: { id: string; text: string }[] };
  item.title = "Engineer";
  item.organization = "Acme";
  item.bullets = [{ id: "b1", text: "Built the billing service in Go and cut costs" }, { id: "b2", text: "Built the search page" }, { id: "b3", text: "" }];
  const d: ResumeData = { header: { name: "Ada", phone: "", email: "", location: "", links: [] }, sections: [role] };
  const page = ["Ada", role.title, "Engineer", "Acme", "Built the billing service in Go", "and cut costs", "Built the search page"]
    .map((str) => ({ str, transform: [1, 0, 0, 10, 0, 0], width: 100, height: 10 }));
  const at = (bullet?: string, field?: string) => printedAt(d, page, { jump: role.id, item: item.id, bullet, field }).map((i) => page[i].str);
  assert.deepEqual(at("b1"), ["Built the billing service in Go", "and cut costs"], "a wrapped bullet is both its lines");
  assert.deepEqual(at("b2"), ["Built the search page"]);
  assert.equal(at("b3")[0], "Engineer", "a blank bullet points at its entry");
  assert.deepEqual(at(undefined, "Company or organization"), ["Acme"]);
  item.bullets[1].text = "Built the search page for shoppers"; // typed, not yet on the page
  assert.deepEqual(at("b2"), ["Built the search page"], "mid-typing: the line as the page still has it");
  assert.deepEqual(printedAt(d, page, { jump: "details", field: "Full name" }), [0]);
  assert.deepEqual(printedAt(d, [], { jump: "details", field: "Full name" }), []);
}
{
  const role = blankSection("experience");
  const item = role.items[0] as unknown as { date: string; bullets: { id: string; text: string }[] };
  item.date = "Aug. 2018";
  item.bullets = ["1", "2", "3"].map((id) => ({ id, text: `Developed thing ${id}` }));
  const other = blankSection("experience");
  (other.items[0] as unknown as { date: string }).date = "September 2019";
  const third = blankSection("experience");
  (third.items[0] as unknown as { date: string }).date = "Jan 2020";
  const fourth = blankSection("experience");
  (fourth.items[0] as unknown as { date: string }).date = "Feb 2021";
  const notes = writingChecks({ header: { name: "", phone: "", email: "", location: "", links: [] }, sections: [other, role, third, fourth] }, []);
  assert.deepEqual(notes.find((n) => n.key === "verb-developed")!.each!.map((e) => e.spot.bullet), ["1", "2", "3"]);
  assert.equal(notes.find((n) => n.key === "dates")!.spot!.field, "Dates");
  assert.equal(notes.find((n) => n.key === "dates")!.spot!.jump, other.id, "the odd style out");
}

// LaTeX mode: the caret's line, or the nearest printed one above it.
{
  const tex = ["\\documentclass{article}", "\\begin{document}", "\\section{Experience}", "  \\resumeItem{Built the search page}", "  % a note", "", "  \\resumeItem{Cut costs}", "\\end{document}"].join("\n");
  const page = ["Experience", "Built the search page", "Cut costs"].map((str) => ({ str, transform: [1, 0, 0, 10, 0, 0], width: 100, height: 10 }));
  const at = (line: number) => printedLine(tex, page, line).map((i) => page[i].str);
  assert.deepEqual(at(4), ["Built the search page"]);
  assert.deepEqual(at(6), ["Built the search page"], "a blank line points above");
  assert.deepEqual(at(7), ["Cut costs"]);
  assert.deepEqual(at(1), [], "nothing in the preamble");
}

// Mid-word edit: the page is one compile behind the form, and the bullet's own line must still be found.
{
  const data = { header: { name: "Jake", links: [] }, sections: [{ id: "s", type: "experience", title: "Experience", items: [{ id: "i", title: "Engineer", bullets: [{ id: "b", text: "Built a new search page" }] }] }] } as unknown as Parameters<typeof printedAt>[0];
  const page = ["Experience", "Engineer", "Built the search page"].map((str) => ({ str, transform: [1, 0, 0, 10, 0, 0], width: 100, height: 10 }));
  assert.deepEqual(printedAt(data, page, { jump: "s", item: "i", bullet: "b" }).map((i) => page[i].str), ["Built the search page"]);
}

// "Choose bullets to hide": the bullets past page one, or the last one when only other text spills.
{
  const data = { header: { name: "Jake", links: [] }, sections: [{ id: "s", type: "experience", title: "Experience", items: [{ id: "i", title: "Engineer", organization: "Acme", date: "", location: "", bullets: [
    { id: "a", text: "Built the search page" }, { id: "b", text: "Cut the hosting costs in half" }] }] }] } as unknown as Parameters<typeof printedBullets>[0];
  const spots = (...lines: [number, string][]) => trimSpots(printedBullets(data, lines.map(([page, text]) => ({ page, text })))).map((s) => s.bullet);
  assert.deepEqual(spots([1, "Built the search page"], [2, "Cut the hosting costs in half"]), ["b"]);
  assert.deepEqual(spots([1, "Built the search page"], [1, "Cut the hosting"], [2, "costs in half"]), ["b"], "straddles the break");
  assert.deepEqual(spots([1, "Built the search page"], [1, "Cut the hosting costs in half"], [2, "Technical Skills"]), ["b"], "only skills spill");
  assert.deepEqual(spots([2, "Technical Skills"]), []);
}

// History: one line on what each snapshot changed.
{
  const item = (id: string, title: string, ...bullets: string[]) => ({ id, title, organization: "Acme", date: "", location: "", bullets: bullets.map((text, i) => ({ id: id + i, text })) });
  const state = (items: ReturnType<typeof item>[], name = "Jake") =>
    ({ mode: "form" as const, source: null, data: { header: { name, phone: "", email: "", location: "", links: [] }, sections: [{ id: "s", type: "experience", title: "Experience", items }] } as unknown as ResumeData });
  const two = state([item("i", "Engineer", "Built search", "Cut costs")]);
  assert.equal(changed(two, two), "No text changes");
  assert.equal(changed(two, state([item("i", "Engineer", "Built fast search", "Cut costs")])), "1 bullet changed in Engineer");
  assert.equal(changed(two, state([item("i", "Engineer", "Cut costs", "Built search")])), "Reordered Experience");
  assert.equal(changed(two, state([item("i", "Engineer", "Built search")], "Ana")), "Details: 1 changed · 1 bullet removed in Engineer");
  const hidden = state([item("i", "Engineer", "Built search", "Cut costs")]);
  (hidden.data.sections[0].items[0] as { bullets: { hidden?: boolean }[] }).bullets[1].hidden = true;
  assert.equal(changed(two, hidden), "1 bullet removed in Engineer");
  assert.equal(changed(two, state([item("i", "Engineer", "Built **search**", "Cut costs")])), "Bold or italic changed");
  const both = state([item("i", "Engineer", "Built search", "Cut costs"), item("j", "Intern", "Built search")]);
  assert.equal(changed(two, both), "Added Intern");
  assert.equal(changed(both, two), "Removed Intern");
  assert.equal(changed(both, state([item("j", "Intern", "Built search"), item("i", "Engineer", "Built search", "Cut costs")])), "Reordered Experience");
  // The same bullet under two jobs stays with its own job.
  const moved = compare(both.data, state([item("i", "Engineer", "Built search", "Cut costs"), item("j", "Intern")]).data);
  assert.deepEqual(moved.map((g) => [g.short, g.here, g.there]), [["Intern", ["- Built search"], []]]);
  // Renaming a section changes its heading only, and two jobs of one name stay apart.
  const renamed = { ...both.data, sections: [{ ...both.data.sections[0], title: "Work" }] } as ResumeData;
  assert.ok(compare(both.data, renamed).every((g) => !g.entry));
  const twins = state([item("x", "Intern", "One"), item("y", "Intern", "Two")]), other = state([item("p", "Intern", "One"), item("q", "Intern", "Two, more")]);
  assert.equal(compare(twins.data, other.data).length, 1);
  const [mine] = partners(["- Built fast search", "- Cut costs"], ["- Hired two people", "- Built search"]);
  assert.deepEqual(mine, ["- Built search", undefined]);
  const tex = (source: string) => ({ ...two, mode: "source" as const, source });
  assert.equal(changed(tex("a\nb"), tex("a\nc")), "LaTeX: 1 line changed");
  assert.equal(changed(two, tex("a")), "Switched to LaTeX");
}

// A job post's list marker must not change what is read from the line.
{
  const names = (mark: string) => asks(`Requirements\n${mark}React and TypeScript\n${mark}Excel in a fast-paced team\n${mark}Go above and beyond`).map((w) => w.name);
  for (const mark of ["", "• ", "- ", "* ", "– ", "  - ", "1. "]) assert.deepEqual(names(mark), ["React", "TypeScript"], JSON.stringify(mark));
  assert.deepEqual(asks("Build web apps. - React and TypeScript").map((w) => w.name), ["React", "TypeScript"], "marker mid-line");
  assert.equal(asks("- React and TypeScript")[0].sentence, "React and TypeScript");
  assert.ok(mentioner("- React and TypeScript dashboards")("React"), "resume bullet");
}

// The job's title says what the role is; only the tools in it are asked for.
{
  const names = (post: string) => asks(post).map((w) => w.name);
  for (const title of ["Backend Software Engineer", "Senior Full Stack Developer (Remote)", "Software Engineer, Backend", "DevOps Engineer - Austin, TX", "Frontend Developer at Acme"])
    assert.deepEqual(names(`${title}\nRequirements\n- Python`), ["Python"], title);
  assert.deepEqual(names("Senior React Developer"), ["React"]);
  for (const post of ["We're looking for a Backend Engineer to join our team", "Job Title: Backend Engineer", "As a Full Stack Developer, you will ship.", "UI/UX Designer",
    "Frontend or Backend Engineer", "We are hiring a Frontend or Backend Engineer.", "You will work with QA engineers and UX designers.", "Backend Software Engineers wanted."])
    assert.deepEqual(names(post), [], post);
  assert.deepEqual(names("Backend engineering experience"), ["Backend"]);
  assert.deepEqual(names("- Lead UX Research"), ["UX"]);
  assert.deepEqual(names("We're hiring a Senior React Developer"), ["React"]);
  assert.deepEqual(names("Backend Engineer\n- Experience as a Backend Developer"), ["Backend"], "asked for in the body");
}

// Bold and italic: the stars go around whole words, and are never left where they would print.
{
  const on = (text: string, from: number, to: number, bit: 1 | 2) => toggleMark(text, from, to, bit)?.text;
  assert.equal(on("Built fast search", 6, 10, 2), "Built **fast** search");
  assert.equal(on("Built fast search", 7, 8, 1), "Built *fast* search", "part of a word takes the word");
  assert.equal(on("Built fast search", 6, 11, 2), "Built **fast** search", "a trailing space stays outside");
  assert.equal(on("Built **fast** search", 8, 12, 2), "Built fast search", "off again");
  assert.equal(on("Built **fast** search", 8, 12, 1), "Built ***fast*** search");
  assert.equal(on("Built ***fast*** search", 9, 13, 2), "Built *fast* search");
  assert.equal(on("A **very fast** search", 9, 13, 2), "A very fast search", "part of a run changes the run");
  assert.equal(on("Built **fast** search", 0, 12, 2), "**Built fast** search");
  assert.equal(on("Built  search", 6, 6, 2), undefined, "no word at the caret");
  assert.equal(on("Used C* daily", 5, 7, 2), undefined);
  assert.deepEqual(toggleMark("go", 0, 2, 2), { text: "**go**", from: 2, to: 4 });
}

// A template's placeholder target must not pass as a working link.
{
  for (const cut of ["https://linkedin.com/in/...", "https://github.com/…", "https://github.com/.../repo"]) assert.match(urlProblem(cut), /incomplete/, cut);
  assert.equal(urlProblem("https://github.com/o/r/compare/main...dev"), "");
  const data = { header: { name: "J", email: "a@b.co", phone: "1", location: "", links: [{ id: "l", label: "linkedin.com/in/jake", url: "https://linkedin.com/in/..." }] }, sections: [] } as unknown as ResumeData;
  assert.deepEqual(checks(data).map((c) => [c.key, c.spot?.field]), [["url l", "Web address"]]);
}
