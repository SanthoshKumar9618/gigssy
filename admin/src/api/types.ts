import type { components } from "./schema";

export type JobStatus =
  | "open"
  | "filled"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "expired";

export type IdType = "aadhaar" | "pan" | "driving_licence" | "voter_id";

export type KycRejectReason =
  | "blurry"
  | "mismatch_face"
  | "mismatch_name"
  | "expired_id"
  | "tampered"
  | "other"
  | "liveness_failed"
  | "document_not_verified"
  | "under_age";

/** RFC 9457 problem+json, as returned by the Gigssy API for every error. */
export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
}

export interface OpsKpiSnapshot {
  open_jobs: number;
  applications_today: number;
  unlocks_today: number;
  /** worker plans paid today, GST included */
  plan_paid_today_paise: number;
  unlock_to_hire_pct: number;
  kyc_queue_depth: number;
  oldest_kyc_minutes: number;
  dead_letters_count: number;
  // F4.7: safety and privacy queues
  open_reports: number;
  oldest_report_minutes: number;
  /** 6.2: cases waiting for us, and the longest wait */
  open_disputes: number;
  oldest_dispute_minutes: number;
  no_shows_7d: number;
  apply_bans_active: number;
  deletions_pending: number;
  deletions_stuck: number;
  /** A4: new emails and removed numbers waiting for a second admin */
  announcements_waiting: number;
  oldest_announcement_minutes: number;
  contact_changes_waiting: number;
  oldest_contact_change_minutes: number;
  // F5.3: money queues
  refunds_waiting: number;
  oldest_refund_minutes: number;
  refunds_failed: number;
  stuck_unlocks: number;
  /** S3: seconds since a running worker last checked in; null = none is running */
  worker_last_seen_seconds: number | null;
  /** S3: age in seconds of the oldest event still waiting for the worker (0 = none) */
  outbox_oldest_seconds: number;
}

/** GET /admin/v1/maps/usage (maps M7): counts only, since 00:00 UTC. */
export interface MapUsage {
  search_on: boolean;
  routes_on: boolean;
  /** false = no Redis, so nothing is counted (not the same as zero) */
  counted: boolean;
  credits_used: number | null;
  credits_limit: number | null;
  calls: Array<{ kind: string; ok: number; busy: number; failed: number }>;
}

/** GET /admin/v1/metrics/weekly (F5.3): weeks are Monday 00:00 IST, newest first. */
export interface WeekMetrics {
  week_start: string;
  partial: boolean;
  new_freelancers: number;
  new_clients: number;
  jobs_posted: number;
  applications: number;
  hires: number;
  unlocks: number;
  unlock_to_hire_pct: number | null;
  median_response_minutes: number | null;
  finished: number;
  no_shows: number;
  no_show_rate_pct: number | null;
  unlock_paid_paise: number;
  boost_paid_paise: number;
  plan_paid_paise: number;
}
export interface Cohort {
  week_start: string;
  size: number;
  /** % active in weeks 1..4 after signing up; null = that week isn't over */
  retention_pct: Array<number | null>;
}
export interface WeeklyMetrics {
  generated_at: string;
  timezone: string;
  weeks: WeekMetrics[];
  freelancer_cohorts: Cohort[];
  client_cohorts: Cohort[];
}

/** GET /admin/v1/categories: every category, on or off, with its prices in force now. */
export interface AdminCategory {
  code: string;
  name: string;
  /** off = hidden in the app, no new gigs (running gigs continue) */
  is_active: boolean;
  sort_order: number;
  boost_urgent_paise: number | null;
  boost_wide_paise: number | null;
  /** gigs open, filled or in progress in this category */
  open_jobs: number;
}
export interface CategoryCreate {
  code: string;
  name: string;
  sort_order: number;
  boost_urgent_paise?: number;
  boost_wide_paise?: number;
  reason: string;
}
export interface CategoryUpdate {
  name?: string;
  is_active?: boolean;
  sort_order?: number;
  reason: string;
}

