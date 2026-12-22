from .errors import TemplateError
from .lexer import Token
from .nodes import For, If, Text, Var


def parse(tokens: list[Token]) -> list:
    nodes, _ = _parse(tokens, 0, ())
    return nodes


def _parse(tokens: list[Token], i: int, until: tuple[str, ...]):
    nodes = []
    while i < len(tokens):
        tok = tokens[i]
        if tok.kind == "text":
            nodes.append(Text(tok.value))
        elif tok.kind == "var":
            expr, *filters = [p.strip() for p in tok.value.split("|")]
            nodes.append(Var(expr, filters))
        else:
            word = tok.value.split()[0]
            if word in until:
                return nodes, i
            if word == "for":
                nodes.append(_parse_for(tokens, i))
                i = _end_of(tokens, i, "endfor")
            elif word == "if":
                node, i = _parse_if(tokens, i)
                nodes.append(node)
            else:
                raise TemplateError(f"line {tok.line}: unexpected {{% {word} %}}")
        i += 1
    if until:
        raise TemplateError(f"missing {{% {until[-1]} %}}")
    return nodes, i


def _end_of(tokens: list[Token], start: int, word: str) -> int:
    for j in range(start + 1, len(tokens)):
        if tokens[j].kind == "block" and tokens[j].value.split()[0] == word:
            return j
    raise TemplateError(f"line {tokens[start].line}: missing {{% {word} %}}")


def _parse_for(tokens: list[Token], i: int) -> For:
    parts = tokens[i].value.split()
    if len(parts) != 4 or parts[2] != "in":
        raise TemplateError(f"line {tokens[i].line}: expected {{% for x in xs %}}")
    end = _end_of(tokens, i, "endfor")
    body, _ = _parse(tokens[: end + 1], i + 1, ("endfor",))
    return For(parts[1], parts[3], body)


def _parse_if(tokens: list[Token], i: int):
    test = tokens[i].value[2:].strip()
    body, j = _parse(tokens, i + 1, ("else", "endif"))
    orelse = []
    if tokens[j].value.split()[0] == "else":
        orelse, j = _parse(tokens, j + 1, ("endif",))
    return If(test, body, orelse), j
