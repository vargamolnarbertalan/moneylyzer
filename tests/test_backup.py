"""Backup & restore (M-15): the export file, its encryption, and the import that replaces data or settings."""
import gzip
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from analyzer import advisor, backup, db, prefs, secrets_store

KEY = "sk-ant-api03-SECRETKEYVALUE-1234567890"


class TempInstance(unittest.TestCase):
    """A fresh data directory with every table the server creates at start-up."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.use(Path(self.tmp.name) / "a")

    def use(self, directory: Path):
        for p in getattr(self, "patches", []):
            p.stop()
        directory.mkdir(parents=True, exist_ok=True)
        self.patches = [mock.patch.object(db, "DATA_DIR", directory),
                        mock.patch.object(db, "DB_PATH", directory / "t.sqlite3")]
        for p in self.patches:
            p.start()
        db.initialize()
        advisor.init_tables()
        prefs.init_tables()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()

    def seed(self):
        if self.rows("instruments", "instrument_id"):
            return  # already seeded in this test
        with db.connect() as conn:
            conn.execute("INSERT INTO instruments(instrument_id, name, asset_type, currency, market_symbol) "
                         "VALUES ('AAPL', 'Apple', 'stock', 'USD', 'AAPL')")
            conn.execute("INSERT INTO lots(lot_id, instrument_id, buy_date, quantity, unit_price, paid_amount, "
                         "paid_currency, side) VALUES (7, 'AAPL', '2024-06-03', 12, 190.5, 2286, 'USD', 'buy')")
            conn.execute("INSERT INTO lots(lot_id, instrument_id, buy_date, quantity, unit_price, side) "
                         "VALUES (8, 'AAPL', '2025-01-03', 2, 240, 'sell')")
            conn.execute("INSERT INTO prices(instrument_id, date, close, currency, source) "
                         "VALUES ('AAPL', '2026-12-04', 255.1, 'USD', 'Yahoo Finance')")
            conn.execute("INSERT INTO fx_usd(currency, date, per_usd, source) VALUES ('HUF', '2026-12-04', 341.1, 'Yahoo')")
            conn.execute("INSERT INTO ai_conversations(id, title, created_at, updated_at, messages) "
                         "VALUES ('c1', 'Rebalance?', '2026-12-01', '2026-12-01', '[]')")
            conn.execute("INSERT INTO app_settings(key, value) VALUES ('base_currency', 'EUR'), ('live_seconds', '30'), "
                         "('disclaimer_accepted', '[]')")
            conn.execute("INSERT INTO ui_prefs(key, value) VALUES ('overview_range', '\"1Y\"')")
            conn.execute("INSERT INTO ai_providers(id, name, kind, model) VALUES ('p1', 'My API', 'anthropic', 'claude-x')")
            conn.execute("INSERT INTO ai_settings(key, value) VALUES ('persona', '\"careful\"')")
        secrets_store.put("provider:p1", KEY)

    def export_from_a(self, **kw):
        self.seed()
        return backup.export_bytes(**kw)

    def move_to_b(self):
        self.use(Path(self.tmp.name) / "b")

    def rows(self, table, order):
        with db.connect() as conn:
            return [dict(r) for r in conn.execute(f"SELECT * FROM {table} ORDER BY {order}")]


def payload(file: bytes) -> dict:
    return json.loads(gzip.decompress(file))


class ExportTests(TempInstance):
    def test_data_only_holds_the_data_tables(self):
        self.seed()
        doc = payload(backup.export_bytes(data=True, settings=False))
        self.assertEqual(doc["format"], "moneylyzer-backup")
        self.assertEqual(doc["version"], backup.VERSION)
        self.assertEqual(doc["parts"], ["data"])
        self.assertEqual(set(doc["tables"]), set(backup.DATA_TABLES))
        self.assertNotIn("secrets", doc)

    def test_settings_leave_out_login_caches_and_the_disclaimer(self):
        self.seed()
        doc = payload(backup.export_bytes(data=False, settings=True))
        self.assertEqual(set(doc["tables"]), set(backup.SETTINGS_TABLES))
        keys = [row[0] for row in doc["tables"]["app_settings"]["rows"]]
        self.assertEqual(sorted(keys), ["base_currency", "live_seconds"])
        both = payload(backup.export_bytes(data=True, settings=True))
        for table in ("app_users", "app_sessions", "benchmark_prices", "news_items"):
            self.assertNotIn(table, both["tables"])

    def test_nothing_ticked_is_refused(self):
        with self.assertRaises(backup.BackupError):
            backup.export_bytes(data=False, settings=False)

    def test_an_unencrypted_file_never_holds_an_api_key(self):
        self.seed()
        file = backup.export_bytes(data=True, settings=True)
        self.assertNotIn(KEY.encode(), gzip.decompress(file))
        self.assertFalse(backup.read(file).keys_included)

    def test_round_trip_gives_the_same_rows(self):
        self.seed()
        parsed = backup.read(backup.export_bytes(data=True, settings=True))
        lots = parsed.tables["lots"]
        self.assertEqual([dict(zip(lots["columns"], r)) for r in lots["rows"]], self.rows("lots", "lot_id"))
        self.assertEqual(parsed.parts, ("data", "settings"))
        self.assertFalse(parsed.encrypted)


class ReadRefusalTests(TempInstance):
    def doc(self, **changes):
        self.seed()
        doc = payload(backup.export_bytes(data=True, settings=False))
        doc.update(changes)
        return doc

    def refused(self, file: bytes, words: str):
        with self.assertRaises(backup.BackupError) as ctx:
            backup.read(file)
        self.assertIn(words, str(ctx.exception))

    def test_not_a_backup(self):
        self.refused(b"hello", "not a Moneylyzer backup")
        self.refused(gzip.compress(b"[1, 2]"), "not a Moneylyzer backup")
        self.refused(gzip.compress(json.dumps({"format": "other"}).encode()), "not a Moneylyzer backup")

    def test_newer_version(self):
        self.refused(gzip.compress(json.dumps(self.doc(version=backup.VERSION + 1)).encode()), "newer version")

    def test_unknown_table_or_column(self):
        doc = self.doc()
        doc["tables"]["app_users"] = {"columns": ["username"], "rows": [["x"]]}
        self.refused(gzip.compress(json.dumps(doc).encode()), "app_users")
        doc = self.doc()
        doc["tables"]["lots"]["columns"][0] = "evil"
        self.refused(gzip.compress(json.dumps(doc).encode()), "evil")

    def test_a_table_outside_its_parts(self):
        doc = self.doc()
        doc["tables"]["ui_prefs"] = {"columns": ["key", "value"], "rows": []}
        self.refused(gzip.compress(json.dumps(doc).encode()), "ui_prefs")

    def test_ragged_rows_and_nested_values(self):
        doc = self.doc()
        doc["tables"]["lots"]["rows"][0] = [1]
        self.refused(gzip.compress(json.dumps(doc).encode()), "lots")
        doc = self.doc()
        doc["tables"]["fx_usd"]["rows"][0][2] = {"x": 1}
        self.refused(gzip.compress(json.dumps(doc).encode()), "fx_usd")

    def test_decompressed_size_is_capped(self):
        with mock.patch.object(backup, "MAX_PAYLOAD_BYTES", 1000):
            self.refused(gzip.compress(b" " * 5000), "too large")


class EncryptionTests(TempInstance):
    def test_encrypted_file_holds_keys_and_reads_back_with_the_password(self):
        self.seed()
        file = backup.export_bytes(data=True, settings=True, password="correct horse")
        self.assertNotIn(KEY.encode(), file)
        self.assertTrue(backup.is_encrypted(file))
        parsed = backup.read(file, "correct horse")
        self.assertTrue(parsed.encrypted)
        self.assertTrue(parsed.keys_included)
        self.assertEqual(parsed.secrets, {"provider:p1": KEY})

    def test_data_only_encrypted_has_no_keys(self):
        self.seed()
        parsed = backup.read(backup.export_bytes(data=True, settings=False, password="pw-long-enough"), "pw-long-enough")
        self.assertFalse(parsed.keys_included)

    def test_wrong_or_missing_password(self):
        self.seed()
        file = backup.export_bytes(data=True, settings=False, password="right password")
        with self.assertRaises(backup.PasswordNeeded):
            backup.read(file)
        with self.assertRaises(backup.BackupError) as ctx:
            backup.read(file, "wrong password")
        self.assertIn("password", str(ctx.exception))

    def test_tampered_header_or_ciphertext(self):
        self.seed()
        file = backup.export_bytes(data=True, settings=False, password="right password")
        envelope = json.loads(file)
        for field, value in (("created_at", "2000-01-01T00:00:00Z"), ("ciphertext", envelope["ciphertext"][:-8] + "AAAAAAA=")):
            with self.subTest(field=field):
                bad = json.dumps({**envelope, field: value}).encode()
                with self.assertRaises(backup.BackupError):
                    backup.read(bad, "right password")

    def test_hostile_kdf_parameters_are_refused_before_deriving(self):
        self.seed()
        envelope = json.loads(backup.export_bytes(data=True, settings=False, password="right password"))
        bad = json.dumps({**envelope, "n": 2 ** 24}).encode()
        with self.assertRaises(backup.BackupError):
            backup.read(bad, "right password")

    def test_short_password_is_refused(self):
        with self.assertRaises(backup.BackupError):
            backup.export_bytes(data=True, settings=False, password="short")



class ImportTests(TempInstance):
    def test_everything_moves_to_an_empty_instance(self):
        file = self.export_from_a(data=True, settings=True, password="move it now")
        a_lots, a_prefs = self.rows("lots", "lot_id"), self.rows("ui_prefs", "key")
        self.move_to_b()
        result = backup.import_bytes(file, "move it now", ["data", "settings"])
        self.assertEqual(result["parts"], ["data", "settings"])
        self.assertEqual(self.rows("lots", "lot_id"), a_lots)
        self.assertEqual(self.rows("ui_prefs", "key"), a_prefs)
        self.assertEqual(db.base_currency(), "EUR")
        self.assertEqual(secrets_store.get("provider:p1"), KEY)
        self.assertEqual(len(self.rows("ai_conversations", "id")), 1)

    def test_export_import_export_gives_the_same_file(self):
        first = self.export_from_a(data=True, settings=True)
        self.move_to_b()
        backup.import_bytes(first, None, ["data", "settings"])
        a, b = payload(first), payload(backup.export_bytes(data=True, settings=True))
        a.pop("created_at"), b.pop("created_at")
        self.assertEqual(a, b)

    def test_only_the_ticked_part_is_replaced(self):
        file = self.export_from_a(data=True, settings=True)
        self.move_to_b()
        db.set_setting("base_currency", "USD")
        backup.import_bytes(file, None, ["data"])
        self.assertEqual(db.base_currency(), "USD")  # settings untouched
        self.assertEqual(len(self.rows("lots", "lot_id")), 2)

    def test_settings_from_a_plain_file_keep_the_stored_keys(self):
        file = self.export_from_a(data=False, settings=True)
        self.move_to_b()
        secrets_store.put("provider:p1", "sk-b-own-key-000000")
        backup.import_bytes(file, None, ["settings"])
        self.assertEqual(secrets_store.get("provider:p1"), "sk-b-own-key-000000")
        self.assertEqual(self.rows("ai_providers", "id")[-1]["id"], "p1")

    def test_settings_from_an_encrypted_file_without_keys_keep_the_stored_keys(self):
        self.seed()
        secrets_store.replace_all({})
        file = backup.export_bytes(data=False, settings=True, password="no keys here")
        self.move_to_b()
        secrets_store.put("provider:p1", "sk-b-own-key-000000")
        backup.import_bytes(file, "no keys here", ["settings"])
        self.assertEqual(secrets_store.get("provider:p1"), "sk-b-own-key-000000")

    def test_the_disclaimer_acceptance_stays_with_the_instance(self):
        file = self.export_from_a(data=False, settings=True)
        self.move_to_b()
        db.set_setting("disclaimer_accepted", '[{"version": "b"}]')
        backup.import_bytes(file, None, ["settings"])
        self.assertEqual(db.get_setting("disclaimer_accepted"), '[{"version": "b"}]')

    def test_a_part_the_file_lacks_is_refused(self):
        file = self.export_from_a(data=True, settings=False)
        with self.assertRaises(backup.BackupError):
            backup.import_bytes(file, None, ["settings"])
        with self.assertRaises(backup.BackupError):
            backup.import_bytes(file, None, [])

    def broken(self, change):
        file = self.export_from_a(data=True, settings=False)
        doc = payload(file)
        change(doc["tables"])
        self.move_to_b()
        with db.connect() as conn:
            conn.execute("INSERT INTO instruments(instrument_id, name, asset_type) VALUES ('KEEP', 'Kept', 'etf')")
        before = self.rows("instruments", "instrument_id")
        with self.assertRaises(backup.BackupError) as ctx:
            backup.import_bytes(gzip.compress(json.dumps(doc).encode()), None, ["data"])
        self.assertEqual(self.rows("instruments", "instrument_id"), before)
        self.assertIsNone(backup.restore_point())
        return str(ctx.exception)

    def test_a_sale_larger_than_the_units_held_changes_nothing(self):
        def oversell(t):
            lots = t["lots"]
            lots["rows"][1][lots["columns"].index("quantity")] = 50
        self.assertIn("held", self.broken(oversell))

    def test_a_lot_for_an_unknown_holding_changes_nothing(self):
        def orphan(t):
            lots = t["lots"]
            lots["rows"][0][lots["columns"].index("instrument_id")] = "NOPE"
        self.broken(orphan)

    def test_a_value_the_schema_refuses_changes_nothing(self):
        def negative(t):
            lots = t["lots"]
            lots["rows"][0][lots["columns"].index("quantity")] = -1
        self.broken(negative)

    def test_an_older_file_without_a_column_takes_its_default(self):
        file = self.export_from_a(data=True, settings=False)
        doc = payload(file)
        lots = doc["tables"]["lots"]
        at = lots["columns"].index("side")
        lots["columns"].pop(at)
        lots["rows"] = [r[:at] + r[at + 1:] for r in lots["rows"] if r[at] == "buy"]
        self.move_to_b()
        backup.import_bytes(gzip.compress(json.dumps(doc).encode()), None, ["data"])
        self.assertEqual([r["side"] for r in self.rows("lots", "lot_id")], ["buy"])


class RestorePointTests(TempInstance):
    def test_undo_brings_back_the_state_before_the_import(self):
        file = self.export_from_a(data=True, settings=True, password="move it now")
        self.move_to_b()
        with db.connect() as conn:
            conn.execute("INSERT INTO instruments(instrument_id, name, asset_type) VALUES ('MINE', 'Mine', 'etf')")
        db.set_setting("base_currency", "USD")
        secrets_store.put("provider:old", "sk-old-key-1234567")
        before = {t: self.rows(t, "rowid") for t in backup.DATA_TABLES + backup.SETTINGS_TABLES}
        backup.import_bytes(file, "move it now", ["data", "settings"])
        point = backup.restore_point()
        self.assertEqual(point["parts"], ["data", "settings"])
        backup.undo()
        self.assertEqual({t: self.rows(t, "rowid") for t in before}, before)
        self.assertEqual(secrets_store.all_items(), {"provider:old": "sk-old-key-1234567"})
        self.assertIsNone(backup.restore_point())

    def test_only_the_newest_restore_points_are_kept(self):
        file = self.export_from_a(data=True, settings=False)
        for _ in range(backup.RESTORE_POINTS_KEPT + 2):
            backup.import_bytes(file, None, ["data"])
        files = list((db.DATA_DIR / "restore-points").glob("*.moneylyzer"))
        self.assertEqual(len(files), backup.RESTORE_POINTS_KEPT)

    def test_undo_without_a_restore_point(self):
        with self.assertRaises(backup.BackupError):
            backup.undo()


if __name__ == "__main__":
    unittest.main()
