# Contributing

Thanks for helping. Issues and pull requests are welcome; please keep changes small and focused.

## Branches

| Branch | Purpose |
|---|---|
| `main` | Released code only. Every commit on `main` is a tagged release (`vX.Y.Z`). |
| `develop` | Integration branch. Feature work is merged here first. Default target for PRs. |
| `feature/<short-name>` | New work, branched from `develop`, merged back into `develop` by PR. |
| `fix/<short-name>` | Non-urgent bug fixes, same flow as features. |
| `release/X.Y.Z` | Cut from `develop` to prepare a release (version bump, CHANGELOG); PR into `main`. |
| `hotfix/X.Y.Z` | Urgent fix for a released version, branched from `main`; PR into `main`, then merged back into `develop`. |

## Set up

```sh
python3.12 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt          # Windows: .venv\Scripts\pip
(cd frontend && npm ci && npm run build)
.venv/bin/python scripts/demo.py serve                 # the app with an invented market, on :8090
```

To work on the interface, run the server with `LIA_DATA_DIR=./data .venv/bin/python -m uvicorn server.main:app --port 8080`
and `npm run dev` in `frontend/` next to it (the UI on :5173 passes `/api` on to :8080). To build the Docker image from
your copy: `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build`.

`analyzer/` holds the data, the maths, the market sources and the AI; `server/` the FastAPI API, the live updates and the
sign-in; `frontend/` the React app; `scripts/demo.py` the invented market behind the online demo and the screenshots.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/): `feat: …`, `fix: …`, `docs: …`,
`refactor: …`, `test: …`, `chore: …`, `build: …`, `ci: …`. Breaking changes: `feat!: …` plus a
`BREAKING CHANGE:` footer. Keep the subject under ~72 characters and in the imperative.

## Versioning and releases

[Semantic Versioning](https://semver.org/): MAJOR for breaking changes (API, database or CSV formats),
MINOR for features, PATCH for fixes.

1. `git switch develop && git pull` then `git switch -c release/X.Y.Z`.
2. Bump `__version__` in `server/__init__.py` and `version` in `frontend/package.json`; move the
   CHANGELOG entries under `## X.Y.Z`.
3. Open a PR `release/X.Y.Z → main`; CI runs once. Merge with a merge commit.
4. Tag and publish: `git switch main && git pull && git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`
   then `gh release create vX.Y.Z --notes-file <the CHANGELOG section>`. The tag builds the Docker image
   (amd64 and arm64, `ghcr.io/vargamolnarbertalan/moneylyzer`) and the online demo.
5. Merge `main` back into `develop`.

The image never contains the Claude Code CLI: Anthropic licenses it separately, so each installation
downloads it when its owner connects a Claude subscription.

## CI

`ci.yml` runs the backend tests and the frontend typecheck, tests and build on pull requests to `main` and
`develop`. `release.yml` runs on a version tag. Please don't add scheduled or per-push jobs.

## Before opening a PR

```bash
python -m unittest discover -s tests
cd frontend && npm run typecheck && npm test && npm run build
```

Never commit personal data: no real holdings in tests or screenshots (use made-up numbers, or the invented
market of `python scripts/demo.py serve`), no
`data/`, `.sqlite3`, `.env` or exported CSV files. `.gitignore` blocks the usual paths, but check
`git status` before committing.
