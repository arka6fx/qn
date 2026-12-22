from collections import defaultdict


def totals_by_customer(invoices: list[dict]) -> dict[str, int]:
    out: dict[str, int] = defaultdict(int)
    for inv in invoices:
        out[inv["customer"]] += inv["total"]
    return dict(out)


def best_sellers(invoices: list[dict], n: int = 3) -> list[tuple[str, int]]:
    qty: dict[str, int] = defaultdict(int)
    for inv in invoices:
        for item in inv["items"]:
            qty[item["sku"]] += item["qty"]
    return sorted(qty.items(), key=lambda kv: (-kv[1], kv[0]))[:n]
