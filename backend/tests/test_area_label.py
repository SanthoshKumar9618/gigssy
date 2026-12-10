"""BR-06: the public area label may name a neighbourhood but not an address (no DB needed).

The cases live in contracts/area_label_cases.json; the app's Jest test reads the same file.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from gigssy.modules.jobs.domain.models import area_label_too_exact

_CASES = json.loads(
    (Path(__file__).resolve().parents[2] / "contracts" / "area_label_cases.json").read_text(
        encoding="utf-8"
    )
)


@pytest.mark.parametrize("label", _CASES["allowed"])
def test_neighbourhood_names_are_allowed(label: str) -> None:
    assert not area_label_too_exact(label)


@pytest.mark.parametrize("label", _CASES["rejected"])
def test_addresses_pins_and_phones_are_rejected(label: str) -> None:
    assert area_label_too_exact(label)
