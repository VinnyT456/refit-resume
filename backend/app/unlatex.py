"""Read hand-edited LaTeX back into form data, so someone can return to the forms.

Only what latex.render() writes is understood, and a result is accepted only if rendering it gives
the same source again. Anything else returns None: nothing is ever dropped without saying so.
"""

import copy
import re
import uuid

from . import latex

_COMMENT = re.compile(r"(?<!\\)%.*$")
_UNSPECIAL = sorted(((tex, char) for char, tex in latex._SPECIAL.items()), key=lambda p: -len(p[0]))


def _lines(source: str) -> list[str]:
    return [t for t in (_COMMENT.sub("", line).strip() for line in source.splitlines()) if t]


def _plain(tex: str) -> str:
    """The reverse of latex.esc and latex.rich."""
    for command, stars in ((r"\textbf{\emph{", "***"), (r"\textbf{", "**"), (r"\emph{", "*")):
        while (at := tex.find(command)) >= 0:
            start = at + len(command)
            end = _close(tex, start)
            if end < 0:
                return tex
            inner = tex[start:end]
            if stars == "***":
                inner, end = inner[:-1], end + 1
            tex = tex[:at] + stars + inner + stars + tex[end + 1 :]
    tex = tex.replace("\\/", "")
    for escaped, char in _UNSPECIAL:
        tex = tex.replace(escaped, char)
    return tex


def _close(s: str, start: int) -> int:
    """Index of the brace that closes a group opened just before `start`."""
    depth, i = 1, start
    while i < len(s):
        if s[i] == "\\":
            i += 2
            continue
        depth += {"{": 1, "}": -1}.get(s[i], 0)
        if not depth:
            return i
        i += 1
    return -1


def _groups(s: str) -> list[str]:
    out, i = [], 0
    while (i := s.find("{", i)) >= 0:
        end = _close(s, i + 1)
        if end < 0:
            break
        out.append(s[i + 1 : end])
        i = end + 1
    return out


def _linked(tex: str) -> tuple[str, str]:
    """(text, target) of `\\href{target}{\\underline{text}}`, or (tex, "")."""
    if not tex.startswith("\\href{"):
        return tex, ""
    groups = _groups(tex)
    if len(groups) < 2 or not groups[1].startswith("\\underline{"):
        return tex, ""
    return groups[1][len("\\underline{") : -1], groups[0]


def _url(target: str, was: str) -> str:
    if was and latex.safe_url(was) == target:
        return was
    return re.sub(r"\\([%#&])", r"\1", target)


def _new() -> str:
    return uuid.uuid4().hex


def _bullets(texts: list[str], old: list[dict]) -> list[dict]:
    """Keep ids (copies of a version share them) by text first, then by place. Hidden ones stay put."""
    shown = [b for b in old if not b.get("hidden") and latex.esc(b["text"])]
    by_text = {latex.rich(b["text"]): b for b in shown}
    used, out = set(), []
    for i, tex in enumerate(texts):
        match = by_text.get(tex)
        if not match and len(texts) == len(shown) and shown[i]["id"] not in used:
            match = shown[i]
        if match and match["id"] not in used:
            used.add(match["id"])
            out.append(match if latex.rich(match["text"]) == tex else match | {"text": _plain(tex)})
        else:
            out.append({"id": _new(), "text": _plain(tex)})
    before = None
    for b in old:
        if b in shown:
            before = b["id"]
        else:  # not printed: back after the printed bullet it followed
            at = next((i + 1 for i, x in enumerate(out) if x["id"] == before), 0 if before is None else len(out))
            out.insert(at, b)
            before = b["id"]
    return out


def _head(section: dict, item: dict, layout: dict) -> list[str]:
    """The rendered lines of an entry above its bullets."""
    bare = item | {"bullets": []}
    tex = latex._entry_of(section, bare, layout)
    return [t for t in _lines(tex) if t != "\\item" and not t.startswith("\\vspace{")]


