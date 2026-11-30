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

// ---------------------------------------------------------------- not yet wired (Phase 3/4)
export interface SafetyReportItem {
  report_id: string;
  reported_user_id: string;
  reason: string;
  details: string;
  reports_in_24h: number;
  status: "open" | "actioned" | "dismissed";
}

export interface RefundQueueItem {
  refund_id: string;
  payment_id: string;
  amount_paise: number;
  reason: string;
  requested_by: string;
  approved_by: string | null;
  status: "requested" | "approved" | "processed" | "rejected";
}
