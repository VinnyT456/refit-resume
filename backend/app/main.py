"""HTTP API. See ../../CONTRACT.md."""

import base64
import json
import sqlite3
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import FastAPI, File, HTTPException, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from . import backup, fit, importer, latex, store, unlatex

ORIGINS = ["http://localhost:1420", "tauri://localhost", "http://tauri.localhost"]
HOSTS = {"127.0.0.1", "localhost"}
MAX_UPLOAD = 10 * 1024 * 1024
MAX_BODY = MAX_UPLOAD + 64 * 1024  # multipart overhead
MAX_BACKUP = 200 * 1024 * 1024  # many versions with their PDFs

# ---------------------------------------------------------------- models

Id = Annotated[str, Field(min_length=1)]


class Link(BaseModel):
    id: Id
    label: str
    url: str


class Bullet(BaseModel):
    id: Id
    text: str
    hidden: bool | None = None  # kept in this version, left off the page


class Header(BaseModel):
    name: str
    phone: str
    email: str
    location: str
    links: list[Link]


class EducationItem(BaseModel):
    id: Id
    organization: str
    location: str
    title: str
    date: str
    bullets: list[Bullet]


class ExperienceItem(BaseModel):
    id: Id
    title: str
    date: str
    organization: str
    location: str
    bullets: list[Bullet]


class ProjectItem(BaseModel):
    id: Id
    name: str
    tech: str
    date: str
    url: str
    bullets: list[Bullet]


class SkillItem(BaseModel):
    id: Id
    label: str
    value: str


class TextItem(BaseModel):
    id: Id
    text: str


class SectionBase(BaseModel):
    id: Id
    title: str


class EducationSection(SectionBase):
    type: Literal["education"]
    items: list[EducationItem]


class ExperienceSection(SectionBase):
    type: Literal["experience"]
    items: list[ExperienceItem]


class ProjectsSection(SectionBase):
    type: Literal["projects"]
    items: list[ProjectItem]


class SkillsSection(SectionBase):
    type: Literal["skills"]
    items: list[SkillItem]


class TextSection(SectionBase):
    type: Literal["text"]
    items: list[TextItem]


class CustomField(BaseModel):
    id: Id
    label: str
    slot: Literal["title", "detail", "right", "sub", "subright", "link"]


class CustomItem(BaseModel):
    id: Id
    values: dict[str, str] = {}
    bullets: list[Bullet] = []


class CustomSection(SectionBase):
    type: Literal["custom"]
    fields: list[CustomField]
    bullets: bool = True
    items: list[CustomItem]


Section = Annotated[
    EducationSection | ExperienceSection | ProjectsSection | SkillsSection | TextSection | CustomSection,
    Field(discriminator="type"),
]


class Layout(BaseModel):
    """Margins and spacing fitted to an imported PDF. All zero means stock Jake."""

    x: float = 0
    w: float = 0
    y: float = 0
    h: float = 0
    gaps: dict[str, float] = {}
    bigProjects: bool = False
    contacts: list[str] = []
    rigid: bool | None = None  # fitted with spacing that cannot shrink


class ResumeData(BaseModel):
    header: Header
    sections: list[Section]
    layout: Layout | None = None


class NewVersion(BaseModel):
    name: str
    data: ResumeData | None = None
    importId: str | None = None


class VersionPatch(BaseModel):
    name: str | None = None
    data: ResumeData | None = None
    source: str | None = None


class Name(BaseModel):
    name: str


class BulletChange(BaseModel):
    versionId: str
    was: str  # only replace what the person saw
    text: str


class BulletChanges(BaseModel):
    changes: list[BulletChange]


class Label(BaseModel):
    label: str


class CompileRequest(BaseModel):
    data: ResumeData | None = None
    source: str | None = None
    live: bool = False  # the preview while typing


class LatexRequest(BaseModel):
    data: ResumeData


BLANK = {"header": {"name": "", "phone": "", "email": "", "location": "", "links": []}, "sections": []}

