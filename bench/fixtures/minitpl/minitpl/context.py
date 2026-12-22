from .errors import TemplateError

MISSING = object()


class Context:
    """Nested scopes: lookups walk from the innermost scope out."""

    def __init__(self, values: dict):
        self.scopes = [dict(values)]

    def push(self):
        self.scopes.append({})

    def pop(self):
        self.scopes.pop()

    def set(self, name, value):
        self.scopes[0][name] = value

    def lookup(self, expr: str):
        head, *rest = expr.split(".")
        value = MISSING
        for scope in reversed(self.scopes):
            if head in scope:
                value = scope[head]
                break
        if value is MISSING:
            raise TemplateError(f"undefined: {head}")
        for attr in rest:
            if isinstance(value, dict):
                value = value.get(attr, MISSING)
            else:
                value = getattr(value, attr, MISSING)
            if value is MISSING:
                raise TemplateError(f"undefined: {expr}")
        return value

    def truthy(self, expr: str) -> bool:
        negate = expr.startswith("not ")
        try:
            value = bool(self.lookup(expr[4:] if negate else expr))
        except TemplateError:
            value = False
        return not value if negate else value
