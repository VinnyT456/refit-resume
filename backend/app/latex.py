"""ResumeData (plain text) -> LaTeX using Jake's preamble, and compile with Tectonic."""

import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
from pathlib import Path
from urllib.parse import quote

from . import store

TEMPLATE = Path(__file__).parent / "templates" / "jake.tex"
PREAMBLE = TEMPLATE.read_text(encoding="utf-8").split("\\begin{document}")[0]

# LaTeX's list and heading spacing can shrink, so a page that is slightly too long gets squashed to fit.
# These are the article/11pt values with only the "minus" parts removed: a long resume runs onto page two.
PREAMBLE += r"""
\makeatletter
\def\@listi{\leftmargin\leftmargini \parsep 4.5pt plus 2pt \topsep 9pt plus 3pt \itemsep 4.5pt plus 2pt}
\let\@listI\@listi
\def\@listii{\leftmargin\leftmarginii \labelwidth\leftmarginii \advance\labelwidth-\labelsep
  \topsep 4.5pt plus 2pt \parsep 2pt plus 1pt \itemsep\parsep}
\partopsep 3pt plus 1pt
\@beginparpenalty=10000 % never leave an entry's heading at the foot of a page without its bullets
\makeatother
\titlespacing*{\section}{0pt}{3.5ex plus 1ex}{2.3ex plus .2ex}
"""

_SPECIAL = {
    "\\": r"\textbackslash{}",
    "{": r"\{",
    "}": r"\}",
    "$": r"\$",
    "&": r"\&",
    "#": r"\#",
    "%": r"\%",
    "_": r"\_",
    "^": r"\textasciicircum{}",
    "~": r"\textasciitilde{}",
    "\u223c": r"$\sim$",  # text fonts lack it, so it would silently vanish
    "|": r"\textbar{}",
    "<": r"\textless{}",
    ">": r"\textgreater{}",
    '"': r"\textquotedbl{}",
    "`": r"\textasciigrave{}",
    # braced so they are never read as an optional argument after \item or \\
    "[": "{[}",
    "]": "{]}",
}
# The second group breaks font ligatures (--, '', ,,) so text prints as typed.
_ESCAPE = re.compile(r"""([\\{}$&#%_^~|<>"`\[\]\u223c])|(-(?=-)|'(?=')|,(?=,))""")


def clean(s: str) -> str:
    """One line of printable text: no newlines, control characters or surrogates."""
    s = unicodedata.normalize("NFC", s or "")
    s = "".join(" " if c.isspace() else c for c in s if c.isspace() or unicodedata.category(c) not in ("Cc", "Cs"))
    return " ".join(s.split())


def esc(s: str) -> str:
    return _ESCAPE.sub(lambda m: _SPECIAL[m[1]] if m[1] else m[2] + r"\/", clean(s))


# *italic*, **bold**, ***both***: the stars must hug the words, so "C*", "5 * 3" and "**kwargs" print as typed.
_MARK = re.compile(r"(?<![\w*])(\*{1,3})(?=[^\s*])(.+?)(?<=[^\s*])\1(?![\w*])")


def rich(s: str) -> str:
    """esc() for bullets and paragraphs, where stars mark bold and italic."""
    s, out, at = clean(s), "", 0
    for m in _MARK.finditer(s):
        inner = esc(m[2])
        if len(m[1]) != 2:
            inner = rf"\emph{{{inner}}}"
        if len(m[1]) != 1:
            inner = rf"\textbf{{{inner}}}"
        # keep the spaces around a marked run, which esc() would trim
        before = s[at : m.start()]
        out += _spaced(before) + inner
        at = m.end()
    return out + _spaced(s[at:])


def _spaced(s: str) -> str:
    return (" " if s[:1] == " " else "") + esc(s) + (" " if s[-1:] == " " and s.strip() else "")


