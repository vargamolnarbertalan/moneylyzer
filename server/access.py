"""Cloudflare Access at the origin: serve only requests that carry a valid Access token.

Cloudflare Access puts a signed JWT in the `Cf-Access-Jwt-Assertion` header of every request it lets
through. Checking it here means a request that reaches the server some other way (a published port, the
VPS's own IP address, a misrouted tunnel) is refused, instead of landing on the login page with Access
skipped. Cloudflare's guidance, checked 2026-12-04:
https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
RS256 signature against the team's keys at <team>/cdn-cgi/access/certs; `iss` is the team domain, `aud`
contains the application's AUD tag, `exp` in the future, `nbf` not in the future.

Off unless both LIA_CF_ACCESS_TEAM_DOMAIN and LIA_CF_ACCESS_AUD are set; one without the other refuses
to start, so a typo can't quietly leave the origin open. Verified with `cryptography` (already a
dependency), not a JWT library: only the one algorithm Access uses is accepted.
"""
from __future__ import annotations

import base64
import binascii
import json
import logging
import re
import threading
import time
import urllib.request
from dataclasses import dataclass
from typing import Callable, Mapping

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa

log = logging.getLogger("lia.access")

HEADER = "cf-access-jwt-assertion"
MAX_TOKEN_CHARS = 8192          # Access tokens are about 1 KB; anything far larger is not one
LEEWAY_SECONDS = 30             # clock skew between this server and Cloudflare
KEYS_MAX_AGE = 3600             # Cloudflare rotates its signing keys; re-read them hourly
UNKNOWN_KID_REFETCH_GAP = 60    # a token signed with a key we don't have: re-read, at most once a minute
OUTAGE_RETRY_GAP = 10           # no keys at all: don't re-ask Cloudflare on every request
MAX_CERTS_BYTES = 1024 * 1024

_HOST_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$")
_AUD_RE = re.compile(r"^[A-Za-z0-9_-]{16,256}$")


class AccessError(Exception):
    """The request has no valid Access token (403)."""


class KeysUnavailable(Exception):
    """Cloudflare's signing keys could not be read and none are known (503)."""


@dataclass(frozen=True)
class AccessConfig:
    issuer: str   # https://<team>.cloudflareaccess.com
    aud: str      # the application's AUD tag

    @property
    def certs_url(self) -> str:
        return self.issuer + "/cdn-cgi/access/certs"


def config_from_env(env: Mapping[str, str]) -> AccessConfig | None:
    team = (env.get("LIA_CF_ACCESS_TEAM_DOMAIN") or "").strip()
    aud = (env.get("LIA_CF_ACCESS_AUD") or "").strip()
    if not team and not aud:
        return None
    if not team or not aud:
        raise RuntimeError("Cloudflare Access needs both LIA_CF_ACCESS_TEAM_DOMAIN and LIA_CF_ACCESS_AUD (or neither).")
    host = team.lower().removeprefix("https://").rstrip("/")
    if "." not in host and _HOST_RE.match(host + ".x"):
        host += ".cloudflareaccess.com"  # just the team name
    if not _HOST_RE.match(host):
        raise RuntimeError("LIA_CF_ACCESS_TEAM_DOMAIN must be your team domain, e.g. myteam.cloudflareaccess.com.")
    if not _AUD_RE.match(aud):
        raise RuntimeError("LIA_CF_ACCESS_AUD must be the application's Audience (AUD) tag.")
    return AccessConfig(issuer="https://" + host, aud=aud)


