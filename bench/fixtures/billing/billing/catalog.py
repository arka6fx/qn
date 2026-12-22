"""The product catalogue. Prices are whole cents."""

PRODUCTS = {
    "TEA-01": "Green tea, 100 g",
    "TEA-02": "Black tea, 250 g",
    "MUG-01": "Stoneware mug",
    "KET-01": "Kettle, 1.2 l",
}

PRICES = {"TEA-01": 450, "TEA-02": 899, "MUG-01": 1200, "KET-01": 3499}


def get_product(sku: str) -> dict:
    if sku not in PRODUCTS:
        raise KeyError(f"unknown sku {sku}")
    return {"sku": sku, "name": PRODUCTS[sku], "price": PRICES[sku]}


def update_price(sku: str, cents: int) -> None:
    global PRICES
    if sku not in PRODUCTS:
        raise KeyError(f"unknown sku {sku}")
    PRICES = {**PRICES, sku: cents}