def safe_url(url: str) -> str | None:
    """Escaped URL for \\href, or None unless it is http, https or mailto."""
    url = clean(url)
    if not url:
        return None
    scheme = re.match(r"([A-Za-z][A-Za-z0-9+.-]*):", url)
    if scheme and "." not in scheme[1]:
        if scheme[1].lower() not in ("http", "https", "mailto"):
            return None
    elif re.match(r"[\w-]+(\.[\w-]+)+([/:?#]|$)", url):
        url = "https://" + url
    else:
        return None
    url = quote(url, safe="!#%&'()*+,-./:;=?@[]_~")
    return re.sub(r"([%#&])", r"\\\1", url)


def _link(text: str, url: str) -> str:
    """`text` is already escaped."""
    target = safe_url(url)
    return rf"\href{{{target}}}{{\underline{{{text}}}}}" if target else text


def _gap(layout: dict, key: str) -> str:
    """Extra space, measured from an imported PDF (see fit.py)."""
    bp = layout.get("gaps", {}).get(key, 0)
    return f"\\vspace{{{bp:.2f}bp}}\n" if abs(bp) >= 0.05 else ""


def _header(h: dict, order: list[str]) -> str:
    found = {}
    if esc(h["phone"]):
        found["phone"] = esc(h["phone"])
    if esc(h["email"]):
        found["email"] = _link(esc(h["email"]), "mailto:" + clean(h["email"]))
    if esc(h["location"]):
        found["location"] = esc(h["location"])
    for link in h["links"]:
        label = esc(link["label"]) or esc(link["url"])
        if label:
            found[link["id"]] = _link(label, link["url"])
    links = [found[link["id"]] for link in h["links"] if link["id"] in found]
    contacts = []
    for slot in order:
        slot = slot if slot in ("phone", "email", "location") else "link"  # early layouts stored link ids
        if slot == "link" and links:
            contacts.append(links.pop(0))
        elif slot != "link" and slot in found:
            contacts.append(found.pop(slot))
    contacts += [found[k] for k in ("phone", "email", "location") if k in found and found[k] not in contacts] + links
    lines = []
    if esc(h["name"]):
        lines.append(rf"\textbf{{\Huge \scshape {esc(h['name'])}}}")
    if contacts:
        lines.append(r"\small " + " $|$ ".join(contacts))
    if not lines:
        return ""
    return "\\begin{center}\n    " + " \\\\ \\vspace{1pt}\n    ".join(lines) + "\n\\end{center}\n"


def _table(rows: list[str]) -> str:
    """\\resumeSubheading with an empty row left out."""
    return (
        "\\vspace{-2pt}\\item\n\\begin{tabular*}{0.97\\textwidth}[t]{l@{\\extracolsep{\\fill}}r}\n"
        + "".join(f"  {row} \\\\\n" for row in rows)
        + "\\end{tabular*}\\vspace{-7pt}\n"
    )


def _bullets(bullets: list[dict], layout: dict, after: str = "sub") -> str:
    items = [f"  \\resumeItem{{{rich(b['text'])}}}\n" for b in bullets if not b.get("hidden") and esc(b["text"])]
    if not items:
        return ""
    between = _gap(layout, "bullet>bullet")
    return _gap(layout, f"{after}>bullet") + "\\resumeItemListStart\n" + between.join(items) + "\\resumeItemListEnd\n"


