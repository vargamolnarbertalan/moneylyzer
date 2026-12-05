"""Backup & restore API (M-15): export, preview, import, restore point and undo over HTTP."""
import unittest

from analyzer import db, secrets_store
from tests import test_server

H = test_server.H


class BackupApiTests(unittest.TestCase):
    # the API fixture, without collecting ApiTests' own tests a second time
    setUp = test_server.ApiTests.setUp
    tearDown = test_server.ApiTests.tearDown
    setup_account = test_server.ApiTests.setup_account

    def seed(self):
        with db.connect() as conn:
            conn.execute("INSERT INTO instruments(instrument_id, name, asset_type, currency) VALUES ('SEC0', 'Sec', 'etf', 'EUR')")
            conn.execute("INSERT INTO lots(instrument_id, buy_date, quantity, unit_price) VALUES ('SEC0', '2026-10-01', 3, 12)")
        secrets_store.put("provider:x", "sk-test-key-123456789")

    def export(self, **body):
        return self.client.post("/api/backup/export", json=body, headers=H)

    def upload(self, path, file, **form):
        return self.client.post(path, files={"file": ("b.moneylyzer", file, "application/octet-stream")}, data=form, headers=H)

    def test_every_endpoint_needs_a_session_and_the_csrf_header(self):
        for method, path in (("post", "/api/backup/export"), ("post", "/api/backup/preview"), ("post", "/api/backup/import"),
                             ("get", "/api/backup/restore-point"), ("post", "/api/backup/undo")):
            with self.subTest(path=path):
                self.assertEqual(getattr(self.client, method)(path, headers=H).status_code, 401)
        self.setup_account()
        for path in ("/api/backup/export", "/api/backup/import", "/api/backup/undo"):
            with self.subTest(path=path):
                self.assertEqual(self.client.post(path).status_code, 403)

    def test_the_old_sqlite_download_is_gone(self):
        self.setup_account()
        self.assertNotEqual(self.client.get("/api/backup").status_code, 200)

    def test_export_preview_import_round_trip(self):
        self.setup_account()
        self.seed()
        r = self.export(data=True, settings=True, password="long password", account_password="correct horse 1")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertRegex(r.headers["content-disposition"], r'attachment; filename="moneylyzer-\d{4}-\d{2}-\d{2}\.moneylyzer"')
        file = r.content
        needs = self.upload("/api/backup/preview", file).json()
        self.assertEqual(needs, {"needs_password": True})
        wrong = self.upload("/api/backup/preview", file, password="not it at all")
        self.assertEqual(wrong.status_code, 400)
        self.assertIn("password", wrong.json()["detail"])
        preview = self.upload("/api/backup/preview", file, password="long password").json()
        self.assertEqual(preview["counts"]["lots"], 1)
        self.assertTrue(preview["keys_included"])
        with db.connect() as conn:
            conn.execute("DELETE FROM lots")
        done = self.upload("/api/backup/import", file, password="long password", parts="data,settings")
        self.assertEqual(done.status_code, 200, done.text)
        with db.connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM lots").fetchone()[0], 1)
        point = self.client.get("/api/backup/restore-point").json()["point"]
        self.assertEqual(point["parts"], ["data", "settings"])
        self.assertEqual(self.client.post("/api/backup/undo", headers=H).status_code, 200)
        with db.connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM lots").fetchone()[0], 0)
        self.assertIsNone(self.client.get("/api/backup/restore-point").json()["point"])

    def test_api_keys_leave_only_with_the_sign_in_password(self):
        self.setup_account()
        self.seed()
        missing = self.export(data=False, settings=True, password="long password")
        self.assertEqual(missing.status_code, 400)
        self.assertIn("sign-in password", missing.json()["detail"])
        self.assertEqual(self.export(data=False, settings=True, password="long password", account_password="nope").status_code, 403)
        for _ in range(5):
            self.export(data=False, settings=True, password="long password", account_password="nope")
        limited = self.export(data=False, settings=True, password="long password", account_password="correct horse 1")
        self.assertEqual(limited.status_code, 429)  # counted with the sign-in attempts
        # data only, or a plain file, never needs it: no keys can be in those
        self.assertEqual(self.export(data=True, settings=False, password="long password").status_code, 200)
        self.assertEqual(self.export(data=False, settings=True).status_code, 200)

    def test_bad_requests_get_readable_400s(self):
        self.setup_account()
        self.seed()
        self.assertEqual(self.export(data=False, settings=False).status_code, 400)
        self.assertEqual(self.export(data=True, settings=False, password="short").status_code, 400)
        r = self.upload("/api/backup/preview", b"not a backup")
        self.assertEqual(r.status_code, 400)
        self.assertIn("not a Moneylyzer backup", r.json()["detail"])
        plain = self.export(data=True, settings=False).content
        self.assertEqual(self.upload("/api/backup/import", plain, parts="settings").status_code, 400)
        self.assertEqual(self.upload("/api/backup/import", plain, parts="nonsense").status_code, 400)
        self.assertEqual(self.client.post("/api/backup/undo", headers=H).status_code, 400)


if __name__ == "__main__":
    unittest.main()
