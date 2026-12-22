from .catalog import get_product
from .customers import get_customer
from .discounts import discount_cents
from .pricing import line_total, unit_price
from .tax import tax_cents


def build_invoice(customer_id: str, lines: list[tuple[str, int]]) -> dict:
    customer = get_customer(customer_id)
    items = []
    for sku, qty in lines:
        product = get_product(sku)
        items.append({"sku": sku, "name": product["name"], "qty": qty, "unit": unit_price(sku), "total": line_total(sku, qty)})
    subtotal = sum(i["total"] for i in items)
    discount = discount_cents(subtotal, customer["tier"])
    taxable = subtotal - discount
    tax = tax_cents(taxable, customer["region"])
    return {"customer": customer["id"], "items": items, "subtotal": subtotal, "discount": discount, "tax": tax, "total": taxable + tax}