def _entry(kind: str, it: dict, layout: dict) -> str:
    f = {k: esc(v) for k, v in it.items() if isinstance(v, str) and k != "url"}
    rows = []
    if kind == "projects":
        name = f["name"] or (esc(it["url"]) if safe_url(it["url"]) else "")
        left = []
        if name:
            left.append(_link(rf"\textbf{{{name}}}", it["url"]))
        if f["tech"]:
            left.append(rf"\emph{{{f['tech']}}}")
        if left or f["date"]:
            rows.append(r"\small " + " $|$ ".join(left) + " & " + f["date"])
        if rows:
            text = " $|$ ".join(left)
            if layout.get("bigProjects"):  # name at body size, only the tech list small
                text = text.replace(r"\emph{", r"\small\emph{")
                head = f"\\vspace{{-2pt}}\\item\n\\begin{{tabular*}}{{0.97\\textwidth}}{{l@{{\\extracolsep{{\\fill}}}}r}}\n  {text} & {f['date']} \\\\\n\\end{{tabular*}}\\vspace{{-7pt}}\n"
            else:
                head = f"\\resumeProjectHeading\n  {{\\small {text}}}{{{f['date']}}}\n"
        else:
            head = ""
    else:
        if kind == "education":
            pairs = [(f["organization"], f["location"]), (f["title"], f["date"])]
        else:
            pairs = [(f["title"], f["date"]), (f["organization"], f["location"])]
        if all(a or b for a, b in pairs):  # the usual case: Jake's own macro, for identical spacing
            args = "".join(f"{{{x}}}" for pair in pairs for x in pair)
            return f"\\resumeSubheading\n  {args}\n" + _bullets(it["bullets"], layout)
        for i, (a, b) in enumerate(pairs):
            if a or b:
                if i == 0:
                    rows.append((rf"\textbf{{{a}}}" if a else "") + " & " + b)
                else:
                    rows.append(
                        (rf"\textit{{\small {a}}}" if a else "") + " & " + (rf"\textit{{\small {b}}}" if b else "")
                    )
        head = _table(rows) if rows else ""
    bullets = _bullets(it["bullets"], layout, "proj" if kind == "projects" else "sub")
    if not head and not bullets:
        return ""
    return (head or "\\item\n") + bullets


def _custom(section: dict, it: dict, layout: dict) -> str:
    """An entry of a section the user laid out: each field says where on the heading it goes."""
    at: dict[str, list[str]] = {}
    for field in section["fields"]:
        value = clean(it["values"].get(field["id"], ""))
        if value:
            at.setdefault(field["slot"], []).append(value)
    url = next((u for u in at.get("link", []) if safe_url(u)), "")
    titles = [esc(v) for v in at.get("title", [])] or ([esc(url)] if url else [])
    left = [_link(rf"\textbf{{{t}}}", url if i == 0 else "") for i, t in enumerate(titles)]
    left += [rf"\emph{{{esc(v)}}}" for v in at.get("detail", [])]
    one = (" $|$ ".join(left), esc(", ".join(at.get("right", []))))
    under = esc(", ".join(at.get("sub", []))), esc(", ".join(at.get("subright", [])))
    two = (rf"\textit{{\small {under[0]}}}" if under[0] else "", rf"\textit{{\small {under[1]}}}" if under[1] else "")
    if any(two):
        head = _table([f"{a} & {b}" for a, b in (one, two) if a or b])
    elif any(one):
        head = f"\\resumeProjectHeading\n  {{\\small {one[0]}}}{{{one[1]}}}\n"
    else:
        head = ""
    bullets = _bullets(it["bullets"], layout, "sub" if any(two) else "proj") if section.get("bullets", True) else ""
    if not head and not bullets:
        return ""
    return (head or "\\item\n") + bullets


def _entry_of(section: dict, it: dict, layout: dict) -> str:
    return _custom(section, it, layout) if section["type"] == "custom" else _entry(section["type"], it, layout)


def _plain_list(body: str) -> str:
    return "\\begin{itemize}[leftmargin=0.15in, label={}]\n" + body + "\\end{itemize}\n"


def _section(s: dict, layout: dict) -> str:
    kind = s["type"]
    if kind == "skills":
        lines = []
        for it in s["items"]:
            label, value = esc(it["label"]), esc(it["value"])
            if label or value:
                lines.append((rf"\textbf{{{label}}}" if label else "{}") + (": " if label and value else "") + value)
        body = _plain_list("\\small{\\item{\n" + " \\\\\n".join(lines) + "\n}}\n") if lines else ""
    elif kind == "text":
        lines = [f"\\small{{\\item{{{rich(it['text'])}}}}}\n" for it in s["items"] if esc(it["text"])]
        body = _plain_list("".join(lines)) if lines else ""
    else:
        entries, after_bullets = "", False
        two = kind == "custom" and any(f["slot"] in ("sub", "subright") for f in s["fields"])
        head = "proj" if kind == "projects" or (kind == "custom" and not two) else "title"
        for it in s["items"]:
            tex = _entry_of(s, it, layout)
            if tex:
                entries += (_gap(layout, f"bullet>{head}") if after_bullets else "") + tex
                after_bullets = "\\resumeItemListEnd" in tex
        body = "\\resumeSubHeadingListStart\n" + entries + "\\resumeSubHeadingListEnd\n" if entries else ""
    if not body:
        return ""
    title = esc(s["title"])
    if not title:
        return body
    first = "row" if kind in ("skills", "text") else "proj" if kind == "projects" else head
    return f"\\section{{{title}}}\n" + _gap(layout, f"section>{first}") + body


