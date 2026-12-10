"""F0 step 0: contracts/openapi.json must match the code.

If this fails you changed the API: run ``python -m gigssy.openapi_export`` from backend/,
then ``npm run gen:api`` in app/ and web/, and commit all three files together.
"""

from __future__ import annotations

import json

from gigssy.openapi_export import DEFAULT_OUT, main, render


def test_contract_file_is_up_to_date() -> None:
    assert main(["--check"]) == 0, "contracts/openapi.json is stale (see module docstring)"


def test_contract_is_stable_and_covers_the_app_api() -> None:
    assert render() == render()  # sorted keys: same code -> byte-identical file
    spec = json.loads(DEFAULT_OUT.read_text(encoding="utf-8"))
    for path in ("/v1/auth/otp/request", "/v1/jobs", "/v1/unlocks", "/v1/boosts"):
        assert path in spec["paths"], path


def test_check_fails_on_a_stale_file(tmp_path: object) -> None:
    from pathlib import Path

    stale = Path(str(tmp_path)) / "openapi.json"
    stale.write_text('{"paths": {}}\n', encoding="utf-8")
    assert main(["--check", "--out", str(stale)]) == 1
