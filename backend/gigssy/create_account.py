"""Create a Gigssy account from the command line: the first admin, or app test accounts.

    python -m gigssy.create_account --phone +919876543210 --name "Asha Verma" --role admin

Why a tool: the very first admin can't be made in the admin console (nobody can sign in to
it yet), and staff roles are never granted through the public API. This uses the same rules
as the app: the password is typed privately here (never on the command line, never logged),
checked with the sign-up policy, and only its Argon2id hash is stored. Phone and email are
stored encrypted, exactly as sign-up does. The account is written to whatever DATABASE_URL
points at, and the tool shows that host and asks before writing anything.
"""

from __future__ import annotations

import argparse
import getpass
import re
import sys
from typing import TYPE_CHECKING
from urllib.parse import urlsplit

from sqlalchemy import text

from gigssy.config import Settings, get_settings
from gigssy.modules.identity.application.passwords import hash_email
from gigssy.modules.identity.application.use_cases import hash_phone
from gigssy.modules.identity.domain.models import (
    Credentials,
    UserAccount,
    UserRole,
    check_password_policy,
    normalise_email,
    normalise_indian_phone,
)
from gigssy.modules.identity.infra.adapters import (
    AesGcmEmailCipher,
    AesGcmPhoneCipher,
    Argon2Passwords,
)
from gigssy.modules.identity.infra.postgres import SqlIdentityUoW
from gigssy.shared.audit import AuditEntry
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.shared.kernel import DomainError, DomainEvent, SystemClock, new_id

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

PHONE = re.compile(r"^(\+91)?[6-9]\d{9}$")  # "+91" optional; normalised to E.164 below
ROLES = {
    "app": set(),  # a normal user: find work + need help
    "reviewer": {UserRole.REVIEWER},  # KYC / police-check review
    "admin": {UserRole.ADMIN, UserRole.REVIEWER},  # everything in the console
}


# Placeholders copied from the docs by mistake ("--name \"Your Name\" --email you@example.com").
PLACEHOLDER_NAMES = {"your name", "full name", "name"}
PLACEHOLDER_EMAIL_DOMAINS = ("example.com", "example.org", "example.net")  # RFC 2606: never real
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "db"}

PASSWORD_RULES = """
Password rules (the same as the app's; capitals count, Moon@1234 is not moon@1234):
  * 8 to 64 characters, no spaces.
  * At least one uppercase letter (A-Z), one lowercase letter (a-z) and one number (0-9).
  * At least one special character, like @ # $ % & !
  * Not a well-known password (password@123, admin@123, p@ssw0rd, ...).
  * Must not contain your phone number, or the part of your email before the @.
  Example of the shape: Monsoon@Kite42 (don't use this one).
Nothing shows while you type (not even dots); that is normal. Ctrl+C cancels.
"""


def _ask_password(phone: str, email: str | None) -> str:
    print(PASSWORD_RULES)
    for _ in range(3):
        first = getpass.getpass("Password (hidden): ")
        try:
            check_password_policy(first, phone, email)
        except DomainError as err:
            print(f"  Not accepted: {err}. Try again.")
            continue
        if getpass.getpass("Same password again: ") == first:
            return first
        print("  The two didn't match. Try again.")
    sys.exit("Gave up after 3 tries; nothing was written.")


class AccountRefused(Exception):
    """The phone already has a password, or the email belongs to someone else."""


def write_account(
    settings: Settings,
    factory: sessionmaker[Session],
    phone: str,
    name: str,
    email: str | None,
    role: str,
    city: str,
    password: str,
) -> tuple[UserAccount, bool]:
    """Create (or add a password to) one account, exactly like sign-up does: phone and email
    encrypted, Argon2id hash, ``UserRegistered`` event, staff roles audited. One transaction.
    Returns the account and whether it was new. Also used by ``gigssy.seed_test_accounts``."""
    pepper = settings.phone_pepper.encode("utf-8")
    cipher, email_cipher = (
        AesGcmPhoneCipher(settings.pii_key_b64),
        AesGcmEmailCipher(settings.pii_key_b64),
    )
    phone_h = hash_phone(phone, pepper)
    email_h = hash_email(email, pepper) if email else None
    password_hash = Argon2Passwords().hash(password)
    now = SystemClock().now()

    uow = SqlIdentityUoW(factory)
    with uow:
        user = uow.users.get_by_phone_hash(phone_h)
        creds = uow.credentials.get(user.id) if user else None
        if creds is not None and creds.password_hash is not None:
            raise AccountRefused("This phone already has an account with a password")
        if email_h is not None:
            owner = uow.credentials.user_for_email(email_h)
            if owner is not None and (user is None or owner != user.id):
                raise AccountRefused("That email belongs to another account")
        created = user is None
        if user is None:
            user = UserAccount(
                id=new_id(),
                phone_hash=phone_h,
                phone_enc=cipher.encrypt(phone),
                display_name=name,
                home_city_code=city,
            )
        user.roles |= ROLES[role]
        uow.users.save(user)
        if created:
            uow.outbox.add(
                [DomainEvent("UserRegistered", user.id, {"user_id": str(user.id), "city": city})]
            )
        creds = creds or Credentials(user_id=user.id)
        if email and email_h:
            creds.email_hash, creds.email_enc = email_h, email_cipher.encrypt(email)
        creds.set_password(password_hash, now)
        uow.credentials.save(creds)
        if ROLES[role]:
            # Who got staff powers, when, and how: kept in the audit log like console actions,
            # in the same transaction, so a role is never granted without its audit row.
            uow.audit.append(
                AuditEntry(
                    None,
                    "system",
                    "staff.role_granted",
                    "user",
                    user.id,
                    {"roles": sorted(r.value for r in ROLES[role]), "via": "cli"},
                )
            )
        uow.commit()
    return user, created


