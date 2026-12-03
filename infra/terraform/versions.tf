# Gigssy infrastructure as code (doc 09). One workspace per environment:
#   terraform workspace select staging && terraform apply -var-file=envs/staging.tfvars
# State lives in a GCS bucket you create once by hand (chicken-and-egg), per project.
terraform {
  required_version = ">= 1.6"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
  backend "gcs" {
    # bucket is passed at init: terraform init -backend-config="bucket=gigssy-staging-tfstate"
    prefix = "terraform/state"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}