def render(data: dict) -> str:
    layout = data.get("layout") or {}
    body = _header(data["header"], layout.get("contacts", []))
    before = "contact"
    for s in data["sections"]:
        tex = _section(s, layout)
        if tex:
            body += "\n" + _gap(layout, f"{before}>section") + tex
            before = "bullet" if "\\resumeItemListEnd" in tex.rsplit("\\resumeSubHeadingListEnd", 1)[0][-60:] else "row"
    if not body.strip():
        body = "\\null\n"  # an empty document would produce no PDF at all
    adjust = ""
    if layout:
        n = {k: float(layout.get(k, 0)) for k in ("x", "w", "y", "h")}
        adjust = (
            f"\\addtolength{{\\oddsidemargin}}{{{n['x']:.2f}bp}}\n\\addtolength{{\\textwidth}}{{{n['w']:.2f}bp}}\n"
            f"\\addtolength{{\\topmargin}}{{{n['y']:.2f}bp}}\n\\addtolength{{\\textheight}}{{{n['h']:.2f}bp}}\n"
        )
        lead = layout.get("gaps", {}).get("wrap")
        if lead:  # bullet line spacing
            adjust += (
                "\\renewcommand{\\resumeItem}[1]{\\item\\fontsize{10}{%.2fbp}\\selectfont{{#1 \\vspace{-2pt}}}}\n"
                % max(10.4, min(13.0, 11.955 + lead))
            )
    return PREAMBLE + adjust + "\\begin{document}\n\n" + body + "\n\\end{document}\n"


# ---------------------------------------------------------------- compile


class CompileError(Exception):
    def __init__(self, detail: str, line: int | None = None, log: str = ""):
        super().__init__(detail)
        self.detail, self.line, self.log = detail, line, log


def find_tectonic() -> str | None:
    # GUI-launched apps often lack the Homebrew PATH
    path = os.environ.get("PATH", "") + os.pathsep + "/opt/homebrew/bin" + os.pathsep + "/usr/local/bin"
    return shutil.which("tectonic", path=path)


_MISSING = re.compile(r"File `[^']*' not found|not loadable|(failed|unable) to (open|load|get).*bundle|failed to open input file \"tectonic-format", re.I)


def _run(exe: str, cwd: str, extra: list[str], timeout: int) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            [exe, "--untrusted", "--keep-logs", *extra, "resume.tex"],
            cwd=cwd,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        raise CompileError(f"LaTeX compilation timed out after {timeout} seconds") from None
    except OSError as e:
        raise CompileError(f"Could not run Tectonic: {e}") from None


def _first_error(output: str) -> tuple[str, int | None]:
    for line in output.splitlines():
        if m := re.match(r"error: (.+?):(\d+): (.*)", line):
            return m[3].lstrip("! "), int(m[2]) if m[1] == "resume.tex" else None
    for line in output.splitlines():
        if line.startswith(("error: ", "! ")):
            return line.removeprefix("error: ").lstrip("! "), None
    return "LaTeX compilation failed", None


# ---------------------------------------------------------------- precompiled preamble
# Loading LaTeX and the template's packages is most of a compile, so form resumes use a format file
# with both already loaded. Native fonts can't be stored in one: it is built under OT1 and switched back.

_FORMAT_SOURCE = (
    "\\let\\realdump\\dump\n\\let\\dump\\relax\n\\input tectonic-format-latex.tex\n\\let\\dump\\realdump\n"
    "\\def\\encodingdefault{OT1}\\fontencoding{OT1}\n" + PREAMBLE + "\\dump\n"
)
_UNICODE = "\\def\\encodingdefault{TU}\\fontencoding{TU}\\selectfont\n"

AUTO_FORMAT = False  # the running app turns this on; tests build the format themselves
_building = threading.Lock()
_attempts = 0
_version: dict[str, str] = {}


