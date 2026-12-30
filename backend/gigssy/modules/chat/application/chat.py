"""Phase 3c: chat use cases on Postgres (doc 3: one conversation per accepted match).

* ``OpenChatOnAccept``: ApplicantAccepted -> conversation + 2 participants + a system line.
  Opens BEFORE the unlock, so the two can agree details; phone numbers and links are masked
  until the unlock (``mask_contact_before_unlock``), so nobody can dodge the fee.
* ``SendMessage``: participants only; dedupe on ``client_msg_id`` under a row lock on the
  conversation (an app retry returns the SAME message); ``MessageSent`` to the outbox
  (offline push) and a NOTIFY for live sockets, all in one transaction.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol

from gigssy.modules.chat.domain.models import Conversation
from gigssy.shared.kernel import Clock, DomainEvent, Forbidden, NotFound, new_id

SYSTEM_OPENED = (
    "You're matched. Agree the details here; the phone number and address unlock after payment."
)


class ChatStore(Protocol):
    def open(
        self,
        conversation_id: uuid.UUID,
        job_id: uuid.UUID,
        application_id: uuid.UUID,
        client_id: uuid.UUID,
        freelancer_id: uuid.UUID,
    ) -> bool: ...
    def get(self, conversation_id: uuid.UUID, *, lock: bool = False) -> Any: ...
    def by_application(self, application_id: uuid.UUID) -> uuid.UUID | None: ...
    def list_for(
        self, user_id: uuid.UUID, limit: int, hidden: frozenset[uuid.UUID] = ...
    ) -> list[dict[str, Any]]: ...
    def find_retry(
        self, conversation_id: uuid.UUID, sender_id: uuid.UUID, client_msg_id: uuid.UUID
    ) -> Any: ...
    def insert(
        self,
        message_id: uuid.UUID,
        conversation_id: uuid.UUID,
        sender_id: uuid.UUID | None,
        client_msg_id: uuid.UUID | None,
        kind: str,
        body: str,
        at: datetime,
    ) -> Any: ...
    def history(
        self, conversation_id: uuid.UUID, before: datetime | None, limit: int
    ) -> list[Any]: ...
    def mark_read(self, conversation_id: uuid.UUID, user_id: uuid.UUID, at: datetime) -> None: ...
    def notify(self, payload: dict[str, Any]) -> None: ...


class ChatUnitOfWork(Protocol):
    @property
    def chat(self) -> ChatStore: ...
    @property
    def outbox(self) -> Any: ...
    def __enter__(self) -> ChatUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


UowFactory = Callable[[], ChatUnitOfWork]
UnlockLookup = Callable[[uuid.UUID], bool]  # application_id -> paid & unlocked? (Payments)
BlockLookup = Callable[[uuid.UUID, uuid.UUID], bool]  # (a, b) -> blocked either way? (Safety)
SuspendedLookup = Callable[[uuid.UUID], bool]  # (Safety)


class ChatBlocked(Forbidden):
    code = "BLOCKED"


class SenderSuspended(Forbidden):
    code = "ACCOUNT_SUSPENDED"


@dataclass(frozen=True)
class MessageView:
    message_id: uuid.UUID
    conversation_id: uuid.UUID
    sender_id: uuid.UUID | None
    client_msg_id: uuid.UUID | None
    kind: str
    body: str
    created_at: datetime
    duplicate: bool = False  # True = this was a retry; the original message is returned


def _view(m: Any, duplicate: bool = False) -> MessageView:
    return MessageView(
        m.id,
        m.conversation_id,
        m.sender_id,
        m.client_msg_id,
        m.kind,
        m.body,
        m.created_at,
        duplicate,
    )


def _wire(m: MessageView) -> dict[str, Any]:
    return {
        "message_id": str(m.message_id),
        "conversation_id": str(m.conversation_id),
        "sender_id": str(m.sender_id) if m.sender_id else None,
        "client_msg_id": str(m.client_msg_id) if m.client_msg_id else None,
        "kind": m.kind,
        "body": m.body,
        "created_at": m.created_at.isoformat(),
    }


@dataclass
class OpenChatOnAccept:
    uow_factory: UowFactory
    clock: Clock

    def __call__(self, event: DomainEvent) -> None:
        p = event.payload
        conversation_id = new_id()
        with self.uow_factory() as uow:
            if not uow.chat.open(
                conversation_id,
                uuid.UUID(str(p["job_id"])),
                uuid.UUID(str(p["application_id"])),
                uuid.UUID(str(p["client_id"])),
                uuid.UUID(str(p["freelancer_id"])),
            ):
                return  # redelivery: already open
            uow.chat.insert(
                new_id(), conversation_id, None, None, "system", SYSTEM_OPENED, self.clock.now()
            )
            uow.commit()


@dataclass
class SendMessage:
    uow_factory: UowFactory
    is_unlocked: UnlockLookup
    clock: Clock
    blocked: BlockLookup | None = None
    is_suspended: SuspendedLookup | None = None

    def __call__(
        self,
        sender_id: uuid.UUID,
        conversation_id: uuid.UUID,
        body: str,
        client_msg_id: uuid.UUID | None,
    ) -> MessageView:
        if self.is_suspended is not None and self.is_suspended(sender_id):
            raise SenderSuspended("your account is suspended")
        with self.uow_factory() as uow:
            # Row lock: two copies of the same retry are serialised, the second finds the first.
            conv = uow.chat.get(conversation_id, lock=True)
            if conv is None or sender_id not in conv.participants:
                raise NotFound("conversation")  # same answer for "not yours": no probing
            if self.blocked is not None:
                other = next((u for u in conv.participants if u != sender_id), None)
                if other is not None and self.blocked(sender_id, other):
                    raise ChatBlocked("you can't message this person")
            if client_msg_id is not None:
                earlier = uow.chat.find_retry(conversation_id, sender_id, client_msg_id)
                if earlier is not None:
                    return _view(earlier, duplicate=True)
            aggregate = Conversation(
                conv.id, conv.job_id, conv.application_id, set(conv.participants)
            )
            msg = aggregate.post_message(  # domain rules: participant, length, masking
                new_id(),
                sender_id,
                body,
                self.clock.now(),
                self.is_unlocked(conv.application_id),
                client_msg_id=client_msg_id,
            )
            assert msg is not None  # a fresh aggregate has seen no client_msg_id yet
            saved = _view(
                uow.chat.insert(
                    msg.id,
                    conversation_id,
                    sender_id,
                    client_msg_id,
                    "text",
                    msg.body,
                    msg.created_at,
                )
            )
            uow.outbox.add(aggregate.pull_events())  # MessageSent -> offline push (worker)
            uow.chat.notify(
                {
                    "type": "message.new",
                    "recipients": [str(u) for u in conv.participants],  # + sender's other devices
                    "message": _wire(saved),
                }
            )
            uow.commit()
            return saved


@dataclass
class ChatQueries:
    uow_factory: UowFactory
    clock: Clock
    hidden_from: Callable[[uuid.UUID], frozenset[uuid.UUID]] | None = None

    def conversations(self, user_id: uuid.UUID, limit: int) -> list[dict[str, Any]]:
        """F4.2: chats with someone blocked either way leave the list (history is kept)."""
        hidden = self.hidden_from(user_id) if self.hidden_from else frozenset()
        with self.uow_factory() as uow:
            return uow.chat.list_for(user_id, limit, hidden)

    def history(
        self,
        user_id: uuid.UUID,
        conversation_id: uuid.UUID,
        before: datetime | None,
        limit: int,
    ) -> list[MessageView]:
        with self.uow_factory() as uow:
            conv = uow.chat.get(conversation_id)
            if conv is None or user_id not in conv.participants:
                raise NotFound("conversation")
            return [_view(m) for m in uow.chat.history(conversation_id, before, limit)]

    def mark_read(self, user_id: uuid.UUID, conversation_id: uuid.UUID) -> None:
        with self.uow_factory() as uow:
            conv = uow.chat.get(conversation_id)
            if conv is None or user_id not in conv.participants:
                raise NotFound("conversation")
            uow.chat.mark_read(conversation_id, user_id, self.clock.now())
            uow.commit()

    def for_application(self, user_id: uuid.UUID, application_id: uuid.UUID) -> uuid.UUID:
        with self.uow_factory() as uow:
            conv_id = uow.chat.by_application(application_id)
            conv = uow.chat.get(conv_id) if conv_id else None
            if conv is None or user_id not in conv.participants:
                raise NotFound("conversation")
            found: uuid.UUID = conv.id
            return found
