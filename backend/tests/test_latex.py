from pathlib import Path
import io
from concurrent.futures import ThreadPoolExecutor
import subprocess

import pdfplumber
import pytest

from app import latex

NASTY = r"C# R&D 50% $1M snake_case ~ \ {} ^ é – | a--b [x] <<y>> `t`"


def resume(text):
    return {
        "header": {
            "name": text, "phone": "", "email": "", "location": "",
            "links": [{"id": "1", "label": "site", "url": "https://ex.com/a b?q=1&r=50%25#f_~"},
                      {"id": "2", "label": "evil", "url": "javascript:alert(1)"}],
        },
        "sections": [
            {"id": "s", "title": "Experience", "type": "experience", "items": [
                {"id": "i", "title": text, "date": "", "organization": "", "location": "",
                 "bullets": [{"id": "b", "text": text}, {"id": "c", "text": "  "}]}]},
            {"id": "e", "title": "Empty", "type": "skills", "items": [{"id": "k", "label": "", "value": ""}]},
        ],
    }  # fmt: skip


def test_escape():
    assert latex.esc("C# R&D 50% $1M snake_case") == r"C\# R\&D 50\% \$1M snake\_case"
    assert latex.esc("~ \\ {} ^") == r"\textasciitilde{} \textbackslash{} \{\} \textasciicircum{}"
    assert latex.esc("é – |") == r"é – \textbar{}"
    assert latex.esc("a\n\nb\x00") == "a b"


@pytest.mark.parametrize("url", ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "", "not a url"])
def test_bad_urls(url):
    assert latex.safe_url(url) is None


def test_urls():
    assert latex.safe_url("github.com/me") == "https://github.com/me"
    assert latex.safe_url("mailto:a@b.co") == "mailto:a@b.co"
    assert latex.safe_url("https://x.io/a}b\\c") == "https://x.io/a\\%7Db\\%5Cc"


def test_real_compile_prints_text_as_typed():
    pdf, warnings = latex.compile_tex(latex.render(resume(NASTY)))
    with pdfplumber.open(io.BytesIO(pdf)) as doc:
        text = doc.pages[0].extract_text()
        uris = [h["uri"] for h in doc.pages[0].hyperlinks]
    assert NASTY in text
    assert uris == ["https://ex.com/a%20b?q=1&r=50%25#f_~"]
    assert "evil" in text and "Empty" not in text and not warnings


@pytest.mark.parametrize("kind,fields", [
    ("education", ["organization", "location", "title", "date"]),
    ("experience", ["title", "date", "organization", "location"]),
    ("projects", ["name", "tech", "date", "url"]),
])  # fmt: skip
def test_sparse_entries_compile(kind, fields):
    items = [
        {"id": f, **{k: "x" if k == f else "" for k in fields}, "bullets": []} for f in [*fields, "none"]
    ] + [{"id": "b", **dict.fromkeys(fields, ""), "bullets": [{"id": "1", "text": "only a bullet"}]}]
    data = resume("")
    data["sections"] = [{"id": "s", "title": "", "type": kind, "items": items}]
    latex.compile_tex(latex.render(data))


def test_blank_resume_compiles():
    blank = {"header": {"name": "", "phone": "", "email": "", "location": "", "links": []}, "sections": []}
    assert latex.compile_tex(latex.render(blank))[0].startswith(b"%PDF")


def test_error_line_and_warnings():
    doc = "\\documentclass[11pt]{article}\n\\begin{document}\n%s\n\\end{document}\n"
    with pytest.raises(latex.CompileError) as err:
        latex.compile_tex(doc % "\\oops")
    assert (err.value.detail, err.value.line) == ("Undefined control sequence", 3)
    assert "U+4E2D" in latex.compile_tex(doc % "中")[1][0]


@pytest.mark.parametrize("stderr,runs", [
    ("error: resume.tex:3: ! LaTeX Error: File `x.sty' not found.", 2),
    ("error: resume.tex:3: Undefined control sequence", 1),
    ('error: failed to open input file "tectonic-format-latex.tex"', 2),
])  # fmt: skip
def test_network_only_for_missing_files(monkeypatch, stderr, runs):
    calls = []

    def fake(exe, cwd, extra, timeout):
        calls.append(extra)
        return subprocess.CompletedProcess([], 1, "", stderr)

    monkeypatch.setattr(latex, "_run", fake)
    with pytest.raises(latex.CompileError):
        latex.compile_tex("x")
    assert len(calls) == runs and calls[0] == ["--only-cached"]


def test_hidden_bullets_stay_off_the_page():
    out = latex._bullets([{"id": "a", "text": "kept"}, {"id": "b", "text": "secret", "hidden": True}], {})
    assert "kept" in out and "secret" not in out


