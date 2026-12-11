variable "project_id" {
  description = "GCP project: gigssy-staging or gigssy-prod (separate projects, doc 09)"
  type        = string
}

variable "env" {
  description = "staging | prod. Used in bucket names, which are global across all of GCP."
  type        = string
  validation {
    condition     = contains(["staging", "prod"], var.env)
    error_message = "env must be staging or prod"
  }
}

variable "region" {
  description = "Mumbai: users and Supabase (ap-south-1) are in India"
  type        = string
  default     = "asia-south1"
}

variable "image_tag" {
  description = "Git SHA of the image to run. Never 'latest': the SHA is the rollback target."
  type        = string
}

variable "github_repo" {
  description = "owner/name allowed to deploy through Workload Identity Federation"
  type        = string
  default     = "SanthoshKumar9618/gigssy"
}

variable "api_min_instances" {
  description = "0 in staging (scale to zero), 1 in prod (no cold start for users)"
  type        = number
  default     = 0
}

variable "api_max_instances" {
  type    = number
  default = 10
}

variable "worker_max_instances" {
  type    = number
  default = 3
}

variable "fcm_project_id" {
  description = "Firebase project for push (often the same as project_id)"
  type        = string
}

variable "msg91_template_id" {
  description = "DLT-approved OTP template id (not secret)"
  type        = string
  default     = ""
}

variable "razorpay_key_id" {
  description = "Public Razorpay key id (rzp_test_... in staging, rzp_live_... in prod)"
  type        = string
}

variable "cors_origins" {
  type    = string
  default = ""
}

variable "trusted_proxy_hops" {
  description = "Proxies in front of the API that append to X-Forwarded-For (Cloud Run alone = 1, Cloudflare + Cloud Run = 2)"
  type        = number
  default     = 1
}

variable "public_web_url" {
  description = "Public website with /terms, /privacy and /delete-account (sent to the app in /v1/meta)"
  type        = string
  default     = "https://gigssy.com"
}
