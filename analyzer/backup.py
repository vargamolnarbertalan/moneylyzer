"""Backup & restore: one file with the user's data and/or settings, optionally encrypted with a password.

A plain file is gzip-compressed JSON:
    {"format": "moneylyzer-backup", "version": 1, "app_version", "created_at", "parts": ["data", "settings"],
     "tables": {name: {"columns": [...], "rows": [[...], ...]}}, "secrets"?: {name: key}}
An encrypted file is a JSON envelope around that same gzip payload: AES-256-GCM with a key derived from the
password by scrypt, and every header field authenticated as associated data, so nothing in it can be edited.
AI API keys ("secrets") are only ever written inside an encrypted file. The login (app_users, app_sessions),
the Claude subscription login and the news/benchmark caches are never in a backup: each instance keeps its own.

Rows are stored by column name, so a file from an older schema still imports: a missing column takes its
default. A file from a newer format version is refused.
"""
from __future__ import annotations

import base64
import gzip
import io
import json
import os
import re
import secrets
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

from analyzer import db, secrets_store
from analyzer.engine import fifo_shortfall, shortfall_message

FORMAT = "moneylyzer-backup"
VERSION = 1
DATA_TABLES = ("instruments", "lots", "prices", "fx_usd", "ai_conversations")
SETTINGS_TABLES = ("app_settings", "ui_prefs", "ai_providers", "ai_settings")
PARTS = {"data": DATA_TABLES, "settings": SETTINGS_TABLES}
# Settings that belong to one instance and its user, never carried over: each user accepts the disclaimer there.
PER_INSTANCE_SETTINGS = ("disclaimer_accepted",)

MAX_FILE_BYTES = 50 * 1024 * 1024  # an upload; the server refuses bigger bodies before they reach here
MAX_PAYLOAD_BYTES = 300 * 1024 * 1024  # decompressed: a small file can't expand into a memory bomb
MIN_PASSWORD_LENGTH = 8

# scrypt N=2^16 (64 MiB), r=8, p=2: one of the equivalent settings in the OWASP Password Storage Cheat Sheet
# (checked 2026-12-05); 64 MiB rather than 128 because the VPS has well under 1 GB free. A file's own parameters
# are accepted only within these bounds, so a crafted file can't make the server derive with gigabytes.
SCRYPT_N, SCRYPT_R, SCRYPT_P = 2 ** 16, 8, 2
MAX_SCRYPT_MEMORY = 128 * 1024 * 1024
RESTORE_POINTS_KEPT = 3


class BackupError(ValueError):
    """A file that can't be read or imported, with a message for the user."""


class PasswordNeeded(BackupError):
    """The file is encrypted and no password was given."""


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

    def summary(self) -> dict:
        return {"parts": list(self.parts), "created_at": self.created_at, "app_version": self.app_version,
                "encrypted": self.encrypted, "keys_included": self.keys_included,
                "counts": {name: len(t["rows"]) for name, t in self.tables.items()}}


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


def _dump_table(conn, table: str) -> dict:
    cols = list(_columns(conn, table))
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
    return Scrypt(salt=salt, length=32, n=n, r=r, p=p).derive(password.encode("utf-8"))


def _encrypt(gz: bytes, password: str, created_at: str) -> bytes:
    salt, nonce = secrets.token_bytes(16), secrets.token_bytes(12)
    header = {"format": FORMAT, "version": VERSION, "encrypted": True, "app_version": _app_version(),
              "created_at": created_at, "kdf": "scrypt", "n": SCRYPT_N, "r": SCRYPT_R, "p": SCRYPT_P,
              "salt": base64.b64encode(salt).decode(), "nonce": base64.b64encode(nonce).decode()}
    key = _derive(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P)
    ciphertext = AESGCM(key).encrypt(nonce, gz, _aad(header))
    return json.dumps({**header, "ciphertext": base64.b64encode(ciphertext).decode()}).encode()


def export_bytes(*, data: bool, settings: bool, password: str | None = None) -> bytes:
    """The backup file for the ticked parts. With a password it is encrypted and also carries the AI API keys."""
    parts = _chosen(data, settings)
    if password is not None and len(password) < MIN_PASSWORD_LENGTH:
        raise BackupError(f"Use a password of at least {MIN_PASSWORD_LENGTH} characters.")
    doc = _payload(parts, with_secrets=password is not None)
    gz = gzip.compress(json.dumps(doc, separators=(",", ":")).encode(), mtime=0)
    return gz if password is None else _encrypt(gz, password, doc["created_at"])


def _expected() -> BackupError:
    return BackupError("This is not a Moneylyzer backup file.")


def is_encrypted(file: bytes) -> bool:
    return file[:1] == b"{"


