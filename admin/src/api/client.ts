import { tokenStore as defaultTokenStore, type TokenStore } from "../auth/session";
import type {
  PaymentReceipt,
  AdminApplication,
  Announcement,
  Decision,
  StaffMessage,
  StaffNote,
  AdminCategory,
  CategoryCreate,
  CategoryUpdate,
  AdminJobDetail,
  AuditExport,
  ExcelFile,
  ExcelFilter,
  ExcelKind,
  ExcelReport,
  AuditPage,
  DisputeDecision,
  ReviewerChange,
  Boosts,
  Feedback,
  Growth,
  RatingDecision,
  Rules,
  Signal,
  Signals,
  SecondStepSetup,
  SecondStepState,
  StaffMember,
  SystemHealth,
  StaffDispute,
  StaffDisputeDetail,
  AdminJobList,
  AdminUser,
  AdminUserDetail,
  AccountStatus,
  StaffPresencePage,
  DecidedKyc,
  DecidedKycStatus,
  KycDecision,
  KycQueueResponse,
  KycRevoke,
  KycStatus,
  KycSubmissionDetail,
  Me,
  NoShowItem,
  ProfilePart,
  PlanSettings,
  PlanSettingsChange,
  PriceItem,
  PriceKind,
  UserPlan,
  WeeklyMetrics,
  DeletionRequestItem,
  ReportChat,
  ContactChange,
  UserHolds,
  MapUsage,
  OpsKpiSnapshot,
  ProblemDetail,
  PublicProfile,
  RefundQueueItem,
  AdminOrder,
  AdminUnlock,
  DeadLetter,
  WebhookEvent,
  RefundStatus,
  ReportAction,
  SafetyReportItem,
  SuspensionRecord,
  TokenResponse,
} from "./types";

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8080";

/**
 * Storage links: absolute signed GCS URLs in production, relative "/v1/dev-storage/..."
 * links on our own API in local development. Only relative ones get the API base.
 */
export function storageUrl(url: string, base: string = BASE_URL): string {
  return url.startsWith("/") ? `${base.replace(/\/$/, "")}${url}` : url;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(problem: ProblemDetail) {
    super(problem.detail);
    this.code = problem.code;
    this.status = problem.status;
  }
}

