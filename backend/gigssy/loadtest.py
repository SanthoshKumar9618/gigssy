"""Load test (S10): fake users sign in, scroll the feed, open gigs and hold chat sockets.

    python -m gigssy.loadtest --base-url https://api.staging.gigssy.com --users 200 --minutes 5

Staging or a local API only: any other address is refused. Run
``python -m gigssy.seed_load_users`` against the same database first; this asks for the
password you gave it (hidden). Locally use ``http://127.0.0.1:<port>``, not ``localhost``: on
Windows each new chat socket to "localhost" first tries IPv6 and waits about 2 s (measured
22 Dec 2026: 2,000 ms vs 5-9 ms), which would be counted as server time.

1. **Sign-in:** each user signs in with phone + password, paced under the API's own limit of
   60 sign-ins per minute per IP (S7): one load machine is one IP, so a faster pace would only
   measure the limiter. ``--signin-per-min`` (default 50).
2. **Use** (``--minutes``): ``--users`` people at once, each like a person using the app: the
   feed at a point near the centre every 2-4 s, a gig's details 1 time in 5, ``/v1/meta`` 1 in
   20. That is about 20 feed loads a minute each, under the per-user limit (60).
3. **Chat**, at the same time: ``--sockets`` open chat sockets; each sends a ping every 5 s
   and the time to its pong is measured.

The report gives, per kind of request: count, errors by status, p50 / p95 / p99 in ms and
requests per second. It passes when the feed's p95 is under ``--feed-p95-ms`` (300) with no
5xx. ``--json`` also writes the numbers to a file for ``docs/SCALE_AND_RAILWAY_PLAN.md``.
"""

from __future__ import annotations

import argparse
import asyncio
import getpass
import json
import math
import random
import sys
import time
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlsplit

from gigssy.seed_load_users import load_phone, spread_point

ALLOWED_HOSTS = {"localhost", "127.0.0.1", "::1"}
MAX_MINUTES = 12  # access tokens last 15 minutes; the test does not refresh them


def allowed_target(base_url: str) -> bool:
    """Staging (a host name with "staging" in one of its labels, like api.staging.gigssy.com
    or gigssy-staging.up.railway.app) or this PC. Never production."""
    host = (urlsplit(base_url).hostname or "").lower()
    return host in ALLOWED_HOSTS or any("staging" in part for part in host.split("."))


def percentile(values: list[float], p: float) -> float:
    """Nearest-rank percentile: the value at or below which p% of the values fall."""
    if not values:
        return float("nan")
    ordered = sorted(values)
    rank = max(1, math.ceil(p / 100 * len(ordered)))
    return ordered[rank - 1]


@dataclass
class Stats:
    started: float = field(default_factory=time.monotonic)
    ms: dict[str, list[float]] = field(default_factory=lambda: defaultdict(list))
    status: dict[str, dict[int, int]] = field(
        default_factory=lambda: defaultdict(lambda: defaultdict(int))
    )

    def record(self, name: str, ms: float, status: int) -> None:
        self.status[name][status] += 1
        if status < 400:
            self.ms[name].append(ms)

    def summary(self, elapsed: float | None = None) -> dict[str, dict[str, Any]]:
        seconds = elapsed if elapsed is not None else time.monotonic() - self.started
        out: dict[str, dict[str, Any]] = {}
        for name in sorted(self.status):
            ok = self.ms.get(name, [])
            total = sum(self.status[name].values())
            out[name] = {
                "count": total,
                "errors": {str(k): v for k, v in sorted(self.status[name].items()) if k >= 400},
                "p50_ms": round(percentile(ok, 50), 1),
                "p95_ms": round(percentile(ok, 95), 1),
                "p99_ms": round(percentile(ok, 99), 1),
                "per_second": round(total / seconds, 2) if seconds > 0 else 0.0,
            }
        return out


