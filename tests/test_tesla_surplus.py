from src.tesla_surplus import Surplus
from datetime import datetime, timezone


def simulate(amps=10, export=0, purchase=0, battery=0, stopped=False, owned=False, home=True, ceiling=13):
    control = Surplus()
    if owned:
        control.pause = (amps, 995)
    for t in range(1000, 1110, 10):
        def iso(x):
            return datetime.fromtimestamp(x, timezone.utc).isoformat()
        grid = dict(sample_timestamp=iso(t), measurements=dict(grid_import_w=purchase,
                    grid_export_w=export, battery_power_w=battery, pv_power_w=5000))
        c = dict(requested_amps=amps, requested_at=iso(t), observed_at=iso(t), phases=1,
                 charging=not stopped, stopped=stopped, voltage=230, amps=amps)
        car = dict(transport="fleet_telemetry", home_connected=home, valid_until=iso(t+90), grid_control=c)
        action = control.observe(grid,car,ceiling,t)
        if action is not None:
            return action,t-1000


def test_solar():
    assert simulate(purchase=1500)==("stop",20)
    assert simulate(purchase=500)==(7,20)
    assert simulate(export=1500)==(13,60)
    assert simulate(export=1500,ceiling=10) is None
    assert simulate(export=2000,battery=3500)==("stop",20)
    assert simulate(export=3500,stopped=True) is None
    assert simulate(export=3500,stopped=True,owned=True)==("start",90)
    assert simulate(export=3500,stopped=True,owned=True,home=False) is None
    assert simulate(export=3500,battery=2000,stopped=True,owned=True) is None
