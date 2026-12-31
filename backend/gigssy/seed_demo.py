"""Fill the LOCAL ``gigssy_demo`` database with a believable Bengaluru marketplace.

    python -m gigssy.seed_demo            (first time, after `alembic upgrade head` on it)
    python -m gigssy.seed_demo --reset    (empty it and fill it again; open gigs age every day)
    python -m gigssy.seed_demo --online   (six people stay online until Ctrl+C)
    python -m gigssy.seed_demo --near 17.3850,78.4867    (gigs around you, not Bengaluru)

Hard rule: it only ever writes to a database named ``gigssy_demo`` on this PC. It takes the
server from ``DATABASE_URL`` and swaps the name itself, so Supabase and the test database can't
be hit. Outside services are switched off for the run (fake payments, no SMS, email or push).

The people and gigs are in ``seed_demo_data.py``. Everything is made through the real API
in-process, so validation, events, chat, alerts, plans and the audit log are the real thing.
Direct SQL is used for one purpose: moving rows back in time, so there is a history.

One password for everybody, new on every run, written to ``backend/.env.demo`` (git-ignored).
"""
# ruff: noqa: E501  (the demo texts are long)

from __future__ import annotations

import argparse
import io
import logging
import os
import secrets
import sys
import time
import uuid
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from PIL import Image, ImageDraw, ImageFont
from sqlalchemy import text

from gigssy.config import get_settings
from gigssy.create_account import write_account
from gigssy.modules.identity.application.use_cases import LEGAL_VERSION
from gigssy.modules.identity.domain.models import check_password_policy
from gigssy.seed_demo_data import AREAS, DONE, OPEN, PEOPLE, Gig
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.shared.kernel import DomainError

DEMO_DB = "gigssy_demo"
LOCAL = {"localhost", "127.0.0.1"}
CREDENTIALS_FILE = Path(__file__).resolve().parents[1] / ".env.demo"
KYC_CONSENT = {"purpose": "kyc_processing", "version": "2026-12c"}
IST = timezone(timedelta(hours=5, minutes=30))
KEEP = ("payments.price_book", "payments.plan_options", "payments.plan_settings")


def demo_url(database_url: str) -> str:
    """The same local server, database ``gigssy_demo``. Anything else is refused."""
    parts = urlsplit(database_url)
    if parts.hostname not in LOCAL:
        sys.exit("Refusing: DATABASE_URL is not the local Docker database.")
    return urlunsplit(parts._replace(path=f"/{DEMO_DB}"))


def _password() -> str:
    words = ("Mango", "Monsoon", "Jasmine", "Coconut", "Peacock", "Tamarind", "Cardamom")
    while True:
        pw = f"{secrets.choice(words)}@{secrets.choice(words)}{secrets.randbelow(9000) + 1000}"
        try:
            for p in PEOPLE.values():
                check_password_policy(pw, p.phone, p.email)
            return pw
        except DomainError:
            continue


