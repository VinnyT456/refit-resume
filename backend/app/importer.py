"""Text PDF -> ResumeData, using layout only (font, size, x/y, known headings, link annotations)."""

import io
import re
import uuid
from collections import Counter

import pdfplumber
from pdfminer.pdfdocument import PDFPasswordIncorrect

MAX_PAGES = 10


class ImportError_(Exception):
    pass


def new_id() -> str:
    return uuid.uuid4().hex


# ---------------------------------------------------------------- patterns

HEADINGS = {
    "education": "education|academic background|academics|education and training",
    "experience": "experience|work experience|work history|employment|employment history|professional experience|"
    "relevant experience|research experience|teaching experience|leadership experience|volunteer experience|"
    "leadership|volunteering|internships|career history|positions of responsibility|leadership / extracurricular",
    "projects": "projects|personal projects|selected projects|academic projects|side projects|technical projects|"
    "open source|portfolio",
    "skills": "skills|technical skills|core skills|programming skills|core competencies|competencies|technologies|"
    "skills and interests|skills & interests|tools and technologies|tools & technologies|expertise",
    "text": "summary|professional summary|career summary|objective|career objective|profile|about|about me|awards|"
    "honors|honours|achievements|awards and honors|honors and awards|honors & awards|certifications|certificates|"
    "licenses and certifications|licenses & certifications|publications|interests|hobbies|languages|activities|"
    "extracurriculars|extracurricular activities|coursework|relevant coursework|references|affiliations",
}
KNOWN = {name: kind for kind, names in HEADINGS.items() for name in names.split("|")}

_MONTH = (
    r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|"
    r"Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|Spring|Summer|Fall|Autumn|Winter)\.?"
)
_POINT = (
    rf"(?:(?:{_MONTH}\s*,?\s*(?:\d{{1,2}},\s*)?)?(?:(?:19|20)\d\d|['’]\d\d)|\d{{1,2}}/(?:\d{{1,2}}/)?(?:19|20)?\d\d"
    r"|(?:19|20)\d\d-\d\d)"
)
_END = rf"(?:{_POINT}|Present|Current|Now|Ongoing)"
DATE = (
    rf"(?:(?:Expected|Anticipated|Graduating|Graduated)(?:\s+Graduation)?\s*:?\s*)?(?:{_MONTH}\s*[-–—]\s*)?"
    rf"{_POINT}(?:\s*(?:-{{1,2}}|–|—|to)\s*{_END})?"
)
DATE_FULL = re.compile(rf"\(?\s*(?:{DATE})\s*\)?", re.I)
# a date at the end of a longer text; only ranges or month dates, so "Resume 2020" stays a name
DATE_TAIL = re.compile(
    rf"(?:\s*[,|(—–]\s*|\s+-\s+|\s+)\(?((?:{_MONTH}\s*,?\s*(?:19|20)\d\d|\d{{1,2}}/(?:19|20)\d\d|(?:19|20)\d\d)"
    rf"\s*(?:-{{1,2}}|–|—|to)\s*{_END}|{_MONTH}\s*,?\s*(?:19|20)\d\d)\)?$",
    re.I,
)
_PLACE = r"(?:[A-Z][A-Za-z.'’-]+)(?:[ -][A-Z][A-Za-z.'’-]+){0,3}"
LOCATION = re.compile(
    rf"(?:{_PLACE}, (?!(?:Inc|LLC|Ltd|Co|Corp)\b)(?:[A-Z]{{2}}|[A-Z][a-z]+(?: [A-Z][a-z]+)?)(?: \d{{5}})?"
    r"|Remote|Hybrid)(?: \((?:Remote|Hybrid)\))?"
)
LOCATION_TAIL = re.compile(rf"(?:\s*[,|—–]\s*|\s+-\s+)((?:{_PLACE}, [A-Z]{{2}})|Remote)$")
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
PHONE = re.compile(r"(?<![\w/])\+?\(?\d[\d\s().-]{5,}\d(?![\w/])")
DOMAIN = re.compile(r"(?:https?://)?(?:www\.)?[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:/\S*)?", re.I)
BULLETS = set("•◦▪‣·∙●○■□➢►▸*-–⋄")
# includes the private-use and unmapped glyphs that Word exports for Symbol/Wingdings bullets
BULLET_GLYPH = re.compile(r"[•●▪◦‣\ue000-\uf8ff]|\(cid:\d+\)")
SEPARATORS = r"\s*[|•·⋄◦∙♦]\s*|\s+[–—]\s+"

