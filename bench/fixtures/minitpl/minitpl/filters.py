from .errors import TemplateError


def _default(value, arg):
    return value if value not in (None, "") else arg


FILTERS = {
    "upper": lambda v: str(v).upper(),
    "lower": lambda v: str(v).lower(),
    "length": lambda v: len(v),
    "title": lambda v: str(v).title(),
}

WITH_ARG = {
    "default": _default,
    "join": lambda v, sep: sep.join(str(x) for x in v),
}


def apply(value, spec: str):
    name, _, arg = spec.partition(":")
    name = name.strip()
    if name in FILTERS:
        return FILTERS[name](value)
    if name in WITH_ARG:
        return WITH_ARG[name](value, arg.strip().strip("'\""))
    raise TemplateError(f"unknown filter: {name}")
