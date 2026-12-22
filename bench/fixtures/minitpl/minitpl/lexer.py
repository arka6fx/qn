import re
from dataclasses import dataclass

TOKEN = re.compile(r"({{.*?}}|{%.*?%})", re.S)


@dataclass
class Token:
    kind: str  # "text", "var" or "block"
    value: str
    line: int


def tokenize(source: str) -> list[Token]:
    tokens, line = [], 1
    for part in TOKEN.split(source):
        if not part:
            continue
        if part.startswith("{{"):
            tokens.append(Token("var", part[2:-2].strip(), line))
        elif part.startswith("{%"):
            tokens.append(Token("block", part[2:-2].strip(), line))
        else:
            tokens.append(Token("text", part, line))
        line += part.count("\n")
    return tokens
