"""minitpl: a tiny template engine. {{ name | filter }} for values, {% for x in xs %}...{% endfor %} and {% if x %}...{% else %}...{% endif %} for blocks."""
from .engine import render, TemplateError

__all__ = ["render", "TemplateError"]
