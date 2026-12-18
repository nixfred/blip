#!/usr/bin/env python3
"""Load every Python file the Mac bridge installs, without running any of them.

blip-dispatch runs each tool with /usr/bin/python3, which is 3.9 on a stock
Mac, and 3.9 evaluates an annotation such as `dict | None` when the function
is defined: one tool that forgets `from __future__ import annotations` fails
to import there and nowhere else (#211). Every tool keeps its work behind
`if __name__ == "__main__"`, so loading it under another name runs only its
definitions. CI runs this under Python 3.9; run it the same way by hand:

    uv run --python 3.9 --no-project scripts/check-mac-python.py
"""
import re
import runpy
import subprocess
import sys
from pathlib import Path

MAC = Path(__file__).resolve().parent.parent / "bridge" / "mac"
PYTHON_SHEBANG = re.compile(
    rb"^#!\s*(?:\S*/env\s+(?:-S\s+)?)?"  # optional env or env -S
    rb"(?:\S*/)?python3(?:\.\d+)?(?:\s|$)"
)


def installed():
    names = subprocess.run(["bash", str(MAC / "install.sh"), "--list"],
                           check=True, capture_output=True, text=True).stdout.split()
    for name in names:
        path = MAC / name
        with path.open("rb") as source:
            first_line = source.readline()
        if path.suffix == ".py" or PYTHON_SHEBANG.match(first_line):
            yield path


def main():
    sys.path.insert(0, str(MAC))
    failed = 0
    paths = list(installed())
    for path in paths:
        try:
            runpy.run_path(str(path), run_name="mac_python_check")
        except (Exception, SystemExit) as exc:  # even exit(0) aborts an import
            failed += 1
            print(f"FAIL {path.name}: {type(exc).__name__}: {exc}")
        else:
            print(f"ok   {path.name}")
    print(f"Python {sys.version.split()[0]}: {len(paths) - failed} of {len(paths)} load")
    return 1 if failed or not paths else 0


if __name__ == "__main__":
    sys.exit(main())
