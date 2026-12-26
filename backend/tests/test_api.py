import io
import zipfile
import json
import base64
from datetime import timedelta

from conftest import TESTS

from app import store


def import_jake(client):
    with open(TESTS / "jake.pdf", "rb") as f:
        response = client.post("/import", files={"file": ("cv.pdf", f, "application/pdf")})
    assert response.status_code == 200, response.text
    return response.json()


def test_origin_and_host(client):
    assert client.get("/health").json() == {"ok": True, "tectonic": True}
    for origin in ("http://localhost:1420", "tauri://localhost", "http://tauri.localhost"):
        response = client.get("/health", headers={"Origin": origin})
        assert response.status_code == 200 and response.headers["access-control-allow-origin"] == origin
    for origin in ("https://evil.example", "null", "http://localhost:3000"):
        assert client.get("/versions", headers={"Origin": origin}).status_code == 403
        assert client.post("/versions", json={"name": "x"}, headers={"Origin": origin}).status_code == 403
    assert client.get("/health", headers={"Host": "evil.example:8756"}).status_code == 403
    assert client.get("/health", headers={"Host": "localhost:8756"}).status_code == 200
    preflight = client.options(
        "/versions/x", headers={"Origin": "tauri://localhost", "Access-Control-Request-Method": "PUT"}
    )
    assert preflight.status_code == 200


def test_import_create_original(client, data_dir):
    result = import_jake(client)
    assert client.get("/versions").json() == []
    pdf = (TESTS / "jake.pdf").read_bytes()
    assert client.get(f"/import/{result['importId']}/pdf").content == pdf
    version = client.post("/versions", json={"name": "A", "data": result["data"], "importId": result["importId"]}).json()
    assert version["data"] == result["data"] and version["hasOriginal"] and version["createdAt"].endswith("Z")
    vid = version["id"]
    assert [s["label"] for s in client.get(f"/versions/{vid}/snapshots").json()] == ["Imported"]
    copy = client.post(f"/versions/{vid}/duplicate", json={"name": "B"}).json()
    assert copy["id"] != vid and copy["data"] == version["data"]
    assert client.get(f"/versions/{copy['id']}/snapshots").json() == []
    assert client.delete(f"/versions/{vid}").status_code == 204
    assert client.get(f"/versions/{vid}").status_code == 404
    assert client.get(f"/versions/{copy['id']}/original").content == pdf
    assert client.get("/import/..%2F..%2Fresume.db/pdf").status_code == 404
    assert client.post("/versions", json={"name": "x", "importId": "../../x"}).status_code == 404


def test_autosave_snapshots_restore_detach(client, monkeypatch):
    version = client.post("/versions", json={"name": "V"}).json()
    url = f"/versions/{version['id']}"
    assert not version["hasOriginal"] and client.get(url + "/original").status_code == 404

    def labels():
        return [s["label"] for s in client.get(url + "/snapshots").json()]

    def named(name):
        data = version["data"]
        return data | {"header": data["header"] | {"name": name}}

    client.put(url, json={"name": "Renamed"})
    assert labels() == []
    client.put(url, json={"data": named("one")})
    client.put(url, json={"data": named("two")})
    assert labels() == ["Autosave"]  # within five minutes
    real_now = store.now
    monkeypatch.setattr(store, "now", lambda: real_now() + timedelta(minutes=6))
    client.put(url, json={"data": named("three")})
    assert labels() == ["Autosave", "Autosave"]

    saved = client.post(url + "/snapshots", json={"label": "keep"}).json()
    listed = client.get(url + "/snapshots").json()[0]
    assert listed["id"] == saved["id"] and listed["mode"] == "form" and listed["data"]["header"]
    client.put(url, json={"data": named("four")})
    restored = client.post(f"{url}/snapshots/{saved['id']}/restore").json()
    assert restored["data"]["header"]["name"] == "three"
    assert labels()[0] == "Before restore"
    newest_auto = client.get(url + "/snapshots").json()[-2]  # state before "three"
    assert client.post(f"{url}/snapshots/{newest_auto['id']}/restore").json()["data"]["header"]["name"] == "two"

    assert client.put(url, json={"source": "x"}).status_code == 409
    detached = client.post(url + "/detach").json()
    assert detached["mode"] == "source" and "\\begin{document}" in detached["source"]
    assert labels()[0] == "Before detach"
    assert client.put(url, json={"data": named("no")}).status_code == 409
    assert client.put(url, json={"source": "edited"}).json()["source"] == "edited"
    assert client.post(url + "/duplicate", json={"name": "c"}).json()["source"] == "edited"
    before = client.get(url + "/snapshots").json()
    back = client.post(f"{url}/snapshots/{[s for s in before if s['label'] == 'Before detach'][0]['id']}/restore")
    assert back.json()["mode"] == "form" and back.json()["source"] is None
    latest = client.get(url + "/snapshots").json()[0]["id"]  # taken just before that restore
    again = client.post(f"{url}/snapshots/{latest}/restore").json()
    assert again["mode"] == "source" and again["source"] == "edited"
    assert [v["name"] for v in client.get("/versions").json()] == ["Renamed", "c"]


