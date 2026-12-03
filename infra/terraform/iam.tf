# One service account per role (doc 09: least privilege, no JSON keys anywhere).

resource "google_service_account" "api" {
  account_id   = "gigssy-api"
  display_name = "Gigssy API (Cloud Run)"
}

resource "google_service_account" "worker" {
  account_id   = "gigssy-worker"
  display_name = "Gigssy worker (Cloud Run)"
}

resource "google_service_account" "deployer" {
  account_id   = "gigssy-deployer"
  display_name = "GitHub Actions deployer (Workload Identity Federation)"
}

locals {
  runtime_sas = {
    api    = google_service_account.api.email
    worker = google_service_account.worker.email
  }
  media_buckets = {
    kyc    = google_storage_bucket.kyc_private.name
    jobs   = google_storage_bucket.jobs_media.name
    avatar = google_storage_bucket.avatars.name
  }
  # every (runtime SA, bucket) pair
  sa_bucket_pairs = {
    for pair in setproduct(keys(local.runtime_sas), keys(local.media_buckets)) :
    "${pair[0]}-${pair[1]}" => { sa = local.runtime_sas[pair[0]], bucket = local.media_buckets[pair[1]] }
  }
}

# Read secrets
resource "google_secret_manager_secret_iam_member" "runtime_reads" {
  for_each = {
    for pair in setproduct(keys(local.runtime_sas), values(local.secret_env)) :
    "${pair[0]}-${pair[1]}" => { sa = local.runtime_sas[pair[0]], secret = pair[1] }
  }
  secret_id = google_secret_manager_secret.s[each.value.secret].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${each.value.sa}"
}

# Media: api checks + cleans uploads (read/write/delete), worker purges expired KYC files.
resource "google_storage_bucket_iam_member" "media_rw" {
  for_each = local.sa_bucket_pairs
  bucket   = each.value.bucket
  role     = "roles/storage.objectAdmin"
  member   = "serviceAccount:${each.value.sa}"
}

# The api signs V4 URLs through IAM signBlob (no private key on disk): it needs
# Token Creator on ITSELF only.
resource "google_service_account_iam_member" "api_signs_urls" {
  service_account_id = google_service_account.api.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.api.email}"
}

# Push: both send FCM messages (the worker sends almost all of them).
resource "google_project_iam_member" "fcm_send" {
  for_each = local.runtime_sas
  project  = var.project_id
  role     = "roles/firebasecloudmessaging.admin"
  member   = "serviceAccount:${each.value}"
}

resource "google_project_iam_member" "telemetry" {
  for_each = {
    for pair in setproduct(keys(local.runtime_sas), ["roles/logging.logWriter", "roles/cloudtrace.agent", "roles/monitoring.metricWriter"]) :
    "${pair[0]}-${pair[1]}" => { sa = local.runtime_sas[pair[0]], role = pair[1] }
  }
  project = var.project_id
  role    = each.value.role
  member  = "serviceAccount:${each.value.sa}"
}

# ---------------------------------------------------------------- GitHub -> GCP, no keys
resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"
  depends_on                = [google_project_service.apis]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-oidc"
  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
    "attribute.ref"        = "assertion.ref"
  }
  # Only OUR repository can exchange its GitHub token for GCP access.
  attribute_condition = "assertion.repository == \"${var.github_repo}\""
  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "github_impersonates_deployer" {
  service_account_id = google_service_account.deployer.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repo}"
}

resource "google_project_iam_member" "deployer" {
  for_each = toset(["roles/run.admin", "roles/artifactregistry.writer"])
  project  = var.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.deployer.email}"
}

# The deployer deploys revisions that RUN AS the api/worker accounts.
resource "google_service_account_iam_member" "deployer_acts_as_runtime" {
  for_each           = { api = google_service_account.api.name, worker = google_service_account.worker.name }
  service_account_id = each.value
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.deployer.email}"
}
