"""Renders the home screen demo from the real template: two pages and where the edited text sits.

Run from backend/:  .venv/bin/python scripts/demo.py
"""
import copy
import io
import json
import pathlib
import sys

import pdfplumber

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app import importer, latex  # noqa: E402

OUT = ROOT.parent / "frontend"
BULLET = "Visualized GitHub data to show collaboration"
WEAK = "Made some charts"
SKILL = ", FastAPI"


def compile_page(data):
    pdf, _ = latex.compile_tex(latex.render(data))
    doc = pdfplumber.open(io.BytesIO(pdf))
    assert len(doc.pages) == 1, "the demo resume must stay one page"
    return doc.pages[0]


def span(page, text, start=0):
    """Box of `text` in page percentages, plus the right edge of each character from `start` on."""
    hit = page.search(text, regex=False)[0]
    chars = hit["chars"]
    w, h = page.width, page.height
    top, bottom = min(c["top"] for c in chars), max(c["bottom"] for c in chars)
    edges, at = [], 0
    for c in chars:
        # pdfplumber leaves the spaces out of a match's characters, so walk the text alongside.
        while at < len(text) and text[at] != c["text"]:
            edges.append(edges[-1] if edges else c["x0"])
            at += 1
        edges.append(c["x1"])
        at += 1
    return {
        "x": 100 * chars[0]["x0"] / w,
        "y": 100 * (top - 1.5) / h,
        "h": 100 * (bottom - top + 3.5) / h,
        "stops": [round(100 * e / w, 3) for e in edges[start:]],
    }


def main():
    data, _ = importer.parse_pdf((ROOT / "tests" / "jake.pdf").read_bytes())
    lines = [b for s in data["sections"] for it in s["items"] for b in it.get("bullets", [])]
    target = next(b for b in lines if b["text"].startswith(BULLET))
    target["text"] = BULLET
    skill = next(it for s in data["sections"] if s["type"] == "skills" for it in s["items"] if SKILL in it["value"])
    skill["value"] = skill["value"].replace(SKILL, "") + SKILL

    weak = copy.deepcopy(data)
    for s in weak["sections"]:
        for it in s["items"]:
            for b in it.get("bullets", []):
                if b["text"] == BULLET:
                    b["text"] = WEAK
            if it.get("value") == skill["value"]:
                it["value"] = skill["value"].removesuffix(SKILL)

    before, after = compile_page(weak), compile_page(data)
    for name, page in (("before", before), ("after", after)):
        # Sharp for close-ups; a small one for the full page, where the browser would drop the thin rules of the big one.
        for suffix, dpi in (("", 300), ("_full", 110)):
            page.to_image(resolution=dpi).original.convert("L").save(OUT / "public" / "demo" / f"{name}{suffix}.png", optimize=True)

    # Where three sections start, for the reorder beat.
    tops = {key: round(100 * (after.search(title, regex=False, case=False)[0]["top"] - 3) / after.height, 3)
            for key, title in (("experience", "Experience"), ("projects", "Projects"), ("skills", "Technical Skills"))}
    assert tops["experience"] < tops["projects"] < tops["skills"], tops

    full = span(after, skill["value"])
    skills = span(after, skill["value"], start=len(skill["value"]) - len(SKILL))
    skills["x"] = full["stops"][-len(SKILL) - 1]
    (OUT / "src" / "demo.json").write_text(json.dumps({
        "bullet": {"text": BULLET, "weak": WEAK, **span(after, BULLET), "weakEnd": span(before, WEAK)["stops"][-1]},
        "skill": {"text": SKILL, "shown": skill["value"].removesuffix(SKILL), **skills},
        "tops": tops,
    }, indent=1) + "\n")


if __name__ == "__main__":
    main()
