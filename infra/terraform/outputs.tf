output "api_url" {
  value = google_cloud_run_v2_service.api.uri
}

output "image_repository" {
  value = "${var.region}-docker.pkg.dev/${var.project_id}/gigssy/api"
}

output "workload_identity_provider" {
  description = "Put in the GitHub Actions auth step (google-github-actions/auth)"
  value       = google_iam_workload_identity_pool_provider.github.name
}

output "deployer_service_account" {
  value = google_service_account.deployer.email
}

output "secrets_to_fill" {
  description = "Add a value to each once: gcloud secrets versions add <id> --data-file=-"
  value       = values(local.secret_env)
}
