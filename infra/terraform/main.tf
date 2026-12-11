locals {
  prefix = "gigssy-${var.env}"
  image  = "${var.region}-docker.pkg.dev/${var.project_id}/gigssy/api:${var.image_tag}"

  # Plain config shared by api, worker and the migrate job (12-factor, doc 09).
  env_vars = {
    APP_ENV           = var.env == "prod" ? "production" : "staging"
    PAYMENT_GATEWAY   = "razorpay"
    RAZORPAY_KEY_ID   = var.razorpay_key_id
    SMS_PROVIDER      = "msg91"
    MSG91_TEMPLATE_ID = var.msg91_template_id
    PUSH_PROVIDER     = "fcm"
    FCM_PROJECT_ID    = var.fcm_project_id
    STORAGE_BACKEND   = "gcs"
    GCS_BUCKET_PREFIX = local.prefix
    GCS_SIGNER_EMAIL  = google_service_account.api.email
    CORS_ORIGINS      = var.cors_origins
    # Real client IP for the per-IP OTP limit (audit O1): proxies in front of the API that
    # append to X-Forwarded-For. Cloud Run alone = 1; Cloudflare + Cloud Run = 2.
    TRUSTED_PROXY_HOPS = tostring(var.trusted_proxy_hops)
    PUBLIC_WEB_URL     = var.public_web_url
  }

  # Secret env var -> Secret Manager secret id. Values are entered by hand once
  # (gcloud secrets versions add ...), never in Terraform state or git.
  secret_env = {
    DATABASE_URL            = "database-url"
    JWT_SECRET              = "jwt-secret"
    PHONE_PEPPER            = "phone-pepper"
    PII_KEY                 = "pii-key"
    RAZORPAY_KEY_SECRET     = "razorpay-key-secret"
    RAZORPAY_WEBHOOK_SECRET = "razorpay-webhook-secret"
    MSG91_AUTH_KEY          = "msg91-auth-key"
  }
}

resource "google_project_service" "apis" {
  for_each = toset([
    "run.googleapis.com",
    "artifactregistry.googleapis.com",
    "secretmanager.googleapis.com",
    "storage.googleapis.com",
    "cloudkms.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "sts.googleapis.com",
    "fcm.googleapis.com",
    "cloudscheduler.googleapis.com",
  ])
  service            = each.value
  disable_on_destroy = false
}

resource "google_artifact_registry_repository" "gigssy" {
  location      = var.region
  repository_id = "gigssy"
  format        = "DOCKER"

  cleanup_policies {
    id     = "keep-last-30"
    action = "KEEP"
    most_recent_versions {
      keep_count = 30
    }
  }
  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret" "s" {
  for_each  = toset(values(local.secret_env))
  secret_id = each.value
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
  depends_on = [google_project_service.apis]
}
