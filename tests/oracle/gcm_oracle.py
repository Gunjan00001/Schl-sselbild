#!/usr/bin/env python3
"""Independent AES-256-GCM oracle for the Schlüsselbild wire blob.

Uses only `cryptography` (OpenSSL) — no project code — so JS <-> Python
interop tests prove the frozen layout independently:

    blob = nonce(12) || tag(16) || ciphertext

Usage:
    python3 tests/oracle/gcm_oracle.py vectors
        Print deterministic known-answer vectors as JSON.
    python3 tests/oracle/gcm_oracle.py encrypt <key-hex> <plaintext>
        Encrypt with a random nonce; print base64(blob) on stdout.
    python3 tests/oracle/gcm_oracle.py decrypt <key-hex> <blob-base64>
        Authenticate + decrypt; print the UTF-8 plaintext (exit 2 on bad tag).
"""
import base64
import json
import os
import sys

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

KEY_SIZE = 32
NONCE_SIZE = 12
TAG_SIZE = 16


def encrypt(plaintext: str, key: bytes, nonce: bytes) -> bytes:
    encryptor = Cipher(algorithms.AES(key), modes.GCM(nonce)).encryptor()
    ciphertext = encryptor.update(plaintext.encode("utf-8")) + encryptor.finalize()
    return nonce + encryptor.tag + ciphertext


def decrypt(blob: bytes, key: bytes) -> str:
    if len(blob) < NONCE_SIZE + TAG_SIZE:
        raise ValueError("blob too short")
    nonce, tag, ciphertext = blob[:NONCE_SIZE], blob[NONCE_SIZE:NONCE_SIZE + TAG_SIZE], blob[NONCE_SIZE + TAG_SIZE:]
    decryptor = Cipher(algorithms.AES(key), modes.GCM(nonce, tag)).decryptor()
    return (decryptor.update(ciphertext) + decryptor.finalize()).decode("utf-8")


def vectors() -> dict:
    key = bytes(range(32))
    cases = [
        ("empty", b"\x00" * 12, ""),
        ("short", bytes(range(0x10, 0x1C)), "meet at dawn - 0400 pier 7"),
        ("unicode", bytes(range(0xA0, 0xAC)), "Grüße aus dem Schlüsselbild 🔑 — naïve café"),
        ("block256", bytes(range(1, 13)), "x" * 256),
        ("block1000", bytes(range(0x40, 0x4C)), "K" * 1000),
    ]
    out = {"algorithm": "AES-256-GCM", "layout": "nonce(12)||tag(16)||ciphertext", "keyHex": key.hex(), "vectors": []}
    for name, nonce, text in cases:
        blob = encrypt(text, key, nonce)
        out["vectors"].append({
            "name": name,
            "nonceHex": nonce.hex(),
            "plaintext": text,
            "blobBase64": base64.b64encode(blob).decode("ascii"),
            "blobHex": blob.hex(),
            "length": len(blob),
            "ciphertextLength": len(text.encode("utf-8")),
        })
    return out


def main(argv) -> int:
    if len(argv) >= 2 and argv[1] == "vectors":
        print(json.dumps(vectors(), ensure_ascii=False, indent=2))
        return 0
    if len(argv) == 4 and argv[1] == "encrypt":
        key = bytes.fromhex(argv[2])
        nonce = os.urandom(NONCE_SIZE)
        print(base64.b64encode(encrypt(argv[3], key, nonce)).decode("ascii"))
        return 0
    if len(argv) == 4 and argv[1] == "decrypt":
        key = bytes.fromhex(argv[2])
        try:
            sys.stdout.write(decrypt(base64.b64decode(argv[3]), key))
        except (InvalidTag, ValueError) as error:
            sys.stderr.write(f"invalid: {type(error).__name__}\n")
            return 2
        return 0
    sys.stderr.write(__doc__)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