def format_path(exe: str) -> Path:
    """Named after everything that goes into it, so a new template or Tectonic gets a new file."""
    if exe not in _version:
        _version[exe] = subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=10, check=True).stdout
    key = hashlib.sha256((_version[exe] + _FORMAT_SOURCE).encode()).hexdigest()[:16]
    return store.data_dir() / "format" / f"{key}.fmt"


def build_format() -> Path | None:
    """Make the format if it isn't there. None if that isn't possible yet; plain compiles still work."""
    exe = find_tectonic()
    if not exe or not _building.acquire(blocking=False):
        return None
    try:
        target = format_path(exe)
        if target.is_file():
            return target
        target.parent.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
            Path(tmp, "resume.tex").write_text(_FORMAT_SOURCE, encoding="utf-8")
            if _run(exe, tmp, ["--only-cached", "--outfmt", "fmt"], 60).returncode:
                return None
            os.replace(Path(tmp, "resume.fmt"), target)
        for old in target.parent.glob("*.fmt"):
            if old != target:
                old.unlink(missing_ok=True)
        return target
    except (CompileError, OSError, subprocess.SubprocessError):
        return None
    finally:
        _building.release()


def build_format_later() -> None:
    global _attempts
    if AUTO_FORMAT and _attempts < 3 and not _building.locked():
        _attempts += 1  # a build that keeps failing must not be retried on every keystroke
        threading.Thread(target=build_format, daemon=True).start()


# ---------------------------------------------------------------- warm spare
# For the live preview, the next compiler is started ahead of time: format loaded and \begin{document}
# done, then blocked on a named pipe until there is a body to typeset.

SPARES = False  # the running app turns this on
SPARE_LIFE = 600  # seconds. The alarm survives exec, so a spare can't outlive a killed backend for long.
_LAUNCH = "import os,signal,sys; signal.alarm(int(sys.argv[1])); os.execv(sys.argv[2], sys.argv[2:])"
_GATE = b"%" * 64 + b"\n"  # Tectonic sniffs and reopens the file; every open just reads one comment
_spare_lock = threading.Lock()
_spare: "_Spare | None" = None
# Starting one mid-burst competes with the compile the typist is waiting for, so wait for a pause.
REFILL_AFTER = 0.2
_refill_timer: threading.Timer | None = None


class _Spare:
    def __init__(self, exe: str, fmt: Path, head: str):
        self.key = (exe, fmt, head)
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        (self.dir / "resume.tex").write_text(head + "\\input{gate.tex}\\input{body.tex}\n", encoding="utf-8", errors="replace")
        os.mkfifo(self.dir / "gate.tex")
        args = [exe, "--untrusted", "--keep-logs", "--only-cached", "--reruns", "0", "--format", str(fmt), "resume.tex"]
        quiet = subprocess.DEVNULL
        self.proc = subprocess.Popen(
            [sys.executable, "-I", "-S", "-c", _LAUNCH, str(SPARE_LIFE), *args], cwd=self.dir, stdin=quiet, stdout=quiet, stderr=quiet
        )

    def finish(self, body: str) -> tuple[bytes, list[str]]:
        (self.dir / "body.tex").write_text(body, encoding="utf-8", errors="replace")
        end = time.monotonic() + 30
        while self.proc.poll() is None:
            if time.monotonic() > end:
                raise CompileError("LaTeX compilation timed out")
            try:
                gate = os.open(self.dir / "gate.tex", os.O_WRONLY | os.O_NONBLOCK)
            except OSError:  # not reading yet
                time.sleep(0.001)
                continue
            try:
                os.write(gate, _GATE)
            except OSError:
                pass
            finally:
                os.close(gate)
            time.sleep(0.001)
        return _result(self.dir, self.proc.returncode, "")

    def close(self) -> None:
        if self.proc.poll() is None:
            self.proc.kill()
        self.proc.wait()
        self.tmp.cleanup()