/** GET /admin/v1/prices (Payments, B5): per kind and category, now and the next change. */
export type PriceKind = "boost_urgent" | "boost_wide";
export interface PriceEntry {
  amount_paise: number;
  valid_from: string;
  /** set when a scheduled change ends this price */
  valid_to: string | null;
}
export interface PriceItem {
  kind: PriceKind;
  category: string;
  current: PriceEntry | null;
  scheduled: PriceEntry | null;
}

/** GET /admin/v1/no-shows (Safety, BR-15) */
export interface NoShowItem {
  /** Who did not come (A6). Only a worker's no-shows pause applying. */
  kind: "no_show" | "client_no_show";
  /** The help case where staff decided it; only for a client. */
  dispute_id: string | null;
  strike_id: string;
  user_id: string;
  /** null once the worker is hidden or suspended */
  user_name: string | null;
  job_title: string | null;
  /** null once the client is hidden or suspended */
  client_name: string | null;
  job_id: string;
  /** null for a client: the case is the record */
  application_id: string | null;
  created_at: string;
  voided_at: string | null;
  voided_by: string | null;
  void_note: string | null;
  /** counted (not voided) no-shows of this worker in the last 30 days */
  strikes_30d: number;
  /** running apply ban, if any */
  ban_until: string | null;
}

/** GET /admin/v1/deletion-requests (Identity, DPDP) */
export interface DeletionRequestItem {
  request_id: string;
  user_id: string;
  /** "cancelled" = the user undid it */
  status: "requested" | "in_progress" | "completed" | "rejected" | "cancelled";
  requested_at: string;
  erase_after: string;
  started_at: string | null;
  completed_at: string | null;
  /** module -> when it finished */
  steps: Record<string, string> | null;
  /** in progress for over an hour */
  stuck: boolean;
  /** why a waiting request doesn't start: an admin's hold, a serious open report or a case */
  held_for: "hold" | "report" | "case" | null;
  /** end of the longest running hold */
  hold_until: string | null;
}

// ---------------------------------------------------------------- identity (backend: identity/api)
export interface TokenResponse {
  user_id: string;
  access_token: string;
  refresh_token: string;
  token_type: "bearer";
  expires_in: number;
}

export interface Me {
  user_id: string;
  display_name: string;
  phone_last4: string;
  home_city_code: string | null;
  status: string;
  roles: string[];
  kyc_status: string;
  rating_avg: number | null;
  rating_count: number;
  jobs_done: number;
}

export interface PublicProfile {
  user_id: string;
  display_name: string;
  home_city_code: string | null;
  id_verified: boolean;
  rating_avg: number | null;
  rating_count: number;
  jobs_done: number;
}

// ---------------------------------------------------------------- trust (backend: trust/api)
/** K1: "manual" = ID photos a reviewer compares; "hosted" = a selfie and a DigiLocker Aadhaar,
 * with the results of the automatic liveness and face-match checks. */
export type KycMethod = "manual" | "hosted";

export interface KycQueueItem {
  submission_id: string;
  user_id: string;
  /** null once hidden or suspended */
  display_name?: string | null;
  /** null when a hosted check reported no document type */
  id_type: IdType | null;
  method?: KycMethod;
  submitted_at: string | null;
  age_minutes: number;
}

export interface FaceMatchLimits {
  /** at or above: a match */
  auto_approve: number;
  /** under: clearly someone else */
  auto_reject: number;
}

/** K3: one hosted check as a reviewer sees it (staff only: the app never gets scores). */
export interface KycCheckResult {
  check_type: "digilocker" | "liveness" | "face_match" | (string & {});
  status: "passed" | "failed" | "error" | (string & {});
  /** 0-100, for liveness and face match */
  score?: number | null;
  /** the provider's own code, e.g. FACE_MISMATCH */
  result_code?: string | null;
}

export interface KycQueueResponse {
  items: KycQueueItem[];
  oldest_age_minutes: number;
}

