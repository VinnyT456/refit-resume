# Refit: API contract

`ResumeData` may carry `layout` (margins, spacing and contact order fitted to an imported PDF, see `backend/app/fit.py`). It is set by `/import`, filled in by `GET /versions/{id}` for older imports, and preserved by save and restore. (frozen for MVP)

Local desktop app. Import a text PDF resume (English, no OCR, **no AI**), edit it in forms, preview as
Jake's Resume (LaTeX, compiled by Tectonic), keep named versions and snapshot history.

Layout: `frontend/` (React + TS + Vite + Tauri 2), `backend/` (FastAPI, uv, Python 3.12).

## Transport
- Backend: `http://127.0.0.1:8756`. JSON unless noted.
- Allowed origins: `http://localhost:1420`, `tauri://localhost`, `http://tauri.localhost`.
  Requests carrying any other `Origin` get 403. Allowed `Host`: `127.0.0.1`, `localhost`.
- Errors: non-2xx with `{"detail": string}`.
- Data dir: env `RESUME_DATA_DIR`, default the OS app-data dir
  (macOS `~/Library/Application Support/ResumeWorkspace`). SQLite via stdlib.

## Types (TypeScript notation; all ids are unique non-empty strings, stable across saves and duplicates)

```ts
type Link = { id: string; label: string; url: string };          // label = shown text
type Bullet = { id: string; text: string };
type Header = { name: string; phone: string; email: string; location: string; links: Link[] };

type EducationItem  = { id: string; organization: string; location: string; title: string; date: string; bullets: Bullet[] }; // title = degree
type ExperienceItem = { id: string; title: string; date: string; organization: string; location: string; bullets: Bullet[] };
type ProjectItem    = { id: string; name: string; tech: string; date: string; url: string; bullets: Bullet[] };
type SkillItem      = { id: string; label: string; value: string };
type TextItem       = { id: string; text: string };               // summary, awards, certifications, anything else
type CustomField    = { id: string; label: string; slot: "title" | "detail" | "right" | "sub" | "subright" | "link" };
type CustomItem     = { id: string; values: Record<string, string>; bullets: Bullet[] };   // values keyed by field id

type Section =
  | { id: string; title: string; type: "education";  items: EducationItem[] }
  | { id: string; title: string; type: "experience"; items: ExperienceItem[] }
  | { id: string; title: string; type: "projects";   items: ProjectItem[] }
  | { id: string; title: string; type: "skills";     items: SkillItem[] }
  | { id: string; title: string; type: "text";       items: TextItem[] }
  | { id: string; title: string; type: "custom";     items: CustomItem[]; fields: CustomField[]; bullets?: boolean };

type ResumeData = { header: Header; sections: Section[] };       // array order = print order
```
All strings are plain text (never LaTeX). Dates are raw strings. Empty strings are allowed and print nothing.
The backend escapes every value before it reaches LaTeX.

```ts
type VersionMeta = { id: string; name: string; mode: "form" | "source"; createdAt: string; updatedAt: string; hasOriginal: boolean }; // ISO 8601 UTC
type Version = VersionMeta & { data: ResumeData; source: string | null };  // source set only when mode === "source"
type SnapshotMeta = { id: string; label: string; createdAt: string };
```

## Endpoints
| Method, path | Body | Returns |
|---|---|---|
| GET `/health` | | `{ok: true, tectonic: boolean}` |
| GET `/versions` | | `VersionMeta[]`, newest `updatedAt` first |
| POST `/versions` | `{name, data?, importId?}` | `Version` (blank resume when `data` omitted; `importId` attaches the original PDF) |
| GET `/versions/{id}` | | `Version` |
| PUT `/versions/{id}` | `{name?, data?, source?}` | `Version`. Autosave. `source` only in source mode, `data` only in form mode, else 409 |
| POST `/versions/{id}/duplicate` | `{name}` | `Version` (copies data, source, mode, original PDF; not snapshots) |
| DELETE `/versions/{id}` | | 204. Moves to recently deleted, kept 30 days |
| GET `/deleted` | | `{id, name, deletedAt}[]`, newest first |
| POST `/deleted/{id}/restore` | | `Version` |
| DELETE `/deleted/{id}` | | 204. Erases a deleted version, its history and original PDF |
| POST `/versions/{id}/detach` | | `Version` in source mode. Restore brings back the snapshot's own mode and source |
| POST `/versions/{id}/attach?force=false` | | `Version` back in form mode, edits read from the LaTeX. 409 if the forms can't hold them; `force` returns the data as it was before detaching. Snapshots the LaTeX first |
| GET `/backup` | | zip of every version, its history and imported PDF (not Recently deleted) |
| POST `/restore` | multipart `file` (a backup, up to 200 MB) | `{added, skipped}`. Only adds; never overwrites |
| GET `/library` | | `{id, name, mode, data}[]` |
| GET `/versions/{id}/shared` | | `{bulletId: {versionId, name, mode, text}[]}`: this version's bullets as other versions have them |
| POST `/versions/{id}/shared/{bulletId}` | `{changes: {versionId, was, text}[]}` | `{updated, skipped}` (version ids). Skips a target that no longer reads `was`; snapshots each one |
| GET `/versions/{id}/snapshots` | | `SnapshotMeta[]`, newest first |
| POST `/versions/{id}/snapshots` | `{label}` | `SnapshotMeta` |
| GET `/versions/{id}/snapshots/{sid}` | | `{mode, source, data}`: the snapshot as restoring it would leave the version |
| POST `/versions/{id}/snapshots/{sid}/restore` | | `Version` |
| GET `/versions/{id}/original` | | `application/pdf`, 404 if none |
| POST `/import` | multipart field `file` (PDF, max 10 MB) | `{importId, data: ResumeData, unplaced: string[]}`. Creates no version |
| GET `/import/{importId}/pdf` | | `application/pdf` |
| POST `/compile` | `{data}` or `{source}`, optional `live` (preview while typing) | 200 `{pdf: base64, warnings: string[]}`; 422 `{detail: string, line: number \| null, log: string}` |
| POST `/latex` | `{data}` | `{source: string}` |

## Rules
- Snapshots: automatically on version creation from import ("Imported"), before detach, before restore,
  on manual save, and on PUT when the newest snapshot is older than 5 minutes (snapshot the pre-change state).
- Import: never drop extracted text silently. Anything not placed goes to `unplaced`.
- `warnings`: human-readable, e.g. characters the font cannot print.
- Saving exported files is the frontend's job (Tauri dialog + fs plugins); backend writes no user-chosen paths.
