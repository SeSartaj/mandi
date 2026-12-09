"""Re-run a form's calculations after a submission is corrected.

ODK Central stores the values the device computed: score totals, percentages and
any other ``calculate`` binding are part of the submitted instance. Replacing the
answers through the submission API does not re-evaluate them, so a corrected
inspection would keep its old score.

Mandi evaluates the form's own ``calculate`` expressions against the patched
instance instead. Only the subset of JavaRosa XPath that the generated checklists
use is implemented; expressions that need anything else are left untouched rather
than guessed.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from decimal import ROUND_HALF_UP, Decimal

MAX_PASSES = 6

_TOKEN = re.compile(
    r"\s*(?:"
    r"(?P<number>\d+(?:\.\d+)?)"
    r"|(?P<string>'(?:[^']|'')*')"
    r"|(?P<path>/[A-Za-z0-9_.\-:]+(?:/[A-Za-z0-9_.\-:]+)*)"
    r"|(?P<name>[A-Za-z_][A-Za-z0-9_.\-:]*)"
    r"|(?P<op><=|>=|!=|=|<|>|\+|-|\*|\(|\)|,)"
    r")"
)


class Unsupported(Exception):
    """The expression uses a construct this evaluator does not implement."""


def _local_name(tag):
    return str(tag).rsplit("}", 1)[-1]


def _tokenize(text):
    tokens = []
    position = 0
    while position < len(text):
        match = _TOKEN.match(text, position)
        if match is None:
            if not text[position:].strip():
                break
            raise Unsupported(f"unexpected {text[position : position + 12]!r}")
        position = match.end()
        kind = match.lastgroup
        tokens.append((kind, match.group(kind)))
    return tokens


def _number(value):
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    if isinstance(value, (int, float)):
        return float(value)
    try:
        return float(str(value).strip())
    except (TypeError, ValueError):
        raise Unsupported(f"{value!r} is not a number") from None


def _truthy(value):
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    return str(value).strip() != ""


def _format(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        number = float(value)
        if number != number or number in (float("inf"), float("-inf")):
            raise Unsupported("not a finite number")
        if number.is_integer():
            return str(int(number))
        return f"{number:g}"
    return str(value)


def _round(value, places):
    exponent = int(_number(places))
    if not -10 < exponent < 11:
        raise Unsupported("rounding is out of range")
    quantum = Decimal(1).scaleb(-exponent)
    return float(Decimal(repr(_number(value))).quantize(quantum, rounding=ROUND_HALF_UP))


def _compare(operator, left, right):
    if (
        isinstance(left, str)
        and isinstance(right, str)
        and operator in ("=", "!=")
    ):
        return (left == right) if operator == "=" else (left != right)
    first, second = _number(left), _number(right)
    return {
        "=": first == second,
        "!=": first != second,
        "<": first < second,
        "<=": first <= second,
        ">": first > second,
        ">=": first >= second,
    }[operator]


def _split_arguments(tokens):
    arguments, current, depth = [], [], 0
    for token in tokens:
        if token == ("op", "("):
            depth += 1
        elif token == ("op", ")"):
            depth -= 1
        if token == ("op", ",") and depth == 0:
            arguments.append(current)
            current = []
            continue
        current.append(token)
    arguments.append(current)
    return arguments


def _apply(name, arguments, resolve):
    if name == "if":
        if len(arguments) != 3:
            raise Unsupported("if() takes three arguments")
        branch = arguments[1] if _truthy(_evaluate(arguments[0], resolve)) else arguments[2]
        return _evaluate(branch, resolve)
    values = [_evaluate(argument, resolve) for argument in arguments]
    if name in ("true", "false") and not values:
        return name == "true"
    if name == "once":
        return values[0] if values else ""
    if name == "coalesce":
        return next((value for value in values if str(value).strip() != ""), "")
    if name == "number":
        return _number(values[0])
    if name == "int":
        return float(int(_number(values[0])))
    if name == "string":
        return _format(values[0]) if values else ""
    if name == "round":
        return _round(values[0], values[1] if len(values) > 1 else 0)
    if name == "sum":
        return sum(_number(value) for value in values)
    raise Unsupported(f"{name}() is not supported")


class _Reader:
    """Recursive-descent reader for the JavaRosa expression subset."""

    def __init__(self, tokens, resolve):
        self.tokens = tokens
        self.index = 0
        self.resolve = resolve

    def _peek(self):
        return self.tokens[self.index] if self.index < len(self.tokens) else (None, None)

    def _take(self):
        token = self._peek()
        self.index += 1
        return token

    def _accept(self, value):
        kind, token = self._peek()
        if token != value or kind not in ("op", "name"):
            return False
        self.index += 1
        return True

    def run(self):
        value = self._or()
        if self.index != len(self.tokens):
            raise Unsupported(f"unexpected {self._peek()[1]!r}")
        return value

    def _or(self):
        value = self._and()
        while self._peek() == ("name", "or"):
            self._take()
            value = _truthy(value) or _truthy(self._and())
        return value

    def _and(self):
        value = self._comparison()
        while self._peek() == ("name", "and"):
            self._take()
            value = _truthy(value) and _truthy(self._comparison())
        return value

    def _comparison(self):
        value = self._additive()
        kind, operator = self._peek()
        if kind == "op" and operator in ("=", "!=", "<", "<=", ">", ">="):
            self._take()
            return _compare(operator, value, self._additive())
        return value

    def _additive(self):
        value = self._multiplicative()
        while True:
            kind, operator = self._peek()
            if kind != "op" or operator not in ("+", "-"):
                return value
            self._take()
            right = self._multiplicative()
            value = (
                _number(value) + _number(right)
                if operator == "+"
                else _number(value) - _number(right)
            )

    def _multiplicative(self):
        value = self._unary()
        while True:
            kind, operator = self._peek()
            if kind == "op" and operator == "*":
                self._take()
                value = _number(value) * _number(self._unary())
                continue
            if (kind, operator) in (("name", "div"), ("name", "mod")):
                self._take()
                right = _number(self._unary())
                if operator == "div":
                    if right == 0:
                        raise Unsupported("division by zero")
                    value = _number(value) / right
                else:
                    value = _number(value) % right
                continue
            return value

    def _unary(self):
        if self._accept("-"):
            return -_number(self._unary())
        return self._primary()

    def _primary(self):
        kind, value = self._take()
        if kind == "number":
            return float(value)
        if kind == "string":
            return value[1:-1].replace("''", "'")
        if kind == "path":
            return self.resolve(value)
        if kind == "name":
            if self._peek() == ("op", "("):
                return self._call(value)
            raise Unsupported(f"unknown identifier {value!r}")
        if (kind, value) == ("op", "("):
            inner = self._or()
            if not self._accept(")"):
                raise Unsupported("a closing bracket is missing")
            return inner
        raise Unsupported(f"unexpected {value!r}")

    def _call(self, name):
        start = self.index + 1
        depth, position = 0, start
        while position < len(self.tokens):
            token = self.tokens[position]
            if token == ("op", "("):
                depth += 1
            elif token == ("op", ")"):
                if depth == 0:
                    break
                depth -= 1
            position += 1
        if position >= len(self.tokens):
            raise Unsupported("a closing bracket is missing")
        arguments = _split_arguments(self.tokens[start:position])
        self.index = position + 1
        return _apply(name, arguments, self.resolve)


def _evaluate(tokens, resolve):
    if not tokens:
        raise Unsupported("an argument is missing")
    return _Reader(tokens, resolve).run()


def form_calculations(form_xml):
    """Instance path to expression for every ``calculate`` binding of the form."""
    root = ET.fromstring(form_xml)
    calculations = {}
    for element in root.iter():
        if _local_name(element.tag) != "bind":
            continue
        nodeset = (element.get("nodeset") or "").strip()
        expression = (element.get("calculate") or "").strip()
        if nodeset.startswith("/") and expression:
            calculations[nodeset] = expression
    return calculations


def _element_at(root, path):
    """Resolve an absolute nodeset such as ``/data/scoring/score_license``."""
    parts = [part for part in str(path).split("/") if part]
    if not parts:
        return None
    if parts[0] == _local_name(root.tag) or parts[0] == "data":
        parts = parts[1:]
    if not parts:
        return None
    try:
        return root.find("/".join(parts))
    except (KeyError, SyntaxError):
        return None


def recalculate(root, calculations):
    """Write recalculated values into ``root``; returns how many nodes changed."""

    def resolve(path):
        element = _element_at(root, path)
        return (element.text or "") if element is not None else ""

    updated = 0
    for _ in range(MAX_PASSES):
        changed = False
        for path, expression in calculations.items():
            element = _element_at(root, path)
            if element is None:
                continue
            try:
                value = _format(_evaluate(_tokenize(expression), resolve))
            except (Unsupported, RecursionError):
                continue
            if element.text != value:
                element.text = value
                changed = True
                updated += 1
        if not changed:
            break
    return updated
