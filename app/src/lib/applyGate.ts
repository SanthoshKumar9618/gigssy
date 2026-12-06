/**
 * Why someone can't apply to a gig, and what they can do about it (F2.2).
 *
 * Two sources, one shape:
 * - `applyPrecheck` looks at the person's own badges (`GET /v1/me`) before they tap, so the
 *   button never invites a tap that is sure to fail.
 * - `applyRefusal` turns the server's refusal code into the same shape. The server is the
 *   judge: the precheck is only a courtesy, and a stale badge still ends here.
 */

export type ApplyFix = "kyc" | "police" | "feed" | "refresh";

export interface ApplyBlock {
  code: string;
  title: string;
  message: string;
  /** The one action that helps; none when there is nothing the person can do in the app. */
  action?: { label: string; fix: ApplyFix };
}

const REFUSALS: Record<string, Omit<ApplyBlock, "code">> = {
  KYC_REQUIRED: {
    title: "Verify your ID to apply",
    message: "Clients only see applicants with a verified ID. It takes about 2 minutes.",
    action: { label: "Verify my ID", fix: "kyc" },
  },
  POLICE_CHECK_REQUIRED: {
    title: "This gig needs a police verification",
    message:
      "Gigs in this category (for example tuition or home help) need a police verification on your profile. " +
      "Upload your police clearance certificate once; our team checks it, usually within 2 working days.",
    action: { label: "Get police verified", fix: "police" },
  },
  APPLY_BANNED: {
    title: "Applying is paused for now",
    message:
      "You missed two accepted gigs in the last 30 days, so you can't apply for 7 days. " +
      "It ends on its own; nothing to do meanwhile.",
  },
  ACCOUNT_SUSPENDED: {
    title: "Your account is suspended",
    message: "You can't apply while it is suspended. Contact support if you think this is a mistake.",
  },
  BLOCKED: {
    title: "You can't apply to this gig",
    message: "You or this client blocked the other, so you can't apply to their gigs.",
    action: { label: "Find other gigs", fix: "feed" },
  },
  SLOTS_FULL: {
    title: "All slots are taken",
    message: "Someone was accepted for the last slot. There are other gigs near you.",
    action: { label: "Find other gigs", fix: "feed" },
  },
  JOB_NOT_OPEN: {
    title: "This gig is closed",
    message: "It was cancelled, finished or expired, so it takes no more applications.",
    action: { label: "Find other gigs", fix: "feed" },
  },
  OWN_JOB: {
    title: "This is your own gig",
    message: "You posted it, so you can't apply. Its applicants are listed on this page.",
    action: { label: "Refresh", fix: "refresh" },
  },
  ALREADY_APPLIED: {
    title: "You already applied",
    message: "One application per gig. Pull down to see its status.",
    action: { label: "Refresh", fix: "refresh" },
  },
};

/** The block for a refusal code from `POST /v1/jobs/{id}/applications`, or null if unknown. */
export function applyRefusal(code: string): ApplyBlock | null {
  const known = REFUSALS[code];
  return known ? { code, ...known } : null;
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
    return {
      code: "KYC_IN_REVIEW",
      title: "Your ID is being checked",
      message: "You can apply as soon as it is verified. We'll send you a notification.",
      action: { label: "Check status", fix: "kyc" },
    };
  }
  if (me.kycStatus !== "verified") return applyRefusal("KYC_REQUIRED");
  if (categoryNeedsPolice && me.policeStatus === "in_review") {
    return {
      code: "POLICE_IN_REVIEW",
      title: "Your police verification is being checked",
      message: "You can apply to this gig once it is approved. We'll send you a notification.",
      action: { label: "Check status", fix: "police" },
    };
  }
  if (categoryNeedsPolice && me.policeStatus === "expired") {
    return {
      code: "POLICE_EXPIRED",
      title: "Your police verification has expired",
      message: "Upload a new certificate to apply to gigs in this category again.",
      action: { label: "Renew verification", fix: "police" },
    };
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