def test_long_resume_runs_onto_page_two_without_squeezing():
    import io
    import pdfplumber
    from app import importer

    data, _ = importer.parse_pdf((Path(__file__).parent / "jake.pdf").read_bytes())
    bullets = next(s for s in data["sections"] if s["type"] == "experience")["items"][0]["bullets"]

    def measure():
        pdf, _ = latex.compile_tex(latex.render(data), single_pass=True)
        with pdfplumber.open(io.BytesIO(pdf)) as doc:
            tops = [line["top"] for line in doc.pages[0].extract_text_lines()]
            gaps = sorted(b - a for a, b in zip(tops, tops[1:]))
            return len(doc.pages), gaps[len(gaps) // 2]

    pages, gap = measure()
    bullets += [{"id": f"x{i}", "text": "One more line of work"} for i in range(8)]
    longer, longer_gap = measure()
    assert (pages, longer) == (1, 2) and abs(gap - longer_gap) < 0.5


def test_bold_and_italic_marks():
    assert latex.rich("Built **a fast** *one*, ***now***.") == (
        r"Built \textbf{a fast} \emph{one}, \textbf{\emph{now}}."
    )
    for literal in ("C* and A*", "5 * 3 * 2", "*args, **kwargs", "a*b*c"):
        assert latex.rich(literal) == latex.esc(literal)


def _page(pdf: bytes):
    with pdfplumber.open(io.BytesIO(pdf)) as doc:
        words = [
            (w["text"], w["fontname"].split("+")[-1], round(w["x0"]), round(w["top"]))
            for p in doc.pages
            for w in p.extract_words(extra_attrs=["fontname"])
        ]
        positions = [(w["x0"], w["top"]) for p in doc.pages for w in p.extract_words(extra_attrs=["fontname"])]
        return len(doc.pages), words, positions, [h["uri"] for h in doc.hyperlinks]


def test_precompiled_preamble_prints_the_same_page():
    symbols = 'quote " back \\ tilde ~ hat ^ bar | less < more > brace {} dollar $ amp & hash # pct % under _ tick ` [x]'
    accents = "é ñ ü ç ø ß Ł “curly” ‘single’ – — -- '' ,, ∼ ✓ 中"
    bullets = [{"id": str(n), "text": t} for n, t in enumerate(
        [symbols, accents, "**bold** *italic* ***both***", *["filler line of work to fill the page"] * 45]
    )]
    data = {
        "header": {"name": "José Ñúñez", "phone": "1", "email": "a_b@x.org", "location": "Zürich",
                   "links": [{"id": "l", "label": "site", "url": "https://x.org/a?b=1&c=2#d"}]},
        "sections": [
            {"id": "s", "type": "projects", "title": "Projects & Things", "items": [
                {"id": "i", "name": "Thing", "tech": "C#, F#", "date": "2020", "url": "https://x.org", "bullets": bullets}]},
            {"id": "k", "type": "skills", "title": "Skills", "items": [{"id": "j", "label": "Lang", "value": "C++"}]},
        ],
    }  # fmt: skip
    fitted = {"x": 3, "w": -6, "y": 4, "h": 10, "gaps": {"wrap": 0.4, "bullet>bullet": 1.0}, "bigProjects": True,
              "contacts": ["email", "phone"], "rigid": True}  # fmt: skip
    sources = [latex.render(data), latex.render(data | {"layout": fitted})]
    plain = [latex.compile_tex(s, single_pass=True) for s in sources]
    assert latex.build_format() is not None
    for source, (pdf, warnings) in zip(sources, plain):
        exe = latex.find_tectonic()
        body = latex._UNICODE + source[len(latex.PREAMBLE) :]
        fast_pdf, fast_warnings = latex._compile(exe, body, ["--reruns", "0", "--format", str(latex.format_path(exe))])
        pages, words, positions, links = _page(pdf)
        fast = _page(fast_pdf)
        assert pages == 2 and fast[0] == pages and fast[3] == links
        assert [w[:2] for w in fast[1]] == [w[:2] for w in words]
        assert all(abs(a - c) < 0.3 and abs(b - d) < 0.3 for (a, b), (c, d) in zip(positions, fast[2]))
        assert fast_warnings == warnings and any("font cannot print" in w for w in warnings)


def test_broken_format_falls_back_to_a_plain_compile():
    exe = latex.find_tectonic()
    bad = latex.format_path(exe)
    bad.parent.mkdir(exist_ok=True)
    bad.write_bytes(b"not a format")
    pdf, _ = latex.compile_tex(latex.render(resume("Fallback works")), single_pass=True)
    assert pdf.startswith(b"%PDF") and not bad.exists()


def test_warm_spare_prints_the_same_page_and_recovers(monkeypatch):
    assert latex.build_format() is not None
    monkeypatch.setattr(latex, "SPARES", True)
    monkeypatch.setattr(latex, "REFILL_AFTER", 0)
    used = []
    finish = latex._Spare.finish
    monkeypatch.setattr(latex._Spare, "finish", lambda self, body: used.append(1) or finish(self, body))
    text = 'é “quoted” ~ \\ { } & % ✓ **bold** *italic*'
    wide = resume(text) | {"layout": {"x": 0, "w": -8, "y": 0, "h": 0}}
    try:
        for data in (resume(text), wide):
            source = latex.render(data)
            pdf, warnings = latex.compile_tex(source, single_pass=True)
            for attempt in range(2):  # the first call leaves a spare behind, the second uses it
                fast, fast_warnings = latex.compile_tex(source, single_pass=True, live=True)
                latex._refill_timer.join()
                assert _page(fast)[1] == _page(pdf)[1] and _page(fast)[3] == _page(pdf)[3]
                assert fast_warnings == warnings and any("cannot print" in w for w in warnings)
        assert len(used) == 2  # one per layout: a spare for another layout is never used
        latex._spare.proc.kill()
        latex._spare.proc.wait()
        assert latex.compile_tex(source, single_pass=True, live=True)[0].startswith(b"%PDF")
        with ThreadPoolExecutor(2) as pool:
            both = list(pool.map(lambda _: latex.compile_tex(source, single_pass=True, live=True), range(2)))
        assert all(_page(p)[1] == _page(pdf)[1] for p, _ in both)
    finally:
        latex.stop_spares()
    assert latex._spare is None
