"""One-phase portable charger. Only resume a stop acknowledged in this process."""
from datetime import datetime
import math


def stamp(t):
    dt = datetime.fromisoformat(t)
    if not dt.tzinfo:
        raise ValueError("Missing timezone")
    return dt.timestamp()


class Surplus:
    def __init__(self):
        self.pause = None
        self.candidate = None
        self.last = 0
        self.sent = 0
        self.started = 0

    def observe(self, grid, car, ceiling, now):
        c = car.get("grid_control") or {}
        request = c.get("requested_amps")
        if (car.get("transport") != "fleet_telemetry" or car.get("home_connected") is not True
                or type(request) is not int or not 5 <= request <= 15
                or type(ceiling) is not int or not request <= ceiling <= 15
                or not car.get("valid_until") or stamp(car["valid_until"]) <= now
                or not 0 <= now-stamp(c["requested_at"]) <= 90
                or not 0 <= now-stamp(c["observed_at"]) <= 75):
            self.__init__()
            return
        if self.pause and (request != self.pause[0] or now-self.pause[1] > 43200):
            self.pause = None
        ts = stamp(grid["sample_timestamp"])
        if not 0 <= now-ts <= 18 or ts <= self.last:
            self.candidate = None
            return
        if ts-self.last > 22:
            self.candidate = None
        self.last = ts
        m = grid["measurements"]
        imp, exp, bat, pv = (m[k] for k in ("grid_import_w","grid_export_w","battery_power_w","pv_power_w"))
        if not all(type(v) in (float,int) and math.isfinite(v) for v in (imp, exp, bat, pv)) or min(imp,exp,pv)<0:
            self.candidate = None
            return
        margin = exp-imp-max(0,bat)-180
        if c.get("charging") is True:
            if self.pause and stamp(c["observed_at"]) > self.pause[1]:
                self.pause = None
            amps, volts = c["amps"], c["voltage"]
            if c["phases"] != 1 or not 200 <= volts <= 253 or abs(amps-request) > .75:
                self.candidate = None
                return
            target = min(ceiling, math.floor(min(pv, margin+amps*volts)/volts))
            action = "stop" if target < 5 else target if target != request else None
            delay = 20 if target < request else 60
        elif (c.get("stopped") is True and self.pause and stamp(c["observed_at"]) > self.pause[1]
              and min(pv,margin) >= 253*request):
            action, delay = "start", 90
        else:
            self.candidate = None
            return
        if action is None:
            self.candidate = None
            return
        if self.candidate != action:
            self.candidate, self.started = action, ts
        if ts-self.started >= delay and now-self.sent >= 30:
            self.sent = now
            self.candidate = None
            return action