def verdict(summary: dict[str, dict[str, Any]], feed_p95_ms: float) -> tuple[bool, str]:
    feed = summary.get("feed")
    if not feed or not feed["count"]:
        return False, "no feed requests were made"
    server_errors = sum(
        n for row in summary.values() for code, n in row["errors"].items() if code.startswith("5")
    )
    if server_errors:
        return False, f"{server_errors} server errors (5xx)"
    if not feed["p95_ms"] < feed_p95_ms:
        return False, f"feed p95 {feed['p95_ms']} ms is not under {feed_p95_ms} ms"
    return True, f"feed p95 {feed['p95_ms']} ms, under {feed_p95_ms} ms, no 5xx"


def report(summary: dict[str, dict[str, Any]]) -> str:
    rows = [f"{'request':<10}{'count':>8}{'p50':>9}{'p95':>9}{'p99':>9}{'per s':>8}  errors"]
    for name, r in summary.items():
        errors = ", ".join(f"{k}: {v}" for k, v in r["errors"].items()) or "-"
        rows.append(
            f"{name:<10}{r['count']:>8}{r['p50_ms']:>9}{r['p95_ms']:>9}{r['p99_ms']:>9}"
            f"{r['per_second']:>8}  {errors}"
        )
    return "\n".join(rows)


# ---------------------------------------------------------------- the three phases
async def _timed(stats: Stats, name: str, call: Any) -> Any:
    t0 = time.perf_counter()
    try:
        resp = await call
    except Exception:
        stats.record(name, 0.0, 599)  # no answer (timeout, connection refused): counted as 5xx
        return None
    stats.record(name, (time.perf_counter() - t0) * 1000, resp.status_code)
    return resp


async def sign_in(
    client: Any, stats: Stats, users: int, password: str, per_min: float
) -> list[str]:
    tokens: list[str] = []
    gap = 60.0 / per_min
    for n in range(1, users + 1):
        body = {"identifier": load_phone(n), "password": password}
        resp = await _timed(stats, "sign_in", client.post("/v1/auth/password/login", json=body))
        if resp is not None and resp.status_code == 200:
            tokens.append(resp.json()["access_token"])
        if n < users:
            await asyncio.sleep(gap)
    return tokens


async def use_the_app(
    client: Any,
    stats: Stats,
    token: str,
    until: float,
    centre: tuple[float, float],
    spread_km: float,
    rnd: random.Random,
) -> None:
    auth = {"Authorization": f"Bearer {token}"}
    seen: list[str] = []
    await asyncio.sleep(rnd.uniform(0, 3))  # don't all start in the same millisecond
    while time.monotonic() < until:
        lat, lng = spread_point(centre[0], centre[1], spread_km, rnd)
        params = {"lat": lat, "lng": lng, "radius_km": 10}
        resp = await _timed(stats, "feed", client.get("/v1/jobs", params=params, headers=auth))
        if resp is not None and resp.status_code == 200:
            seen = [item["job_id"] for item in resp.json().get("items", [])] or seen
        if seen and rnd.random() < 0.2:
            job = rnd.choice(seen)
            await _timed(stats, "job", client.get(f"/v1/jobs/{job}", headers=auth))
        if rnd.random() < 0.05:
            await _timed(stats, "meta", client.get("/v1/meta"))
        await asyncio.sleep(rnd.uniform(2, 4))


def ws_url(base_url: str) -> str:
    parts = urlsplit(base_url)
    scheme = "wss" if parts.scheme == "https" else "ws"
    return f"{scheme}://{parts.netloc}/v1/ws"


