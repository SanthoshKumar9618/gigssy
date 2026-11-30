"""Chat use cases and ports."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol

from gigssy.modules.chat import ConversationDTO
from gigssy.modules.chat.domain.models import ChatMessage, Conversation
from gigssy.modules.jobs import JobsGateway
from gigssy.modules.payments import UnlockChecker
from gigssy.shared.kernel import Clock, DomainEvent, new_id
from gigssy.shared.outbox import EventOutbox


class ChatRepository(Protocol):
    def get_conversation(self, conversation_id: uuid.UUID) -> Conversation: ...
    def get_by_application(self, application_id: uuid.UUID) -> Conversation | None: ...
    def save_conversation(self, conv: Conversation) -> None: ...
    def save_message(self, msg: ChatMessage) -> None: ...


@dataclass
class OpenConversationOnAccept:
    repo: ChatRepository

    def __call__(
        self,
        job_id: uuid.UUID,
        application_id: uuid.UUID,
        client_id: uuid.UUID,
        freelancer_id: uuid.UUID,
    ) -> ConversationDTO:
        existing = self.repo.get_by_application(application_id)
        if existing is not None:
            return ConversationDTO(existing.id, existing.job_id, existing.application_id)
        conv = Conversation(
            id=new_id(),
            job_id=job_id,
            application_id=application_id,
            participants={client_id, freelancer_id},
        )
        self.repo.save_conversation(conv)
        return ConversationDTO(conv.id, conv.job_id, conv.application_id)


@dataclass
class SendMessage:
    repo: ChatRepository
    unlocks: UnlockChecker
    outbox: EventOutbox
    clock: Clock

    def __call__(
        self,
        conversation_id: uuid.UUID,
        sender_id: uuid.UUID,
        body: str,
        client_msg_id: uuid.UUID | None = None,
    ) -> ChatMessage | None:
        conv = self.repo.get_conversation(conversation_id)
        unlocked = self.unlocks.is_unlocked(conv.application_id)
        msg = conv.post_message(
            new_id(), sender_id, body, self.clock.now(), unlocked, client_msg_id=client_msg_id
        )
        if msg is not None:
            self.repo.save_message(msg)
            self.repo.save_conversation(conv)
            self.outbox.add(conv.pull_events())
        return msg


@dataclass
class OnApplicantAcceptedOpenChat:
    repo: ChatRepository
    jobs: JobsGateway

    def handle(self, event: DomainEvent) -> ConversationDTO:
        job_id = uuid.UUID(str(event.payload["job_id"]))
        job = self.jobs.get_job(job_id)
        return OpenConversationOnAccept(self.repo)(
            job_id=job_id,
            application_id=uuid.UUID(str(event.payload["application_id"])),
            client_id=job.client_id,
            freelancer_id=uuid.UUID(str(event.payload["freelancer_id"])),
        )
