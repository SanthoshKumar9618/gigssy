/**
 * Why someone can't apply to a gig, and what they can do about it (F2.2).
 *
 * Two sources, one shape:
 * - `applyPrecheck` looks at the person's own badges (`GET /v1/me`) before they tap, so the
 *   button never invites a tap that is sure to fail.
 * - `applyRefusal` turns the server's refusal code into the same shape. The server is the
 *   judge: the precheck is only a courtesy, and a stale badge still ends here.
 */

import { type StringKey, translate as tr } from "../i18n";

export type ApplyFix = "kyc" | "police" | "feed" | "refresh";

export interface ApplyBlock {
  code: string;
  title: string;
  message: string;
  /** The one action that helps; none when there is nothing the person can do in the app. */
  action?: { label: string; fix: ApplyFix };
}

/** Words are i18n keys, turned into the app's language when the block is built. */
type BlockKeys = { title: StringKey; message: StringKey; action?: { label: StringKey; fix: ApplyFix } };

function build(code: string, k: BlockKeys): ApplyBlock {
  return {
    code,
    title: tr(k.title),
    message: tr(k.message),
    ...(k.action ? { action: { label: tr(k.action.label), fix: k.action.fix } } : {}),
  };
}

const FIND_OTHER = { label: "gate.findOther", fix: "feed" } as const;
const REFRESH = { label: "gate.refresh", fix: "refresh" } as const;

const REFUSALS: Record<string, BlockKeys> = {
  KYC_REQUIRED: { title: "gate.kycTitle", message: "gate.kycBody", action: { label: "gate.kycAction", fix: "kyc" } },
  POLICE_CHECK_REQUIRED: {
    title: "gate.policeTitle",
    message: "gate.policeBody",
    action: { label: "gate.policeAction", fix: "police" },
  },
  APPLY_BANNED: { title: "gate.bannedTitle", message: "gate.bannedBody" },
  ACCOUNT_SUSPENDED: { title: "gate.suspendedTitle", message: "gate.suspendedBody" },
  BLOCKED: { title: "gate.blockedTitle", message: "gate.blockedBody", action: FIND_OTHER },
  SLOTS_FULL: { title: "gate.fullTitle", message: "gate.fullBody", action: FIND_OTHER },
  JOB_NOT_OPEN: { title: "gate.closedTitle", message: "gate.closedBody", action: FIND_OTHER },
  OWN_JOB: { title: "gate.ownTitle", message: "gate.ownBody", action: REFRESH },
  ALREADY_APPLIED: { title: "gate.alreadyTitle", message: "gate.alreadyBody", action: REFRESH },
};

/** The block for a refusal code from `POST /v1/jobs/{id}/applications`, or null if unknown. */
export function applyRefusal(code: string): ApplyBlock | null {
  const known = REFUSALS[code];
  return known ? build(code, known) : null;
}

export interface ApplicantBadges {
  kycStatus: string;
  policeStatus: string;
}

/**
 * The block to show instead of "I'm interested", or null when the person may try.
 * Order follows the server's chain: KYC first, then the police check.
 */
export function applyPrecheck(me: ApplicantBadges, categoryNeedsPolice: boolean): ApplyBlock | null {
  if (me.kycStatus === "in_review") {
    return build("KYC_IN_REVIEW", {
      title: "gate.kycReviewTitle",
      message: "gate.kycReviewBody",
      action: { label: "gate.checkStatus", fix: "kyc" },
    });
  }
  if (me.kycStatus !== "verified") return applyRefusal("KYC_REQUIRED");
  if (categoryNeedsPolice && me.policeStatus === "in_review") {
    return build("POLICE_IN_REVIEW", {
      title: "gate.policeReviewTitle",
      message: "gate.policeReviewBody",
      action: { label: "gate.checkStatus", fix: "police" },
    });
  }
  if (categoryNeedsPolice && me.policeStatus === "expired") {
    return build("POLICE_EXPIRED", {
      title: "gate.policeExpiredTitle",
      message: "gate.policeExpiredBody",
      action: { label: "gate.renew", fix: "police" },
    });
  }
  if (categoryNeedsPolice && me.policeStatus !== "cleared") return applyRefusal("POLICE_CHECK_REQUIRED");
  return null;
}

/** The block for a gig that isn't taking applications, judged from the detail itself. */
export function closedJobBlock(status: string, slotsLeft: number): ApplyBlock | null {
  if (status === "filled" || (status === "open" && slotsLeft <= 0)) return applyRefusal("SLOTS_FULL");
  if (status !== "open") return applyRefusal("JOB_NOT_OPEN");
  return null;
}