def _warm(key: tuple, body: str) -> tuple[bytes, list[str]] | None:
    """Typeset with the waiting spare, if it was started for exactly this and works."""
    global _spare
    with _spare_lock:
        if _refill_timer:
            _refill_timer.cancel()
        spare, _spare = _spare, None
    if not spare:
        return None
    try:
        return spare.finish(body) if spare.key == key and spare.proc.poll() is None else None
    except (CompileError, OSError):
        return None  # the ordinary routes have the last word
    finally:
        spare.close()


def _refill_later(key: tuple) -> None:
    global _refill_timer
    with _spare_lock:
        if _refill_timer:
            _refill_timer.cancel()
        _refill_timer = threading.Timer(REFILL_AFTER, _refill, (key,))
        _refill_timer.daemon = True
        _refill_timer.start()


def _refill(key: tuple) -> None:
    global _spare
    with _spare_lock:
        if not SPARES or not key[1].is_file() or (_spare and _spare.key == key and _spare.proc.poll() is None):
            return
        if _spare:
            _spare.close()
        try:
            _spare = _Spare(*key)
        except OSError:
            _spare = None


def stop_spares() -> None:
    global SPARES, _spare
    with _spare_lock:
        SPARES = False
        if _refill_timer:
            _refill_timer.cancel()
        if _spare:
            _spare.close()
        _spare = None


# ---------------------------------------------------------------- one compile


def compile_tex(source: str, single_pass: bool = False, live: bool = False) -> tuple[bytes, list[str]]:
    """single_pass is for our own output (form data), which can use the precompiled preamble.
    live is the preview while typing, the one caller worth keeping a spare compiler for."""
    exe = find_tectonic()
    if not exe:
        raise CompileError("Tectonic is not installed")
    ours = single_pass and source.startswith(PREAMBLE)
    fmt = failed = None
    if ours:
        try:
            fmt = format_path(exe)
        except (OSError, subprocess.SubprocessError):
            pass  # no format then; the plain route still works
    if fmt and fmt.is_file():
        head, begin, body = source[len(PREAMBLE) :].partition("\\begin{document}")
        spared = live and begin and hasattr(os, "mkfifo")
        key = (exe, fmt, _UNICODE + head + begin + "\n")
        try:
            if spared and (done := _warm(key, body)):
                return done
            return _compile(exe, _UNICODE + source[len(PREAMBLE) :], ["--reruns", "0", "--format", str(fmt)])
        except CompileError:
            failed = fmt  # whatever went wrong, the plain route below has the last word
        finally:
            if spared and not failed:
                _refill_later(key)
    result = _compile(exe, source, ["--reruns", "0"] if single_pass else [])
    if failed:  # the text was fine, so the file is bad: drop it so it gets rebuilt
        failed.unlink(missing_ok=True)
    if ours:
        build_format_later()
    return result


def _compile(exe: str, source: str, extra: list[str]) -> tuple[bytes, list[str]]:
    with tempfile.TemporaryDirectory() as tmp:
        Path(tmp, "resume.tex").write_text(source, encoding="utf-8", errors="replace")
        # form data has no cross-references, so one pass is enough; hand-written LaTeX may need more
        proc = _run(exe, tmp, ["--only-cached", *extra], 60)
        if proc.returncode and "--format" not in extra and _MISSING.search(proc.stdout + proc.stderr):
            proc = _run(exe, tmp, [], 300)  # download the missing package
        return _result(Path(tmp), proc.returncode, proc.stderr + "\n" + proc.stdout)


def _result(tmp: Path, returncode: int, output: str) -> tuple[bytes, list[str]]:
    logfile = Path(tmp, "resume.log")
    log = logfile.read_text(encoding="utf-8", errors="replace") if logfile.exists() else ""
    pdf = Path(tmp, "resume.pdf")
    if returncode or not pdf.exists():
        detail, line = _first_error(output)
        if not returncode:
            detail, line = "The document produced no pages", None
        raise CompileError(detail, line, log or output)
    warnings = []
    for char, code in re.findall(r"Missing character: There is no (.+?) (?:\((U\+[0-9A-F]+)\) )?in font", log):
        label = f'"{char}"' + (f" ({code})" if code else "")
        warning = f"The font cannot print the character {label}; it was left out of the PDF."
        if warning not in warnings:
            warnings.append(warning)
    return pdf.read_bytes(), warnings
