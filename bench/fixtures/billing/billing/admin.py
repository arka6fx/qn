from . import audit, catalog


def set_price(sku: str, cents: int) -> None:
    """Change a product's list price. Applies to invoices built from now on."""
    if not isinstance(cents, int) or cents <= 0:
        raise ValueError("price must be a positive whole number of cents")
    old = catalog.get_product(sku)["price"]
    catalog.update_price(sku, cents)
    audit.record("set_price", sku=sku, old=old, new=cents)