def test_compile_and_latex_endpoints(client):
    data = import_jake(client)["data"]
    source = client.post("/latex", json={"data": data}).json()["source"]
    ok = client.post("/compile", json={"source": source}).json()
    assert base64.b64decode(ok["pdf"]).startswith(b"%PDF") and ok["warnings"] == []
    bad = client.post("/compile", json={"source": source.replace("\\begin{document}", "\\begin{document}\\nope")})
    body = bad.json()
    assert bad.status_code == 422 and body["detail"] == "Undefined control sequence"
    assert isinstance(body["line"], int) and body["log"]
    for invalid in ({}, {"data": {"header": {}}}):
        response = client.post("/compile", json=invalid)
        assert response.status_code == 422 and isinstance(response.json()["detail"], str)


def test_read_snapshot_shows_what_restore_would_give(client):
    url = f"/versions/{client.post('/versions', json={'name': 'V'}).json()['id']}"
    sid = client.post(url + "/snapshots", json={"label": "before"}).json()["id"]
    data = client.get(url).json()["data"]
    data["header"]["name"] = "Changed"
    client.put(url, json={"data": data})
    seen = client.get(f"{url}/snapshots/{sid}").json()
    assert seen["mode"] == "form" and seen["data"]["header"]["name"] != "Changed"
    assert client.get(url).json()["data"]["header"]["name"] == "Changed"  # reading changes nothing
    assert client.post(f"{url}/snapshots/{sid}/restore").json()["data"] == seen["data"]
    assert client.get(url + "/snapshots/nope").status_code == 404


def test_hidden_bullet_is_per_version(client):
    data = import_jake(client)["data"]
    bullet = data["sections"][0]["items"][0]["bullets"] if data["sections"][0]["items"][0]["bullets"] else data["sections"][1]["items"][0]["bullets"]
    bullet[0]["hidden"] = True
    original = client.post("/versions", json={"name": "A", "data": data}).json()
    copy = client.post(f"/versions/{original['id']}/duplicate", json={"name": "B"}).json()
    assert copy["data"] == original["data"] == data

    bullet[0].pop("hidden")
    client.put(f"/versions/{copy['id']}", json={"data": data})
    assert client.get(f"/versions/{copy['id']}").json()["data"] == data
    assert client.get(f"/versions/{original['id']}").json()["data"] != data


def test_delete_can_be_undone_until_erased(client, data_dir):
    result = import_jake(client)
    vid = client.post("/versions", json={"name": "A", "data": result["data"], "importId": result["importId"]}).json()["id"]
    assert client.delete(f"/versions/{vid}").status_code == 204
    assert client.get("/versions").json() == [] and client.get(f"/versions/{vid}").status_code == 404
    assert client.put(f"/versions/{vid}", json={"name": "B"}).status_code == 404
    assert [d["name"] for d in client.get("/deleted").json()] == ["A"]
    assert client.post(f"/deleted/{vid}/restore").json()["name"] == "A"
    assert [s["label"] for s in client.get(f"/versions/{vid}/snapshots").json()] == ["Imported"]
    assert client.get(f"/versions/{vid}/original").status_code == 200 and client.get("/deleted").json() == []
    # erasing is only for something already deleted
    assert client.delete(f"/deleted/{vid}").status_code == 204 and client.get(f"/versions/{vid}").status_code == 200
    client.delete(f"/versions/{vid}")
    assert client.delete(f"/deleted/{vid}").status_code == 204
    assert client.get("/deleted").json() == [] and not (data_dir / "originals" / f"{vid}.pdf").exists()


def test_old_deletions_are_purged(client, monkeypatch):
    vid = client.post("/versions", json={"name": "Old"}).json()["id"]
    client.delete(f"/versions/{vid}")
    monkeypatch.setattr(store, "KEEP_DELETED", timedelta(seconds=-1))
    assert client.get("/deleted").json() == []
    assert client.post(f"/deleted/{vid}/restore").status_code == 404


