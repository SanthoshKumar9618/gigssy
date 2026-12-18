"""Fill the LOCAL demo database with a believable Bengaluru pilot, for screenshots and demos.

    python -m gigssy.seed_demo        (with DATABASE_URL pointing at .../gigssy_demo)

Hard rule: refuses to run unless the database is named ``gigssy_demo`` on localhost, so it can
never write into Supabase or into the pytest database. The app and the admin console still show
only what the API returns: this tool just creates the rows, through the real API in-process
(same validation, events and rules as from a phone). The only direct SQL is (1) ID badges,
because demo people have no ID documents (audited as ``kyc.verified_for_testing``), and (2)
moving finished gigs back into past weeks, so the weekly metrics have a history.

What you get: 2 admins, 6 clients, 8 workers; 6 finished gigs over the last 6 weeks (paid
unlocks, ratings), 5 open gigs (applicants, an accepted worker with a chat, one URGENT boost),
a cancelled gig with its automatic refund, a safety report, and a referral that earned two free
unlocks. One shared demo password, written to ``backend/.env.demo`` (git-ignored), never printed.
"""

from __future__ import annotations

import secrets
import string
import sys
import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import text

from gigssy.config import get_settings
from gigssy.create_account import write_account
from gigssy.modules.identity.domain.models import check_password_policy
from gigssy.shared.audit import AuditEntry, SqlAuditLog
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory

DEMO_DB = "gigssy_demo"
CREDENTIALS_FILE = Path(__file__).resolve().parents[1] / ".env.demo"
KYC_CONSENT = {"purpose": "kyc_processing", "version": "2026-12b"}

AREAS = {
    "Indiranagar": (12.9719, 77.6412),
    "Koramangala": (12.9352, 77.6245),
    "Jayanagar": (12.9250, 77.5938),
    "HSR Layout": (12.9116, 77.6474),
    "Whitefield": (12.9698, 77.7500),
    "MG Road": (12.9756, 77.6066),
}

# key: (phone, name, role, area, bio, skills, kyc, joined weeks ago)
PEOPLE: dict[str, tuple[str, str, str, str, str, list[str], str, int]] = {
    "meera": ("+919000030001", "Meera Nair", "admin", "MG Road", "", [], "none", 7),
    "karthik": ("+919000030002", "Karthik Rao", "admin", "MG Road", "", [], "none", 7),
    "priya": ("+919000031001", "Priya Sharma", "app", "Indiranagar",
              "Runs a small events company. Hires staff for fests, launches and meetups.",
              [], "verified", 6),
    "arjun": ("+919000031002", "Arjun Menon", "app", "Koramangala",
              "Home kitchen serving office lunches in Koramangala.", [], "verified", 6),
    "lakshmi": ("+919000031003", "Lakshmi Iyer", "app", "Jayanagar",
                "Parent of two, and owner of a very energetic beagle.", [], "verified", 5),
    "farhan": ("+919000031004", "Farhan Khan", "app", "HSR Layout",
               "Owner of a specialty coffee cafe in HSR Layout.", [], "verified", 4),
    "sneha": ("+919000031005", "Sneha Kulkarni", "app", "Whitefield",
              "Wedding planner covering East Bengaluru.", [], "verified", 3),
    "rahul": ("+919000031006", "Rahul Verma", "app", "Koramangala",
              "Small office, occasional help needed.", [], "none", 1),
    "ravi": ("+919000032001", "Ravi Kumar", "app", "Indiranagar",
             "Event staff on weekends, own scooter. 3 years of college fests.",
             ["event_staff", "delivery"], "verified", 6),
    "divya": ("+919000032002", "Divya Nair", "app", "Koramangala",
              "Delivery and errands around Koramangala, quick and careful.",
              ["delivery", "other"], "verified", 6),
    "suresh": ("+919000032003", "Suresh Gowda", "app", "Jayanagar",
               "Ex-hotel staff. Weddings, ushering and front desk.",
               ["event_staff", "other"], "verified", 5),
    "ananya": ("+919000032004", "Ananya Reddy", "app", "Jayanagar",
               "Animal lover, walks dogs mornings and evenings.",
               ["dog_walking"], "verified", 4),
    "irfan": ("+919000032005", "Mohammed Irfan", "app", "HSR Layout",
              "Barista and cafe helper, also does stage crew.",
              ["other", "event_staff"], "verified", 4),
    "kavya": ("+919000032006", "Kavya Shetty", "app", "Indiranagar",
              "Design student, free most evenings and weekends.",
              ["event_staff"], "verified", 2),
    "naveen": ("+919000032007", "Naveen Babu", "app", "MG Road",
               "New to Gigssy, looking for weekend work.",
               ["event_staff", "delivery"], "verified", 1),
    "pooja": ("+919000032008", "Pooja Murthy", "app", "Indiranagar",
              "Promoter for brand activations and sampling.",
              ["event_staff", "other"], "verified", 1),
}  # fmt: skip


