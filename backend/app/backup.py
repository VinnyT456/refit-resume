"""Backup: one zip holding every version, its history and its imported PDF. Restoring only ever adds."""

import io
import json
import uuid
import zipfile
from typing import Annotated, Callable, Literal

from pydantic import BaseModel, Field

from . import store

MANIFEST = "resplice.json"  # the old app name, kept so earlier backups still restore
MAX_UNPACKED = 500 * 1024 * 1024

# ids become file names and paths in the API, so nothing but our own shape gets in
Hex = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
Stamp = Annotated[str, Field(pattern=r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$")]


class Snapshot(BaseModel):
    id: Hex
    label: str
    createdAt: Stamp
    mode: Literal["form", "source"]
    data: str
    source: str | None = None


class Version(BaseModel):
    id: Hex
    name: Annotated[str, Field(min_length=1)]
    mode: Literal["form", "source"]
    data: str
    source: str | None = None
    createdAt: Stamp
    updatedAt: Stamp
    snapshots: list[Snapshot]


class Manifest(BaseModel):
    format: Literal[1]
    versions: list[Version]


class BackupError(Exception):
    pass


def export(con) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        versions = []
        for meta in store.list_versions(con):  # Recently deleted stays behind
            row = store.get(con, meta["id"])
            history = con.execute(
                "SELECT id, label, createdAt, mode, data, source FROM snapshots WHERE version_id = ? ORDER BY createdAt, rowid",
                (row["id"],),
            )
            versions.append({**dict(row), "snapshots": [dict(s) for s in history]})
            if (original := store.original_path(row["id"])).is_file():
                archive.write(original, f"originals/{row['id']}.pdf")
        archive.writestr(MANIFEST, json.dumps({"format": 1, "versions": versions}))
    return out.getvalue()


def _read(content: bytes, check: Callable[[str], object]) -> tuple[Manifest, dict[str, bytes]]:
    """Everything is read and checked before anything is written. Nothing is ever extracted by its name."""
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            if sum(i.file_size for i in archive.infolist()) > MAX_UNPACKED:
                raise BackupError("That backup is too large to restore.")
            manifest = Manifest.model_validate_json(archive.read(MANIFEST))
            originals, names = {}, set(archive.namelist())
            for version in manifest.versions:
                for state in (version, *version.snapshots):
                    check(state.data)
                if (name := f"originals/{version.id}.pdf") in names:
                    pdf = archive.read(name)
                    if not pdf.startswith(b"%PDF"):
                        raise ValueError("not a PDF")
                    originals[version.id] = pdf
    except BackupError:
        raise
    except Exception:  # a bad zip, bad JSON, wrong shape: all the same to the person
        raise BackupError("That file isn't a Refit backup, or it is damaged.") from None
    return manifest, originals


def _free_name(con, name: str) -> str:
    taken = {v["name"].lower() for v in store.list_versions(con)}
    free, n = name, 2
    while free.lower() in taken:
        free, n = f"{name} {n}", n + 1
    return free


def restore(con, content: bytes, check: Callable[[str], object]) -> dict:
    manifest, originals = _read(content, check)
    added, skipped, written = 0, 0, []
    try:
        for v in manifest.versions:
            # createdAt is to the microsecond, so with the content it identifies a version under any id
            same = con.execute(
                "SELECT 1 FROM versions WHERE createdAt = ? AND mode = ? AND data = ? AND source IS ?"
                " AND id NOT IN (SELECT version_id FROM deleted)",
                (v.createdAt, v.mode, v.data, v.source),
            ).fetchone()
            if same:
                skipped += 1
                continue
            taken = con.execute("SELECT 1 FROM versions WHERE id = ?", (v.id,)).fetchone()
            vid = uuid.uuid4().hex if taken else v.id
            con.execute(
                "INSERT INTO versions VALUES(?,?,?,?,?,?,?)",
                (vid, _free_name(con, v.name), v.mode, v.data, v.source, v.createdAt, v.updatedAt),
            )
            for s in v.snapshots:
                clash = con.execute("SELECT 1 FROM snapshots WHERE id = ?", (s.id,)).fetchone()
                con.execute(
                    "INSERT INTO snapshots VALUES(?,?,?,?,?,?,?)",
                    (uuid.uuid4().hex if clash else s.id, vid, s.label, s.createdAt, s.mode, s.data, s.source),
                )
            if v.id in originals:
                written.append(store.original_path(vid))
                written[-1].write_bytes(originals[v.id])
            added += 1
    except BaseException:
        for path in written:
            path.unlink(missing_ok=True)
        raise
    return {"added": added, "skipped": skipped}
