# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Extracts the official Noise test vectors that docs/crypto-spec.md §15 requires (D157, D200).

Downloads the cacophony and snow vector files at pinned commits, checks their SHA-256, and writes
the vectors of Noise_XX, Noise_KK and Noise_K from both, and of Noise_XXpsk3, Noise_XKpsk3 and
Noise_Kpsk0 from cacophony (snow holds none, D337), in 25519_ChaChaPoly_BLAKE2b, unchanged, to
packages/crypto/test-vectors/noise-v1.json. The output is deterministic.

Run from the repository root: uv run tests/vectors/noise.py
"""

import hashlib
import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "packages/crypto/test-vectors/noise-v1.json"

PROTOCOLS = [
    "Noise_XX_25519_ChaChaPoly_BLAKE2b",
    "Noise_KK_25519_ChaChaPoly_BLAKE2b",
    "Noise_K_25519_ChaChaPoly_BLAKE2b",
]
# The patterns of D337, each with one 32-byte psk.
PSK_PROTOCOLS = [
    "Noise_XXpsk3_25519_ChaChaPoly_BLAKE2b",
    "Noise_XKpsk3_25519_ChaChaPoly_BLAKE2b",
    "Noise_Kpsk0_25519_ChaChaPoly_BLAKE2b",
]

SOURCES = [
    {
        "name": "cacophony",
        "url": "https://raw.githubusercontent.com/haskell-cryptography/cacophony/"
        "8ee9d41e34a1a596cfa3ab12aa4069ff87dc1247/vectors/cacophony.txt",
        "license": "Unlicense (public domain)",
        "sha256": "3bde7c09a6f349ee11c825c50fcc02649f8f02a47c857a459206b357f9386cae",
        "psk": True,
    },
    {
        "name": "snow",
        "url": "https://raw.githubusercontent.com/mcginty/snow/"
        "8ac60f51cfe3e010c84f0a454cc575ad9204fa12/tests/vectors/snow.txt",
        "license": "Apache-2.0, Copyright (c) Jake McGinty",
        "sha256": "69da433305fd045f6c9f01b656662a389d022688986fd39fbe7af009cd402fd3",
        "psk": False,
    },
]

# Fields a vector of these protocols may carry; anything else (a fallback) is refused, and so is a
# psk outside the psk patterns.
FIELDS = {
    "protocol_name", "init_prologue", "init_static", "init_ephemeral", "init_remote_static",
    "resp_prologue", "resp_static", "resp_ephemeral", "resp_remote_static", "handshake_hash",
    "messages", "init_psks", "resp_psks",
}


def main() -> None:
    sources, vectors = [], []
    for source in SOURCES:
        with urllib.request.urlopen(source["url"]) as response:
            data = response.read()
        digest = hashlib.sha256(data).hexdigest()
        if digest != source["sha256"]:
            raise SystemExit(f"{source['name']}: SHA-256 {digest}, expected {source['sha256']}")
        wanted = PROTOCOLS + (PSK_PROTOCOLS if source["psk"] else [])
        found = [v for v in json.loads(data)["vectors"] if v.get("protocol_name") in wanted]
        for name in wanted:
            if not any(v["protocol_name"] == name for v in found):
                raise SystemExit(f"{source['name']}: no vector for {name}")
        for v in found:
            name = v["protocol_name"]
            if set(v) - FIELDS:
                raise SystemExit(f"{source['name']}: unexpected fields in {name}")
            if name in PSK_PROTOCOLS:
                psks = v.get("init_psks")
                if not psks or len(psks) != 1 or len(psks[0]) != 64 or v.get("resp_psks") != psks:
                    raise SystemExit(f"{source['name']}: {name} needs one 32-byte psk on both sides")
            else:
                if v.get("init_psks") or v.get("resp_psks"):
                    raise SystemExit(f"{source['name']}: unexpected psk in {name}")
                v = {k: v[k] for k in v if k not in ("init_psks", "resp_psks")}
            vectors.append({"source": source["name"], **v})
        sources.append({k: source[k] for k in source if k != "psk"})
    OUT.write_text(json.dumps({"sources": sources, "vectors": vectors}, indent=2) + "\n")


if __name__ == "__main__":
    main()
