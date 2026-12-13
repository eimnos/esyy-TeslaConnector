from unittest import TestCase
from src.shelly_climate import metrics


class MeterTest(TestCase):
    def test_channels(self):
        data={"em1:0":{"id":0,"act_power":910.8},"em1:1":{"id":1,"act_power":3.8},
              "em1data:0":{"id":0,"total_act_energy":113.61},
              "em1data:1":{"id":1,"total_act_energy":0.34}}
        self.assertEqual(metrics(data),{"heat_pump_power_w":910.8,"air_conditioner_power_w":3.8,
                        "climate_power_w":914.6,"heat_pump_total_wh":113.61,
                        "air_conditioner_total_wh":0.34,"climate_total_wh":113.95})

    def test_zero_and_invalid(self):
        for power in (0,None,-10,float("nan")):
            data={"em1:0":{"id":0,"act_power":100},"em1:1":{"id":1,"act_power":power}}
            self.assertEqual(metrics(data).get("climate_power_w"),100 if power==0 else None)
