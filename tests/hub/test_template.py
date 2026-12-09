"""T8.4: the add-a-build kit itself. `tools/new_build.py` into a scratch tree must give a build that
bundles, passes lint_hub (mpy-cross, < 40 KB, no forbidden constructs) and the SP1 baseline
contract (tests/contract/builds/), before anyone edits it. ECHO (test_echo.py) is one such build."""

import importlib.util
import shutil

import pytest
from hubsim import ROOT
from test_contract import BASELINE, run_scenario


def _tool(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "tools" / (name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


new_build, bundle_hub, lint_hub = _tool("new_build"), _tool("bundle_hub"), _tool("lint_hub")


@pytest.fixture(scope="module")
def kit(tmp_path_factory):
    """A scratch tree with hub/lib and a build 'probe' made by the kit, bundled."""
    root = tmp_path_factory.mktemp("kit")
    shutil.copytree(ROOT / "hub" / "lib", root / "hub" / "lib")
    written = new_build.scaffold("probe", dst=root, profile=True)
    dist, _ = bundle_hub.bundle("probe", root=root)
    return root, written, dist


def test_scaffold_names_the_build(kit):
    root, written, _ = kit
    assert written == [root / "hub/builds/probe/probe.py", root / "app/src/ui/profiles/probe.ts"]
    hub_src = written[0].read_text()
    assert 'BUILD = "PROBE"' in hub_src and 'BUILD = "TEMPLATE"' not in hub_src
    app_src = written[1].read_text()
    assert "export const PROBE: Profile" in app_src and "id: 'PROBE'" in app_src
    assert "docs/builds/TEMPLATE.md" in app_src


def test_scaffold_refuses_to_overwrite_or_bad_names(kit):
    root, _, _ = kit
    with pytest.raises(FileExistsError):
        new_build.scaffold("probe", dst=root)
    for bad in ("Probe", "1x", "a", "x-y", "_template"):
        with pytest.raises(ValueError):
            new_build.scaffold(bad, dst=root)


def test_bundle_passes_lint(kit):
    _, _, dist = kit
    assert lint_hub.check_file(dist) == []
    assert "build=PROBE" in dist.read_text().splitlines()[1]


@pytest.mark.parametrize("path", BASELINE, ids=lambda p: p.stem)
def test_template_passes_baseline(kit, path):
    run_scenario(path, kit[2])


def test_bundler_skips_the_template():
    assert "_template" not in bundle_hub.builds()
    assert {"mule", "echo"} <= set(bundle_hub.builds())
