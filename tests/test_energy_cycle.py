import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from threading import Event
from queue import Empty
import json
from src import energy_cycle as c


class TestCycle(unittest.TestCase):
    def test_collection(self):
        reader = Mock()
        reader.read_snapshot.side_effect = [Empty(), Empty(), Empty(), Mock()]
        release = Event()
        started = Event()
        def blocked(*args):
            started.set()
            release.wait(5)
            return {"missing":[]}
        with tempfile.TemporaryDirectory() as d, \
             patch.object(c, "read_climate",return_value={"heat_pump_power_w":11}), \
             patch.object(c, "read_jaecoo",return_value={"jaecoo_power_w":9}), \
             patch("src.rhoss.begin_sample",return_value=None) as rhoss, \
             patch.object(c, "archive",side_effect=blocked), \
             patch.object(c, "grid_quality",return_value={"afore_v":225,"grid_hz":50}), \
             patch.object(c, "observe_grid") as tesla, \
             patch.object(c, "snapshot_payload",return_value={"sample_timestamp":"2026-12-14T16:30:00+00:00","source":"afore_solarman_v5","measurements":{"grid_import_w":1200}}):
            out = Path(d)/"last.json"
            args = (reader,out,560,Path(d)/"queue.db")
            c.run_cycle(*args)
            m = json.loads(out.read_text())["measurements"]
            self.assertEqual((m["heat_pump_power_w"],m["jaecoo_power_w"]),(11,9))
            self.assertNotIn("grid_import_w",m)
            tesla.assert_not_called()
            self.assertEqual(reader.read_snapshot.call_count,2)
            c._jobs["afore"].result(1)
            try:
                c.run_cycle(*args)
                self.assertTrue(started.wait(1))
                self.assertFalse(c._jobs["afore"].done())
                self.assertEqual(json.loads(out.read_text())["measurements"]["afore_attempts"],2)
                self.assertEqual(rhoss.call_count,2)
            finally:
                release.set()
                c._jobs["afore"].result(2)