TITLE_WORDS = re.compile(
    r"\b(engineer|developer|intern(ship)?|assistant|manager|analyst|specialist|consultant|designer|director|lead|"
    r"researcher|scientist|coordinator|associate|president|founder|officer|tutor|teacher|instructor|technician|"
    r"architect|administrator|representative|member|volunteer|fellow|programmer|captain|mentor)\b",
    re.I,
)
ORG_WORDS = re.compile(
    r"\b(university|college|school|institute|academy|inc|llc|ltd|corp(oration)?|company|labs?|laboratory|"
    r"technologies|systems|group|foundation|bank|hospital|agency|studios?)\b",
    re.I,
)
DEGREE_WORDS = re.compile(
    r"\b(bachelor|master|associate['’]?s?|doctor|diploma|certificate|degree|minor|major|gpa|mba|ph\.?d)\b|"
    r"\b[BM]\.?(S|A|Sc|Eng|Tech)\b\.?",
    re.I,
)


# ---------------------------------------------------------------- layout


def _font_flags(name: str) -> tuple[bool, bool]:
    bold = re.search(r"bold|black|heavy|semib|demi|cmbx|medi$|-bd", name, re.I)
    italic = re.search(r"ital|obli|cmti|cmsl|-it$", name, re.I)
    return bool(bold), bool(italic)


def _read_lines(pdf) -> tuple[list[dict], list[dict]]:
    """Visual lines, top to bottom, each split into segments at wide horizontal gaps."""
    lines, links = [], []
    for page_no, page in enumerate(pdf.pages):
        page_links = []
        for h in page.hyperlinks:
            if h.get("uri"):
                page_links.append({**h, "used": False})
        links += page_links
        words = page.dedupe_chars().extract_words(x_tolerance_ratio=0.15, return_chars=True)
        for w in words:
            chars = w.pop("chars")
            w["size"] = round(max(c["size"] for c in chars), 1)
            w["font"] = chars[0]["fontname"].split("+")[-1]
            w["bold"], w["italic"] = _font_flags(w["font"])
            w["text"] = w["text"].replace("\u00ad", "-")
            for lig, plain in zip("ﬀﬁﬂﬃﬄ", ("ff", "fi", "fl", "ffi", "ffl")):
                w["text"] = w["text"].replace(lig, plain)
            cx, cy = (w["x0"] + w["x1"]) / 2, (w["top"] + w["bottom"]) / 2
            w["link"] = next(
                (l for l in page_links if l["x0"] - 1 <= cx <= l["x1"] + 1 and l["top"] - 1 <= cy <= l["bottom"] + 1),
                None,
            )
        rows: list[list[dict]] = []
        for w in sorted(words, key=lambda w: ((w["top"] + w["bottom"]) / 2, w["x0"])):
            mid = (w["top"] + w["bottom"]) / 2
            if rows:
                ref = max(rows[-1], key=lambda x: x["size"])
                if abs(mid - (ref["top"] + ref["bottom"]) / 2) < 0.45 * max(ref["size"], w["size"]):
                    rows[-1].append(w)
                    continue
            rows.append([w])
        for row in rows:
            row.sort(key=lambda w: w["x0"])
            lines.append(_make_line(row, page_no))
    return lines, links


