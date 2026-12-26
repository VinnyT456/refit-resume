"""SQLite (stdlib) versions and snapshots, plus original PDFs on disk. All file names are server-made."""

import json
import os
import shutil
import sqlite3
import sys
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

SNAPSHOT_AFTER = timedelta(minutes=5)
KEEP_DELETED = timedelta(days=30)

SCHEMA = """
CREATE TABLE IF NOT EXISTS versions(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, mode TEXT NOT NULL, data TEXT NOT NULL, source TEXT,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS snapshots(
  id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  label TEXT NOT NULL, createdAt TEXT NOT NULL, mode TEXT NOT NULL, data TEXT NOT NULL, source TEXT);
CREATE TABLE IF NOT EXISTS deleted(
  version_id TEXT PRIMARY KEY REFERENCES versions(id) ON DELETE CASCADE, deletedAt TEXT NOT NULL);
"""


def now() -> datetime:
    return datetime.now(timezone.utc)


def stamp() -> str:
    return now().isoformat(timespec="microseconds").replace("+00:00", "Z")


def data_dir() -> Path:
    if env := os.environ.get("RESUME_DATA_DIR"):
        path = Path(env)
    elif sys.platform == "darwin":
        path = Path.home() / "Library/Application Support/ResumeWorkspace"
    elif sys.platform == "win32":
        path = Path(os.environ.get("APPDATA", Path.home())) / "ResumeWorkspace"
    else:
        path = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share")) / "ResumeWorkspace"
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    return path


@contextmanager
def db():
    """One connection and one transaction per request."""
    con = sqlite3.connect(data_dir() / "resume.db", timeout=10)
    con.row_factory = sqlite3.Row
    try:
        con.execute("PRAGMA foreign_keys = ON")
        con.executescript(SCHEMA)
        with con:
            con.execute("BEGIN IMMEDIATE")
            yield con
    finally:
        con.close()


# ---------------------------------------------------------------- files


def _dir(name: str) -> Path:
    path = data_dir() / name
    path.mkdir(exist_ok=True)
    return path


def original_path(vid: str) -> Path:
    """Only call with an id that was found in the database."""
    return _dir("originals") / f"{vid}.pdf"


def import_path(import_id: str) -> Path | None:
    try:
        safe = uuid.UUID(import_id).hex
    except ValueError:
        return None
    path = _dir("imports") / f"{safe}.pdf"
    return path if path.is_file() else None


def save_import(content: bytes) -> str:
    folder = _dir("imports")
    for old in folder.glob("*.pdf"):  # abandoned imports
        if time.time() - old.stat().st_mtime > 86400:
            old.unlink(missing_ok=True)
    import_id = uuid.uuid4().hex
    (folder / f"{import_id}.pdf").write_bytes(content)
    return import_id


# ---------------------------------------------------------------- versions


def meta(row: sqlite3.Row) -> dict:
    return {k: row[k] for k in ("id", "name", "mode", "createdAt", "updatedAt")} | {
        "hasOriginal": original_path(row["id"]).is_file()
    }


def full(row: sqlite3.Row) -> dict:
    return meta(row) | {"data": json.loads(row["data"]), "source": row["source"]}


def get(con, vid: str) -> sqlite3.Row | None:
    return con.execute(
        "SELECT * FROM versions WHERE id = ? AND id NOT IN (SELECT version_id FROM deleted)", (vid,)
    ).fetchone()


def list_versions(con) -> list[dict]:
    rows = con.execute(
        "SELECT * FROM versions WHERE id NOT IN (SELECT version_id FROM deleted) ORDER BY updatedAt DESC, rowid DESC"
    )
    return [meta(r) for r in rows]


def insert(con, name: str, data: dict, mode="form", source=None, original: Path | None = None) -> sqlite3.Row:
    vid, t = uuid.uuid4().hex, stamp()
    con.execute(
        "INSERT INTO versions VALUES(?,?,?,?,?,?,?)", (vid, name, mode, json.dumps(data), source, t, t)
    )
    if original and original.is_file():
        shutil.copyfile(original, original_path(vid))
    return get(con, vid)


