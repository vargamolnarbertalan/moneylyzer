"""Backup & restore: one file with the user's data and/or settings, optionally encrypted with a password.

A plain file is gzip-compressed JSON:
    {"format": "moneylyzer-backup", "version": 1, "app_version", "created_at", "parts": ["data", "settings"],
     "tables": {name: {"columns": [...], "rows": [[...], ...]}}, "secrets"?: {name: key}}
An encrypted file is a JSON envelope around that same gzip payload: AES-256-GCM with a key derived from the
password by scrypt, and every header field authenticated as associated data, so nothing in it can be edited.
AI API keys ("secrets") are only ever written inside an encrypted file. The login (app_users, app_sessions),
the Claude subscription login and the news/benchmark caches are never in a backup: each instance keeps its own.

A backup file is untrusted input (it may come from someone else, or be damaged), so every row passes the same
rules the app's own forms and CSV imports apply before anything is written, and a saved API key is only ever
kept for a model that still points where the key was saved for.

Rows are stored by column name, so a file from an older schema still imports: a missing column takes its
default. A file from a newer format version is refused.
"""
from __future__ import annotations

import base64
import gzip
import io
import json
import math
import os
import re
import secrets
import threading
import zlib
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

from analyzer import db, prefs, secrets_store
from analyzer.engine import fifo_shortfall, shortfall_message
from analyzer.llm import KINDS, LLMError, Provider, validate as validate_provider
from analyzer.persona import clean_persona, normalize_preferences, normalize_rules

FORMAT = "moneylyzer-backup"
VERSION = 1
DATA_TABLES = ("instruments", "lots", "prices", "fx_usd", "ai_conversations")
SETTINGS_TABLES = ("app_settings", "ui_prefs", "ai_providers", "ai_settings")
PARTS = {"data": DATA_TABLES, "settings": SETTINGS_TABLES}
# Settings that belong to one instance and its user, never carried over: each user accepts the disclaimer there.
PER_INSTANCE_SETTINGS = ("disclaimer_accepted",)
# Columns older databases still carry but nothing reads (lots.cost_huf, before paid_amount): never exported, and
# dropped from an older file, so a database from before 1.0 can still be moved to a fresh server.
LEGACY_COLUMNS = {"lots": ("cost_huf",)}
APP_SETTING_KEYS = ("base_currency", "live_seconds")
AI_SETTING_KEYS = ("persona", "preferences", "rules", "claude_login_effort_default")
BUILTIN_PROVIDER = "claude-login"  # advisor.BUILTIN_ID: the subscription route, locked to claude_code

MAX_FILE_BYTES = 50 * 1024 * 1024  # an upload; the server refuses bigger bodies before they reach here
# Decompressed, and the number of JSON arrays/objects (one per row): parsed JSON takes far more memory than its
# text, and the VPS has well under 1 GB, so a small hostile file must not expand into an out-of-memory kill.
# Real backups are far below both (a few years of daily prices for dozens of holdings: ~100k rows, a few MB).
MAX_PAYLOAD_BYTES = 16 * 1024 * 1024
MAX_CONTAINERS = 400_000
MAX_VALUES = 4_000_000  # commas: every value but one per array/object has one; bounds the scalars too
MAX_ENVELOPE_QUOTES = 64  # an honest encrypted envelope has about 26; parsed before the password is checked
MIN_PASSWORD_LENGTH = 8

# scrypt N=2^16 (64 MiB), r=8, p=2: one of the equivalent settings in the OWASP Password Storage Cheat Sheet
# (checked 2026-12-05); 64 MiB rather than 128 because the VPS has well under 1 GB free. Only these parameters
# are accepted from a file: this app writes no others, and a crafted file must not pick a costlier derivation.
SCRYPT_N, SCRYPT_R, SCRYPT_P = 2 ** 16, 8, 2
ACCEPTED_SCRYPT_P = (1, 2)
RESTORE_POINTS_KEPT = 3
RESTORE_POINT_DAYS = 30

