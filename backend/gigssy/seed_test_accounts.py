"""Two app accounts with real data, for testing the mobile app by hand.

    python -m gigssy.seed_test_accounts [--lat 12.9719 --lng 77.6412 --area Indiranagar]

Creates, in whatever database DATABASE_URL points at (shown before anything is written):

* **Asha (test)**, +919000020001: needs help. Profile, ID verified, and 4 open gigs near
  ``--lat/--lng`` (event staff, delivery, dog walking, and a tuition gig that needs a
  police check).
* **Ravi (test)**, +919000020002: finds work. Profile and skills, ID verified, and one
  application (with a note) to Asha's event-staff gig. The other gigs are left for you to
  apply to from the phone.

Both sign in with phone number + the one password you type here (hidden, checked with the
app's rules). Everything except the ID badge goes through the real API in-process, so the
same validation, events and rules apply as from the phone. The ID badge is set directly,
because these are test people with no real ID documents; each one gets an audit row
(``kyc.verified_for_testing``) so nobody mistakes it for a real review.

Refuses to run if either phone already has an account (it never changes existing data).
"""

from __future__ import annotations

import argparse
import getpass
import sys
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import text

from gigssy.config import get_settings
from gigssy.create_account import LOCAL_HOSTS, PASSWORD_RULES, write_account
from gigssy.modules.identity.application.use_cases import LEGAL_VERSION, hash_phone
from gigssy.modules.identity.domain.models import check_password_policy
from gigssy.shared.audit import AuditEntry, SqlAuditLog
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.shared.kernel import DomainError

ASHA = {"phone": "+919000020001", "name": "Asha (test)"}
RAVI = {"phone": "+919000020002", "name": "Ravi (test)"}
KYC_CONSENT = {"purpose": "kyc_processing", "version": "2026-12b"}  # as app/src/lib/kyc.ts
_STARTED = False  # set after "yes": from then on a failure may leave part of the data behind


def _gigs(lat: float, lng: float, area: str) -> list[dict[str, Any]]:
    """Asha's gigs: starts tomorrow and later (open), spread a few hundred metres apart."""
    day = datetime.now(UTC).replace(hour=4, minute=30, second=0, microsecond=0)  # 10:00 IST

    def at(days: int, hours: int) -> tuple[str, str]:
        start = day + timedelta(days=days)
        return start.isoformat(), (start + timedelta(hours=hours)).isoformat()

    base = {"lat": lat, "lng": lng, "area_label": area, "city_code": "BLR"}
    gigs: list[dict[str, Any]] = [
        {
            "category_code": "event_staff",
            "title": "Registration desk at a college fest",
            "description": "Check in about 300 guests, hand out passes, answer questions. "
            "Smart casuals. Test gig made by the seed tool.",
            "pay_amount_paise": 80000,
            "pay_unit": "day",
            "pay_note": "+ lunch",
            "slots": 2,
            "times": at(1, 6),
            "dlat": 0.0,
            "dlng": 0.0,
        },
        {
            "category_code": "delivery",
            "title": "Deliver 20 lunch boxes nearby",
            "description": "Pick up from a home kitchen and drop at offices within 3 km. "
            "Own two-wheeler needed. Test gig made by the seed tool.",
            "pay_amount_paise": 50000,
            "pay_unit": "fixed",
            "slots": 1,
            "times": at(1, 3),
            "dlat": 0.004,
            "dlng": -0.003,
        },
        {
            "category_code": "dog_walking",
            "title": "Evening walk for a friendly labrador",
            "description": "45 minutes around the park, every evening this week. "
            "Test gig made by the seed tool.",
            "pay_amount_paise": 20000,
            "pay_unit": "hour",
            "slots": 1,
            "times": at(2, 1),
            "dlat": -0.003,
            "dlng": 0.004,
        },
        {
            "category_code": "tuition",
            "title": "Maths tuition for class 8",
            "description": "Two sessions this week at home. Needs a police check (shows the "
            "'Police check needed' card). Test gig made by the seed tool.",
            "pay_amount_paise": 40000,
            "pay_unit": "hour",
            "slots": 1,
            "times": at(3, 2),
            "dlat": 0.006,
            "dlng": 0.002,
        },
    ]
    out = []
    for g in gigs:
        starts_at, ends_at = g.pop("times")
        dlat, dlng = g.pop("dlat"), g.pop("dlng")
        out.append(
            {
                **base,
                **g,
                "lat": round(lat + dlat, 6),
                "lng": round(lng + dlng, 6),
                "starts_at": starts_at,
                "ends_at": ends_at,
                "address": f"Test address near {area}, Bengaluru (seed tool)",
            }
        )
    return out


def _ask_password() -> str:
    print(PASSWORD_RULES)
    print("One password for both accounts.")
    for _ in range(3):
        first = getpass.getpass("Password (hidden): ")
        try:
            check_password_policy(first, ASHA["phone"], None)
            check_password_policy(first, RAVI["phone"], None)
        except DomainError as err:
            print(f"  Not accepted: {err}. Try again.")
            continue
        if getpass.getpass("Same password again: ") == first:
            return first
        print("  The two didn't match. Try again.")
    sys.exit("Gave up after 3 tries; nothing was written.")