def _picture(label: str, size: tuple[int, int], seed: str, big: bool = False) -> bytes:
    """A plain coloured JPEG with a label. ID pictures say SAMPLE: nobody's real document."""
    colours = ["#C2521D", "#1F6F6B", "#6B4EA0", "#2F5D9B", "#A03B5B", "#4B7A2B"]
    img = Image.new("RGB", size, colours[sum(map(ord, seed)) % len(colours)])
    font = ImageFont.load_default(size=size[1] // (2 if big else 12))
    ImageDraw.Draw(img).multiline_text(
        (size[0] / 2, size[1] / 2), label, fill="white", font=font, anchor="mm", align="center"
    )
    out = io.BytesIO()
    img.save(out, "JPEG", quality=85)
    return out.getvalue()


class Demo:
    """The API as each person uses it, plus "move this back in time"."""

    def __init__(self, api: Any, factory: Any, ids: dict[str, uuid.UUID], password: str) -> None:
        self.api, self.factory, self.ids = api, factory, ids
        state = api.app.state
        self.container, self.relay = state.container, state.container.relay
        self.fake = state.payments.gateways.get("fake")
        self.shift_area = (0.0, 0.0)
        self.auth = {}
        for key, p in PEOPLE.items():
            tok = self.call(None, "POST", "/v1/auth/password/login",
                            {"identifier": p.email, "password": password})  # fmt: skip
            self.auth[key] = {"Authorization": f"Bearer {tok['access_token']}"}

    def call(self, who: str | None, method: str, path: str, body: Any = None) -> Any:
        headers = {"Idempotency-Key": str(uuid.uuid4())} | (self.auth[who] if who else {})
        r = self.api.request(method, path, json=body, headers=headers)
        if r.status_code >= 300:
            sys.exit(f"{who}: {method} {path} failed ({r.status_code}): {r.text}")
        return r.json() if r.content else None

    def sql(self, statement: str, **params: Any) -> Any:
        with self.factory.begin() as s:
            result = s.execute(text(statement), params)
            return result.scalars().all() if result.returns_rows else None

    def upload(self, who: str, purpose: str, data: bytes) -> str:
        up = self.call(who, "POST", "/v1/media/upload-url",
                       {"purpose": purpose, "content_type": "image/jpeg", "size_bytes": len(data)})  # fmt: skip
        r = self.api.put(up["upload_url"], content=data, headers={"Content-Type": "image/jpeg"})
        if r.status_code >= 300:
            sys.exit(f"upload failed ({r.status_code}): {r.text}")
        self.call(who, "POST", f"/v1/media/{up['media_id']}/complete")
        return str(up["media_id"])

    # ------------------------------------------------------------ gigs
    def post(self, g: Gig, start: datetime, slots: int | None = None, **extra: Any) -> str:
        lat, lng = AREAS[g.area]
        jitter = [(secrets.randbelow(120) - 60) / 10_000 for _ in range(2)]
        body = {
            "category_code": g.category, "title": g.title, "description": g.text,
            "pay_amount_paise": g.rupees * 100, "pay_unit": g.unit, "pay_note": g.note,
            "slots": slots or g.slots, "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=g.hours)).isoformat(),
            "lat": round(lat + self.shift_area[0] + jitter[0], 6),
            "lng": round(lng + self.shift_area[1] + jitter[1], 6),
            "area_label": g.area, "city_code": "BLR",
            "address": f"{secrets.randbelow(400) + 10}, {g.area}, Bengaluru (demo address)",
        } | extra  # fmt: skip
        return str(self.call(g.client, "POST", "/v1/jobs", body)["job_id"])

    def apply(self, worker: str, job: str, note: str) -> str:
        r = self.call(worker, "POST", f"/v1/jobs/{job}/applications", {"note": note})
        return str(r["application_id"])

    def accept(self, client: str, app: str) -> None:
        self.call(client, "POST", f"/v1/applications/{app}/accept")

    def hire(self, client: str, job: str, worker: str, note: str) -> str:
        """Apply, accept, open the contact: the worker can now see the address and chat freely."""
        app = self.apply(worker, job, note)
        self.accept(client, app)
        self.call(worker, "POST", "/v1/unlocks", {"application_id": app})
        self.relay.drain()
        return app

    def chat(self, app: str, lines: list[tuple[str, str]]) -> None:
        self.relay.drain()
        path = f"/v1/applications/{app}/conversation"
        conv = self.call(lines[0][0], "GET", path)["conversation_id"]
        for who, line in lines:
            self.call(who, "POST", f"/v1/conversations/{conv}/messages", {"body": line})

    def pay(self, gateway_order_id: str, paise: int) -> None:
        body, sig = self.fake.capture(gateway_order_id, paise)
        r = self.api.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig})
        if r.status_code >= 300:
            sys.exit(f"payment failed ({r.status_code}): {r.text}")

    def boost(self, client: str, job: str, tier: str) -> None:
        o = self.call(client, "POST", "/v1/boosts", {"job_id": job, "tier": tier})
        self.pay(o["gateway_order_id"], o["amount_paise"])
        self.relay.drain()

    def back(self, job: str, start: datetime, made: timedelta) -> None:
        """Move a gig and all that belongs to it: it starts at ``start``, and what people did
        about it (applying, chatting, paying) happened ``made`` earlier than it really did."""
        p = {"j": uuid.UUID(job), "d": made}
        apps = "(SELECT id FROM jobs.applications WHERE job_id = :j)"
        orders = f"(SELECT id FROM payments.orders WHERE job_id = :j OR application_id IN {apps})"
        chats = "(SELECT id FROM chat.conversations WHERE job_id = :j)"
        moves = [
            ("jobs.applications", "created_at decided_at unlocked_at arrived_at", "job_id = :j"),
            ("jobs.status_history", "changed_at", "job_id = :j"),
            ("payments.ledger_entries", "created_at", f"order_id IN {orders}"),
            ("payments.payments", "created_at captured_at", f"order_id IN {orders}"),
            ("payments.boosts", "starts_at ends_at", "job_id = :j"),
            ("payments.unlocks", "granted_at", "job_id = :j"),
            ("payments.orders", "created_at paid_at", f"job_id = :j OR application_id IN {apps}"),
            ("chat.messages", "created_at", f"conversation_id IN {chats}"),
            ("chat.conversations", "created_at last_message_at", "job_id = :j"),
            ("reviews.ratings", "created_at", "job_id = :j"),
            ("safety.strikes", "created_at", "job_id = :j"),
            ("notify.inbox", "created_at pushed_at", "data->>'job_id' = CAST(:j AS text)"),
        ]
        with self.factory.begin() as s:
            for table, columns, where in moves:
                sets = ", ".join(f"{c} = {c} - :d" for c in columns.split())
                s.execute(text(f"UPDATE {table} SET {sets} WHERE {where}"), p)
            s.execute(
                text(
                    "UPDATE jobs.jobs SET created_at = created_at - :d, starts_at = :s, "
                    "ends_at = :s + (ends_at - starts_at), completed_at = completed_at - :d, "
                    "cancelled_at = cancelled_at - :d WHERE id = :j"
                ),
                p | {"s": start},
            )

    def finished_at_its_end(self, job: str) -> None:
        """The client pressed "Mark as done" 20 minutes after the end; ratings came 2 h later."""
        j = uuid.UUID(job)
        self.sql(
            "UPDATE jobs.jobs SET completed_at = ends_at + interval '20 min' WHERE id = :j", j=j
        )
        for table, col, where, offset in (
            ("jobs.status_history", "changed_at", "AND x.to_status = 'completed'", "20 min"),
            ("jobs.status_history", "changed_at", "AND x.to_status = 'in_progress'", "19 min"),
            ("reviews.ratings", "created_at", "", "2 hours"),
        ):
            self.sql(f"UPDATE {table} x SET {col} = j.ends_at + interval '{offset}' "
                     f"FROM jobs.jobs j WHERE j.id = x.job_id AND j.id = :j {where}", j=j)  # fmt: skip