export interface KycSubmissionDetail {
  submission_id: string;
  user_id: string;
  id_type: IdType | null;
  id_last4: string | null;
  status: string;
  method?: KycMethod;
  provider?: string | null;
  submitted_at?: string | null;
  checks?: KycCheckResult[];
  /** The backend rule's face-score limits (trust decide_hosted). */
  face_match_limits?: FaceMatchLimits;
  /** Hosted: the name on the ID, whether it looks like the profile name, and 18 or older. */
  verified_name?: string | null;
  name_matches?: boolean | null;
  adult?: boolean | null;
  /** Another account already verified with this same ID. */
  same_id_user_id?: string | null;
  /** Why the server will refuse an approval; empty = allowed. */
  approve_blockers?: string[];
  /** slot name ("front" | "back" | "selfie" | "business_proof") -> 60-second signed URL */
  image_urls: Record<string, string>;
  urls_expire_in_seconds: number;
}

export interface KycStatus {
  submission_id: string | null;
  status: "none" | "in_review" | "approved" | "rejected" | "superseded";
  id_type: IdType | null;
  reject_reason: KycRejectReason | null;
  submitted_at: string | null;
  decided_at: string | null;
}

export interface KycDecision {
  approve: boolean;
  reject_reason?: KycRejectReason;
  note?: string;
}

export interface KycRevoke {
  reason: KycRejectReason;
  note: string;
}

export type DecidedKyc = Schemas["DecidedKycItem"];
export type DecidedKycStatus = "approved" | "rejected";
export type AccountStatus = "active" | "suspended" | "deletion_pending" | "deleted";

/** Row of GET /admin/v1/reports (open: oldest first; decided: newest first). */
export interface SafetyReportItem {
  report_id: string;
  reporter_id: string;
  reported_user_id: string;
  /** null once the account is hidden or suspended */
  reported_name: string | null;
  job_id: string | null;
  reason: string;
  details: string | null;
  status: "open" | "actioned" | "dismissed";
  created_at: string;
  /** different people who reported this user in the last 24 h (3 = auto-hidden, BR-20) */
  reporters_24h: number;
  resolved_at: string | null;
  /** open reports about this person, this one included */
  open_reports: number;
  /** "auto" = hidden by BR-20, "staff" = suspended by an admin, null = neither */
  suspended_by: "auto" | "staff" | null;
}

export type ReportAction = "dismiss" | "warn" | "suspend";

export type RefundStatus = "requested" | "approved" | "processed" | "failed" | "rejected";

/** Row of GET /admin/v1/refunds (newest first). */
export interface RefundQueueItem {
  refund_id: string;
  payment_id: string;
  order_id: string;
  user_id: string;
  amount_paise: number;
  reason: string;
  status: RefundStatus;
  source: string;
  requested_by: string | null;
  approved_by: string | null;
  attempts: number;
  last_error: string | null;
  gateway_refund_id: string | null;
  created_at: string;
  processed_at: string | null;
}

/** Row of GET /admin/v1/orders (newest first). The API returns plain dicts, so typed here. */
export interface AdminOrder {
  order_id: string;
  user_id: string;
  user_name: string | null;
  kind: string;
  application_id: string | null;
  amount_paise: number;
  gateway: string;
  gateway_order_id: string | null;
  status: string;
  created_at: string;
  paid_at: string | null;
  /** The captured payment, or null before payment. A refund is opened on this. */
  payment_id: string | null;
  /** Captured minus refunds already requested/approved/processed. */
  refundable_paise: number;
}

/** GET /admin/v1/payments/{id}/receipt: what the person sees in the app, with their name. */
export type PaymentReceipt = components["schemas"]["StaffReceiptOut"];

/** Row of GET /admin/v1/unlocks?user_id= (contacts a worker opened). */
export interface AdminUnlock {
  unlock_id: string;
  application_id: string;
  job_id: string;
  order_id: string;
  granted_at: string;
  amount_paise: number;
  order_status: string;
}

/** Row of GET /admin/v1/webhooks. The payload stays on the server. */
export interface WebhookEvent {
  id: string;
  gateway: string;
  event_id: string;
  event_type: string;
  signature_ok: boolean;
  error: string | null;
  received_at: string;
  processed_at: string | null;
}

/** Row of GET /admin/v1/dead-letters: an outbox event a handler could not process. */
export interface DeadLetter {
  id: number;
  handler: string;
  event_id: string;
  error: string;
  attempts: number;
  failed_at: string;
  replayed_at: string | null;
}

