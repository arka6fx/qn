"""Discounts: gold customers get 10% off; any order of 10,000 cents or more gets a further 5% off."""

TIER_RATE = {"standard": 0, "gold": 10}


def discount_cents(subtotal: int, tier: str) -> int:
    rate = TIER_RATE.get(tier, 0)
    after_tier = subtotal - subtotal * rate // 100
    bulk = after_tier * 5 // 100 if subtotal >= 10_000 else 0
    return subtotal - after_tier + bulk
