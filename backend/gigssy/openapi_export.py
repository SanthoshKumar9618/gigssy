"""Export the API contract (OpenAPI 3) that the mobile app and the admin console are built
against (F0 step 0, "contract first").

    python -m gigssy.openapi_export            # write ../contracts/openapi.json
    python -m gigssy.openapi_export --check    # exit 1 if the file is out of date (CI)

The frontends generate their TypeScript types from this file (``npm run gen:api``), so a
renamed field in the backend becomes a compile error in the app instead of a crash on a
user's phone. Keys are sorted and the output is stable, so a git diff of the file shows
exactly what changed in the API.

Building the app does not connect to the database (engines connect on first use), so this
runs without Docker.
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import replace
from pathlib import Path

from gigssy.config import get_settings

DEFAULT_OUT = Path(__file__).resolve().parents[2] / "contracts" / "openapi.json"


def render() -> str:
    from gigssy.main import create_app

    app = create_app(replace(get_settings(), app_env="test"))
    return json.dumps(app.openapi(), indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--check", action="store_true", help="fail if --out is stale")
    args = parser.parse_args(argv)

    fresh = render()
    if args.check:
        current = args.out.read_text(encoding="utf-8") if args.out.is_file() else ""
        if current != fresh:
            print(
                f"{args.out} is out of date: run `python -m gigssy.openapi_export`, "
                "then `npm run gen:api` in app/ and web/",
                file=sys.stderr,
            )
            return 1
        print(f"{args.out} is up to date")
        return 0
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(fresh, encoding="utf-8", newline="\n")
    print(f"wrote {args.out} ({len(fresh):,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
