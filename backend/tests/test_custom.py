"""Custom sections, and reading edited LaTeX back into the forms."""

import copy

from app import latex, unlatex

BULLET = {"id": "b1", "text": "Built **fast** tools for 50% less & ran x_y"}
DATA = {
    "header": {"name": "Ana Lee", "phone": "555-010-0100", "email": "ana_lee@x.org", "location": "Austin, TX",
               "links": [{"id": "l1", "label": "github.com/ana", "url": "https://github.com/ana"}]},
    "sections": [
        {"id": "e", "type": "experience", "title": "Experience", "items": [
            {"id": "i1", "title": "Developer", "organization": "Acme", "date": "2024", "location": "Remote",
             "bullets": [BULLET, {"id": "h1", "text": "Kept out of this page", "hidden": True}, {"id": "b2", "text": "Shipped *it*"}]}]},
        {"id": "p", "type": "projects", "title": "Projects", "items": [
            {"id": "p1", "name": "Splice", "tech": "Python, C#", "date": "2025", "url": "github.com/ana/s", "bullets": [{"id": "b3", "text": "Did a thing"}]}]},
        {"id": "s", "type": "skills", "title": "Skills", "items": [{"id": "s1", "label": "Languages", "value": "Go, C++"}]},
        {"id": "t", "type": "text", "title": "Summary", "items": [{"id": "t1", "text": "Engineer who **ships**."}]},
        {"id": "c", "type": "custom", "title": "Awards", "bullets": True, "fields": [
            {"id": "n", "label": "Award", "slot": "title"}, {"id": "w", "label": "From", "slot": "detail"},
            {"id": "d", "label": "Year", "slot": "right"}, {"id": "u", "label": "Link", "slot": "link"}],
         "items": [{"id": "c1", "values": {"n": "Dean's list", "w": "UT", "d": "2023", "u": "example.org/a", "gone": "kept"},
                    "bullets": [{"id": "b4", "text": "Top 5%"}]}]},
        {"id": "empty", "type": "skills", "title": "Nothing yet", "items": []},
    ],
}


def test_custom_section_prints_where_each_field_was_put():
    tex = latex.render(DATA)
    assert r"\section{Awards}" in tex
    assert r"\href{https://example.org/a}{\underline{\textbf{Dean's list}}} $|$ \emph{UT}}{2023}" in tex
    assert r"\resumeItem{Top 5\%}" in tex and "kept" not in tex
    two = copy.deepcopy(DATA)
    two["sections"][4]["fields"][2]["slot"] = "subright"
    assert r"\textit{\small 2023}" in latex.render(two)


def test_unchanged_latex_reads_back_as_it_was():
    assert unlatex.read(latex.render(DATA) + "% my note\n", DATA) is DATA


def test_edits_are_carried_back_with_ids_and_hidden_bullets():
    tex = latex.render(DATA)
    for was, now in [("Built \\textbf{fast}", "Built \\textbf{quick}"), ("{Acme}", "{Acme \\& Co}"), ("Ana Lee", "Ana B. Lee"),
                     ("Go, C++", "Go, C++, Rust"), ("555-010-0100", "555-010-0199"), ("{Splice}", "{Splice 2}"),
                     ("Top 5\\%", "Top 1\\%")]:
        assert was in tex, was
        tex = tex.replace(was, now)
    tex = tex.replace("  \\resumeItem{Did a thing}\n", "  \\resumeItem{Did a thing}\n  \\resumeItem{And another \\& more}\n")
    new = unlatex.read(tex, DATA)
    job = new["sections"][0]["items"][0]
    assert [b["id"] for b in job["bullets"]] == ["b1", "h1", "b2"]
    assert job["bullets"][0]["text"] == "Built **quick** tools for 50% less & ran x_y"
    assert job["organization"] == "Acme & Co" and new["header"]["name"] == "Ana B. Lee" and new["header"]["phone"] == "555-010-0199"
    project = new["sections"][1]["items"][0]
    assert project["name"] == "Splice 2" and project["url"] == "github.com/ana/s"
    assert [b["text"] for b in project["bullets"]] == ["Did a thing", "And another & more"]
    assert new["sections"][4]["items"][0]["values"]["gone"] == "kept"
    assert new["sections"][-1]["id"] == "empty"


def test_latex_the_forms_cannot_hold_is_refused():
    tex = latex.render(DATA)
    for bad in (tex.replace("\\begin{document}", "\\usepackage{xcolor}\n\\begin{document}"),
                tex.replace("\\end{document}", "Extra words\n\\end{document}"),
                tex.replace("Did a thing", "Did a \\textsc{thing}"),
                tex.replace("\\resumeItemListStart", "\\vfill\n\\resumeItemListStart", 1)):
        assert unlatex.read(bad, DATA) is None


