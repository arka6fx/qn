import time

LOG: list[dict] = []


def record(action: str, **details) -> None:
    LOG.append({"at": time.time(), "action": action, **details})