# ---------------------------------------------------------------- app and security

@asynccontextmanager
async def lifespan(_):
    latex.AUTO_FORMAT = True
    latex.build_format_later()
    latex.SPARES = True
    yield
    latex.stop_spares()


app = FastAPI(title="Refit", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


class Guard:
    """Reject foreign Host (DNS rebinding), foreign Origin (other web pages) and huge bodies."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            headers = {k.decode("latin-1"): v.decode("latin-1") for k, v in scope["headers"]}
            host = headers.get("host", "").rsplit(":", 1)[0].lower()
            origin = headers.get("origin")
            length = headers.get("content-length", "")
            error = None
            if host not in HOSTS:
                error = 403, "Host not allowed"
            elif origin is not None and origin not in ORIGINS:
                error = 403, "Origin not allowed"
            elif length.isdigit() and int(length) > (MAX_BACKUP if scope["path"] == "/restore" else MAX_BODY):
                error = 413, "File is too large (maximum 10 MB)"
            if error:
                await JSONResponse({"detail": error[1]}, error[0])(scope, receive, send)
                return
        await self.app(scope, receive, send)


app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["*"], allow_headers=["*"])
app.add_middleware(Guard)  # added last = outermost


@app.exception_handler(RequestValidationError)
def invalid_request(_, exc: RequestValidationError):
    first = exc.errors()[0]
    where = ".".join(str(p) for p in first["loc"])
    return JSONResponse({"detail": f"Invalid request at {where}: {first['msg']}"}, 422)


@app.exception_handler(latex.CompileError)
def compile_failed(_, exc: latex.CompileError):
    return JSONResponse({"detail": exc.detail, "line": exc.line, "log": exc.log}, 422)


def found(row, what="Version"):
    if row is None:
        raise HTTPException(404, f"{what} not found")
    return row


def clean_name(name: str) -> str:
    return name.strip() or "Untitled"


def pdf_response(path):
    return FileResponse(path, media_type="application/pdf")


# ---------------------------------------------------------------- routes
# Plain `def` routes run in a thread pool, so a compile never blocks autosave.


@app.get("/health")
def health():
    return {"ok": True, "tectonic": latex.find_tectonic() is not None}


@app.get("/versions")
def list_versions():
    with store.db() as con:
        store.purge(con)
        return store.list_versions(con)


@app.post("/versions")
def create_version(body: NewVersion):
    original = None
    if body.importId is not None:
        original = found(store.import_path(body.importId), "Import")
    data = body.data.model_dump(exclude_none=True) if body.data else BLANK
    with store.db() as con:
        row = store.insert(con, clean_name(body.name), data, original=original)
        if original:
            store.snapshot(con, row, "Imported")
        return store.full(row)


@app.get("/deleted")
def list_deleted():
    with store.db() as con:
        store.purge(con)
        return store.deleted_versions(con)


@app.post("/deleted/{vid}/restore")
def undelete_version(vid: str):
    with store.db() as con:
        return store.full(found(store.undelete(con, vid)))


@app.delete("/deleted/{vid}", status_code=204)
def erase_version(vid: str):
    with store.db() as con:
        store.erase(con, vid)
    return Response(status_code=204)


@app.get("/versions/{vid}")
def get_version(vid: str):
    with store.db() as con:
        row = found(store.get(con, vid))
    data, original = json.loads(row["data"]), store.original_path(row["id"])
    # Imported before layout fitting, or fitted while LaTeX could still squeeze a full page: fit once more.
    if not (data.get("layout") or {}).get("rigid") and row["mode"] == "form" and original.is_file():
        layout = fit.fit(original.read_bytes(), data)  # compiles outside the lock
        with store.db() as con:
            row = found(store.get(con, vid))
            current = json.loads(row["data"])
            if not (current.get("layout") or {}).get("rigid"):
                layout = (layout or current.get("layout") or {}) | {"rigid": True}
                con.execute("UPDATE versions SET data = ? WHERE id = ?", (json.dumps(current | {"layout": layout}), vid))
                row = store.get(con, vid)
    return store.full(row)


@app.put("/versions/{vid}")
def update_version(vid: str, body: VersionPatch):
    with store.db() as con:
        row = found(store.get(con, vid))
        if body.data is not None and row["mode"] != "form":
            raise HTTPException(409, "This version is in source mode; its form data cannot be edited")
        if body.source is not None and row["mode"] != "source":
            raise HTTPException(409, "This version is in form mode; detach it before editing the source")
        changes = {}
        if body.data is not None:
            data, old = body.data.model_dump(exclude_none=True), json.loads(row["data"])
            if "layout" in old:
                data.setdefault("layout", old["layout"])
            if data != old:
                changes["data"] = json.dumps(data)
        if body.source is not None and body.source != row["source"]:
            changes["source"] = body.source
        if changes and store.snapshot_is_stale(con, vid):
            store.snapshot(con, row, "Autosave")
        if body.name is not None and clean_name(body.name) != row["name"]:
            changes["name"] = clean_name(body.name)
        if changes:
            row = store.update(con, vid, **changes)
        return store.full(row)


@app.post("/versions/{vid}/duplicate")
def duplicate_version(vid: str, body: Name):
    with store.db() as con:
        row = found(store.get(con, vid))
        copy = store.insert(
            con,
            clean_name(body.name),
            json.loads(row["data"]),
            mode=row["mode"],
            source=row["source"],
            original=store.original_path(row["id"]),
        )
        return store.full(copy)


@app.delete("/versions/{vid}", status_code=204)
def delete_version(vid: str):
    with store.db() as con:
        store.delete(con, found(store.get(con, vid))["id"])
    return Response(status_code=204)


@app.post("/versions/{vid}/detach")
def detach_version(vid: str):
    with store.db() as con:
        row = found(store.get(con, vid))
        if row["mode"] == "form":
            store.snapshot(con, row, "Before detach")
            row = store.update(con, vid, mode="source", source=latex.render(json.loads(row["data"])))
        return store.full(row)


@app.post("/versions/{vid}/attach")
def attach_version(vid: str, force: bool = False):
    """Back to the forms. LaTeX edits come along when they can be read; otherwise only if asked to."""
    with store.db() as con:
        row = found(store.get(con, vid))
        if row["mode"] == "source":
            before = json.loads(row["data"])
            data = unlatex.read(row["source"] or "", before)
            if data is None:
                if not force:
                    raise HTTPException(409, "Some of your LaTeX can't be shown in the forms")
                data = before
            store.snapshot(con, row, "Before forms")
            data = ResumeData.model_validate(data).model_dump(exclude_none=True)
            row = store.update(con, vid, mode="form", source=None, data=json.dumps(data))
        return store.full(row)


@app.get("/versions/{vid}/shared")
def shared_bullets(vid: str):
    with store.db() as con:
        row = found(store.get(con, vid))
        return store.shared_bullets(con, row["id"], store.bullets(json.loads(row["data"])))


@app.post("/versions/{vid}/shared/{bid}")
def update_shared_bullet(vid: str, bid: str, body: BulletChanges):
    """Change one bullet's text in other versions. Nothing else about them changes."""
    updated, skipped = [], []
    with store.db() as con:
        found(store.get(con, vid))
        for change in body.changes:
            row = store.get(con, change.versionId)
            data = json.loads(row["data"]) if row and row["id"] != vid and row["mode"] == "form" else None
            bullet = store.bullets(data).get(bid) if data else None
            if not bullet or bullet["text"] != change.was:
                skipped.append(change.versionId)
                continue
            store.snapshot(con, row, "Before shared update")
            bullet["text"] = change.text
            store.update(con, row["id"], data=json.dumps(data))
            updated.append(row["id"])
        if updated:
            store.update(con, vid)  # stays the most recently edited, not one of the copies
    return {"updated": updated, "skipped": skipped}


@app.get("/versions/{vid}/snapshots")
def list_snapshots(vid: str):
    with store.db() as con:
        found(store.get(con, vid))
        return store.history(con, vid)


@app.post("/versions/{vid}/snapshots")
def create_snapshot(vid: str, body: Label):
    with store.db() as con:
        row = found(store.get(con, vid))
        return store.snapshot(con, row, body.label.strip() or "Saved")


def snapshot_content(con, row, sid: str) -> tuple[sqlite3.Row, dict]:
    """A snapshot as restoring it would leave the version: older ones keep the current layout."""
    snap = found(store.get_snapshot(con, row["id"], sid), "Snapshot")
    data, now = json.loads(snap["data"]), json.loads(row["data"])
    if "layout" in now:
        data.setdefault("layout", now["layout"])
    return snap, data


@app.get("/versions/{vid}/snapshots/{sid}")
def read_snapshot(vid: str, sid: str):
    with store.db() as con:
        snap, data = snapshot_content(con, found(store.get(con, vid)), sid)
        return {"mode": snap["mode"], "source": snap["source"], "data": data}


@app.post("/versions/{vid}/snapshots/{sid}/restore")
def restore_snapshot(vid: str, sid: str):
    with store.db() as con:
        row = found(store.get(con, vid))
        snap, data = snapshot_content(con, row, sid)
        store.snapshot(con, row, "Before restore")
        return store.full(store.update(con, vid, mode=snap["mode"], source=snap["source"], data=json.dumps(data)))


@app.get("/versions/{vid}/original")
def get_original(vid: str):
    with store.db() as con:
        row = found(store.get(con, vid))
    path = store.original_path(row["id"])
    if not path.is_file():
        raise HTTPException(404, "This version has no original PDF")
    return pdf_response(path)


@app.post("/import")
def import_pdf(file: UploadFile = File(...)):
    content = file.file.read(MAX_UPLOAD + 1)
    if len(content) > MAX_UPLOAD:
        raise HTTPException(413, "File is too large (maximum 10 MB)")
    try:
        data, unplaced = importer.parse_pdf(content)
    except importer.ImportError_ as e:
        raise HTTPException(422, str(e)) from None
    data["layout"] = fit.fit(content, data)
    return {"importId": store.save_import(content), "data": data, "unplaced": unplaced}


@app.get("/import/{import_id}/pdf")
def get_import_pdf(import_id: str):
    return pdf_response(found(store.import_path(import_id), "Import"))


@app.get("/backup")
def download_backup():
    with store.db() as con:
        store.purge(con)
        content = backup.export(con)
    return Response(content, media_type="application/zip")


@app.post("/restore")
def restore_backup(file: UploadFile = File(...)):
    content = file.file.read(MAX_BACKUP + 1)
    if len(content) > MAX_BACKUP:
        raise HTTPException(413, "That backup is too large to restore.")
    try:
        with store.db() as con:
            return backup.restore(con, content, ResumeData.model_validate_json)
    except backup.BackupError as e:
        raise HTTPException(422, str(e)) from None


@app.get("/library")
def library():
    """Every version's content, for comparing and borrowing."""
    with store.db() as con:
        rows = [store.get(con, v["id"]) for v in store.list_versions(con)]
        return [{"id": r["id"], "name": r["name"], "mode": r["mode"], "data": json.loads(r["data"])} for r in rows]


@app.post("/compile")
def compile_resume(body: CompileRequest):
    if (body.data is None) == (body.source is None):
        raise HTTPException(422, "Send either data or source")
    source = body.source if body.source is not None else latex.render(body.data.model_dump())
    pdf, warnings = latex.compile_tex(source, single_pass=body.source is None, live=body.live)
    return {"pdf": base64.b64encode(pdf).decode("ascii"), "warnings": warnings}


@app.post("/latex")
def to_latex(body: LatexRequest):
    return {"source": latex.render(body.data.model_dump())}
