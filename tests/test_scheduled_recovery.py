"""Exercise the Redis poller with offline PostgREST and worker boundaries."""

import importlib.util
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch


class ScheduledRecovery(TestCase):
    def test_worker_loss_requires_review_and_rejects_late_output(self):
        path = Path(__file__).resolve().parents[1] / "python-backend" / "task_poller.py"
        spec = importlib.util.spec_from_file_location("scheduled_poller", path)
        module = importlib.util.module_from_spec(spec)
        db = Mock()
        with patch.dict(sys.modules, redis=Mock(), config=Mock(),
                        supabase_client=SimpleNamespace(supabase_client=db)):
            spec.loader.exec_module(module)
        if not hasattr(module.TaskPoller, "_dispatch_task"):
            self.skipTest("Postgres scheduler uses its own database tests")
        poller = module.TaskPoller()
        query = db.table.return_value
        query.select.return_value = query.update.return_value = query.eq.return_value = query
        query.not_.is_.return_value = query
        task = dict(id="task", user_id="owner", status="pending", metadata={"repeat": "daily"})
        query.execute.return_value.data = [task]
        with patch.object(module.threading, "Thread"):
            poller._dispatch_task(task)
        claim = query.update.call_args.args[0]
        run = claim["metadata"]["scheduled_run"]
        self.assertEqual(claim["status"], "in_progress")
        self.assertEqual(poller.redis_client.set.call_args.args[0], f"tasks:run:{run}")
        task.update(claim)
        query.reset_mock()
        poller.redis_client.exists.return_value = True
        poller._recover_interrupted()
        query.update.assert_not_called()
        poller.redis_client.exists.return_value = False
        poller._recover_interrupted()
        query.update.assert_called_once_with({
            "status": "cancelled", "metadata": {"repeat": "daily", "interrupted": True}
        })
        query.eq.assert_any_call("metadata->>scheduled_run", run)
        query.reset_mock()
        query.execute.return_value.data = []
        poller._finish(task, run, "stale")
        query.eq.assert_any_call("status", "in_progress")
        query.eq.assert_any_call("metadata->>scheduled_run", run)
