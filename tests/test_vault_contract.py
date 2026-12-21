"""Contract tests for the bundled Flask/Turso vault. Run with python tests/test_vault_contract.py."""
import io
import sqlite3
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from flask import Flask

backend = Path(__file__).resolve().parents[1] / "python-backend"


@unittest.skipIf((backend / "user_file_vault_api.py").exists(), "Shared backend has its own vault suite")
class VaultContract(unittest.TestCase):
    def setUp(self):
        modules = {name: MagicMock() for name in (
            "utils", "supabase_client", "extensions", "cache_manager", "config", "redis",
            "composio_client", "deploy_platform", "subscription_service", "convex_usage_service",
        )}
        modules["extensions"].limiter.limit.side_effect = lambda *args: lambda view: view
        modules["utils"].get_user_from_token.return_value = (SimpleNamespace(id="owner"), None)
        modules["cache_manager"].CacheManager.get.return_value = None
        with patch.object(sys, "path", [str(backend), *sys.path]), patch.dict(sys.modules, modules):
            import api
            import user_file_vault
        self.api = api
        self.vault = user_file_vault
        app = Flask(__name__)
        app.register_blueprint(api.api_bp)
        self.client = app.test_client()

    def test_upload_formats(self):
        with patch.object(self.api, "upload_user_file_from_base64", return_value={"id": "1"}) as save:
            response = self.client.post("/api/user-files/upload", data={"file": (io.BytesIO(b"abc"), "a.txt")})
            self.assertEqual(response.status_code, 200)
            save.assert_called_once_with(user_id="owner", file_name="a.txt", mime_type="text/plain",
                                         content_base64="YWJj", size_bytes=3, tags=[])
            response = self.client.post("/api/user-files/upload", json={"fileName": "b.txt", "contentBase64": "Yg=="})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(save.call_args.kwargs["content_base64"], "Yg==")
            files = [(io.BytesIO(b"x"), name) for name in ("a", "b")]
            self.assertEqual(self.client.post("/api/user-files/upload", data={"file": files}).status_code, 400)
            self.assertEqual(save.call_count, 2)

    def test_document_filter(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("create table user_file_vault(id, user_id, file_name, mime_type, size_bytes, tags_text, created_at)")
        for index, mime in enumerate(["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                                      "Text/Plain; charset=UTF-8", "image/png", "application/zip", "application/pdf"]):
            db.execute("insert into user_file_vault values(?, ?, ?, ?, 1, '[]', ?)",
                       (index, "other" if index == 5 else "owner", f"item{index}", mime, index))

        db.execute("update user_file_vault set file_name = 'École.txt' where id in (1, 5)")

        def execute(query, params, want_rows):
            cursor = db.execute(query, params)
            return {"cols": [col[0] for col in cursor.description],
                    "rows": [[{"type": "text", "value": str(value)} for value in row] for row in cursor]}

        with patch.multiple(self.vault, _execute_hrana=execute, ensure_user_file_tables=lambda: None,
                            _ensure_vault_state=lambda: {"db_name": "test"}):
            for query, expected in [("document", ["2", "1", "0"]), ("image", ["3"]),
                                    ("document&limit=1", ["2"]), ("document&limit=1&offset=1", ["1"]),
                                    ("all&search=école", ["1"]), ("all&search=e%CC%81COLE", ["1"]),
                                    ("document&search=item0", ["0"])]:
                response = self.client.get("/api/user-files?file_type=" + query)
                self.assertEqual([row["id"] for row in response.json["files"]], expected)


if __name__ == "__main__":
    unittest.main()
