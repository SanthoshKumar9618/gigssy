"""Field-level encryption for personal data at rest (doc 4: phone_enc, address_enc).

AES-256-GCM with a fresh 12-byte nonce per value: equal plaintexts give different
ciphertexts, and any tampering fails decryption. The ``purpose`` is bound in as associated
data, so a phone ciphertext copied into an address column will NOT decrypt as an address.
Layout: nonce (12 bytes) || ciphertext+tag.
"""

from __future__ import annotations

import base64
import os

_NONCE_BYTES = 12


class AesGcmCipher:
    def __init__(self, key_b64: str, purpose: str) -> None:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        key = base64.b64decode(key_b64)
        if len(key) != 32:
            raise ValueError("PII_KEY must be base64 of exactly 32 bytes (AES-256)")
        self._aead = AESGCM(key)
        self._aad = purpose.encode("utf-8")

    def encrypt(self, plaintext: str) -> bytes:
        nonce = os.urandom(_NONCE_BYTES)
        return nonce + self._aead.encrypt(nonce, plaintext.encode("utf-8"), self._aad)

    def decrypt(self, ciphertext: bytes) -> str:
        nonce, body = ciphertext[:_NONCE_BYTES], ciphertext[_NONCE_BYTES:]
        return self._aead.decrypt(nonce, body, self._aad).decode("utf-8")