def _accounts(settings: Any, factory: Any, password: str) -> dict[str, uuid.UUID]:
    ids: dict[str, uuid.UUID] = {}
    for key, p in PEOPLE.items():
        user, _ = write_account(
            settings, factory, p.phone, p.name, p.email, p.role, "BLR", password
        )
        ids[key] = user.id
    with factory.begin() as s:  # before anything else: the free 30 days start on the joining day
        for key, p in PEOPLE.items():
            q = {"u": ids[key], "d": timedelta(days=p.joined, hours=2)}
            s.execute(
                text("UPDATE identity.users SET created_at = created_at - :d WHERE id = :u"), q
            )
            s.execute(text("UPDATE identity.user_roles SET granted_at = granted_at - :d "
                           "WHERE user_id = :u"), q)  # fmt: skip
    return ids


def _profiles(d: Demo) -> None:
    for key, p in PEOPLE.items():
        if p.role != "app":
            continue
        d.call(key, "PATCH", "/v1/me", {"bio": p.bio, "home_city_code": "BLR"})
        d.call(key, "PUT", "/v1/me/roles", {"roles": ["client", "freelancer"]})
        d.call(key, "PUT", "/v1/me/skills", {"category_codes": list(p.skills)})
        d.call(key, "POST", "/v1/me/legal", {"version": LEGAL_VERSION})
        initials = "".join(w[0] for w in p.name.split())
        photo = d.upload(key, "avatar", _picture(initials, (400, 400), key, big=True))
        d.call(key, "PUT", "/v1/me/avatar", {"media_id": photo})
        if p.skills:
            lat, lng = AREAS[p.area]
            d.call(key, "PUT", "/v1/me/notification-prefs", {
                "push_enabled": True, "job_alert_radius_km": 10, "max_job_pushes_per_day": 20,
                "alert_lat": lat + d.shift_area[0], "alert_lng": lng + d.shift_area[1],
            })  # fmt: skip


def _checks(d: Demo) -> None:
    """ID checks as people send them and Anjali (reviewer) decides them."""
    for key, p in PEOPLE.items():
        if p.role != "app" or p.kyc == "none":
            continue
        d.call(key, "POST", "/v1/me/consents", KYC_CONSENT)
        front = d.upload(
            key, "kyc_id_front", _picture(f"SAMPLE ID\n{p.name}\nDEMO ONLY", (900, 560), key)
        )
        selfie = d.upload(key, "kyc_selfie", _picture(f"SAMPLE SELFIE\n{p.name}", (600, 800), key))
        body = {"id_type": "aadhaar", "id_last4": p.phone[-4:],
                "front_media_id": front, "selfie_media_id": selfie}  # fmt: skip
        d.call(key, "POST", "/v1/kyc/submissions", body)
        sub = d.sql("SELECT id FROM trust.kyc_submissions WHERE user_id = :u", u=d.ids[key])[0]
        if p.kyc != "review":
            no = {
                "approve": False,
                "reject_reason": "blurry",
                "note": "The ID photo can't be read.",
            }
            answer = {"approve": True} if p.kyc == "verified" else no
            d.call("anjali", "POST", f"/admin/v1/kyc/{sub}/decision", answer)
            age = timedelta(days=p.joined)
            d.sql("UPDATE trust.kyc_submissions SET submitted_at = submitted_at - :d - interval '5 h', "
                  "decided_at = decided_at - :d WHERE id = :i", i=sub, d=age)  # fmt: skip
        else:
            d.sql("UPDATE trust.kyc_submissions SET submitted_at = submitted_at - interval '7 h' "
                  "WHERE id = :i", i=sub)  # fmt: skip
    d.relay.drain()


