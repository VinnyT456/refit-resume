# Refit

**Tailor one resume for every job.** Refit is a desktop app that reads the PDF resume you already have, lets you edit it in plain forms, and typesets it with [Jake's Resume](https://github.com/jakegut/resume), a clean one-column LaTeX template. You never have to write LaTeX.

It runs on your computer. There is no AI, no account and no cloud.

[![CI](https://github.com/VinnyT456/refit-resume/actions/workflows/ci.yml/badge.svg)](https://github.com/VinnyT456/refit-resume/actions/workflows/ci.yml)

![The Refit home screen: one resume shown large, with three versions underneath](docs/images/home.png)

## Download

Get the latest installer from the [Releases page](https://github.com/VinnyT456/refit-resume/releases). Early versions are marked **Pre-release**.

| Your computer | File |
|---|---|
| Mac with Apple Silicon (M1 or newer) | `.dmg` ending in `aarch64` |
| Mac with an Intel chip (new, not yet tried by hand) | `.dmg` ending in `x64` |
| Windows 64-bit (new, not yet tried by hand) | `-setup.exe` |

**The first preview needs an internet connection**, because Refit downloads the LaTeX packages it needs. They are kept for next time.

The installers are not signed with a paid developer certificate, so your computer will warn you the first time:

- **macOS:** open Refit once, then go to System Settings → Privacy & Security and click **Open Anyway**.
- **Windows:** on the "Windows protected your PC" screen, click **More info**, then **Run anyway**.

## How it works

1. **Bring in your resume.** Import a PDF, or start blank. Refit shows what it read so you can fix mistakes before saving.
2. **Edit and tailor.** Change the forms and watch the page update. Make a copy for each kind of job.
3. **Check and export.** Look over the suggestions, then save a PDF or the `.tex` file.

## A closer look

### Edit in forms, see the page as you type

![The editor, with forms on the left and the typeset resume on the right](docs/images/editor.png)

Reorder sections, entries and bullets, hide a bullet in one version, make words bold or italic, or design your own section. Click text in the preview to jump to its field. If you do want LaTeX, you can switch a version to code and back.

### See how you match a job post

![The ATS scan, listing which skills from a job post the resume shows and which are missing](docs/images/ats.png)

Many employers run resumes through an applicant tracking system (ATS). Paste a job post and Refit lists which of its skills and tools appear in your PDF, which are missing, and any text such a system could not read. It matches words, so treat it as a checklist rather than a score.

### Check before you send

![The Check and export panel, showing page length and writing suggestions](docs/images/check.png)

Refit points out missing contact details, incomplete links, repeated opening words and resumes that run past one page.

### Keep every version

Each version has its own history, so you can go back. You can compare two versions, copy bullets between them, and back up everything to one file.

## Your data

Your resumes stay on your computer:

- macOS: `~/Library/Application Support/ResumeWorkspace`
- Windows: `%APPDATA%\ResumeWorkspace`

**Back up…** on the home screen saves your versions and their history to a zip file. Recently deleted versions and saved job posts are not included.

## Limits

- PDF import needs selectable text (not a scan), in English, up to 10 MB.
- The output uses one template, Jake's Resume.

## Build it yourself

You need:

- Node 22.18 or newer
- [uv](https://docs.astral.sh/uv/) (it fetches Python 3.12 if you don't have it)
- Rust and the [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/)
- [Tectonic](https://tectonic-typesetting.github.io/), the LaTeX engine (`brew install tectonic`)

Install once:

```bash
cd backend && uv sync
```

```bash
cd frontend && npm install
```

Run for development (macOS):

```bash
./dev.sh
```

Run the tests:

```bash
cd backend && uv run pytest
```

```bash
cd frontend && npm test
```

A local build (`cd frontend && npx tauri build --debug --bundles app`) uses the backend in your project folder, so it only works on the computer that built it. Release installers carry their own copy.

## Releasing

GitHub Actions runs the tests on every push and pull request. To make a release:

1. Set the version in `frontend/src-tauri/tauri.conf.json`.
2. Commit, then push a matching tag, for example `v0.1.0`.
3. The workflow builds and smoke-tests the installers and attaches them to a **draft** release. Try them, then publish it.

## Project layout

| Path | Contents |
|---|---|
| `backend/` | Python (FastAPI) service: storage, PDF import, LaTeX typesetting |
| `frontend/src/` | React and TypeScript interface |
| `frontend/src-tauri/` | Tauri desktop shell |
| `.github/workflows/` | Tests and release builds |
| `CONTRACT.md` | API between the interface and the service |

## License and credits

Refit is released under the [MIT License](LICENSE). The resume template is [Jake's Resume](https://github.com/jakegut/resume) by Jake Gutierrez (MIT), based on [sb2nov/resume](https://github.com/sb2nov/resume). Release installers include the [Tectonic](https://github.com/tectonic-typesetting/tectonic) engine (MIT).