def _make_line(words: list[dict], page: int) -> dict:
    first = words[0]["text"]
    glyph = BULLET_GLYPH.match(first)
    bullet = len(words) > 1 and (first in BULLETS or (glyph and glyph[0] == first))
    if bullet:
        words = words[1:]
    elif glyph and len(first) > len(glyph[0]):
        words = [{**words[0], "text": first[len(glyph[0]) :]}, *words[1:]]  # glued bullet
        bullet = True
    segs = [[words[0]]]
    for prev, w in zip(words, words[1:]):
        if w["x0"] - prev["x1"] > max(1.6 * min(w["size"], prev["size"]), 14):
            segs.append([w])
        else:
            segs[-1].append(w)
    return {
        "page": page,
        "bullet": bullet,
        "words": words,
        "segs": [" ".join(w["text"] for w in s) for s in segs],
        "text": " ".join(w["text"] for w in words),
        "x0": words[0]["x0"],
        "x1": words[-1]["x1"],
        "top": min(w["top"] for w in words),
        "size": max(w["size"] for w in words),
        "font": words[0]["font"],
        "bold": words[0]["bold"],
        "italic": words[0]["italic"],
    }


def _join(a: str, b: str) -> str:
    """Join wrapped lines; a trailing hyphen joins without a space."""
    if not a:
        return b
    return a + b if re.search(r"\w-$", a) else f"{a} {b}"


def _rich(lines: list[dict]) -> str:
    """The text of one bullet or paragraph, with words that are bold or italic *among others* marked
    as **bold** and *italic*. All one style is that paragraph's own look, so it stays plain."""
    runs: list[list] = []  # [stars, text]
    for line in lines:
        for n, w in enumerate(line["words"]):
            stars = 2 * w["bold"] + w["italic"]  # 1 *italic*, 2 **bold**, 3 ***both***
            if not runs:
                runs.append([stars, w["text"]])
                continue
            space = "" if n == 0 and re.search(r"\w-$", runs[-1][1]) else " "
            if runs[-1][0] == stars:
                runs[-1][1] += space + w["text"]
            else:
                runs.append([stars, w["text"]])
    plain = ""
    for line in lines:
        plain = _join(plain, line["text"])
    if len(runs) < 2:
        return plain
    out = ""
    for stars, text in runs:
        out = _join(out, "*" * stars + text + "*" * stars)
    return out


# ---------------------------------------------------------------- headings


def _heading_key(line: dict) -> str:
    return line["text"].strip().rstrip(":").strip().lower()


def _find_headings(lines: list[dict]) -> dict[int, str]:
    def shape(l):
        return (
            not l["bullet"]
            and len(l["segs"]) == 1
            and len(l["text"].split()) <= 5
            and not re.search(r"\d|[.,;]$|@", l["text"])
        )

    found = {i: KNOWN[_heading_key(l)] for i, l in enumerate(lines) if i and shape(l) and _heading_key(l) in KNOWN}
    if not found:
        return found
    # "Languages" is also a common skills label: trust the style most known headings share
    styles = Counter((lines[i]["font"], lines[i]["size"]) for i in found)
    main_style = styles.most_common(1)[0][0]
    ref = [lines[i] for i in found if (lines[i]["font"], lines[i]["size"]) == main_style]
    body = Counter()
    for l in lines:
        body[l["size"]] += len(l["text"])
    body_size = body.most_common(1)[0][0]
    upper = all(l["text"].isupper() for l in ref)
    # bold alone is not enough: job titles are often bold at body size
    distinctive = upper or ref[0]["size"] > body_size + 0.5 or "caps" in ref[0]["font"].lower()
    if not distinctive:
        return found
    first = min(found)
    for i, l in enumerate(lines):
        if i in found or i == 0 or not shape(l):
            continue
        if (l["font"], l["size"]) != main_style or (upper and not l["text"].isupper()):
            continue
        if not any(abs(l["x0"] - r["x0"]) < 3 for r in ref):
            continue
        # before the first known heading, a short styled line is usually a headline under the name
        if i < first and l["size"] <= body_size:
            continue
        found[i] = next(
            (k for word, k in (("experience", "experience"), ("project", "projects"), ("skill", "skills"),
                               ("education", "education")) if word in _heading_key(l)),
            "text",
        )  # fmt: skip
    return found


# ---------------------------------------------------------------- header