def _existing_account(
    factory: sessionmaker[Session], settings: Settings, phone: str, email: str | None
) -> str | None:
    """If this phone already has a password, or the email is taken, say what is on file
    (name, roles, email yes/no, lock) before asking for a password. Never shows secrets."""
    pepper = settings.phone_pepper.encode("utf-8")
    with factory() as s:
        row = (
            s.execute(
                text(
                    """
                    SELECT u.id, u.display_name, c.password_hash IS NOT NULL AS has_password,
                           c.email_hash, c.locked_until,
                           ARRAY(SELECT r.role FROM identity.user_roles r
                                 WHERE r.user_id = u.id ORDER BY r.role) AS roles
                    FROM identity.users u
                    LEFT JOIN identity.credentials c ON c.user_id = u.id
                    WHERE u.phone_hash = :h
                    """
                ),
                {"h": hash_phone(phone, pepper)},
            )
            .mappings()
            .first()
        )
        email_owner = None
        if email:
            email_owner = s.execute(
                text("SELECT user_id FROM identity.credentials WHERE email_hash = :h"),
                {"h": hash_email(email, pepper)},
            ).scalar()
    if row is not None and row["has_password"]:
        if email is None or row["email_hash"] is None:
            on_file = "none"
        elif row["email_hash"] == hash_email(email, pepper):
            on_file = f"yes, {email}"
        else:
            on_file = f"a different email (not {email})"
        locked = row["locked_until"]
        lock = (
            f"LOCKED until {locked:%H:%M} UTC (5 wrong passwords)"
            if locked and locked > SystemClock().now()
            else "not locked"
        )
        return (
            f"This phone already has an account with a password:\n"
            f"  Name     : {row['display_name']}\n"
            f"  Roles    : {', '.join(row['roles']) or 'none (app user)'}\n"
            f"  Email    : {on_file}\n"
            f"  Password : set, {lock}\n"
            "Sign in with the phone number. Forgotten the password? Use 'Forgot password?'\n"
            "in the app: the code appears in the uvicorn window as [DEV OTP]."
        )
    if email_owner is not None and (row is None or email_owner != row["id"]):
        return f"{email} already belongs to another account."
    return None


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--phone", required=True, help="Indian mobile in E.164, e.g. +919876543210")
    p.add_argument("--name", required=True, help="Display name, 2-80 characters")
    p.add_argument("--email", help="Optional; lets the person sign in with email too")
    p.add_argument("--role", choices=sorted(ROLES), default="app")
    p.add_argument("--city", default="BLR", help="Home city code (default BLR)")
    args = p.parse_args(argv)

    if not PHONE.match(args.phone):
        sys.exit("--phone must be a 10-digit Indian mobile, e.g. 9876543210 or +919876543210")
    args.phone = normalise_indian_phone(args.phone)
    if args.name.strip().lower() in PLACEHOLDER_NAMES:
        sys.exit(f'--name "{args.name}" is the example from the guide: use the real name.')
    email = normalise_email(args.email) if args.email else None
    if email and email.endswith(tuple("@" + d for d in PLACEHOLDER_EMAIL_DOMAINS)):
        sys.exit(f"--email {email} is an example address: use a real one, or leave --email out.")

    settings = get_settings()
    host = urlsplit(settings.database_url.replace("+asyncpg", "")).hostname or "?"
    engine = create_sync_db_engine(settings.database_url)
    factory = create_sync_session_factory(engine)
    with factory() as s:
        ready = s.execute(text("SELECT to_regclass('identity.credentials') IS NOT NULL")).scalar()
    if not ready:
        sys.exit(f"Database {host} has no identity.credentials table: run `alembic upgrade head`.")
    existing = _existing_account(factory, settings, args.phone, email)
    if existing:
        sys.exit(f"\nDatabase : {host}\n{existing}\nNothing was written.")

    print(f"\nDatabase : {host}")
    if host in LOCAL_HOSTS:
        print("           This is your LOCAL Docker database, not Supabase. For Supabase,")
        print("           press Ctrl+C and follow DEVELOPER_GUIDE section 32.4 step 1")
        print("           (it points DATABASE_URL at Supabase in this window), then rerun.")
    print(f"Account  : {args.name} · {args.phone[:3]} ••••• {args.phone[-5:]} · role {args.role}")
    if email:
        print(f"Email    : {email}")
    password = _ask_password(args.phone, email)
    if input(f"\nCreate this account in {host}? Type yes: ").strip().lower() != "yes":
        sys.exit("Cancelled; nothing was written.")

    try:
        user, created = write_account(
            settings, factory, args.phone, args.name, email, args.role, args.city, password
        )
    except AccountRefused as err:
        sys.exit(f"{err}; nothing was written.")
    engine.dispose()

    print(
        f"\n{'Created' if created else 'Updated'} {args.name} ({user.id}) with roles "
        f"{', '.join(sorted(r.value for r in user.roles))}."
    )


def run(argv: list[str] | None = None) -> None:
    """``main`` with a clean exit on Ctrl+C (no traceback): nothing is written before "yes"."""
    try:
        main(argv)
    except (KeyboardInterrupt, EOFError):
        sys.exit("\nCancelled; nothing was written.")


if __name__ == "__main__":
    run()
