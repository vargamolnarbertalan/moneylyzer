# M-15 Backup & restore: tasks

## Task 1: Unencrypted export and parse round trip
**Description:** `analyzer/backup.py` builds a gzip JSON file from the ticked parts (Data and/or Settings) and parses one back into a validated in-memory structure. There's no API yet.

**Acceptance criteria:**
- [ ] `export_bytes(data=True, settings=False)` holds exactly the Data tables; with Settings it also holds `app_settings` (without `disclaimer_accepted`), `ui_prefs`, `ai_providers` and `ai_settings`. It never holds `app_users`, `app_sessions`, news or benchmarks.
- [ ] `parse(bytes)` refuses: not gzip, wrong `format`, a `version` newer than the app's, unknown tables or columns, a decompressed size over the cap.
- [ ] An export → parse round trip gives back the same rows.

**Verification:** `pytest tests/test_backup.py`. Tests are written first (red), then the code (green).
**Dependencies:** none
**Files:** `analyzer/backup.py`, `tests/test_backup.py`
**Scope:** S–M

## Task 2: Encryption envelope and key handling
**Description:** Optional password encryption (scrypt + AES-256-GCM, with the header as AAD). AI API keys from `secrets.json` go in only when the file is encrypted.

**Acceptance criteria:**
- [ ] An encrypted export holds the keys; an unencrypted one holds none (the test greps the bytes for every stored key).
- [ ] A wrong password, an edited header and an edited ciphertext each fail with a clear error, and nothing is decrypted.
- [ ] The scrypt parameters are cited from current OWASP guidance and sized for the VPS's memory.

**Verification:** `pytest tests/test_backup.py`
**Dependencies:** 1
**Files:** `analyzer/backup.py`, `tests/test_backup.py`
**Scope:** S

## Task 3: Import: validate, replace, undo copy
**Description:** `import_bytes(file, password, parts)` checks the whole file, saves a restore point, then replaces the ticked parts in one transaction. `undo()` restores the newest restore point.

**Acceptance criteria:**
- [ ] An invalid file (a lot for an unknown holding, a sale larger than the units held, a bad type) changes nothing in the database.
- [ ] A successful import replaces only the ticked parts. A restore point (with a `secrets.json` copy when settings were replaced) is written with owner-only permissions, and the 3 newest are kept.
- [ ] `undo()` restores the exact pre-import state, keys included.

**Verification:** `pytest tests/test_backup.py`. Export from data dir A, import into data dir B, export from B, compare.
**Dependencies:** 1, 2
**Files:** `analyzer/backup.py`, `analyzer/db.py` (a transaction helper if needed), `tests/test_backup.py`
**Scope:** M

### Checkpoint A
- [ ] `pytest` passes in full
- [ ] export → import → export gives the same file apart from `created_at`

## Task 4: API endpoints; remove GET /api/backup
**Description:** export, preview, import, restore-point and undo endpoints with session and CSRF protection and an upload size cap. The live hub refreshes after an import or undo.

**Acceptance criteria:**
- [ ] Every endpoint returns 401 without a session and 403 without the CSRF header.
- [ ] `preview` returns the parts, counts, `created_at`, app version and `keys_included`. A wrong password gives a 400 with a readable message.
- [ ] `GET /api/backup` is gone (404), and nothing in the frontend still uses it.

**Verification:** `pytest tests/test_server.py tests/test_backup.py`
**Dependencies:** 3
**Files:** `server/main.py`, `tests/test_server.py`
**Scope:** M

## Task 5: Backup page, Export card, navigation
**Description:** a `/backup` route, a side-panel entry in Portfolio, a Settings phone link row, and an Export card with Data, Settings and Encrypt tickboxes, a password and confirm field, a note that unencrypted exports leave the keys out, and the download.

**Acceptance criteria:**
- [ ] Export is disabled until at least one part is ticked. With Encrypt ticked it needs a password typed twice that matches.
- [ ] The download is named `moneylyzer-<date>.moneylyzer`. The page works with the keyboard, at 390px and at 1440px.
- [ ] Every new string is plain language (copy lens) and the helpers have tests.

**Verification:** `npm test`, `npm run build`, Playwright at 390px and 1440px
**Dependencies:** 4
**Files:** `frontend/src/pages/Backup.tsx`, `frontend/src/App.tsx`, `frontend/src/components/Shell.tsx`, `frontend/src/pages/Settings.tsx`, `frontend/src/api.ts`
**Scope:** M

## Task 6: Import flow on the page
**Description:** the Import card: pick a file, enter a password if it's encrypted, see the preview, tick which parts to replace, confirm in the page (no browser dialog), see the result, and "Undo the last import".

**Acceptance criteria:**
- [ ] The preview shows the counts, the date, the app version and whether keys are included. The confirm step names what will be replaced.
- [ ] Errors (wrong password, newer version, invalid file) say what to do next, and nothing changes.
- [ ] After an import or undo the page reloads and shows the imported portfolio and currency.

**Verification:** `npm test`, `npm run build`, Playwright round trip
**Dependencies:** 5
**Files:** `frontend/src/pages/Backup.tsx`, `frontend/src/api.ts`, `frontend/src/styles.css`
**Scope:** M

### Checkpoint B
- [ ] A Playwright round trip, plain and encrypted, from local demo A to an empty local B, matches holdings, P/L and settings
- [ ] Checked at 390px and 1440px

## Task 7: Remove the old download; update the copy and docs
**Description:** remove the Settings download button (keep sign-out), and update the Privacy page text, README "Your data and backups" and `docs/deploy-vps.md` "Data and backups" to describe the new page.

**Acceptance criteria:**
- [ ] No "Download database backup" text or `/api/backup` link is left (grep).
- [ ] The docs say: keys are only in encrypted files, the login is not carried over, a lost password can't be recovered, and how to undo an import.

**Verification:** grep, `npm run build`
**Dependencies:** 6
**Files:** `frontend/src/pages/Settings.tsx`, `frontend/src/pages/Privacy.tsx`, `README.md`, `docs/deploy-vps.md`
**Scope:** S

### Checkpoint C
- [ ] `pytest`, `npm test` and `npm run build` pass
- [ ] Security review (Opus, xhigh): crypto, destructive import, uploads. Findings are fixed.
- [ ] PR into develop; M-15 set to done on the board