PROVIDER_ID_RE = re.compile(r"[A-Za-z0-9_-]{1,32}")
SECRET_NAME_RE = re.compile(r"provider:[A-Za-z0-9_-]{1,32}")
KEY_RE = re.compile(r"\s*[\x21-\x7e]+\s*")  # server/main.py KEY_PATTERN: what the form accepts as an API key
CURRENCY_RE = re.compile(r"[A-Z]{3}")
# Stored currencies also include the minor units Yahoo quotes in (GBp, ZAc: analyzer/engine.py MINOR_UNITS)
STORED_CURRENCY_RE = re.compile(r"[A-Za-z]{3}")
DATE_RE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")  # ASCII digits: Python's \d also matches other scripts
CONVERSATION_ID_RE = re.compile(r"[A-Za-z0-9_-]{8,40}")  # server/main.py CONVERSATION_ID

# One backup operation at a time: each can hold a 50 MB upload and its parsed tables in memory.
_LOCK = threading.RLock()
LOCK_WAIT_SECONDS = 30


class BackupError(ValueError):
    """A file that can't be read or imported, with a message for the user."""


class PasswordNeeded(BackupError):
    """The file is encrypted and no password was given."""


@contextmanager
def _exclusive():
    if not _LOCK.acquire(timeout=LOCK_WAIT_SECONDS):
        raise BackupError("Another backup or import is running. Try again in a minute.")
    try:
        yield
    finally:
        _LOCK.release()


@dataclass
class Backup:
    parts: tuple[str, ...]
    tables: dict[str, dict]
    created_at: str
    app_version: str
    encrypted: bool
    secrets: dict[str, str] = field(default_factory=dict)

    @property
    def keys_included(self) -> bool:
        return bool(self.secrets)

    def providers(self) -> list[dict]:
        t = self.tables.get("ai_providers")
        if not t:
            return []
        out = []
        for row in t["rows"]:
            r = dict(zip(t["columns"], row))
            out.append({"name": r.get("name"), "kind": r.get("kind"), "model": r.get("model"),
                        "base_url": r.get("base_url") or "", "default": bool(r.get("is_default"))})
        return out

    def summary(self) -> dict:
        return {"parts": list(self.parts), "created_at": self.created_at, "app_version": self.app_version,
                "encrypted": self.encrypted, "keys_included": self.keys_included,
                "counts": {name: len(t["rows"]) for name, t in self.tables.items()},
                "providers": self.providers()}


def _app_version() -> str:
    try:
        from server import __version__
        return __version__
    except ImportError:  # the analyzer package used on its own
        return "unknown"


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _columns(conn, table: str) -> dict[str, str]:
    """The live schema's columns of `table` with their declared type (upper case)."""
    return {r["name"]: (r["type"] or "").upper() for r in conn.execute(f"PRAGMA table_info({table})")}


# ---------------------------------------------------------------- export
def _dump_table(conn, table: str) -> dict:
    cols = [c for c in _columns(conn, table) if c not in LEGACY_COLUMNS.get(table, ())]
    where = ""
    if table == "app_settings":
        where = " WHERE key NOT IN (" + ",".join("?" * len(PER_INSTANCE_SETTINGS)) + ")"
    rows = conn.execute(f"SELECT {', '.join(cols)} FROM {table}{where}",
                        PER_INSTANCE_SETTINGS if where else ()).fetchall()
    return {"columns": cols, "rows": [list(r) for r in rows]}


def _payload(parts: tuple[str, ...], with_secrets: bool) -> dict:
    with db.connect() as conn:
        tables = {t: _dump_table(conn, t) for part in parts for t in PARTS[part]}
    doc = {"format": FORMAT, "version": VERSION, "app_version": _app_version(), "created_at": _now(),
           "parts": list(parts), "tables": tables}
    if with_secrets and "settings" in parts:
        stored = secrets_store.all_items()
        if stored:
            doc["secrets"] = stored
    return doc


def _chosen(data: bool, settings: bool) -> tuple[str, ...]:
    parts = tuple(p for p, on in (("data", data), ("settings", settings)) if on)
    if not parts:
        raise BackupError("Tick data, settings or both.")
    return parts


def _aad(header: dict) -> bytes:
    return json.dumps(header, sort_keys=True, separators=(",", ":")).encode()


