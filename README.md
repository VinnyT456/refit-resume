# Refit

A desktop app for people who keep many copies of their resume. Import a text PDF, edit it in plain forms, watch it typeset as you type, and export it with Jake's Resume template. No AI, no cloud, no LaTeX knowledge needed.

## Features

- **Import a PDF** and check what was read before saving (English, selectable text, no scans, up to 10 MB).
- **Edit in forms** with a live preview, or switch a version to raw LaTeX and back.
- **Keep many versions**, with snapshot history, comparison, and bullets copied or updated across versions.
- **ATS scan:** paste a job post to see which skills your page shows and which are missing.
- **Export** PDF or `.tex`, and back up and restore your versions and their history.

## Requirements

Developed on macOS. Windows and Linux are untested.

- Node 22.18 or newer
- Python 3.12 or newer and [uv](https://docs.astral.sh/uv/)
- Rust and the [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/)
- [Tectonic](https://tectonic-typesetting.github.io/) (`brew install tectonic`). It downloads LaTeX packages the first time it needs them.

## Setup

```bash
cd backend && uv sync
```

```bash
cd frontend && npm install
```

## Run

```bash
./dev.sh
```

This starts the backend on `127.0.0.1:8756` and opens the desktop window.

## Build the app

```bash
cd frontend && npx tauri build --debug --bundles app
```

The built app starts the backend from this project folder, so it only runs on the computer that built it, with the folder left in place. Its log is at `~/Library/Logs/com.resplice.desktop/backend.log`.

## Tests

```bash
cd backend && uv run pytest
```

```bash
cd frontend && npm test
```

## Your data

Everything stays on your computer, in `~/Library/Application Support/ResumeWorkspace` on macOS. Set `RESUME_DATA_DIR` to use another folder.

## Layout

| Path | Contents |
|---|---|
| `backend/` | FastAPI server: storage, PDF import, LaTeX typesetting |
| `frontend/src/` | React and TypeScript interface |
| `frontend/src-tauri/` | Tauri desktop shell |
| `CONTRACT.md` | API between the frontend and backend |
