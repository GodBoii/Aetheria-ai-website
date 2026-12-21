"""Reporting availability tests with no external credentials or network calls."""

import importlib.util
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch


class UsageReporting(TestCase):
    def setUp(self):
        service = self.service = Mock()
        service.is_enabled.return_value = True
        service.get_daily_usage_for_user.side_effect = TimeoutError
        service.get_usage_events_for_user.side_effect = TimeoutError
        service.get_window_usage.side_effect = TimeoutError
        path = Path(__file__).resolve().parents[1] / "python-backend" / "subscription_service.py"
        spec = importlib.util.spec_from_file_location("usage_reporting", path)
        reporting = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, config=Mock(), supabase_client=Mock(),
                        convex_usage_service=SimpleNamespace(get_convex_usage_service=lambda: service)):
            spec.loader.exec_module(reporting)
        self.read = lambda: reporting.get_daily_usage_for_user("test-user", limit=7)

    def test_outage_is_not_an_empty_week(self):
        with self.assertRaises(RuntimeError):
            self.read()
        self.assertEqual(self.service.get_window_usage.call_count, 7)

    def test_disabled_or_missing_client_is_unavailable(self):
        self.service.is_enabled.return_value = False
        with self.assertRaises(RuntimeError):
            self.read()
        self.service.is_enabled.return_value = True
        for method in (self.service.get_daily_usage_for_user, self.service.get_usage_events_for_user,
                       self.service.get_window_usage):
            method.side_effect = None
            method.return_value = None
        with self.assertRaises(RuntimeError):
            self.read()

    def test_empty_primary_is_valid_even_if_fallbacks_fail(self):
        self.service.get_daily_usage_for_user.side_effect = [[]]
        self.assertEqual(self.read(), [])

    def test_events_can_recover_a_failed_primary(self):
        self.service.get_usage_events_for_user.side_effect = [[{"day_key": "2026-12-20", "total_tokens": 12}]]
        self.assertEqual(self.read()[0]["total_tokens"], 12)
        self.service.get_window_usage.assert_not_called()

    def test_windows_can_recover_both_empty_and_nonempty_weeks(self):
        zero = {"total_tokens": 0}
        self.service.get_window_usage.side_effect = [zero] * 13 + [{"total_tokens": 9}]
        self.assertEqual(self.read(), [])
        self.assertEqual(self.read()[0]["total_tokens"], 9)

    def test_partial_windows_cannot_establish_an_empty_week(self):
        self.service.get_window_usage.side_effect = [{"total_tokens": 0}] * 6 + [TimeoutError]
        with self.assertRaises(RuntimeError):
            self.read()
