from .cache import TTLCache

_DB = {
    "c1": {"id": "c1", "name": "Asha", "region": "KA", "tier": "standard"},
    "c2": {"id": "c2", "name": "Ravi", "region": "MH", "tier": "gold"},
    "c3": {"id": "c3", "name": "Mei", "region": "EXPORT", "tier": "standard"},
}
_cache = TTLCache(ttl=300)


def get_customer(customer_id: str) -> dict:
    hit = _cache.get(customer_id)
    if hit is not None:
        return hit
    customer = dict(_DB[customer_id])
    _cache.set(customer_id, customer)
    return customer
