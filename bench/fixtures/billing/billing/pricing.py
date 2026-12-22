from functools import lru_cache

from .catalog import PRICES


@lru_cache(maxsize=1024)
def unit_price(sku: str) -> int:
    """List price of one unit, in cents."""
    return PRICES[sku]


def line_total(sku: str, qty: int) -> int:
    if qty <= 0:
        raise ValueError("quantity must be positive")
    return unit_price(sku) * qty
