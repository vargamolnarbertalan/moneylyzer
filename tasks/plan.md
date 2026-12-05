# Implementation Plan: M-15 Backup & restore

## Overview

A new standalone **Backup & restore** page, in the side panel and linked from Settings on phones. **Export**
writes one file. It has a *Data* tickbox and a *Settings* tickbox, and an optional *Encrypt with a password*
tickbox. **Import** loads such a file into the same instance or another one, for example local ↔
money.b3rc1.hu. Import replaces the parts it was asked to replace, after a preview and a confirm step, and
keeps a server-side copy of the state before the import so it can be undone. The raw SQLite "Download
database backup" button and `GET /api/backup` go away.

Confirmed intent (interview, 2026-12-05):

- **Main job:** move between instances and restore after a disaster.
- **API keys:** go only into an encrypted export.
- **Import mode:** replace, with a preview, a confirm step and an undo copy.
- **Placement:** a standalone page that replaces the old download button.

## What a file holds

| Part | Contents | Notes |
|---|---|---|
| Data | `instruments`, `lots`, `prices` (Yahoo and imported), `fx_usd`, `ai_conversations` | Lots carry their own `paid_currency`, so data does not depend on the base currency. |
| Settings | `app_settings` (`base_currency`, `live_seconds`), `ui_prefs`, `ai_providers`, `ai_settings` | `disclaimer_accepted` stays per instance: each instance's user accepts it there. |
| Settings, encrypted only | AI API keys from `secrets.json` | An unencrypted file never holds a key. The export says the keys were left out. |
| Never | `app_users`, `app_sessions`, the Claude subscription login, `benchmark_prices`, `news_items` | The login stays per instance. News and benchmark caches are fetched again. |

## Architecture decisions

- **Format.** One `.moneylyzer` file: gzip-compressed JSON
  `{format: "moneylyzer-backup", version: 1, app_version, created_at, parts, tables: {name: [rows]}, secrets?}`.
  Rows are keyed by column name, so an older file with missing columns imports with column defaults (for
  example `lots.side` becomes buy). A file whose `version` is newer than the app's is refused. Why JSON rather
  than an SQLite file: it can be validated row by row, carries only the ticked parts, and can never carry
  login tables.
- **Encryption.** An envelope `{format, version, encrypted: true, kdf: "scrypt", n, r, p, salt, nonce, ciphertext}`
  holding the gzip payload. The cipher is AES-256-GCM from `cryptography`, which is already a runtime
  dependency, so nothing new is added. The envelope header is the AAD, so editing the header is detected.
  scrypt parameters are taken from current OWASP guidance at build time (source-driven), sized for the VPS's
  memory. The password is never stored or logged. A lost password means the file can't be opened, and the UI
  says so.
- **Import is all-or-nothing.** The whole file is checked before anything is written: format and version,
  every row's columns and types, holding references (each lot's and price's instrument exists in the file),
  and that sales never exceed the units held (the engine's FIFO replay, as `add_lots` already enforces). Then,
  in one SQLite transaction, the ticked parts' tables are emptied and filled. Any failure rolls back, so a bad
  file leaves no trace.
- **Undo copy.** Before writing, the current state of the parts being replaced is saved as an unencrypted
  backup to `<data dir>/restore-points/` with owner-only permissions. A copy of `secrets.json` goes next to it
  when settings are replaced. That is the same trust level as `secrets.json` itself. The 3 newest are kept.
  The page offers "Undo the last import".
- **API.** These need the same session and CSRF protection as the other endpoints. Uploads have a size cap.
  - `POST /api/backup/export` with `{data, settings, password?}` returns the file. It's a POST because a
    password can't go in a URL.
  - `POST /api/backup/preview` with a file and an optional password returns the parts, row counts,
    `created_at`, the app version and whether keys are included.
  - `POST /api/backup/import` with a file, an optional password and the confirmed parts.
  - `GET /api/backup/restore-point` returns the newest undo copy, if there is one.
  - `POST /api/backup/undo` restores it.
  - After an import or undo the server refreshes the live hub, and the page reloads so preferences and
    currency are read again.
- **Frontend.** A new `/backup` route and a `pages/Backup.tsx` with two cards, *Export* and *Import*. It uses
  the existing Card, Alert, button and form patterns and works at 390px. Its side-panel entry sits in the
  Portfolio group next to Import, and Settings gets a phone link row like the existing Import and Privacy
  links.

## Task list

See `tasks/todo.md` for the checklist. In short:

### Phase 1: Backend core (no UI)
1. **Unencrypted export and parse round trip** (`analyzer/backup.py`): Data and Settings, file format, version check. Size S–M.
2. **Encryption envelope and key handling**: scrypt + AES-GCM; keys only when encrypted; wrong password and tampering are refused. Size S.
3. **Import: validate, replace, undo copy**: all-or-nothing transaction, restore point, undo. Size M.

**Checkpoint A:** `pytest` passes; a local export → import → export gives an identical file apart from `created_at`.

### Phase 2: API and page
4. **API endpoints and removal of `GET /api/backup`**: `server/main.py` plus `tests/test_server.py`. Size M.
5. **Backup page, Export card, navigation**: route, side panel, Settings phone link, download. Size M.
6. **Import flow on the page**: file, password, preview, confirm, result, undo. Size M.

**Checkpoint B:** Playwright round trip on a local demo, plain and encrypted, at 390px and 1440px. Exporting
from one data directory and importing into a second, empty one shows identical holdings, P/L and settings.

### Phase 3: Cleanup and review
7. **Remove the old download; update the copy and docs**: Settings card, Privacy page text, README "Your data and backups", `docs/deploy-vps.md`. Size S.

**Checkpoint C:** all tests and the build pass. A security review on Opus at xhigh covers the crypto, the
destructive import and the upload handling. Then a PR into develop.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| A bad or hostile file wipes data | High | Validate everything before writing, use one transaction, keep an undo copy, and refuse unknown tables and columns. |
| Keys leak through an unencrypted file or a log | High | Keys are only added inside the encrypted branch. A test checks that a plain export holds no key from `secrets.json`. The password is never logged. |
| scrypt memory exhausts the VPS, or an upload is huge | Med | scrypt parameters are sized for the VPS. Uploads have a size cap, and a gzip bomb is stopped by a cap on the decompressed size. |
| A future schema change breaks old files | Med | Rows are keyed by column with defaults for missing columns, there's a format `version`, and a test imports a v1 file kept in `tests/`. |
| Import while the live loop writes prices | Low | One transaction, then a hub refresh. The live loop's next write lands after the commit. |

## Open questions

None blocking. Assumptions taken (veto any of them):

- The undo copy keeps the 3 newest restore points.
- The import screen shows the file's `created_at` and app version.
- The export file is named `moneylyzer-<date>.moneylyzer`.