def _header(lines: list[str], old: dict) -> dict:
    header = copy.deepcopy(old) | {"name": "", "phone": "", "email": "", "location": "", "links": []}
    contacts = ""
    for line in lines:
        line = line.removesuffix(" \\\\ \\vspace{1pt}")
        if line.startswith(r"\textbf{\Huge \scshape "):
            header["name"] = _plain(line[len(r"\textbf{\Huge \scshape ") : -1])
        elif line.startswith(r"\small "):
            contacts = line[len(r"\small ") :]
    old_links = list(old["links"])
    for part in filter(None, contacts.split(" $|$ ")):
        text, target = _linked(part)
        plain = _plain(text)
        same = next((k for k in ("phone", "location", "email") if old[k] and latex.esc(old[k]) == text), None)
        if same:
            header[same] = old[same]
        elif target.startswith("mailto:"):
            header["email"] = plain
        elif target or any(latex.esc(k["label"] or k["url"]) == text for k in old_links):
            was = next((k for k in old_links if latex.esc(k["label"] or k["url"]) == text), None)
            was = was or (old_links[0] if old_links else {"id": _new(), "label": "", "url": ""})
            if was in old_links:
                old_links.remove(was)
            label = was["label"] if latex.esc(was["label"] or was["url"]) == text else plain
            header["links"].append({"id": was["id"], "label": label, "url": _url(target, was["url"])})
        elif re.fullmatch(r"[\d\s()+.-]{7,}", plain):
            header["phone"] = plain
        elif "@" in plain:
            header["email"] = plain
        else:
            header["location"] = plain
    return header


def _entries(section: dict | None, kind: str, lines: list[str], layout: dict) -> list[dict] | None:
    old = list(section["items"]) if section else []
    heads = [(it, _head(section, it, layout)) for it in old] if section else []
    chunks: list[tuple[list[str], list[str]]] = []  # (head lines, bullet tex)
    head, bullets, listing = [], [], False
    for line in lines:
        if line.startswith("\\resumeSubHeadingList") or line.startswith("\\vspace{") and not head:
            continue
        if line == "\\resumeItemListStart":
            listing = True
        elif line == "\\resumeItemListEnd":
            chunks.append((head, bullets))
            head, bullets, listing = [], [], False
        elif listing:
            if line.startswith("\\resumeItem{"):
                bullets.append(line[len("\\resumeItem{") : -1])
            elif not line.startswith("\\vspace{"):
                return None
        elif line != "\\item":
            if head and line.startswith(("\\resumeSubheading", "\\resumeProjectHeading", "\\vspace{-2pt}\\item")):
                chunks.append((head, []))
                head = []
            head.append(line)
    if head:
        chunks.append((head, []))

    chunks = [([t for t in head if not (t.startswith("\\vspace{") and t.endswith("bp}"))], bullets) for head, bullets in chunks]

    # Which entry is which: unchanged headings first, then the closest of what is left.
    match: dict[int, dict] = {}
    used: set[str] = set()
    for i, (head, _) in enumerate(chunks):
        was = next((it for it, h in heads if h and h == head and it["id"] not in used), None)
        if was:
            match[i] = was
            used.add(was["id"])
    exact = set(match)

    def alike(chunk, it, h) -> int:
        texts = {latex.rich(b["text"]) for b in it["bullets"]}
        return 2 * len(texts & set(chunk[1])) + len(set(_groups(" ".join(h[1:]))) & set(_groups(" ".join(chunk[0][1:]))) - {""})

    scores = sorted(((alike(c, it, h), -i, -j) for i, c in enumerate(chunks) if i not in match
                     for j, (it, h) in enumerate(heads) if it["id"] not in used), reverse=True)
    for score, i, j in scores:
        i, was = -i, heads[-j][0]
        if score >= 2 and i not in match and was["id"] not in used:
            match[i] = was
            used.add(was["id"])
    # An entry that is gone would take its hidden bullets with it.
    silent = [(j, it) for j, (it, h) in enumerate(heads) if not h and not _printed(it)]
    kept = used | {it["id"] for _, it in silent}
    if any(b.get("hidden") for it in old if it["id"] not in kept for b in it["bullets"]):
        return None

    items = []
    for i, (head, bullets) in enumerate(chunks):
        was = match.get(i)
        if i in exact:
            item = copy.deepcopy(was)
        else:  # an edited or new entry: only Jake's own two heading macros can be read back
            args = _groups(" ".join(head[1:]))
            if head and head[0] == "\\resumeSubheading" and len(args) == 4 and kind in ("education", "experience"):
                keys = ["organization", "location", "title", "date"] if kind == "education" else ["title", "date", "organization", "location"]
                item = {"id": was["id"] if was else _new(), "bullets": []} | {k: _plain(v) for k, v in zip(keys, args)}
            elif head and head[0] == "\\resumeProjectHeading" and len(args) == 2 and kind == "projects":
                left = args[0].removeprefix("\\small ").split(" $|$ ")
                name, tech, url = "", "", ""
                for part in left:
                    text, target = _linked(part)
                    if text.startswith("\\textbf{"):
                        name, url = _plain(text[len("\\textbf{") : -1]), target
                    elif text.startswith("\\emph{"):
                        tech = _plain(text[len("\\emph{") : -1])
                item = {"id": was["id"] if was else _new(), "bullets": [], "name": name, "tech": tech,
                        "date": _plain(args[1]), "url": _url(url, was["url"] if was else "") if url else ""}
            else:
                return None
        item["bullets"] = _bullets(bullets, was["bullets"] if was else [])
        items.append(item)
    for j, it in silent:  # prints nothing, so it isn't in the source; it stays where it was
        if it["id"] not in used:
            items.insert(min(j, len(items)), copy.deepcopy(it))
    return items