def _demo_password() -> str:
    alphabet = string.ascii_letters + string.digits
    while True:
        pw = "Gx-" + "".join(secrets.choice(alphabet) for _ in range(12)) + "-7a"
        try:
            for phone, *_ in PEOPLE.values():
                check_password_policy(pw, phone, None)
            return pw
        except Exception:
            continue


def _ok(resp: Any, what: str) -> Any:
    if resp.status_code >= 300:
        sys.exit(f"{what} failed ({resp.status_code}): {resp.text}")
    return resp.json() if resp.content else None


def main() -> None:
    settings = get_settings()
    parts = urlsplit(settings.database_url.replace("+asyncpg", ""))
    if parts.hostname not in {"localhost", "127.0.0.1"} or parts.path.strip("/") != DEMO_DB:
        sys.exit(f"Refusing: this tool only writes to the local '{DEMO_DB}' database.")
    engine = create_sync_db_engine(settings.database_url)
    factory = create_sync_session_factory(engine)
    with factory() as s:
        if s.execute(text("SELECT count(*) FROM identity.users")).scalar_one():
            sys.exit(f"'{DEMO_DB}' already has users; drop and recreate it to seed again.")

    password = _demo_password()
    ids: dict[str, uuid.UUID] = {}
    for key, (phone, name, role, *_rest) in PEOPLE.items():
        user, _ = write_account(settings, factory, phone, name, None, role, "BLR", password)
        ids[key] = user.id
    with factory.begin() as s:
        for key, p in PEOPLE.items():
            if p[6] == "verified":
                s.execute(
                    text("UPDATE identity.users SET kyc_status = 'verified' WHERE id = :u"),
                    {"u": ids[key]},
                )
                SqlAuditLog(s).append(
                    AuditEntry(None, "system", "kyc.verified_for_testing", "user", ids[key],
                               {"via": "seed_demo", "real_review": False})
                )  # fmt: skip
    lines = [
        "# Demo accounts in the LOCAL gigssy_demo database (seed_demo). Not real people.",
        f"DEMO_PASSWORD={password}",
    ] + [f"# {p[1]:<16} {p[0]}  ({p[2]})" for p in PEOPLE.values()]
    CREDENTIALS_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")

    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    now = datetime.now(UTC)
    with TestClient(create_app(replace(settings))) as api:
        state = api.app.state  # type: ignore[attr-defined]
        relay = state.container.relay
        fake = state.payments.gateways.get("fake")
        auth: dict[str, dict[str, str]] = {}
        for key, (phone, *_rest) in PEOPLE.items():
            tok = _ok(
                api.post(
                    "/v1/auth/password/login", json={"identifier": phone, "password": password}
                ),
                f"sign-in {key}",
            )
            auth[key] = {"Authorization": f"Bearer {tok['access_token']}"}

        for key, (_, _, role, area, bio, skills, _, _) in PEOPLE.items():
            if role != "app":
                continue
            h = auth[key]
            _ok(
                api.patch("/v1/me", json={"bio": bio, "home_city_code": "BLR"}, headers=h),
                "profile",
            )
            _ok(
                api.put("/v1/me/roles", json={"roles": ["client", "freelancer"]}, headers=h),
                "roles",
            )
            _ok(api.put("/v1/me/skills", json={"category_codes": skills}, headers=h), "skills")
            _ok(api.post("/v1/me/consents", json=KYC_CONSENT, headers=h), "consent")
            lat, lng = AREAS[area]
            if skills:
                _ok(
                    api.put(
                        "/v1/me/notification-prefs",
                        json={
                            "push_enabled": True,
                            "job_alert_radius_km": 10,
                            "max_job_pushes_per_day": 20,
                            "quiet_from": None,
                            "quiet_to": None,
                            "alert_lat": lat,
                            "alert_lng": lng,
                        },
                        headers=h,
                    ),
                    "alert spot",
                )

        def post(client: str, area: str, cat: str, title: str, desc: str, pay: int, unit: str,
                 start_in: timedelta, hours: int, slots: int = 1, note: str | None = None,
                 dlat: float = 0.0) -> str:  # fmt: skip
            lat, lng = AREAS[area]
            start = (now + start_in).replace(minute=0, second=0, microsecond=0)
            body = {
                "category_code": cat, "title": title, "description": desc,
                "pay_amount_paise": pay, "pay_unit": unit, "slots": slots,
                "starts_at": start.isoformat(),
                "ends_at": (start + timedelta(hours=hours)).isoformat(),
                "lat": round(lat + dlat, 6), "lng": round(lng - dlat, 6),
                "area_label": area, "city_code": "BLR",
                "address": f"{secrets.randbelow(400) + 10}, {area} main road, Bengaluru",
            }  # fmt: skip
            if note:
                body["pay_note"] = note
            return str(_ok(api.post("/v1/jobs", json=body, headers=auth[client]), title)["job_id"])

        def apply(worker: str, job: str, note: str) -> str:
            r = api.post(f"/v1/jobs/{job}/applications", json={"note": note}, headers=auth[worker])
            return str(_ok(r, f"{worker} applies")["application_id"])

        def accept(client: str, app_id: str) -> None:
            _ok(api.post(f"/v1/applications/{app_id}/accept", headers=auth[client]), "accept")

        def pay_unlock(worker: str, app_id: str) -> None:
            order = _ok(
                api.post("/v1/unlocks", json={"application_id": app_id}, headers=auth[worker]),
                "unlock order",
            )
            body, sig = fake.capture(order["gateway_order_id"], order["amount_paise"])
            _ok(
                api.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig}),
                "unlock webhook",
            )

        def chat(app_id: str, lines: list[tuple[str, str]]) -> None:
            relay.drain()
            first = lines[0][0]
            conv = _ok(
                api.get(f"/v1/applications/{app_id}/conversation", headers=auth[first]), "chat"
            )["conversation_id"]
            for who, msg in lines:
                _ok(
                    api.post(f"/v1/conversations/{conv}/messages", json={"body": msg},
                             headers=auth[who]),
                    "message",
                )  # fmt: skip

        def rate(job: str, rater: str, ratee: str, stars: int, comment: str) -> None:
            _ok(
                api.post(f"/v1/jobs/{job}/ratings",
                         json={"ratee_id": str(ids[ratee]), "stars": stars, "comment": comment},
                         headers=auth[rater]),
                "rating",
            )  # fmt: skip

        # ---- the referral: Pooja joined with Divya's code
        divya_code = _ok(api.get("/v1/me/referral", headers=auth["divya"]), "code")["code"]
        _ok(
            api.post("/v1/me/referral", json={"code": divya_code}, headers=auth["pooja"]),
            "use code",
        )

        # ---- finished gigs (moved into past weeks afterwards)
        finished: list[tuple[str, int, list[str]]] = []

        def finished_gig(client: str, area: str, cat: str, title: str, desc: str, pay: int,
                         unit: str, hours: int, workers: list[tuple[str, str]],
                         ratings: list[tuple[str, str, int, str]], weeks_ago: int,
                         talk: list[tuple[str, str]] | None = None) -> None:  # fmt: skip
            job = post(client, area, cat, title, desc, pay, unit, timedelta(days=1), hours,
                       slots=len(workers))  # fmt: skip
            apps = []
            for w, note in workers:
                a = apply(w, job, note)
                accept(client, a)
                pay_unlock(w, a)
                apps.append(a)
            if talk:
                chat(apps[0], talk)
            relay.drain()
            _ok(api.post(f"/v1/jobs/{job}/complete", headers=auth[client]), "complete")
            relay.drain()
            for rater, ratee, stars, comment in ratings:
                rate(job, rater, ratee, stars, comment)
            finished.append((job, weeks_ago, apps))

        finished_gig(
            "priya",
            "Indiranagar",
            "event_staff",
            "Registration desk at a startup meetup",
            "Check in 150 guests, hand out badges, guide people to the hall.",
            90000,
            "day",
            6,
            [("ravi", "Done many meetups, can bring my own laptop.")],
            [
                ("priya", "ravi", 5, "On time and very good with guests."),
                ("ravi", "priya", 5, "Clear brief and lunch was sorted."),
            ],
            5,
        )
        finished_gig(
            "arjun",
            "Koramangala",
            "delivery",
            "Deliver 25 tiffins to offices",
            "Pick up at 12:00 from my kitchen, drop at 6 offices within 3 km.",
            60000,
            "fixed",
            2,
            [("divya", "Have a scooter and an insulated bag.")],
            [
                ("arjun", "divya", 5, "Every box arrived hot. Will hire again."),
                ("divya", "arjun", 4, "Good directions, pickup was a bit late."),
            ],
            4,
        )
        finished_gig(
            "farhan",
            "HSR Layout",
            "other",
            "Weekend barista help at a cafe",
            "Help at the counter on Saturday rush: orders, billing, cleaning tables.",
            25000,
            "hour",
            5,
            [("irfan", "Worked 2 years at a coffee chain.")],
            [
                ("farhan", "irfan", 5, "Knew the machine already. Great help."),
                ("irfan", "farhan", 5, "Friendly team, paid the same day."),
            ],
            3,
        )
        finished_gig(
            "lakshmi",
            "Jayanagar",
            "dog_walking",
            "Evening walks for a senior beagle",
            "45-minute slow walks around the park, 5 evenings.",
            20000,
            "hour",
            1,
            [("ananya", "I walk 3 dogs in Jayanagar already.")],
            [
                ("lakshmi", "ananya", 4, "Gentle with our old boy. Sent photos."),
                ("ananya", "lakshmi", 5, "Lovely family, sweet dog."),
            ],
            2,
        )
        finished_gig(
            "sneha",
            "Whitefield",
            "event_staff",
            "Ushers for a wedding reception",
            "Welcome guests, guide seating, help the caterers. Formal wear.",
            120000,
            "day",
            7,
            [
                ("ravi", "Did 10+ weddings, have formal wear."),
                ("suresh", "Ex-hotel front desk, used to big crowds."),
            ],
            [
                ("sneha", "ravi", 5, "Calm and polite all evening."),
                ("sneha", "suresh", 5, "Very professional."),
                ("suresh", "sneha", 4, "Well organised event."),
            ],
            1,
        )
        # This week: Pooja's FIRST finished gig -> Pooja and Divya each earn a free unlock.
        finished_gig(
            "priya",
            "Indiranagar",
            "event_staff",
            "Product sampling at a mall kiosk",
            "Offer samples of a new juice brand, count takers, keep the kiosk tidy.",
            100000,
            "day",
            6,
            [("pooja", "Did sampling for two FMCG brands.")],
            [("priya", "pooja", 5, "Energetic and honest with the counts.")],
            0,
            talk=[
                ("pooja", "Hi Priya, which gate of the mall should I come to?"),
                ("priya", "Gate 2, near the food court. Ask for the kiosk team."),
                ("pooja", "Got it, see you at 10."),
            ],
        )

        # ---- live gigs
        fest = post(
            "priya",
            "Indiranagar",
            "event_staff",
            "Stage crew for a college fest",
            "Set up chairs and lights, help bands on and off stage. Shoes required.",
            80000,
            "day",
            timedelta(days=1, hours=3),
            8,
            slots=3,
            note="+ lunch and snacks",
        )
        apply("kavya", fest, "Free all day, I volunteered at our fest last year.")
        apply("naveen", fest, "First gig on Gigssy, can lift heavy things.")
        irfan_fest = apply("irfan", fest, "Did stage crew for 3 concerts.")
        accept("priya", irfan_fest)
        pay_unlock("irfan", irfan_fest)
        chat(irfan_fest, [
            ("irfan", "Hi Priya, thanks for accepting! What time should I reach?"),
            ("priya", "Hi Irfan, 8:30 at the main auditorium. Ask for Rohit at the gate."),
            ("irfan", "Perfect. Should I bring gloves?"),
            ("priya", "Yes please, we'll have tape and tools there."),
        ])  # fmt: skip

        lunch = post(
            "arjun",
            "Koramangala",
            "delivery",
            "Lunch delivery, 15 boxes within 3 km",
            "Pickup at 12:15 from my kitchen, 15 boxes to 4 offices nearby.",
            50000,
            "fixed",
            timedelta(days=1, hours=2),
            2,
            dlat=0.003,
        )
        apply("ravi", lunch, "Can do it, I'm nearby at lunch time.")
        accept("arjun", apply("divya", lunch, "Same route as last time, happy to do it."))

        post(
            "lakshmi",
            "Jayanagar",
            "tuition",
            "Maths tuition for class 8",
            "Two one-hour sessions this week at home, CBSE syllabus.",
            50000,
            "hour",
            timedelta(days=2),
            1,
            dlat=0.002,
        )

        flyers = post(
            "farhan",
            "HSR Layout",
            "other",
            "Flyer distribution near HSR BDA complex",
            "Hand out 500 flyers for our new menu at the BDA complex junction.",
            70000,
            "fixed",
            timedelta(hours=20),
            4,
            slots=2,
            dlat=-0.002,
        )
        boost = _ok(
            api.post(
                "/v1/boosts", json={"job_id": flyers, "tier": "urgent"}, headers=auth["farhan"]
            ),
            "boost",
        )
        body, sig = fake.capture(boost["gateway_order_id"], boost["amount_paise"])
        _ok(api.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig}),
            "boost webhook")  # fmt: skip
        apply("pooja", flyers, "I live 5 minutes away, can start right at 9.")
        apply("kavya", flyers, "Available tomorrow morning.")

        post(
            "sneha",
            "Whitefield",
            "event_staff",
            "Welcome desk for a corporate offsite",
            "Greet 80 guests, manage the name tags and the lucky draw.",
            100000,
            "day",
            timedelta(days=3),
            6,
            slots=2,
            note="+ lunch",
            dlat=0.004,
        )

        # ---- a gig cancelled after the unlock -> automatic full refund (BR-12)
        shift = post(
            "arjun",
            "Koramangala",
            "other",
            "Packing help for a house shift",
            "Pack kitchen items into boxes, 4 hours.",
            30000,
            "hour",
            timedelta(days=2),
            4,
            dlat=-0.004,
        )
        sa = apply("suresh", shift, "Helped many friends shift, careful with glass.")
        accept("arjun", sa)
        pay_unlock("suresh", sa)
        relay.drain()
        reason = {"reason": "The shift date moved to next month."}
        _ok(api.post(f"/v1/jobs/{shift}/cancel", json=reason, headers=auth["arjun"]), "cancel")

        # ---- a safety report for the admin queue
        _ok(
            api.post("/v1/reports", json={
                "reported_user_id": str(ids["rahul"]), "reason": "fee_bypass",
                "details": "Asked me on the phone to skip the app and pay him cash to get the job.",
            }, headers=auth["ananya"]),
            "report",
        )  # fmt: skip
        relay.drain()

    # ---- give the finished gigs and the people a history over the past weeks
    with factory.begin() as s:
        for job, weeks, apps in finished:
            if weeks == 0:
                continue
            ago = timedelta(weeks=weeks, days=1)
            jp = {"j": uuid.UUID(job), "d": ago}
            s.execute(
                text(
                    "UPDATE jobs.jobs SET created_at = created_at - :d, starts_at = starts_at - :d,"
                    " ends_at = ends_at - :d, completed_at = completed_at - :d WHERE id = :j"
                ),
                jp,
            )
            s.execute(text("UPDATE jobs.status_history SET changed_at = changed_at - :d "
                           "WHERE job_id = :j"), jp)  # fmt: skip
            s.execute(
                text(
                    "UPDATE jobs.applications SET created_at = created_at - :d, "
                    "decided_at = decided_at - :d, unlocked_at = unlocked_at - :d WHERE job_id = :j"
                ),
                jp,
            )
            for a in apps:
                q = {"a": uuid.UUID(a), "d": ago}
                s.execute(text("UPDATE payments.orders SET created_at = created_at - :d, "
                               "paid_at = paid_at - :d WHERE application_id = :a"), q)  # fmt: skip
                s.execute(text("UPDATE payments.unlocks SET granted_at = granted_at - :d "
                               "WHERE application_id = :a"), q)  # fmt: skip
        for key, p in PEOPLE.items():
            ago = timedelta(weeks=p[7], days=2)
            s.execute(text("UPDATE identity.users SET created_at = created_at - :d WHERE id = :u"),
                      {"u": ids[key], "d": ago})  # fmt: skip
            s.execute(text("UPDATE identity.user_roles SET granted_at = granted_at - :d "
                           "WHERE user_id = :u"), {"u": ids[key], "d": ago})  # fmt: skip
    engine.dispose()
    print(f"Demo data written to the local '{DEMO_DB}' database.")
    print(f"Accounts and the shared demo password: {CREDENTIALS_FILE} (git-ignored).")


if __name__ == "__main__":
    main()