// ---------------------------------------------------------------- staff user lookup (F1)
// Taken from the generated contract so they can never drift from the API.
type Schemas = import("./schema").components["schemas"];

/** Row of GET /admin/v1/users. `phone` and `email` are null for a reviewer, who gets `phone_masked`. */
export type AdminUser = Schemas["AdminUserOut"];
/** GET /admin/v1/users/{id}. */
export type AdminUserDetail = Schemas["AdminUserDetailOut"];
export type ProfilePart = "photo" | "name" | "bio";
/** A9 and A10. */
export type StaffMessage = Schemas["StaffMessageOut"];
export type Announcement = Schemas["AnnouncementOut"];
export type StaffNote = Schemas["NoteOut"];
export type Decision = Schemas["DecisionOut"];
export type StaffPresence = Schemas["StaffPresenceOut"];
export type StaffPresencePage = Schemas["StaffPresencePage"];
/** Row of GET /admin/v1/applications?freelancer_id=. */
export type AdminApplication = Schemas["AdminApplicationOut"];

/** GET /admin/v1/jobs: one page, the next cursor and counts per status. */
/** Audit log and staff (6.3). */
export type AuditRow = Schemas["AuditRowOut"];
export type AuditPage = Schemas["AuditPageOut"];
export type AuditExport = Schemas["AuditExportOut"];
/** Excel reports (29 Dec 2026). */
export type ExcelReport = Schemas["ExcelReportOut"];
export type ExcelKind = ExcelReport["kind"];
export type ExcelFilter = Partial<Record<ExcelReport["filters"][number] | "first_day" | "last_day", string>>;
export interface ExcelFile {
  name: string;
  rows: number;
  content: Blob;
}
/** Redesign 6.10: System health, Settings, Boosts, Growth, Fraud signals and Feedback. */
export type SystemHealth = Schemas["HealthOut"];
export type Integration = Schemas["Integration"];
export type Rules = Schemas["Rules"];
export type Boosts = Schemas["BoostsOut"];
export type Growth = Schemas["Growth"];
export type Signals = Schemas["SignalsOut"];
export type Signal = Schemas["Signal"];
export type Feedback = Schemas["FeedbackRow"];
export type RatingDecision = Schemas["ModerateBody"];
export type StaffMember = Schemas["StaffMemberOut"];
export type SecondStepState = Schemas["SecondStepOut"];
export type SecondStepSetup = Schemas["SetupOut"];
export type ReviewerChange = Schemas["ReviewerBody"];
/** Cases about gigs (Safety, 6.2). */
export type StaffDispute = Schemas["StaffDisputeOut"];
export type StaffDisputeDetail = Schemas["StaffDisputeDetailOut"];
export type DisputeDecision = Schemas["DisputeResolveBody"];
export type AdminJobList = Schemas["AdminJobListOut"];
/** GET /admin/v1/jobs/{id}: applicants, status history and staff actions. */
export type AdminJobDetail = Schemas["AdminJobDetailOut"];

/** A new phone or email, by the person or by two admins (A4). */
export type ContactChange = Schemas["ContactChangeOut"];

/** Legal holds and the chat behind a report (A3). */
export type UserHolds = Schemas["HoldsOut"];
export type LegalHold = Schemas["HoldOut"];
export type ReportChat = Schemas["ReportChatOut"];
export type ReportChatMessage = Schemas["ReportChatMessageOut"];

/** Row of GET /admin/v1/users/{id}/suspensions (newest first). */
export interface SuspensionRecord {
  id: string;
  user_id: string;
  reason: string;
  /** "staff" by an admin, "auto" for the BR-20 three-reports hide */
  source: string;
  starts_at: string;
  ends_at: string | null;
  lifted_at: string | null;
  created_by: string | null;
  lifted_by: string | null;
}


// ---------------------------------------------------------------- worker plan (12 Dec 2026)
// Taken from the generated contract, so the console can't drift from the API.
export type PlanSettings = components["schemas"]["PlanSettingsOut"];
export type UserPlan = components["schemas"]["UserPlanOut"];
export type PlanSettingsChange = components["schemas"]["PlanSettingsBody"];
