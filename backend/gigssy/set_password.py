"""Set a new password for existing accounts (operator tool, like "Forgot password").

    python -m gigssy.set_password --phone +919019545613 --phone +919000020001 --phone +919000020002

For test accounts and for staff who can't use "Forgot password" yet (MSG91 isn't connected).
The password is typed hidden, never on the command line (that would land in PowerShell
history), checked with the app's rules for every account, and stored only as an Argon2id
hash. Exactly like a reset: any lock is cleared, every device of that account is signed out,
and each change gets an audit row (``password.set_by_operator``). Shows the database and the
accounts, and asks "yes", before writing. Phones without an account are refused, never
created (use ``gigssy.create_account`` for that).
"""

from __future__ import annotations

import argparse
import getpass
import sys
from urllib.parse import urlsplit

from gigssy.config import get_settings
from gigssy.create_account import LOCAL_HOSTS, PASSWORD_RULES, PHONE
from gigssy.modules.identity.application.use_cases import hash_phone
from gigssy.modules.identity.domain.models import (
    Credentials,
    check_password_policy,
    normalise_indian_phone,
)
from gigssy.modules.identity.infra.adapters import AesGcmEmailCipher, Argon2Passwords
from gigssy.modules.identity.infra.postgres import SqlIdentityUoW, SqlSessionStore
from gigssy.shared.audit import AuditEntry
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.shared.kernel import DomainError, SystemClock


def _ask_password(rules: list[tuple[str, str | None]]) -> str:
    print(PASSWORD_RULES)
    for _ in range(3):
        first = getpass.getpass("New password (hidden): ")
        try:
            for phone, email in rules:
                check_password_policy(first, phone, email)
        except DomainError as err:
            print(f"  Not accepted: {err}. Try again.")
            continue
        if getpass.getpass("Same password again: ") == first:
            return first
        print("  The two didn't match. Try again.")
    sys.exit("Gave up after 3 tries; nothing was written.")


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument(
        "--phone", action="append", required=True, help="E.164, e.g. +919876543210 (repeat)"
    )
    args = p.parse_args(argv)
    bad = [ph for ph in args.phone if not PHONE.match(ph)]
    if bad:
        sys.exit(f"--phone must be a 10-digit Indian mobile, e.g. 9876543210 (got {', '.join(bad)})")
    # same order, no repeats; "9876543210" and "+919876543210" are the same phone
    phones = list(dict.fromkeys(normalise_indian_phone(ph) for ph in args.phone))

    settings = get_settings()
    host = urlsplit(settings.database_url.replace("+asyncpg", "")).hostname or "?"
    engine = create_sync_db_engine(settings.database_url)
    factory = create_sync_session_factory(engine)
    pepper = settings.phone_pepper.encode("utf-8")
    email_cipher = AesGcmEmailCipher(settings.pii_key_b64)

    uow = SqlIdentityUoW(factory)
    found = []  # (phone, user, email)
    with uow:
        for ph in phones:
            user = uow.users.get_by_phone_hash(hash_phone(ph, pepper))
            if user is None:
                sys.exit(f"No account for {ph[:3]} ••••• {ph[-5:]} in {host}; nothing was written.")
            creds = uow.credentials.get(user.id)
            email = email_cipher.decrypt(creds.email_enc) if creds and creds.email_enc else None
            found.append((ph, user, email))

    print(f"\nDatabase : {host}")
    if host in LOCAL_HOSTS:
        print("           This is your LOCAL Docker database, not Supabase.")
    for ph, user, _ in found:
        roles = ", ".join(sorted(r.value for r in user.roles)) or "app user"
        print(f"Account  : {user.display_name} · {ph[:3]} ••••• {ph[-5:]} · {roles}")
    password = _ask_password([(ph, email) for ph, _, email in found])
    prompt = f"\nSet this password for {len(found)} account(s) in {host}? Type yes: "
    if input(prompt).strip().lower() != "yes":
        sys.exit("Cancelled; nothing was written.")

    hasher, now = Argon2Passwords(), SystemClock().now()
    with uow:
        for _, user, _ in found:
            creds = uow.credentials.get(user.id) or Credentials(user_id=user.id)
            creds.set_password(hasher.hash(password), now)  # own salt each; clears a lock
            uow.credentials.save(creds)
            uow.audit.append(
                AuditEntry(
                    None,
                    "system",
                    "password.set_by_operator",
                    "user",
                    user.id,
                    {"via": "cli", "sessions_revoked": True},
                )
            )
        uow.commit()
    sessions = SqlSessionStore(factory)
    for _, user, _ in found:
        sessions.revoke_all_for_user(user.id)  # old devices must sign in with the new one
    engine.dispose()

    print(f"\nDone in {host}: new password set for")
    for ph, user, _ in found:
        print(f"  {user.display_name} ({ph[:3]} ••••• {ph[-5:]}), signed out everywhere")


def run(argv: list[str] | None = None) -> None:
    try:
        main(argv)
    except (KeyboardInterrupt, EOFError):
        sys.exit("\nCancelled; nothing was written.")


if __name__ == "__main__":
    run()