def _derive(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    try:
        return Scrypt(salt=salt, length=32, n=n, r=r, p=p).derive(password.encode("utf-8"))
    except (MemoryError, ValueError):
        raise BackupError("This backup's encryption settings are not supported.") from None


def _encrypt(gz: bytes, password: str, created_at: str) -> bytes:
    salt, nonce = secrets.token_bytes(16), secrets.token_bytes(12)
    header = {"format": FORMAT, "version": VERSION, "encrypted": True, "app_version": _app_version(),
              "created_at": created_at, "kdf": "scrypt", "n": SCRYPT_N, "r": SCRYPT_R, "p": SCRYPT_P,
              "salt": base64.b64encode(salt).decode(), "nonce": base64.b64encode(nonce).decode()}
    key = _derive(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P)
    ciphertext = AESGCM(key).encrypt(nonce, gz, _aad(header))
    return json.dumps({**header, "ciphertext": base64.b64encode(ciphertext).decode()}).encode()


def _gzip(doc: dict) -> bytes:
    return gzip.compress(json.dumps(doc, separators=(",", ":")).encode(), mtime=0)


def export_bytes(*, data: bool, settings: bool, password: str | None = None, include_keys: bool = False) -> bytes:
    """The backup file for the ticked parts. With a password it is encrypted, and with `include_keys` (the server
    asks for the sign-in password first) it also carries the AI API keys. A plain file never does."""
    parts = _chosen(data, settings)
    if password is not None and len(password) < MIN_PASSWORD_LENGTH:
        raise BackupError(f"Use a password of at least {MIN_PASSWORD_LENGTH} characters.")
    with _exclusive():
        doc = _payload(parts, with_secrets=password is not None and include_keys)
    gz = _gzip(doc)
    return gz if password is None else _encrypt(gz, password, doc["created_at"])


# ---------------------------------------------------------------- reading a file
def _not_a_backup() -> BackupError:
    return BackupError("This is not a Moneylyzer backup file.")


def _too_large() -> BackupError:
    return BackupError("The backup is too large to import.")


def is_encrypted(file: bytes) -> bool:
    return file[:1] == b"{"


def _decompress(gz: bytes, trusted: bool = False) -> bytes:
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(gz)) as fh:
            raw = fh.read() if trusted else fh.read(MAX_PAYLOAD_BYTES + 1)
    except (OSError, EOFError, zlib.error):
        raise _not_a_backup() from None
    if not trusted and len(raw) > MAX_PAYLOAD_BYTES:
        raise _too_large()
    return raw


def _json(raw: bytes, trusted: bool = False):
    # brackets and commas inside strings are counted too, which only errs towards refusing
    if not trusted and (raw.count(b"[") + raw.count(b"{") > MAX_CONTAINERS or raw.count(b",") > MAX_VALUES):
        raise _too_large()
    try:
        return json.loads(raw)
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise _not_a_backup() from None


def _check_version(version) -> None:
    if not isinstance(version, int) or isinstance(version, bool):
        raise _not_a_backup()
    if version > VERSION:
        raise BackupError("This backup was made by a newer version of Moneylyzer. Update this one first.")


def _decrypt(file: bytes, password: str | None) -> bytes:
    if file.count(b'"') > MAX_ENVELOPE_QUOTES:  # before json.loads: a padded envelope can't eat the memory
        raise _not_a_backup()
    envelope = _json(file)
    if not isinstance(envelope, dict) or envelope.get("format") != FORMAT or envelope.get("encrypted") is not True:
        raise _not_a_backup()
    _check_version(envelope.get("version"))
    if password is None:
        raise PasswordNeeded("This backup is encrypted: enter its password.")
    try:
        n, r, p = envelope["n"], envelope["r"], envelope["p"]
        salt = base64.b64decode(envelope["salt"], validate=True)
        nonce = base64.b64decode(envelope["nonce"], validate=True)
        ciphertext = base64.b64decode(envelope["ciphertext"], validate=True)
    except (KeyError, TypeError, ValueError):
        raise _not_a_backup() from None
    if (envelope.get("kdf") != "scrypt" or type(n) is not int or type(r) is not int or type(p) is not int
            or n != SCRYPT_N or r != SCRYPT_R or p not in ACCEPTED_SCRYPT_P or len(salt) < 16 or len(nonce) != 12):
        raise BackupError("This backup's encryption settings are not supported.")
    header = {k: v for k, v in envelope.items() if k != "ciphertext"}
    try:
        return AESGCM(_derive(password, salt, n, r, p)).decrypt(nonce, ciphertext, _aad(header))
    except InvalidTag:
        raise BackupError("Wrong password, or the file was changed after it was saved.") from None


