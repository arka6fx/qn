from dataclasses import dataclass, field


@dataclass
class Text:
    text: str


@dataclass
class Var:
    expr: str
    filters: list[str]


@dataclass
class For:
    name: str
    iterable: str
    body: list = field(default_factory=list)


@dataclass
class If:
    test: str
    body: list = field(default_factory=list)
    orelse: list = field(default_factory=list)
