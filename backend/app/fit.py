"""Fit our template to an imported PDF's margins and spacing.

Both PDFs hold the same text, so: measure the original, render ours, measure that,
and feed the differences back into the render. No model of LaTeX internals needed.
"""

import io
import logging
from statistics import median

import pdfplumber

from . import latex

_BULLETS = "•◦▪‣·"


def _measure(pdf_bytes: bytes) -> dict:
    """Edges (bp), line-to-line gaps by kind of line, on page 1 and onwards."""
    lines, rules = [], []
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        for number, page in enumerate(pdf.pages[:3]):
            rules += [(s["x0"], s["x1"]) for s in page.lines + page.rects if s["width"] > page.width / 2]
            for line in page.extract_text_lines():
                first = line["chars"][0]
                lines.append(
                    {
                        "page": number,
                        "y": page.height - first["matrix"][5],  # baseline
                        "x0": line["x0"],
                        "x1": line["x1"],
                        "size": first["size"],
                        "font": first["fontname"].split("+")[-1].lower(),
                        "text": line["text"],
                    }
                )
    if len(lines) < 4:
        raise ValueError("too little text to measure")

    def italic(line):
        return any(k in line["font"] for k in ("ti", "ital", "obli"))

    kinds, seen_section = [], False
    for i, line in enumerate(lines):
        nxt = lines[i + 1] if i + 1 < len(lines) else None
        caps = "csc" in line["font"] or "caps" in line["font"]
        if i == 0:
            kind = "name"
        elif line["text"][0] in _BULLETS:
            kind = "bullet"
        elif caps and line["size"] > 11:
            kind, seen_section = "section", True
        elif not seen_section:
            kind = "contact"
        elif kinds[-1] in ("bullet", "cont") and line["x0"] > lines[i - 1]["x0"] - 1 + (9 if kinds[-1] == "bullet" else 0):
            kind = "cont"
        elif italic(line):
            kind = "sub"
        elif nxt and nxt["text"][0] in _BULLETS:
            kind = "proj"
        elif nxt and italic(nxt):
            kind = "title"
        else:
            kind = "row"
        kinds.append(kind)

    gaps: dict[str, list[float]] = {}
    for (a, ka), (b, kb) in zip(zip(lines, kinds), zip(lines[1:], kinds[1:])):
        if a["page"] == b["page"]:
            ka = "bullet" if ka == "cont" and kb != "cont" else ka
            key = "wrap" if kb == "cont" else f"{ka}>{kb}"
            gaps.setdefault(key, []).append(b["y"] - a["y"])

    left = min(x0 for x0, _ in rules) if rules else min(l["x0"] for l in lines)
    right = max(x1 for _, x1 in rules) if rules else max(l["x1"] for l in lines)
    projects = [l["size"] for l, k in zip(lines, kinds) if k == "proj"]
    return {
        "left": left,
        "right": right,
        "top": lines[0]["y"],
        "bottom": max(l["y"] for l in lines),
        "gaps": {k: median(v) for k, v in gaps.items()},
        "proj": median(projects) if projects else None,
    }


def _clamp(value: float, limit: float) -> float:
    return round(max(-limit, min(limit, value)), 2)


def _contact_order(header: dict, pdf_bytes: bytes) -> list[str]:
    """Which kind of contact sits in each position of the original. Links keep the form's order."""
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        top = " ".join((pdf.pages[0].extract_text() or "").split("\n")[:5]).lower()
    values = {k: header[k] for k in ("phone", "email", "location")}
    values |= {link["id"]: link["label"] or link["url"] for link in header["links"]}
    found = {k: top.find(v.lower()) for k, v in values.items() if v.strip()}
    order = sorted((k for k, at in found.items() if at >= 0), key=found.get)
    return [k if k in ("phone", "email", "location") else "link" for k in order]


def fit(original: bytes, data: dict) -> dict:
    """A `layout` for data. Empty when the original can't be measured, so stock Jake is used."""
    try:
        want = _measure(original)
        layout = {"x": 0.0, "w": 0.0, "y": 0.0, "h": 0.0, "gaps": {}, "bigProjects": False}
        layout["contacts"] = _contact_order(data["header"], original)
        layout["bigProjects"] = bool(want["proj"] and want["proj"] > 10.5)
        for _ in range(4):
            pdf, _warnings = latex.compile_tex(latex.render({**data, "layout": layout}), single_pass=True)
            have = _measure(pdf)
            layout["x"] = _clamp(layout["x"] + want["left"] - have["left"], 40)
            layout["w"] = _clamp(layout["w"] + (want["right"] - want["left"]) - (have["right"] - have["left"]), 60)
            layout["y"] = _clamp(layout["y"] + want["top"] - have["top"], 40)
            # Room below the original's last line, or TeX squeezes every gap to make the page fit
            # and the spacing never converges. 780bp keeps the text on the 792bp paper.
            layout["h"] = _clamp(max(0.0, min(780, want["bottom"] + 24) - 756 - layout["y"]), 60)
            for key, gap in want["gaps"].items():
                if key in have["gaps"]:
                    layout["gaps"][key] = _clamp(layout["gaps"].get(key, 0.0) + gap - have["gaps"][key], 20)
        pdf, _warnings = latex.compile_tex(latex.render({**data, "layout": layout}), single_pass=True)
        with pdfplumber.open(io.BytesIO(pdf)) as ours, pdfplumber.open(io.BytesIO(original)) as theirs:
            if len(ours.pages) > len(theirs.pages):
                return {}  # a fit that spills onto another page is worse than stock
        return layout | {"rigid": True}
    except Exception:  # fitting is a nicety: never let it block an import or opening a version
        logging.getLogger(__name__).warning("could not fit layout", exc_info=True)
        return {}