def _valid_value(value, declared: str) -> bool:
    if value is None:
        return True
    if isinstance(value, bool):
        return False
    if declared in ("REAL", "INTEGER"):
        return isinstance(value, (int, float)) and math.isfinite(value)
    return isinstance(value, str)


def _check_tables(doc: dict) -> tuple[tuple[str, ...], dict[str, dict]]:
    """Shape and types against the live schema: known tables of the listed parts, known columns, plain values."""
    parts = doc.get("parts")
    if (not isinstance(parts, list) or not parts or not all(isinstance(p, str) for p in parts)
            or any(p not in PARTS for p in parts) or len(set(parts)) != len(parts)):
        raise BackupError("This backup lists no data or settings.")
    parts = tuple(p for p in PARTS if p in parts)
    allowed = {t for p in parts for t in PARTS[p]}
    tables = doc.get("tables")
    if not isinstance(tables, dict):
        raise _not_a_backup()
    with db.connect() as conn:
        schema = {t: _columns(conn, t) for t in allowed}
    for name, table in tables.items():
        if name not in allowed:
            raise BackupError(f"The backup has a table this import doesn't take: {str(name)[:40]}.")
        if not isinstance(table, dict) or not isinstance(table.get("columns"), list) or not isinstance(table.get("rows"), list):
            raise BackupError(f"The backup's {name} table can't be read.")
        cols = table["columns"]
        if not cols or not all(isinstance(c, str) for c in cols) or len(set(cols)) != len(cols):
            raise BackupError(f"The backup's {name} table has unreadable column names.")
        legacy = [i for i, c in enumerate(cols) if c in LEGACY_COLUMNS.get(name, ())]
        if legacy and all(isinstance(r, list) and len(r) == len(cols) for r in table["rows"]):
            table["rows"] = [[v for i, v in enumerate(r) if i not in legacy] for r in table["rows"]]
            table["columns"] = cols = [c for i, c in enumerate(cols) if i not in legacy]
        unknown = [c for c in cols if c not in schema[name]]
        if unknown:
            raise BackupError(f"The backup's {name} table has columns this version doesn't know: {', '.join(unknown)[:80]}.")
        for row in table["rows"]:
            if not isinstance(row, list) or len(row) != len(cols):
                raise BackupError(f"A row of the backup's {name} table doesn't match its columns.")
            for col, value in zip(cols, row):
                if not _valid_value(value, schema[name][col]):
                    raise BackupError(f"The backup's {name} table has an invalid {col} value.")
    for name in allowed - set(tables):
        tables[name] = {"columns": list(schema[name]), "rows": []}
    return parts, tables


# ---- per-row rules: the same limits the app's forms and CSV imports apply
def _text(max_len: int, required: bool = False):
    def check(v):
        return (v is None and not required) or (isinstance(v, str) and (v.strip() or not required) and len(v) <= max_len)
    return check


def _currency(required: bool = False, quoted: bool = False):
    """A currency code as the app stores it: upper case, except a quoted price's minor unit (GBp, ZAc)."""
    pattern = STORED_CURRENCY_RE if quoted else CURRENCY_RE

    def check(v):
        return (v is None and not required) or (isinstance(v, str) and bool(pattern.fullmatch(v)))
    return check


def _date(v) -> bool:
    if not isinstance(v, str) or not DATE_RE.fullmatch(v):
        return False
    try:
        datetime.strptime(v, "%Y-%m-%d")
    except ValueError:
        return False
    return True


def _stamp(v) -> bool:
    """advisor._stamp's form, in ASCII digits, and a real time: anything else sorts past every real stamp and
    would escape the conversation retention."""
    if not isinstance(v, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}", v):
        return False
    try:
        datetime.strptime(v, "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return False
    return True


def _meta(meta) -> bool:
    """An answer's meta as the AI analyst page and the proposal cards read it (advisor.save_turn writes it)."""
    if meta is None:
        return True
    if not isinstance(meta, dict):
        return False
    return (meta.get("provider") is None or isinstance(meta["provider"], dict)) and all(
        meta.get(k) is None or isinstance(meta[k], list) for k in ("sources", "proposals", "proposal_notes"))


def _messages(v) -> bool:
    """A conversation's messages as the AI analyst page reads them: objects with a role, text content and meta."""
    try:
        messages = json.loads(v) if isinstance(v, str) else None
    except (ValueError, RecursionError):
        return False
    return isinstance(messages, list) and all(
        isinstance(m, dict) and m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str)
        and _meta(m.get("meta")) and all(isinstance(p, dict) for p in ((m.get("meta") or {}).get("proposals") or []))
        for m in messages)


