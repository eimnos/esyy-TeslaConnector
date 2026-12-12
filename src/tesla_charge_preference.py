"""Track the driver's current limit separately from controller commands."""
from dataclasses import dataclass


@dataclass
class ChargePreference:
    ceiling: int | None = None
    requested: int | None = None
    pending: int | None = None

    def observe(self, requested: int) -> None:
        if self.requested is None:
            self.ceiling = min(requested, 15)
        elif self.pending is not None and requested == self.pending:
            self.pending = None
        elif requested != self.requested:
            self.ceiling = min(requested, 15)
            self.pending = None
        self.requested = requested

    def bound(self, action, amps):
        if self.ceiling is None or self.pending is not None:
            return "hold", None
        if action not in ("increase", "reduce"):
            return action, amps
        target = min(amps, self.ceiling)
        if target < 5 or (action == "increase" and target <= self.requested):
            return "hold", None
        if action == "reduce" and target >= self.requested:
            return "hold", None
        return action, target
