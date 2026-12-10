# One image, three roles (doc 09): api (default CMD), worker, migrate job.

resource "google_cloud_run_v2_service" "api" {
  name     = "api"  # same name as .github/workflows/backend.yml deploys
  location = var.region
  # Public, but in front of Cloudflare (WAF, /auth rate limits). Tighten to
  # INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER once the load balancer is added.
  ingress = "INGRESS_TRAFFIC_ALL"

  template {
    service_account                  = google_service_account.api.email
    timeout                          = "3600s" # WebSocket chat (doc 3)
    max_instance_request_concurrency = 80
    scaling {
      min_instance_count = var.api_min_instances
      max_instance_count = var.api_max_instances
    }
    containers {
      image = local.image
      resources {
        limits = { cpu = "1", memory = "1Gi" }
      }
      dynamic "env" {
        for_each = local.env_vars
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = local.secret_env
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.s[env.value].secret_id
              version = "latest"
            }
          }
        }
      }
      startup_probe {
        http_get {
          path = "/readyz"
        }
        period_seconds    = 5
        failure_threshold = 12
      }
      liveness_probe {
        http_get {
          path = "/healthz"
        }
      }
    }
  }
  depends_on = [google_secret_manager_secret_iam_member.runtime_reads]
}

# Anyone may call the API (the app); auth is our JWT, not IAM.
resource "google_cloud_run_v2_service_iam_member" "api_public" {
  name     = google_cloud_run_v2_service.api.name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_run_v2_service" "worker" {
  name     = "worker"
  location = var.region
  ingress  = "INGRESS_TRAFFIC_INTERNAL_ONLY" # no public endpoint

  template {
    service_account = google_service_account.worker.email
    scaling {
      min_instance_count = 1 # the outbox relay must always run
      max_instance_count = var.worker_max_instances
    }
    containers {
      image   = local.image
      command = ["python", "-m", "gigssy.workers"]
      resources {
        limits            = { cpu = "1", memory = "1Gi" }
        cpu_idle          = false # always-on CPU: it works without incoming requests
        startup_cpu_boost = true
      }
      dynamic "env" {
        for_each = local.env_vars
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = local.secret_env
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.s[env.value].secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }
  depends_on = [google_secret_manager_secret_iam_member.runtime_reads]
}

# Runs `alembic upgrade head` before each deploy (CI executes it, then shifts traffic).
resource "google_cloud_run_v2_job" "migrate" {
  name     = "migrate"
  location = var.region

  template {
    template {
      service_account = google_service_account.worker.email
      max_retries     = 0 # a failed migration needs a human, not a retry loop
      containers {
        image   = local.image
        command = ["alembic", "upgrade", "head"]
        env {
          name = "DATABASE_URL"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.s["database-url"].secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }
  depends_on = [google_secret_manager_secret_iam_member.runtime_reads]
}