def _matches(pattern: re.Pattern, required: bool = True):
    def check(v):
        return (v is None and not required) or (isinstance(v, str) and bool(pattern.fullmatch(v)))
    return check


_STAMP = _text(40)
# Caps no tighter than the app's own write paths (the holdings and transactions CSV imports have none for
# text), so the app's own data always round-trips; they only stop absurd values.
ROW_RULES = {
    "instruments": {"instrument_id": _text(200, True), "name": _text(1000, True), "currency": _currency(True),
                    "market_symbol": _text(200), "notes": _text(20000), "updated_at": _STAMP},
    "lots": {"instrument_id": _text(200, True), "buy_date": _date, "paid_currency": _currency(), "notes": _text(20000),
             "platform": _text(1000)},
    "prices": {"instrument_id": _text(200, True), "date": _date, "currency": _currency(quoted=True), "source": _text(40)},
    "fx_usd": {"currency": _currency(True), "date": _date, "source": _text(40)},
    "ai_conversations": {"id": _matches(CONVERSATION_ID_RE), "title": _text(1000), "provider_id": _text(32),
                         "model": _text(200), "created_at": _stamp, "updated_at": _stamp,
                         "messages": _messages},
    "ai_providers": {"name": _text(80, True), "created_at": _STAMP},
}


def _rows(table: dict) -> list[dict]:
    return [dict(zip(table["columns"], row)) for row in table["rows"]]


def _set_rows(table: dict, rows: list[dict]) -> None:
    cols = list(dict.fromkeys(c for r in rows for c in r)) or table["columns"]
    table["columns"] = cols
    table["rows"] = [[r.get(c) for c in cols] for r in rows]


def _live_choices() -> tuple[int, ...]:
    try:
        from server.live import LIVE_CHOICES
        return tuple(LIVE_CHOICES)
    except ImportError:
        return (15, 30, 60, 120, 300, 900)


def _check_app_settings(table: dict) -> None:
    rows = [r for r in _rows(table) if r.get("key") not in PER_INSTANCE_SETTINGS]
    for r in rows:
        key, value = r.get("key"), r.get("value")
        if key not in APP_SETTING_KEYS:
            raise BackupError(f"The backup has a setting this version doesn't know: {str(key)[:40]}.")
        if key == "base_currency" and not (isinstance(value, str) and CURRENCY_RE.fullmatch(value)):
            raise BackupError("The backup's reporting currency is not a currency code.")
        if key == "live_seconds" and not (isinstance(value, str) and re.fullmatch(r"[0-9]{1,4}", value)
                                          and int(value) in _live_choices()):
            raise BackupError("The backup's live update interval is not one this version offers.")
    _set_rows(table, rows)


def _check_ui_prefs(table: dict) -> None:
    """Display choices this version accepts; the rest is dropped, as prefs.get_all drops it, not refused."""
    kept = []
    for r in _rows(table):
        try:
            if prefs.validate(r.get("key"), json.loads(r.get("value") or "null")) is not None:
                kept.append(r)
        except (ValueError, TypeError, RecursionError):
            continue
    _set_rows(table, kept)


def _check_ai_settings(table: dict) -> None:
    rows = []
    for r in _rows(table):
        key, value = r.get("key"), r.get("value")
        if key not in AI_SETTING_KEYS:
            raise BackupError(f"The backup has an AI setting this version doesn't know: {str(key)[:40]}.")
        try:
            if key == "persona":
                value = clean_persona(value or "")
                if not value:
                    continue
            elif key == "preferences":
                parsed = json.loads(value)
                if not isinstance(parsed, dict):
                    raise ValueError
                value = json.dumps(normalize_preferences(parsed))
            elif key == "rules":
                parsed = json.loads(value)
                if not isinstance(parsed, list):
                    raise ValueError
                value = json.dumps(normalize_rules(parsed))
            elif value != "1":
                raise ValueError
        except (ValueError, TypeError, RecursionError):
            raise BackupError(f"The backup's AI setting {key} can't be read.") from None
        rows.append({**r, "value": value})
    _set_rows(table, rows)


