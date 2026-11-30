export type JobStatus =
  | "open"
  | "filled"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "expired";

export type Urgency = "normal" | "today" | "urgent";

export type KycRejectReason =
  | "blurry"
  | "mismatch_face"
  | "mismatch_name"
  | "expired_id"
  | "tampered"
  | "other";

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

export interface KycQueueItem {
  submission_id: string;
  user_id: string;
  display_name: string;
  id_type: "aadhaar" | "pan" | "driving_licence" | "voter_id";
  id_last4: string;
  submitted_at: string;
  front_signed_url?: string;
  selfie_signed_url?: string;
}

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
