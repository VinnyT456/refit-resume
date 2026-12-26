import re

import pdfplumber
import pytest
from conftest import TESTS

from app import importer, latex


def strip_ids(value):
    if isinstance(value, dict):
        return {k: strip_ids(v) for k, v in value.items() if k != "id"}
    return [strip_ids(v) for v in value] if isinstance(value, list) else value


def parse(name):
    data, unplaced = importer.parse_pdf((TESTS / name).read_bytes())
    return strip_ids(data), unplaced


def entry(title, date, organization, location, bullets):
    return (title, date, organization, location, len(bullets), bullets[0] if bullets else None)


def rows(section):
    return [
        entry(i["title"], i["date"], i["organization"], i["location"], [b["text"] for b in i["bullets"]])
        for i in section["items"]
    ]


def test_jake():
    data, unplaced = parse("jake.pdf")
    assert unplaced == []  # template's mailto differs from the shown address, which wins
    assert data["header"] == {
        "name": "Jake Ryan", "phone": "123-456-7890", "email": "jake@su.edu", "location": "",
        "links": [{"label": "linkedin.com/in/jake", "url": "https://linkedin.com/in/..."},
                  {"label": "github.com/jake", "url": "https://github.com/..."}],
    }  # fmt: skip
    education, experience, projects, skills = data["sections"]
    assert [(s["title"], s["type"]) for s in data["sections"]] == [
        ("Education", "education"), ("Experience", "experience"),
        ("Projects", "projects"), ("Technical Skills", "skills")]  # fmt: skip
    assert rows(education) == [
        ("Bachelor of Arts in Computer Science, Minor in Business", "Aug. 2018 – May 2021",
         "Southwestern University", "Georgetown, TX", 0, None),
        ("Associate’s in Liberal Arts", "Aug. 2014 – May 2018", "Blinn College", "Bryan, TX", 0, None),
    ]  # fmt: skip
    assert [r[:5] for r in rows(experience)] == [
        ("Undergraduate Research Assistant", "June 2020 – Present", "Texas A&M University", "College Station, TX", 3),
        ("Information Technology Support Specialist", "Sep. 2018 – Present",
         "Southwestern University", "Georgetown, TX", 3),
        ("Artificial Intelligence Research Assistant", "May 2019 – July 2019",
         "Southwestern University", "Georgetown, TX", 6),
    ]  # fmt: skip
    assert [(p["name"], p["tech"], p["date"], len(p["bullets"])) for p in projects["items"]] == [
        ("Gitlytics", "Python, Flask, React, PostgreSQL, Docker", "June 2020 – Present", 4),
        ("Simple Paintball", "Spigot API, Java, Maven, TravisCI, Git", "May 2018 – May 2020", 4),
    ]
    assert [s["label"] for s in skills["items"]] == ["Languages", "Frameworks", "Developer Tools", "Libraries"]
    assert skills["items"][3]["value"] == "pandas, NumPy, Matplotlib"


def test_other_layout():
    data, unplaced = parse("other.pdf")
    header = data["header"]
    assert (header["name"], header["email"], header["phone"], header["location"]) == (
        "Priya Raman", "priya.raman@example.com", "(512) 555-0147", "Austin, TX")  # fmt: skip
    assert header["links"] == [{"label": "Portfolio", "url": "https://priya.example.dev"}]
    sections = {s["title"]: s for s in data["sections"]}
    assert [s["type"] for s in data["sections"]] == ["text", "experience", "projects", "text", "skills", "text"]
    assert len(sections["PROFILE"]["items"]) == 1  # wrapped paragraph joined
    work = rows(sections["WORK HISTORY"])
    assert [r[:5] for r in work] == [
        ("Senior Software Engineer", "03/2019 - 01/2021", "Northwind Labs", "Denver, CO", 2),
        ("Data Analyst", "06/2016 - 02/2019", "Contoso Inc.", "Remote", 1),
    ]
    assert work[0][5].endswith("every historical total identical")  # wrapped bullet joined
    project = sections["SELECTED PROJECTS"]["items"][0]
    assert (project["name"], project["tech"], project["date"]) == ("Ledgerline", "Rust, SQLite", "2023")
    assert [(s["label"], s["value"]) for s in sections["CORE COMPETENCIES"]["items"]] == [
        ("Languages", "Go, Rust, Python, SQL"), ("Tools", "Docker, Terraform, Grafana")]  # fmt: skip
    assert len(sections["AWARDS"]["items"]) == 2
    assert unplaced == ["https://example.com/docs"]