def _plans(d: Demo) -> None:
    """Workers pay for a plan (test money). New days follow the free ones, as in the app."""
    d.call("divya", "GET", "/v1/me/plan")
    code = d.call("divya", "GET", "/v1/me/referral")["code"]
    # A code counts within 7 days of joining, so Pooja enters it "on her first day".
    joined = "UPDATE identity.users SET created_at = now() - :d WHERE id = :u"
    d.sql(joined, d=timedelta(0), u=d.ids["pooja"])
    d.call("pooja", "POST", "/v1/me/referral", {"code": code})
    d.sql(joined, d=timedelta(days=PEOPLE["pooja"].joined, hours=2), u=d.ids["pooja"])
    d.call("kiran", "POST", "/v1/me/referral", {"code": code})
    for key, p in PEOPLE.items():
        if p.role == "app" and p.skills:
            d.call(key, "GET", "/v1/me/plan")  # opens the free 30 days
        if p.plan is None:
            continue
        plan, ago = p.plan
        o = d.call(key, "POST", "/v1/plan/orders", {"plan": plan})
        d.pay(o["gateway_order_id"], o["amount_paise"])
        q = {"o": uuid.UUID(o["order_id"]), "d": timedelta(days=ago)}
        for table, columns, where in (
            ("payments.ledger_entries", "created_at", "order_id = :o"),
            ("payments.payments", "created_at captured_at", "order_id = :o"),
            ("payments.plan_grants", "created_at", "order_id = :o"),
            ("payments.orders", "created_at paid_at", "id = :o"),
        ):
            sets = ", ".join(f"{c} = {c} - :d" for c in columns.split())
            d.sql(f"UPDATE {table} SET {sets} WHERE {where}", **q)
        d.sql("UPDATE payments.webhook_events SET received_at = received_at - :d, "
              "processed_at = processed_at - :d WHERE payload->>'order_id' = :g",
              g=o["gateway_order_id"], d=q["d"])  # fmt: skip
        d.sql(
            """
            WITH w AS (SELECT ends_at FROM payments.plan_grants WHERE user_id = :u AND source = 'welcome')
            UPDATE payments.plan_grants g SET
              starts_at = greatest(g.created_at, (SELECT ends_at FROM w)),
              ends_at = greatest(g.created_at, (SELECT ends_at FROM w)) + g.days * interval '1 day'
            WHERE g.order_id = :o
            """, u=d.ids[key], o=q["o"])  # fmt: skip
        d.sql("UPDATE payments.plan_access SET access_until = (SELECT max(ends_at) "
              "FROM payments.plan_grants WHERE user_id = :u) WHERE user_id = :u", u=d.ids[key])  # fmt: skip
    d.relay.drain()


def _finished(d: Demo, at: Callable[[int, int], datetime]) -> dict[str, tuple[str, dict[str, str]]]:
    """Past gigs, oldest first. Returns title -> (job id, worker -> application id)."""
    made: dict[str, tuple[str, dict[str, str]]] = {}
    for g in DONE:
        # Posted for tomorrow, then moved back.
        job = d.post(g, at(1, g.at), slots=len(g.hires))
        if g.title.startswith("Ushers"):
            d.boost(g.client, job, "wide")
        apps = {h.worker: d.hire(g.client, job, h.worker, h.note) for h in g.hires}
        first = g.hires[0]
        d.chat(apps[first.worker], [
            (first.worker, f"Hello! Thanks for choosing me. Is {g.at}:00 the right time?"),
            (g.client, f"Yes, {g.at}:00 at {g.area}. The address is on the gig page."),
            (first.worker, "Got it, see you there."),
        ])  # fmt: skip
        d.sql("UPDATE jobs.jobs SET starts_at = starts_at - interval '2 days', "
              "ends_at = ends_at - interval '2 days' WHERE id = :j", j=uuid.UUID(job))  # fmt: skip
        d.call(g.client, "POST", f"/v1/jobs/{job}/complete")
        d.relay.drain()
        for h in g.hires:
            for rater, ratee, given in (
                (g.client, h.worker, h.by_client),
                (h.worker, g.client, h.by_worker),
            ):
                if given:
                    d.call(rater, "POST", f"/v1/jobs/{job}/ratings",
                           {"ratee_id": str(d.ids[ratee]), "stars": given[0], "comment": given[1]})  # fmt: skip
        d.relay.drain()
        start = at(-g.day, g.at)
        d.back(job, start, timedelta(days=g.day + 1))
        d.finished_at_its_end(job)
        for h in g.hires:
            if h.paid:
                d.call(h.worker, "PUT", f"/v1/me/earnings/{apps[h.worker]}/received")
                d.sql("UPDATE jobs.applications a SET pay_received_at = j.ends_at + interval '3 h' "
                      "FROM jobs.jobs j WHERE j.id = a.job_id AND a.id = :a",
                      a=uuid.UUID(apps[h.worker]))  # fmt: skip
        made[g.title] = (job, apps)
    return made


def _open(d: Demo, at: Callable[[int, int], datetime]) -> dict[str, tuple[str, dict[str, str]]]:
    made: dict[str, tuple[str, dict[str, str]]] = {}
    for g in OPEN:
        job = d.post(g, at(g.day, g.at))
        made[g.title] = (job, {w: d.apply(w, job, note) for w, note in g.waiting.items()})
    d.relay.drain()
    return made