def _parse_header(lines: list[dict], unplaced: list[str]) -> dict:
    header = {"name": "", "phone": "", "email": "", "location": "", "links": []}
    if not lines:
        return header
    words = [w for l in lines for w in l["words"]]
    biggest = max(w["size"] for w in words)
    name_line = next(l for l in lines if any(w["size"] == biggest for w in l["words"]))

    tokens: list[tuple[str, dict | None]] = []
    for line in lines:
        group: list[dict] = []
        groups = [group]
        for w in line["words"]:
            if group:
                prev = group[-1]
                gap = w["x0"] - prev["x1"] > max(1.6 * w["size"], 14)
                if gap or w["link"] is not prev["link"] or (line is name_line and w["size"] != prev["size"]):
                    group = []
                    groups.append(group)
            group.append(w)
        for group in groups:
            text = " ".join(w["text"] for w in group)
            if line is name_line and not header["name"] and max(w["size"] for w in group) == biggest:
                header["name"] = text.strip(" |")
                continue
            link = group[0]["link"]
            tokens += [(t.strip(), link) for t in re.split(SEPARATORS, text) if t.strip(" |–—-,")]

    for text, link in tokens:
        uri = link["uri"] if link else ""
        value = re.sub(r"^(e-?mail|phone|mobile|tel|location|address)\s*:\s*", "", text, flags=re.I).strip(" ,;")
        email = EMAIL.search(value)
        if email or uri.lower().startswith("mailto:"):
            address = email[0] if email else uri[7:].split("?")[0]
            if not header["email"]:
                header["email"] = address
                if link and uri.lower() == f"mailto:{address}".lower():
                    link["used"] = True  # a different target is reported with the unused links
                rest = value.replace(email[0], "").strip(" ,;()") if email else value
                if rest:
                    unplaced.append(rest)
                continue
        if uri.lower().startswith(("http://", "https://", "mailto:")):
            header["links"].append({"id": new_id(), "label": value, "url": uri})
            link["used"] = True
        elif DOMAIN.fullmatch(value):
            url = value if re.match(r"https?://", value, re.I) else "https://" + value
            header["links"].append({"id": new_id(), "label": value, "url": url})
        elif not header["phone"] and (m := PHONE.search(value)) and sum(c.isdigit() for c in m[0]) >= 7:
            header["phone"] = m[0].strip()
            rest = value.replace(m[0], "").strip(" ,;:")
            if rest:
                unplaced.append(rest)
        elif not header["location"] and (
            LOCATION.fullmatch(value) or re.search(r", [A-Z]{2}(?: \d{5})?$", value)
        ):
            header["location"] = value
        else:
            unplaced.append(text)
    return header


# ---------------------------------------------------------------- sections


def _split_head(line: dict) -> tuple[list[str], str, str]:
    """(other texts, date, location) found in one heading line."""
    texts, date, location = [], "", ""
    for seg_no, seg in enumerate(line["segs"]):
        parts = []
        for piece in [seg] if DATE_FULL.fullmatch(seg) else re.split(r"\s*\|\s*", seg):
            piece = piece.strip()
            if not date and DATE_FULL.fullmatch(piece):
                date = piece.strip("() ")
                continue
            # take the date off first so a dash inside a date range is not used as a separator
            if not date and (m := DATE_TAIL.search(piece)):
                date, piece = m[1], piece[: m.start()].strip(" ,|—–-(")
            parts += re.split(r"\s+[—–]\s+", piece)
        for part in parts:
            part = part.strip()
            if not part:
                continue
            if not date and DATE_FULL.fullmatch(part):
                date = part.strip("() ")
                continue
            if not location and LOCATION.fullmatch(part) and (seg_no or not ORG_WORDS.search(part)):
                location = part
                continue
            if not location and (m := LOCATION_TAIL.search(part)):
                location, part = m[1], part[: m.start()].strip(" ,|—–-")
            if seg_no and not location and part and not (TITLE_WORDS.search(part) or ORG_WORDS.search(part)):
                location = part  # right-aligned and not a date
                continue
            if part:
                texts.append(part)
    return texts, date, location


def _has_date(line: dict) -> bool:
    return any(DATE_FULL.fullmatch(s) or DATE_TAIL.search(s) for s in line["segs"])


def _is_continuation(line: dict, start: dict, prev: dict) -> bool:
    return (
        not line["bullet"]
        and line["x0"] >= start["x0"] - 3
        and (line["page"] != prev["page"] or line["top"] - prev["top"] < 2 * line["size"])
        and (not line["bold"] or start["bold"])
        and not (len(line["segs"]) > 1 and _has_date(line))
    )