def _decompress(gz: bytes) -> bytes:
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(gz)) as fh:
            raw = fh.read(MAX_PAYLOAD_BYTES + 1)
    except (OSError, EOFError):
        raise _expected() from None
    if len(raw) > MAX_PAYLOAD_BYTES:
        raise BackupError("The backup is too large to import.")
    return raw


def _decrypt(file: bytes, password: str | None) -> bytes:
    try:
        envelope = json.loads(file)
    except (ValueError, UnicodeDecodeError):
        raise _expected() from None
    if not isinstance(envelope, dict) or envelope.get("format") != FORMAT or envelope.get("encrypted") is not True:
        raise _expected()
    _check_version(envelope.get("version"))
    if password is None:
        raise PasswordNeeded("This backup is encrypted: enter its password.")
    try:
        n, r, p = int(envelope["n"]), int(envelope["r"]), int(envelope["p"])
        salt = base64.b64decode(envelope["salt"], validate=True)
        nonce = base64.b64decode(envelope["nonce"], validate=True)
        ciphertext = base64.b64decode(envelope["ciphertext"], validate=True)
    except (KeyError, TypeError, ValueError):
        raise _expected() from None
    if (envelope.get("kdf") != "scrypt" or n < 2 ** 14 or n & (n - 1) or not 1 <= r <= 16 or not 1 <= p <= 16
            or 128 * r * n > MAX_SCRYPT_MEMORY or len(salt) < 16 or len(nonce) != 12):
        raise BackupError("This backup's encryption settings are not supported.")
    header = {k: v for k, v in envelope.items() if k != "ciphertext"}
    try:
        return AESGCM(_derive(password, salt, n, r, p)).decrypt(nonce, ciphertext, _aad(header))
    except InvalidTag:
        raise BackupError("Wrong password, or the file was changed after it was saved.") from None


def _check_version(version) -> None:
    if not isinstance(version, int) or isinstance(version, bool):
        raise BackupError("This is not a Moneylyzer backup file.")
    if version > VERSION:
        raise BackupError("This backup was made by a newer version of Moneylyzer. Update this one first.")


def _valid_value(value, declared: str) -> bool:
    if value is None:
        return True
    if isinstance(value, bool):
        return False
    if declared in ("REAL", "INTEGER"):
        return isinstance(value, (int, float))
    return isinstance(value, str)


def _check_tables(doc: dict) -> tuple[tuple[str, ...], dict[str, dict]]:
    parts = doc.get("parts")
    if not isinstance(parts, list) or not parts or any(p not in PARTS for p in parts) or len(set(parts)) != len(parts):
        raise BackupError("This backup lists no data or settings.")
    parts = tuple(p for p in PARTS if p in parts)
    allowed = {t for p in parts for t in PARTS[p]}
    tables = doc.get("tables")
    if not isinstance(tables, dict):
        raise BackupError("This is not a Moneylyzer backup file.")
    with db.connect() as conn:
        schema = {t: _columns(conn, t) for t in allowed}
    for name, table in tables.items():
        if name not in allowed:
            raise BackupError(f"The backup has a table this import doesn't take: {name}.")
        if not isinstance(table, dict) or not isinstance(table.get("columns"), list) or not isinstance(table.get("rows"), list):
            raise BackupError(f"The backup's {name} table can't be read.")
        cols = table["columns"]
        unknown = [c for c in cols if c not in schema[name]]
        if unknown or len(set(cols)) != len(cols) or not cols:
            raise BackupError(f"The backup's {name} table has columns this version doesn't know: "
                              f"{', '.join(map(str, unknown)) or 'duplicates'}.")
        for row in table["rows"]:
            if not isinstance(row, list) or len(row) != len(cols):
                raise BackupError(f"A row of the backup's {name} table doesn't match its columns.")
            for col, value in zip(cols, row):
                if not _valid_value(value, schema[name][col]):
                    raise BackupError(f"The backup's {name} table has an invalid {col} value.")
    for name in allowed - set(tables):
        tables[name] = {"columns": list(schema[name]), "rows": []}
    return parts, tables


def read(file: bytes, password: str | None = None) -> Backup:
    """Parse and check a backup file without touching the database."""
    if len(file) > MAX_FILE_BYTES:
        raise BackupError("The backup is too large to import.")
    encrypted = is_encrypted(file)
    raw = _decompress(_decrypt(file, password) if encrypted else file)
    try:
        doc = json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        raise _expected() from None
    if not isinstance(doc, dict) or doc.get("format") != FORMAT:
        raise _expected()
    _check_version(doc.get("version"))
    parts, tables = _check_tables(doc)
    stored = doc.get("secrets") or {}
    if not encrypted:
        stored = {}  # a key is never taken from a plain file, whatever it says
    if not isinstance(stored, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in stored.items()):
        raise BackupError("The backup's API keys can't be read.")
    if "app_settings" in tables:
        t = tables["app_settings"]
        key_at = t["columns"].index("key") if "key" in t["columns"] else None
        if key_at is not None:
            t["rows"] = [r for r in t["rows"] if r[key_at] not in PER_INSTANCE_SETTINGS]
    return Backup(parts=parts, tables=tables, created_at=str(doc.get("created_at", "")),
                  app_version=str(doc.get("app_version", "")), encrypted=encrypted, secrets=stored)