def _check_providers(table: dict) -> None:
    """Each model as the Settings form would accept it. Models come in at relative detail: full detail (amounts,
    dates, platforms) is switched on again here, with its own confirmation, never by a file."""
    rows, defaults = [], 0
    for r in _rows(table):
        pid = r.get("id")
        if not isinstance(pid, str) or not PROVIDER_ID_RE.fullmatch(pid):
            raise BackupError("A model in the backup has an id this version doesn't accept.")
        if pid == BUILTIN_PROVIDER and (r.get("kind") != "claude_code" or (r.get("base_url") or "")):
            raise BackupError("The backup changes the built-in Claude login model, which can't be moved.")
        if r.get("kind") not in KINDS:
            raise BackupError(f"A model in the backup has an unknown provider type: {str(r.get('kind'))[:30]}.")
        p = Provider(id=pid, name=str(r.get("name") or ""), kind=r["kind"], model=r.get("model") or "",
                     base_url=(r.get("base_url") or "").strip(), data_level="relative",
                     web_research=bool(r.get("web_research")), effort=r.get("effort") or "high")
        try:
            validate_provider(p)
        except LLMError as exc:
            raise BackupError(f"The model \"{p.name[:40]}\" in the backup: {exc}") from None
        if r.get("is_default") not in (None, 0, 1) or r.get("web_research") not in (None, 0, 1):
            raise BackupError("A model in the backup has an unreadable switch.")
        defaults += r.get("is_default") == 1
        rows.append({**r, "base_url": p.base_url, "data_level": "relative"})
    if defaults > 1:
        raise BackupError("The backup marks more than one model as the default.")
    _set_rows(table, rows)


def _check_rows(tables: dict[str, dict]) -> None:
    for name, table in tables.items():
        checks = [(i, col, ROW_RULES[name][col]) for i, col in enumerate(table["columns"]) if col in ROW_RULES.get(name, {})]
        for row in table["rows"]:
            for i, col, check in checks:
                if not check(row[i]):
                    raise BackupError(f"The backup's {name} table has an invalid {col} value.")
    for name, check in (("app_settings", _check_app_settings), ("ui_prefs", _check_ui_prefs),
                        ("ai_settings", _check_ai_settings), ("ai_providers", _check_providers)):
        if name in tables:
            check(tables[name])


def _check_secrets(stored) -> dict[str, str]:
    if not isinstance(stored, dict):
        raise BackupError("The backup's API keys can't be read.")
    for name, key in stored.items():
        if not (isinstance(name, str) and SECRET_NAME_RE.fullmatch(name) and isinstance(key, str)
                and len(key) <= 500 and KEY_RE.fullmatch(key)):
            raise BackupError("The backup's API keys can't be read.")
    return {name: key.strip() for name, key in stored.items()}


def _read(file: bytes, password: str | None, trusted: bool = False) -> Backup:
    """`trusted`: a restore point this server wrote under the lock. Shape and types are still checked, but not the
    upload rules or size limits: Undo must bring back exactly what was there, whatever it was."""
    if not trusted and len(file) > MAX_FILE_BYTES:
        raise _too_large()
    encrypted = is_encrypted(file)
    doc = _json(_decompress(_decrypt(file, password) if encrypted else file, trusted), trusted)
    if not isinstance(doc, dict) or doc.get("format") != FORMAT:
        raise _not_a_backup()
    _check_version(doc.get("version"))
    parts, tables = _check_tables(doc)
    if not trusted:
        _check_rows(tables)
    # a key is never taken from a plain file, whatever it says
    stored = _check_secrets(doc.get("secrets") or {}) if encrypted else {}
    return Backup(parts=parts, tables=tables, created_at=str(doc.get("created_at", ""))[:40],
                  app_version=str(doc.get("app_version", ""))[:40], encrypted=encrypted, secrets=stored)


