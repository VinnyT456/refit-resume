import io

import pdfplumber
import pytest

from app import fit, latex


def _resume(layout=None, jobs=3):
    bullet = lambda i: {"id": f"b{i}", "text": f"Built service number {i} that handled a steady stream of requests"}
    job = lambda i: {
        "id": f"j{i}", "title": f"Engineer {i}", "date": "2024 -- 2025", "organization": "Example Co",
        "location": "Remote", "bullets": [bullet(i * 10 + k) for k in range(3)],
    }  # fmt: skip
    data = {
        "header": {"name": "Sam Sample", "phone": "555-010-0100", "email": "sam@example.com",
                   "location": "Springfield", "links": []},
        "sections": [{"id": "s", "type": "experience", "title": "Experience", "items": [job(i) for i in range(1, jobs + 1)]}],
    }  # fmt: skip
    return data | ({"layout": layout} if layout else {})


def _baselines(pdf):
    with pdfplumber.open(io.BytesIO(pdf)) as doc:
        page = doc.pages[0]
        return [(line["x0"], page.height - line["chars"][0]["matrix"][5]) for line in page.extract_text_lines()]


@pytest.mark.skipif(not latex.find_tectonic(), reason="needs Tectonic")
@pytest.mark.parametrize("jobs", [3, 9])  # 9 fills the page, where TeX squeezes the gaps if it lacks room
def test_fit_recovers_a_tighter_layout(jobs):
    tight = {"x": -7, "w": 14, "y": -14, "h": 30, "gaps": {"bullet>bullet": -2, "sub>bullet": -4, "bullet>title": -5}}
    original = latex.compile_tex(latex.render(_resume(tight, jobs)))[0]
    layout = fit.fit(original, _resume(jobs=jobs))
    ours = latex.compile_tex(latex.render(_resume(layout, jobs)))[0]
    pairs = list(zip(_baselines(original), _baselines(ours), strict=True))
    assert max(abs(a[0] - b[0]) for a, b in pairs) < 1
    assert max(abs(a[1] - b[1]) for a, b in pairs) < 1


def test_fit_gives_up_quietly_on_garbage():
    assert fit.fit(b"not a pdf", _resume()) == {}


def test_fitted_contact_order_still_follows_the_form_for_links():
    data = _resume({"contacts": ["location", "link", "email", "link"]})
    links = [{"id": "a", "label": "first.dev", "url": "first.dev"}, {"id": "b", "label": "second.dev", "url": "second.dev"}]
    for order in (links, links[::-1]):
        data["header"]["links"] = order
        tex = latex.render(data)
        line = tex[tex.index("\\small Springfield") :].split("\n")[0]
        assert line.index("Springfield") < line.index(order[0]["label"]) < line.index("sam@") < line.index(order[1]["label"])
        assert "555-010-0100" in line  # a slot the original lacked goes at the end


def test_link_ids_in_a_stored_layout_never_print_a_link_twice():
    data = _resume({"contacts": ["location", "a"]})
    data["header"]["links"] = [{"id": "a", "label": "first.dev", "url": "first.dev"}]
    assert latex.render(data).count(r"\underline{first.dev}") == 1
