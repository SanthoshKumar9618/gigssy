export type JobStatus =
  | "open"
  | "filled"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "expired";

export type Urgency = "normal" | "today" | "urgent";

export type IdType = "aadhaar" | "pan" | "driving_licence" | "voter_id";

export type KycRejectReason =
  | "blurry"
  | "mismatch_face"
  | "mismatch_name"
  | "expired_id"
  | "tampered"
  | "other";

/** RFC 9457 problem+json, as returned by the Gigssy API for every error. */
export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
}

export interface CategoryMeta {
  code: string;
  name: string;
  requires_police_check: boolean;
  unlock_paise: number;
}

export interface OpsKpiSnapshot {
  open_jobs: number;
  applications_today: number;
  unlocks_today: number;
  unlock_to_hire_pct: number;
  kyc_queue_depth: number;
  oldest_kyc_minutes: number;
  dead_letters_count: number;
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
  police_status: string;
  rating_avg: number | null;
  rating_count: number;
  jobs_done: number;
}

export interface PublicProfile {
  user_id: string;
  display_name: string;
  home_city_code: string | null;
  id_verified: boolean;
  police_cleared: boolean;
  rating_avg: number | null;
  rating_count: number;
  jobs_done: number;
}

// ---------------------------------------------------------------- trust (backend: trust/api)
export interface KycQueueItem {
  submission_id: string;
  user_id: string;
  id_type: IdType;
  submitted_at: string | null;
  age_minutes: number;
}

export interface KycQueueResponse {
  items: KycQueueItem[];
  oldest_age_minutes: number;
}

export interface KycSubmissionDetail {
  submission_id: string;
  user_id: string;
  id_type: IdType;
  id_last4: string;
  status: string;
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

/** Police-check review (F4.6). */
export type PoliceQueueItem = Schemas["PoliceQueueItem"];
export type PoliceCheckDetail = Schemas["PoliceCheckDetail"];
export type PoliceCheckResult = Schemas["PoliceCheckResponse"];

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

/** Row of GET /admin/v1/unlocks?user_id= (what a worker paid to unlock). */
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

/** Row of GET /admin/v1/users. The phone is masked: "+91 ••••••3210". */
export type AdminUser = Schemas["AdminUserOut"];
/** GET /admin/v1/users/{id}. */
export type AdminUserDetail = Schemas["AdminUserDetailOut"];
/** Row of GET /admin/v1/applications?freelancer_id=. */
export type AdminApplication = Schemas["AdminApplicationOut"];

/** GET /admin/v1/jobs: one page, the next cursor and counts per status. */
export type AdminJobList = Schemas["AdminJobListOut"];
export type AdminJob = Schemas["AdminJobOut"];
/** GET /admin/v1/jobs/{id}: applicants, status history and staff actions. */
export type AdminJobDetail = Schemas["AdminJobDetailOut"];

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
