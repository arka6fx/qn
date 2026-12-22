from .context import Context
from .errors import TemplateError
from .filters import apply
from .lexer import tokenize
from .nodes import For, If, Text, Var
from .parser import parse

__all__ = ["render", "TemplateError"]


def render(source: str, **values) -> str:
    out: list[str] = []
    _render(parse(tokenize(source)), Context(values), out)
    return "".join(out)


def _render(nodes, ctx: Context, out: list[str]):
    for node in nodes:
        if isinstance(node, Text):
            out.append(node.text)
        elif isinstance(node, Var):
            try:
                value = ctx.lookup(node.expr)
            except TemplateError:
                if not any(f.startswith("default") for f in node.filters):
                    raise
                value = None
            for f in node.filters:
                value = apply(value, f)
            out.append(str(value))
        elif isinstance(node, For):
            items = list(ctx.lookup(node.iterable))
            ctx.push()
            for n, item in enumerate(items, 1):
                ctx.set(node.name, item)
                ctx.set("loop", {"index": n, "first": n == 1, "last": n == len(items), "length": len(items)})
                _render(node.body, ctx, out)
            ctx.pop()
        elif isinstance(node, If):
            _render(node.body if ctx.truthy(node.test) else node.orelse, ctx, out)
