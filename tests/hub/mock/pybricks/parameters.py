"""Mock of pybricks.parameters: constants that print like the real ones ("Port.A")."""


class _Const:
    __slots__ = ("group", "name")

    def __init__(self, group, name):
        self.group = group
        self.name = name

    def __repr__(self):
        return "%s.%s" % (self.group, self.name)

    __str__ = __repr__


def _group(name, members):
    cls = type(name, (), {})
    for m in members:
        setattr(cls, m, _Const(name, m))
    return cls


Port = _group("Port", ["A", "B", "C", "D", "E", "F"])
Direction = _group("Direction", ["CLOCKWISE", "COUNTERCLOCKWISE"])
Stop = _group("Stop", ["COAST", "COAST_SMART", "BRAKE", "HOLD", "NONE"])
Button = _group("Button", ["LEFT", "RIGHT", "CENTER", "BLUETOOTH"])
Side = _group("Side", ["TOP", "BOTTOM", "FRONT", "BACK", "LEFT", "RIGHT"])
Icon = _group(
    "Icon",
    ["UP", "DOWN", "LEFT", "RIGHT", "HAPPY", "SAD", "HEART", "PAUSE", "EMPTY", "FULL"],
)


class _Axis(_Const):
    __slots__ = ()

    def __neg__(self):
        name = self.name[1:] if self.name.startswith("-") else "-" + self.name
        return _Axis("Axis", name)

    def __eq__(self, other):
        return isinstance(other, _Axis) and other.name == self.name

    def __hash__(self):
        return hash(("Axis", self.name))


class Axis:
    X = _Axis("Axis", "X")
    Y = _Axis("Axis", "Y")
    Z = _Axis("Axis", "Z")


class Color:
    """Pybricks Color: hue 0-359, saturation and value 0-100. Equal when h, s, v match."""

    def __init__(self, h, s=100, v=100):
        self.h = h
        self.s = s
        self.v = v

    def __eq__(self, other):
        return isinstance(other, Color) and (self.h, self.s, self.v) == (other.h, other.s, other.v)

    def __hash__(self):
        return hash((self.h, self.s, self.v))

    def __repr__(self):
        return "Color(h=%d, s=%d, v=%d)" % (self.h, self.s, self.v)


Color.NONE = Color(0, 0, 0)
Color.BLACK = Color(0, 0, 10)
Color.GRAY = Color(0, 0, 50)
Color.WHITE = Color(0, 0, 100)
Color.RED = Color(0, 100, 100)
Color.ORANGE = Color(30, 100, 100)
Color.BROWN = Color(30, 100, 50)
Color.YELLOW = Color(60, 100, 100)
Color.GREEN = Color(120, 100, 100)
Color.CYAN = Color(180, 100, 100)
Color.BLUE = Color(240, 100, 100)
Color.VIOLET = Color(270, 100, 100)
Color.MAGENTA = Color(300, 100, 100)