def _group_entries(lines: list[dict], right: float) -> list[dict]:
    entries: list[dict] = []
    cur, start, prev = None, None, None  # start/prev: first and last line of the open bullet
    for line in lines:
        if line["bullet"]:
            if cur is None:
                cur = {"head": [], "bullets": []}
                entries.append(cur)
            cur["bullets"].append([line])
            start = prev = line
            continue
        if start and _is_continuation(line, start, prev):
            # glyph-less paragraphs only continue when the previous line was full
            if start["bullet"] or prev["x1"] > right - 60 or line["text"][:1].islower():
                cur["bullets"][-1].append(line)
                prev = line
                continue
        two = len(line["segs"]) > 1
        dated = _has_date(line)
        head = cur["head"] if cur else []
        if (
            cur is None
            or (cur["bullets"] and (line["bold"] or two or dated or not head))
            or (dated and any(map(_has_date, head)))
            or (len(head) >= 2 and (line["bold"] or two or dated))
        ):
            cur = {"head": [line], "bullets": []}
            entries.append(cur)
            start = None
        elif len(head) >= 2 or cur["bullets"] or (not two and not dated and line["x1"] - line["x0"] > 0.75 * right):
            cur["bullets"].append([line])  # descriptive text under the heading
            start = prev = line
        else:
            head.append(line)
            start = None
    return entries


def _entry_fields(kind: str, entry: dict) -> tuple[dict, list[str]]:
    """Heading fields, plus heading text that fits no field (kept as bullets)."""
    texts, date, location, extra = [], "", "", []
    for line in entry["head"]:
        t, d, loc = _split_head(line)
        texts += t
        extra += [x for x in (date and d, location and loc) if x]
        date, location = date or d, location or loc

    if len(texts) == 1 and texts[0].count(", ") == 1:  # "Software Engineer, Acme Corp"
        a, b = texts[0].split(", ")
        if (TITLE_WORDS.search(a) and ORG_WORDS.search(b)) or (ORG_WORDS.search(a) and TITLE_WORDS.search(b)):
            texts = [a, b]
    first, second = (texts + ["", ""])[:2]
    extra += texts[2:]
    if kind == "education":
        swap = bool(
            (DEGREE_WORDS.search(first) and not DEGREE_WORDS.search(second))
            or (ORG_WORDS.search(second) and not ORG_WORDS.search(first))
        )
        org, title = (second, first) if swap else (first, second)
    else:
        if TITLE_WORDS.search(first) and not TITLE_WORDS.search(second):
            swap = False
        elif TITLE_WORDS.search(second) and not TITLE_WORDS.search(first):
            swap = True
        else:
            swap = bool(ORG_WORDS.search(first) and not ORG_WORDS.search(second))
        title, org = (second, first) if swap else (first, second)
    return {"title": title, "organization": org, "date": date, "location": location}, extra


def _project_fields(entry: dict) -> tuple[dict, list[str]]:
    name, tech, date, url, extra = "", "", "", "", []
    for n, line in enumerate(entry["head"]):
        for w in line["words"]:
            link = w["link"]
            if not url and link and link["uri"].lower().startswith(("http://", "https://")):
                url, link["used"] = link["uri"], True
        for seg_no, seg in enumerate(line["segs"]):
            text = seg.strip()
            if not date and DATE_FULL.fullmatch(text):
                date = text.strip("() ")
                continue
            if not date and (m := DATE_TAIL.search(text)):
                date, text = m[1], text[: m.start()].strip(" ,|—–-(")
            if not url and DOMAIN.fullmatch(text) and "/" in text:
                url = text if text.lower().startswith("http") else "https://" + text
                continue
            if n == 0 and seg_no == 0:
                m = re.fullmatch(r"(.+?)(?:\s*\|\s*|\s+[—–]\s+|\s+-\s+|:\s+)(.+)", text) or re.fullmatch(
                    r"(.+?)\s*\(([^()]+)\)", text
                )
                name, tech = (m[1], m[2]) if m else (text, "")
            elif text:
                extra.append(text)
    return {"name": name, "tech": tech, "date": date, "url": url}, extra


