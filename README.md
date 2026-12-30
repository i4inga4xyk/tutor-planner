# Tutor Planner

A Windows desktop app for one private tutor: a lesson calendar, payments tracking, income for
taxes, stats, and (in progress) two-way sync with Google Calendar.

Design and the agreed requirements: [design/presentation.html](design/presentation.html).

## Stack

- **Tauri 2**: a small native window. Rust only hosts plugins (`src-tauri/src/lib.rs`).
- **React + TypeScript** for all the logic and UI (`src/`).
- **SQLite** through `tauri-plugin-sql`. In a plain browser (`pnpm dev`) the same SQL runs on
  sql.js with sample data, so the UI can be previewed without Tauri.
- **FullCalendar v7** for the week and month views.

## Develop

```sh
pnpm install
pnpm dev          # browser preview with sample data → http://localhost:1420
pnpm tauri dev    # the real desktop app (empty database)
pnpm test         # unit + data-layer tests (vitest, sql.js in memory)
pnpm typecheck
```

In the browser preview, `#/student/2`, `#/income` etc. open pages directly. Settings has
"Reset sample data".

## Layout

```
src/
  domain/      pure logic, unit-tested: billing (FIFO payments), schedule expansion,
               receipt line, parsing "Emma 10am" titles from the phone
  data/        repositories over SQLite (students, lessons, series, payments, settings), seed data
  lib/         db access + migrations, time/money helpers, useData() refresh hook
  dialogs/     lesson, move, cancel, new lesson, payment, student/group forms, schedule change
  pages/       Calendar, Students, Student, Income, Stats, Settings
  ui/          small UI kit, icons, charts, navigation + dialog stack
src-tauri/     Tauri shell (plugins: sql, dialog, fs, opener)
```

Key rules (see comments in code):

- Lesson times are local wall-clock strings (`YYYY-MM-DDTHH:mm`). Money is integer cents.
- Payments are not linked to lessons. They pay for given lessons oldest-first, so edits stay consistent.
- Cancelled lessons and no-shows are never charged. Group lessons charge each present student.
- Regular schedules (`series`) create real lesson rows about 6 months ahead (extended on start).
  Each lesson can then be moved or cancelled on its own.
- Schema changes: append a migration in `src/lib/schema.ts`; never edit a shipped one.

## Live Google sync test

Runs the real sync code against your Google account in a temporary calendar (cleaned up afterwards):

```
node scripts/gcal-tester.mjs login                       # once; token goes to .dev/ (gitignored)
LIVE_GOOGLE=1 pnpm vitest run src/google/live.test.ts
```

`scripts/gcal-tester.mjs` can also play "the phone" by hand (create/move/rename/delete events) and
print what the locally installed app stored (`… db`).

## Build for Windows

`.github/workflows/build-windows.yml` builds `TutorPlanner-Setup.exe` (NSIS, per-user install) on a
Windows runner. It needs the repository secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`;
locally, put them in `.env.local` (see `.env.example`).

- **Test build:** Actions → "Build Windows installer" → Run workflow. The installer is a workflow artifact.
- **Release:**
  1. Bump the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`
     (CI refuses a tag that doesn't match).
  2. Commit, then `git tag v1.2.0 && git push origin v1.2.0`.
  3. The workflow creates a **draft** release with the installer (notes from `.github/release-notes.md`).
     Download it, try it, then press **Publish release**.
  4. The website's download button always points at the latest published release
     (`releases/latest/download/TutorPlanner-Setup.exe`).

## Website

`site/` (homepage with download button, privacy policy) is published to GitHub Pages by
`.github/workflows/pages.yml` on every push that changes it. Pages source must be "GitHub Actions".
Screenshots in `site/img/` are taken from the browser preview (`pnpm dev`) with sample data.
