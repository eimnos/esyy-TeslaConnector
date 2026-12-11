"""Simulate current adjustment against an Afore grid import limit."""

from dataclasses import dataclass
from math import floor, isfinite


@dataclass(frozen=True)
class Decision:
    action: str
    target_amps: int | None = None


class GridChargeLimit:
    def __init__(self, min_amps: int, max_amps: int = 15, limit_w: int = 6000):
        if not 0 < min_amps <= max_amps or limit_w <= 300:
            raise ValueError("Invalid circuit or grid limit")
        self.min_amps = min_amps
        self.max_amps = max_amps
        self.limit_w = limit_w
        self.headroom_since = None
        self.last_grid_at = None

    def observe(self, *, now, grid_at, tesla_at, grid_import_w, grid_export_w,
                current_amps, voltage, phases, home_connected, charging):
        """Return a proposal only. The caller must pass confirmed, measured values."""
        if self.last_grid_at is not None and grid_at <= self.last_grid_at:
            return Decision("hold")
        if self.last_grid_at is not None and grid_at - self.last_grid_at > 18:
            self.headroom_since = None
        self.last_grid_at = grid_at
        valid = all(type(x) in (int, float) and isfinite(x)
                    for x in (grid_import_w, grid_export_w, current_amps, voltage))
        if (home_connected is not True or charging is not True or not valid
                or not 0 <= now - grid_at <= 18 or not 0 <= now - tesla_at <= 90
                or not 0 <= grid_import_w or not 0 <= grid_export_w or grid_import_w * grid_export_w > 0
                or not 0 < current_amps or not 180 <= voltage <= 260 or phases not in (1, 3)):
            self.headroom_since = None
            return Decision("unverified")

        watts_per_amp = voltage * phases
        net_import = grid_import_w - grid_export_w
        room = floor((self.limit_w - 300 - net_import) / watts_per_amp + current_amps)
        target = min(room, self.max_amps)
        if net_import > self.limit_w or current_amps > self.max_amps:
            self.headroom_since = None
            return Decision("pause_needed") if target < self.min_amps else Decision("reduce", target)

        if target <= current_amps or net_import > self.limit_w - 500:
            self.headroom_since = None
            return Decision("hold")
        if self.headroom_since is None:
            self.headroom_since = grid_at
        if grid_at - self.headroom_since >= 60:
            self.headroom_since = None
            return Decision("increase", min(floor(current_amps) + 1, target))
        return Decision("hold")