# ---------------------------------------------------------------- import, restore points, undo
def _restore_dir() -> Path:
    return db.DATA_DIR / "restore-points"


def _write_private(path: Path, content: bytes) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as fh:
        fh.write(content)


def _save_restore_point(parts: tuple[str, ...]) -> Path:
    """The current state of `parts` as a plain backup (owner-only), plus the stored keys when settings change."""
    folder = _restore_dir()
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    path = folder / f"{stamp}-{'+'.join(parts)}.moneylyzer"
    doc = _payload(parts, with_secrets=False)
    _write_private(path, gzip.compress(json.dumps(doc, separators=(",", ":")).encode(), mtime=0))
    if "settings" in parts:
        _write_private(path.with_suffix(".secrets.json"), json.dumps(secrets_store.all_items()).encode())
    return path


def _remove_point(path: Path) -> None:
    for p in (path, path.with_suffix(".secrets.json")):
        p.unlink(missing_ok=True)


def _points() -> list[Path]:
    folder = _restore_dir()
    return sorted(folder.glob("*.moneylyzer"), reverse=True) if folder.is_dir() else []


def _prune() -> None:
    for old in _points()[RESTORE_POINTS_KEPT:]:
        _remove_point(old)


def restore_point() -> dict | None:
    """The newest restore point: when it was saved and which parts it holds, or None."""
    points = _points()
    if not points:
        return None
    match = re.match(r"(\d{8}T\d{6})\d*Z-(.+)\.moneylyzer$", points[0].name)
    if not match:
        return None
    when = datetime.strptime(match.group(1), "%Y%m%dT%H%M%S").replace(tzinfo=timezone.utc)
    return {"created_at": when.strftime("%Y-%m-%dT%H:%M:%SZ"), "parts": match.group(2).split("+")}


def _clear(conn, table: str) -> None:
    if table == "app_settings":  # the per-instance settings stay
        conn.execute("DELETE FROM app_settings WHERE key NOT IN (" + ",".join("?" * len(PER_INSTANCE_SETTINGS)) + ")",
                     PER_INSTANCE_SETTINGS)
    else:
        conn.execute(f"DELETE FROM {table}")


def _insert(conn, table: str, data: dict) -> None:
    cols = data["columns"]
    if data["rows"]:
        # table and column names were checked against the live schema in read()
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
            for part in parts:
                # delete children first (lots and prices reference instruments), then insert parents first
                for table in reversed(PARTS[part]):
                    _clear(conn, table)
                for table in PARTS[part]:
                    _insert(conn, table, b.tables[table])
            if "data" in parts:
                _check_sales(conn)
    except Exception as exc:
        if isinstance(exc, BackupError):
            raise
        raise BackupError(f"The backup breaks a rule of this database ({exc}). Nothing was imported.") from None


def _after_import() -> None:
    from analyzer import advisor  # the built-in subscription provider must always exist
    advisor.init_tables()


def import_bytes(file: bytes, password: str | None, parts, *, keep_restore_point: bool = True) -> dict:
    """Check the whole file, save a restore point, then replace the chosen parts. Returns the file's summary."""
    b = read(file, password)
    chosen = tuple(p for p in PARTS if p in set(parts or ()))
    if not chosen:
        raise BackupError("Tick data, settings or both to import.")
    missing = [p for p in chosen if p not in b.parts]
    if missing:
        raise BackupError(f"This backup has no {' or '.join(missing)}.")
    point = _save_restore_point(chosen) if keep_restore_point else None
    try:
        _apply(b, chosen)
    except BackupError:
        if point:
            _remove_point(point)
        raise
    if "settings" in chosen and b.keys_included:
        # keys come only from an encrypted file that has some; otherwise the ones saved here stay
        secrets_store.replace_all(b.secrets)
    _after_import()
    if point:
        _prune()
    return {**b.summary(), "parts": list(chosen)}


def undo() -> dict:
    """Bring back the state saved before the last import, then forget that restore point."""
    points = _points()
    if not points:
        raise BackupError("There is no import to undo.")
    path = points[0]
    info = restore_point()
    b = read(path.read_bytes())
    _apply(b, b.parts)
    keys = path.with_suffix(".secrets.json")
    if keys.exists():
        secrets_store.replace_all(json.loads(keys.read_text(encoding="utf-8")))
    _after_import()
    _remove_point(path)
    return info or {"parts": list(b.parts)}
