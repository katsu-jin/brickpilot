from pathlib import Path

import lint_hub
import pytest


def lint(src: str) -> list[str]:
    return lint_hub.lint_source(src, "x.py")


def test_clean_hub_code_passes():
    src = (
        "from umath import sin\n"
        "from pybricks.tools import wait\n"
        "s = 'v=%d' % 3\n"
        "try:\n    pass\nexcept Exception:\n    pass\n"
        "try:\n    pass\nexcept:\n    raise\n"
    )
    assert lint(src) == []


@pytest.mark.parametrize(
    "src, needle",
    [
        ("x = 1\ns = f'{x}'\n", "f-string"),
        ("s = F'a'\n", "f-string"),
        ("s = rf'a'\n", "f-string"),
        ("import math\n", "import math"),
        ("import time as t\n", "import time"),
        ("from math import sin\n", "from math import"),
        ("async def f():\n    pass\n", "async"),
        ("async def f():\n    await g()\n", "async"),
        ("x = input()\n", "input()"),
        ("time.sleep(1)\n", "time.sleep"),
        ("try:\n    pass\nexcept:\n    pass\n", "bare except"),
        ("try:\n    pass\nexcept BaseException:\n    x = 1\n", "bare except"),
    ],
)
def test_forbidden_constructs(src, needle):
    problems = lint(src)
    assert problems, src
    assert needle in problems[0]


def test_reports_line_numbers():
    problems = lint("a = 1\nb = 2\nimport math\n")
    assert problems == ["x.py:3: import math (use umath)"]


def test_size_budget(tmp_path: Path):
    big = tmp_path / "big.py"
    big.write_text("x = 1\n" + "# pad\n" * 8000)
    assert any("budget" in p for p in lint_hub.check_file(big))


def test_mpy_cross_rejects_bad_syntax(tmp_path: Path):
    bad = tmp_path / "bad.py"
    bad.write_text("def (:\n")
    assert lint_hub.compile_mpy(bad) is not None


def test_real_bundle_is_clean():
    assert lint_hub.main([]) == 0