def _running(d: Demo, at: Callable[[int, int], datetime], now: datetime) -> dict[str, str]:
    """Gigs in every state between "posted" and "finished", mostly for Priya and Ravi."""
    out: dict[str, str] = {}
    hour = now.replace(minute=0, second=0, microsecond=0)

    def gig(
        client: str, area: str, cat: str, title: str, text_: str, rupees: int, hours: int
    ) -> Gig:
        return Gig(client, area, cat, title, text_, rupees, "day", hours, 0, 0)

    # Going on right now: started half an hour ago, the worker said "I've arrived".
    for client, area, cat, title, body, worker in (
        ("priya", "Indiranagar", "event_staff", "Help desk at a design exhibition", "Answer questions and guide visitors through two halls.", "ravi"),
        ("vikram", "Bellandur", "driving", "Deliver sofas with our mini truck", "Four stops across the city. A helper comes along.", "manju"),
        ("anita", "Malleshwaram", "home_cook", "Cook a festive lunch for eight", "Puliyogare, kosambari and holige.", "kamala"),
    ):  # fmt: skip
        g = gig(client, area, cat, title, body, 1000, 6)
        job = d.post(g, now + timedelta(minutes=80))
        app = d.hire(client, job, worker, "Free today and close by.")
        d.chat(app, [(client, "Please come to the main entrance."), (worker, "On my way!")])
        d.back(job, now - timedelta(minutes=30), timedelta(days=1))
        d.call(worker, "PUT", f"/v1/applications/{app}/arrived")
        out[title] = job

    # Over since last evening, but the client hasn't pressed "Mark as done" yet.
    g = gig(
        "arjun",
        "Koramangala",
        "delivery",
        "Evening snack box deliveries",
        "30 boxes to three offices.",
        600,
        3,
    )
    job = d.post(g, at(1, 16))
    d.hire("arjun", job, "divya", "Scooter ready.")
    d.back(job, at(-1, 16), timedelta(days=2))

    # Hired for tomorrow: contact open; and accepted, contact not opened yet.
    g = gig(
        "sneha",
        "Whitefield",
        "event_staff",
        "Ushers for a sangeet evening",
        "Welcome 150 guests and guide seating.",
        1100,
        5,
    )
    job = d.post(g, at(1, 17), slots=2)
    app = d.hire("sneha", job, "suresh", "Did your last two events, happy to come again.")
    d.accept("sneha", d.apply("ravi", job, "Formal wear ready, can stay late."))
    d.chat(
        app,
        [("suresh", "Same dress code as last time?"), ("sneha", "Yes, black and white please.")],
    )
    out["ushers"] = job
    g = gig(
        "priya",
        "Indiranagar",
        "photo_video",
        "Photographer for a product launch",
        "Two hours, 60 edited pictures.",
        4000,
        3,
    )
    job = d.post(g, at(2, 18))
    app = d.hire("priya", job, "nandini", "I shot two launches this year.")
    d.chat(
        app,
        [
            ("nandini", "Is there a stage light or should I bring one?"),
            ("priya", "There is one, but bring yours to be safe."),
        ],
    )

    # Ravi: declined, withdrawn, client cancelled. The last one gives Sanjay a pattern (Signals).
    g = gig(
        "farhan",
        "HSR Layout",
        "catering",
        "Serve coffee at an office event",
        "Pour and serve for 70 people.",
        800,
        3,
    )
    job = d.post(g, at(3, 10), slots=1)
    d.call(
        "farhan",
        "POST",
        f"/v1/applications/{d.apply('ravi', job, 'Can carry trays all day.')}/decline",
    )
    d.hire("farhan", job, "irfan", "I know your machine.")
    g = gig(
        "deepa",
        "MG Road",
        "promoter",
        "Stand at the sale banner",
        "Invite people into the shop.",
        600,
        5,
    )
    job = d.post(g, at(3, 12))
    d.call("ravi", "POST", f"/v1/applications/{d.apply('ravi', job, 'Interested.')}/withdraw")
    for n, (title, worker) in enumerate((
        ("Packing help for an office move", "mahesh"),
        ("Carry files to the new office", "divya"),
        ("Set up chairs for a team day", "ravi"),
    )):  # fmt: skip
        cat = (
            "movers_helper"
            if worker == "mahesh"
            else "event_staff"
            if worker == "ravi"
            else "other"
        )
        job = d.post(
            gig(
                "sanjay", "Koramangala", cat, title, "Half a day of lifting and arranging.", 700, 4
            ),
            at(2, 10),
        )
        d.hire("sanjay", job, worker, "Available.")
        d.call("sanjay", "POST", f"/v1/jobs/{job}/cancel", {"reason": "The date moved."})
        d.relay.drain()
        d.back(job, at(-3 * n - 1, 10), timedelta(days=3 * n + 3))

    # Nobody hired before the start: expires by itself.
    job = d.post(
        gig(
            "priya",
            "Indiranagar",
            "decoration",
            "Stage backdrop for a farewell",
            "Cloth backdrop with lights.",
            900,
            4,
        ),
        at(1, 9),
    )
    d.back(job, at(-1, 9), timedelta(days=3))
    d.container.jobs.expire_due()()

    # No-shows: Prakash twice (he can't apply for a week), Harish once (staff take it back).
    for days, client, area, cat, worker, title in (
        (6, "arjun", "Koramangala", "delivery", "prakash", "Deliver sweets to 12 homes"),
        (3, "priya", "Indiranagar", "event_staff", "prakash", "Badge desk at a tech talk"),
        (5, "ramesh", "Whitefield", "gardening", "harish", "Mow the society lawn"),
    ):
        job = d.post(
            gig(client, area, cat, title, "Please be on time, the slot is short.", 700, 4),
            at(1, 10),
        )
        app = d.hire(client, job, worker, "I will be there.")
        d.back(job, at(-days, 10), timedelta(days=days + 1))
        d.call(client, "POST", f"/v1/jobs/{job}/no-show", {"application_id": app})
        d.relay.drain()
        d.sql("UPDATE safety.strikes SET created_at = :t WHERE job_id = :j",
              t=at(-days, 11), j=uuid.UUID(job))  # fmt: skip
        out[title] = job
    strike = d.sql("SELECT id FROM safety.strikes WHERE user_id = :u", u=d.ids["harish"])[0]
    d.call(
        "meera",
        "POST",
        f"/admin/v1/no-shows/{strike}/void",
        {"note": "He sent a photo at the gate; it was locked."},
    )
    d.container.jobs.expire_due()()

    # Two favourites hear about this one first (open to all after 30 minutes).
    g = gig(
        "priya",
        "Indiranagar",
        "event_staff",
        "VIP lounge host at a concert",
        "Welcome guests to the lounge.",
        1500,
        6,
    )
    d.post(g, hour + timedelta(days=4), slots=2, invite=[str(d.ids["ravi"]), str(d.ids["pooja"])])
    d.relay.drain()
    return out