@pytest.mark.parametrize("name", ["jake.pdf", "other.pdf"])
def test_no_text_is_dropped(name):
    data, unplaced = parse(name)
    kept = []

    def walk(value):
        if isinstance(value, dict):
            for key, v in value.items():
                if key != "type":
                    walk(v)
        elif isinstance(value, list):
            for v in value:
                walk(v)
        else:
            kept.append(value)

    walk(data)
    walk(unplaced)
    kept = re.sub(r"\s", "", " ".join(kept))
    with pdfplumber.open(TESTS / name) as doc:
        words = [w["text"] for page in doc.pages for w in page.extract_words(x_tolerance_ratio=0.15)]
    # separators and punctuation that the structure itself replaces
    missing = [t for w in words for t in [w.strip("|•·$,:()–—-")] if t and t not in kept]
    assert missing == []


@pytest.mark.parametrize("name", ["jake.pdf", "other.pdf"])
def test_round_trip(name):
    data, _ = importer.parse_pdf((TESTS / name).read_bytes())
    pdf, warnings = latex.compile_tex(latex.render(data))
    again, unplaced = importer.parse_pdf(pdf)
    assert strip_ids(again) == strip_ids(data)
    assert warnings == [] and unplaced == []


def test_rejects_bad_files(client):
    def upload(content):
        return client.post("/import", files={"file": ("../../x.pdf", content, "application/pdf")})

    assert "not a PDF" in upload(b"hello").json()["detail"]
    assert "couldn't be read" in upload(b"%PDF-1.7 garbage").json()["detail"]
    scanned = latex.compile_tex(latex.render(
        {"header": {"name": "", "phone": "", "email": "", "location": "", "links": []}, "sections": []}))[0]
    assert "No readable text" in upload(scanned).json()["detail"]
    for size in (10 * 1024 * 1024 + 1, 11 * 1024 * 1024):
        response = upload(b"%PDF-" + b"0" * size)
        assert response.status_code == 413 and isinstance(response.json()["detail"], str)


def test_single_line_headings():
    data, unplaced = parse("oneline.pdf")
    experience, education = data["sections"][:2]
    assert [r[:3] for r in rows(experience)] == [
        ("Software Engineer", "Jan 2020 - Present", "Acme Corp"),
        ("Developer", "2018 – 2019", "Globex"),
        ("Analyst", "2016", "Initech"),
    ]
    assert rows(education)[0][:3] == ("BSc Physics", "2014 – 2018", "MIT")
    assert unplaced == []


def test_bold_job_titles_are_not_headings():
    data, _ = parse("oneline.pdf")
    assert [s["title"] for s in data["sections"]] == ["Experience", "Education", "Skills"]


@pytest.mark.parametrize("glyph", ["\uf0b7", "\uf0a7", "(cid:127)", "•"])
@pytest.mark.parametrize("glued", [False, True])
def test_word_processor_bullets(glyph, glued):
    def word(text, x):
        return {"text": text, "x0": x, "x1": x + 30, "top": 0, "size": 11, "font": "F", "bold": False, "italic": False}

    words = [word(glyph + "Built", 40)] if glued else [word(glyph, 40), word("Built", 80)]
    line = importer._make_line(words, 0)
    assert line["bullet"] and line["text"] == "Built"


def test_header_labels_are_not_dropped():
    link = {"uri": "mailto:me@x.io", "used": False}
    words = [{"text": t, "x0": x, "x1": x + 40, "top": 0, "size": 11, "link": link_}
             for t, x, link_ in (("Email", 0, link), ("me", 45, link))]  # fmt: skip
    name = [{"text": "Sam", "x0": 0, "x1": 40, "top": 0, "size": 24, "link": None}]
    unplaced = []
    header = importer._parse_header([{"words": name}, {"words": words}], unplaced)
    assert header["email"] == "me@x.io" and unplaced == ["Email me"]


def test_bold_and_italic_words_survive_import():
    data = {"header": {"name": "Jo Doe", "phone": "", "email": "jo@x.org", "location": "", "links": []}, "sections": [
        {"id": "s", "type": "experience", "title": "Experience", "items": [
            {"id": "i", "title": "Engineer", "date": "May 2020 – June 2021", "organization": "Acme Corp", "location": "Austin, TX",
             "bullets": [{"id": "a", "text": "Cut build time by **forty percent** using *incremental* caching."},
                         {"id": "b", "text": "*A bullet that is italic from end to end.*"}]}]}]}
    pdf, _ = latex.compile_tex(latex.render(data))
    bullets = importer.parse_pdf(pdf)[0]["sections"][0]["items"][0]["bullets"]
    assert bullets[0]["text"] == "Cut build time by **forty percent** using *incremental* caching."
    assert bullets[1]["text"] == "A bullet that is italic from end to end."  # its own look, not a mark
