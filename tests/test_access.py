"""Cloudflare Access: the origin accepts only requests that carry a valid Access token (server/access.py).

No network: a throwaway RSA key stands in for the team's signing key, and the certs fetch is faked.
"""
import base64
import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from fastapi.testclient import TestClient

from analyzer import db
from server import access, auth, live

TEAM = "https://example-team.cloudflareaccess.com"
AUD = "a" * 64
H = {"X-Requested-With": "lia"}


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def b64json(obj) -> str:
    return b64url(json.dumps(obj).encode("utf-8"))


KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def jwk(key, kid: str) -> dict:
    nums = key.public_key().public_numbers()
    as_bytes = lambda i: i.to_bytes((i.bit_length() + 7) // 8, "big")  # noqa: E731
    return {"kid": kid, "kty": "RSA", "alg": "RS256", "use": "sig", "e": b64url(as_bytes(nums.e)), "n": b64url(as_bytes(nums.n))}


def token(claims: dict | None = None, *, key=KEY, header: dict | None = None, drop: tuple = ()) -> str:
    now = int(time.time())
    body = {"iss": TEAM, "aud": [AUD], "exp": now + 600, "nbf": now - 10, "iat": now - 10, "email": "owner@example.com"}
    body.update(claims or {})
    for k in drop:
        body.pop(k)
    head = header or {"alg": "RS256", "kid": "k1", "typ": "JWT"}
    signing_input = f"{b64json(head)}.{b64json(body)}".encode("ascii")
    sig = key.sign(signing_input, padding.PKCS1v15(), hashes.SHA256())
    return signing_input.decode("ascii") + "." + b64url(sig)


CERTS = {"keys": [jwk(KEY, "k1")]}
CFG = access.AccessConfig(issuer=TEAM, aud=AUD)
NOW = lambda job: job()  # noqa: E731 - run the hourly re-read synchronously


class ConfigTests(unittest.TestCase):
    def test_off_unless_both_settings_are_given(self):
        self.assertIsNone(access.config_from_env({}))

    def test_one_setting_alone_refuses_to_start(self):
        with self.assertRaises(RuntimeError):
            access.config_from_env({"LIA_CF_ACCESS_TEAM_DOMAIN": "example-team.cloudflareaccess.com"})
        with self.assertRaises(RuntimeError):
            access.config_from_env({"LIA_CF_ACCESS_AUD": AUD})

    def test_team_domain_forms_give_one_issuer(self):
        for value in ("example-team.cloudflareaccess.com", "https://example-team.cloudflareaccess.com/", "example-team"):
            cfg = access.config_from_env({"LIA_CF_ACCESS_TEAM_DOMAIN": value, "LIA_CF_ACCESS_AUD": AUD})
            self.assertEqual(cfg.issuer, TEAM)
            self.assertEqual(cfg.certs_url, TEAM + "/cdn-cgi/access/certs")

    def test_a_team_domain_that_is_not_a_plain_host_is_refused(self):
        for value in ("http://example-team.cloudflareaccess.com", "evil.com/x", "a b", ""):
            with self.assertRaises(RuntimeError, msg=value):
                access.config_from_env({"LIA_CF_ACCESS_TEAM_DOMAIN": value, "LIA_CF_ACCESS_AUD": AUD})


class VerifyTests(unittest.TestCase):
    def setUp(self):
        self.keys = access.parse_keys(CERTS)

    def check(self, tok):
        return access.verify(tok, self.keys, CFG, now=time.time())

    def test_a_valid_token_gives_its_claims(self):
        self.assertEqual(self.check(token())["email"], "owner@example.com")

    def test_aud_may_be_a_plain_string(self):
        self.assertEqual(self.check(token({"aud": AUD}))["iss"], TEAM)

    def test_refused_tokens(self):
        now = int(time.time())
        cases = {
            "another app": token({"aud": ["b" * 64]}),
            "another team": token({"iss": "https://evil.cloudflareaccess.com"}),
            "expired": token({"exp": now - 120}),
            "not yet valid": token({"nbf": now + 120}),
            "no exp": token(drop=("exp",)),
            "no aud": token(drop=("aud",)),
            "signed by another key": token(key=OTHER_KEY),
            "unknown kid": token(header={"alg": "RS256", "kid": "k9"}),
            "alg none": token(header={"alg": "none", "kid": "k1"}),
            "alg HS256": token(header={"alg": "HS256", "kid": "k1"}),
            "no kid": token(header={"alg": "RS256"}),
            "two parts": "abc.def",
            "garbage": "not a token",
            "empty": "",
            "oversized": "a" * 20000,
        }
        for name, tok in cases.items():
            with self.subTest(name), self.assertRaises(access.AccessError):
                self.check(tok)

    def test_tampered_payload_is_refused(self):
        head, _, sig = token().split(".")
        forged = b64json({"iss": TEAM, "aud": [AUD], "exp": int(time.time()) + 600, "email": "attacker@example.com"})
        with self.assertRaises(access.AccessError):
            self.check(f"{head}.{forged}.{sig}")

    def test_a_small_clock_skew_is_tolerated(self):
        now = int(time.time())
        self.check(token({"exp": now - 5, "nbf": now + 5}))

    def test_a_header_nested_past_the_parser_limit_is_refused_not_a_crash(self):
        nested = b64url(b"[" * 5000 + b"]" * 5000)
        with self.assertRaises(access.AccessError):
            self.check(f"{nested}.{b64json({})}.{b64url(b'sig')}")


class KeyCacheTests(unittest.TestCase):
    def test_fetches_once_and_refetches_for_a_new_kid_at_most_every_minute(self):
        calls = []

        def fetch(url):
            calls.append(url)
            return CERTS

        cache = access.KeyCache(CFG, fetch=fetch, run_later=NOW)
        self.assertIn("k1", cache.keys_for("k1", now=1000.0))
        self.assertIn("k1", cache.keys_for("k1", now=1001.0))
        self.assertEqual(len(calls), 1)
        cache.keys_for("k9", now=1002.0)  # rotated key: one refetch
        cache.keys_for("k9", now=1003.0)  # still unknown: no hammering
        self.assertEqual(len(calls), 2)
        cache.keys_for("k9", now=1100.0)
        self.assertEqual(len(calls), 3)

    def test_keys_are_refreshed_after_an_hour(self):
        calls = []
        cache = access.KeyCache(CFG, fetch=lambda url: calls.append(url) or CERTS, run_later=NOW)
        cache.keys_for("k1", now=0.0)
        cache.keys_for("k1", now=3601.0)
        self.assertEqual(len(calls), 2)

    def test_a_failed_fetch_keeps_the_known_keys(self):
        state = {"fail": False}

        def fetch(url):
            if state["fail"]:
                raise OSError("down")
            return CERTS

        cache = access.KeyCache(CFG, fetch=fetch, run_later=NOW)
        cache.keys_for("k1", now=0.0)
        state["fail"] = True
        self.assertIn("k1", cache.keys_for("k1", now=4000.0))

    def test_the_hourly_reread_never_makes_a_request_wait(self):
        later, calls = [], []
        cache = access.KeyCache(CFG, fetch=lambda url: calls.append(url) or CERTS, run_later=later.append)
        cache.keys_for("k1", now=0.0)  # the first keys: read right away
        self.assertEqual(len(calls), 1)
        self.assertIn("k1", cache.keys_for("k1", now=3601.0))  # answered from the cache...
        self.assertEqual((len(calls), len(later)), (1, 1))      # ...with the re-read handed off
        cache.keys_for("k1", now=3602.0)
        self.assertEqual(len(later), 1)  # one re-read, not one per request
        later[0]()
        self.assertEqual(len(calls), 2)

    def test_no_keys_at_all_is_an_error(self):
        cache = access.KeyCache(CFG, fetch=lambda url: (_ for _ in ()).throw(OSError("down")))
        with self.assertRaises(access.KeysUnavailable):
            cache.keys_for("k1", now=0.0)


class OriginTests(unittest.TestCase):
    """The whole app behind Access: API, live stream and the built UI."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        from server import main
        self.patches = [
            mock.patch.object(db, "DATA_DIR", d), mock.patch.object(db, "DB_PATH", d / "t.sqlite3"),
            mock.patch.object(auth, "_setup_code", None), mock.patch.object(auth, "_failures", {}),
            mock.patch.object(main, "ACCESS", access.Guard(CFG, access.KeyCache(CFG, fetch=lambda url: CERTS))),
            mock.patch.object(main, "COOKIE_SECURE", True),
            mock.patch.object(live.hub, "run_forever", new=mock.AsyncMock()),
        ]
        for p in self.patches:
            p.start()
        self.client = TestClient(main.app)
        self.client.__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def test_without_a_token_nothing_is_served(self):
        for path in ("/api/meta", "/api/auth/state", "/", "/holdings", "/api/portfolio"):
            r = self.client.get(path)
            self.assertEqual(r.status_code, 403, path)
            self.assertNotIn("set-cookie", r.headers)
        self.assertEqual(self.client.post("/api/auth/login", json={"username": "a", "password": "b"}, headers=H).status_code, 403)

    def test_a_forged_token_is_refused(self):
        r = self.client.get("/api/auth/state", headers={"Cf-Access-Jwt-Assertion": token(key=OTHER_KEY)})
        self.assertEqual(r.status_code, 403)

    def test_health_stays_open_for_the_container_healthcheck(self):
        self.assertEqual(self.client.get("/api/health").json(), {"ok": True})

    def test_with_a_valid_token_the_app_works_and_the_cookie_is_secure(self):
        hdr = {"Cf-Access-Jwt-Assertion": token(), **H}
        self.assertEqual(self.client.get("/api/auth/state", headers=hdr).status_code, 200)
        r = self.client.post("/api/auth/setup", headers=hdr,
                             json={"username": "owner", "password": "correct horse 1", "code": auth._setup_code})
        self.assertEqual(r.status_code, 200, r.text)
        cookie = r.headers["set-cookie"].lower()
        self.assertIn("secure", cookie)
        self.assertIn("max-age=31536000", r.headers.get("strict-transport-security", "").lower())

    def test_rate_limit_counts_the_visitor_cloudflare_names_not_the_tunnel(self):
        hdr = {"Cf-Access-Jwt-Assertion": token(), **H}
        self.client.post("/api/auth/setup", headers=hdr,
                         json={"username": "owner", "password": "correct horse 1", "code": auth._setup_code})
        attacker = {**hdr, "CF-Connecting-IP": "203.0.113.7"}
        for _ in range(5):
            self.assertEqual(self.client.post("/api/auth/login", headers=attacker,
                                              json={"username": "owner", "password": "wrong password!"}).status_code, 401)
        self.assertEqual(self.client.post("/api/auth/login", headers=attacker,
                                          json={"username": "owner", "password": "correct horse 1"}).status_code, 429)
        owner = {**hdr, "CF-Connecting-IP": "198.51.100.4"}
        self.assertEqual(self.client.post("/api/auth/login", headers=owner,
                                          json={"username": "owner", "password": "correct horse 1"}).status_code, 200)

    def test_cert_outage_fails_closed(self):
        from server import main
        down = access.Guard(CFG, access.KeyCache(CFG, fetch=lambda url: (_ for _ in ()).throw(OSError("down"))))
        with mock.patch.object(main, "ACCESS", down):
            self.assertEqual(self.client.get("/api/auth/state", headers={"Cf-Access-Jwt-Assertion": token()}).status_code, 503)


class ClientIpWithoutAccessTests(unittest.TestCase):
    def test_cf_connecting_ip_is_ignored_unless_access_verified_the_request(self):
        req = mock.Mock()
        req.client.host = "172.18.0.1"
        req.headers = {"cf-connecting-ip": "203.0.113.7"}
        req.state = mock.Mock(spec=[])  # nothing verified
        self.assertEqual(auth.client_ip(req), "172.18.0.1")


class SetupCodeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        self.patches = [mock.patch.object(db, "DATA_DIR", d), mock.patch.object(db, "DB_PATH", d / "t.sqlite3"),
                        mock.patch.object(auth, "_setup_code", None), mock.patch.object(auth, "_failures", {})]
        for p in self.patches:
            p.start()
        auth.init()

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def test_setup_code_has_64_bits(self):
        self.assertRegex(auth._setup_code, r"^[0-9A-F]{16}$")

    def test_without_a_known_visitor_wrong_codes_lock_nobody_out(self):
        for _ in range(8):  # behind a proxy everyone shares one address: no lockout, the 64-bit code is the guard
            with self.assertRaises(Exception) as ctx:
                auth.setup("owner", "correct horse 1", "WRONG")
            self.assertEqual(ctx.exception.status_code, 403)
        auth.setup("owner", "correct horse 1", auth._setup_code)
        self.assertEqual(auth.user_count(), 1)

    def test_wrong_setup_codes_are_rate_limited_per_visitor(self):
        for _ in range(5):
            with self.assertRaises(Exception) as ctx:
                auth.setup("owner", "correct horse 1", "WRONG", ip="203.0.113.7")
            self.assertEqual(ctx.exception.status_code, 403)
        with self.assertRaises(Exception) as ctx:
            auth.setup("owner", "correct horse 1", auth._setup_code, ip="203.0.113.7")
        self.assertEqual(ctx.exception.status_code, 429)
        auth.setup("owner", "correct horse 1", auth._setup_code, ip="198.51.100.4")
        self.assertEqual(auth.user_count(), 1)


if __name__ == "__main__":
    unittest.main()
