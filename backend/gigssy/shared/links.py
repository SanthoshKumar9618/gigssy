"""Checks on addresses that come from the settings."""

from __future__ import annotations

from urllib.parse import urlsplit

KYC_RETURN_PATH = "/v1/kyc/return"


def is_kyc_return_page(url: str) -> bool:
    """https://<api>/v1/kyc/return: the page that brings a person from the ID-check provider
    back to the app. Any other page on the host would leave them stuck in the browser."""
    try:
        parts = urlsplit(url)
        return parts.scheme == "https" and bool(parts.hostname) and parts.path == KYC_RETURN_PATH
    except ValueError:
        return False