async def hold_chat(url: str, stats: Stats, token: str, until: float) -> None:
    import websockets

    t0 = time.perf_counter()
    stage = "chat_open"  # what a failure counts against
    try:
        async with websockets.connect(url, open_timeout=10) as ws:
            await ws.send(json.dumps({"type": "auth", "token": token}))
            ready = json.loads(await asyncio.wait_for(ws.recv(), 10))
            ok = ready.get("type") == "ready"
            stats.record("chat_open", (time.perf_counter() - t0) * 1000, 200 if ok else 401)
            if not ok:
                return
            stage = "chat_ping"
            while time.monotonic() < until:
                await asyncio.sleep(5)
                t1 = time.perf_counter()
                await ws.send(json.dumps({"type": "ping"}))
                while json.loads(await asyncio.wait_for(ws.recv(), 10)).get("type") != "pong":
                    pass  # other frames (none expected for load users) are skipped
                stats.record("chat_ping", (time.perf_counter() - t1) * 1000, 200)
    except Exception:
        stats.record(stage, 0.0, 599)  # no answer, or the socket closed


async def run_test(
    args: argparse.Namespace, password: str, transport: Any = None
) -> dict[str, Any]:
    import httpx

    stats = Stats()
    limits = httpx.Limits(max_connections=args.users + 10, max_keepalive_connections=args.users)
    async with httpx.AsyncClient(
        base_url=args.base_url, timeout=15.0, limits=limits, transport=transport
    ) as client:
        print(f"Signing in {args.users} users at {args.signin_per_min} a minute ...")
        tokens = await sign_in(client, stats, args.users, password, args.signin_per_min)
        if not tokens:
            sys.exit("No user could sign in: check the password and run seed_load_users first.")
        print(f"{len(tokens)} signed in. Using the app for {args.minutes} min ...")
        use_stats = Stats()  # the per-second rate of the use phase, without the sign-in time
        until = time.monotonic() + args.minutes * 60
        rnd = random.Random(7)
        tasks = [
            use_the_app(
                client,
                use_stats,
                tokens[i % len(tokens)],
                until,
                (args.lat, args.lng),
                args.spread_km,
                random.Random(rnd.random()),
            )
            for i in range(args.users)
        ]
        if args.sockets:
            url = ws_url(args.base_url)
            tasks += [
                hold_chat(url, use_stats, tokens[i % len(tokens)], until)
                for i in range(args.sockets)
            ]
        await asyncio.gather(*tasks)
    summary = {**stats.summary(), **use_stats.summary()}
    return summary


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--base-url", required=True, help="e.g. https://api.staging.gigssy.com")
    p.add_argument("--users", type=int, default=50, help="People at once (and how many sign in)")
    p.add_argument("--minutes", type=float, default=3)
    p.add_argument("--sockets", type=int, default=20, help="Open chat sockets (0 = none)")
    p.add_argument("--signin-per-min", type=float, default=50)
    p.add_argument("--lat", type=float, default=12.9716)
    p.add_argument("--lng", type=float, default=77.5946)
    p.add_argument("--spread-km", type=float, default=8.0)
    p.add_argument("--feed-p95-ms", type=float, default=300)
    p.add_argument("--json", help="Also write the numbers to this file")
    args = p.parse_args(argv)

    if not allowed_target(args.base_url):
        sys.exit(f"{args.base_url}: only staging or this PC. Load tests never run on production.")
    if not 0 < args.minutes <= MAX_MINUTES:
        sys.exit(f"--minutes must be above 0 and at most {MAX_MINUTES} (tokens last 15 minutes)")
    if not 0 < args.signin_per_min <= 60:
        sys.exit("--signin-per-min must be 1-60: the API allows 60 sign-ins a minute per IP")
    if args.sockets > args.users:
        sys.exit("--sockets can't be more than --users")

    password = getpass.getpass("Load users' password (hidden): ")
    summary = asyncio.run(run_test(args, password))
    print("\n" + report(summary))
    passed, why = verdict(summary, args.feed_p95_ms)
    print(f"\n{'PASS' if passed else 'FAIL'}: {why}")
    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump({"args": vars(args), "results": summary, "passed": passed}, fh, indent=2)
        print(f"Numbers written to {args.json}")
    sys.exit(0 if passed else 1)


if __name__ == "__main__":
    main()