def _extras(d: Demo, done: Any, live: Any, running: dict[str, str]) -> None:
    """What people do around the gigs: boosts, saved gigs, goals, drafts, cases, reports."""
    d.boost("farhan", live["Hand out cafe flyers near BDA complex"][0], "urgent")
    d.boost("deepa", live["Counter help for the year-end sale"][0], "wide")

    for title in ("Counter help for the year-end sale", "Queue helper for a cafe pop-up",
                  "Serving staff for an engagement dinner"):  # fmt: skip
        d.call("ravi", "PUT", f"/v1/me/saved-jobs/{live[title][0]}")
    d.call("ravi", "PUT", "/v1/me/goal", {"monthly_paise": 1_200_000})
    d.call("divya", "PUT", "/v1/me/goal", {"monthly_paise": 800_000})
    for who, week in (
        ("ravi", ["fri_evening", "sat_morning", "sat_afternoon", "sat_evening", "sun_morning"]),
        ("ananya", ["mon_morning", "wed_morning", "fri_morning"]),
    ):
        d.call(who, "PUT", "/v1/me/availability", {"available_today": True, "week": week})
    form = {"category_code": "catering", "title": "Snack counter at a flea market",
            "description": "Serve chaat and juice, keep the counter clean.", "pay": "850",
            "pay_unit": "day", "slots": 2, "area_label": "Indiranagar"}  # fmt: skip
    d.call("priya", "PUT", f"/v1/me/job-drafts/{uuid.uuid4()}", {"step": 2, "form": form})

    def ident(who: str) -> str:
        return str(d.ids[who])

    # Reports: three waiting (two about Rahul, a fraud signal), one of each decision.
    def report(by: str, about: str, reason: str, details: str) -> str:
        r = d.call(by, "POST", "/v1/reports",
                   {"reported_user_id": ident(about), "reason": reason, "details": details})  # fmt: skip
        return str(r["report_id"])

    report(
        "ananya", "rahul", "fee_bypass", "Asked me to skip the app and pay him cash to get the job."
    )
    report("divya", "rahul", "fee_bypass", "Wanted money on UPI before giving me work.")
    report("shalini", "imran", "fake_profile", "The photo is of somebody else.")
    for rid, body in (
        (report("mahesh", "sanjay", "other", "Changed the pay after the work was done."),
         {"action": "warn", "note": "First time. Told him the agreed pay stands."}),
        (report("arjun", "bharath", "unsafe", "Rode off with two boxes and shouted at my cook."),
         {"action": "suspend", "note": "Confirmed by two people.", "duration_days": 14}),
        (report("farhan", "kavya", "no_show", "Did not answer my call."),
         {"action": "dismiss", "note": "She was never hired for that gig."}),
    ):  # fmt: skip
        d.call("meera", "POST", f"/admin/v1/reports/{rid}/resolve", body)
    d.call("mahesh", "POST", "/v1/blocks", {"blocked_user_id": ident("sanjay")})

    # Cases: one new, one waiting for the person, two decided.
    def case(who: str, job: str, kind: str, message: str) -> str:
        body = {"job_id": job, "kind": kind, "message": message}
        return str(d.call(who, "POST", "/v1/disputes", body)["dispute_id"])

    case("mahesh", done["Shift office desks to the next floor"][0], "not_paid",
         "I worked the whole day but he has paid only half of the 900 rupees.")  # fmt: skip
    c = case("ravi", done["Buffet service for a birthday lunch"][0], "gig_different",
             "The gig said three hours of service but it took almost seven.")  # fmt: skip
    d.call("karthik", "POST", f"/admin/v1/disputes/{c}/assign")
    d.call("karthik", "POST", f"/admin/v1/disputes/{c}/reply",
           {"message": "Sorry to hear that. When did you arrive and when did you leave?"})  # fmt: skip
    c = case("harish", running["Mow the society lawn"], "no_show",
             "I was at the gate at 10 but it was locked and nobody picked up.")  # fmt: skip
    d.call("meera", "POST", f"/admin/v1/disputes/{c}/resolve",
           {"outcome": "upheld", "message": "You are right. We removed the no-show."})  # fmt: skip
    c = case("prakash", running["Badge desk at a tech talk"], "no_show",
             "I was only a little late that day, please remove it.")  # fmt: skip
    d.call("meera", "POST", f"/admin/v1/disputes/{c}/resolve",
           {"outcome": "rejected", "message": "The client waited two hours. The no-show stays."})  # fmt: skip

    # Refunds: one waiting for a second admin, one rejected, one paid back.
    for who, reason, note, decision in (
        ("mahesh", "goodwill", "App was down on his first day.", None),
        ("harish", "other", "Asked for a refund after using the plan.", "reject"),
        ("joseph", "duplicate", "Paid twice by mistake.", "approve"),
    ):
        pay, paise = d.sql("SELECT p.id FROM payments.payments p JOIN payments.orders o "
                           "ON o.id = p.order_id WHERE o.user_id = :u", u=d.ids[who])[0], 5900  # fmt: skip
        d.call("meera", "POST", "/admin/v1/refunds",
               {"payment_id": str(pay), "amount_paise": paise, "reason": reason, "note": note})  # fmt: skip
        rid = d.sql("SELECT id FROM payments.refunds WHERE payment_id = :p", p=pay)[0]
        if decision:
            d.call("karthik", "POST", f"/admin/v1/refunds/{rid}/{decision}")
    d.container.payments.process_refunds()()

    d.call("meera", "POST", f"/admin/v1/users/{ident('geeta')}/plan/grant",
           {"days": 14, "reason": "ID check took longer than promised."})  # fmt: skip
    rating = d.sql("SELECT id FROM reviews.ratings WHERE rater_id = :r AND ratee_id = :e",
                   r=d.ids["ravi"], e=d.ids["sneha"])[0]  # fmt: skip
    d.call("meera", "PUT", f"/admin/v1/ratings/{rating}/moderation",
           {"decision": "kept", "note": "Fair comment."})  # fmt: skip
    d.call("rohan", "POST", "/v1/me/deletion-request")
    # Someone who isn't the payment company: refused, and listed in the webhook log.
    d.api.post("/v1/webhooks/fake", content=b"{}", headers={"X-Razorpay-Signature": "wrong"})
    d.container.payments.plan_reminders()()
    d.relay.drain()


