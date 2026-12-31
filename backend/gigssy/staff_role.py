"""Give or take a staff role on an existing account, from the command line.

    python -m gigssy.staff_role --phone 9876543210 --give admin
    python -m gigssy.staff_role --phone 9876543210 --take admin
    python -m gigssy.staff_role --phone 9876543210 --reset-second-step

The last one is for an admin who lost the authenticator phone AND the recovery codes when no
other admin is there to reset it in the console.

Why a tool: the console can only add and remove reviewers. Admins are made and removed here,
by somebody with access to the server, so a stolen admin session can't create more admins.
It shows which database it will change and asks before writing; the change and its audit row
are one transaction. The last admin can't be removed: nobody could use the console any more.
"""

from __future__ import annotations

import argparse
import sys
from urllib.parse import urlsplit

from sqlalchemy import text

from gigssy.config import get_settings
from gigssy.create_account import LOCAL_HOSTS, PHONE
from gigssy.modules.identity.application.second_step import reset_second_step
from gigssy.modules.identity.application.staff import change_staff_role
from gigssy.modules.identity.application.use_cases import hash_phone
from gigssy.modules.identity.domain.models import UserAccount, UserRole, normalise_indian_phone
from gigssy.modules.identity.infra.postgres import SqlIdentityUoW
from gigssy.shared.audit import AuditEntry
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.shared.kernel import DomainError, SystemClock

_OTHER_ADMINS = """
SELECT count(*) FROM identity.user_roles r JOIN identity.users u ON u.id = r.user_id
WHERE r.role = 'admin' AND u.status = 'active' AND u.id <> :id
"""


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--phone", required=True, help="The account's mobile, e.g. +919876543210")
    what = p.add_mutually_exclusive_group(required=True)
    what.add_argument("--give", choices=["reviewer", "admin"])
    what.add_argument("--take", choices=["reviewer", "admin"])
    what.add_argument("--reset-second-step", action="store_true")
    args = p.parse_args(argv)
    if not PHONE.match(args.phone):
        sys.exit("--phone must be a 10-digit Indian mobile, e.g. 9876543210 or +919876543210")
    phone = normalise_indian_phone(args.phone)

    settings = get_settings()
    host = urlsplit(settings.database_url.replace("+asyncpg", "")).hostname or "?"
    engine = create_sync_db_engine(settings.database_url)
    factory = create_sync_session_factory(engine)
    try:
        uow = SqlIdentityUoW(factory)
        with uow:
            user = uow.users.get_by_phone_hash(hash_phone(phone, settings.phone_pepper.encode()))
            if user is None:
                sys.exit(f"No account for ••••• {phone[-5:]} in {host}; nothing was written.")
            if args.reset_second_step:
                _reset_second_step(uow, user, host, phone)
                return
            on, role = bool(args.give), UserRole(args.give or args.take)
            before = set(user.roles)
            if not on and role is UserRole.REVIEWER and UserRole.ADMIN in before:
                sys.exit("This is an admin: use --take admin. Nothing was written.")
            try:
                changed = change_staff_role(user, role, on)
            except DomainError as err:
                sys.exit(f"{err}; nothing was written.")
            if not changed:
                sys.exit("The account already is like that; nothing was written.")
            if UserRole.ADMIN in before - user.roles:
                with factory() as s:
                    others = s.execute(text(_OTHER_ADMINS), {"id": user.id}).scalar_one()
                if not others:
                    sys.exit("This is the last admin: make another one first. Nothing was written.")

            print(f"\nDatabase : {host}{' (your LOCAL database)' if host in LOCAL_HOSTS else ''}")
            print(f"Account  : {user.display_name} · ••••• {phone[-5:]}")
            print(f"Roles    : {_names(before)}  ->  {_names(user.roles)}")
            if input("\nChange it? Type yes: ").strip().lower() != "yes":
                sys.exit("Cancelled; nothing was written.")
            uow.users.save(user)
            uow.audit.append(
                AuditEntry(
                    None,
                    "system",
                    "staff.role_granted" if on else "staff.role_removed",
                    "user",
                    user.id,
                    {"roles": sorted(r.value for r in before ^ user.roles), "via": "cli"},
                )
            )
            uow.commit()
    finally:
        engine.dispose()
    print(
        "Done. It takes effect in the console within 15 minutes, or at the next sign-in."
        if on
        else "Done. The staff pages stop working for them at once."
    )


def _reset_second_step(uow: SqlIdentityUoW, user: UserAccount, host: str, phone: str) -> None:
    if not reset_second_step(uow, user.id, SystemClock().now()):
        sys.exit("This account has no authenticator set up; nothing was written.")
    print(f"\nDatabase : {host}{' (your LOCAL database)' if host in LOCAL_HOSTS else ''}")
    print(f"Account  : {user.display_name} · ••••• {phone[-5:]}")
    print("Reset    : authenticator and recovery codes; signed out everywhere")
    if input("\nReset it? Type yes: ").strip().lower() != "yes":
        sys.exit("Cancelled; nothing was written.")
    uow.audit.append(
        AuditEntry(None, "system", "staff.second_step_reset", "user", user.id, {"via": "cli"})
    )
    uow.commit()
    print("Done. They set it up again at the next sign-in to the console.")


def _names(roles: set[UserRole]) -> str:
    return ", ".join(sorted(r.value for r in roles)) or "none"


def run(argv: list[str] | None = None) -> None:
    try:
        main(argv)
    except (KeyboardInterrupt, EOFError):
        sys.exit("\nCancelled; nothing was written.")


if __name__ == "__main__":
    run()