def test_a_bullet_can_be_updated_in_copies_only(client):
    result = import_jake(client)
    make = lambda name: client.post("/versions", json={"name": name, "data": result["data"], "importId": result["importId"]}).json()
    copy_of = lambda v, name: client.post(f"/versions/{v['id']}/duplicate", json={"name": name}).json()
    one = make("One")
    two = copy_of(one, "Two")
    three = copy_of(two, "Three")  # a copy of a copy
    gone, latex_one = copy_of(one, "Gone"), copy_of(one, "Raw")
    client.delete(f"/versions/{gone['id']}")
    client.post(f"/versions/{latex_one['id']}/detach")
    section = next(i for i, s in enumerate(one["data"]["sections"]) if s["type"] == "experience")
    bid = one["data"]["sections"][section]["items"][0]["bullets"][0]["id"]
    bullet = lambda vid: client.get(f"/versions/{vid}").json()["data"]["sections"][section]["items"][0]["bullets"][0]
    old = bullet(one["id"])["text"]

    hidden = two["data"]
    hidden["sections"][section]["items"][0]["bullets"][0]["hidden"] = True
    client.put(f"/versions/{two['id']}", json={"data": hidden})
    before = client.get(f"/versions/{two['id']}").json()["data"]
    one["data"]["sections"][section]["items"][0]["bullets"][0]["text"] = "Better wording"
    client.put(f"/versions/{one['id']}", json={"data": one["data"]})

    shared = client.get(f"/versions/{one['id']}/shared").json()[bid]
    assert {(c["name"], c["mode"]) for c in shared} == {("Two", "form"), ("Three", "form"), ("Raw", "source")}

    def apply(was, text, versions):
        changes = [{"versionId": v, "was": was, "text": text} for v in versions]
        return client.post(f"/versions/{one['id']}/shared/{bid}", json={"changes": changes}).json()

    ids = [two["id"], three["id"], latex_one["id"], gone["id"]]
    out = apply(old, "Better wording", ids)
    assert out == {"updated": [two["id"], three["id"]], "skipped": [latex_one["id"], gone["id"]]}
    assert client.get("/versions").json()[0]["id"] == one["id"]
    after = client.get(f"/versions/{two['id']}").json()["data"]
    before["sections"][section]["items"][0]["bullets"][0]["text"] = "Better wording"
    assert after == before  # hidden, layout and everything else untouched
    assert client.get(f"/versions/{two['id']}/snapshots").json()[0]["label"] == "Before shared update"

    assert apply(old, "Again", [two["id"]])["skipped"] == [two["id"]]  # it no longer reads that way
    assert apply("Better wording", old, out["updated"])["updated"] == out["updated"]  # undo
    assert bullet(three["id"])["text"] == old

    again = import_jake(client)  # the same file imported again: same words, its own bullets
    other = client.post("/versions", json={"name": "Separate import", "data": again["data"]}).json()
    assert all(c["versionId"] != other["id"] for c in client.get(f"/versions/{one['id']}/shared").json()[bid])


def test_backup_restores_into_an_empty_folder_and_never_overwrites(client, tmp_path, monkeypatch):
    result = import_jake(client)
    v = client.post("/versions", json={"name": "Keep", "data": result["data"], "importId": result["importId"]}).json()
    client.post(f"/versions/{v['id']}/snapshots", json={"label": "Mark"})
    binned = client.post("/versions", json={"name": "Binned"}).json()
    client.delete(f"/versions/{binned['id']}")
    pdf = client.get(f"/versions/{v['id']}/original").content
    archive = client.get("/backup").content
    restore = lambda content: client.post("/restore", files={"file": ("b.zip", content, "application/zip")})
    assert restore(archive).json() == {"added": 0, "skipped": 1}

    monkeypatch.setenv("RESUME_DATA_DIR", str(tmp_path / "new-mac"))
    assert client.get("/versions").json() == []
    assert restore(archive).json() == {"added": 1, "skipped": 0}
    back = client.get(f"/versions/{v['id']}").json()
    assert back["name"] == "Keep" and back["data"] == v["data"] and back["updatedAt"] == v["updatedAt"]
    assert client.get(f"/versions/{v['id']}/original").content == pdf
    assert [s["label"] for s in client.get(f"/versions/{v['id']}/snapshots").json()] == ["Mark", "Imported"]

    edited = back["data"]
    edited["header"]["name"] = "Edited since"
    client.put(f"/versions/{v['id']}", json={"data": edited})
    assert restore(archive).json() == {"added": 1, "skipped": 0}  # both are kept
    assert sorted(x["name"] for x in client.get("/versions").json()) == ["Keep", "Keep 2"]
    assert client.get(f"/versions/{v['id']}").json()["data"]["header"]["name"] == "Edited since"
    assert restore(archive).json() == {"added": 0, "skipped": 1}


def test_a_bad_backup_changes_nothing(client):
    def packed(manifest):
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w") as z:
            z.writestr("resplice.json", manifest)
        return out.getvalue()

    t = "2026-01-01T00:00:00.000000Z"
    good = {"id": "a" * 32, "name": "x", "mode": "form", "data": json.dumps({"header": {"name": "", "phone": "", "email": "", "location": "", "links": []}, "sections": []}),
            "createdAt": t, "updatedAt": t, "snapshots": []}  # fmt: skip
    for content in (b"not a zip", packed("{}"),
                    packed(json.dumps({"format": 1, "versions": [good, good | {"id": "../../etc/passwd"}]})),
                    packed(json.dumps({"format": 1, "versions": [good, good | {"id": "b" * 32, "data": "{}"}]}))):  # fmt: skip
        assert client.post("/restore", files={"file": ("b.zip", content, "application/zip")}).status_code == 422
    assert client.get("/versions").json() == []
