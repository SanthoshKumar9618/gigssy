# Private buckets only (doc 09): uniform access, no public ACLs, ever.
# The app maps logical names (kyc-private, jobs-media, avatars) to "<prefix>-<name>".

resource "google_kms_key_ring" "media" {
  name       = "${local.prefix}-media"
  location   = var.region
  depends_on = [google_project_service.apis]
}

resource "google_kms_crypto_key" "kyc" {
  name            = "kyc-private"
  key_ring        = google_kms_key_ring.media.id
  rotation_period = "7776000s" # 90 days
}

data "google_storage_project_service_account" "gcs" {}

# Cloud Storage itself must be allowed to use the key for CMEK.
resource "google_kms_crypto_key_iam_member" "gcs_uses_kyc_key" {
  crypto_key_id = google_kms_crypto_key.kyc.id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = "serviceAccount:${data.google_storage_project_service_account.gcs.email_address}"
}

resource "google_storage_bucket" "kyc_private" {
  name                        = "${local.prefix}-kyc-private"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  encryption {
    default_kms_key_name = google_kms_crypto_key.kyc.id
  }

  # The app deletes KYC files at decision + 30 days (DPDP storage limitation). This rule is
  # only the safety net: anything still here after 120 days is a bug, not a record.
  lifecycle_rule {
    condition {
      age = 120
    }
    action {
      type = "Delete"
    }
  }

  # Signed PUT from the app needs CORS for web; native apps ignore it.
  cors {
    origin          = ["*"]
    method          = ["PUT", "GET"]
    response_header = ["Content-Type"]
    max_age_seconds = 600
  }
  depends_on = [google_kms_crypto_key_iam_member.gcs_uses_kyc_key]
}

resource "google_storage_bucket" "jobs_media" {
  name                        = "${local.prefix}-jobs-media"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  cors {
    origin          = ["*"]
    method          = ["PUT", "GET"]
    response_header = ["Content-Type"]
    max_age_seconds = 600
  }
}

resource "google_storage_bucket" "avatars" {
  name                        = "${local.prefix}-avatars"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  cors {
    origin          = ["*"]
    method          = ["PUT", "GET"]
    response_header = ["Content-Type"]
    max_age_seconds = 600
  }
}

resource "google_storage_bucket" "db_backups" {
  name                        = "${local.prefix}-db-backups"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  lifecycle_rule {
    condition {
      age = 35 # nightly pg_dump, keep 5 weeks
    }
    action {
      type = "Delete"
    }
  }
}