def _staff_work(d: Demo, live: Any) -> None:
    """One example of everything staff can do since Dec 2026 (A2 to A10), done or still waiting."""

    def user(who: str, path: str) -> str:
        return f"/admin/v1/users/{d.ids[who]}/{path}"

    # A2: questions that are not about a gig. One waits, one is being answered.
    ask = {"kind": "payment", "message": "I paid for a month yesterday. When does it start?"}
    d.call("kavya", "POST", "/v1/disputes", ask)
    ask = {"kind": "account", "message": "How can I change my phone number? I lost the old SIM."}
    c = d.call("naveen", "POST", "/v1/disputes", ask)["dispute_id"]
    d.call("meera", "POST", f"/admin/v1/disputes/{c}/assign")
    d.call("meera", "POST", f"/admin/v1/disputes/{c}/reply",
           {"message": "Do you still have the email you signed up with?"})  # fmt: skip

    # A3: evidence is kept although the account was reported. A4: waits for a second admin.
    d.call("meera", "POST", user("bharath", "holds"),
           {"reason": "Police asked us to keep the records of the missing boxes.", "days": 90})  # fmt: skip
    d.call("meera", "POST", user("naveen", "contact/remove-phone"),
           {"reason": "Lost the SIM. Signed up again with the same email, ID compared."})  # fmt: skip

    # A6: a gig taken out of the feed. A7: a text that broke the rules.
    d.call("karthik", "POST", f"/admin/v1/jobs/{live['Hand out cafe flyers near BDA complex'][0]}/hide",
           {"reason": "Asks people to pay for the flyers first. Waiting for the client's answer."})  # fmt: skip
    d.call("rahul", "PATCH", "/v1/me", {"bio": "Pay me 500 on UPI first, then you get the job."})
    d.call("karthik", "POST", user("rahul", "profile/remove"),
           {"parts": ["bio"], "reason": "Asks workers for money."})  # fmt: skip

    # A8: an order nobody paid. "Ask the bank now" on the Orders page answers "not paid".
    d.call("pooja", "POST", "/v1/plan/orders", {"plan": "month"})

    # A9: a message to one person, an announcement that went out, one that waits.
    d.call("meera", "POST", user("mahesh", "messages"),
           {"title": "Your unpaid 450 rupees", "body": "We are talking to the client and will write to you in your case by tomorrow evening."})  # fmt: skip
    sent = d.call("meera", "POST", "/admin/v1/announcements",
                  {"title": "New Year's Eve: more gigs than usual", "city_code": "BLR", "role": "freelancer", "push": False,
                   "body": "Many clients in Bengaluru look for event staff and drivers until 2 January. Set yourself free today to be found."})  # fmt: skip
    d.call("karthik", "POST", f"/admin/v1/announcements/{sent['announcement_id']}/decision", {"approve": True})  # fmt: skip
    d.container.notifications.staff_messages().send_due()
    d.call("karthik", "POST", "/admin/v1/announcements",
           {"title": "Short pause on Sunday night", "city_code": None, "role": None, "push": True,
            "body": "Gigssy is off from 2:00 to 2:30 am on Sunday for an update. Gigs and chats stay as they are."})  # fmt: skip

    # A10: notes for the next colleague, and two items somebody already has.
    for by, about, note in (
        ("anjali", "kiran", "ID photo is dark but readable. Compared the number twice."),
        ("meera", "rahul", "Third complaint about asking for money. Suspend at the next one."),
        ("karthik", "rahul", "Called him on 28 Dec, says it was a misunderstanding."),
        ("meera", "mahesh", "Polite, sends good screenshots. Prefers Hindi."),
    ):
        d.call(by, "POST", user(about, "notes"), {"body": note})
    waiting = {q["queue"]: q for q in reversed(d.call("meera", "GET", "/admin/v1/decisions"))}
    for by, queue in (("anjali", "kyc"), ("meera", "report")):
        d.call(by, "PUT", f"/admin/v1/decisions/{queue}/{waiting[queue]['item_id']}/owner")
    d.relay.drain()

    # Last seen: minutes to days ago. Two people hide it (staff still see it). Green dots need a
    # running app, or `python -m gigssy.seed_demo --online` in a terminal of its own.
    for n, key in enumerate(k for k, p in PEOPLE.items() if p.role == "app"):
        d.sql("INSERT INTO chat.presence (user_id, last_seen_at) VALUES (:u, now() - :d) "
              "ON CONFLICT (user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at",
              u=d.ids[key], d=timedelta(minutes=7 * n * n + 3))  # fmt: skip
    d.sql("UPDATE chat.presence SET hidden = true WHERE user_id = ANY(:u)",
          u=[d.ids["divya"], d.ids["sneha"]])  # fmt: skip


