from unittest import TestCase
from src.energy_diagnostics import detect


def sample(second, **changes):
    values = dict(climate_power_w=0, afore_v=225, shelly_v=226, grid_hz=50, battery_soc_pct=24, grid_import_w=1200)
    return dict(sample_timestamp=f"2026-12-12T16:24:{second:02d}+00:00", measurements={**values,**changes})


class DiagnosticsTest(TestCase):
    def test_change(self):
        self.assertEqual(detect(sample(0),sample(10,shelly_v=230))["events"],["shelly_v"])
        self.assertIsNone(detect(sample(0),sample(10,shelly_v=229.9)))

    def test_gap(self):
        self.assertEqual(detect(sample(0),sample(30,afore_v=218))["events"],["gap"])

    def test_missing_and_recovery(self):
        a,b = sample(10,shelly_v=None),sample(20,shelly_v=None)
        self.assertEqual(detect(sample(0),a)["events"],["meter"])
        self.assertIsNone(detect(a,b))
        self.assertEqual(detect(b,sample(30))["events"],["meter_end"])

    def test_limits(self):
        a=sample(10,grid_import_w=6500,grid_hz=49)
        self.assertEqual(set(detect(sample(0),a)["events"]),{"import","frequency","grid_hz"})
        self.assertIsNone(detect(a,a))
