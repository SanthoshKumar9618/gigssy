"""Fake users and gigs for the load test (S10). Staging or local only, never production.

    python -m gigssy.seed_load_users --users 200 --posters 10 --gigs 300

Creates, in whatever database DATABASE_URL points at (shown, then asks "yes"):

* ``--users`` fake app accounts, phones ``+91900003xxxx`` (``900003`` + 4 digits, next to the
  hand-testing accounts' ``900002`` range), names ``Load test 0001``..., one password you
  type (hidden).
  They sign in with phone + password, so no code is sent anywhere.
* The first ``--posters`` of them are ID verified (an audit row ``kyc.verified_for_testing``
  says it was not a real review), accept the Terms, and post ``--gigs`` open gigs spread over
  ``--spread-km`` around ``--lat/--lng``, starting in 1 to 5 days (they expire by themselves).

* The next ``--workers`` of them become ID-verified freelancers with an alert spot in the same
  area and "seen just now", so the clients' map has workers to count (it leaves out squares with
  fewer than 3, and people not seen for 7 days: rerun this before a later test).

Rerunning adds only the users that are missing (existing ones are kept as they are), but
posts ``--gigs`` new gigs each time: use ``--gigs 0`` to add users only. Gigs go
through the real API in-process (same rules and events), without the rate limits, which
exist for people, not for this tool.
"""

from __future__ import annotations

import argparse
import getpass
import math
import random
import sys
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import text

from gigssy.config import get_settings
from gigssy.create_account import LOCAL_HOSTS, PASSWORD_RULES, AccountRefused, write_account
from gigssy.modules.identity.application.use_cases import LEGAL_VERSION, hash_phone
from gigssy.modules.identity.domain.models import check_password_policy
from gigssy.shared.audit import AuditEntry, SqlAuditLog
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.shared.kernel import DomainError

PHONE_PREFIX = "+91900003"  # + 4 digits: up to 9,999 load users
MAX_USERS = 9_999
CATEGORIES = ("event_staff", "delivery", "dog_walking", "catering", "warehouse", "promoter")


def load_phone(n: int) -> str:
    """The n-th load user's phone (1-based). The load test uses the same rule."""
    if not 1 <= n <= MAX_USERS:
        raise ValueError(f"load users are numbered 1-{MAX_USERS}")
    return f"{PHONE_PREFIX}{n:04d}"


def refuse_production(app_env: str) -> None:
    if app_env == "production":
        sys.exit("APP_ENV=production: fake users never go into production. Nothing was written.")


def spread_point(lat: float, lng: float, km: float, rnd: random.Random) -> tuple[float, float]:
    """A point at most ``km`` from (lat, lng), evenly over the disc."""
    r = km * math.sqrt(rnd.random())
    a = rnd.uniform(0, 2 * math.pi)
    dlat = (r / 111.32) * math.cos(a)
    dlng = (r / (111.32 * math.cos(math.radians(lat)))) * math.sin(a)
    return round(lat + dlat, 6), round(lng + dlng, 6)


def gig_body(i: int, lat: float, lng: float, km: float, rnd: random.Random) -> dict[str, Any]:
    start = datetime.now(UTC).replace(minute=0, second=0, microsecond=0) + timedelta(
        days=rnd.randint(1, 5), hours=rnd.randint(0, 10)
    )
    glat, glng = spread_point(lat, lng, km, rnd)
    return {
        "category_code": CATEGORIES[i % len(CATEGORIES)],
        "title": f"Load test gig {i:04d}",
        "description": "Made by the load-test seed tool on staging. Not a real gig.",
        "pay_amount_paise": rnd.choice((30000, 50000, 80000, 120000)),
        "starts_at": start.isoformat(),
        "ends_at": (start + timedelta(hours=rnd.choice((2, 4, 6)))).isoformat(),
        "lat": glat,
        "lng": glng,
        "area_label": "Load test area",
        "address": "Load test address (seed tool)",
    }


def put_on_the_map(api: Any, factory: Any, auth: dict[str, str], spot: tuple[float, float]) -> None:
    """Through the API like a real person, except "seen just now": that needs a live chat socket."""
    for path, body in (
        ("/v1/me/roles", {"roles": ["freelancer"]}),
        ("/v1/me/notification-prefs", {"alert_lat": spot[0], "alert_lng": spot[1]}),
    ):
        r = api.put(path, json=body, headers=auth)
        if r.status_code != 200:
            sys.exit(f"PUT {path} failed ({r.status_code}): {r.text}")
    me = api.get("/v1/me", headers=auth).json()
    with factory.begin() as s:
        s.execute(
            text(
                "INSERT INTO chat.presence (user_id, last_seen_at) VALUES (:u, now()) "
                "ON CONFLICT (user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at"
            ),
            {"u": me["user_id"]},
        )