def update(con, vid: str, **fields) -> sqlite3.Row:
    """Column names come from the code, never from a client."""
    fields["updatedAt"] = stamp()
    columns = ", ".join(f"{k} = ?" for k in fields)
    con.execute(f"UPDATE versions SET {columns} WHERE id = ?", (*fields.values(), vid))
    return get(con, vid)


def delete(con, vid: str) -> None:
    """Set aside, not erased: it can be brought back until purge()."""
    con.execute("INSERT INTO deleted VALUES(?,?)", (vid, stamp()))


def deleted_versions(con) -> list[dict]:
    rows = con.execute(
        "SELECT v.id, v.name, d.deletedAt FROM deleted d JOIN versions v ON v.id = d.version_id ORDER BY d.deletedAt DESC"
    )
    return [dict(r) for r in rows]


def undelete(con, vid: str) -> sqlite3.Row | None:
    if not con.execute("DELETE FROM deleted WHERE version_id = ?", (vid,)).rowcount:
        return None
    return get(con, vid)


def erase(con, vid: str) -> None:
    """For good, with its history and imported PDF. Only for a version that was deleted first."""
    if con.execute("SELECT 1 FROM deleted WHERE version_id = ?", (vid,)).fetchone():
        con.execute("DELETE FROM versions WHERE id = ?", (vid,))
        original_path(vid).unlink(missing_ok=True)


def purge(con) -> None:
    limit = (now() - KEEP_DELETED).isoformat(timespec="microseconds").replace("+00:00", "Z")
    for row in con.execute("SELECT version_id FROM deleted WHERE deletedAt < ?", (limit,)).fetchall():
        erase(con, row["version_id"])


# ---------------------------------------------------------------- bullets shared between copies
# Duplicating keeps ids, so the same id in another version is the same bullet, however it reads now.


def bullets(data: dict) -> dict[str, dict]:
    return {b["id"]: b for s in data["sections"] for it in s["items"] for b in it.get("bullets", [])}


def shared_bullets(con, vid: str, own: dict) -> dict[str, list[dict]]:
    """For each of `own`'s bullets, the other versions that have it and how it reads there."""
    found: dict[str, list[dict]] = {}
    for other in list_versions(con):
        if other["id"] == vid:
            continue
        for bid, bullet in bullets(json.loads(get(con, other["id"])["data"])).items():
            if bid in own:
                copy = {"versionId": other["id"], "name": other["name"], "mode": other["mode"], "text": bullet["text"]}
                found.setdefault(bid, []).append(copy)
    return found


# ---------------------------------------------------------------- snapshots


def snapshot(con, row: sqlite3.Row, label: str) -> dict:
    sid, t = uuid.uuid4().hex, stamp()
    con.execute(
        "INSERT INTO snapshots VALUES(?,?,?,?,?,?,?)",
        (sid, row["id"], label, t, row["mode"], row["data"], row["source"]),
    )
    return {"id": sid, "label": label, "createdAt": t}


def snapshots(con, vid: str) -> list[dict]:
    rows = con.execute(
        "SELECT id, label, createdAt FROM snapshots WHERE version_id = ? ORDER BY createdAt DESC, rowid DESC", (vid,)
    )
    return [dict(r) for r in rows]


def history(con, vid: str) -> list[dict]:
    """Snapshots with what they hold, so the list can say what changed. Kept apart: autosave reads `snapshots` often."""
    rows = con.execute(
        "SELECT id, label, createdAt, mode, data, source FROM snapshots WHERE version_id = ? ORDER BY createdAt DESC, rowid DESC",
        (vid,),
    )
    return [{**dict(r), "data": json.loads(r["data"])} for r in rows]


def get_snapshot(con, vid: str, sid: str) -> sqlite3.Row | None:
    return con.execute("SELECT * FROM snapshots WHERE id = ? AND version_id = ?", (sid, vid)).fetchone()


def snapshot_is_stale(con, vid: str) -> bool:
    newest = snapshots(con, vid)[:1]
    return not newest or now() - datetime.fromisoformat(newest[0]["createdAt"]) > SNAPSHOT_AFTER