def _printed(item: dict) -> bool:
    return any(not b.get("hidden") and latex.esc(b["text"]) for b in item["bullets"])


def _rows(kind: str, lines: list[str], old: list[dict]) -> list[dict]:
    """Skill lines and paragraphs: one per line."""
    items = []
    for line in lines:
        if line.startswith(("\\begin{itemize}", "\\end{itemize}", "\\vspace{")) or line in ("\\small{\\item{", "}}"):
            continue
        i = len(items)
        was = old[i] if i < len(old) else None
        item = {"id": was["id"] if was else _new()}
        if kind == "skills":
            line = line.removesuffix(" \\\\")
            label, value = "", line.removeprefix("{}")
            if line.startswith("\\textbf{"):
                end = _close(line, len("\\textbf{"))
                label, value = line[len("\\textbf{") : end], line[end + 1 :].removeprefix(": ")
            item |= {"label": _plain(label), "value": _plain(value)}
        else:
            item |= {"text": _plain(line.removeprefix("\\small{\\item{").removesuffix("}}"))}
        items.append(item)
    return items


def read(source: str, data: dict) -> dict | None:
    """`data` as the source now reads, or None if it says something the forms can't."""
    lines = _lines(source)
    want = _lines(latex.render(data))
    if lines == want:
        return data
    try:
        layout = data.get("layout") or {}
        start = lines.index("\\begin{document}")
        if lines[:start] != want[: want.index("\\begin{document}")] or lines[-1] != "\\end{document}":
            return None  # the preamble was changed
        chunks: list[tuple[str | None, list[str]]] = [(None, [])]
        for line in lines[start + 1 : -1]:
            if line.startswith("\\section{"):
                chunks.append((line[len("\\section{") : -1], []))
            else:
                chunks[-1][1].append(line)

        new = copy.deepcopy(data)
        new["header"] = _header(chunks[0][1], data["header"])
        printed = [s for s in data["sections"] if latex._section(s, layout)]
        used: list[str] = []

        def overlap(s, body) -> int:
            return len(set(_lines(latex._section(s, layout))) & set(body))

        sections = []
        for i, (title, body) in enumerate(chunks[1:]):
            # of the sections with this heading, the one whose contents are closest
            same = [s for s in printed if latex.esc(s["title"]) == title and s["id"] not in used]
            old = max(same, key=lambda s: overlap(s, body), default=None)
            if not old and len(printed) == len(chunks) - 1 and printed[i]["id"] not in used:
                old = printed[i]  # renamed in place
            if old:
                used.append(old["id"])
            if old:
                section = copy.deepcopy(old)
            else:
                text = "\n".join(body)
                kind = ("experience" if "\\resumeSubheading" in text else "projects" if "\\resumeProjectHeading" in text else "text")
                section = {"id": _new(), "type": kind, "title": "", "items": []}
            if latex.esc(section["title"]) != title:
                section["title"] = _plain(title)
            kind = section["type"]
            if kind in ("skills", "text"):
                section["items"] = _rows(kind, body, old["items"] if old else [])
            else:
                section["items"] = _entries(old, kind, body, layout)
                if section["items"] is None:
                    return None
            sections.append(section)
        if any(b.get("hidden") for s in printed if s["id"] not in used for it in s["items"] for b in it.get("bullets", [])):
            return None  # a removed section would take hidden bullets with it
        # Sections that print nothing aren't in the source; they stay where they were.
        for at, s in enumerate(data["sections"]):
            if s not in printed:
                sections.insert(min(at, len(sections)), s)
        new["sections"] = sections
        return new if _lines(latex.render(new)) == lines else None
    except (ValueError, KeyError, IndexError):
        return None
