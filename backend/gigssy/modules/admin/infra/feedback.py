"""Feedback page (redesign 6.10): ratings our filters flagged, and what staff decided.

Read-only, across module schemas; Reviews owns the decision. The filters only point: nothing is
hidden until an admin says so. They are simple on purpose (a phone number, a link or an address
with @, a short list of swear words in English and romanised Hindi and Kannada, and a low rating
soon after the rated person reported the rater), so staff can also look through all ratings.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

GAPS = r"[\s.()-]"
PHONE = r"[6-9][0-9]{9}"
CONTACT = r"https?://|www\.|[[:alnum:]]@[[:alnum:]]"
RUDE = (
    r"\m(fuck\w*|motherfuck\w*|shit|bullshit|bitch\w*|bastards?|assholes?|slut|whore|chutiya\w*|"
    r"madarchod|bhenchod|behenchod|gandu|harami|haramkhor|randi|bolimaga|sulemaga)\M"
)
_PHONE = re.compile(r"(?<!\d)(?:\+?91[\s.-]?)?[6-9](?:[\s.()-]*\d){9}(?!\d)")


def mask_phones(words: str) -> str:
    """98******21: enough to see that it is a number, not enough to call it."""

    def hide(m: re.Match[str]) -> str:
        digits = re.sub(r"\D", "", m.group())[-10:]
        return f"{digits[:2]}******{digits[-2:]}"

    return _PHONE.sub(hide, words)


@dataclass(frozen=True)
class FeedbackRow:
    rating_id: uuid.UUID
    job_id: uuid.UUID
    job_title: str
    job_status: str
    rater_id: uuid.UUID
    rater_name: str
    ratee_id: uuid.UUID
    ratee_name: str
    stars: int
    comment: str | None  # phone numbers masked
    created_at: datetime
    flags: list[Literal["contact", "rude", "after_report"]]
    moderation: Literal["kept", "comment_hidden", "hidden"] | None
    moderated_by_name: str | None
    moderated_at: datetime | None
    rater_no_shows_30d: int
    rater_given: int
    rater_given_avg: float
    ratee_avg: float | None  # as shown in the app now
    ratee_count: int


_FLAGGED = """
WITH flagged AS (
  SELECT r.*, array_remove(ARRAY[
    CASE WHEN regexp_replace(r.comment, :gaps, '', 'g') ~ :phone
           OR r.comment ~* :contact THEN 'contact' END,
    CASE WHEN r.comment ~* :rude THEN 'rude' END,
    CASE WHEN r.stars <= 2 AND EXISTS (
      SELECT 1 FROM safety.reports p WHERE p.reporter_id = r.ratee_id
        AND p.reported_user_id = r.rater_id
        AND p.created_at BETWEEN r.created_at - interval '7 days' AND r.created_at)
      THEN 'after_report' END], NULL) AS flags
  FROM reviews.ratings r
), picked AS (
  SELECT * FROM flagged f WHERE {where}
  ORDER BY COALESCE(f.moderated_at, f.created_at) DESC, f.id LIMIT :limit OFFSET :offset
)"""

_ROWS = """
SELECT p.id AS rating_id, p.job_id, j.title AS job_title, j.status AS job_status,
  p.rater_id, a.display_name AS rater_name, p.ratee_id, b.display_name AS ratee_name,
  p.stars, p.comment, p.created_at, p.flags, p.moderation, m.display_name AS moderated_by_name,
  p.moderated_at,
  (SELECT count(*) FROM safety.strikes k WHERE k.user_id = p.rater_id AND k.kind = 'no_show'
     AND k.voided_at IS NULL AND k.created_at > now() - interval '30 days')
     AS rater_no_shows_30d,
  g.n AS rater_given, g.avg AS rater_given_avg,
  s.avg AS ratee_avg, s.n AS ratee_count
FROM picked p
JOIN jobs.jobs j ON j.id = p.job_id
JOIN identity.users a ON a.id = p.rater_id
JOIN identity.users b ON b.id = p.ratee_id
LEFT JOIN identity.users m ON m.id = p.moderated_by
CROSS JOIN LATERAL (SELECT count(*) AS n, round(avg(stars), 1)::float AS avg
  FROM reviews.ratings WHERE rater_id = p.rater_id) g
CROSS JOIN LATERAL (SELECT count(*) AS n, round(avg(stars), 2)::float AS avg
  FROM reviews.ratings WHERE ratee_id = p.ratee_id AND moderation IS DISTINCT FROM 'hidden') s
ORDER BY COALESCE(p.moderated_at, p.created_at) DESC, p.id
"""

_TABS = {
    "flagged": "f.moderation IS NULL AND cardinality(f.flags) > 0",
    "hidden": "f.moderation IN ('comment_hidden', 'hidden')",
    "kept": "f.moderation = 'kept'",
    "all": "true",
}


def read_feedback(
    session_factory: sessionmaker[Session],
    tab: str,
    user_id: uuid.UUID | None,
    limit: int,
    offset: int = 0,
) -> list[FeedbackRow]:
    where = _TABS[tab]
    params: dict[str, Any] = {
        "gaps": GAPS,
        "phone": PHONE,
        "contact": CONTACT,
        "rude": RUDE,
        "limit": limit,
        "offset": offset,
    }
    if user_id:
        where += " AND (f.rater_id = :user OR f.ratee_id = :user)"
        params["user"] = user_id
    with session_factory() as s:
        rows = s.execute(text(_FLAGGED.format(where=where) + _ROWS), params).mappings().all()
    return [
        FeedbackRow(**{**r, "comment": r["comment"] and mask_phones(r["comment"])}) for r in rows
    ]
