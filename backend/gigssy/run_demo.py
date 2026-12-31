"""Run Gigssy on the local demo data (``python -m gigssy.seed_demo`` fills it).

    python -m gigssy.run_demo            the API on port 8080, where the app and the console look
    python -m gigssy.run_demo worker     the background worker (alerts, chat opening, plans)

Same code as always; only the settings differ. The database is the local ``gigssy_demo``, and
nothing leaves this PC: the demo phone numbers are invented and may belong to somebody, so
texts, emails (with their codes) and pushes are printed in this window, payments and ID checks
use the local stand-ins.
"""

from __future__ import annotations

import os
import sys

from gigssy.config import get_settings
from gigssy.seed_demo import demo_url

STAND_INS = {
    "APP_ENV": "local",
    "DATABASE_DIRECT_URL": "",
    "SMS_PROVIDER": "console",
    "EMAIL_PROVIDER": "console",
    "PUSH_PROVIDER": "console",
    "PAYMENT_GATEWAY": "fake",
    "KYC_PROVIDER": "mock",
    "STORAGE_BACKEND": "local",
    "SENTRY_DSN": "",
    "STAFF_SECOND_STEP": "false",  # sign in with the password alone, as only this PC can
}


def use_demo_settings() -> None:
    os.environ["DB_TARGET"] = ""  # empty = the local DATABASE_URL, never Supabase
    get_settings.cache_clear()
    os.environ["DATABASE_URL"] = demo_url(get_settings().database_url)
    os.environ.update(STAND_INS)
    get_settings.cache_clear()


def main(argv: list[str]) -> None:
    if argv not in ([], ["worker"]):
        sys.exit(__doc__)
    use_demo_settings()
    if argv:
        from gigssy.workers.__main__ import main as run_worker

        run_worker()
        return
    import uvicorn

    # 0.0.0.0: a phone on the same Wi-Fi must reach it too.
    uvicorn.run("gigssy.main:app", host="0.0.0.0", port=8080)


if __name__ == "__main__":
    main(sys.argv[1:])