def _build_section(title: str, kind: str, lines: list[dict], right: float) -> dict:
    items: list[dict] = []
    if kind in ("education", "experience", "projects"):
        for entry in _group_entries(lines, right):
            fields, extra = _project_fields(entry) if kind == "projects" else _entry_fields(kind, entry)
            bullets = [{"id": new_id(), "text": t} for t in extra + [_rich(b) for b in entry["bullets"]]]
            items.append({"id": new_id(), **fields, "bullets": bullets})
    else:
        blocks: list[tuple[str, list[dict]]] = []  # text, its lines
        for line in lines:
            text = line["text"]
            if blocks and not line["bullet"]:
                joined, own = blocks[-1]
                start, prev = own[0], own[-1]
                if kind == "skills":
                    labelled = re.match(r"[^:]{1,40}:(\s|$)", text)
                    wraps = not labelled and (prev["x1"] > right - 80 or line["x0"] > start["x0"] + 3)
                else:
                    wraps = prev["x1"] > right - 60 or text[:1].islower()
                side_by_side = len(prev["segs"]) > 1 or len(line["segs"]) > 1
                if wraps and not side_by_side and line["x0"] >= start["x0"] - 3:
                    blocks[-1] = (_join(joined, text), [*own, line])
                    continue
            blocks.append((text, [line]))
        for text, own in blocks:
            if kind == "skills":
                m = re.match(r"([^:]{1,40}):\s*(.*)$", text)
                label, value = (m[1].strip(), m[2]) if m else ("", text)
                items.append({"id": new_id(), "label": label, "value": value})
            else:
                items.append({"id": new_id(), "text": _rich(own)})
    return {"id": new_id(), "title": title, "type": kind, "items": items}


# ---------------------------------------------------------------- entry point


def parse_pdf(content: bytes) -> tuple[dict, list[str]]:
    if b"%PDF-" not in content[:1024]:
        raise ImportError_("This file is not a PDF.")
    try:
        with pdfplumber.open(io.BytesIO(content)) as pdf:
            if len(pdf.pages) > MAX_PAGES:
                raise ImportError_(f"The PDF has more than {MAX_PAGES} pages; that does not look like a resume.")
            lines, links = _read_lines(pdf)
    except ImportError_:
        raise
    except Exception as e:  # pdfminer raises many unrelated types
        if isinstance(e.args[0] if e.args else None, PDFPasswordIncorrect):
            raise ImportError_(
                "This PDF is password-protected. Save a copy without the password, then import that."
            ) from e
        raise ImportError_(
            "This PDF couldn't be read. It may be damaged. Open it, save it as a new PDF, then import that."
        ) from e
    all_text = "".join(l["text"] for l in lines)
    if len(all_text) < 30 or all_text.count("(cid:") * 8 > len(all_text) / 2:
        raise ImportError_(
            "No readable text found in this PDF (it may be a scan or an image). Only text PDFs can be imported."
        )

    unplaced: list[str] = []
    headings = _find_headings(lines)
    right = max(l["x1"] for l in lines)
    order = sorted(headings)
    if order:
        header = _parse_header(lines[: order[0]], unplaced)
    else:
        unplaced.extend(l["text"] for l in lines)
        header = {"name": "", "phone": "", "email": "", "location": "", "links": []}
    sections = []
    for n, i in enumerate(order):
        body = lines[i + 1 : order[n + 1] if n + 1 < len(order) else len(lines)]
        title = lines[i]["text"].rstrip(":").strip()
        section = _build_section(title, headings[i], body, right)
        if not section["items"]:
            unplaced.append(lines[i]["text"])
            continue
        sections.append(section)

    for link in links:
        if not link["used"]:
            uri = link["uri"]  # bare, so placing it somewhere never prints a diagnostic on the resume
            if header["email"] and uri.lower().startswith("mailto:"):
                continue  # the printed address wins; its link is rebuilt from it
            if uri not in unplaced:
                unplaced.append(uri)
    return {"header": header, "sections": sections}, unplaced
