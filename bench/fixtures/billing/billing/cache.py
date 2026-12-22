import time


class TTLCache:
    """A small dict cache whose entries expire after ttl seconds."""

    def __init__(self, ttl: float = 60.0, clock=time.monotonic):
        self.ttl, self.clock, self.data = ttl, clock, {}

    def get(self, key, default=None):
        hit = self.data.get(key)
        if hit is None or self.clock() - hit[1] > self.ttl:
            self.data.pop(key, None)
            return default
        return hit[0]

    def set(self, key, value):
        self.data[key] = (value, self.clock())

    def clear(self):
        self.data.clear()
