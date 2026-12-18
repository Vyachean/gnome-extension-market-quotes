#!/usr/bin/env python3
"""Select a release source and recovery intent from a push's exact commits."""
from __future__ import annotations

import subprocess
import sys
import re


def commit_exists(revision: str) -> bool:
    result = subprocess.run(
        ["git", "cat-file", "-e", f"{revision}^{{commit}}"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )
    return result.returncode == 0


def changed_intent(before: str, after: str) -> bool:
    if any(re.fullmatch(r"[0-9a-f]{40}", revision) is None for revision in (before, after)):
        raise ValueError("Push commits must be full 40-character lowercase SHAs")
    for revision in (before, after):
        if not commit_exists(revision):
            raise ValueError(f"Push commit is unavailable or invalid: {revision}")
    result = subprocess.run(
        ["git", "diff", "--name-only", before, after, "--", ".github/release-recovery.json"],
        check=False,
        text=True,
        capture_output=True,
    )
    if result.returncode != 0:
        raise ValueError(f"Unable to compare push commits: {result.stderr.strip()}")
    return bool(result.stdout.strip())


def main() -> int:
    if len(sys.argv) != 3:
        print("Usage: select_release_input.py BEFORE_SHA EVENT_SHA", file=sys.stderr)
        return 2
    before, after = sys.argv[1:]
    try:
        recovery = changed_intent(before, after)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    print("true" if recovery else "false")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