def read(file: bytes, password: str | None = None) -> Backup:
    """Parse and check a backup file without touching the database."""
    with _exclusive():
        return _read(file, password)


# ---------------------------------------------------------------- import, restore points, undo
def _restore_dir() -> Path:
    return db.DATA_DIR / "restore-points"


def _write_private(path: Path, content: bytes) -> None:
    """Owner-only, and whole or not at all: a crash mid-write must not leave a truncated restore point."""
    tmp = path.with_name(path.name + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as fh:
        fh.write(content)
    os.replace(tmp, path)


def _keys_path(point: Path) -> Path:
    return point.with_suffix(".secrets.json")


def _save_restore_point(parts: tuple[str, ...]) -> Path:
    """The current state of `parts` as a plain backup (owner-only), plus the stored keys when settings change."""
    folder = _restore_dir()
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    path = folder / f"{stamp}-{'+'.join(parts)}.moneylyzer"
    _write_private(path, _gzip(_payload(parts, with_secrets=False)))
    if "settings" in parts:  # an import of settings can drop keys (a moved model); undo brings them back
        try:
            _write_private(_keys_path(path), json.dumps(secrets_store.all_items()).encode())
        except OSError:
            _remove_point(path)
            raise
    return path


def _remove_point(path: Path) -> None:
    for p in (path, _keys_path(path)):
        p.unlink(missing_ok=True)


def _points() -> list[Path]:
    folder = _restore_dir()
    return sorted(folder.glob("*.moneylyzer"), reverse=True) if folder.is_dir() else []


def _point_time(path: Path) -> datetime | None:
    match = re.match(r"(\d{8}T\d{6})\d*Z-", path.name)
    if not match:
        return None
    return datetime.strptime(match.group(1), "%Y%m%dT%H%M%S").replace(tzinfo=timezone.utc)


def _prune() -> None:
    oldest = datetime.now(timezone.utc) - timedelta(days=RESTORE_POINT_DAYS)
    points = _points()
    for i, path in enumerate(points):
        when = _point_time(path)
        if i >= RESTORE_POINTS_KEPT or when is None or when < oldest:
            _remove_point(path)
    folder = _restore_dir()
    if folder.is_dir():
        live = {_keys_path(p).name for p in _points()}
        for stray in [*folder.glob("*.tmp"), *folder.glob("*.secrets.json")]:
            if stray.name not in live:  # a write that failed half-way: never leave a copy of the keys behind
                stray.unlink(missing_ok=True)


def _point_info(path: Path) -> dict | None:
    when = _point_time(path)
    parts = path.name.rsplit("-", 1)[-1].removesuffix(".moneylyzer").split("+")
    if when is None or not all(p in PARTS for p in parts):
        return None
    return {"created_at": when.strftime("%Y-%m-%dT%H:%M:%SZ"), "parts": parts}


def restore_point() -> dict | None:
    """The newest restore point: when it was saved and which parts it holds, or None."""
    with _exclusive():
        _prune()
        points = _points()
        return _point_info(points[0]) if points else None


def _clear(conn, table: str) -> None:
    if table == "app_settings":  # the per-instance settings stay
        conn.execute("DELETE FROM app_settings WHERE key NOT IN (" + ",".join("?" * len(PER_INSTANCE_SETTINGS)) + ")",
                     PER_INSTANCE_SETTINGS)
    else:
        conn.execute(f"DELETE FROM {table}")


def _insert(conn, table: str, data: dict) -> None:
    cols = data["columns"]
    if data["rows"]:
        # table and column names were checked against the live schema in _check_tables
        conn.executemany(f"INSERT INTO {table}({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})", data["rows"])


def _check_sales(conn) -> None:
    lots: dict[str, list[dict]] = {}
    for row in conn.execute("SELECT * FROM lots"):
        lots.setdefault(row["instrument_id"], []).append(dict(row))
    for instrument_id, rows in sorted(lots.items()):
        short = fifo_shortfall(rows)
        if short:
            raise BackupError(f"{instrument_id}: {shortfall_message(short)} Nothing was imported.")


def _apply(b: Backup, parts: tuple[str, ...]) -> None:
    """Replace `parts` with the backup's tables in one transaction: any broken rule leaves the database as it was."""
    try:
        with db.connect() as conn:
            conn.execute("PRAGMA secure_delete = ON")  # replaced rows (old conversations) don't linger in free pages
            for part in parts:
                # delete children first (lots and prices reference instruments), then insert parents first
                for table in reversed(PARTS[part]):
                    _clear(conn, table)
                for table in PARTS[part]:
                    _insert(conn, table, b.tables[table])
            if "data" in parts:
                _check_sales(conn)
    except BackupError:
        raise
    except Exception as exc:  # noqa: BLE001 - a constraint the file breaks: reported, nothing written
        raise BackupError(f"The backup breaks a rule of this database ({str(exc)[:120]}). Nothing was imported.") from None


def _bindings() -> dict[str, tuple[str, str]]:
    """Where each model sends its key: provider type and base URL (as advisor._same_place compares them)."""
    with db.connect() as conn:
        return {r["id"]: (r["kind"], (r["base_url"] or "").strip().rstrip("/").lower())
                for r in conn.execute("SELECT id, kind, base_url FROM ai_providers")}


def _file_bindings(b: Backup) -> dict[str, tuple[str, str]]:
    return {m["id"]: (m["kind"], (m.get("base_url") or "").strip().rstrip("/").lower())
            for m in _rows(b.tables["ai_providers"])}


def _moved_keys(before: dict, after: dict) -> list[str]:
    """Kept keys whose model didn't exist before or now points elsewhere: a file must not move a saved key to
    another address (the rule advisor.save_provider enforces for the form)."""
    return [name for name in secrets_store.all_items()
            if before.get(name.removeprefix("provider:")) is None
            or before.get(name.removeprefix("provider:")) != after.get(name.removeprefix("provider:"))]


def _after_import() -> None:
    from analyzer import advisor  # the built-in subscription provider and a default model must always exist
    advisor.init_tables()
    with db.connect() as conn:  # a file without the built-in row: its own default wins over the re-added one
        if conn.execute("SELECT count(*) FROM ai_providers WHERE is_default = 1").fetchone()[0] > 1:
            conn.execute("UPDATE ai_providers SET is_default = 0 WHERE id = ?", (BUILTIN_PROVIDER,))


def import_bytes(file: bytes, password: str | None, parts) -> dict:
    """Check the whole file, save a restore point, then replace the chosen parts. Returns the file's summary."""
    chosen = tuple(p for p in PARTS if p in set(parts or ()))
    if not chosen:
        raise BackupError("Tick data, settings or both to import.")
    with _exclusive():
        b = _read(file, password)
        missing = [p for p in chosen if p not in b.parts]
        if missing:
            raise BackupError(f"This backup has no {' or '.join(missing)}.")
        point = _save_restore_point(chosen)
        kept_keys = secrets_store.all_items()
        try:
            # keys change before the commit, never after: no moment where a moved model still has a key
            if "settings" in chosen and b.keys_included:
                secrets_store.replace_all(b.secrets)  # the file's own keys, for the file's own models
            elif "settings" in chosen:
                for name in _moved_keys(_bindings(), _file_bindings(b)):
                    secrets_store.delete(name)
            _apply(b, chosen)
        except BackupError:
            secrets_store.replace_all(kept_keys)
            _remove_point(point)
            raise
        _after_import()
        _prune()
    return {**b.summary(), "parts": list(chosen)}


def undo() -> dict:
    """Bring back the state saved before the last import. One step only: every restore point is then removed,
    so the next Undo can't silently roll back an older import and the weeks of changes since."""
    with _exclusive():
        points = _points()
        if not points:
            raise BackupError("There is no import to undo.")
        path = points[0]  # only the last import: an older point would silently roll back more than that
        info = _point_info(path)
        try:
            b = _read(path.read_bytes(), None, trusted=True)
        except (BackupError, OSError):
            # kept as it is, never deleted: it may be the only copy of what was there before the import
            raise BackupError(f"The state saved before the last import can't be read ({path.name}). "
                              "It was kept in the data folder's restore-points directory.") from None
        _apply(b, b.parts)
        keys = _keys_path(path)
        if keys.exists():
            secrets_store.replace_all(json.loads(keys.read_text(encoding="utf-8")))
        _after_import()
        for old in _points():
            _remove_point(old)
        return info or {"parts": list(b.parts), "created_at": ""}