def _b64url(part: str) -> bytes:
    try:
        return base64.b64decode(part.translate(str.maketrans("-_", "+/")) + "=" * (-len(part) % 4), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise AccessError("malformed token") from exc


def _json_part(part: str) -> dict:
    try:
        value = json.loads(_b64url(part))
    except (ValueError, UnicodeDecodeError, RecursionError) as exc:  # [[[[... nested past the parser's limit
        raise AccessError("malformed token") from exc
    if not isinstance(value, dict):
        raise AccessError("malformed token")
    return value


def _split(token: str) -> tuple[str, str, str]:
    if not token or len(token) > MAX_TOKEN_CHARS:
        raise AccessError("missing or oversized token")
    parts = token.split(".")
    if len(parts) != 3:
        raise AccessError("malformed token")
    return parts[0], parts[1], parts[2]


def token_kid(token: str) -> str:
    """The key id from a token's header (not yet verified), after the algorithm check."""
    header = _json_part(_split(token)[0])
    if header.get("alg") != "RS256":
        raise AccessError("unexpected algorithm")
    kid = header.get("kid")
    if not isinstance(kid, str) or not kid:
        raise AccessError("token without a key id")
    return kid


def parse_keys(certs: object) -> dict[str, rsa.RSAPublicKey]:
    """{kid: public key} from the certs endpoint's JWK set; entries that aren't RS256 signing keys are skipped."""
    keys: dict[str, rsa.RSAPublicKey] = {}
    for jwk in (certs.get("keys") if isinstance(certs, dict) else None) or []:
        if not isinstance(jwk, dict) or jwk.get("kty") != "RSA" or jwk.get("alg", "RS256") != "RS256":
            continue
        try:
            n = int.from_bytes(base64.urlsafe_b64decode(jwk["n"] + "=" * (-len(jwk["n"]) % 4)), "big")
            e = int.from_bytes(base64.urlsafe_b64decode(jwk["e"] + "=" * (-len(jwk["e"]) % 4)), "big")
            keys[str(jwk["kid"])] = rsa.RSAPublicNumbers(e, n).public_key()
        except (KeyError, TypeError, ValueError, binascii.Error):
            continue
    return keys


def verify(token: str, keys: Mapping[str, rsa.RSAPublicKey], cfg: AccessConfig, now: float) -> dict:
    """The token's claims if Cloudflare Access signed it for this application and it is current; else AccessError."""
    head, body, sig = _split(token)
    key = keys.get(token_kid(token))
    if key is None:
        raise AccessError("unknown signing key")
    try:
        key.verify(_b64url(sig), f"{head}.{body}".encode("ascii"), padding.PKCS1v15(), hashes.SHA256())
    except (InvalidSignature, UnicodeEncodeError) as exc:
        raise AccessError("bad signature") from exc
    claims = _json_part(body)
    if claims.get("iss") != cfg.issuer:
        raise AccessError("issued by another team")
    aud = claims.get("aud")
    auds = [aud] if isinstance(aud, str) else aud if isinstance(aud, list) else []
    if cfg.aud not in auds:
        raise AccessError("issued for another application")
    exp, nbf = claims.get("exp"), claims.get("nbf")
    if not isinstance(exp, (int, float)) or isinstance(exp, bool) or now > exp + LEEWAY_SECONDS:
        raise AccessError("expired")
    if nbf is not None and (not isinstance(nbf, (int, float)) or now < nbf - LEEWAY_SECONDS):
        raise AccessError("not valid yet")
    return claims


def _fetch_certs(url: str) -> object:
    request = urllib.request.Request(url, headers={"User-Agent": "moneylyzer", "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.loads(response.read(MAX_CERTS_BYTES + 1)[:MAX_CERTS_BYTES])


class KeyCache:
    """The team's signing keys: read once, re-read hourly or when a token names a key we lack (rate-limited).
    A failed re-read keeps the keys we have."""

    def __init__(self, cfg: AccessConfig, fetch: Callable[[str], object] = _fetch_certs,
                 run_later: Callable[[Callable[[], None]], None] | None = None) -> None:
        self._cfg, self._fetch = cfg, fetch
        # an hourly re-read runs beside the request that noticed it (tests pass a synchronous runner)
        self._run_later = run_later or (lambda job: threading.Thread(target=job, daemon=True).start())
        self._lock = threading.Lock()           # guards the fields below; never held across the network
        self._fetch_lock = threading.Lock()     # one read of the certs endpoint at a time
        self._keys: dict[str, rsa.RSAPublicKey] = {}
        self._fetched_at = float("-inf")        # last successful read
        self._attempted_at = float("-inf")      # last read attempt, successful or not
        self._miss_refetch_at = float("-inf")   # last re-read for an unknown key id

    def _refresh(self, now: float) -> None:
        with self._fetch_lock:
            try:
                keys = parse_keys(self._fetch(self._cfg.certs_url))
            except Exception as exc:  # network, JSON: keep what we have
                log.warning("could not read Cloudflare Access keys from %s: %s", self._cfg.certs_url, exc)
                return
            if not keys:
                log.warning("Cloudflare Access returned no usable signing keys")
                return
            with self._lock:
                self._keys, self._fetched_at = keys, now

    def _claim_read(self, kid: str, now: float) -> bool:
        """Whether this request should re-read the keys (called with _lock held); marks the attempt."""
        stale = now - self._fetched_at > KEYS_MAX_AGE
        # a failed read is retried after a minute, or after 10 s while there are no keys at all
        retry_gap = UNKNOWN_KID_REFETCH_GAP if self._keys else OUTAGE_RETRY_GAP
        if stale and now - self._attempted_at >= retry_gap:
            self._attempted_at = now
            return True
        if self._keys and kid not in self._keys and now - self._miss_refetch_at >= UNKNOWN_KID_REFETCH_GAP:
            self._attempted_at = self._miss_refetch_at = now
            return True
        return False

    def keys_for(self, kid: str, now: float | None = None) -> dict[str, rsa.RSAPublicKey]:
        now = time.time() if now is None else now
        with self._lock:
            read = self._claim_read(kid, now)
            keys = self._keys
        if read and kid in keys:
            # the hourly re-read: this token's key is known, so nobody waits for Cloudflare
            self._run_later(lambda: self._refresh(now))
        elif read:
            self._refresh(now)  # first keys, or a rotated key: this request needs the answer
            with self._lock:
                keys = self._keys
        elif not keys:
            with self._fetch_lock:  # another request is reading the first keys: wait for it, then look again
                pass
            with self._lock:
                keys = self._keys
        if not keys:
            raise KeysUnavailable("Cloudflare Access signing keys are unavailable")
        return dict(keys)


class Guard:
    """One request's check: the claims, AccessError (403) or KeysUnavailable (503)."""

    def __init__(self, cfg: AccessConfig, cache: KeyCache) -> None:
        self.cfg, self.cache = cfg, cache

    def check(self, token: str | None) -> dict:
        token = token or ""
        kid = token_kid(token)  # refuse malformed tokens before any key lookup
        return verify(token, self.cache.keys_for(kid), self.cfg, time.time())