def _ask_password() -> str:
    print(PASSWORD_RULES)
    print("One password for every load user; the load test asks for it again.")
    for _ in range(3):
        first = getpass.getpass("Password (hidden): ")
        try:
            check_password_policy(first, load_phone(1), None)
        except DomainError as err:
            print(f"  Not accepted: {err}. Try again.")
            continue
        if getpass.getpass("Same password again: ") == first:
            return first
        print("  The two didn't match. Try again.")
    sys.exit("Gave up after 3 tries; nothing was written.")


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--users", type=int, default=200)
    p.add_argument("--posters", type=int, default=10, help="Of the users, how many post gigs")
    p.add_argument("--workers", type=int, default=0, help="Of the users, how many are on the map")
    p.add_argument("--gigs", type=int, default=300, help="New gigs this run (0 = users only)")
    p.add_argument("--lat", type=float, default=12.9716, help="Centre (default Bengaluru)")
    p.add_argument("--lng", type=float, default=77.5946)
    p.add_argument("--spread-km", type=float, default=8.0)
    args = p.parse_args(argv)
    if not 1 <= args.users <= MAX_USERS or not 1 <= args.posters <= args.users or args.gigs < 0:
        sys.exit(f"--users 1-{MAX_USERS}, --posters between 1 and --users, --gigs 0 or more")
    if not 0 <= args.workers <= args.users - args.posters:
        sys.exit("--workers can't be more than --users minus --posters")

    settings = get_settings()
    refuse_production(settings.app_env)
    host = urlsplit(settings.database_url.replace("+asyncpg", "")).hostname or "?"
    engine = create_sync_db_engine(settings.database_url)
    factory = create_sync_session_factory(engine)
    pepper = settings.phone_pepper.encode("utf-8")
    with factory() as s:
        known = {
            r[0]
            for r in s.execute(
                text("SELECT phone_hash FROM identity.users WHERE phone_hash = ANY(:h)"),
                {"h": [hash_phone(load_phone(n), pepper) for n in range(1, args.users + 1)]},
            )
        }
    missing = [
        n for n in range(1, args.users + 1) if hash_phone(load_phone(n), pepper) not in known
    ]

    print(f"\nDatabase : {host}  (APP_ENV={settings.app_env})")
    if host in LOCAL_HOSTS:
        print("           This is your LOCAL Docker database.")
    print(f"Users    : {args.users} load users, {len(missing)} new ({PHONE_PREFIX}0001 ...)")
    print(f"Workers  : {args.workers} of them on the workers' map")
    print(f"Gigs     : {args.gigs} by the first {args.posters}, within {args.spread_km} km")
    password = _ask_password()
    if input(f"\nCreate these in {host}? Type yes: ").strip().lower() != "yes":
        sys.exit("Cancelled; nothing was written.")

    for count, n in enumerate(missing, 1):
        try:
            write_account(
                settings, factory, load_phone(n), f"Load test {n:04d}", None, "app", "BLR", password
            )
        except AccountRefused:
            continue
        if count % 50 == 0:
            print(f"  {count}/{len(missing)} users")

    with factory.begin() as s:
        for n in range(1, args.posters + args.workers + 1):
            uid = s.execute(
                text(
                    "UPDATE identity.users SET kyc_status = 'verified' "
                    "WHERE phone_hash = :h AND kyc_status <> 'verified' RETURNING id"
                ),
                {"h": hash_phone(load_phone(n), pepper)},
            ).scalar()
            if uid is not None:
                SqlAuditLog(s).append(
                    AuditEntry(None, "system", "kyc.verified_for_testing", "user", uid,
                               {"via": "seed_load_users", "real_review": False})
                )  # fmt: skip

    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    app = create_app(replace(settings))
    app.state.rate_counter = None  # a tool, not a person: no general limits in-process
    rnd = random.Random(args.gigs)
    with TestClient(app) as api:

        def sign_in(n: int) -> dict[str, str]:
            body = {"identifier": load_phone(n), "password": password}
            r = api.post("/v1/auth/password/login", json=body)
            if r.status_code != 200:
                sys.exit(f"Load user {n} could not sign in ({r.status_code}): {r.text}")
            auth = {"Authorization": f"Bearer {r.json()['access_token']}"}
            api.post("/v1/me/legal", json={"version": LEGAL_VERSION}, headers=auth)
            return auth

        posters = [sign_in(n) for n in range(1, args.posters + 1)]
        for n in range(args.posters + 1, args.posters + args.workers + 1):
            put_on_the_map(
                api, factory, sign_in(n), spread_point(args.lat, args.lng, args.spread_km, rnd)
            )
        for i in range(1, args.gigs + 1):
            body = gig_body(i, args.lat, args.lng, args.spread_km, rnd)
            r = api.post("/v1/jobs", json=body, headers=posters[i % len(posters)])
            if r.status_code != 201:
                sys.exit(f"Gig {i} failed ({r.status_code}): {r.text}")
            if i % 100 == 0:
                print(f"  {i}/{args.gigs} gigs")
    engine.dispose()
    print(f"\nDone in {host}: {args.users} load users, {args.gigs} gigs.")
    print("Next: python -m gigssy.loadtest --base-url <the API> (it asks for the same password).")


def run(argv: list[str] | None = None) -> None:
    try:
        main(argv)
    except (KeyboardInterrupt, EOFError):
        sys.exit(
            "\nStopped. Rerun with --gigs set to what is still missing (users are only added once)."
        )


if __name__ == "__main__":
    run()
