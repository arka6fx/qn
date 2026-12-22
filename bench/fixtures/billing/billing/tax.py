from decimal import ROUND_HALF_UP, Decimal

RATES = {"KA": Decimal("0.18"), "MH": Decimal("0.18"), "EXPORT": Decimal("0")}


def tax_cents(amount: int, region: str) -> int:
    rate = RATES.get(region)
    if rate is None:
        raise KeyError(f"no tax rate for {region}")
    return int((Decimal(amount) * rate).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