ONLINE = ("priya", "ravi", "divya", "arjun", "kavya", "suresh")


def _stay_online(factory: Any) -> None:
    """Six people "have the app open" until Ctrl+C: what a phone does every 25 seconds."""
    names = ", ".join(PEOPLE[k].name for k in ONLINE)
    print(f"Online until you press Ctrl+C: {names}", flush=True)
    try:
        while True:
            with factory.begin() as s:
                s.execute(
                    text(
                        "UPDATE chat.presence SET last_seen_at = now() WHERE user_id IN "
                        "(SELECT u.id FROM identity.users u WHERE u.display_name = ANY(:n))"
                    ),
                    {"n": [PEOPLE[k].name for k in ONLINE]},
                )
            time.sleep(20)
    except KeyboardInterrupt:
        print("Offline again.")


def _empty(factory: Any) -> None:
    with factory.begin() as s:
        tables = s.execute(
            text(
                "SELECT schemaname || '.' || tablename FROM pg_tables WHERE schemaname IN "
                "('identity','trust','jobs','payments','reviews','safety','chat','notify','media','ops')"
            )
        ).scalars()
        names = [t for t in tables if t not in KEEP]
        s.execute(text(f"TRUNCATE {', '.join(names)} RESTART IDENTITY"))


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Fill the local gigssy_demo database.")
    ap.add_argument("--reset", action="store_true", help="empty gigssy_demo first")
    ap.add_argument(
        "--online", action="store_true", help="keep six people online, change nothing else"
    )
    ap.add_argument("--near", help="LAT,LNG: put the gigs around this point")
    args = ap.parse_args(argv)
    os.environ.pop("DB_TARGET", None)
    get_settings.cache_clear()
    base = get_settings()
    settings = replace(
        base, app_env="local", database_url=demo_url(base.database_url), database_direct_url="",
        payment_gateway="fake", kyc_provider="mock", storage_backend="local", redis_url="",
        sms_provider="console", push_provider="console", email_provider="console",
        otp_channel="sms", map_geocoding_provider="none", map_routing_provider="none",
        address_visible_from=None, sentry_dsn="", staff_second_step=False,
    )  # fmt: skip
    engine = create_sync_db_engine(settings.database_url)
    factory = create_sync_session_factory(engine)
    if args.online:
        _stay_online(factory)
        return
    if args.reset:
        _empty(factory)
    with factory() as s:
        if s.execute(text("SELECT count(*) FROM identity.users")).scalar_one():
            sys.exit(f"'{DEMO_DB}' already has data; run again with --reset to replace it.")

    password = _password()
    ids = _accounts(settings, factory, password)
    lines = [
        "# People in the LOCAL gigssy_demo database (gigssy.seed_demo). Not real people.",
        "# Sign in with the email or the phone number, and this password:",
        f"DEMO_PASSWORD={password}",
    ] + [
        f"# {p.name:<20} {p.email:<40} {p.phone[3:]}  {p.role if p.role != 'app' else ', '.join(p.skills) or 'client'}"
        for p in PEOPLE.values()
    ]
    CREDENTIALS_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")

    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    logging.disable(logging.WARNING)  # one line per request says nothing here
    now = datetime.now(UTC)
    today = now.astimezone(IST).replace(hour=0, minute=0, second=0, microsecond=0)

    def at(day: int, hour: int) -> datetime:
        return today + timedelta(days=day, hours=hour)

    with TestClient(create_app(settings)) as api:
        d = Demo(api, factory, ids, password)
        if args.near:
            lat, lng = (float(x) for x in args.near.split(","))
            d.shift_area = (lat - AREAS["MG Road"][0], lng - AREAS["MG Road"][1])
        for name, step in (("profiles", _profiles), ("ID checks", _checks), ("plans", _plans)):
            step(d)
            print(f"  {name}: done", flush=True)
        done = _finished(d, at)
        print(f"  finished gigs: {len(done)}", flush=True)
        live = _open(d, at)
        print(f"  open gigs: {len(live)}", flush=True)
        _extras(d, done, live, _running(d, at, now))
        _staff_work(d, live)
        print("  staff work: done", flush=True)
        failed = d.sql("SELECT handler || ': ' || error FROM ops.dead_letters")
        if failed:
            sys.exit(f"{len(failed)} event(s) failed, first: {failed[0]}")
    engine.dispose()
    print(f"Demo data is in the local '{DEMO_DB}' database.")
    print(f"Emails, phone numbers and the password: {CREDENTIALS_FILE}")


if __name__ == "__main__":
    main()