def test_back_to_forms_over_http_never_drops_latex_silently(client):
    made = client.post("/versions", json={"name": "A", "data": DATA}).json()
    base = f"/versions/{made['id']}"
    source = client.post(f"{base}/detach").json()["source"]
    client.put(base, json={"source": source.replace("Did a thing", "Did two things")})
    back = client.post(f"{base}/attach").json()
    assert back["mode"] == "form" and back["source"] is None
    assert back["data"]["sections"][1]["items"][0]["bullets"][0]["text"] == "Did two things"
    assert back["data"]["sections"][4]["fields"][0]["slot"] == "title"

    source = client.post(f"{base}/detach").json()["source"]
    client.put(base, json={"source": source.replace("\\end{document}", "Extra\n\\end{document}")})
    assert client.post(f"{base}/attach").status_code == 409
    assert client.get(base).json()["mode"] == "source"
    assert client.post(f"{base}/attach?force=true").json()["mode"] == "form"
    labels = [s["label"] for s in client.get(f"{base}/snapshots").json()]
    assert labels.count("Before forms") == 2

    copy_ = client.post(f"{base}/duplicate", json={"name": "B"}).json()
    assert copy_["data"]["sections"][4]["type"] == "custom"
    content = client.get("/backup").content
    for vid in (made["id"], copy_["id"]):
        client.delete(f"/versions/{vid}")
    assert client.post("/restore", files={"file": ("b.zip", content, "application/zip")}).json()["added"] == 2


def _jobs():
    job = lambda n: {"id": n, "title": f"Role {n}", "organization": f"Org {n}", "date": f"20{n}", "location": f"City {n}",
                     "bullets": [{"id": f"{n}-v", "text": f"Did work {n}"}, {"id": f"{n}-h", "text": f"Secret {n}", "hidden": True}]}
    return DATA | {"sections": [{"id": "e", "type": "experience", "title": "Experience", "items": [job("21"), job("22")]}]}


def _blocks(tex):
    """The preamble part, one block per job, and the rest."""
    head, *jobs = tex.split("\\resumeSubheading\n  {")
    last, tail = jobs[-1].split("\\resumeSubHeadingListEnd")
    jobs = ["\\resumeSubheading\n  {" + j for j in jobs[:-1] + [last]]
    return head, jobs, "\\resumeSubHeadingListEnd" + tail


def _secrets(data):
    return [(it["title"], [b["text"] for b in it["bullets"] if b.get("hidden")]) for s in data["sections"] for it in s["items"]]


def test_hidden_bullets_stay_with_their_own_entry():
    data = _jobs()
    head, (one, two), tail = _blocks(latex.render(data))
    new_job = "\\resumeSubheading\n  {Newest}{2030}{Elsewhere}{Town}\n\\resumeItemListStart\n  \\resumeItem{Fresh}\n\\resumeItemListEnd\n"
    added = unlatex.read(head + new_job + one + two + tail, data)
    assert _secrets(added) == [("Newest", []), ("Role 21", ["Secret 21"]), ("Role 22", ["Secret 22"])]
    assert added["sections"][0]["items"][0]["id"] not in ("21", "22")
    assert _secrets(unlatex.read(head + two + one + tail, data)) == [("Role 22", ["Secret 22"]), ("Role 21", ["Secret 21"])]
    edited = unlatex.read(head + one.replace("{Role 21}", "{Lead 21}") + two + tail, data)
    assert _secrets(edited) == [("Lead 21", ["Secret 21"]), ("Role 22", ["Secret 22"])]
    # deleting an entry that holds hidden bullets would lose them: ask first
    assert unlatex.read(head + two + tail, data) is None
    assert unlatex.read(head + new_job + two + tail, data) is None


def test_two_sections_with_one_title():
    data = _jobs()
    first, second = data["sections"][0]["items"]
    data["sections"] = [{"id": "x", "type": "experience", "title": "Work", "items": [first]},
                        {"id": "y", "type": "experience", "title": "Work", "items": [second]}]
    tex = latex.render(data)
    changed = unlatex.read(tex.replace("Did work 22", "Did more work"), data)
    assert [s["id"] for s in changed["sections"]] == ["x", "y"]
    assert _secrets(changed) == [("Role 21", ["Secret 21"]), ("Role 22", ["Secret 22"])]
    start, end = tex.index("\\section{Work}"), tex.rindex("\\section{Work}")
    assert unlatex.read(tex[:start] + tex[end:], data) is None  # the first one held a hidden bullet


def test_an_entry_that_prints_nothing_is_kept():
    data = _jobs()
    data["sections"][0]["items"].append({"id": "blank", "title": "", "organization": "", "date": "", "location": "", "bullets": []})
    back = unlatex.read(latex.render(data).replace("Did work 21", "Did other work"), data)
    assert [it["id"] for it in back["sections"][0]["items"]] == ["21", "22", "blank"]


def test_entries_typed_with_autocomplete_go_back_to_the_forms():
    """The exact text the editor's completions insert, with the fields filled in."""
    def before_last_end(tex, entry):  # the preamble names the macro too
        start, end = tex.rsplit("\\resumeSubHeadingListEnd", 1)
        return start + entry + "\\resumeSubHeadingListEnd" + end

    data = _jobs()
    bullets = "\\resumeItemListStart\n  \\resumeItem{Typed}\n\\resumeItemListEnd\n"
    tex = before_last_end(latex.render(data),
        "\\resumeSubheading\n  {Intern}{2031}{Lab}{Town}\n" + bullets)
    assert unlatex.read(tex, data)["sections"][0]["items"][-1]["title"] == "Intern"
    projects = DATA | {"sections": [s for s in DATA["sections"] if s["type"] == "projects"]}
    tex = before_last_end(latex.render(projects),
        "\\resumeProjectHeading\n  {\\small \\textbf{Kiln}}{2031}\n" + bullets)
    assert unlatex.read(tex, projects)["sections"][0]["items"][-1]["name"] == "Kiln"
