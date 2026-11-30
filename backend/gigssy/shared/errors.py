"""RFC 9457 problem+json serialization helpers for DomainError."""

from __future__ import annotations

from dataclasses import dataclass

from gigssy.shared.kernel import DomainError


@dataclass(frozen=True)
class ProblemDetail:
    type: str
    title: str
    status: int
    code: str
    detail: str

    def to_dict(self) -> dict[str, object]:
        return {
            "type": self.type,
            "title": self.title,
            "status": self.status,
            "code": self.code,
            "detail": self.detail,
        }


def problem_from_error(err: DomainError) -> ProblemDetail:
    """Convert a DomainError into an RFC 9457 problem payload."""
    return ProblemDetail(
        type=f"https://api.gigssy.com/errors/{err.code.lower()}",
        title=err.code.replace("_", " ").title(),
        status=err.http_status,
        code=err.code,
        detail=str(err),
    )