def _ok(resp: Any, what: str) -> Any:
    if resp.status_code >= 300:
        sys.exit(
            f"{what} failed ({resp.status_code}): {resp.text}\n"
            "The two accounts already exist, so a rerun will refuse; tell Claude this output."
        )
    return resp.json() if resp.content else None


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument(
        "--lat", type=float, default=12.9719, help="Where the gigs go (default Indiranagar)"
    )
    p.add_argument("--lng", type=float, default=77.6412)
    p.add_argument("--area", default="Indiranagar", help="Area name shown on the gigs")
    args = p.parse_args(argv)

    settings = get_settings()
    host = urlsplit(settings.database_url.replace("+asyncpg", "")).hostname or "?"
    engine = create_sync_db_engine(settings.database_url)
    factory = create_sync_session_factory(engine)
    pepper = settings.phone_pepper.encode("utf-8")
    with factory() as s:
        if not s.execute(text("SELECT to_regclass('identity.credentials') IS NOT NULL")).scalar():
            sys.exit(
                f"Database {host} has no identity.credentials table: run `alembic upgrade head`."
            )
        for who in (ASHA, RAVI):
            taken = s.execute(
                text("SELECT 1 FROM identity.users WHERE phone_hash = :h"),
                {"h": hash_phone(who["phone"], pepper)},
            ).first()
            if taken:
                sys.exit(
                    f"{who['name']} ({who['phone']}) already exists in {host}; nothing was written."
                )

    print(f"\nDatabase : {host}")
    if host in LOCAL_HOSTS:
        print("           This is your LOCAL Docker database, not Supabase.")
    print(f"Accounts : {ASHA['name']} {ASHA['phone']}  ·  {RAVI['name']} {RAVI['phone']}")
    print(
        f"Gigs     : 4 open gigs by Asha near {args.area} ({args.lat}, {args.lng}); "
        "Ravi applies to 1"
    )
    password = _ask_password()
    if input(f"\nCreate these in {host}? Type yes: ").strip().lower() != "yes":
        sys.exit("Cancelled; nothing was written.")

    global _STARTED
    _STARTED = True
    users = {}
    for who in (ASHA, RAVI):
        user, _ = write_account(
            settings, factory, who["phone"], who["name"], None, "app", "BLR", password
        )
        users[who["phone"]] = user.id
    with factory.begin() as s:
        for who in (ASHA, RAVI):
            uid = users[who["phone"]]
            s.execute(
                text("UPDATE identity.users SET kyc_status = 'verified' WHERE id = :u"), {"u": uid}
            )
            SqlAuditLog(s).append(
                AuditEntry(None, "system", "kyc.verified_for_testing", "user", uid,
                           {"via": "seed_test_accounts", "real_review": False})
            )  # fmt: skip

    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    with TestClient(create_app(replace(settings))) as api:

        def login(who: dict[str, str]) -> dict[str, str]:
            body = {"identifier": who["phone"], "password": password}
            tokens = _ok(api.post("/v1/auth/password/login", json=body), f"{who['name']} sign-in")
            return {"Authorization": f"Bearer {tokens['access_token']}"}

        asha, ravi = login(ASHA), login(RAVI)
        for auth, bio, skills in (
            (asha, "Runs a small events business in Indiranagar. Test account.", []),
            (ravi, "Weekend event staff and deliveries, own scooter. Test account.",
             ["event_staff", "delivery", "dog_walking"]),
        ):  # fmt: skip
            _ok(
                api.patch("/v1/me", json={"bio": bio, "home_city_code": "BLR"}, headers=auth),
                "profile",
            )
            _ok(
                api.put("/v1/me/roles", json={"roles": ["client", "freelancer"]}, headers=auth),
                "roles",
            )
            _ok(api.put("/v1/me/skills", json={"category_codes": skills}, headers=auth), "skills")
            _ok(
                api.post("/v1/me/consents", json=KYC_CONSENT,
                         headers=auth),
                "consent",
            )  # fmt: skip
            # Terms + Privacy, as the app's terms screen does (posting/applying need them)
            _ok(
                api.post("/v1/me/legal", json={"version": LEGAL_VERSION}, headers=auth),
                "terms",
            )

        job_ids = [
            _ok(api.post("/v1/jobs", json=gig, headers=asha), f"post '{gig['title']}'")["job_id"]
            for gig in _gigs(args.lat, args.lng, args.area)
        ]
        _ok(
            api.post(f"/v1/jobs/{job_ids[0]}/applications",
                     json={"note": "Free all day, done college fests before."}, headers=ravi),
            "Ravi's application",
        )  # fmt: skip
    engine.dispose()

    print(f"\nDone in {host}:")
    print(f"  {ASHA['name']}  {ASHA['phone']}  ID verified, 4 open gigs near {args.area}")
    print(f"  {RAVI['name']}  {RAVI['phone']}  ID verified, applied to the college-fest gig")
    print(
        "Sign in on the phone with the number (9000020001 / 9000020002) and the password you typed."
    )
    print("Start the worker (python -m gigssy.workers) so Asha gets the 'new applicant' alert.")


def run(argv: list[str] | None = None) -> None:
    try:
        main(argv)
    except (KeyboardInterrupt, EOFError):
        if _STARTED:
            sys.exit("\nStopped halfway: some data was written. Tell Claude this output.")
        sys.exit("\nCancelled; nothing was written.")


if __name__ == "__main__":
    run()