export function formatPaise(paise: number): string {
  return `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface RequestOptions extends RequestInit {
  /** Send the bearer token (default true). Login endpoints set this to false. */
  auth?: boolean;
}

/**
 * Builds the API client. Exposed as a factory so tests can inject a fake fetch and store.
 *
 * Token refresh: on 401, refresh once and retry the request. Concurrent 401s share ONE
 * refresh: two parallel refreshes would present the same refresh token twice, and the
 * backend treats reuse as theft and revokes the whole session family (doc 3).
 */
export function createApiClient(
  fetchImpl: FetchFn = (input, init) => fetch(input, init),
  store: TokenStore = defaultTokenStore,
  baseUrl: string = BASE_URL,
  onSessionExpired: () => void = () => undefined,
  onSecondStepNeeded: () => void = () => undefined
) {
  let refreshing: Promise<boolean> | null = null;

  async function parse<T>(res: Response): Promise<T> {
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as ProblemDetail | null;
      if (body?.code === "SECOND_STEP_NEEDED") onSecondStepNeeded();
      if (body?.code) throw new ApiError(body);
      throw new ApiError({
        type: "about:blank",
        title: "HTTP error",
        status: res.status,
        code: `HTTP_${res.status}`,
        detail: `Request failed with HTTP ${res.status}`,
      });
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  function send(path: string, init: RequestOptions): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Content-Type", "application/json");
    if (init.method === "POST" && !headers.has("Idempotency-Key")) {
      headers.set("Idempotency-Key", crypto.randomUUID());
    }
    const access = store.getAccess();
    if (init.auth !== false && access) headers.set("Authorization", `Bearer ${access}`);
    return fetchImpl(`${baseUrl}${path}`, { ...init, headers });
  }

  async function refreshOnce(): Promise<boolean> {
    if (!refreshing) {
      refreshing = (async () => {
        const refresh = store.getRefresh();
        if (!refresh) return false;
        try {
          const res = await send("/v1/auth/refresh", {
            method: "POST",
            auth: false,
            body: JSON.stringify({ refresh_token: refresh }),
          });
          if (!res.ok) return false;
          const tokens = (await res.json()) as TokenResponse;
          store.set(tokens.access_token, tokens.refresh_token);
          return true;
        } catch {
          return false;
        }
      })().finally(() => {
        refreshing = null;
      });
    }
    return refreshing;
  }

  /** Sends it; a 401 refreshes the session once and tries again. */
  async function sendSignedIn(path: string, init: RequestOptions): Promise<Response> {
    let res = await send(path, init);
    if (res.status === 401 && init.auth !== false) {
      if (await refreshOnce()) {
        res = await send(path, init);
      } else {
        store.clear();
        onSessionExpired();
      }
    }
    return res;
  }

  async function request<T>(path: string, init: RequestOptions = {}): Promise<T> {
    return parse<T>(await sendSignedIn(path, init));
  }

  /** A file: its content, and the name the server gave it. */
  async function requestFile(path: string, init: RequestOptions): Promise<ExcelFile> {
    const res = await sendSignedIn(path, init);
    if (!res.ok) return parse<ExcelFile>(res); // throws the server's reason
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1];
    return { name: name ?? "gigssy.xlsx", rows: Number(res.headers.get("X-Export-Rows") ?? 0), content: await res.blob() };
  }

  return {
    /** Restore a session after a page reload (access token is memory-only). */
    restoreSession: refreshOnce,

    // ---------------------------------------------------------------- auth
    /** Public "delete my account" page (Google Play): the account's email (or phone) + the
     * code sent there, no sign-in. */
    requestDeletionOnWeb: (target: string, code: string) =>
      request<{ status: string; erase_after: string; undo_window_days: number }>(
        "/v1/account/deletion-request",
        {
          method: "POST",
          auth: false,
          body: JSON.stringify(
            target.includes("@") ? { email: target, code } : { phone_e164: target, code }
          ),
        }
      ),
    /** Email a 6-digit code (MSG91). Codes go by email until SMS (DLT) is approved. */
    requestEmailCode: (email: string) =>
      request<{ status: string; email_masked: string }>("/v1/auth/email/code", {
        method: "POST",
        auth: false,
        body: JSON.stringify({ email }),
      }),

    async verifyEmailCode(email: string, code: string): Promise<TokenResponse> {
      const tokens = await request<TokenResponse>("/v1/auth/email/verify", {
        method: "POST",
        auth: false,
        body: JSON.stringify({ email, code }),
      });
      store.set(tokens.access_token, tokens.refresh_token);
      return tokens;
    },
    requestOtp: (phone_e164: string) =>
      request<{ status: string; phone_last4: string }>("/v1/auth/otp/request", {
        method: "POST",
        auth: false,
        body: JSON.stringify({ phone_e164 }),
      }),

    async verifyOtp(phone_e164: string, code: string): Promise<TokenResponse> {
      const tokens = await request<TokenResponse>("/v1/auth/otp/verify", {
        method: "POST",
        auth: false,
        body: JSON.stringify({ phone_e164, code }),
      });
      store.set(tokens.access_token, tokens.refresh_token);
      return tokens;
    },

    /** Mobile number (E.164) or email + password. 401 INVALID_CREDENTIALS, 429 LOGIN_LOCKED. */
    async passwordLogin(identifier: string, password: string): Promise<TokenResponse> {
      const tokens = await request<TokenResponse>("/v1/auth/password/login", {
        method: "POST",
        auth: false,
        body: JSON.stringify({ identifier, password }),
      });
      store.set(tokens.access_token, tokens.refresh_token);
      return tokens;
    },

    async logout(): Promise<void> {
      const refresh = store.getRefresh();
      store.clear();
      if (refresh) {
        await request<void>("/v1/auth/logout", {
          method: "POST",
          auth: false,
          body: JSON.stringify({ refresh_token: refresh }),
        }).catch(() => undefined); // already logged out locally; server revoke is best effort
      }
    },

    getMe: () => request<Me>("/v1/me"),
    getPublicProfile: (userId: string) => request<PublicProfile>(`/v1/users/${encodeURIComponent(userId)}/public`),

    // ---------------------------------------------------------------- meta / ops
    getMeta: () =>
      request<{
        min_app_version: string;
        cities: Array<{ code: string; name: string; is_live: boolean }>;
        categories: Array<{
          code: string;
          name: string;
        }>;
      }>("/v1/meta", { auth: false }),

    getAdminKpis: () => request<OpsKpiSnapshot>("/admin/v1/kpis"),
    getMapUsage: () => request<MapUsage>("/admin/v1/maps/usage"),

    /** Admins only (F5.3). Counts, rates and money per IST week, plus signup cohorts. */
    getWeeklyMetrics: (weeks = 12) => request<WeeklyMetrics>(`/admin/v1/metrics/weekly?weeks=${weeks}`),

    // ---------------------------------------------------------------- KYC review (Trust)
    getKycQueue: (limit = 50, offset = 0) => request<KycQueueResponse>(`/admin/v1/kyc/queue?limit=${limit}&offset=${offset}`),

    /** Approved or rejected ones, newest decision first. No images, so nothing is audited. */
    getDecidedKyc: (status: DecidedKycStatus, limit = 50, offset = 0) =>
      request<DecidedKyc[]>(`/admin/v1/kyc/decided?status=${status}&limit=${limit}&offset=${offset}`),

    /** Opens the ID images. The server writes a `pii.view` audit row on EVERY call. */
    openKycSubmission: (submissionId: string) =>
      request<KycSubmissionDetail>(`/admin/v1/kyc/${encodeURIComponent(submissionId)}`),

    decideKyc: (submissionId: string, decision: KycDecision) =>
      request<KycStatus>(`/admin/v1/kyc/${encodeURIComponent(submissionId)}/decision`, {
        method: "POST",
        body: JSON.stringify(decision),
      }),

    /** Takes an approved verification back: the badge goes and the person is told. */
    revokeKyc: (submissionId: string, body: KycRevoke) =>
      request<KycStatus>(`/admin/v1/kyc/${encodeURIComponent(submissionId)}/revoke`, {
        method: "POST",
        body: JSON.stringify(body),
      }),

    // ---------------------------------------------------------------- refunds (Payments)
    /** status=requested: waiting for a SECOND admin; status=failed: the gateway refused. */
    listRefunds: (status?: RefundStatus, limit = 100, offset = 0) =>
      request<RefundQueueItem[]>(
        `/admin/v1/refunds?limit=${limit}&offset=${offset}${status ? `&status=${encodeURIComponent(status)}` : ""}`
      ),

    /** The server refuses (409) if you are the admin who requested it (two-person rule). */
    decideRefund: (refundId: string, approve: boolean) =>
      request<{ refund_id: string; status: string }>(
        `/admin/v1/refunds/${encodeURIComponent(refundId)}/${approve ? "approve" : "reject"}`,
        { method: "POST" }
      ),

    /** Step 1 of 2 (admin only): a DIFFERENT admin must approve before money moves. */
    requestRefund: (body: { payment_id: string; amount_paise: number; reason: string; note: string }) =>
      request<{ refund_id: string; status: string }>(`/admin/v1/refunds`, {
        method: "POST",
        body: JSON.stringify(body),
      }),

    /** A refund the gateway refused 5 times goes back to the worker. */
    retryRefund: (refundId: string) =>
      request<{ refund_id: string; status: string }>(`/admin/v1/refunds/${encodeURIComponent(refundId)}/retry`, {
        method: "POST",
      }),

    // ---------------------------------------------------------------- dead letters (F3.6)
    listDeadLetters: (onlyOpen: boolean, limit = 200, offset = 0) =>
      request<DeadLetter[]>(`/admin/v1/dead-letters?only_open=${onlyOpen}&limit=${limit}&offset=${offset}`),

    /** Admin only. 409 = the handler failed again (message says why); it stays parked. */
    replayDeadLetter: (id: number) =>
      request<{ id: number; status: string }>(`/admin/v1/dead-letters/${id}/replay`, {
        method: "POST",
      }),

    // ---------------------------------------------------------------- orders & webhooks (F3.5)
    /** A8: ask the payment company about one order now. 503 = it didn't answer. */
    checkOrder: (orderId: string) =>
      request<{ outcome: string }>(`/admin/v1/orders/${encodeURIComponent(orderId)}/check`, { method: "POST" }),

    listOrders: (f: { status?: string; userId?: string; limit?: number; offset?: number } = {}) => {
      const q = new URLSearchParams({ limit: String(f.limit ?? 200), offset: String(f.offset ?? 0) });
      if (f.status) q.set("status", f.status);
      if (f.userId) q.set("user_id", f.userId);
      return request<AdminOrder[]>(`/admin/v1/orders?${q}`);
    },

    paymentReceipt: (paymentId: string) => request<PaymentReceipt>(`/admin/v1/payments/${encodeURIComponent(paymentId)}/receipt`),

    listUserUnlocks: (userId: string, limit = 50) =>
      request<AdminUnlock[]>(`/admin/v1/unlocks?user_id=${encodeURIComponent(userId)}&limit=${limit}`),

    /** only_problems: bad signature or an error while handling it. */
    listWebhooks: (onlyProblems: boolean, limit = 200, offset = 0) =>
      request<WebhookEvent[]>(`/admin/v1/webhooks?only_problems=${onlyProblems}&limit=${limit}&offset=${offset}`),

    // ---------------------------------------------------------------- reports (Safety)
    getReports: (f: { status?: SafetyReportItem["status"]; userId?: string; limit?: number; offset?: number } = {}) => {
      const q = new URLSearchParams({ status: f.status ?? "open", limit: String(f.limit ?? 100), offset: String(f.offset ?? 0) });
      if (f.userId) q.set("user_id", f.userId);
      return request<SafetyReportItem[]>(`/admin/v1/reports?${q}`);
    },

    /** Admins only. Every call is audited (`report.chat_view`): ask on a click, never in a loop. */
    getReportChat: (reportId: string) => request<ReportChat>(`/admin/v1/reports/${encodeURIComponent(reportId)}/chat`),

    // ---------------------------------------------------------------- legal holds (A3), admins only
    // ---------------------------------------------------------------- messages, notes, decisions (A9, A10)
    listMessagesTo: (userId: string) => request<StaffMessage[]>(`/admin/v1/users/${encodeURIComponent(userId)}/messages`),

    writeTo: (userId: string, b: { title: string; body: string }) =>
      request<void>(`/admin/v1/users/${encodeURIComponent(userId)}/messages`, { method: "POST", body: JSON.stringify(b) }),

    listAnnouncements: (f: { limit?: number; offset?: number } = {}) =>
      request<Announcement[]>(`/admin/v1/announcements?limit=${f.limit ?? 50}&offset=${f.offset ?? 0}`),

    getAudience: (f: { city?: string; role?: string }) => {
      const q = new URLSearchParams();
      if (f.city) q.set("city_code", f.city);
      if (f.role) q.set("role", f.role);
      return request<{ people: number }>(`/admin/v1/announcements/audience?${q}`);
    },

    askAnnouncement: (b: { title: string; body: string; city_code: string | null; role: string | null; push: boolean }) =>
      request<{ announcement_id: string }>(`/admin/v1/announcements`, { method: "POST", body: JSON.stringify(b) }),

    decideAnnouncement: (id: string, approve: boolean) =>
      request<void>(`/admin/v1/announcements/${encodeURIComponent(id)}/decision`, { method: "POST", body: JSON.stringify({ approve }) }),

    stopAnnouncement: (id: string) => request<void>(`/admin/v1/announcements/${encodeURIComponent(id)}/stop`, { method: "POST" }),

    listNotes: (userId: string) => request<StaffNote[]>(`/admin/v1/users/${encodeURIComponent(userId)}/notes`),

    addNote: (userId: string, body: string) =>
      request<void>(`/admin/v1/users/${encodeURIComponent(userId)}/notes`, { method: "POST", body: JSON.stringify({ body }) }),

    listDecisions: () => request<Decision[]>(`/admin/v1/decisions`),

    /** 409 = a colleague has it. */
    takeDecision: (queue: string, itemId: string) =>
      request<void>(`/admin/v1/decisions/${queue}/${encodeURIComponent(itemId)}/owner`, { method: "PUT" }),

    giveBackDecision: (queue: string, itemId: string) =>
      request<void>(`/admin/v1/decisions/${queue}/${encodeURIComponent(itemId)}/owner`, { method: "DELETE" }),

    /** A7. 409 = already empty, or a name that was checked with an ID. */
    removeProfileParts: (userId: string, b: { parts: ProfilePart[]; reason: string }) =>
      request<void>(`/admin/v1/users/${encodeURIComponent(userId)}/profile/remove`, { method: "POST", body: JSON.stringify(b) }),

    getHolds: (userId: string) => request<UserHolds>(`/admin/v1/users/${encodeURIComponent(userId)}/holds`),

    placeHold: (userId: string, b: { reason: string; days: number }) =>
      request<UserHolds>(`/admin/v1/users/${encodeURIComponent(userId)}/holds`, { method: "POST", body: JSON.stringify(b) }),

    /** 403 = the admin who placed it; 409 = already ended. */
    releaseHold: (holdId: string, note: string) =>
      request<void>(`/admin/v1/holds/${encodeURIComponent(holdId)}/release`, { method: "POST", body: JSON.stringify({ note }) }),

    // ---------------------------------------------------------------- phone and email changes (A4), admins only
    listContactChanges: (f: { status?: ContactChange["status"]; userId?: string; limit?: number; offset?: number }) => {
      const q = new URLSearchParams({ limit: String(f.limit ?? 100), offset: String(f.offset ?? 0) });
      if (f.status) q.set("status", f.status);
      if (f.userId) q.set("user_id", f.userId);
      return request<ContactChange[]>(`/admin/v1/contact-changes?${q}`);
    },

    /** Nothing changes until a second admin approves. */
    askNewEmail: (userId: string, b: { email: string; reason: string; id_compared: true }) =>
      request<{ change_id: string }>(`/admin/v1/users/${encodeURIComponent(userId)}/contact/email`, { method: "POST", body: JSON.stringify(b) }),

    askPhoneRemoval: (userId: string, reason: string) =>
      request<{ change_id: string }>(`/admin/v1/users/${encodeURIComponent(userId)}/contact/remove-phone`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),

    /** 403 TWO_PERSON_RULE = the admin who asked can't approve. */
    decideContactChange: (changeId: string, approve: boolean, note: string) =>
      request<void>(`/admin/v1/contact-changes/${encodeURIComponent(changeId)}/decision`, {
        method: "POST",
        body: JSON.stringify({ approve, note }),
      }),

    resolveReport: (
      reportId: string,
      payload: { action: ReportAction; note: string; duration_days?: number | null }
    ) =>
      request<{ report_id: string; status: string; user_suspended: boolean }>(`/admin/v1/reports/${encodeURIComponent(reportId)}/resolve`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),

    // ---------------------------------------------------------------- users (staff lookup)
    /** A full mobile number is matched exactly (via its hash); anything else matches names. */
    searchUsers: (q: string, limit = 50) =>
      request<AdminUser[]>(`/admin/v1/users?q=${encodeURIComponent(q)}&limit=${limit}`),

    /** Everyone, newest account first; `q` and `status` narrow it. */
    /** Who has the app open now, and when the others were last seen. At most 100 people at once. */
    getPresence: (userIds: string[]) => {
      const p = new URLSearchParams(userIds.map((id) => ["user_ids", id]));
      return request<StaffPresencePage>(`/admin/v1/presence?${p}`);
    },

    listUsers: (f: { q?: string; status?: AccountStatus; online?: boolean; limit: number; offset: number }) => {
      const p = new URLSearchParams({ limit: String(f.limit), offset: String(f.offset) });
      if (f.q) p.set("q", f.q);
      if (f.status) p.set("status", f.status);
      if (f.online !== undefined) p.set("online", String(f.online));
      return request<AdminUser[]>(`/admin/v1/users?${p}`);
    },

    getUserDetail: (userId: string) =>
      request<AdminUserDetail>(`/admin/v1/users/${encodeURIComponent(userId)}`),

    getUserSuspensions: (userId: string) =>
      request<SuspensionRecord[]>(`/admin/v1/users/${encodeURIComponent(userId)}/suspensions`),

    getUserApplications: (userId: string, limit = 100) =>
      request<AdminApplication[]>(
        `/admin/v1/applications?freelancer_id=${encodeURIComponent(userId)}&limit=${limit}`
      ),

    // ---------------------------------------------------------------- jobs (staff)
    listAdminJobs: (filter: { status?: string; q?: string; clientId?: string; cursor?: string; limit?: number } = {}) => {
      const p = new URLSearchParams();
      if (filter.status) p.set("status", filter.status);
      if (filter.q) p.set("q", filter.q);
      if (filter.clientId) p.set("client_id", filter.clientId);
      if (filter.cursor) p.set("cursor", filter.cursor);
      p.set("limit", String(filter.limit ?? 50));
      return request<AdminJobList>(`/admin/v1/jobs?${p.toString()}`);
    },

    getAdminJob: (jobId: string) => request<AdminJobDetail>(`/admin/v1/jobs/${encodeURIComponent(jobId)}`),

    /** Admins only (403 for reviewers). Audited as `job.cancel`; returns the updated detail. */
    staffCancelJob: (jobId: string, reason: string) =>
      request<AdminJobDetail>(`/admin/v1/jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),

    /** Admins only, audited (A6). 409 when the gig's state doesn't allow it; the message says why. */
    staffCorrectJob: (jobId: string, what: "reopen" | "hide" | "show", reason: string) =>
      request<AdminJobDetail>(`/admin/v1/jobs/${encodeURIComponent(jobId)}/${what}`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),

    // ---------------------------------------------------------------- account actions (admins)
    suspendUser: (userId: string, payload: { reason: string; duration_days?: number }) =>
      request<{ user_id: string; status: string }>(`/admin/v1/users/${encodeURIComponent(userId)}/suspend`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),

    // ---------------------------------------------------------------- the pages of step 6.10
    getHealth: () => request<SystemHealth>("/admin/v1/health"),
    getRules: () => request<Rules>("/admin/v1/rules"),
    getBoosts: (state: "running" | "ended" | "refunded", limit = 100, offset = 0) =>
      request<Boosts>(`/admin/v1/boosts?state=${state}&limit=${limit}&offset=${offset}`),
    /** Admins only. */
    getGrowth: (months = 6) => request<Growth>(`/admin/v1/growth?months=${months}`),
    getSignals: (limit = 100, offset = 0) => request<Signals>(`/admin/v1/signals?limit=${limit}&offset=${offset}`),

    /** Admins only, audited. It comes back when something new happens. */
    dismissSignal: (kind: Signal["kind"], userId: string, note: string) =>
      request<void>(`/admin/v1/signals/${kind}/${encodeURIComponent(userId)}/dismiss`, {
        method: "POST",
        body: JSON.stringify({ note }),
      }),
    getFeedback: (tab: "flagged" | "hidden" | "kept" | "all", userId?: string, limit = 100, offset = 0) => {
      const q = new URLSearchParams({ tab, limit: String(limit), offset: String(offset) });
      if (userId) q.set("user_id", userId);
      return request<Feedback[]>(`/admin/v1/feedback?${q}`);
    },

    /** Admins only, audited; can be changed later. */
    moderateRating: (ratingId: string, b: RatingDecision) =>
      request<{ rating_id: string; decision: RatingDecision["decision"] }>(
        `/admin/v1/ratings/${encodeURIComponent(ratingId)}/moderation`,
        { method: "PUT", body: JSON.stringify(b) }
      ),

    // ---------------------------------------------------------------- audit log and staff (6.3)
    /** Admins only. `before` = the last page's `next_before`. */
    listAudit: (filter: object, before?: number, limit = 50) => {
      const q = new URLSearchParams({ ...filter, limit: String(limit) });
      if (before) q.set("before", String(before));
      return request<AuditPage>(`/admin/v1/audit?${q}`);
    },

    /** Admins only. The export is itself written to the log. */
    exportAudit: (filter: object) =>
      request<AuditExport>(`/admin/v1/audit/export?${new URLSearchParams({ ...filter })}`, { method: "POST" }),

    // ---------------------------------------------------------------- Excel reports (29 Dec 2026)
    listExcelReports: () => request<ExcelReport[]>("/admin/v1/excel"),

    /** Admins only. Every download is written to the audit log. 422 EXPORT_TOO_BIG = fewer days. */
    downloadExcel: (kind: ExcelKind, filter: ExcelFilter = {}) => {
      const used = Object.entries(filter).filter((e): e is [string, string] => !!e[1]);
      return requestFile(`/admin/v1/excel/${kind}?${new URLSearchParams(used)}`, { method: "POST" });
    },

    // ---------------------------------------------------------------- second sign-in step (A5)
    getSecondStep: () => request<SecondStepState>("/admin/v1/second-step"),
    /** 422 SECOND_STEP_WRONG_CODE, 429 SECOND_STEP_LOCKED after five. */
    verifySecondStep: (code: string) =>
      request<void>("/admin/v1/second-step/verify", { method: "POST", body: JSON.stringify({ code }) }),
    /** A new key. ``code`` is needed when an authenticator is set up already. */
    startSecondStep: (code?: string) =>
      request<SecondStepSetup>("/admin/v1/second-step/setup", { method: "POST", body: JSON.stringify({ code: code ?? null }) }),
    confirmSecondStep: (code: string) =>
      request<{ recovery_codes: string[] }>("/admin/v1/second-step/setup/confirm", { method: "POST", body: JSON.stringify({ code }) }),
    newRecoveryCodes: (code: string) =>
      request<{ recovery_codes: string[] }>("/admin/v1/second-step/recovery-codes", { method: "POST", body: JSON.stringify({ code }) }),
    /** Admins only, audited. 403 = your own, 409 = they have none. */
    resetSecondStep: (userId: string, reason: string) =>
      request<void>(`/admin/v1/staff/${encodeURIComponent(userId)}/second-step/reset`, { method: "POST", body: JSON.stringify({ reason }) }),

    listStaff: () => request<StaffMember[]>("/admin/v1/staff"),

    /** Admins only, audited. 409 = the account is an admin's, or not active. */
    setReviewer: (userId: string, body: ReviewerChange) =>
      request<{ user_id: string; changed: boolean }>(`/admin/v1/staff/${encodeURIComponent(userId)}/reviewer`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),

    // ---------------------------------------------------------------- help cases (6.2, A2)
    getDisputes: (f: { status?: StaffDispute["status"]; about?: "gig" | "account"; userId?: string; limit?: number; offset?: number } = {}) => {
      const q = new URLSearchParams({ status: f.status ?? "open", limit: String(f.limit ?? 100), offset: String(f.offset ?? 0) });
      if (f.about) q.set("about", f.about);
      if (f.userId) q.set("user_id", f.userId);
      return request<StaffDispute[]>(`/admin/v1/disputes?${q}`);
    },

    getDispute: (id: string) => request<StaffDisputeDetail>(`/admin/v1/disputes/${encodeURIComponent(id)}`),

    /** Admins only, audited, like the two below. 409 = already decided. */
    assignDispute: (id: string) =>
      request<StaffDisputeDetail>(`/admin/v1/disputes/${encodeURIComponent(id)}/assign`, { method: "POST" }),

    replyDispute: (id: string, message: string) =>
      request<StaffDisputeDetail>(`/admin/v1/disputes/${encodeURIComponent(id)}/reply`, {
        method: "POST",
        body: JSON.stringify({ message }),
      }),

    /** Final. Moves no money: refunds and no-shows are handled on their own pages. */
    resolveDispute: (id: string, decision: DisputeDecision) =>
      request<StaffDisputeDetail>(`/admin/v1/disputes/${encodeURIComponent(id)}/resolve`, {
        method: "POST",
        body: JSON.stringify(decision),
      }),

    // ---------------------------------------------------------------- no-shows + deletions (F4.7)
    getNoShows: (f: { status?: "counted" | "voided"; userId?: string; limit?: number; offset?: number } = {}) => {
      const q = new URLSearchParams({ status: f.status ?? "counted", limit: String(f.limit ?? 100), offset: String(f.offset ?? 0) });
      if (f.userId) q.set("user_id", f.userId);
      return request<NoShowItem[]>(`/admin/v1/no-shows?${q}`);
    },

    /** Admins only, audited. 409 = already voided. */
    voidNoShow: (strikeId: string, note: string) =>
      request<{ strike_id: string; user_id: string; strikes_30d: number; ban_lifted: boolean }>(
        `/admin/v1/no-shows/${encodeURIComponent(strikeId)}/void`,
        { method: "POST", body: JSON.stringify({ note }) }
      ),

    getCategories: () => request<AdminCategory[]>("/admin/v1/categories"),

    /** Admins only, audited (`category.create`). Created together with its three prices. */
    createCategory: (b: CategoryCreate) =>
      request<AdminCategory>("/admin/v1/categories", { method: "POST", body: JSON.stringify(b) }),

    /** Admins only, audited (`category.update`). The code never changes. */
    updateCategory: (code: string, b: CategoryUpdate) =>
      request<AdminCategory>(`/admin/v1/categories/${encodeURIComponent(code)}`, {
        method: "PATCH",
        body: JSON.stringify(b),
      }),

    getPrices: () => request<PriceItem[]>("/admin/v1/prices"),

    /** Worker plan: settings + live numbers (any staff). */
    getPlan: () => request<PlanSettings>("/admin/v1/plan"),

    /** Admins only, audited (`plan.settings_change`). Only the fields sent change. */
    changePlan: (b: PlanSettingsChange) =>
      request<PlanSettings>("/admin/v1/plan", { method: "PATCH", body: JSON.stringify(b) }),

    getUserPlan: (userId: string) => request<UserPlan>(`/admin/v1/users/${encodeURIComponent(userId)}/plan`),

    /** Admins only, audited (`plan.grant_days`): free days for one person (1 to 90). */
    grantPlanDays: (userId: string, days: number, reason: string) =>
      request<UserPlan>(`/admin/v1/users/${encodeURIComponent(userId)}/plan/grant`, {
        method: "POST",
        body: JSON.stringify({ days, reason }),
      }),

    /** Admins only, audited (`price.change`). No category = every category. No startsAt = now. */
    changePrice: (b: { kind: PriceKind; amount_paise: number; category_code?: string; starts_at?: string; reason: string }) =>
      request<{ kind: PriceKind; categories: string[]; amount_paise: number; starts_at: string }>("/admin/v1/prices", {
        method: "POST",
        body: JSON.stringify(b),
      }),

    /** Admins only: drop a change that hasn't started; the current price runs on. */
    cancelScheduledPrice: (b: { kind: PriceKind; category_code: string; reason: string }) =>
      request<void>("/admin/v1/prices/cancel-scheduled", { method: "POST", body: JSON.stringify(b) }),

    getDeletionRequests: (status?: DeletionRequestItem["status"], limit = 200, offset = 0) => {
      const q = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      if (status) q.set("status", status);
      return request<DeletionRequestItem[]>(`/admin/v1/deletion-requests?${q}`);
    },

    /** Lifts every active suspension, the automatic BR-20 hide included. 409 = none active. */
    unsuspendUser: (userId: string, note: string) =>
      request<{ user_id: string; lifted: number; status: string }>(`/admin/v1/users/${encodeURIComponent(userId)}/unsuspend`, {
        method: "POST",
        body: JSON.stringify({ note }),
      }),
  };
}


/** Session-expired listeners (the auth context logs the reviewer out). */
const sessionExpiredListeners = new Set<() => void>();
export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => sessionExpiredListeners.delete(listener);
}

/** A staff page answered "enter the code first": the layout shows the code screen. */
const secondStepListeners = new Set<() => void>();
export function onSecondStepNeeded(listener: () => void): () => void {
  secondStepListeners.add(listener);
  return () => secondStepListeners.delete(listener);
}

export const gigssyWebApi = createApiClient(
  undefined,
  undefined,
  undefined,
  () => sessionExpiredListeners.forEach((listener) => listener()),
  () => secondStepListeners.forEach((listener) => listener())
);
