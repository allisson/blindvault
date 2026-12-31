# /// script
# requires-python = ">=3.12"
# dependencies = ["pynacl==1.6.2", "mnemonic==0.21", "kyber-py==1.2.0"]
# ///
"""Independent generator for docs/crypto-spec.md, docs/record-content.md, docs/backup-format.md and
docs/pairing-protocol.md and docs/attachments.md test vectors (v1).

Uses hashlib (BLAKE2b, crypto_kdf, SHA3-256, SHAKE256), PyNaCl (AEAD, Argon2id, seed key pair,
padding, sealed box, secretstream, X25519) and kyber-py (ML-KEM-768), never the TypeScript code, so
the TypeScript implementation is checked against a second implementation. Inputs are fixed bytes,
so the output is deterministic. The X-Wing test vectors of draft-connolly-cfrg-xwing-kem are
downloaded at a pinned commit and checked against their SHA-256.

The backup vectors are written for formatVersions 1, 2 and 3, the last with the X-Wing recovery keyslot (D337).

Run from the repository root: uv run tests/vectors/generate.py
"""

import base64
import hashlib
import hmac
import json
import math
import os
import re
import struct
import unicodedata
import urllib.request
from pathlib import Path

from kyber_py.ml_kem import ML_KEM_768
from mnemonic import Mnemonic
from nacl import bindings, pwhash

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "packages/crypto/test-vectors/crypto-v1.json"
OUT_CONTENT = ROOT / "packages/vault/test-vectors/content-v1.json"
OUT_BACKUP = ROOT / "packages/backup/test-vectors/backup-v1.json"
OUT_BACKUP_V2 = ROOT / "packages/backup/test-vectors/backup-v2.json"
OUT_BACKUP_V3 = ROOT / "packages/backup/test-vectors/backup-v3.json"
OUT_PAIRING = ROOT / "packages/sync/test-vectors/pairing-v3.json"
OUT_SYNC = ROOT / "packages/sync/test-vectors/sync-v3.json"
OUT_BLOB = ROOT / "packages/crypto/test-vectors/blob-v1.json"

RECORD_FORMAT_VERSION = 1
# The pairing and sync payload `version` byte (D337), and the message `v`, unchanged since D279.
PAYLOAD_VERSION = 3
PROTOCOL_VERSION = 2
RT_ITEM, RT_FOLDER, RT_ITEM_VERSION, RT_VAULT_KEY, RT_RECOVERY_ENVELOPE, RT_DEVICE = 1, 2, 3, 4, 5, 6
PAD_BLOCK = 256
RECORD_CAP = 1024 * 1024
MAX_CT = RECORD_CAP + PAD_BLOCK + 16
ITEM_CAP = RECORD_CAP - 66


def h(b: bytes) -> str:
    return b.hex()


def seq(start: int, n: int) -> bytes:
    return bytes((start + i) & 0xFF for i in range(n))


# --- section 2: X-Wing (D337) ----------------------------------------------------------------

XWING_DRAFT = {
    "url": "https://raw.githubusercontent.com/dconnolly/draft-connolly-cfrg-xwing-kem/"
    "984c2f7a93b8f8d8f8073ebb53f9f4ce50b5babd/spec/test-vectors.json",
    "license": "IETF Trust Legal Provisions (code components: Simplified BSD)",
    "sha256": "409efe197550b22985b4a0419418a0c5f2c2b193426c55bd998399ec8d3e614d",
}
XWING_LABEL = b"\\.//^\\"
assert XWING_LABEL.hex() == "5c2e2f2f5e5c"
XWING_PK, XWING_CT, MLKEM_PK, MLKEM_CT, MLKEM_Q = 1216, 1120, 1184, 1088, 3329


class XWingRefused(Exception):
    pass


def _xwing_expand(seed: bytes):
    assert len(seed) == 32
    e = hashlib.shake_256(seed).digest(96)
    ek, dk = ML_KEM_768._keygen_internal(e[0:32], e[32:64])
    sk_x = e[64:96]
    return ek, dk, sk_x, bindings.crypto_scalarmult_base(sk_x)


def _xwing_combiner(ss_m: bytes, ss_x: bytes, ct_x: bytes, pk_x: bytes) -> bytes:
    return hashlib.sha3_256(ss_m + ss_x + ct_x + pk_x + XWING_LABEL).digest()


def _mlkem_modulus_ok(ek: bytes) -> bool:
    """FIPS 203 §7.2: every 12-bit coefficient of the encoded vector is below q."""
    t = ek[: 384 * 3]
    for i in range(0, len(t), 3):
        a, b, c = t[i], t[i + 1], t[i + 2]
        if (a | (b & 0x0F) << 8) >= MLKEM_Q or (b >> 4 | c << 4) >= MLKEM_Q:
            return False
    return True


def xwing_keypair(seed: bytes) -> bytes:
    ek, _, _, pk_x = _xwing_expand(seed)
    return ek + pk_x


def xwing_encaps(pk: bytes, eseed: bytes) -> tuple[bytes, bytes]:
    """(ciphertext, sharedSecret); refuses what libsodium's _enc refuses (crypto-spec.md §2)."""
    assert len(pk) == XWING_PK and len(eseed) == 64
    pk_m, pk_x = pk[:MLKEM_PK], pk[MLKEM_PK:]
    if not _mlkem_modulus_ok(pk_m):
        raise XWingRefused("modulus")
    ek_x = eseed[32:64]
    ct_x = bindings.crypto_scalarmult_base(ek_x)
    try:
        ss_x = bindings.crypto_scalarmult(ek_x, pk_x)
    except RuntimeError:
        raise XWingRefused("x25519") from None
    ss_m, ct_m = ML_KEM_768._encaps_internal(pk_m, eseed[0:32])
    return ct_m + ct_x, _xwing_combiner(ss_m, ss_x, ct_x, pk_x)


def xwing_decaps(ct: bytes, seed: bytes) -> bytes:
    assert len(ct) == XWING_CT
    _, dk, sk_x, pk_x = _xwing_expand(seed)
    ss_m = ML_KEM_768.decaps(dk, ct[:MLKEM_CT])
    ct_x = ct[MLKEM_CT:]
    return _xwing_combiner(ss_m, bindings.crypto_scalarmult(sk_x, ct_x), ct_x, pk_x)


def xwing_vectors() -> dict:
    with urllib.request.urlopen(XWING_DRAFT["url"]) as response:
        data = response.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != XWING_DRAFT["sha256"]:
        raise SystemExit(f"X-Wing draft vectors: SHA-256 {digest}, expected {XWING_DRAFT['sha256']}")
    draft = json.loads(data)
    assert len(draft) == 3
    # This X-Wing must agree with the draft's before it writes any vector.
    for d in draft:
        seed, eseed = bytes.fromhex(d["seed"]), bytes.fromhex(d["eseed"])
        assert d["sk"] == d["seed"] and xwing_keypair(seed).hex() == d["pk"], "X-Wing key pair"
        ct, ss = xwing_encaps(bytes.fromhex(d["pk"]), eseed)
        assert ct.hex() == d["ct"] and ss.hex() == d["ss"], "X-Wing encapsulation"
        assert xwing_decaps(ct, seed).hex() == d["ss"], "X-Wing decapsulation"

    seeds = [seq(0x40, 32), seq(0x60, 32)]
    eseeds = [seq(0x80, 64), seq(0xC0, 64)]
    pairs = [{"seed": h(sd), "publicKey": h(xwing_keypair(sd))} for sd in seeds]
    encs = []
    for sd, es in zip(seeds, eseeds):
        ct, ss = xwing_encaps(xwing_keypair(sd), es)
        assert xwing_decaps(ct, sd) == ss
        encs.append({"seed": h(sd), "eseed": h(es), "ciphertext": h(ct), "sharedSecret": h(ss)})

    ct, ss = xwing_encaps(xwing_keypair(seeds[0]), eseeds[0])
    altered = []
    for part, index in (("ml-kem", 0), ("x25519", MLKEM_CT)):
        t = bytearray(ct)
        t[index] ^= 1
        other = xwing_decaps(bytes(t), seeds[0])
        assert other != ss
        altered.append({"part": part, "seed": h(seeds[0]), "ciphertext": h(bytes(t)), "sharedSecret": h(other),
                        "originalSharedSecret": h(ss)})

    pk = xwing_keypair(seeds[0])
    over_q = bytearray(pk)
    over_q[0], over_q[1] = 0xFF, over_q[1] | 0x0F  # first coefficient 4095
    zero_x = pk[:MLKEM_PK] + bytes(32)
    refused = []
    for reason, bad in (("modulus", bytes(over_q)), ("x25519", zero_x)):
        try:
            xwing_encaps(bad, eseeds[0])
            raise AssertionError(f"X-Wing accepted a public key refused for {reason}")
        except XWingRefused as e:
            assert str(e) == reason
        refused.append({"reason": reason, "publicKey": h(bad)})

    return {"draftSource": XWING_DRAFT, "draft": draft, "keyPairs": pairs, "encapsulations": encs,
            "alteredCiphertexts": altered, "refusedPublicKeys": refused}


# --- section 3: layout -----------------------------------------------------------------------


def field(x: bytes) -> bytes:
    return struct.pack(">I", len(x)) + x


def layout(*xs: bytes) -> bytes:
    return b"".join(field(x) for x in xs)


def u8(n: int) -> bytes:
    return struct.pack(">B", n)


def u16(n: int) -> bytes:
    return struct.pack(">H", n)


def u32(n: int) -> bytes:
    return struct.pack(">I", n)


def u64(n: int) -> bytes:
    return struct.pack(">Q", n)


def label(s: str) -> bytes:
    return s.encode("ascii")


# --- section 2/5: BLAKE2b and crypto_kdf ------------------------------------------------------


def blake2b(data: bytes, n: int, key: bytes = b"") -> bytes:
    return hashlib.blake2b(data, digest_size=n, key=key).digest()


def kdf(key: bytes, subkey_id: int, ctx: str) -> bytes:
    c = ctx.encode("ascii")
    assert len(c) == 8 and len(key) == 32
    salt = struct.pack("<Q", subkey_id) + bytes(8)
    person = c + bytes(8)
    return hashlib.blake2b(b"", digest_size=32, key=key, salt=salt, person=person).digest()


# --- section 7: AEAD ---------------------------------------------------------------------------


def seal(key: bytes, aad: bytes, pt: bytes, nonce: bytes) -> dict:
    assert len(nonce) == 24
    c = bindings.crypto_aead_xchacha20poly1305_ietf_encrypt(pt, aad, nonce, key)
    return {"n": nonce, "c": c}


def opens(key: bytes, aad: bytes, sealed: dict) -> bool:
    try:
        bindings.crypto_aead_xchacha20poly1305_ietf_decrypt(sealed["c"], aad, sealed["n"], key)
        return True
    except Exception:
        return False


# --- section 14: minimal RFC 8949 §4.2 deterministic CBOR encoder (uint, bytes, text, array, map, bool)


def _head(major: int, n: int) -> bytes:
    if n < 24:
        return bytes([major << 5 | n])
    if n < 0x100:
        return bytes([major << 5 | 24, n])
    if n < 0x10000:
        return bytes([major << 5 | 25]) + struct.pack(">H", n)
    if n < 0x100000000:
        return bytes([major << 5 | 26]) + struct.pack(">I", n)
    return bytes([major << 5 | 27]) + struct.pack(">Q", n)


def cbor(v) -> bytes:
    if v is True:
        return b"\xf5"
    if v is False:
        return b"\xf4"
    if v is None:
        return b"\xf6"
    if isinstance(v, int):
        return _head(0, v) if v >= 0 else _head(1, -1 - v)
    if isinstance(v, float):
        if math.isnan(v):
            return b"\xf9\x7e\x00"
        for fmt, ib in ((">e", 0xF9), (">f", 0xFA)):
            try:
                packed = struct.pack(fmt, v)
            except (OverflowError, struct.error):
                continue
            if struct.unpack(fmt, packed)[0] == v:
                return bytes([ib]) + packed
        return b"\xfb" + struct.pack(">d", v)
    if isinstance(v, (bytes, bytearray)):
        return _head(2, len(v)) + bytes(v)
    if isinstance(v, str):
        b = v.encode("utf-8")
        return _head(3, len(b)) + b
    if isinstance(v, list):
        return _head(4, len(v)) + b"".join(cbor(x) for x in v)
    if isinstance(v, dict):
        items = sorted((cbor(k), cbor(x)) for k, x in v.items())
        keys = [k for k, _ in items]
        assert len(set(keys)) == len(keys)
        return _head(5, len(v)) + b"".join(k + x for k, x in items)
    raise TypeError(type(v))


def _max_envelope_length() -> int:
    """Largest valid v1 envelope: a Recovery Envelope (the type with the most parts) with every
    header field at its maximum and ct.c at the ciphertext cap."""
    sealed = lambda n: {"n": bytes(24), "c": bytes(n)}  # noqa: E731
    env = {"v": RECORD_FORMAT_VERSION, "t": RT_RECOVERY_ENVELOPE, "id": bytes(16), "e": 2**32 - 1,
           "hlc": [2**53 - 1, 2**32 - 1, bytes(16)], "del": False,
           "wk": sealed(48), "mk": sealed(48), "ct": sealed(MAX_CT)}
    return len(cbor(env))


def sas_of(handshake_hash: bytes, nonce_i: bytes, nonce_r: bytes) -> tuple[bytes, int]:
    """pairing-protocol.md section 6.2: sasHash and the six-digit SAS."""
    sas_hash = blake2b(layout(label("bv.sas.v3"), handshake_hash, nonce_i, nonce_r), 32)
    return sas_hash, int.from_bytes(sas_hash[:8], "big") % 1_000_000


def pad(b: bytes) -> bytes:
    return bindings.sodium_pad(b, PAD_BLOCK)


def normalize_password(pw: str) -> bytes:
    """crypto-spec section 6: Zs -> U+0020, NFC, reject Cc and empty or White_Space-only, UTF-8."""
    mapped = "".join(" " if unicodedata.category(ch) == "Zs" else ch for ch in pw)
    nfc = unicodedata.normalize("NFC", mapped)
    if any(unicodedata.category(ch) == "Cc" for ch in nfc) or all(ch.isspace() for ch in nfc):
        raise ValueError("rejected password")
    return nfc.encode("utf-8")


# --- fixed inputs ------------------------------------------------------------------------------

MASTER_KEY = seq(0x00, 32)
VAULT_KEY = seq(0x20, 32)
RECORD_KEY = seq(0x40, 32)
PHRASE_ENTROPY = seq(0x60, 32)
PRF_OUTPUT = seq(0x80, 32)
KEYSTORE_SECRET = seq(0x90, 32)
VAULT_ID = seq(0xA0, 16)
LOCAL_CONFIG_ID = seq(0xB0, 16)
ITEM_ID = seq(0xC0, 16)
STATIC_SK = seq(0xD0, 32)
STATIC_PK = bindings.crypto_scalarmult_base(STATIC_SK)
DEVICE_ID = blake2b(STATIC_PK, 16)
PHRASE_ID = seq(0xE0, 16)
KEY_EPOCH = 1
HLC = (1_760_000_000_000, 7, DEVICE_ID)


def nonce(i: int) -> bytes:
    return bytes([i]) * 24


def record_key(i: int) -> bytes:
    return blake2b(b"record key " + bytes([i]), 32)


def record_aad(rtype, record_id, epoch, hlc, deleted, version=RECORD_FORMAT_VERSION, vault_id=VAULT_ID):
    ms, ctr, dev = hlc
    return layout(u16(version), u16(rtype), vault_id, record_id, u32(epoch), u64(ms), u32(ctr), dev, u8(1 if deleted else 0))


def local_aad(purpose: str) -> bytes:
    return layout(label(purpose), VAULT_ID, LOCAL_CONFIG_ID)


def sealed_cbor(s: dict) -> dict:
    return {"n": s["n"], "c": s["c"]}


def envelope(rtype, record_id, epoch, hlc, deleted, **parts) -> dict:
    env = {"v": RECORD_FORMAT_VERSION, "t": rtype, "id": record_id, "e": epoch, "hlc": list(hlc), "del": deleted}
    env.update(parts)
    return env


MAX_ENVELOPE = _max_envelope_length()


# --- reference verifier for crypto-spec §9.5, used only to check the vectors ---------------------


class Reject(Exception):
    def __init__(self, step: int, why: str):
        super().__init__(f"step {step}: {why}")
        self.step = step


def _decode(b: bytes, i: int = 0):
    if i >= len(b):
        raise ValueError("truncated")
    ib = b[i]; major, info = ib >> 5, ib & 31
    if ib in (0xF4, 0xF5):
        return ib == 0xF5, i + 1
    if ib == 0xF6:
        return None, i + 1
    if ib in (0xF9, 0xFA, 0xFB):
        fmt, size = {0xF9: (">e", 2), 0xFA: (">f", 4), 0xFB: (">d", 8)}[ib]
        if i + 1 + size > len(b):
            raise ValueError("truncated")
        x = struct.unpack(fmt, b[i + 1:i + 1 + size])[0]
        # -0 is refused in all CBOR: it passes as an unsigned 0 where a check reads the value, and gives
        # the same value a second encoding (crypto-spec section 14, review C-01).
        if x == 0 and math.copysign(1.0, x) < 0:
            raise ValueError("negative zero")
        return x, i + 1 + size
    if major == 7:
        raise ValueError("simple value or undefined")
    if info < 24:
        n, j = info, i + 1
    elif info in (24, 25, 26, 27):
        size = 1 << (info - 24); n = int.from_bytes(b[i + 1:i + 1 + size], "big"); j = i + 1 + size
        if j > len(b):
            raise ValueError("truncated")
    else:
        raise ValueError("indefinite length or unsupported")
    if major == 0:
        return n, j
    if major == 1:
        return -1 - n, j
    if major in (2, 3):
        if j + n > len(b):
            raise ValueError("truncated")
        raw = b[j:j + n]
        return (raw if major == 2 else raw.decode("utf-8")), j + n
    if major == 4:
        out = []
        for _ in range(n):
            x, j = _decode(b, j); out.append(x)
        return out, j
    if major == 5:
        out = {}
        for _ in range(n):
            k, j = _decode(b, j); x, j = _decode(b, j)
            if k in out:
                raise ValueError("duplicate key")
            out[k] = x
        return out, j
    raise ValueError("unsupported major type")


def strict_decode(b: bytes):
    x, j = _decode(b)
    if j != len(b) or cbor(x) != b:
        raise ValueError("non-canonical or trailing bytes")
    return x


ENVELOPE_KEYS = {
    RT_ITEM: {"wk", "ct"}, RT_FOLDER: {"wk", "ct"}, RT_ITEM_VERSION: {"wk", "ct"},
    RT_VAULT_KEY: {"ct"}, RT_RECOVERY_ENVELOPE: {"wk", "ct", "mk"}, RT_DEVICE: {"wk", "ct"},
}
NEVER_DELETED = {RT_VAULT_KEY, RT_RECOVERY_ENVELOPE, RT_DEVICE, RT_ITEM_VERSION}


def verify(data: bytes, vault_id: bytes, vault_keys: dict, k_vkwrap: bytes, k_version: bytes):
    """Returns the decoded content (or None for a purged tombstone); raises Reject(step)."""
    if len(data) > MAX_ENVELOPE:
        raise Reject(1, "envelope too long")
    try:
        env = strict_decode(data)
    except (ValueError, UnicodeDecodeError) as e:
        raise Reject(2, str(e))
    if not isinstance(env, dict) or any(not isinstance(k, str) for k in env):
        raise Reject(3, "not a text-keyed map")
    t = env.get("t")
    if env.get("v") != RECORD_FORMAT_VERSION or t not in ENVELOPE_KEYS:
        raise Reject(3, "unknown version or type")
    if set(env) != {"v", "t", "id", "e", "hlc", "del"} | ENVELOPE_KEYS[t]:
        raise Reject(3, "envelope keys")
    e, hlc = env["e"], env["hlc"]
    if not (isinstance(env["id"], bytes) and len(env["id"]) == 16):
        raise Reject(3, "id")
    if not (isinstance(e, int) and not isinstance(e, bool) and 1 <= e <= 2**32 - 1):
        raise Reject(3, "keyEpoch")
    if not (isinstance(hlc, list) and len(hlc) == 3 and isinstance(hlc[0], int) and not isinstance(hlc[0], bool)
            and hlc[0] <= 2**53 - 1 and isinstance(hlc[1], int) and not isinstance(hlc[1], bool)
            and hlc[1] <= 2**32 - 1 and isinstance(hlc[2], bytes) and len(hlc[2]) == 16):
        raise Reject(3, "hlc")
    if not isinstance(env["del"], bool):
        raise Reject(3, "del")
    for part in ENVELOPE_KEYS[t]:
        s_ = env[part]
        if not (isinstance(s_, dict) and set(s_) == {"n", "c"} and isinstance(s_["n"], bytes) and len(s_["n"]) == 24
                and isinstance(s_["c"], bytes)):
            raise Reject(3, f"{part} shape")
        if part in ("wk", "mk") and len(s_["c"]) != 48:
            raise Reject(3, f"{part} length")
    if env["del"] and t in NEVER_DELETED:
        raise Reject(4, "type never deleted")
    c = env["ct"]["c"]
    if t == RT_VAULT_KEY:
        if len(c) != 48:
            raise Reject(5, "Vault Key ct length")
    elif len(c) > MAX_CT or not (len(c) == 16 or (len(c) >= 16 + PAD_BLOCK and (len(c) - 16) % PAD_BLOCK == 0)):
        raise Reject(5, "ct length")
    aad = record_aad(t, env["id"], e, tuple(hlc), env["del"], vault_id=vault_id)
    try:
        if t == RT_VAULT_KEY:
            pt = bindings.crypto_aead_xchacha20poly1305_ietf_decrypt(c, aad, env["ct"]["n"], k_vkwrap)
        else:
            if e not in vault_keys:
                raise Reject(7, "Vault Key of epoch not held")
            rk = bindings.crypto_aead_xchacha20poly1305_ietf_decrypt(env["wk"]["c"], aad, env["wk"]["n"], vault_keys[e])
            pt = bindings.crypto_aead_xchacha20poly1305_ietf_decrypt(c, aad, env["ct"]["n"], rk)
    except Reject:
        raise
    except Exception:
        raise Reject(7, "authentication")
    content = None
    if t != RT_VAULT_KEY:
        if len(pt) == 0:
            if not env["del"]:
                raise Reject(8, "empty content in a live record")
        else:
            try:
                unpadded = bindings.sodium_unpad(pt, PAD_BLOCK)
            except Exception:
                raise Reject(8, "padding or content encoding")
            if len(unpadded) > RECORD_CAP:
                raise Reject(8, "content above the record cap")
            try:
                content = strict_decode(unpadded)
            except Exception:
                raise Reject(8, "padding or content encoding")
            if not isinstance(content, dict):
                raise Reject(8, "content not a map")
            if t == RT_RECOVERY_ENVELOPE:
                has_xwing, has_x25519 = "keyslotXWingPublicKey" in content, "keyslotPublicKey" in content
                ok = (has_xwing != has_x25519  # exactly one of the two keys (D337)
                      and (_bv_bytes(content["keyslotXWingPublicKey"], XWING_PK) if has_xwing
                           else _bv_bytes(content["keyslotPublicKey"], 32))
                      and isinstance(content.get("phraseId"), bytes) and len(content["phraseId"]) == 16
                      and isinstance(content.get("phraseCreatedAt"), int))
                if not ok:
                    raise Reject(8, "metadata")
    if t in (RT_ITEM, RT_ITEM_VERSION) and content is not None:
        item = content if t == RT_ITEM else content.get("item", {})
        counted = {k: x for k, x in item.items() if not (k == "trashOperationId" and is_id(x))}
        if len(cbor(counted)) > ITEM_CAP:
            raise Reject(9, "item cap")
    if t == RT_VAULT_KEY and env["id"] != blake2b(layout(label("bv.v1.recordid.vault-key"), u32(e)), 16):
        raise Reject(10, "Vault Key recordId")
    if t == RT_RECOVERY_ENVELOPE and env["id"] != blake2b(layout(label("bv.v1.recordid.recovery-envelope"), vault_id), 16):
        raise Reject(10, "Recovery Envelope recordId")
    if t == RT_ITEM_VERSION and content is not None:
        expected = blake2b(layout(content["itemId"], u64(hlc[0]), u32(hlc[1]), hlc[2]), 16, key=k_version)
        if env["id"] != expected:
            raise Reject(10, "versionId")
    return content


# --- reference validator for record-content.md, used only to check the content vectors ---------

# Characters with the Unicode White_Space property (PropList.txt); str.isspace() differs.
WHITE_SPACE = set("\u0009\u000a\u000b\u000c\u000d \u0085      　") | {
    chr(c) for c in range(0x2000, 0x200B)
}

TEMPLATES = {
    "login": {"username": "text", "password": "secret", "url": "url"},
    "secure-note": {},
    "card": {"cardholder": "text", "number": "secret", "expiry": "date", "cvv": "secret", "pin": "secret"},
    "identity": {"firstName": "text", "lastName": "text", "birthDate": "date", "email": "email",
                 "phone": "phone", "address": "long-text"},
    "developer-credential": {"provider": "text", "baseUrl": "url", "keyId": "text", "secret": "secret"},
    "crypto-wallet": {"walletName": "text", "network": "text", "seedPhrase": "seed-phrase", "passphrase": "secret",
                      "derivationPath": "text", "address": "text"},
    "document": {"documentType": "text", "number": "text", "fullName": "text", "issuer": "text",
                 "issueDate": "date", "expiryDate": "date"},
}
TEMPLATE_VERSION = 1
MONTH_PRECISION_ROLES = {("card", "expiry")}
FIELD_TYPES = {"text", "long-text", "secret", "url", "email", "phone", "date", "number", "totp", "seed-phrase",
               "attachment", "passkey"}
ITEM_KEYS = {"templateId", "templateVersion", "title", "fields", "tags", "notes", "folderId", "trashOperationId"}
FIELD_KEYS = {"type", "value", "role", "label", "match"}
TOTP_KEYS = {"secret", "algorithm", "digits", "period", "issuer", "accountName"}
ATTACHMENT_KEYS = {"name", "size", "mediaType", "blobId", "key"}
PASSKEY_KEYS = {"privateKey", "credentialId", "rpId", "userHandle", "userName", "createdAt"}
# record-content.md section 4: the two fixed PKCS#8 layouts of a passkey's private key.
ES256_HEAD = bytes.fromhex("308187020100301306072a8648ce3d020106082a8648ce3d030107046d306b0201010420")
ES256_MIDDLE = bytes.fromhex("a14403420004")
EDDSA_HEAD = bytes.fromhex("302e020100300506032b657004220420")
P256_N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
BIP39_WORDS = set(Mnemonic("english").wordlist)


class ReadOnly(Exception):
    def __init__(self, rule: int, why: str):
        super().__init__(f"rule {rule}: {why}")
        self.rule = rule


class Invalid(Exception):
    pass


def is_uint(x) -> bool:
    return isinstance(x, int) and not isinstance(x, bool) and 0 <= x <= 2**64 - 1


def is_text(x) -> bool:
    return isinstance(x, str) and len(x) >= 1


def single_line(x) -> bool:
    return is_text(x) and "\n" not in x and "\r" not in x


def trimmed(x: str) -> bool:
    return x[0] not in WHITE_SPACE and x[-1] not in WHITE_SPACE


def is_id(x) -> bool:
    return isinstance(x, bytes) and len(x) == 16


def bounded_line(x, n: int) -> bool:
    return single_line(x) and trimmed(x) and len(x) <= n


def valid_date(x, month_only: bool) -> bool:
    import datetime
    import re
    if not isinstance(x, str):
        return False
    if re.fullmatch(r"[0-9]{4}-[0-9]{2}", x):
        y, m = int(x[:4]), int(x[5:])
        return 1 <= y and 1 <= m <= 12
    if month_only or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", x):
        return False
    try:
        datetime.date(int(x[:4]), int(x[5:7]), int(x[8:]))
        return True
    except ValueError:
        return False


def valid_seed_phrase(x) -> bool:
    if not isinstance(x, str):
        return False
    words = x.split(" ")
    return (len(words) in (12, 15, 18, 21, 24) and unicodedata.normalize("NFKD", x) == x
            and all(w in BIP39_WORDS for w in words))


def passkey_layout(key) -> bool:
    if not isinstance(key, bytes):
        return False
    if len(key) == 138 and key[:36] == ES256_HEAD and key[68:74] == ES256_MIDDLE:
        return 1 <= int.from_bytes(key[36:68], "big") <= P256_N - 1
    return len(key) == 48 and key[:16] == EDDSA_HEAD


def check_value(ftype: str, value, template_id: str, role) -> None:
    import re
    ok = {
        "text": lambda: single_line(value),
        "long-text": lambda: is_text(value),
        "secret": lambda: is_text(value),
        "url": lambda: single_line(value),
        "email": lambda: single_line(value),
        "phone": lambda: single_line(value),
        "date": lambda: valid_date(value, (template_id, role) in MONTH_PRECISION_ROLES),
        "number": lambda: isinstance(value, str) and re.fullmatch(r"-?[0-9]+(\.[0-9]+)?", value) is not None,
        "seed-phrase": lambda: valid_seed_phrase(value),
    }
    if ftype == "totp":
        if not isinstance(value, dict) or not all(isinstance(k, str) for k in value):
            raise ReadOnly(6, "totp value is not a text-keyed map")
        if set(value) - TOTP_KEYS:
            raise ReadOnly(3, "unknown totp key")
        if not (isinstance(value.get("secret"), str) and re.fullmatch(r"[A-Z2-7]+", value["secret"])
                and value.get("algorithm") in ("SHA1", "SHA256", "SHA512")
                and is_uint(value.get("digits")) and 6 <= value["digits"] <= 8
                and is_uint(value.get("period")) and 15 <= value["period"] <= 300
                and all(single_line(value[k]) for k in ("issuer", "accountName") if k in value)):
            raise ReadOnly(6, "invalid totp value")
        return
    if ftype == "attachment":
        if not isinstance(value, dict) or not all(isinstance(k, str) for k in value):
            raise ReadOnly(6, "attachment value is not a text-keyed map")
        if set(value) - ATTACHMENT_KEYS:
            raise ReadOnly(3, "unknown attachment key")
        media = value.get("mediaType")
        if not (set(value) == ATTACHMENT_KEYS
                and single_line(value["name"]) and len(value["name"]) <= 255
                and is_uint(value["size"]) and 1 <= value["size"] <= 10_485_760
                and isinstance(media, str) and re.fullmatch(r"[\x21-\x7e]{1,255}", media) is not None
                and all(isinstance(value[k], bytes) and len(value[k]) == 32 for k in ("blobId", "key"))):
            raise ReadOnly(6, "invalid attachment value")
        return
    if ftype == "passkey":
        if not isinstance(value, dict) or not all(isinstance(k, str) for k in value):
            raise ReadOnly(6, "passkey value is not a text-keyed map")
        if set(value) - PASSKEY_KEYS:
            raise ReadOnly(3, "unknown passkey key")
        if not (set(value) | {"userName"} == PASSKEY_KEYS
                and passkey_layout(value["privateKey"])
                and isinstance(value["credentialId"], bytes) and 1 <= len(value["credentialId"]) <= 1023
                and single_line(value["rpId"]) and len(value["rpId"]) <= 253
                and isinstance(value["userHandle"], bytes) and 1 <= len(value["userHandle"]) <= 64
                and ("userName" not in value or (single_line(value["userName"]) and len(value["userName"]) <= 255))
                and is_uint(value["createdAt"])):
            raise ReadOnly(6, "invalid passkey value")
        return
    if not ok[ftype]():
        raise ReadOnly(6, f"invalid {ftype} value")


def check_item(item, deleted: bool | None) -> None:
    """Raises ReadOnly(rule) for content from a newer app version (record-content.md section 2).
    `deleted` is the Item record's header flag, or None inside an Item Version."""
    if not isinstance(item, dict) or not all(isinstance(k, str) for k in item):
        raise ReadOnly(6, "item is not a text-keyed map")
    if set(item) - ITEM_KEYS:
        raise ReadOnly(1, "unknown item key")
    tid, tver = item.get("templateId"), item.get("templateVersion")
    if not is_uint(tver) or tver < 1:
        raise ReadOnly(6, "templateVersion")
    if tid not in TEMPLATES or tver > TEMPLATE_VERSION:
        raise ReadOnly(5, "unknown template or newer templateVersion")
    roles = TEMPLATES[tid]
    if not bounded_line(item.get("title"), 512):
        raise ReadOnly(6, "title")
    fields = item.get("fields")
    if not isinstance(fields, list):
        raise ReadOnly(6, "fields")
    for f in fields:
        if not isinstance(f, dict) or not all(isinstance(k, str) for k in f):
            raise ReadOnly(6, "field is not a text-keyed map")
        if set(f) - FIELD_KEYS:
            raise ReadOnly(3, "unknown field key")
        if f.get("type") not in FIELD_TYPES:
            if isinstance(f.get("type"), str):
                raise ReadOnly(2, "unknown field type")
            raise ReadOnly(6, "field type")
        if "role" in f and isinstance(f["role"], str) and f["role"] not in roles:
            raise ReadOnly(4, "role not defined by the template")
    seen_roles = set()
    for f in fields:
        role = f.get("role")
        if "role" in f:
            if not isinstance(role, str) or role in seen_roles or roles[role] != f["type"]:
                raise ReadOnly(6, "role repeated or of another type")
            seen_roles.add(role)
        if "label" in f and not bounded_line(f["label"], 128):
            raise ReadOnly(6, "label")
        if "match" in f and (f["type"] != "url" or f["match"] != "domain"):
            raise ReadOnly(6, "match only as domain on a url field")
        if "role" not in f and "label" not in f and f["type"] not in ("attachment", "passkey"):
            raise ReadOnly(6, "user field without a label")
        if "value" not in f:
            raise ReadOnly(6, "field without a value")
        check_value(f["type"], f["value"], tid, role)
    tags = item.get("tags")
    if not isinstance(tags, list) or len(tags) > 32:
        raise ReadOnly(6, "tags")
    for t in tags:
        if not (bounded_line(t, 64) and unicodedata.normalize("NFC", t) == t):
            raise ReadOnly(6, "tag")
    if len({t.lower() for t in tags}) != len(tags):
        raise ReadOnly(6, "duplicate tag")
    encoded = [t.encode("utf-8") for t in tags]
    if encoded != sorted(encoded):
        raise ReadOnly(6, "tags not in ascending UTF-8 order")
    if "notes" in item and not is_text(item["notes"]):
        raise ReadOnly(6, "notes")
    if "folderId" in item and not is_id(item["folderId"]):
        raise ReadOnly(6, "folderId")
    if "trashOperationId" in item and not is_id(item["trashOperationId"]):
        raise ReadOnly(6, "trashOperationId")
    if deleted is not None and ("trashOperationId" in item) != deleted:
        raise ReadOnly(6, "trashOperationId does not match deleted")


def classify_item(item, deleted: bool | None) -> tuple[str, int | None]:
    try:
        check_item(item, deleted)
        return "valid", None
    except ReadOnly as e:
        return "read-only", e.rule


def check_folder(folder, deleted: bool) -> list[str]:
    """Returns the unknown keys, kept unchanged; raises Invalid on a known key's invalid value."""
    if not isinstance(folder, dict) or not all(isinstance(k, str) for k in folder):
        raise Invalid("folder is not a text-keyed map")
    if not bounded_line(folder.get("name"), 256):
        raise Invalid("name")
    for k in ("parentId", "trashOperationId"):
        if k in folder and not is_id(folder[k]):
            raise Invalid(k)
    if ("trashOperationId" in folder) != deleted:
        raise Invalid("trashOperationId does not match deleted")
    return sorted(set(folder) - {"name", "parentId", "trashOperationId"})


def check_device(device) -> list[str]:
    if not isinstance(device, dict) or not all(isinstance(k, str) for k in device):
        raise Invalid("device is not a text-keyed map")
    if not (isinstance(device.get("publicKey"), bytes) and len(device["publicKey"]) == 32):
        raise Invalid("publicKey")
    if not bounded_line(device.get("displayName"), 64):
        raise Invalid("displayName")
    if not isinstance(device.get("retired"), bool):
        raise Invalid("retired")
    if not is_uint(device.get("registeredAt")):
        raise Invalid("registeredAt")
    return sorted(set(device) - {"publicKey", "displayName", "retired", "registeredAt"})


def classify_kept(check, *args) -> tuple[str, list[str]]:
    try:
        return "valid", check(*args)
    except Invalid:
        return "invalid", []


def is_sealed(x, c_len: int | None = None) -> bool:
    return (isinstance(x, dict) and set(x) == {"n", "c"} and isinstance(x["n"], bytes) and len(x["n"]) == 24
            and isinstance(x["c"], bytes) and (len(x["c"]) == c_len if c_len else len(x["c"]) >= 16))


def classify_local_cleartext(lc) -> str:
    if not isinstance(lc, dict) or not all(isinstance(k, str) for k in lc):
        return "corrupt"
    if is_uint(lc.get("localConfigFormatVersion")) and lc["localConfigFormatVersion"] not in (1, 2, 3):
        return "unsupported-version"
    allowed = {"localConfigFormatVersion", "vaultId", "localConfigId", "kek", "prf", "keystore", "replacesVaultId",
               "encrypted"}
    kek, prf, ks = lc.get("kek"), lc.get("prf"), lc.get("keystore")
    ok = (
        lc.get("localConfigFormatVersion") in (1, 2, 3) and not set(lc) - allowed
        and is_id(lc.get("vaultId")) and is_id(lc.get("localConfigId"))
        and isinstance(kek, dict) and set(kek) == {"salt", "opslimit", "memlimit", "mkWrap"}
        and isinstance(kek["salt"], bytes) and len(kek["salt"]) == 16
        and is_uint(kek["opslimit"]) and is_uint(kek["memlimit"]) and is_sealed(kek["mkWrap"], 48)
        and (prf is None if "prf" not in lc else (
            isinstance(prf, dict) and set(prf) == {"credentialId", "prfInput", "mkWrap"}
            and isinstance(prf["credentialId"], bytes) and len(prf["credentialId"]) >= 1
            and isinstance(prf["prfInput"], bytes) and len(prf["prfInput"]) == 32 and is_sealed(prf["mkWrap"], 48)))
        and (ks is None if "keystore" not in lc else (
            isinstance(ks, dict) and set(ks) == {"iv", "sealed", "mkWrap"}
            and isinstance(ks["iv"], bytes) and len(ks["iv"]) == 12
            and isinstance(ks["sealed"], bytes) and len(ks["sealed"]) == 48 and is_sealed(ks["mkWrap"], 48)))
        and ("replacesVaultId" not in lc or is_id(lc["replacesVaultId"]))
        and is_sealed(lc.get("encrypted"))
    )
    return "valid" if ok else "corrupt"


def strictly_ascending(xs) -> bool:
    return all(a < b for a, b in zip(xs, xs[1:]))


def relay_valid(relay) -> bool:
    """sync-protocol.md §4.6, for the URLs of these vectors: `wss:`, no user, password or fragment."""
    if not (isinstance(relay, dict) and set(relay) == {"on", "relays"} and isinstance(relay["on"], bool)
            and isinstance(relay["relays"], list) and len(relay["relays"]) <= 8):
        return False
    entries = relay["relays"]
    if relay["on"] and not entries:
        return False
    if not all(isinstance(e, dict) and set(e) == {"kind", "url"} and e["kind"] in ("nostr", "mqtt")
               and isinstance(e["url"], str) for e in entries):
        return False
    urls = [e["url"] for e in entries]
    return len(set(urls)) == len(urls) and all(
        u.startswith("wss://") and len(u) <= 256 and "#" not in u and "@" not in u for u in urls)


def save_refused_valid(origins) -> bool:
    """record-content.md §9, for the origins of these vectors: a lowercase ASCII host, no default port."""
    return (isinstance(origins, list) and len(origins) <= 1000
            and all(isinstance(o, str) and re.fullmatch(
                r"(https://[a-z0-9.-]+|http://localhost)(:(?!443$)[0-9]+)?", o) for o in origins)
            and strictly_ascending(origins))


def classify_local_encrypted(part) -> str:
    if not isinstance(part, dict) or not all(isinstance(k, str) for k in part):
        return "corrupt"
    allowed = {"deviceIdentity", "preferences", "hlc", "lastBackupAt", "lastPhraseId", "lastSyncByPeer",
               "seenDevices", "seenRetiredDevices", "rejectedPeers", "relay", "saveRefused"}
    ident, prefs, hlc = part.get("deviceIdentity"), part.get("preferences"), part.get("hlc")
    def id_list(k):
        return k not in part or (isinstance(part[k], list) and all(is_id(x) for x in part[k])
                                 and strictly_ascending(part[k]))
    def in_range(k, lo, hi):
        return is_uint(prefs.get(k)) and lo <= prefs[k] <= hi
    peers = part.get("lastSyncByPeer")
    ok = (
        not set(part) - allowed
        and isinstance(ident, dict) and set(ident) == {"publicKey", "privateKey"}
        and all(isinstance(ident[k], bytes) and len(ident[k]) == 32 for k in ident)
        and isinstance(prefs, dict) and set(prefs) == {"autoLockMinutes", "hiddenLockSeconds", "clipboardClearSeconds"}
        and in_range("autoLockMinutes", 1, 60) and in_range("hiddenLockSeconds", 0, 900)
        and in_range("clipboardClearSeconds", 10, 120)
        and isinstance(hlc, list) and len(hlc) == 3 and is_uint(hlc[0]) and hlc[0] <= 2**53 - 1
        and is_uint(hlc[1]) and hlc[1] <= 2**32 - 1 and is_id(hlc[2])
        and ("lastBackupAt" not in part or is_uint(part["lastBackupAt"]))
        and ("lastPhraseId" not in part or is_id(part["lastPhraseId"]))
        and (peers is None if "lastSyncByPeer" not in part else (
            isinstance(peers, list) and all(isinstance(p, list) and len(p) == 2 and is_id(p[0]) and is_uint(p[1])
                                            for p in peers)
            and strictly_ascending([p[0] for p in peers])))
        and id_list("seenDevices") and id_list("seenRetiredDevices") and id_list("rejectedPeers")
        and ("relay" not in part or relay_valid(part["relay"]))
        and ("saveRefused" not in part or save_refused_valid(part["saveRefused"]))
    )
    return "valid" if ok else "corrupt"


LOCAL_ENCRYPTED_PART = {
    "deviceIdentity": {"publicKey": STATIC_PK, "privateKey": STATIC_SK},
    "preferences": {"autoLockMinutes": 5, "hiddenLockSeconds": 60, "clipboardClearSeconds": 30},
    "hlc": list(HLC),
}


# --- record-content.md vectors -----------------------------------------------------------------

FOLDER_ID = seq(0xF0, 16)
TRASH_OP = seq(0x70, 16)
SEED_12 = Mnemonic("english").to_mnemonic(seq(0x11, 16))


def _login(**over) -> dict:
    item = {
        "templateId": "login", "templateVersion": 1, "title": "Example",
        "fields": [
            {"type": "text", "role": "username", "value": "alice"},
            {"type": "secret", "role": "password", "value": "correct horse battery staple"},
            {"type": "url", "role": "url", "value": "https://example.com/login"},
        ],
        "tags": [],
    }
    item.update(over)
    return {k: v for k, v in item.items() if v is not None}


def _with_field(field: dict, template: str = "login") -> dict:
    return _login(templateId=template, fields=[field]) if template != "login" else _login(fields=[field])


def _user_field(ftype: str, value) -> dict:
    return {"type": ftype, "label": "Extra", "value": value}


TOTP = {"secret": "JBSWY3DPEHPK3PXP", "algorithm": "SHA1", "digits": 6, "period": 30}
ATTACHMENT = {"name": "scan.pdf", "size": 1, "mediaType": "application/pdf", "blobId": seq(0xB0, 32),
              "key": seq(0xC0, 32)}


def _attachment(**over) -> dict:
    return {"type": "attachment", "value": {**ATTACHMENT, **over}}


# A passkey's key is not checked as a point here (record-content.md section 4): fixed bytes do.
ES256_KEY = ES256_HEAD + seq(0x01, 32) + ES256_MIDDLE + seq(0x40, 64)
EDDSA_KEY = EDDSA_HEAD + seq(0x60, 32)
PASSKEY = {"privateKey": ES256_KEY, "credentialId": seq(0xD0, 16), "rpId": "example.com",
           "userHandle": seq(0xE0, 16), "userName": "alice@example.com", "createdAt": 1_760_000_000_000}


def _passkey(**over) -> dict:
    return {"type": "passkey", "value": {k: v for k, v in {**PASSKEY, **over}.items() if v is not None}}

VALID_ITEMS = [
    ("login with three role fields", _login(), False),
    ("login with tags, notes and a folder", _login(tags=["Bank", "personal", "Ünïcode"], notes="line 1\nline 2",
                                                  folderId=FOLDER_ID), False),
    ("trashed login carries trashOperationId", _login(trashOperationId=TRASH_OP), True),
    ("secure note", {"templateId": "secure-note", "templateVersion": 1, "title": "Wi-Fi", "fields": [], "tags": [],
                     "notes": "SSID home\npassword hunter2"}, False),
    ("card with month-precision expiry", {"templateId": "card", "templateVersion": 1, "title": "Visa",
        "fields": [{"type": "text", "role": "cardholder", "value": "ALICE B"},
                   {"type": "secret", "role": "number", "value": "4111111111111111"},
                   {"type": "date", "role": "expiry", "value": "2029-07"},
                   {"type": "secret", "role": "cvv", "value": "123"}], "tags": []}, False),
    ("identity with a full date and multi-line address", {"templateId": "identity", "templateVersion": 1,
        "title": "Me", "fields": [{"type": "date", "role": "birthDate", "value": "2000-02-29"},
                                  {"type": "long-text", "role": "address", "value": "1 Main St\nTown"}],
        "tags": []}, False),
    ("developer credential with a multi-line secret", {"templateId": "developer-credential", "templateVersion": 1,
        "title": "Deploy key", "fields": [{"type": "secret", "role": "secret",
                                           "value": "-----BEGIN KEY-----\nAAAA\n-----END KEY-----"}], "tags": []},
        False),
    ("crypto wallet with a 12-word seed phrase", {"templateId": "crypto-wallet", "templateVersion": 1,
        "title": "Wallet", "fields": [{"type": "seed-phrase", "role": "seedPhrase", "value": SEED_12}], "tags": []},
        False),
    ("seed phrase with a bad checksum is still valid", {"templateId": "crypto-wallet", "templateVersion": 1,
        "title": "Wallet", "fields": [{"type": "seed-phrase", "role": "seedPhrase",
                                       "value": " ".join(SEED_12.split(" ")[:-1] + ["abandon"])}], "tags": []},
        False),
    ("document with dates", {"templateId": "document", "templateVersion": 1, "title": "Passport",
        "fields": [{"type": "date", "role": "issueDate", "value": "2020-01-31"},
                   {"type": "date", "role": "expiryDate", "value": "2030-01"}], "tags": []}, False),
    ("role field with a label of the user's own", _with_field({"type": "text", "role": "username",
                                                              "label": "Login name", "value": "alice"}), False),
    ("user fields of every type", _login(fields=[
        _user_field("text", "t"), _user_field("long-text", "a\nb"), _user_field("secret", "s"),
        _user_field("url", "ftp://example.com"), _user_field("email", "not checked"), _user_field("phone", "+1 555"),
        _user_field("date", "1999-12"), _user_field("number", "-007.50"),
        _user_field("totp", {**TOTP, "issuer": "GitHub", "accountName": "alice@example.com"}),
        _user_field("seed-phrase", SEED_12)]), False),
    ("url field matching the whole domain", _with_field({"type": "url", "role": "url", "value": "https://example.com",
                                                        "match": "domain"}), False),
    ("attachment without a label, of 1 byte", _with_field(_attachment()), False),
    ("attachment with a label, of 10,485,760 bytes", _with_field({**_attachment(size=10_485_760),
                                                                  "label": "Contract"}), False),
    ("attachment with an untrimmed name of 255 astral code points and a mediaType of 255",
     _with_field(_attachment(name=" " + "\U0001F4C4" * 254, mediaType="x" * 255)), False),
    ("ES256 passkey without a label", _with_field(_passkey()), False),
    ("EdDSA passkey with a label and no userName", _with_field({**_passkey(privateKey=EDDSA_KEY, userName=None),
                                                               "label": "Work"}), False),
    ("passkey at its limits: d = n - 1, credentialId of 1,023 bytes, userHandle of 64, rpId of 253 and userName "
     "of 255 astral code points",
     _with_field(_passkey(privateKey=ES256_HEAD + (P256_N - 1).to_bytes(32, "big") + ES256_MIDDLE + seq(0x40, 64),
                          credentialId=seq(0x00, 1023), userHandle=seq(0xE0, 64), rpId="a" * 253,
                          userName="\U0001F511" * 255)), False),
    ("passkey of d = 1, credentialId and userHandle of 1 byte", _with_field(_passkey(
        privateKey=ES256_HEAD + (1).to_bytes(32, "big") + ES256_MIDDLE + seq(0x40, 64),
        credentialId=b"\x01", userHandle=b"\x02")), False),
    ("passkey in a secure note", _with_field(_passkey(), "secure-note"), False),
    ("title of 512 astral code points", _login(title="\U0001F600" * 512), False),
    ("title starting with U+FEFF, which is not White_Space", _login(title="\ufeffExample"), False),
    ("32 tags of 64 code points", _login(tags=sorted(f"{i:02d}" + "x" * 62 for i in range(32))), False),
    ("empty fields and tags", _login(fields=[]), False),
]

READ_ONLY_ITEMS = [
    (1, "unknown item key", _login(favorite=True), False),
    (2, "unknown field type", _with_field(_user_field("ssh-key", "x")), False),
    (3, "unknown field key", _with_field({**_user_field("text", "x"), "hidden": True}), False),
    (3, "unknown TOTP key", _with_field(_user_field("totp", {**TOTP, "counter": 0})), False),
    (3, "unknown attachment key", _with_field(_attachment(page=1)), False),
    (3, "unknown passkey key", _with_field(_passkey(alg=-7)), False),
    (4, "role the template does not define", _with_field({"type": "text", "role": "pin", "value": "1"}), False),
    (5, "unknown templateId", _login(templateId="passkey"), False),
    (5, "newer templateVersion", _login(templateVersion=2), False),
    (6, "templateVersion 0", _login(templateVersion=0), False),
    (6, "match on a text field", _with_field({**_user_field("text", "x"), "match": "domain"}), False),
    (6, "match other than domain", _with_field({"type": "url", "role": "url", "value": "https://example.com",
                                                "match": "host"}), False),
    (6, "missing title", _login(title=None), False),
    (6, "empty title", _login(title=""), False),
    (6, "title with a trailing space", _login(title="Example "), False),
    (6, "title with a leading no-break space", _login(title=" Example"), False),
    (6, "multi-line title", _login(title="Ex\nample"), False),
    (6, "title of 513 astral code points", _login(title="\U0001F600" * 513), False),
    (6, "missing fields", _login(fields=None), False),
    (6, "missing tags", _login(tags=None), False),
    (6, "33 tags", _login(tags=sorted(f"t{i:02d}" for i in range(33))), False),
    (6, "tag of 65 code points", _login(tags=["x" * 65]), False),
    (6, "tag not NFC", _login(tags=["café"]), False),
    (6, "duplicate tags by case", _login(tags=["Bank", "bank"]), False),
    (6, "tags not in ascending UTF-8 order", _login(tags=["b", "a"]), False),
    (6, "empty notes", _login(notes=""), False),
    (6, "folderId of 15 bytes", _login(folderId=seq(0xF0, 15)), False),
    (6, "trashOperationId on a live Item", _login(trashOperationId=TRASH_OP), False),
    (6, "trashed Item without trashOperationId", _login(), True),
    (6, "user field without a label", _with_field({"type": "text", "value": "x"}), False),
    (6, "label of 129 code points", _with_field({**_user_field("text", "x"), "label": "l" * 129}), False),
    (6, "field without a value", _with_field({"type": "text", "label": "Extra"}), False),
    (6, "empty text value", _with_field(_user_field("text", "")), False),
    (6, "role used twice", _login(fields=[{"type": "text", "role": "username", "value": "a"},
                                         {"type": "text", "role": "username", "value": "b"}]), False),
    (6, "role with another field type", _with_field({"type": "text", "role": "password", "value": "x"}), False),
    (6, "multi-line text value", _with_field(_user_field("text", "a\nb")), False),
    (6, "multi-line url", _with_field(_user_field("url", "https://a\r\n.com")), False),
    (6, "bytes as a text value", _with_field(_user_field("secret", b"x")), False),
    (6, "29 February of a common year", _with_field(_user_field("date", "2023-02-29")), False),
    (6, "month 13", _with_field(_user_field("date", "2023-13")), False),
    (6, "year 0000", _with_field(_user_field("date", "0000-01-01")), False),
    (6, "full date in a month-precision role", {"templateId": "card", "templateVersion": 1, "title": "Visa",
        "fields": [{"type": "date", "role": "expiry", "value": "2029-07-01"}], "tags": []}, False),
    (6, "number with a trailing dot", _with_field(_user_field("number", "1.")), False),
    (6, "number with a plus sign", _with_field(_user_field("number", "+1")), False),
    (6, "number as a CBOR integer", _with_field(_user_field("number", 1)), False),
    (6, "lowercase TOTP secret", _with_field(_user_field("totp", {**TOTP, "secret": "jbswy3dp"})), False),
    (6, "TOTP digits 9", _with_field(_user_field("totp", {**TOTP, "digits": 9})), False),
    (6, "TOTP period 14", _with_field(_user_field("totp", {**TOTP, "period": 14})), False),
    (6, "TOTP without an algorithm", _with_field(_user_field("totp", {k: v for k, v in TOTP.items()
                                                                    if k != "algorithm"})), False),
    (6, "TOTP with an empty issuer", _with_field(_user_field("totp", {**TOTP, "issuer": ""})), False),
    (6, "attachment of 0 bytes", _with_field(_attachment(size=0)), False),
    (6, "attachment of 10,485,761 bytes", _with_field(_attachment(size=10_485_761)), False),
    (6, "attachment with a blobId of 31 bytes", _with_field(_attachment(blobId=seq(0xB0, 31))), False),
    (6, "attachment with a key of 33 bytes", _with_field(_attachment(key=seq(0xC0, 33))), False),
    (6, "attachment without a mediaType", _with_field({"type": "attachment", "value": {
        k: v for k, v in ATTACHMENT.items() if k != "mediaType"}}), False),
    (6, "attachment with a role", _with_field({**_attachment(), "role": "password"}), False),
    (6, "attachment with a line break in its name", _with_field(_attachment(name="scan\n.pdf")), False),
    (6, "attachment with an empty name", _with_field(_attachment(name="")), False),
    (6, "attachment with a name of 256 code points", _with_field(_attachment(name="n" * 256)), False),
    (6, "attachment with a space in its mediaType", _with_field(_attachment(mediaType="text/plain; a=b")),
     False),
    (6, "attachment with a non-ASCII mediaType", _with_field(_attachment(mediaType="text/plaîn")), False),
    (6, "attachment with a mediaType of 256 characters", _with_field(_attachment(mediaType="x" * 256)), False),
    (6, "attachment as a text value", _with_field({"type": "attachment", "label": "File", "value": "scan.pdf"}),
     False),
    (6, "passkey with an ES256 key of 137 bytes", _with_field(_passkey(privateKey=ES256_KEY[:137])), False),
    (6, "passkey with an ES256 key of d = 0", _with_field(_passkey(
        privateKey=ES256_HEAD + bytes(32) + ES256_MIDDLE + seq(0x40, 64))), False),
    (6, "passkey with an ES256 key of d = n", _with_field(_passkey(
        privateKey=ES256_HEAD + P256_N.to_bytes(32, "big") + ES256_MIDDLE + seq(0x40, 64))), False),
    (6, "passkey with an ES256 key whose public point is compressed", _with_field(_passkey(
        privateKey=ES256_KEY[:73] + b"\x02" + ES256_KEY[74:])), False),
    (6, "passkey with an EdDSA key of 49 bytes", _with_field(_passkey(privateKey=EDDSA_KEY + b"\x00")), False),
    (6, "passkey with an Ed448 key", _with_field(_passkey(
        privateKey=bytes.fromhex("302e020100300506032b657104220420") + seq(0x60, 32))), False),
    (6, "passkey with a raw 32-byte seed", _with_field(_passkey(privateKey=seq(0x60, 32))), False),
    (6, "passkey with an empty credentialId", _with_field(_passkey(credentialId=b"")), False),
    (6, "passkey with a credentialId of 1,024 bytes", _with_field(_passkey(credentialId=seq(0x00, 1024))), False),
    (6, "passkey with a userHandle of 65 bytes", _with_field(_passkey(userHandle=seq(0xE0, 65))), False),
    (6, "passkey with an empty userHandle", _with_field(_passkey(userHandle=b"")), False),
    (6, "passkey with an rpId of 254 code points", _with_field(_passkey(rpId="a" * 254)), False),
    (6, "passkey with a multi-line rpId", _with_field(_passkey(rpId="example.com\nevil.com")), False),
    (6, "passkey with an empty userName", _with_field(_passkey(userName="")), False),
    (6, "passkey with a userName of 256 code points", _with_field(_passkey(userName="u" * 256)), False),
    (6, "passkey with a line break in its userName", _with_field(_passkey(userName="alice\nbob")), False),
    (6, "passkey with a negative createdAt", _with_field(_passkey(createdAt=-1)), False),
    (6, "passkey without a createdAt", _with_field(_passkey(createdAt=None)), False),
    (6, "passkey without a userHandle", _with_field(_passkey(userHandle=None)), False),
    (6, "passkey with a text privateKey", _with_field(_passkey(privateKey="key")), False),
    (6, "passkey with a role", _with_field({**_passkey(), "role": "password"}), False),
    (6, "passkey as a text value", _with_field({"type": "passkey", "label": "Key", "value": "x"}), False),
    (6, "seed phrase of 13 words", _with_field(_user_field("seed-phrase", SEED_12 + " zoo")), False),
    (6, "seed phrase with a word outside the list", _with_field(_user_field("seed-phrase",
        " ".join(SEED_12.split(" ")[:-1] + ["blindvault"]))), False),
    (6, "seed phrase in uppercase", _with_field(_user_field("seed-phrase", SEED_12.upper())), False),
    (6, "seed phrase with a double space", _with_field(_user_field("seed-phrase", SEED_12.replace(" ", "  ", 1))),
     False),
]

FOLDERS = [
    ("valid", "root folder", {"name": "Finance"}, False, []),
    ("valid", "subfolder", {"name": "Banks", "parentId": FOLDER_ID}, False, []),
    ("valid", "trashed folder", {"name": "Old", "trashOperationId": TRASH_OP}, True, []),
    ("valid", "unknown keys kept", {"name": "Finance", "color": "blue", "icon": 3}, False, ["color", "icon"]),
    ("valid", "name of 256 astral code points", {"name": "\U0001F4C1" * 256}, False, []),
    ("invalid", "empty name", {"name": ""}, False, []),
    ("invalid", "missing name", {"parentId": FOLDER_ID}, False, []),
    ("invalid", "name of 257 code points", {"name": "f" * 257}, False, []),
    ("invalid", "untrimmed name", {"name": " Finance"}, False, []),
    ("invalid", "multi-line name", {"name": "Fin\nance"}, False, []),
    ("invalid", "parentId of 17 bytes", {"name": "Banks", "parentId": seq(0xF0, 17)}, False, []),
    ("invalid", "trashOperationId on a live Folder", {"name": "Old", "trashOperationId": TRASH_OP}, False, []),
    ("invalid", "trashed Folder without trashOperationId", {"name": "Old"}, True, []),
]

_DEVICE = {"publicKey": STATIC_PK, "displayName": "Chrome on macOS", "retired": False,
           "registeredAt": 1_760_000_000_000}
DEVICES = [
    ("valid", "device", _DEVICE, []),
    ("valid", "retired device", {**_DEVICE, "retired": True}, []),
    ("valid", "unknown keys kept", {**_DEVICE, "platform": "web", "z": [1, 2]}, ["platform", "z"]),
    ("invalid", "publicKey of 31 bytes", {**_DEVICE, "publicKey": STATIC_PK[:31]}, []),
    ("invalid", "empty displayName", {**_DEVICE, "displayName": ""}, []),
    ("invalid", "displayName of 65 code points", {**_DEVICE, "displayName": "d" * 65}, []),
    ("invalid", "retired as an integer", {**_DEVICE, "retired": 0}, []),
    ("invalid", "negative registeredAt", {**_DEVICE, "registeredAt": -1}, []),
    ("invalid", "missing registeredAt", {k: v for k, v in _DEVICE.items() if k != "registeredAt"}, []),
]

_SEALED48 = {"n": nonce(9), "c": seq(0x00, 48)}
_LOCAL = {
    "localConfigFormatVersion": 1, "vaultId": VAULT_ID, "localConfigId": LOCAL_CONFIG_ID,
    "kek": {"salt": seq(0xF0, 16), "opslimit": 2, "memlimit": 67_108_864, "mkWrap": _SEALED48},
    "encrypted": {"n": nonce(11), "c": seq(0x00, 272)},
}
_PRF = {"credentialId": seq(0x33, 20), "prfInput": seq(0x44, 32), "mkWrap": {"n": nonce(10), "c": seq(0x00, 48)}}
_KEYSTORE = {"iv": seq(0x55, 12), "sealed": seq(0x66, 48), "mkWrap": {"n": nonce(12), "c": seq(0x00, 48)}}
LOCAL_CLEARTEXT = [
    ("valid", "phase 1 Local Config", _LOCAL),
    ("valid", "with PRF KEK state", {**_LOCAL, "prf": _PRF}),
    ("valid", "with Keystore KEK state", {**_LOCAL, "keystore": _KEYSTORE}),
    ("valid", "with PRF and Keystore KEK states", {**_LOCAL, "prf": _PRF, "keystore": _KEYSTORE}),
    ("valid", "with replacesVaultId", {**_LOCAL, "replacesVaultId": seq(0xA1, 16)}),
    ("valid", "localConfigFormatVersion 2", {**_LOCAL, "localConfigFormatVersion": 2}),
    ("valid", "localConfigFormatVersion 3", {**_LOCAL, "localConfigFormatVersion": 3}),
    ("unsupported-version", "localConfigFormatVersion 4", {**_LOCAL, "localConfigFormatVersion": 4}),
    ("corrupt", "unknown cleartext key", {**_LOCAL, "nickname": "home"}),
    ("corrupt", "missing localConfigId", {k: v for k, v in _LOCAL.items() if k != "localConfigId"}),
    ("corrupt", "salt of 15 bytes", {**_LOCAL, "kek": {**_LOCAL["kek"], "salt": seq(0xF0, 15)}}),
    ("corrupt", "unknown key in kek", {**_LOCAL, "kek": {**_LOCAL["kek"], "alg": 2}}),
    ("corrupt", "mkWrap with a short ciphertext", {**_LOCAL, "kek": {**_LOCAL["kek"],
                                                                     "mkWrap": {"n": nonce(9), "c": seq(0, 47)}}}),
    ("corrupt", "prfInput of 31 bytes", {**_LOCAL, "prf": {**_PRF, "prfInput": seq(0x44, 31)}}),
    ("corrupt", "Keystore iv of 11 bytes", {**_LOCAL, "keystore": {**_KEYSTORE, "iv": seq(0x55, 11)}}),
    ("corrupt", "Keystore sealed secret of 47 bytes", {**_LOCAL, "keystore": {**_KEYSTORE, "sealed": seq(0x66, 47)}}),
    ("corrupt", "Keystore sealed secret of 49 bytes", {**_LOCAL, "keystore": {**_KEYSTORE, "sealed": seq(0x66, 49)}}),
    ("corrupt", "unknown key in keystore", {**_LOCAL, "keystore": {**_KEYSTORE, "alias": "k"}}),
    ("corrupt", "keystore without mkWrap", {**_LOCAL, "keystore": {"iv": seq(0x55, 12), "sealed": seq(0x66, 48)}}),
    ("corrupt", "Keystore mkWrap with a short ciphertext", {**_LOCAL, "keystore": {
        **_KEYSTORE, "mkWrap": {"n": nonce(12), "c": seq(0, 47)}}}),
    ("corrupt", "missing encrypted part", {k: v for k, v in _LOCAL.items() if k != "encrypted"}),
]

_E = LOCAL_ENCRYPTED_PART
LOCAL_ENCRYPTED = [
    ("valid", "phase 1 encrypted part", _E),
    ("valid", "with every later-phase key", {**_E, "lastBackupAt": 1_760_000_000_000, "lastPhraseId": PHRASE_ID,
        "lastSyncByPeer": [[seq(0x01, 16), 1_760_000_000_000], [seq(0x02, 16), 1_760_000_000_001]],
        "seenDevices": [seq(0x01, 16), seq(0x02, 16)], "seenRetiredDevices": [seq(0x02, 16)],
        "rejectedPeers": [seq(0x03, 16)]}),
    ("valid", "with relay settings", {**_E, "relay": {"on": True, "relays": [
        {"kind": "nostr", "url": "wss://relay.example/"}, {"kind": "mqtt", "url": "wss://broker.example:8084/mqtt"}]}}),
    ("valid", "with relay settings off and no relay", {**_E, "relay": {"on": False, "relays": []}}),
    ("valid", "with refused sites", {**_E, "saveRefused": [
        "http://localhost:3000", "https://a.example", "https://b.example:8443"]}),
    ("valid", "preferences at their limits", {**_E, "preferences": {"autoLockMinutes": 60, "hiddenLockSeconds": 0,
                                                                     "clipboardClearSeconds": 120}}),
    ("corrupt", "unknown key", {**_E, "theme": "dark"}),
    ("corrupt", "missing hlc", {k: v for k, v in _E.items() if k != "hlc"}),
    ("corrupt", "missing a preference", {**_E, "preferences": {"autoLockMinutes": 5, "hiddenLockSeconds": 60}}),
    ("corrupt", "autoLockMinutes 0", {**_E, "preferences": {**_E["preferences"], "autoLockMinutes": 0}}),
    ("corrupt", "hiddenLockSeconds 901", {**_E, "preferences": {**_E["preferences"], "hiddenLockSeconds": 901}}),
    ("corrupt", "clipboardClearSeconds 9", {**_E, "preferences": {**_E["preferences"], "clipboardClearSeconds": 9}}),
    ("corrupt", "privateKey of 31 bytes", {**_E, "deviceIdentity": {"publicKey": STATIC_PK,
                                                                    "privateKey": STATIC_SK[:31]}}),
    ("corrupt", "hlc counter beyond u32", {**_E, "hlc": [HLC[0], 2**32, HLC[2]]}),
    ("corrupt", "seenDevices not ascending", {**_E, "seenDevices": [seq(0x02, 16), seq(0x01, 16)]}),
    ("corrupt", "seenDevices with a duplicate", {**_E, "seenDevices": [seq(0x01, 16), seq(0x01, 16)]}),
    ("corrupt", "relay on with no relay", {**_E, "relay": {"on": True, "relays": []}}),
    ("corrupt", "relay over ws:", {**_E, "relay": {"on": False, "relays": [{"kind": "nostr", "url": "ws://relay.example/"}]}}),
    ("corrupt", "relay of an unknown kind", {**_E, "relay": {"on": False, "relays": [
        {"kind": "ntfy", "url": "wss://relay.example/"}]}}),
    ("corrupt", "relay URL twice", {**_E, "relay": {"on": False, "relays": [
        {"kind": "nostr", "url": "wss://relay.example/"}, {"kind": "mqtt", "url": "wss://relay.example/"}]}}),
    ("corrupt", "relay URL with a fragment", {**_E, "relay": {"on": False, "relays": [
        {"kind": "nostr", "url": "wss://relay.example/#a"}]}}),
    ("corrupt", "refused sites not ascending", {**_E, "saveRefused": ["https://b.example", "https://a.example"]}),
    ("corrupt", "refused site twice", {**_E, "saveRefused": ["https://a.example", "https://a.example"]}),
    ("corrupt", "refused site over http:", {**_E, "saveRefused": ["http://a.example"]}),
    ("corrupt", "refused site with a path", {**_E, "saveRefused": ["https://a.example/"]}),
    ("corrupt", "refused site with the default port", {**_E, "saveRefused": ["https://a.example:443"]}),
    ("corrupt", "refused site as bytes", {**_E, "saveRefused": [b"https://a.example"]}),
    ("corrupt", "refused sites above 1,000", {**_E, "saveRefused": [f"https://s{i:04}.example" for i in range(1001)]}),
    ("corrupt", "lastSyncByPeer not ascending", {**_E, "lastSyncByPeer": [[seq(0x02, 16), 1], [seq(0x01, 16), 1]]}),
]


def content_vectors() -> dict:
    items = []
    for name, item, deleted in VALID_ITEMS:
        assert classify_item(item, deleted) == ("valid", None), name
        items.append({"case": name, "deleted": deleted, "expected": "valid", "cbor": h(cbor(item))})
    for rule, name, item, deleted in READ_ONLY_ITEMS:
        assert classify_item(item, deleted) == ("read-only", rule), (name, classify_item(item, deleted))
        items.append({"case": name, "deleted": deleted, "expected": "read-only", "rule": rule, "cbor": h(cbor(item))})
    for _, item, _ in VALID_ITEMS[:1]:
        assert len(cbor(item)) <= ITEM_CAP

    versions = []
    for name, item, expected, rule in (
        ("version of a live item", _login(), "valid", None),
        ("version of a trashed state", _login(trashOperationId=TRASH_OP), "valid", None),
        ("version holding a newer template", _login(templateVersion=2), "read-only", 5),
    ):
        assert classify_item(item, None) == (expected, rule), name
        versions.append({"case": name, "expected": expected, **({"rule": rule} if rule else {}),
                         "cbor": h(cbor({"item": item, "itemId": ITEM_ID}))})

    def kept(rows, check, with_deleted: bool):
        out = []
        for row in rows:
            expected, name, value, *rest = row
            deleted = rest[0] if with_deleted else None
            unknown = rest[-1]
            args = (value, deleted) if with_deleted else (value,)
            assert classify_kept(check, *args) == (expected, unknown), name
            out.append({"case": name, **({"deleted": deleted} if with_deleted else {}), "expected": expected,
                        "unknownKeys": unknown, "cbor": h(cbor(value))})
        return out

    local = []
    for expected, name, value in LOCAL_CLEARTEXT:
        assert classify_local_cleartext(value) == expected, name
        local.append({"case": name, "expected": expected, "cbor": h(cbor(value))})
    encrypted = []
    for expected, name, value in LOCAL_ENCRYPTED:
        assert classify_local_encrypted(value) == expected, name
        encrypted.append({"case": name, "expected": expected, "cbor": h(cbor(value))})

    return {
        "recordFormatVersion": RECORD_FORMAT_VERSION,
        "localConfigFormatVersion": 3,
        "generator": "tests/vectors/generate.py",
        "items": items,
        "itemVersions": versions,
        "folders": kept(FOLDERS, check_folder, True),
        "devices": kept(DEVICES, check_device, False),
        "localConfig": local,
        "localConfigEncrypted": encrypted,
    }


# --- backup-format.md vectors ------------------------------------------------------------------

BV_MAGIC = bytes.fromhex("89425641554c540a")  # \x89BVAULT\n
BV_VERSION = 3  # the latest; 1 and 2 are still read
BV_CHUNK = 65536
BV_ABYTES = 17
BV_MAX_HEADER = 4096
BV_MAX_META = 256
BV_EXPORT_OPS = 12
BV_EXPORT_MEM = 64 * 1024 * 1024
BV_FILE_KEY = seq(0x10, 32)
BV_EXPORT_PASSWORD = "correct horse battery staple export"
BV_EXPORT_SALT = seq(0xF0, 16)
BV_RECOVERY_LABEL = "bv.bvault.v3.keyslot.recovery"  # X-Wing recovery keyslot, t = 3 (D337)
BV_EXPORTED_AT = 1_760_000_100_000
BV_SAFE = 2**53 - 1
T_MESSAGE = bindings.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE
T_PUSH = bindings.crypto_secretstream_xchacha20poly1305_TAG_PUSH
T_REKEY = bindings.crypto_secretstream_xchacha20poly1305_TAG_REKEY
T_FINAL = bindings.crypto_secretstream_xchacha20poly1305_TAG_FINAL


def b64(b: bytes) -> str:
    return base64.b64encode(b).decode("ascii")


def bv_hash(b: bytes) -> str:
    return hashlib.blake2b(b, digest_size=64).hexdigest()


def bv_header(hmap=None, *, version=BV_VERSION, magic=BV_MAGIC, length=None, raw=None) -> bytes:
    body = cbor(hmap) if raw is None else raw
    return magic + u16(version) + u32(len(body) if length is None else length) + body


def bv_chunks(payload: bytes) -> list:
    full = len(payload) // BV_CHUNK
    return [payload[i * BV_CHUNK:(i + 1) * BV_CHUNK] for i in range(full)] + [payload[full * BV_CHUNK:]]


def bv_meta(records, blobs=None, **over) -> bytes:
    """`blobs` None: a version-1 meta, with no blobCount."""
    m = {"exportedAt": BV_EXPORTED_AT, "masterKey": MASTER_KEY, "recordCount": len(records), "vaultId": VAULT_ID}
    if blobs is not None:
        m["blobCount"] = len(blobs)
    m.update(over)
    return cbor({k: x for k, x in m.items() if x is not None})


def bv_payload(meta: bytes, records, blobs=()) -> bytes:
    return u32(len(meta)) + meta + b"".join(u32(len(x)) + x for x in [*records, *blobs])


def bv_filler(n: int) -> bytes:
    return bytes((i * 31 + 7) & 0xFF for i in range(n))


class BvReject(Exception):
    def __init__(self, reason: str, why: str):
        super().__init__(f"{reason}: {why}")
        self.reason = reason


def _bv_uint(x) -> bool:
    return isinstance(x, int) and not isinstance(x, bool) and 0 <= x <= BV_SAFE


def _bv_bytes(x, n: int) -> bool:
    return isinstance(x, bytes) and len(x) == n


def bv_parse_header(f: bytes):
    """Reference for backup-format.md sections 2, 3 and 7; raises BvReject."""
    if len(f) < 8 or f[:8] != BV_MAGIC:
        raise BvReject("not-a-backup", "magic")
    if len(f) < 14:
        raise BvReject("malformed", "short prefix")
    version = struct.unpack(">H", f[8:10])[0]
    if version == 0:
        raise BvReject("not-a-backup", "version 0")
    if version > BV_VERSION:
        raise BvReject("newer-version", "version")
    n = struct.unpack(">I", f[10:14])[0]
    if not 1 <= n <= BV_MAX_HEADER or 14 + n > len(f):
        raise BvReject("malformed", "header length")
    try:
        m = strict_decode(f[14:14 + n])
    except Exception as e:
        raise BvReject("malformed", f"header CBOR: {e}")
    if not isinstance(m, dict) or set(m) != {"keyslots", "phraseCreatedAt", "phraseId", "stream"}:
        raise BvReject("malformed", "header keys")
    if not (_bv_uint(m["phraseCreatedAt"]) and _bv_bytes(m["phraseId"], 16) and _bv_bytes(m["stream"], 24)):
        raise BvReject("malformed", "header values")
    slots = m["keyslots"]
    if not isinstance(slots, list) or not 1 <= len(slots) <= 2:
        raise BvReject("malformed", "keyslot count")
    rec = slots[0]
    t = rec.get("t") if isinstance(rec, dict) else None
    is_t1 = isinstance(t, int) and not isinstance(t, bool) and t == 1
    is_t3 = isinstance(t, int) and not isinstance(t, bool) and t == 3 and version >= 3
    if not ((is_t1 and set(rec) == {"t", "c"} and _bv_bytes(rec["c"], 80))
            or (is_t3 and set(rec) == {"t", "kem", "n", "c"} and _bv_bytes(rec["kem"], XWING_CT)
                and _bv_bytes(rec["n"], 24) and _bv_bytes(rec["c"], 48))):
        raise BvReject("malformed", "recovery keyslot")
    if len(slots) == 2:
        pw = slots[1]
        if not (isinstance(pw, dict) and set(pw) == {"t", "salt", "ops", "mem", "n", "c"} and pw["t"] == 2
                and not isinstance(pw["t"], bool) and _bv_bytes(pw["salt"], 16) and _bv_uint(pw["ops"])
                and _bv_uint(pw["mem"]) and _bv_bytes(pw["n"], 24) and _bv_bytes(pw["c"], 48)):
            raise BvReject("malformed", "password keyslot")
    return m, f[:14 + n]


def bv_version(header: bytes) -> int:
    return struct.unpack(">H", header[8:10])[0]


def bv_read_stream(f: bytes, header: bytes, stream_header: bytes, key: bytes) -> bytes:
    """Reference for backup-format.md section 5; raises BvReject('corrupt')."""
    st = bindings.crypto_secretstream_xchacha20poly1305_state()
    bindings.crypto_secretstream_xchacha20poly1305_init_pull(st, stream_header, key)
    i, out, first = len(header), [], True
    while True:
        r = len(f) - i
        if r > BV_CHUNK + BV_ABYTES - 1:
            c, expect = f[i:i + BV_CHUNK + BV_ABYTES], T_MESSAGE
        elif r < BV_ABYTES:
            raise BvReject("corrupt", "missing chunk")
        else:
            c, expect = f[i:], T_FINAL
        try:
            m, tag = bindings.crypto_secretstream_xchacha20poly1305_pull(st, c, header if first else None)
        except Exception:
            raise BvReject("corrupt", "chunk does not authenticate")
        if tag != expect:
            raise BvReject("corrupt", f"tag {tag}, expected {expect}")
        out.append(m)
        i, first = i + len(c), False
        if expect == T_FINAL:
            return b"".join(out)


def bv_parse_payload(p: bytes, version: int = BV_VERSION):
    """Reference for backup-format.md section 6; raises BvReject('malformed')."""
    pos = 0

    def take(lo: int, hi: int) -> bytes:
        nonlocal pos
        if pos + 4 > len(p):
            raise BvReject("malformed", "length prefix past the payload")
        n = struct.unpack(">I", p[pos:pos + 4])[0]
        if not lo <= n <= hi or pos + 4 + n > len(p):
            raise BvReject("malformed", "length out of range")
        x = p[pos + 4:pos + 4 + n]
        pos += 4 + n
        return x

    try:
        meta = strict_decode(take(1, BV_MAX_META))
    except BvReject:
        raise
    except Exception as e:
        raise BvReject("malformed", f"meta CBOR: {e}")
    keys = {"exportedAt", "masterKey", "recordCount", "vaultId"} | ({"blobCount"} if version >= 2 else set())
    if not (isinstance(meta, dict) and set(meta) == keys
            and _bv_uint(meta["exportedAt"]) and _bv_bytes(meta["masterKey"], 32)
            and _bv_uint(meta["recordCount"]) and _bv_bytes(meta["vaultId"], 16)
            and (version < 2 or _bv_uint(meta["blobCount"]))):
        raise BvReject("malformed", "meta")
    records = [take(1, MAX_ENVELOPE) for _ in range(meta["recordCount"])]
    blobs, ids = [], set()
    for _ in range(meta.get("blobCount", 0)):
        b = take(MIN_BLOB, MAX_BLOB)
        if blake2b(b, 32) in ids:
            raise BvReject("malformed", "the same blob twice")
        ids.add(blake2b(b, 32))
        blobs.append(b)
    if pos != len(p):
        raise BvReject("malformed", "bytes after the last record or blob")
    return meta, records, blobs


def bv_read(f: bytes, key: bytes = BV_FILE_KEY):
    m, header = bv_parse_header(f)
    return m, header, bv_parse_payload(bv_read_stream(f, header, m["stream"], key), bv_version(header))


def bv_newer(e: bytes) -> bool:
    """backup-format.md section 7: a record of a newer app, told apart from a corrupt one."""
    try:
        env = strict_decode(e)
    except Exception:
        return False
    if not isinstance(env, dict):
        return False
    v, t = env.get("v"), env.get("t")
    if _bv_uint(v) and v > RECORD_FORMAT_VERSION:
        return True
    return v == RECORD_FORMAT_VERSION and _bv_uint(t) and t not in ENVELOPE_KEYS


def bv_identity(e: bytes):
    """(recordType, recordId) of an envelope that passes crypto-spec section 9.5 steps 1 to 5, else None."""
    try:
        verify(e, VAULT_ID, {}, bytes(32), bytes(32))
    except Reject as r:
        if r.step <= 5:
            return None
    env = strict_decode(e)
    return env["t"], env["id"]


def bv_open_recovery(slot: dict) -> bytes:
    """Reference for backup-format.md section 3: the file key of a recovery keyslot opened with the phrase
    (`inputs.phrase`); raises BvReject('wrong-secret') when it does not open."""
    recovery_kek = kdf(PHRASE_ENTROPY, 1, "bvrphras")
    try:
        if slot["t"] == 1:
            pk, sk = bindings.crypto_box_seed_keypair(kdf(recovery_kek, 2, "bvrckek_"))
            return bindings.crypto_box_seal_open(slot["c"], pk, sk)
        ss = xwing_decaps(slot["kem"], kdf(recovery_kek, 3, "bvrckek_"))
        k = blake2b(layout(label(BV_RECOVERY_LABEL)), 32, key=ss)
        return bindings.crypto_aead_xchacha20poly1305_ietf_decrypt(
            slot["c"], layout(label(BV_RECOVERY_LABEL), slot["kem"]), slot["n"], k)
    except Exception:
        raise BvReject("wrong-secret", "the recovery keyslot does not open with the phrase") from None


def bv_restore(f: bytes, via: str, key: bytes = BV_FILE_KEY):
    """Reference for backup-format.md section 8 steps 6 to 8 after steps 1 to 5; raises BvReject.

    A corrupt-record rejection carries the record it names in `record` (None if it does not decode).
    """
    if via == "phrase":
        if bv_open_recovery(bv_parse_header(f)[0]["keyslots"][0]) != key:
            raise BvReject("wrong-secret", "the recovery keyslot opens another file key")
    m, _, (meta, records, _) = bv_read(f, key)
    if any(bv_newer(e) for e in records):
        raise BvReject("newer-record", "unknown recordFormatVersion or recordType")
    k_vkwrap = kdf(meta["masterKey"], 1, "bvmaster")
    k_version = kdf(meta["masterKey"], 2, "bvmaster")
    ids = [bv_identity(e) for e in records]
    order = [i for i, x in enumerate(ids) if x and x[0] == RT_VAULT_KEY]
    order += [i for i in range(len(records)) if i not in order]
    vault_keys, seen, envelopes = {}, set(), []

    def corrupt(ident, why):
        r = BvReject("corrupt-record", why)
        r.record = ident
        return r

    for i in order:
        e, ident = records[i], ids[i]
        try:
            content = verify(e, meta["vaultId"], vault_keys, k_vkwrap, k_version)
        except Reject as r:
            raise corrupt(ident, str(r))
        if ident in seen:
            raise corrupt(ident, "same record twice")
        seen.add(ident)
        env = strict_decode(e)
        if env["t"] == RT_VAULT_KEY:
            aad = record_aad(RT_VAULT_KEY, env["id"], env["e"], tuple(env["hlc"]), False, vault_id=meta["vaultId"])
            vault_keys[env["e"]] = bindings.crypto_aead_xchacha20poly1305_ietf_decrypt(
                env["ct"]["c"], aad, env["ct"]["n"], k_vkwrap)
        elif env["t"] == RT_RECOVERY_ENVELOPE:
            envelopes.append((env, content))
    if not envelopes:
        raise BvReject("envelope-mismatch", "no Recovery Envelope")
    env, content = envelopes[0]
    if content["phraseId"] != m["phraseId"] or content["phraseCreatedAt"] != m["phraseCreatedAt"]:
        raise BvReject("envelope-mismatch", "phrase of the header")
    if via == "phrase":
        recovery_kek = kdf(PHRASE_ENTROPY, 1, "bvrphras")
        k_envelope = kdf(recovery_kek, 1, "bvrckek_")
        aad = record_aad(RT_RECOVERY_ENVELOPE, env["id"], env["e"], tuple(env["hlc"]), False, vault_id=meta["vaultId"])
        try:
            mk = bindings.crypto_aead_xchacha20poly1305_ietf_decrypt(env["mk"]["c"], aad, env["mk"]["n"], k_envelope)
        except Exception:
            mk = None
        if mk != meta["masterKey"]:
            raise BvReject("master-key-mismatch", "Recovery Envelope Master Key")
        # Step 8: the envelope's keyslot public key is of the keyslot's kind, and the phrase's own.
        if m["keyslots"][0]["t"] == 3:
            kind, pk = "keyslotXWingPublicKey", xwing_keypair(kdf(recovery_kek, 3, "bvrckek_"))
        else:
            kind, pk = "keyslotPublicKey", bindings.crypto_box_seed_keypair(kdf(recovery_kek, 2, "bvrckek_"))[0]
        if content.get(kind) != pk:
            raise BvReject("public-key-mismatch", "Recovery Envelope keyslot public key")
    return meta, records


def backup_vectors(real_records: list, keyslot_pk: bytes, phrase_created_at: int, version: int,
                   xwing_pk: bytes, x25519_records: list | None = None) -> dict:
    """The vectors of one formatVersion: 1 for backup-v1.json, 2 for backup-v2.json, 3 for backup-v3.json
    (section 9). `real_records` hold a Recovery Envelope of the version's own kind: `keyslotPublicKey` in
    versions 1 and 2, `keyslotXWingPublicKey` in version 3, where `x25519_records` hold the envelope made
    before D337."""
    primary = "xwing" if version >= 3 else "x25519"

    def vh(hmap=None, **kw) -> bytes:
        kw.setdefault("version", version)
        return bv_header(hmap, **kw)

    def meta_of(records, blobs=(), **over) -> bytes:
        return bv_meta(records, list(blobs) if version >= 2 else None, **over)

    kek = pwhash.argon2id.kdf(32, normalize_password(BV_EXPORT_PASSWORD), BV_EXPORT_SALT,
                              opslimit=BV_EXPORT_OPS, memlimit=BV_EXPORT_MEM)
    pw_aad = layout(label("bv.bvault.v1.keyslot.password"))
    x25519_slot = {"t": 1, "c": bindings.crypto_box_seal(BV_FILE_KEY, keyslot_pk)}
    kem, ss = xwing_encaps(xwing_pk, os.urandom(64))
    xwing_slot = {"t": 3, "kem": kem,
                  **seal(blake2b(layout(label(BV_RECOVERY_LABEL)), 32, key=ss),
                         layout(label(BV_RECOVERY_LABEL), kem), BV_FILE_KEY, os.urandom(24))}
    assert bv_open_recovery(xwing_slot) == BV_FILE_KEY and bv_open_recovery(x25519_slot) == BV_FILE_KEY
    recovery_slot = xwing_slot if primary == "xwing" else x25519_slot
    password_slot = {"t": 2, "salt": BV_EXPORT_SALT, "ops": BV_EXPORT_OPS, "mem": BV_EXPORT_MEM,
                     **seal(kek, pw_aad, BV_FILE_KEY, nonce(0x30))}
    both = [recovery_slot, password_slot]

    def hmap(slots, stream_header, **over):
        m = {"keyslots": slots, "phraseCreatedAt": phrase_created_at, "phraseId": PHRASE_ID, "stream": stream_header}
        m.update(over)
        return m

    def seal_file(payload: bytes, slots=both, *, tags=None, ad_first=True, ad_later=False, hmap_over=None,
                  parts=None):
        st = bindings.crypto_secretstream_xchacha20poly1305_state()
        sh = bindings.crypto_secretstream_xchacha20poly1305_init_push(st, BV_FILE_KEY)
        header = vh(hmap(slots, sh, **(hmap_over or {})))
        parts = parts or bv_chunks(payload)
        tags = tags or [T_MESSAGE] * (len(parts) - 1) + [T_FINAL]
        body = b""
        for i, (part, tag) in enumerate(zip(parts, tags)):
            ad = header if (i == 0 and ad_first) or (i > 0 and ad_later) else None
            body += bindings.crypto_secretstream_xchacha20poly1305_push(st, part, ad, tag)
        return header, body

    # --- real records of the vectors' vault (crypto-spec.md section 9), for the restore checks ---
    k_vkwrap = kdf(MASTER_KEY, 1, "bvmaster")
    recovery_kek = kdf(PHRASE_ENTROPY, 1, "bvrphras")
    k_envelope = kdf(recovery_kek, 1, "bvrckek_")
    serial = iter(range(1, 1_000_000))

    def bnonce() -> bytes:
        return blake2b(b"bvault vector nonce" + u32(next(serial)), 24)

    def bkey() -> bytes:
        return blake2b(b"bvault vector record key" + u32(next(serial)), 32)

    def bid(i: int) -> bytes:
        return blake2b(b"bvault vector item " + u32(i), 16)

    def item_content(notes=None, fields=None) -> dict:
        content = {"templateId": "login", "templateVersion": 1, "title": "Example"}
        if notes is not None:
            content["notes"] = notes
        if fields is not None:
            content["fields"] = fields
            content["tags"] = []
        return content

    def item_rec(record_id=ITEM_ID, notes=None, hlc=HLC, epoch=KEY_EPOCH, vault_key=VAULT_KEY, version=None,
                 fields=None):
        content = item_content(notes, fields)
        aad = record_aad(RT_ITEM, record_id, epoch, hlc, False)
        rk = bkey()
        env = envelope(RT_ITEM, record_id, epoch, hlc, False,
                       wk=sealed_cbor(seal(vault_key, aad, rk, bnonce())),
                       ct=sealed_cbor(seal(rk, aad, pad(cbor(content)), bnonce())))
        if version is not None:
            env.update(version)
        return cbor(env)

    def version_rec(item_id, fields, hlc=(1_760_000_000_500, 0, DEVICE_ID)):
        """An Item Version of `item_id` (record-content.md), its recordId the versionId of `hlc`."""
        vid = blake2b(layout(item_id, u64(hlc[0]), u32(hlc[1]), hlc[2]), 16, key=kdf(MASTER_KEY, 2, "bvmaster"))
        aad = record_aad(RT_ITEM_VERSION, vid, KEY_EPOCH, hlc, False)
        rk = bkey()
        content = {"item": item_content(fields=fields), "itemId": item_id}
        return cbor(envelope(RT_ITEM_VERSION, vid, KEY_EPOCH, hlc, False,
                             wk=sealed_cbor(seal(VAULT_KEY, aad, rk, bnonce())),
                             ct=sealed_cbor(seal(rk, aad, pad(cbor(content)), bnonce()))))

    def attachment(blob: bytes, size: int) -> dict:
        return {"type": "attachment", "value": {"name": "scan.pdf", "size": size, "mediaType": "application/pdf",
                                                "blobId": blake2b(blob, 32), "key": BLOB_KEY}}

    def env_rec(vault=VAULT_ID, master=MASTER_KEY, env_key=k_envelope, hlc=(1_760_000_000_000, 1, DEVICE_ID),
                keys=None, **md):
        """`keys` replaces the keyslot public key of the envelope's own kind (the version's primary kind)."""
        rid = blake2b(layout(label("bv.v1.recordid.recovery-envelope"), vault), 16)
        aad = record_aad(RT_RECOVERY_ENVELOPE, rid, KEY_EPOCH, hlc, False, vault_id=vault)
        keys = keys or ({"keyslotXWingPublicKey": xwing_pk} if primary == "xwing" else {"keyslotPublicKey": keyslot_pk})
        metadata = {**keys, "phraseCreatedAt": phrase_created_at, "phraseId": PHRASE_ID, **md}
        rk = bkey()
        return cbor(envelope(RT_RECOVERY_ENVELOPE, rid, KEY_EPOCH, hlc, False,
                             mk=sealed_cbor(seal(env_key, aad, master, bnonce())),
                             wk=sealed_cbor(seal(VAULT_KEY, aad, rk, bnonce())),
                             ct=sealed_cbor(seal(rk, aad, pad(cbor(metadata)), bnonce()))))

    def payload_of(records, blobs=()) -> bytes:
        return bv_payload(meta_of(records, blobs), records, blobs)

    small_payload = payload_of(real_records)
    two = real_records + [item_rec(bid(1), notes="x" * 70_000)]
    two_payload = payload_of(two)

    # An exact multiple of 65,536: the padding moves an envelope by 256 bytes at a time, and the CBOR
    # sizes of the HLC fields of small Items move it byte by byte (1, 2, 3, 5 or 9 bytes each).
    def uint_size(n: int) -> int:
        return 1 if n < 24 else 2 if n < 256 else 3 if n < 65536 else 5 if n < 2**32 else 9

    ms_values = [1_760_000_000_000, 1_000_000, 1000, 100, 10]
    ctr_values = [7, 100, 1000, 100_000]
    shifts = {}
    for ms in ms_values:
        for ctr in ctr_values:
            shifts.setdefault(uint_size(ms) - 9 + uint_size(ctr) - 1, (ms, ctr))

    def decompose(d: int, n: int):
        reach = {0: []}
        for _ in range(n):
            step = {}
            for a, path in reach.items():
                for b in shifts:
                    step.setdefault(a + b, path + [b])
            reach = step
        return reach.get(d)

    exact = None
    for n in range(0, 40):
        plain = [item_rec(bid(100 + i)) for i in range(n)]
        base = payload_of(real_records + plain + [item_rec(bid(2), notes="x" * 300)])
        for d in range(-8 * n, 4 * n + 1):
            if (len(base) + d) % 256 or len(base) + d > BV_CHUNK:
                continue
            path = decompose(d, n)
            if path is None:
                continue
            smalls = [item_rec(bid(100 + i), hlc=(*shifts[b], DEVICE_ID)) for i, b in enumerate(path)]
            j = (BV_CHUNK - len(base) - d) // 256
            exact = real_records + smalls + [item_rec(bid(2), notes="x" * (300 + 256 * j))]
            break
        if exact:
            break
    exact_payload = payload_of(exact)
    assert len(exact_payload) == BV_CHUNK and len(two_payload) > BV_CHUNK

    # Version 2: a blob cited by an Item, one cited only by an Item Version, one no record cites, and one
    # of more than one chunk, cited by the Item too (attachments.md section 2).
    blob_item, blob_version, blob_none = blob_seal(bv_filler(3)), blob_seal(bv_filler(5)), blob_seal(bv_filler(7))
    blob_long = blob_seal(bv_filler(BV_CHUNK + 1000))
    blob_records = real_records + [
        item_rec(bid(5), fields=[attachment(blob_item, 3), attachment(blob_long, BV_CHUNK + 1000)]),
        version_rec(bid(5), [attachment(blob_version, 5)]),
    ]
    blobs = [blob_item, blob_version, blob_none, blob_long]
    cited_by = ["item", "itemVersion", None, "item"]

    valid_specs = [
        ("bothKeyslots", "recovery and password keyslots, one final chunk", small_payload, both, real_records, []),
        ("recoveryOnly", "recovery keyslot only", small_payload, [recovery_slot], real_records, []),
        ("twoChunks", "a payload longer than one chunk", two_payload, both, two, []),
        ("exactMultiple", "a payload of exactly 65,536 bytes: an empty final chunk", exact_payload, both, exact, []),
    ]
    if version >= 2:
        valid_specs.append(("blobs", "blobs cited by an Item and by an Item Version, one cited by no record, one of "
                            "more than one chunk", payload_of(blob_records, blobs), both, blob_records, blobs))
    if version >= 3:
        legacy_payload = payload_of(x25519_records)
        valid_specs.append(("x25519Recovery", "a t = 1 recovery keyslot and a Recovery Envelope made before D337, "
                            "holding keyslotPublicKey", legacy_payload, [x25519_slot, password_slot], x25519_records,
                            []))
    files, valid = {}, []
    for name, case, payload, slots, records, file_blobs in valid_specs:
        header, body = seal_file(payload, slots)
        f = header + body
        files[name] = (header, body)
        m, hb, (meta, got, got_blobs) = bv_read(f)
        assert got == records and got_blobs == file_blobs and meta["masterKey"] == MASTER_KEY
        bv_restore(f, "phrase")
        bv_restore(f, "password")
        entry = {
            "name": name, "case": case, "file": b64(f), "headerLength": len(hb),
            "header": {"phraseId": h(PHRASE_ID), "phraseCreatedAt": phrase_created_at, "stream": h(m["stream"]),
                       "keyslots": [{k: (h(x) if isinstance(x, bytes) else x) for k, x in s.items()} for s in slots]},
            "meta": {"vaultId": h(VAULT_ID), "masterKey": h(MASTER_KEY), "recordCount": len(records),
                     "exportedAt": BV_EXPORTED_AT},
            "records": [{"length": len(e), "blake2b512": bv_hash(e)} for e in records],
            "payloadLength": len(payload), "chunks": len(bv_chunks(payload)),
        }
        if version >= 2:
            entry["meta"]["blobCount"] = len(file_blobs)
            entry["blobs"] = [{"length": len(b), "blobId": h(blake2b(b, 32)),
                               "citedBy": cited_by[blobs.index(b)] if b in blobs else None} for b in file_blobs]
        valid.append(entry)

    # --- rejected before any key: sections 2, 3 and 7 ---
    sh0 = bytes(24)
    good = hmap(both, sh0)
    tail = bytes(40)

    def with_slots(*slots):
        return vh(hmap(list(slots), sh0)) + tail

    def slot(base, **over):
        s = {**base, **over}
        return {k: x for k, x in s.items() if x is not None}

    reject_header = [
        ("not-a-backup", "empty file", b""),
        ("not-a-backup", "magic with one byte changed", b"\x89BVAULT\r" + vh(good)[8:] + tail),
        ("not-a-backup", "a plaintext JSON export", b'{"version":1,"items":[]}'),
        ("not-a-backup", "formatVersion 0", vh(good, version=0) + tail),
        ("not-a-backup", "wrong magic with formatVersion 2", b"BVAULT\x00\x00" + u16(2) + tail),
        ("newer-version", "formatVersion 4", vh(good, version=4) + tail),
        ("newer-version", "formatVersion 4 with an unreadable header", BV_MAGIC + u16(4) + b"\xff" * 20),
        ("malformed", "file ends inside formatVersion", BV_MAGIC + b"\x00"),
        ("malformed", "file ends inside headerLength", BV_MAGIC + u16(version) + b"\x00\x00"),
        ("malformed", "headerLength 0", vh(raw=b"") + tail),
        ("malformed", "headerLength 4,097", vh(raw=cbor({"x": bytes(4091)})) + tail),
        ("malformed", "headerLength past the end of the file", vh(good, length=len(cbor(good)) + 1000) + tail),
        ("malformed", "header is not a map", vh(raw=cbor([1, 2])) + tail),
        ("malformed", "header CBOR with a non-shortest length",
         vh(raw=cbor(good).replace(cbor("phraseId") + cbor(PHRASE_ID),
                                          cbor("phraseId") + b"\x58\x10" + PHRASE_ID)) + tail),
        ("malformed", "unknown header key", vh({**good, "note": "x"}) + tail),
        ("malformed", "header without phraseId", vh({k: x for k, x in good.items() if k != "phraseId"}) + tail),
        ("malformed", "phraseId of 15 bytes", vh({**good, "phraseId": PHRASE_ID[:15]}) + tail),
        ("malformed", "stream header of 23 bytes", vh({**good, "stream": bytes(23)}) + tail),
        ("malformed", "phraseCreatedAt as text", vh({**good, "phraseCreatedAt": "2025"}) + tail),
        ("malformed", "phraseCreatedAt above 2^53 - 1", vh({**good, "phraseCreatedAt": 2**53}) + tail),
        ("malformed", "no keyslot", with_slots()),
        ("malformed", "three keyslots", with_slots(recovery_slot, password_slot, password_slot)),
        ("malformed", "password keyslot first", with_slots(password_slot, recovery_slot)),
        ("malformed", "password keyslot alone", with_slots(password_slot)),
        ("malformed", "two recovery keyslots", with_slots(recovery_slot, recovery_slot)),
        ("malformed", "keyslot type 3", with_slots(recovery_slot, slot(password_slot, t=3))),
        ("malformed", "recovery keyslot of 79 bytes", with_slots(slot(x25519_slot, c=x25519_slot["c"][:79]))),
        ("malformed", "recovery keyslot with an extra key", with_slots(slot(x25519_slot, n=bytes(24)))),
        ("malformed", "password keyslot salt of 15 bytes", with_slots(recovery_slot, slot(password_slot, salt=bytes(15)))),
        ("malformed", "password keyslot nonce of 23 bytes", with_slots(recovery_slot, slot(password_slot, n=bytes(23)))),
        ("malformed", "password keyslot wrap of 47 bytes",
         with_slots(recovery_slot, slot(password_slot, c=password_slot["c"][:47]))),
        ("malformed", "password keyslot without ops", with_slots(recovery_slot, slot(password_slot, ops=None))),
        ("malformed", "password keyslot mem as text", with_slots(recovery_slot, slot(password_slot, mem="64"))),
        ("malformed", "keyslot type true", with_slots(slot(recovery_slot, t=True))),
    ]
    if version < 3:
        reject_header.append(("malformed", f"t = 3 keyslot in a version-{version} file", with_slots(xwing_slot)))
    else:
        reject_header += [
            ("malformed", "two recovery keyslots, t = 3 then t = 1", with_slots(xwing_slot, x25519_slot)),
            ("malformed", "a t = 3 keyslot with a kem of 1,119 bytes", with_slots(slot(xwing_slot, kem=kem[:-1]))),
            ("malformed", "a t = 3 keyslot with an extra key", with_slots(slot(xwing_slot, salt=bytes(16)))),
            ("malformed", "a t = 3 keyslot without n", with_slots(slot(xwing_slot, n=None))),
        ]
    rh = []
    for reason, case, f in reject_header:
        try:
            bv_parse_header(f)
            raise AssertionError(f"accepted: {case}")
        except BvReject as r:
            assert r.reason == reason, f"{case}: {r}"
        rh.append({"case": case, "reason": reason, "file": b64(f)})

    # --- rejected once the file key is known: sections 5 and 6 ---
    small_h, small_b = files["bothKeyslots"]
    two_h, two_b = files["twoChunks"]
    small = small_h + small_b
    changed_date = vh(strict_decode(small_h[14:]) | {"phraseCreatedAt": phrase_created_at + 1})
    assert len(changed_date) == len(small_h)
    slot_byte = small_h.index(recovery_slot["c"]) + 10
    sealed_header = strict_decode(small_h[14:])

    def header_edit(**over) -> bytes:
        """The header of `bothKeyslots` edited after sealing, its stream left as it was (N-13)."""
        rec, pw = sealed_header["keyslots"]
        slots = [rec] if over.get("drop") else [rec, {**pw, **{k: x for k, x in over.items() if k != "drop"}}]
        return vh(sealed_header | {"keyslots": slots}) + small_b

    def edit(base: str, *, keep=None, append=b"", flip=None) -> dict:
        """A rejected file given as an edit of a valid one, so large files are not repeated."""
        e = {"base": base}
        if keep is not None:
            e["keep"] = keep
        if append:
            e["append"] = h(append)
        if flip is not None:
            e["flip"] = flip
        return e

    def apply(e: dict) -> bytes:
        f = bytearray(b"".join(files[e["base"]]))
        if "flip" in e:
            f[e["flip"]] ^= 1
        if "keep" in e:
            f = f[:e["keep"]]
        return bytes(f) + bytes.fromhex(e.get("append", ""))

    def payload_file(payload: bytes, **kw) -> bytes:
        header, body = seal_file(payload, **kw)
        return header + body

    meta = meta_of(real_records)
    rr = real_records
    reject_stream = [
        ("corrupt", "phraseCreatedAt changed after sealing", changed_date + small_b),
        ("corrupt", "one byte of the recovery keyslot changed", edit("bothKeyslots", flip=slot_byte)),
        ("corrupt", "password keyslot removed after sealing", header_edit(drop=True)),
        ("corrupt", "password keyslot ops changed within the range after sealing", header_edit(ops=BV_EXPORT_OPS + 1)),
        ("corrupt", "password keyslot mem changed within the range after sealing", header_edit(mem=2 * BV_EXPORT_MEM)),
        ("corrupt", "no chunk after the header", edit("bothKeyslots", keep=len(small_h))),
        ("corrupt", "16 bytes after the header", edit("bothKeyslots", keep=len(small_h) + 16)),
        ("corrupt", "final chunk missing its last byte", edit("bothKeyslots", keep=len(small) - 1)),
        ("corrupt", "a byte after the final chunk", edit("bothKeyslots", append=b"\x00")),
        ("corrupt", "17 bytes after the final chunk", edit("twoChunks", append=bytes(17))),
        ("corrupt", "final chunk dropped: ends after a full chunk",
         edit("twoChunks", keep=len(two_h) + BV_CHUNK + BV_ABYTES)),
        ("corrupt", "first chunk tagged final, then another chunk",
         payload_file(two_payload, tags=[T_FINAL, T_FINAL])),
        ("corrupt", "last chunk tagged message", payload_file(small_payload, tags=[T_MESSAGE])),
        ("corrupt", "only chunk tagged push", payload_file(small_payload, tags=[T_PUSH])),
        # The final chunk holds at most 65,535 bytes of plaintext: a longer one is a second encoding
        # of the same payload (section 5, review B-01).
        ("corrupt", "one final chunk of 65,536 bytes of plaintext",
         payload_file(bv_filler(BV_CHUNK), parts=[bv_filler(BV_CHUNK)], tags=[T_FINAL])),
        ("corrupt", "one final chunk of 65,537 bytes of plaintext",
         payload_file(bv_filler(BV_CHUNK + 1), parts=[bv_filler(BV_CHUNK + 1)], tags=[T_FINAL])),
        ("corrupt", "one final chunk of 65,552 bytes of plaintext",
         payload_file(bv_filler(BV_CHUNK + 16), parts=[bv_filler(BV_CHUNK + 16)], tags=[T_FINAL])),
        ("corrupt", "a full chunk, then a final chunk of 65,536 bytes of plaintext",
         payload_file(bv_filler(2 * BV_CHUNK), parts=[bv_filler(BV_CHUNK), bv_filler(BV_CHUNK)])),
        ("corrupt", "a full chunk, then a final chunk of 65,537 bytes of plaintext",
         payload_file(bv_filler(2 * BV_CHUNK + 1), parts=[bv_filler(BV_CHUNK), bv_filler(BV_CHUNK + 1)])),
        ("corrupt", "only chunk tagged rekey", payload_file(small_payload, tags=[T_REKEY])),
        ("corrupt", "first chunk tagged push", payload_file(two_payload, tags=[T_PUSH, T_FINAL])),
        ("corrupt", "first chunk without the header as additional data", payload_file(small_payload, ad_first=False)),
        ("corrupt", "header as additional data of the second chunk too", payload_file(two_payload, ad_later=True)),
        ("malformed", "meta with an unknown key", payload_file(bv_payload(meta_of(rr, note="x"), rr))),
        ("malformed", "meta without exportedAt", payload_file(bv_payload(meta_of(rr, exportedAt=None), rr))),
        ("malformed", "meta masterKey of 31 bytes", payload_file(bv_payload(meta_of(rr, masterKey=MASTER_KEY[:31]), rr))),
        ("malformed", "meta vaultId of 15 bytes", payload_file(bv_payload(meta_of(rr, vaultId=VAULT_ID[:15]), rr))),
        ("malformed", "meta recordCount negative", payload_file(bv_payload(meta_of(rr, recordCount=-1), rr))),
        ("malformed", "meta exportedAt above 2^53 - 1", payload_file(bv_payload(meta_of(rr, exportedAt=2**53), rr))),
        ("malformed", "meta is an array", payload_file(bv_payload(cbor([1]), rr))),
        ("malformed", "meta CBOR with trailing bytes", payload_file(bv_payload(meta + b"\x00", rr))),
        ("malformed", "meta length 0", payload_file(u32(0) + b"".join(u32(len(e)) + e for e in rr))),
        ("malformed", "meta length 257", payload_file(u32(257) + bytes(257) + b"".join(u32(len(e)) + e for e in rr))),
        ("malformed", "payload of 2 bytes", payload_file(b"\x00\x01")),
        ("malformed", "recordCount one too high", payload_file(bv_payload(meta_of(rr, recordCount=len(rr) + 1), rr))),
        ("malformed", "recordCount one too low", payload_file(bv_payload(meta_of(rr, recordCount=len(rr) - 1), rr))),
        ("malformed", "a byte after the last record", payload_file(small_payload + b"\x00")),
        ("malformed", "record of length 0", payload_file(bv_payload(meta_of(rr + [b""]), rr + [b""]))),
        ("malformed", "record length past the payload", payload_file(small_payload[:-1])),
        ("malformed", "record length prefix above the largest envelope",
         payload_file(bv_payload(meta_of(rr), rr[:2]) + u32(MAX_ENVELOPE + 1) + rr[2])),
    ]
    if version == 1:
        reject_stream.append(("malformed", "blobCount in a version-1 meta",
                              payload_file(bv_payload(bv_meta(rr, []), rr))))
    else:
        two_blobs = [blob_item, blob_long]
        reject_stream += [
            ("malformed", "meta without blobCount", payload_file(bv_payload(bv_meta(rr), rr))),
            ("malformed", "meta blobCount negative", payload_file(bv_payload(meta_of(rr, blobCount=-1), rr))),
            ("malformed", "blobCount one too high",
             payload_file(bv_payload(meta_of(rr, two_blobs, blobCount=3), rr, two_blobs))),
            ("malformed", "blobCount one too low",
             payload_file(bv_payload(meta_of(rr, two_blobs, blobCount=1), rr, two_blobs))),
            ("malformed", "a blob of 41 bytes", payload_file(bv_payload(meta_of(rr, [bytes(41)]), rr, [bytes(41)]))),
            ("malformed", "a blob length prefix of 10,488,522",
             payload_file(bv_payload(meta_of(rr, [blob_item]), rr) + u32(MAX_BLOB + 1) + blob_item)),
            ("malformed", "the same blob twice",
             payload_file(bv_payload(meta_of(rr, [blob_item] * 2), rr, [blob_item] * 2))),
            ("malformed", "a byte after the last blob",
             payload_file(bv_payload(meta_of(rr, two_blobs), rr, two_blobs) + b"\x00")),
            ("malformed", "blob length past the payload",
             payload_file(bv_payload(meta_of(rr, two_blobs), rr, two_blobs)[:-1])),
        ]
    rs = []
    for reason, case, f in reject_stream:
        try:
            bv_read(apply(f) if isinstance(f, dict) else f)
            raise AssertionError(f"accepted: {case}")
        except BvReject as r:
            assert r.reason == reason, f"{case}: {r}"
        rs.append({"case": case, "reason": reason, **({"edit": f} if isinstance(f, dict) else {"file": b64(f)})})
    # --- version 3: a recovery keyslot that parses but does not open with the phrase (section 3) ---
    rrk = []
    if version >= 3:
        sealed_rec = sealed_header["keyslots"][0]
        assert sealed_rec["t"] == 3

        def flipped(key: str) -> bytes:
            x = bytearray(sealed_rec[key])
            x[0] ^= 1
            return vh(sealed_header | {"keyslots": [{**sealed_rec, key: bytes(x)}, *sealed_header["keyslots"][1:]]}) + small_b

        def low_order_kem(x25519: bytes) -> bytes:
            # The X25519 part of kem, its last 32 bytes, a low-order point: libsodium refuses it at
            # decapsulation instead of returning a secret (crypto-spec.md section 2).
            kem = sealed_rec["kem"][:MLKEM_CT] + x25519
            assert len(kem) == XWING_CT
            return vh(sealed_header | {"keyslots": [{**sealed_rec, "kem": kem}, *sealed_header["keyslots"][1:]]}) + small_b

        for case, f in (("one byte of the recovery keyslot kem changed", flipped("kem")),
                        ("one byte of the recovery keyslot c changed", flipped("c")),
                        ("the X25519 part of the recovery keyslot kem all zero", low_order_kem(bytes(32))),
                        ("the X25519 part of the recovery keyslot kem the point 1",
                         low_order_kem(b"\x01" + bytes(31)))):
            _, hb = bv_parse_header(f)
            assert len(hb) == len(small_h)
            for via in ("phrase", "password"):  # the phrase fails at the keyslot, the file key at the header
                try:
                    bv_restore(f, via)
                    raise AssertionError(f"accepted: {case} ({via})")
                except BvReject as r:
                    assert r.reason == ("wrong-secret" if via == "phrase" else "corrupt"), f"{case} ({via}): {r}"
            rrk.append({"case": case, "reason": "wrong-secret", "file": b64(f)})

    # --- password keyslot parameters, checked before Argon2id (section 4, D78) ---
    def params_accepted(slot) -> bool:
        return 64 * 1024 * 1024 <= slot["mem"] <= 256 * 1024 * 1024 and 2 <= slot["ops"] <= 64

    assert params_accepted(password_slot)
    out_of_range = [
        ("memlimit below 64 MiB", {"mem": 64 * 1024 * 1024 - 1}),
        ("memlimit above 256 MiB", {"mem": 256 * 1024 * 1024 + 1}),
        ("memlimit of 1 GiB", {"mem": 1024 * 1024 * 1024}),
        ("opslimit 1", {"ops": 1}),
        ("opslimit 65", {"ops": 65}),
        ("opslimit 2^32", {"ops": 2**32}),
    ]
    rp = []
    for case, over in out_of_range:
        f = with_slots(recovery_slot, slot(password_slot, **over))
        bv_parse_header(f)  # structurally valid: only the password keyslot is refused
        assert not params_accepted({**password_slot, **over})
        rp.append({"case": case, "reason": "malformed", "file": b64(f)})

    # --- rejected by the restore checks: section 8 steps 6 to 8 ---
    vk_rec, rec_rec, it_rec = real_records
    other_vault = seq(0xB0, 16)
    other_entropy = seq(0x70, 32)
    other_kek = kdf(other_entropy, 1, "bvrphras")
    other_pk = bindings.crypto_box_seed_keypair(kdf(other_kek, 2, "bvrckek_"))[0]
    other_xwing_pk = xwing_keypair(kdf(other_kek, 3, "bvrckek_"))
    env_id = blake2b(layout(label("bv.v1.recordid.recovery-envelope"), VAULT_ID), 16)
    vk_id = strict_decode(vk_rec)["id"]
    tampered = bytearray(it_rec)
    tampered[-1] ^= 1
    garbage = b"\xff\x00\x01"

    def restore_file(records, *, hmap_over=None, slots=None, **meta_over) -> bytes:
        header, body = seal_file(bv_payload(meta_of(records, **meta_over), records), slots or both,
                                 hmap_over=hmap_over)
        return header + body

    reject_restore = [
        (6, "newer-record", "a record with recordFormatVersion 2",
         [vk_rec, rec_rec, item_rec(bid(3), version={"v": 2})], {}, None),
        (6, "newer-record", "a record with an unknown recordType",
         [vk_rec, rec_rec, item_rec(bid(3), version={"t": 7})], {}, None),
        (6, "newer-record", "a newer record after a corrupt one",
         [vk_rec, rec_rec, bytes(tampered), item_rec(bid(3), version={"v": 2})], {}, None),
        (6, "corrupt-record", "an Item whose ct does not authenticate",
         [vk_rec, rec_rec, bytes(tampered)], {}, (RT_ITEM, ITEM_ID)),
        (6, "corrupt-record", "an Item of an epoch without its Vault Key",
         [vk_rec, rec_rec, item_rec(bid(4), epoch=2)], {}, (RT_ITEM, bid(4))),
        (6, "corrupt-record", "the same Item twice",
         [vk_rec, rec_rec, it_rec, it_rec], {}, (RT_ITEM, ITEM_ID)),
        (6, "corrupt-record", "a second Recovery Envelope",
         [vk_rec, rec_rec, env_rec(hlc=(1_760_000_000_000, 2, DEVICE_ID)), it_rec], {},
         (RT_RECOVERY_ENVELOPE, env_id)),
        (6, "corrupt-record", "a Recovery Envelope of another vaultId",
         [vk_rec, env_rec(vault=other_vault), it_rec], {},
         (RT_RECOVERY_ENVELOPE, blake2b(layout(label("bv.v1.recordid.recovery-envelope"), other_vault), 16))),
        (6, "corrupt-record", "a meta masterKey that opens no Vault Key",
         real_records, {"masterKey": seq(0x01, 32)}, (RT_VAULT_KEY, vk_id)),
        (6, "corrupt-record", "a record that does not decode", [vk_rec, rec_rec, garbage], {}, "none"),
        (7, "envelope-mismatch", "no Recovery Envelope", [vk_rec, it_rec], {}, None),
        (7, "envelope-mismatch", "a header phraseId different from the envelope's",
         real_records, {"hmap_over": {"phraseId": seq(0xD0, 16)}}, None),
        (7, "envelope-mismatch", "a header phraseCreatedAt different from the envelope's",
         real_records, {"hmap_over": {"phraseCreatedAt": phrase_created_at + 1}}, None),
        (8, "master-key-mismatch", "a Recovery Envelope whose mk holds another Master Key",
         [vk_rec, env_rec(master=seq(0x01, 32)), it_rec], {}, None),
        (8, "master-key-mismatch", "a Recovery Envelope whose mk is sealed under another phrase",
         [vk_rec, env_rec(env_key=kdf(other_kek, 1, "bvrckek_")), it_rec], {}, None),
    ]
    if primary == "x25519":
        reject_restore.append((8, "public-key-mismatch", "a Recovery Envelope whose keyslotPublicKey is not the phrase's",
                               [vk_rec, env_rec(keys={"keyslotPublicKey": other_pk}), it_rec], {}, None))
    else:
        reject_restore += [
            (8, "public-key-mismatch", "a Recovery Envelope whose keyslotXWingPublicKey is not the phrase's",
             [vk_rec, env_rec(keys={"keyslotXWingPublicKey": other_xwing_pk}), it_rec], {}, None),
            (8, "public-key-mismatch", "a t = 3 keyslot and a Recovery Envelope holding the phrase's keyslotPublicKey",
             [vk_rec, env_rec(keys={"keyslotPublicKey": keyslot_pk}), it_rec], {}, None),
            (8, "public-key-mismatch",
             "a t = 1 keyslot and a Recovery Envelope holding the phrase's keyslotXWingPublicKey",
             [vk_rec, env_rec(keys={"keyslotXWingPublicKey": xwing_pk}), it_rec],
             {"slots": [x25519_slot, password_slot]}, None),
        ]
    rr_out = []
    for step, reason, case, records, over, record in reject_restore:
        f = restore_file(records, **over)
        phrase_only = step == 8
        for via in ("phrase", "password"):
            try:
                bv_restore(f, via)
                assert phrase_only and via == "password", f"accepted: {case} ({via})"
            except BvReject as r:
                assert r.reason == reason, f"{case} ({via}): {r}"
                if reason == "corrupt-record":
                    assert r.record == (None if record == "none" else record), f"{case}: {r.record}"
        entry = {"case": case, "step": step, "reason": reason, "file": b64(f)}
        if phrase_only:
            entry["phraseOnly"] = True
        if reason == "corrupt-record":
            entry["record"] = None if record == "none" else {"recordType": record[0], "recordIdPrefix": h(record[1][:4])}
        rr_out.append(entry)

    # the largest record, and in version 2 the largest blob, are accepted
    largest = [bv_filler(MAX_ENVELOPE)]
    bv_read(payload_file(bv_payload(meta_of(largest), largest)))
    if version >= 2:
        big = [blob_seal(bytes(BLOB_MAX_SIZE))]
        assert len(big[0]) == MAX_BLOB
        bv_read(payload_file(bv_payload(meta_of(rr, big), rr, big)))

    return {
        "constants": {
            "magic": h(BV_MAGIC), "formatVersion": version, "maxHeaderLength": BV_MAX_HEADER,
            "chunkLength": BV_CHUNK, "maxMetaLength": BV_MAX_META, "maxRecordLength": MAX_ENVELOPE,
            **({"minBlobLength": MIN_BLOB, "maxBlobLength": MAX_BLOB} if version >= 2 else {}),
            "export": {"memlimit": BV_EXPORT_MEM, "opslimit": BV_EXPORT_OPS},
            "passwordKeyslotAad": h(pw_aad),
        },
        "inputs": {
            "fileKey": h(BV_FILE_KEY), "exportPassword": BV_EXPORT_PASSWORD, "passwordKek": h(kek),
            "keyslotPublicKey": h(keyslot_pk), **({"keyslotXWingPublicKey": h(xwing_pk)} if version >= 3 else {}),
            "phraseEntropy": h(PHRASE_ENTROPY),
            "phrase": Mnemonic("english").to_mnemonic(PHRASE_ENTROPY),
        },
        "valid": valid,
        "rejectHeader": rh,
        "rejectStream": rs,
        **({"rejectRecoveryKeyslot": rrk} if version >= 3 else {}),
        "rejectPasswordKeyslot": rp,
        "rejectRestore": rr_out,
    }


# --- pairing-protocol.md section 3: pairing payload and base45 ----------------------------------

B45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"


def b45encode(data: bytes) -> str:
    out = []
    for i in range(0, len(data), 2):
        chunk = data[i:i + 2]
        if len(chunk) == 2:
            n = chunk[0] * 256 + chunk[1]
            c, n = n % 45, n // 45
            d, e = n % 45, n // 45
            out += [B45[c], B45[d], B45[e]]
        else:
            out += [B45[chunk[0] % 45], B45[chunk[0] // 45]]
    return "".join(out)


def b45decode(text: str) -> bytes:
    """RFC 9285, strict: an unknown character, a length of 3k + 1 or a group above its range fails."""
    values = [B45.index(ch) for ch in text]  # ValueError on an unknown character
    if len(values) % 3 == 1:
        raise ValueError("base45 length")
    out = bytearray()
    for i in range(0, len(values), 3):
        g = values[i:i + 3]
        if len(g) == 3:
            n = g[0] + g[1] * 45 + g[2] * 2025
            if n > 0xFFFF:
                raise ValueError("base45 triplet")
            out += n.to_bytes(2, "big")
        else:
            n = g[0] + g[1] * 45
            if n > 0xFF:
                raise ValueError("base45 pair")
            out.append(n)
    return bytes(out)


SETUPS = ["actpass", "active", "passive"]
KINDS = {"host-ipv4": 4, "host-ipv6": 16, "host-mdns": 16, "srflx-ipv4": 4, "srflx-ipv6": 16}
ICE_CHARS = set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/")


class PayloadReject(Exception):
    def __init__(self, reason: str, detail: str):
        super().__init__(f"{reason}: {detail}")
        self.reason = reason


def encode_payload(p: dict) -> bytes:
    """Encodes without checking, so the negative vectors can break one rule at a time."""
    flags = (0 if p["role"] == "initiator" else 1) | (p["setupBits"] << 1) | (8 if p["holdsVault"] else 0)
    flags |= p.get("reservedBits", 0)
    out = bytearray([p.get("version", PAYLOAD_VERSION), flags])
    out += p["sessionId"] + p["fingerprint"]
    for s in (p["ufrag"], p["pwd"]):
        out += u8(len(s)) + s.encode("ascii")
    out += u8(len(p["candidates"]))
    for c in p["candidates"]:
        out += u8(c["kindByte"]) + c["address"] + u16(c["port"])
    for name in ("formatVersions", "recordTypes"):
        out += u8(len(p[name])) + b"".join(u16(x) for x in p[name])
    for name in ("commitment", "secret"):
        if p[name] is not None:
            out += p[name]
    return bytes(out) + p.get("trailing", b"")


def decode_payload(b: bytes, expect_role: str, expect_session: bytes | None) -> dict:
    """Reference decoder of section 3.3: version, then structure, then role, then session."""
    if len(b) == 0:
        raise PayloadReject("malformed", "empty")
    if b[0] != PAYLOAD_VERSION:
        raise PayloadReject("version", f"version {b[0]}")
    i = 1

    def take(n: int) -> bytes:
        nonlocal i
        if i + n > len(b):
            raise PayloadReject("malformed", "truncated")
        out = b[i:i + n]
        i += n
        return out

    def byte() -> int:
        return take(1)[0]

    def ice(lo: int) -> str:
        s = take(byte())
        if len(s) < lo or any(chr(x) not in ICE_CHARS for x in s):
            raise PayloadReject("malformed", "ICE credential")
        return s.decode("ascii")

    def ascending() -> list:
        n = byte()
        if n == 0:
            raise PayloadReject("malformed", "empty list")
        xs = [int.from_bytes(take(2), "big") for _ in range(n)]
        if any(a >= b for a, b in zip(xs, xs[1:])):
            raise PayloadReject("malformed", "not strictly ascending")
        return xs

    flags = byte()
    if flags & 0xF0:
        raise PayloadReject("malformed", "reserved flag bit")
    role = "responder" if flags & 1 else "initiator"
    setup_bits = (flags >> 1) & 3
    if setup_bits == 3:
        raise PayloadReject("malformed", "setup 3")
    setup = SETUPS[setup_bits]
    if (role == "initiator") != (setup == "actpass"):
        raise PayloadReject("malformed", "setup does not match the role")
    session_id, fingerprint = take(16), take(32)
    ufrag, pwd = ice(4), ice(22)
    n = byte()
    if not 1 <= n <= 8:
        raise PayloadReject("malformed", "candidate count")
    candidates = []
    kinds = list(KINDS)
    for _ in range(n):
        k = byte()
        if k >= len(kinds):
            raise PayloadReject("malformed", "candidate kind")
        address = take(KINDS[kinds[k]])
        port = int.from_bytes(take(2), "big")
        if port == 0:
            raise PayloadReject("malformed", "port 0")
        candidates.append({"kind": kinds[k], "address": h(address), "port": port})
    format_versions, record_types = ascending(), ascending()
    commitment = take(32) if role == "initiator" else None
    secret = take(32) if role == "initiator" else None
    if i != len(b):
        raise PayloadReject("malformed", "trailing bytes")
    if role != expect_role:
        raise PayloadReject("wrong-role", role)
    if expect_session is not None and session_id != expect_session:
        raise PayloadReject("wrong-session", "sessionId")
    return {
        "role": role, "setup": setup, "holdsVault": bool(flags & 8), "sessionId": h(session_id),
        "fingerprint": h(fingerprint), "ufrag": ufrag, "pwd": pwd, "candidates": candidates,
        "formatVersions": format_versions, "recordTypes": record_types,
        "commitment": h(commitment) if commitment is not None else None,
        "secret": h(secret) if secret is not None else None,
    }


def pairing_vectors() -> dict:
    session = seq(0x40, 16)
    def cand(kind: str, address: bytes, port: int) -> dict:
        return {"kind": kind, "kindByte": list(KINDS).index(kind), "address": address, "port": port}
    offer = {
        "role": "initiator", "setupBits": 0, "holdsVault": True, "sessionId": session,
        "fingerprint": seq(0x80, 32), "ufrag": "Lh7R", "pwd": "aB3+/cD4eF5gH6iJ7kL8mN9o",
        "candidates": [
            cand("srflx-ipv4", bytes([203, 0, 113, 7]), 61000),
            cand("srflx-ipv6", bytes.fromhex("20010db8000100000000000000020003"), 3478),
            cand("host-ipv4", bytes([192, 168, 1, 20]), 54321),
            cand("host-ipv6", bytes.fromhex("20010db8000000000000000000000001"), 50000),
            cand("host-mdns", bytes.fromhex("0f1e2d3c4b5a69788796a5b4c3d2e1f0"), 1),
            cand("host-ipv4", bytes([10, 0, 0, 2]), 65535),
        ],
        "formatVersions": [1], "recordTypes": [1, 2, 3, 4, 5, 6],
        # Opaque here: the commitment's derivation is tested with the SAS (section 6), the secret's
        # use with the psk (section 5).
        "commitment": seq(0xC0, 32), "secret": seq(0xE0, 32),
    }
    answer = {
        "role": "responder", "setupBits": 2, "holdsVault": False, "sessionId": session,
        "fingerprint": seq(0xA0, 32), "ufrag": "1a2b3c4d", "pwd": "0123456789abcdef0123456789abcdef",
        "candidates": [cand("host-ipv4", bytes([192, 168, 1, 30]), 50123)],
        "formatVersions": [1], "recordTypes": [1, 2, 3, 4, 5, 6], "commitment": None, "secret": None,
    }
    answer_active = {**answer, "setupBits": 1, "holdsVault": True,
                     "ufrag": "A" * 255, "pwd": "/" * 255,
                     "candidates": [cand("host-ipv4", bytes([192, 168, 1, i]), 1000 + i) for i in range(8)],
                     "formatVersions": list(range(1, 256)), "recordTypes": [0, 65535]}
    expect_i = {"role": "initiator"}
    expect_r = {"role": "responder", "sessionId": h(session)}

    def check(b: bytes, expect: dict) -> dict:
        es = bytes.fromhex(expect["sessionId"]) if "sessionId" in expect else None
        return decode_payload(b, expect["role"], es)

    valid = []
    for case, p, expect in (
        ("initiator holding a vault, every candidate kind", offer, expect_i),
        ("responder, setup passive, no vault: the text holds a space", answer, expect_r),
        ("responder, setup active, longest credentials, 8 candidates, 255 format versions", answer_active, expect_r),
    ):
        b = encode_payload(p)
        text = b45encode(b)
        assert b45decode(text) == b
        valid.append({"case": case, "expect": expect, "payload": check(b, expect), "bytes": h(b), "text": text})
    assert " " in valid[1]["text"].strip()

    neg = []
    def add(reason: str, case: str, p: dict | bytes, expect: dict) -> None:
        b = p if isinstance(p, bytes) else encode_payload(p)
        try:
            check(b, expect)
        except PayloadReject as r:
            assert r.reason == reason, f"{case}: {r}"
            neg.append({"case": case, "reason": reason, "expect": expect, "bytes": h(b)})
            return
        raise AssertionError(f"accepted: {case}")

    first = offer["candidates"][2]
    add("malformed", "empty", b"", expect_i)
    add("version", "version 0", {**offer, "version": 0}, expect_i)
    add("version", "version 1", {**offer, "version": 1}, expect_i)
    add("version", "version 2", {**offer, "version": 2}, expect_i)
    add("version", "version 4", {**offer, "version": 4}, expect_i)
    add("malformed", "reserved flag bit 4", {**offer, "reservedBits": 0x10}, expect_i)
    add("malformed", "reserved flag bit 7", {**offer, "reservedBits": 0x80}, expect_i)
    add("malformed", "setup 3", {**answer, "setupBits": 3}, expect_r)
    add("malformed", "initiator with setup active", {**offer, "setupBits": 1}, expect_i)
    add("malformed", "responder with setup actpass", {**answer, "setupBits": 0}, expect_r)
    add("malformed", "ufrag of 3 characters", {**offer, "ufrag": "Lh7"}, expect_i)
    add("malformed", "ufrag with a character outside the ICE set", {**offer, "ufrag": "Lh7-"}, expect_i)
    add("malformed", "pwd of 21 characters", {**offer, "pwd": offer["pwd"][:21]}, expect_i)
    add("malformed", "pwd with a space", {**offer, "pwd": "aB3+/cD4eF5gH6iJ7kL8m o"}, expect_i)
    add("malformed", "no candidate", {**offer, "candidates": []}, expect_i)
    add("malformed", "9 candidates", {**offer, "candidates": [first] * 9}, expect_i)
    add("malformed", "candidate kind 5", {**offer, "candidates": [{**first, "kindByte": 5}]}, expect_i)
    add("malformed", "port 0", {**offer, "candidates": [{**first, "port": 0}]}, expect_i)
    add("malformed", "no format version", {**offer, "formatVersions": []}, expect_i)
    add("malformed", "format versions not ascending", {**offer, "formatVersions": [2, 1]}, expect_i)
    add("malformed", "format versions repeated", {**offer, "formatVersions": [1, 1]}, expect_i)
    add("malformed", "no record type", {**offer, "recordTypes": []}, expect_i)
    add("malformed", "record types not ascending", {**offer, "recordTypes": [1, 3, 2]}, expect_i)
    add("malformed", "initiator without its commitment", {**offer, "commitment": None}, expect_i)
    add("malformed", "initiator with a commitment of 31 bytes", {**offer, "commitment": seq(0xC0, 31)}, expect_i)
    add("malformed", "responder with a commitment", {**answer, "commitment": seq(0xC0, 32)}, expect_r)
    add("malformed", "initiator without its pairing secret", {**offer, "secret": None}, expect_i)
    add("malformed", "initiator with a pairing secret of 31 bytes", {**offer, "secret": seq(0xE0, 31)}, expect_i)
    add("malformed", "responder with a pairing secret", {**answer, "secret": seq(0xE0, 32)}, expect_r)
    add("malformed", "a byte after the last field", {**offer, "trailing": b"\x00"}, expect_i)
    add("malformed", "truncated inside the fingerprint", encode_payload(offer)[: 2 + 16 + 20], expect_i)
    add("wrong-role", "a responder payload where an initiator is expected", answer, expect_i)
    add("wrong-role", "an initiator payload where a responder is expected", offer, expect_r)
    add("wrong-session", "an answer for another session", {**answer, "sessionId": seq(0x41, 16)}, expect_r)
    base45 = {
        # RFC 9285 section 4.3 examples.
        "valid": [
            {"bytes": h(b"AB"), "text": "BB8"},
            {"bytes": h(b"Hello!!"), "text": "%69 VD92EX0"},
            {"bytes": h(b"base-45"), "text": "UJCLQE7W581"},
            {"bytes": h(b"ietf!"), "text": "QED8WEX0"},
            {"bytes": "", "text": ""},
            {"bytes": "ff", "text": b45encode(b"\xff")},
            {"bytes": "ffff", "text": b45encode(b"\xff\xff")},
        ],
        "invalid": [
            {"case": "lowercase letter", "text": "bb8"},
            {"case": "character outside the alphabet", "text": "BB#"},
            {"case": "length 3k + 1", "text": "BB8A"},
            {"case": "triplet above 0xffff", "text": "GGW"},
            {"case": "pair above 0xff", "text": "V5"},
            {"case": "line break inside", "text": "BB\n8"},
        ],
    }
    for v in base45["valid"]:
        assert b45encode(bytes.fromhex(v["bytes"])) == v["text"] and b45decode(v["text"]).hex() == v["bytes"]
    for v in base45["invalid"]:
        try:
            b45decode(v["text"])
            raise AssertionError(f"accepted: {v['case']}")
        except ValueError:
            pass

    return {
        "description": "pairing-protocol.md section 3: payload v3 and base45 (RFC 9285); "
                       "section 10: messages and framing",
        "base45": base45,
        "payloads": {"valid": valid, "invalid": neg},
        "messages": message_vectors(),
        "framing": framing_vectors(),
    }


# --- pairing-protocol.md section 10 ----------------------------------------------------------

# sync-protocol.md section 10.1: the blob phase, in a sync and in an admission (D278, D279).
MAX_BLOB_IDS = 16_384
# attachments.md section 2: blob_length(1) and blob_length(10 MiB), checked in blob_vectors.
MIN_BLOB, MAX_BLOB = 42, 10_488_521
BLOB_CHUNK = 1_048_576
BLOB_MESSAGE_KEYS = {
    "blobs-want": {"ids": ("ids",)},
    "blobs-end": {},
    "blob-begin": {"id": ("bstr", 32), "size": ("blob-size",)},
    "blob-chunk": {"c": ("chunk",)},
    "blob-end": {},
    "blob-missing": {"id": ("bstr", 32)},
}

MESSAGE_KEYS = {
    "nonce": {"n": ("bstr", 32)},
    "confirmed": {},
    "master-key": {"mk": ("bstr", 32), "vid": ("bstr", 16)},
    "received": {"name": ("name",)},
    "key-confirmation": {"mac": ("bstr", 32)},
    "devices": {"own": ("bool",), "peer": ("bool",), "name": ("name",)},
    "records-begin": {"count": ("uint",)},
    "record": {"r": ("envelope",)},
    "records-end": {},
    "committed": {},
    **BLOB_MESSAGE_KEYS,
    "abort": {"reason": ("text",)},
}
MAX_COUNT = 2**53 - 1
ABORT_REASONS = ["cancelled", "sas-mismatch", "locked", "expired", "retired-peer", "different-vaults",
                 "unsupported-format", "verification-failed", "version", "protocol-error"]
MAX_PROTOCOL_MESSAGE = 1_049_194
FRAME_DATA = 65_518


class MessageReject(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def check_message(m, schema=None, reasons=None) -> dict:
    """Reference decoder of section 10.2 (or sync-protocol.md section 11.1, with its schema and
    reasons) over the value before encoding: `v` first (a uint other than 2 is `version`), then
    the type, the exact keys, and each key's type and length."""
    schema = MESSAGE_KEYS if schema is None else schema
    reasons = ABORT_REASONS if reasons is None else reasons
    if not isinstance(m, dict):
        raise MessageReject("protocol-error")
    v = m.get("v")
    if isinstance(v, int) and not isinstance(v, bool) and v >= 0 and v != PROTOCOL_VERSION:
        raise MessageReject("version")
    if v != PROTOCOL_VERSION or isinstance(v, bool) or not all(isinstance(k, str) for k in m):
        raise MessageReject("protocol-error")
    t = m.get("t")
    if not isinstance(t, str) or t not in schema:
        raise MessageReject("protocol-error")
    keys = schema[t]
    if set(m) != {"v", "t", *keys}:
        raise MessageReject("protocol-error")
    for k, (kind, *rest) in keys.items():
        x = m[k]
        ok = {
            "bstr": lambda: isinstance(x, bytes) and len(x) == rest[0],
            "bool": lambda: isinstance(x, bool),
            "text": lambda: isinstance(x, str),
            "uint": lambda: isinstance(x, int) and not isinstance(x, bool) and 0 <= x <= MAX_COUNT,
            # sync-protocol.md section 2.1: longer than the largest envelope, refused before decoding.
            "envelope": lambda: isinstance(x, bytes) and len(x) <= _max_envelope_length(),
            "name": lambda: isinstance(x, str) and 1 <= len(x) <= 64 and "\n" not in x and "\r" not in x
                            and not x[0].isspace() and not x[-1].isspace(),
            # sync-protocol.md section 7.
            "entries": lambda: isinstance(x, list) and 1 <= len(x) <= MAX_SUMMARY_ENTRIES
                               and all(check_entry(e) for e in x),
            # sync-protocol.md section 10.1.
            "ids": lambda: isinstance(x, list) and 1 <= len(x) <= MAX_BLOB_IDS
                           and all(isinstance(i, bytes) and len(i) == 32 for i in x),
            "blob-size": lambda: _uint(x, MAX_BLOB) and x >= MIN_BLOB,
            "chunk": lambda: isinstance(x, bytes) and 1 <= len(x) <= BLOB_CHUNK,
        }[kind]()
        if not ok:
            raise MessageReject("protocol-error")
    out = dict(m)
    if t == "abort" and out["reason"] not in reasons:
        out["reason"] = "protocol-error"
    return out


def message_json(m: dict) -> dict:
    return {k: h(x) if isinstance(x, bytes) else [h(i) for i in x] if k == "ids" else x
            for k, x in m.items()}


def blob_messages(msg) -> tuple[list, list]:
    """The valid and invalid blob messages of sync-protocol.md section 10.1, under `msg`."""
    ident = seq(0xB0, 32)
    valid = [
        ("blobs-want with one id", msg("blobs-want", ids=[ident])),
        ("blobs-want with three ids", msg("blobs-want", ids=[ident, seq(0xB1, 32), seq(0xB2, 32)])),
        ("blobs-end", msg("blobs-end")),
        ("blob-begin with the shortest blob", msg("blob-begin", id=ident, size=MIN_BLOB)),
        ("blob-begin with the longest blob", msg("blob-begin", id=ident, size=MAX_BLOB)),
        ("blob-chunk of 1 byte", msg("blob-chunk", c=b"\x00")),
        ("blob-chunk of 3 bytes", msg("blob-chunk", c=seq(0xC0, 3))),
        ("blob-end", msg("blob-end")),
        ("blob-missing", msg("blob-missing", id=ident)),
    ]
    invalid = [
        ("blobs-want with no id", msg("blobs-want", ids=[])),
        ("blobs-want with an id of 31 bytes", msg("blobs-want", ids=[seq(0xB0, 31)])),
        ("blobs-want with an id of 33 bytes", msg("blobs-want", ids=[ident, seq(0xB1, 33)])),
        ("blobs-want with an id as text", msg("blobs-want", ids=["b0" * 32])),
        ("blobs-want with ids as bytes", msg("blobs-want", ids=ident)),
        ("blobs-want without ids", msg("blobs-want")),
        ("blobs-end with an extra key", {**msg("blobs-end"), "ids": [ident]}),
        ("blob-begin one byte shorter than the shortest blob", msg("blob-begin", id=ident, size=MIN_BLOB - 1)),
        ("blob-begin one byte longer than the longest blob", msg("blob-begin", id=ident, size=MAX_BLOB + 1)),
        ("blob-begin with a negative size", msg("blob-begin", id=ident, size=-1)),
        ("blob-begin with an id of 31 bytes", msg("blob-begin", id=seq(0xB0, 31), size=MIN_BLOB)),
        ("blob-begin without size", msg("blob-begin", id=ident)),
        ("blob-chunk empty", msg("blob-chunk", c=b"")),
        ("blob-chunk as text", msg("blob-chunk", c="00")),
        ("blob-end with an extra key", {**msg("blob-end"), "c": b"\x00"}),
        ("blob-missing with an id of 33 bytes", msg("blob-missing", id=seq(0xB0, 33))),
        ("blob-missing without id", msg("blob-missing")),
    ]
    return valid, invalid


def message_vectors() -> dict:
    assert _max_envelope_length() + 64 == MAX_PROTOCOL_MESSAGE
    msg = lambda t, **kw: {"v": PROTOCOL_VERSION, "t": t, **kw}  # noqa: E731
    valid = [
        ("nonce", msg("nonce", n=seq(0x60, 32))),
        ("confirmed", msg("confirmed")),
        ("master-key", msg("master-key", mk=seq(0x11, 32), vid=seq(0x22, 16))),
        ("received", msg("received", name="Firefox on Linux")),
        ("received, a name of 64 code points outside the BMP", msg("received", name="\U0001F511" * 64)),
        ("key-confirmation", msg("key-confirmation", mac=seq(0x33, 32))),
        ("devices", msg("devices", own=True, peer=False, name="Chrome on macOS")),
        ("records-begin", msg("records-begin", count=3)),
        ("records-begin with no record", msg("records-begin", count=0)),
        ("records-begin with the largest count", msg("records-begin", count=MAX_COUNT)),
        ("record", msg("record", r=seq(0x44, 40))),
        ("records-end", msg("records-end")),
        ("committed", msg("committed")),
        *blob_messages(msg)[0],
        *((f"abort, {r}", msg("abort", reason=r)) for r in ABORT_REASONS),
        ("abort with an unknown reason, read as protocol-error", msg("abort", reason="out-of-coffee")),
    ]
    out_valid = []
    for case, m in valid:
        out_valid.append({"case": case, "bytes": h(cbor(m)), "message": message_json(check_message(m))})

    base = msg("nonce", n=seq(0x60, 32))
    invalid = [
        ("version", "v 1", {**base, "v": 1}),
        ("version", "v 3", {**base, "v": 3}),
        ("version", "v 0", {**base, "v": 0}),
        ("version", "v 1 with an unknown type and other keys", {"v": 1, "t": "hello", "x": 1}),
        ("protocol-error", "not a map", [1, "nonce"]),
        ("protocol-error", "no v", {"t": "confirmed"}),
        ("protocol-error", "v as text", {"v": "2", "t": "confirmed"}),
        ("protocol-error", "v negative", {"v": -1, "t": "confirmed"}),
        ("protocol-error", "v true", {"v": True, "t": "confirmed"}),
        ("protocol-error", "no t", {"v": PROTOCOL_VERSION}),
        ("protocol-error", "unknown t", msg("hello")),
        ("protocol-error", "t as bytes", {"v": PROTOCOL_VERSION, "t": b"confirmed"}),
        ("protocol-error", "records-begin without count", msg("records-begin")),
        ("protocol-error", "records-begin with a negative count", msg("records-begin", count=-1)),
        ("protocol-error", "records-begin with a count over 2^53 - 1", msg("records-begin", count=MAX_COUNT + 1)),
        ("protocol-error", "records-begin with a count as text", msg("records-begin", count="3")),
        ("protocol-error", "records-begin with a count as a float", msg("records-begin", count=3.0)),
        ("protocol-error", "record without r", msg("record")),
        ("protocol-error", "record with r as text", msg("record", r="44" * 40)),
        ("protocol-error", "records-end with an extra key", {**msg("records-end"), "count": 0}),
        ("protocol-error", "an extra key", {**msg("confirmed"), "x": 0}),
        ("protocol-error", "an integer key", {**msg("confirmed"), 1: 0}),
        ("protocol-error", "nonce without n", msg("nonce")),
        ("protocol-error", "nonce of 31 bytes", msg("nonce", n=seq(0x60, 31))),
        ("protocol-error", "nonce of 33 bytes", msg("nonce", n=seq(0x60, 33))),
        ("protocol-error", "nonce as text", msg("nonce", n="00" * 32)),
        ("protocol-error", "master-key of 31 bytes", msg("master-key", mk=seq(0x11, 31), vid=seq(0x22, 16))),
        ("protocol-error", "master-key with a vaultId of 15 bytes", msg("master-key", mk=seq(0x11, 32), vid=seq(0x22, 15))),
        ("protocol-error", "key-confirmation of 31 bytes", msg("key-confirmation", mac=seq(0x33, 31))),
        ("protocol-error", "received with an empty name", msg("received", name="")),
        ("protocol-error", "received with a name of 65 code points", msg("received", name="a" * 65)),
        ("protocol-error", "received with a name of two lines", msg("received", name="Firefox\non Linux")),
        ("protocol-error", "received with a name ending in a space", msg("received", name="Firefox ")),
        ("protocol-error", "received with a name as bytes", msg("received", name=b"Firefox")),
        ("protocol-error", "devices with own as 1", msg("devices", own=1, peer=False, name="Chrome")),
        ("protocol-error", "devices without peer", msg("devices", own=True, name="Chrome")),
        ("protocol-error", "abort with a reason as an integer", msg("abort", reason=1)),
        ("protocol-error", "abort without a reason", msg("abort")),
        *(("protocol-error", case, m) for case, m in blob_messages(msg)[1]),
    ]
    out_invalid = []
    for reason, case, m in invalid:
        try:
            check_message(m)
        except MessageReject as r:
            assert r.reason == reason, f"{case}: {r.reason}"
            out_invalid.append({"case": case, "reason": reason, "bytes": h(cbor(m))})
            continue
        raise AssertionError(f"accepted: {case}")
    confirmed = cbor(msg("confirmed"))
    for case, b in (
        ("not CBOR", b"\xff"),
        ("a byte after the map", confirmed + b"\x00"),
        ("v in a non-shortest integer", b"\xa2\x61t\x69confirmed\x61v\x18\x02"),
        ("keys not in deterministic order", b"\xa2\x61v\x02\x61t\x69confirmed"),
        ("a duplicate key", b"\xa3\x61t\x69confirmed\x61v\x02\x61v\x02"),
        ("an indefinite-length map", b"\xbf\x61t\x69confirmed\x61v\x02\xff"),
        # Tag 64 (a typed array) around the nonce.
        ("a tagged nonce", b"\xa3" + cbor("n") + b"\xd8\x40" + cbor(seq(0x60, 32)) + cbor("t") + cbor("nonce")
         + cbor("v") + cbor(PROTOCOL_VERSION)),
    ):
        out_invalid.append({"case": case, "reason": "protocol-error", "bytes": h(b)})
    assert confirmed == b"\xa2\x61t\x69confirmed\x61v\x02"
    return {"valid": out_valid, "invalid": out_invalid, "abortReasons": ABORT_REASONS,
            "maxMessageLength": MAX_PROTOCOL_MESSAGE, "maxRecordCount": MAX_COUNT,
            "maxRecordLength": _max_envelope_length()}


# --- sync-protocol.md section 11.1 -----------------------------------------------------------

SYNC_MESSAGE_KEYS = {
    "summary-begin": {"count": ("uint",)},
    "summary": {"e": ("entries",)},
    "summary-end": {},
    "records-begin": {"count": ("uint",)},
    "record": {"r": ("envelope",)},
    "records-end": {},
    "committed": {},
    "retired": {"r": ("envelope",)},
    **BLOB_MESSAGE_KEYS,
    "abort": {"reason": ("text",)},
}
SYNC_ABORT_REASONS = ["ended", "locked", "expired", "retired-peer", "verification-failed", "version",
                      "protocol-error"]
MAX_SUMMARY_ENTRIES = 16_384
MAX_ENTRY_LENGTH = 62


def _uint(x, top: int) -> bool:
    return isinstance(x, int) and not isinstance(x, bool) and 0 <= x <= top


def check_entry(e) -> bool:
    """Section 7: [recordFormatVersion, recordType, recordId, hlc, deleted, keyEpoch]."""
    return (isinstance(e, list) and len(e) == 6
            and _uint(e[0], 0xFFFF) and _uint(e[1], 0xFFFF)
            and isinstance(e[2], bytes) and len(e[2]) == 16
            and isinstance(e[3], list) and len(e[3]) == 3
            and _uint(e[3][0], 2**53 - 1) and _uint(e[3][1], 2**32 - 1)
            and isinstance(e[3][2], bytes) and len(e[3][2]) == 16
            and isinstance(e[4], bool) and _uint(e[5], 2**32 - 1))


def entry_json(e: list) -> dict:
    return {"recordFormatVersion": e[0], "recordType": e[1], "recordId": h(e[2]),
            "hlc": {"physicalMs": e[3][0], "counter": e[3][1], "deviceId": h(e[3][2])},
            "deleted": e[4], "keyEpoch": e[5]}


def sync_message_json(m: dict) -> dict:
    return {k: [entry_json(e) for e in x] if k == "e" else [h(i) for i in x] if k == "ids"
            else h(x) if isinstance(x, bytes) else x for k, x in m.items()}


def sync_message_vectors() -> dict:
    msg = lambda t, **kw: {"v": PROTOCOL_VERSION, "t": t, **kw}  # noqa: E731
    check = lambda m: check_message(m, SYNC_MESSAGE_KEYS, SYNC_ABORT_REASONS)  # noqa: E731
    entry = [1, 1, seq(0x50, 16), [1_700_000_000_000, 0, seq(0x70, 16)], False, 1]
    largest = [0xFFFF, 0xFFFF, seq(0x51, 16), [2**53 - 1, 2**32 - 1, seq(0x71, 16)], True, 2**32 - 1]
    smallest = [0, 0, bytes(16), [0, 0, bytes(16)], False, 0]
    assert len(cbor(largest)) == MAX_ENTRY_LENGTH
    # A summary of MAX_SUMMARY_ENTRIES entries at their largest stays below the message cap.
    largest_summary = len(cbor(msg("summary", e=[largest] * MAX_SUMMARY_ENTRIES)))
    assert largest_summary < MAX_PROTOCOL_MESSAGE
    valid = [
        ("summary-begin", msg("summary-begin", count=3)),
        ("summary-begin with no entry", msg("summary-begin", count=0)),
        ("summary-begin with the largest count", msg("summary-begin", count=MAX_COUNT)),
        ("summary with one entry", msg("summary", e=[entry])),
        ("summary with an entry at every maximum, 62 bytes", msg("summary", e=[largest])),
        ("summary with an entry at every minimum", msg("summary", e=[smallest])),
        ("summary with an unknown format and type, only telling what the peer holds",
         msg("summary", e=[[2, 7, seq(0x52, 16), [5, 1, seq(0x72, 16)], True, 3]])),
        ("summary with three entries", msg("summary", e=[entry, largest, smallest])),
        ("summary-end", msg("summary-end")),
        ("records-begin", msg("records-begin", count=2)),
        ("record", msg("record", r=seq(0x44, 40))),
        ("records-end", msg("records-end")),
        ("committed", msg("committed")),
        ("retired", msg("retired", r=seq(0x45, 40))),
        *blob_messages(msg)[0],
        *((f"abort, {r}", msg("abort", reason=r)) for r in SYNC_ABORT_REASONS),
        ("abort with a pairing reason, read as protocol-error", msg("abort", reason="cancelled")),
        ("abort with an unknown reason, read as protocol-error", msg("abort", reason="out-of-coffee")),
    ]
    out_valid = [{"case": case, "bytes": h(cbor(m)), "message": sync_message_json(check(m))}
                 for case, m in valid]

    def with_entry(i: int, x) -> dict:
        e = list(entry)
        e[i] = x
        return msg("summary", e=[e])

    def with_hlc(i: int, x) -> dict:
        hlc = list(entry[3])
        hlc[i] = x
        return with_entry(3, hlc)

    invalid = [
        ("version", "v 1", {**msg("committed"), "v": 1}),
        ("version", "v 3", {**msg("committed"), "v": 3}),
        ("version", "v 1 with an unknown type", {"v": 1, "t": "hello"}),
        ("protocol-error", "unknown t", msg("hello")),
        ("protocol-error", "a pairing type, nonce", msg("nonce", n=seq(0x60, 32))),
        ("protocol-error", "a pairing type, master-key", msg("master-key", mk=seq(0x11, 32), vid=seq(0x22, 16))),
        ("protocol-error", "summary-begin without count", msg("summary-begin")),
        ("protocol-error", "summary-begin with a negative count", msg("summary-begin", count=-1)),
        ("protocol-error", "summary-begin with a count over 2^53 - 1", msg("summary-begin", count=MAX_COUNT + 1)),
        ("protocol-error", "summary without e", msg("summary")),
        ("protocol-error", "summary with no entry", msg("summary", e=[])),
        ("protocol-error", "summary with e as a map", msg("summary", e={"a": 1})),
        ("protocol-error", "an entry that is not an array", msg("summary", e=[1])),
        ("protocol-error", "an entry of 5 elements", msg("summary", e=[entry[:5]])),
        ("protocol-error", "an entry of 7 elements", msg("summary", e=[entry + [0]])),
        ("protocol-error", "recordFormatVersion 65536", with_entry(0, 0x10000)),
        ("protocol-error", "recordFormatVersion negative", with_entry(0, -1)),
        ("protocol-error", "recordType 65536", with_entry(1, 0x10000)),
        ("protocol-error", "recordType as text", with_entry(1, "1")),
        ("protocol-error", "a recordId of 15 bytes", with_entry(2, seq(0x50, 15))),
        ("protocol-error", "a recordId of 17 bytes", with_entry(2, seq(0x50, 17))),
        ("protocol-error", "an hlc of 2 elements", with_entry(3, entry[3][:2])),
        ("protocol-error", "physicalMs over 2^53 - 1", with_hlc(0, 2**53)),
        ("protocol-error", "counter over 2^32 - 1", with_hlc(1, 2**32)),
        ("protocol-error", "an hlc deviceId of 15 bytes", with_hlc(2, seq(0x70, 15))),
        ("protocol-error", "deleted as 0", with_entry(4, 0)),
        ("protocol-error", "keyEpoch over 2^32 - 1", with_entry(5, 2**32)),
        ("protocol-error", "one bad entry after a good one",
         msg("summary", e=[entry, [*entry[:5], 2**32]])),
        ("protocol-error", "summary-end with an extra key", {**msg("summary-end"), "count": 0}),
        ("protocol-error", "retired without r", msg("retired")),
        ("protocol-error", "retired with r as text", msg("retired", r="45" * 40)),
        ("protocol-error", "record with r as text", msg("record", r="44" * 40)),
        ("protocol-error", "committed with an extra key", {**msg("committed"), "x": 0}),
        ("protocol-error", "abort with a reason as an integer", msg("abort", reason=1)),
        ("protocol-error", "abort without a reason", msg("abort")),
        *(("protocol-error", case, m) for case, m in blob_messages(msg)[1]),
    ]
    out_invalid = []
    for reason, case, m in invalid:
        try:
            check(m)
        except MessageReject as r:
            assert r.reason == reason, f"{case}: {r.reason}"
            out_invalid.append({"case": case, "reason": reason, "bytes": h(cbor(m))})
            continue
        raise AssertionError(f"accepted: {case}")
    out_invalid.append({"case": "keys not in deterministic order", "reason": "protocol-error",
                        "bytes": h(b"\xa2\x61v\x02\x61t\x69committed")})
    for case, m in (("summary of 16,384 entries at every maximum", [largest] * MAX_SUMMARY_ENTRIES),
                    ("summary of 16,385 entries", [smallest] * (MAX_SUMMARY_ENTRIES + 1))):
        try:
            check(msg("summary", e=m))
            assert len(m) == MAX_SUMMARY_ENTRIES, case
        except MessageReject:
            assert len(m) > MAX_SUMMARY_ENTRIES, case
    # The bounds of section 10.1, too long to write out: the tests build them from these.
    for n, ok in ((MAX_BLOB_IDS, True), (MAX_BLOB_IDS + 1, False)):
        try:
            check(msg("blobs-want", ids=[seq(0xB0, 32)] * n))
            assert ok
        except MessageReject:
            assert not ok
    for n, ok in ((BLOB_CHUNK, True), (BLOB_CHUNK + 1, False)):
        try:
            check(msg("blob-chunk", c=bytes(n)))
            assert ok
        except MessageReject:
            assert not ok
    largest_chunk = len(cbor(msg("blob-chunk", c=bytes(BLOB_CHUNK))))
    largest_want = len(cbor(msg("blobs-want", ids=[bytes(32)] * MAX_BLOB_IDS)))
    assert largest_chunk <= MAX_PROTOCOL_MESSAGE and largest_want <= MAX_PROTOCOL_MESSAGE
    return {
        "valid": out_valid,
        "invalid": out_invalid,
        "abortReasons": SYNC_ABORT_REASONS,
        # Too long to write out: the tests build them from these.
        "maxSummaryEntries": MAX_SUMMARY_ENTRIES,
        "largestEntry": h(cbor(largest)),
        "smallestEntry": h(cbor(smallest)),
        "maxEntryLength": MAX_ENTRY_LENGTH,
        "largestSummaryLength": largest_summary,
        "maxBlobIds": MAX_BLOB_IDS,
        "blobChunkLength": BLOB_CHUNK,
        "largestBlobChunkLength": largest_chunk,
        "largestBlobsWantLength": largest_want,
        "minBlobLength": MIN_BLOB,
        "maxBlobLength": MAX_BLOB,
    }


def frames_of(length: int) -> list[dict]:
    """Canonical framing (D201): full frames of FRAME_DATA bytes, the remainder in the last."""
    sizes = [FRAME_DATA] * ((length - 1) // FRAME_DATA) + [length - FRAME_DATA * ((length - 1) // FRAME_DATA)]
    return [{"last": int(i == len(sizes) - 1), "length": n} for i, n in enumerate(sizes)]


def framing_vectors() -> dict:
    """Frames are given by their `last` byte and data length; the data is the message bytes
    `i mod 251` in order, so no frame needs to be written out."""
    full = {"last": 0, "length": FRAME_DATA}
    valid = [{"messageLength": n, "frames": frames_of(n)}
             for n in (1, 2, FRAME_DATA, FRAME_DATA + 1, 2 * FRAME_DATA, MAX_PROTOCOL_MESSAGE)]
    assert len(valid[-1]["frames"]) == 17 and valid[-1]["frames"][-1]["length"] == 906
    over = frames_of(MAX_PROTOCOL_MESSAGE)
    over[-1] = {"last": 1, "length": over[-1]["length"] + 1}
    invalid = [
        {"case": "an empty frame, with no last byte", "frames": [{"last": None, "length": 0}]},
        {"case": "last 2", "frames": [{"last": 2, "length": 10}]},
        {"case": "last 255", "frames": [{"last": 255, "length": 10}]},
        {"case": "an empty final frame", "frames": [{"last": 1, "length": 0}]},
        {"case": "an empty final frame after a full one", "frames": [full, {"last": 1, "length": 0}]},
        {"case": "a non-final frame one byte short", "frames": [{"last": 0, "length": FRAME_DATA - 1}, {"last": 1, "length": 2}]},
        {"case": "a non-final frame of one byte", "frames": [{"last": 0, "length": 1}, {"last": 1, "length": 1}]},
        {"case": "one byte over the maximum message length", "frames": over},
        {"case": "a 17th full frame, over the maximum before the final one", "frames": [full] * 17 + [{"last": 1, "length": 1}]},
    ]
    return {"frameDataLength": FRAME_DATA, "valid": valid, "invalid": invalid}


# --- sync-protocol.md section 4: the reconnection payload ------------------------------------

NOISE_KPSK0 = "Noise_Kpsk0_25519_ChaChaPoly_BLAKE2b"
NOISE_XXPSK3 = "Noise_XXpsk3_25519_ChaChaPoly_BLAKE2b"
NOISE_XKPSK3 = "Noise_XKpsk3_25519_ChaChaPoly_BLAKE2b"
RECON_MIN_PLAINTEXT = 1 + 16 + 32 + (1 + 4) + (1 + 22) + 1 + (1 + 4 + 2)
RECON_MAX_PLAINTEXT = 1 + 16 + 32 + 256 + 256 + 1 + 8 * (1 + 16 + 2)
RECON_MIN_M = 32 + RECON_MIN_PLAINTEXT + 16
RECON_MAX_M = 32 + RECON_MAX_PLAINTEXT + 16
assert (RECON_MIN_M, RECON_MAX_M) == (133, 762)


# --- crypto-spec.md section 13: a second Noise, with the psk modifier (D337) -------------------

# Pre-messages of the initiator and of the responder, then the message patterns, in the order of
# the Noise specification (revision 34, sections 7.4, 7.5 and 9).
NOISE_PATTERNS = {
    "K": (("s",), ("s",), [("e", "es", "ss")]),
    "KK": (("s",), ("s",), [("e", "es", "ss"), ("e", "ee", "se")]),
    "XX": ((), (), [("e",), ("e", "ee", "s", "es"), ("s", "se")]),
    "Kpsk0": (("s",), ("s",), [("psk", "e", "es", "ss")]),
    "XXpsk3": ((), (), [("e",), ("e", "ee", "s", "es"), ("s", "se", "psk")]),
    "XKpsk3": ((), ("s",), [("e", "es"), ("e", "ee"), ("s", "se", "psk")]),
}


def _hash(data: bytes) -> bytes:
    return hashlib.blake2b(data).digest()


def _hkdf(ck: bytes, ikm: bytes, n: int) -> list[bytes]:
    """HKDF of the Noise specification, section 4.3, over HMAC-BLAKE2b."""
    temp = hmac.new(ck, ikm, hashlib.blake2b).digest()
    outs, prev = [], b""
    for i in range(1, n + 1):
        prev = hmac.new(temp, prev + bytes([i]), hashlib.blake2b).digest()
        outs.append(prev)
    return outs


class NoiseCipher:
    """CipherState over ChaChaPoly: the nonce is 32 zero bits and the 64-bit counter, little-endian."""

    def __init__(self, k: bytes | None = None):
        self.k, self.n = k, 0

    def _nonce(self) -> bytes:
        return bytes(4) + self.n.to_bytes(8, "little")

    def encrypt(self, ad: bytes, pt: bytes) -> bytes:
        if self.k is None:
            return pt
        out = bindings.crypto_aead_chacha20poly1305_ietf_encrypt(pt, ad, self._nonce(), self.k)
        self.n += 1
        return out

    def decrypt(self, ad: bytes, ct: bytes) -> bytes:
        if self.k is None:
            return ct
        out = bindings.crypto_aead_chacha20poly1305_ietf_decrypt(ct, ad, self._nonce(), self.k)
        self.n += 1
        return out


class NoiseState:
    """One side of a handshake of NOISE_PATTERNS, X25519 from PyNaCl. `ephemerals` are the secret keys
    its `e` tokens take, in order; `psk` may be set any time before the message holding the token.
    `skip_psk` writes the `psk` token as nothing, for a message that must fail."""

    def __init__(self, protocol: str, initiator: bool, prologue: bytes, s_sk: bytes,
                 rs_pk: bytes | None = None, ephemerals=(), psk: bytes | None = None):
        pattern = protocol.split("_")[1]
        pre_i, pre_r, self.patterns = NOISE_PATTERNS[pattern]
        self.psk_mode = "psk" in pattern
        name = protocol.encode()
        self.h = name.ljust(64, b"\x00") if len(name) <= 64 else _hash(name)
        self.ck, self.cipher = self.h, NoiseCipher()
        self.initiator, self.s_sk = initiator, s_sk
        self.s_pk = bindings.crypto_scalarmult_base(s_sk)
        self.rs, self.e_sk, self.re = rs_pk, None, None
        self.ephemerals, self.psk, self.skip_psk, self.i = list(ephemerals), psk, False, 0
        self._mix_hash(prologue)
        for pre, mine in ((pre_i, initiator), (pre_r, not initiator)):
            for _ in pre:
                self._mix_hash(self.s_pk if mine else self.rs)

    def _mix_hash(self, data: bytes) -> None:
        self.h = _hash(self.h + data)

    def _mix_key(self, ikm: bytes) -> None:
        self.ck, k = _hkdf(self.ck, ikm, 2)
        self.cipher = NoiseCipher(k[:32])

    def _mix_key_and_hash(self, ikm: bytes) -> None:
        self.ck, temp_h, k = _hkdf(self.ck, ikm, 3)
        self._mix_hash(temp_h)
        self.cipher = NoiseCipher(k[:32])

    def _encrypt_and_hash(self, pt: bytes) -> bytes:
        c = self.cipher.encrypt(self.h, pt)
        self._mix_hash(c)
        return c

    def _decrypt_and_hash(self, c: bytes) -> bytes:
        pt = self.cipher.decrypt(self.h, c)
        self._mix_hash(c)
        return pt

    def _dh(self, token: str) -> bytes:
        mine, theirs = (token[0], token[1]) if self.initiator else (token[1], token[0])
        sk = self.e_sk if mine == "e" else self.s_sk
        pk = self.re if theirs == "e" else self.rs
        return bindings.crypto_scalarmult(sk, pk)

    def _psk(self) -> None:
        if self.skip_psk:
            return
        assert self.psk is not None and len(self.psk) == 32
        self._mix_key_and_hash(self.psk)

    def write(self, payload: bytes) -> bytes:
        out = b""
        for t in self.patterns[self.i]:
            if t == "e":
                self.e_sk = self.ephemerals.pop(0)
                e_pk = bindings.crypto_scalarmult_base(self.e_sk)
                out += e_pk
                self._mix_hash(e_pk)
                if self.psk_mode:
                    self._mix_key(e_pk)
            elif t == "s":
                out += self._encrypt_and_hash(self.s_pk)
            elif t == "psk":
                self._psk()
            else:
                self._mix_key(self._dh(t))
        self.i += 1
        return out + self._encrypt_and_hash(payload)

    def read(self, message: bytes) -> bytes:
        """Reads the peer's next message; raises on any failure."""
        for t in self.patterns[self.i]:
            if t == "e":
                if len(message) < 32:
                    raise ValueError("short message")
                self.re, message = message[:32], message[32:]
                self._mix_hash(self.re)
                if self.psk_mode:
                    self._mix_key(self.re)
            elif t == "s":
                n = 48 if self.cipher.k is not None else 32
                if len(message) < n:
                    raise ValueError("short message")
                self.rs, message = self._decrypt_and_hash(message[:n]), message[n:]
            elif t == "psk":
                self._psk()
            else:
                self._mix_key(self._dh(t))
        self.i += 1
        return self._decrypt_and_hash(message)

    def split(self) -> tuple[NoiseCipher, NoiseCipher]:
        """(sending, receiving) once the handshake is done."""
        assert self.i == len(self.patterns)
        k1, k2 = _hkdf(self.ck, b"", 2)
        c1, c2 = NoiseCipher(k1[:32]), NoiseCipher(k2[:32])
        return (c1, c2) if self.initiator else (c2, c1)


def check_noise_against_official_vectors() -> None:
    """This Noise is a second implementation: it must reproduce every official vector first."""
    official = json.loads((ROOT / "packages/crypto/test-vectors/noise-v1.json").read_text())["vectors"]
    x = bytes.fromhex
    played = set()
    for v in official:
        name = v["protocol_name"]
        psk_i = x(v["init_psks"][0]) if v.get("init_psks") else None
        psk_r = x(v["resp_psks"][0]) if v.get("resp_psks") else None
        i = NoiseState(name, True, x(v["init_prologue"]), x(v["init_static"]),
                       x(v["init_remote_static"]) if v.get("init_remote_static") else None,
                       [x(v["init_ephemeral"])], psk_i)
        r = NoiseState(name, False, x(v["resp_prologue"]), x(v["resp_static"]),
                       x(v["resp_remote_static"]) if v.get("resp_remote_static") else None,
                       [x(v["resp_ephemeral"])] if v.get("resp_ephemeral") else [], psk_r)
        one_way = len(i.patterns) == 1
        transport = None
        for n, m in enumerate(v["messages"]):
            from_i = one_way or n % 2 == 0
            sender, receiver = (i, r) if from_i else (r, i)
            if n < len(i.patterns):
                out = sender.write(x(m["payload"]))
                assert out.hex() == m["ciphertext"], (v["source"], name, n)
                assert receiver.read(out) == x(m["payload"])
                continue
            if transport is None:
                assert i.h == r.h and (not v.get("handshake_hash") or i.h.hex() == v["handshake_hash"])
                transport = {"i": i.split(), "r": r.split()}
            tx = transport["i" if from_i else "r"][0]
            rx = transport["r" if from_i else "i"][1]
            out = tx.encrypt(b"", x(m["payload"]))
            assert out.hex() == m["ciphertext"], (v["source"], name, n)
            assert rx.decrypt(b"", out) == x(m["payload"])
        played.add(name)
    assert {f"Noise_{p}_25519_ChaChaPoly_BLAKE2b" for p in NOISE_PATTERNS} == played


def reconnect_prologue(vault_id: bytes, role: str) -> bytes:
    return layout(label("bv.reconnect.v3"), vault_id, label(role))


def reconnect_psk(k_sync_psk: bytes) -> bytes:
    """psk_K of crypto-spec.md section 13."""
    return blake2b(layout(label("bv.reconnect.psk.v3")), 32, key=k_sync_psk)


def noise_kpsk0_write(prologue: bytes, s_sk: bytes, rs_pk: bytes, e_sk: bytes, psk: bytes,
                      payload: bytes) -> bytes:
    """The single message of Noise_Kpsk0_25519_ChaChaPoly_BLAKE2b, from the initiator."""
    return NoiseState(NOISE_KPSK0, True, prologue, s_sk, rs_pk, [e_sk], psk).write(payload)


def noise_kpsk0_read(prologue: bytes, s_sk: bytes, rs_pk: bytes, psk: bytes, message: bytes) -> bytes:
    """Reads the message as the responder; raises on any failure."""
    return NoiseState(NOISE_KPSK0, False, prologue, s_sk, rs_pk, [], psk).read(message)


def encode_reconnection(p: dict) -> bytes:
    """The plaintext of section 4.1, unchecked, so the negative vectors break one rule at a time."""
    flags = (0 if p["role"] == "initiator" else 1) | (p["setupBits"] << 1) | p.get("reservedBits", 0)
    out = bytearray([flags]) + p["sessionId"] + p["fingerprint"]
    for s in (p["ufrag"], p["pwd"]):
        out += u8(len(s)) + s.encode("ascii")
    out += u8(len(p["candidates"]))
    for c in p["candidates"]:
        out += u8(c["kindByte"]) + c["address"] + u16(c["port"])
    return bytes(out) + p.get("trailing", b"")


def open_reconnection(text: str, s_sk: bytes, peer_pk: bytes, vault_id: bytes, k_sync_psk: bytes,
                      expect_role: str, expect_session: bytes | None) -> dict:
    """Reference reader of section 4.3: base45, version, length of m, Noise_Kpsk0, plaintext,
    session."""
    try:
        b = b45decode(text.replace("\r", "").replace("\n", "").replace("\t", ""))
    except ValueError:
        raise PayloadReject("malformed", "not base45")
    if len(b) == 0:
        raise PayloadReject("malformed", "empty")
    if b[0] != PAYLOAD_VERSION:
        raise PayloadReject("version", f"version {b[0]}")
    m = b[1:]
    if not RECON_MIN_M <= len(m) <= RECON_MAX_M:
        raise PayloadReject("malformed", "length of m")
    try:
        pt = noise_kpsk0_read(reconnect_prologue(vault_id, expect_role), s_sk, peer_pk,
                              reconnect_psk(k_sync_psk), m)
    except Exception:
        raise PayloadReject("not-from-peer", "Noise_Kpsk0")
    i = 0

    def take(n: int) -> bytes:
        nonlocal i
        if i + n > len(pt):
            raise PayloadReject("malformed", "truncated")
        out = pt[i:i + n]
        i += n
        return out

    def byte() -> int:
        return take(1)[0]

    def ice(lo: int) -> str:
        s = take(byte())
        if len(s) < lo or any(chr(x) not in ICE_CHARS for x in s):
            raise PayloadReject("malformed", "ICE credential")
        return s.decode("ascii")

    flags = byte()
    if flags & 0xF8:
        raise PayloadReject("malformed", "reserved flag bit")
    role = "responder" if flags & 1 else "initiator"
    setup_bits = (flags >> 1) & 3
    if setup_bits == 3:
        raise PayloadReject("malformed", "setup 3")
    setup = SETUPS[setup_bits]
    if (role == "initiator") != (setup == "actpass"):
        raise PayloadReject("malformed", "setup does not match the role")
    if role != expect_role:
        raise PayloadReject("malformed", "role in flags")
    session_id, fingerprint = take(16), take(32)
    ufrag, pwd = ice(4), ice(22)
    n = byte()
    if not 1 <= n <= 8:
        raise PayloadReject("malformed", "candidate count")
    candidates = []
    kinds = list(KINDS)
    for _ in range(n):
        k = byte()
        if k >= len(kinds):
            raise PayloadReject("malformed", "candidate kind")
        address = take(KINDS[kinds[k]])
        port = int.from_bytes(take(2), "big")
        if port == 0:
            raise PayloadReject("malformed", "port 0")
        candidates.append({"kind": kinds[k], "address": h(address), "port": port})
    if i != len(pt):
        raise PayloadReject("malformed", "trailing bytes")
    if expect_session is not None and session_id != expect_session:
        raise PayloadReject("malformed", "sessionId")
    return {"role": role, "setup": setup, "sessionId": h(session_id), "fingerprint": h(fingerprint),
            "ufrag": ufrag, "pwd": pwd, "candidates": candidates}


HYBRID_LENGTHS = {NOISE_XXPSK3: (1264, 1216, 64), NOISE_XKPSK3: (1264, 1168, 64)}
HYBRID_PAYLOADS = (XWING_PK, XWING_CT, 0)


def hybrid_read(state: NoiseState, protocol: str, index: int, message: bytes) -> bytes:
    """Reference reader of crypto-spec.md section 13: the message length first, then Noise, then
    the payload length. Raises on any failure."""
    if len(message) != HYBRID_LENGTHS[protocol][index]:
        raise ValueError("message length")
    payload = state.read(message)
    if len(payload) != HYBRID_PAYLOADS[index]:
        raise ValueError("payload length")
    return payload


def hybrid_vector(protocol: str, prologue: bytes, psk_input: dict, psk_of, other_psk_of) -> dict:
    """One Noise_XXpsk3 or Noise_XKpsk3 handshake with the X-Wing exchange in its payloads, and
    messages its reader must refuse, each in place of one message of this handshake."""
    xk = protocol == NOISE_XKPSK3
    i_sk, r_sk = seq(0x13, 32), seq(0x33, 32)
    i_e, r_e = seq(0x53, 32), seq(0x73, 32)
    xw_seed, xw_eseed = seq(0x05, 32), seq(0x25, 64)
    r_pk = bindings.crypto_scalarmult_base(r_sk)
    xw_pk = xwing_keypair(xw_seed)
    xw_ct, ss = xwing_encaps(xw_pk, xw_eseed)
    assert xwing_decaps(xw_ct, xw_seed) == ss
    psk = psk_of(ss)

    def start() -> tuple[NoiseState, NoiseState]:
        return (NoiseState(protocol, True, prologue, i_sk, r_pk if xk else None, [i_e]),
                NoiseState(protocol, False, prologue, r_sk, None, [r_e]))

    i, r = start()
    m1 = i.write(xw_pk)
    assert hybrid_read(r, protocol, 0, m1) == xw_pk
    r.psk = psk
    m2 = r.write(xw_ct)
    assert hybrid_read(i, protocol, 1, m2) == xw_ct
    i.psk = psk
    m3 = i.write(b"")
    assert hybrid_read(r, protocol, 2, m3) == b""
    assert i.h == r.h and i.rs == r_pk and r.rs == bindings.crypto_scalarmult_base(i_sk)
    (i_tx, _), (r_tx, r_rx) = i.split(), r.split()
    t_i, t_r = b"from the initiator", b"from the responder"
    c_i, c_r = i_tx.encrypt(b"", t_i), r_tx.encrypt(b"", t_r)
    assert r_rx.decrypt(b"", c_i) == t_i

    def up_to(index: int) -> tuple[NoiseState, NoiseState]:
        """Both sides after the valid messages before `index`, each psk set where it would be."""
        a, b = start()
        if index > 0:
            b.read(a.write(xw_pk))
            b.psk = psk
        if index > 1:
            a.read(b.write(xw_ct))
            a.psk = psk
        return a, b

    failing = []

    def fail(case: str, index: int, make) -> None:
        writer_i = index != 1
        a, b = up_to(index)
        writer, reader = (a, b) if writer_i else (b, a)
        message = make(writer)
        try:
            hybrid_read(reader, protocol, index, message)
        except Exception:
            failing.append({"case": case, "index": index, "message": h(message)})
            return
        raise AssertionError(f"accepted: {case}")

    def without_psk(w: NoiseState) -> bytes:
        w.skip_psk = True
        return w.write(b"")

    def other_psk(w: NoiseState) -> bytes:
        w.psk = other_psk_of(ss)
        return w.write(b"")

    fail("message 1 carrying a public key one byte short", 0, lambda w: w.write(xw_pk[:-1]))
    fail("message 1 carrying a public key one byte long", 0, lambda w: w.write(xw_pk + b"\x00"))
    fail("message 2 carrying a ciphertext one byte short", 1, lambda w: w.write(xw_ct[:-1]))
    fail("message 2 carrying a ciphertext one byte long", 1, lambda w: w.write(xw_ct + b"\x00"))
    fail("message 3 carrying a one-byte payload", 2, lambda w: w.write(b"\x00"))
    fail("message 3 under another psk", 2, other_psk)
    fail("message 3 without a psk", 2, without_psk)
    return {
        "protocol": protocol, "prologue": h(prologue), **psk_input,
        "initiatorStatic": h(i_sk), "responderStatic": h(r_sk),
        "initiatorEphemeral": h(i_e), "responderEphemeral": h(r_e),
        "xwingSeed": h(xw_seed), "xwingEseed": h(xw_eseed),
        "xwingPublicKey": h(xw_pk), "xwingCiphertext": h(xw_ct), "sharedSecret": h(ss), "psk": h(psk),
        "messages": [h(m1), h(m2), h(m3)], "handshakeHash": h(i.h),
        "transport": [{"from": "initiator", "payload": h(t_i), "ciphertext": h(c_i)},
                      {"from": "responder", "payload": h(t_r), "ciphertext": h(c_r)}],
        "failing": failing,
    }


RECON_KEYS = {"initiator": seq(0x21, 32), "responder": seq(0x41, 32), "other": seq(0x61, 32)}
RECON_EPHEMERAL = seq(0x81, 32)
RECON_OTHER_VAULT = seq(0xA1, 16)
# K_syncPsk of this vault's Master Key (crypto-spec.md section 5), and of another vault's.
RECON_SYNC_PSK = kdf(seq(0xB1, 32), 5, "bvmaster")
RECON_OTHER_SYNC_PSK = kdf(seq(0xD1, 32), 5, "bvmaster")


def sync_vectors() -> dict:
    check_noise_against_official_vectors()
    session = seq(0x40, 16)
    pk = {name: bindings.crypto_scalarmult_base(sk) for name, sk in RECON_KEYS.items()}

    def cand(kind: str, address: bytes, port: int) -> dict:
        return {"kind": kind, "kindByte": list(KINDS).index(kind), "address": address, "port": port}

    offer = {
        "role": "initiator", "setupBits": 0, "sessionId": session, "fingerprint": seq(0x80, 32),
        "ufrag": "Lh7R", "pwd": "aB3+/cD4eF5gH6iJ7kL8mN9o",
        "candidates": [
            cand("srflx-ipv4", bytes([203, 0, 113, 7]), 61000),
            cand("host-ipv4", bytes([192, 168, 1, 20]), 54321),
            cand("host-mdns", bytes.fromhex("0f1e2d3c4b5a69788796a5b4c3d2e1f0"), 50000),
        ],
    }
    shortest = {**offer, "ufrag": "abcd", "pwd": "a" * 22, "candidates": [cand("host-ipv4", bytes([10, 0, 0, 2]), 1)]}
    answer = {
        "role": "responder", "setupBits": 2, "sessionId": session, "fingerprint": seq(0xA0, 32),
        "ufrag": "1a2b3c4d", "pwd": "0123456789abcdef0123456789abcdef",
        "candidates": [cand("host-ipv6", bytes.fromhex("20010db8000000000000000000000001"), 50123)],
    }
    longest = {**answer, "setupBits": 1, "ufrag": "A" * 255, "pwd": "/" * 255,
               "candidates": [cand("srflx-ipv6", bytes.fromhex("20010db8000100000000000000020003"), 1000 + i)
                              for i in range(8)]}
    other_of = {"initiator": "responder", "responder": "initiator"}

    def seal(p: dict, sender: str, receiver: str, *, role: str | None = None, vault: bytes = VAULT_ID,
             sync_psk: bytes = RECON_SYNC_PSK, version: int = PAYLOAD_VERSION) -> tuple[bytes, bytes, bytes]:
        pt = encode_reconnection(p)
        prologue = reconnect_prologue(vault, role or p["role"])
        m = noise_kpsk0_write(prologue, RECON_KEYS[sender], pk[receiver], RECON_EPHEMERAL,
                              reconnect_psk(sync_psk), pt)
        return pt, prologue, bytes([version]) + m

    def expect_of(role: str) -> dict:
        return {"role": role} if role == "initiator" else {"role": role, "sessionId": h(session)}

    def opened(text: str, receiver: str, peer: str, expect: dict) -> dict:
        es = bytes.fromhex(expect["sessionId"]) if "sessionId" in expect else None
        return open_reconnection(text, RECON_KEYS[receiver], pk[peer], VAULT_ID, RECON_SYNC_PSK,
                                 expect["role"], es)

    valid = []
    for case, p in (
        ("initiator: srflx, host and mDNS candidates", offer),
        ("initiator: shortest credentials and one candidate, the shortest m", shortest),
        ("responder, setup passive, repeating the session", answer),
        ("responder, setup active: longest credentials and 8 candidates, the longest m", longest),
    ):
        sender, receiver = p["role"], other_of[p["role"]]
        pt, prologue, b = seal(p, sender, receiver)
        text = b45encode(b)
        expect = expect_of(sender)
        valid.append({
            "case": case, "sender": sender, "receiver": receiver, "expect": expect,
            "payload": opened(text, receiver, sender, expect), "plaintext": h(pt), "prologue": h(prologue),
            "ephemeral": h(RECON_EPHEMERAL), "message": h(b[1:]), "text": text,
        })
    assert [len(bytes.fromhex(v["message"])) for v in valid][1::2] == [RECON_MIN_M, RECON_MAX_M]

    neg = []

    def add(reason: str, case: str, text: str, receiver: str, peer: str, expect_role: str) -> None:
        expect = expect_of(expect_role)
        try:
            opened(text, receiver, peer, expect)
        except PayloadReject as r:
            assert r.reason == reason, f"{case}: {r}"
            neg.append({"case": case, "reason": reason, "receiver": receiver, "peer": peer,
                        "expect": expect, "text": text})
            return
        raise AssertionError(f"accepted: {case}")

    def sealed(p: dict, sender: str | None = None, receiver: str | None = None, **kw) -> str:
        return b45encode(seal(p, sender or p["role"], receiver or other_of[p["role"]], **kw)[2])

    def raw(b: bytes) -> str:
        return b45encode(b)

    ok = seal(offer, "initiator", "responder")[2]
    short = seal(shortest, "initiator", "responder")[2]
    long = seal(longest, "responder", "initiator")[2]
    tampered = bytearray(ok)
    tampered[-1] ^= 1
    first = offer["candidates"][1]

    add("malformed", "not base45", "bb8", "responder", "initiator", "initiator")
    add("malformed", "empty", "", "responder", "initiator", "initiator")
    add("version", "version 0", raw(bytes([0]) + ok[1:]), "responder", "initiator", "initiator")
    add("version", "version 1", raw(bytes([1]) + ok[1:]), "responder", "initiator", "initiator")
    add("version", "version 2", raw(bytes([2]) + ok[1:]), "responder", "initiator", "initiator")
    add("version", "version 4", raw(bytes([4]) + ok[1:]), "responder", "initiator", "initiator")
    add("version", "version 2 and nothing else", raw(b"\x02"), "responder", "initiator", "initiator")
    add("malformed", "version 3 and no m", raw(b"\x03"), "responder", "initiator", "initiator")
    add("malformed", "m one byte shorter than the shortest", raw(short[:-1]), "responder", "initiator", "initiator")
    add("malformed", "m one byte longer than the longest", raw(long + b"\x00"), "initiator", "responder", "responder")
    add("not-from-peer", "a byte of m changed", raw(bytes(tampered)), "responder", "initiator", "initiator")
    add("not-from-peer", "from another device of the vault", sealed(offer, sender="other"),
        "responder", "initiator", "initiator")
    add("not-from-peer", "from the picked peer, to another device", sealed(offer, receiver="other"),
        "responder", "initiator", "initiator")
    add("not-from-peer", "of another vault", sealed(offer, vault=RECON_OTHER_VAULT),
        "responder", "initiator", "initiator")
    add("not-from-peer", "from the picked peer's static key under another vault's K_syncPsk",
        sealed(offer, sync_psk=RECON_OTHER_SYNC_PSK), "responder", "initiator", "initiator")
    add("not-from-peer", "the responder's payload sealed as the initiator's", sealed(answer, role="initiator"),
        "initiator", "responder", "responder")
    add("not-from-peer", "an initiator payload where the responder's is expected", sealed(offer, receiver="initiator",
        sender="responder"), "initiator", "responder", "responder")
    add("not-from-peer", "the picked peer's key is this device's own", sealed(offer),
        "responder", "responder", "initiator")
    add("malformed", "reserved flag bit 3, the pairing's holdsVault", sealed({**offer, "reservedBits": 0x08}),
        "responder", "initiator", "initiator")
    add("malformed", "reserved flag bit 7", sealed({**offer, "reservedBits": 0x80}), "responder", "initiator", "initiator")
    add("malformed", "setup 3", sealed({**answer, "setupBits": 3}), "initiator", "responder", "responder")
    add("malformed", "initiator with setup active", sealed({**offer, "setupBits": 1}), "responder", "initiator", "initiator")
    add("malformed", "responder with setup actpass", sealed({**answer, "setupBits": 0}), "initiator", "responder", "responder")
    add("malformed", "role responder in flags, sealed as the initiator's",
        sealed({**answer}, sender="initiator", receiver="responder", role="initiator"), "responder", "initiator", "initiator")
    add("malformed", "ufrag of 3 characters", sealed({**offer, "ufrag": "Lh7"}), "responder", "initiator", "initiator")
    add("malformed", "pwd with a space", sealed({**offer, "pwd": "aB3+/cD4eF5gH6iJ7kL8m o"}),
        "responder", "initiator", "initiator")
    add("malformed", "no candidate", sealed({**offer, "candidates": [], "trailing": seq(0, 7)}),
        "responder", "initiator", "initiator")
    add("malformed", "9 candidates", sealed({**offer, "candidates": [first] * 9}), "responder", "initiator", "initiator")
    add("malformed", "candidate kind 5", sealed({**offer, "candidates": [{**first, "kindByte": 5}]}),
        "responder", "initiator", "initiator")
    add("malformed", "port 0", sealed({**offer, "candidates": [{**first, "port": 0}]}), "responder", "initiator", "initiator")
    add("malformed", "a byte after the last field", sealed({**offer, "trailing": b"\x00"}),
        "responder", "initiator", "initiator")
    add("malformed", "the responder's answer for another session", sealed({**answer, "sessionId": seq(0x41, 16)}),
        "initiator", "responder", "responder")

    return {
        "description": "sync-protocol.md section 4: the reconnection payload v3, one Noise_Kpsk0 message "
                       "(Noise_Kpsk0_25519_ChaChaPoly_BLAKE2b) in base45; section 11.1: messages",
        "reconnection": {
            "vaultId": h(VAULT_ID),
            "syncPskKey": h(RECON_SYNC_PSK),
            "otherSyncPskKey": h(RECON_OTHER_SYNC_PSK),
            "minMessageLength": RECON_MIN_M,
            "maxMessageLength": RECON_MAX_M,
            "devices": {name: {"staticSecret": h(sk), "publicKey": h(pk[name])} for name, sk in RECON_KEYS.items()},
            "valid": valid,
            "invalid": neg,
        },
        "messages": sync_message_vectors(),
    }


# --- attachments.md section 2: attachment blobs -------------------------------------------------

BLOB_KEY = seq(0x60, 32)
BLOB_MAX_SIZE = 10_485_760


class BlobReject(Exception):
    pass


def blob_length(size: int) -> int:
    return 24 + size + 17 * (size // BV_CHUNK + 1)


def blob_seal(pt: bytes, key: bytes = BLOB_KEY) -> bytes:
    st = bindings.crypto_secretstream_xchacha20poly1305_state()
    sh = bindings.crypto_secretstream_xchacha20poly1305_init_push(st, key)
    parts = bv_chunks(pt)
    tags = [T_MESSAGE] * (len(parts) - 1) + [T_FINAL]
    return sh + b"".join(
        bindings.crypto_secretstream_xchacha20poly1305_push(st, part, None, tag) for part, tag in zip(parts, tags)
    )


def blob_open(blob: bytes, key: bytes, size: int) -> bytes:
    """Reference reader of attachments.md section 2."""
    if not 1 <= size <= BLOB_MAX_SIZE or len(blob) != blob_length(size):
        raise BlobReject("length")
    st = bindings.crypto_secretstream_xchacha20poly1305_state()
    try:
        bindings.crypto_secretstream_xchacha20poly1305_init_pull(st, blob[:24], key)
    except Exception as e:
        raise BlobReject("header") from e
    full = size // BV_CHUNK
    out = b""
    for i in range(full + 1):
        start = 24 + i * (BV_CHUNK + 17)
        chunk = blob[start:start + BV_CHUNK + 17] if i < full else blob[start:]
        try:
            msg, tag = bindings.crypto_secretstream_xchacha20poly1305_pull(st, chunk, None)
        except Exception as e:
            raise BlobReject("chunk") from e
        if tag != (T_MESSAGE if i < full else T_FINAL):
            raise BlobReject("tag")
        out += msg
    return out


def blob_vectors() -> dict:
    valid = []
    for size in (1, BV_CHUNK, BV_CHUNK + 1):
        pt = bv_filler(size)
        blob = blob_seal(pt)
        assert len(blob) == blob_length(size) and blob_open(blob, BLOB_KEY, size) == pt
        valid.append({"size": size, "blob": b64(blob), "blobId": blake2b(blob, 32).hex()})
    assert blob_length(1) == MIN_BLOB and blob_length(BLOB_MAX_SIZE) == MAX_BLOB
    two = base64.b64decode(valid[2]["blob"])
    rejected = [
        {"case": "stream header byte changed", "base": 2, "flip": 0},
        {"case": "first chunk byte changed", "base": 2, "flip": 100},
        {"case": "final chunk byte changed", "base": 2, "flip": len(two) - 1},
        {"case": "final chunk dropped", "base": 2, "keep": 24 + BV_CHUNK + 17},
        {"case": "byte appended", "base": 2, "append": "00"},
        {"case": "wrong key", "base": 0, "key": seq(0x61, 32).hex()},
        {"case": "size one byte larger", "base": 1, "size": BV_CHUNK + 1},
        {"case": "size one byte smaller", "base": 2, "size": BV_CHUNK},
    ]
    for c in rejected:
        b = bytearray(base64.b64decode(valid[c["base"]]["blob"]))
        if "flip" in c:
            b[c["flip"]] ^= 1
        if "keep" in c:
            b = b[:c["keep"]]
        if "append" in c:
            b += bytes.fromhex(c["append"])
        try:
            blob_open(bytes(b), bytes.fromhex(c.get("key", BLOB_KEY.hex())), c.get("size", valid[c["base"]]["size"]))
            raise AssertionError(f"accepted: {c['case']}")
        except BlobReject:
            pass
    return {
        "description": "attachments.md section 2: blobs under `key`, plaintext bytes (i * 31 + 7) & 0xff",
        "key": BLOB_KEY.hex(),
        "valid": valid,
        "rejected": rejected,
    }


def main() -> None:
    v: dict = {"recordFormatVersion": RECORD_FORMAT_VERSION, "generator": "tests/vectors/generate.py"}

    # subkeys
    k_vkwrap = kdf(MASTER_KEY, 1, "bvmaster")
    k_version = kdf(MASTER_KEY, 2, "bvmaster")
    k_readmission = kdf(MASTER_KEY, 3, "bvmaster")
    k_localconfig = kdf(MASTER_KEY, 4, "bvmaster")
    k_syncpsk = kdf(MASTER_KEY, 5, "bvmaster")
    k_relaytopic = kdf(MASTER_KEY, 6, "bvmaster")
    recovery_kek = kdf(PHRASE_ENTROPY, 1, "bvrphras")
    k_envelope = kdf(recovery_kek, 1, "bvrckek_")
    keyslot_seed = kdf(recovery_kek, 2, "bvrckek_")
    keyslot_pk, keyslot_sk = bindings.crypto_box_seed_keypair(keyslot_seed)
    xwing_seed = kdf(recovery_kek, 3, "bvrckek_")
    xwing_pk = xwing_keypair(xwing_seed)
    prf_kek = kdf(PRF_OUTPUT, 1, "bvprfkek")
    keystore_kek = kdf(KEYSTORE_SECRET, 1, "bvkskek_")

    # layout
    aad_live = record_aad(RT_ITEM, ITEM_ID, KEY_EPOCH, HLC, False)
    aad_deleted = record_aad(RT_ITEM, ITEM_ID, KEY_EPOCH, HLC, True)
    assert len(aad_live) == 105
    v["layout"] = {
        "fields": [
            {"values": ["", "61", "0001"], "layout": h(layout(b"", b"a", u16(1)))},
            {"values": ["6276"], "layout": h(layout(b"bv"))},
        ],
        "recordAad": [
            {
                "recordFormatVersion": 1, "recordType": RT_ITEM, "vaultId": h(VAULT_ID), "recordId": h(ITEM_ID),
                "keyEpoch": KEY_EPOCH, "hlc": {"physicalMs": HLC[0], "counter": HLC[1], "deviceId": h(HLC[2])},
                "deleted": d, "aad": h(a),
            }
            for d, a in ((False, aad_live), (True, aad_deleted))
        ],
        "localAad": [
            {"purpose": p, "vaultId": h(VAULT_ID), "localConfigId": h(LOCAL_CONFIG_ID), "aad": h(local_aad(p))}
            for p in ("bv.v1.mk-wrap.device-kek", "bv.v1.mk-wrap.prf-kek", "bv.v1.mk-wrap.keystore-kek",
                      "bv.v1.local-config")
        ],
    }

    # kdf
    v["kdf"] = {
        "masterKey": h(MASTER_KEY),
        "phraseEntropy": h(PHRASE_ENTROPY),
        "prfOutput": h(PRF_OUTPUT),
        "keystoreSecret": h(KEYSTORE_SECRET),
        "subkeys": [
            {"parent": "masterKey", "context": "bvmaster", "id": 1, "name": "vaultKeyWrap", "key": h(k_vkwrap)},
            {"parent": "masterKey", "context": "bvmaster", "id": 2, "name": "versionId", "key": h(k_version)},
            {"parent": "masterKey", "context": "bvmaster", "id": 3, "name": "readmission", "key": h(k_readmission)},
            {"parent": "masterKey", "context": "bvmaster", "id": 4, "name": "localConfig", "key": h(k_localconfig)},
            {"parent": "masterKey", "context": "bvmaster", "id": 5, "name": "syncPsk", "key": h(k_syncpsk)},
            {"parent": "masterKey", "context": "bvmaster", "id": 6, "name": "relayTopic", "key": h(k_relaytopic)},
            {"parent": "phraseEntropy", "context": "bvrphras", "id": 1, "name": "recoveryKek", "key": h(recovery_kek)},
            {"parent": "recoveryKek", "context": "bvrckek_", "id": 1, "name": "envelope", "key": h(k_envelope)},
            {"parent": "recoveryKek", "context": "bvrckek_", "id": 2, "name": "keyslotSeed", "key": h(keyslot_seed)},
            {"parent": "recoveryKek", "context": "bvrckek_", "id": 3, "name": "keyslotXWingSeed", "key": h(xwing_seed)},
            {"parent": "prfOutput", "context": "bvprfkek", "id": 1, "name": "prfKek", "key": h(prf_kek)},
            {"parent": "keystoreSecret", "context": "bvkskek_", "id": 1, "name": "keystoreKek", "key": h(keystore_kek)},
        ],
        "keyslotKeyPair": {"seed": h(keyslot_seed), "publicKey": h(keyslot_pk), "secretKey": h(keyslot_sk)},
        "keyslotXWingKeyPair": {"seed": h(xwing_seed), "publicKey": h(xwing_pk)},
    }

    v["xwing"] = xwing_vectors()

    # ids
    version_id = blake2b(layout(ITEM_ID, u64(HLC[0]), u32(HLC[1]), HLC[2]), 16, key=k_version)
    vk_record_id = blake2b(layout(label("bv.v1.recordid.vault-key"), u32(KEY_EPOCH)), 16)
    env_record_id = blake2b(layout(label("bv.v1.recordid.recovery-envelope"), VAULT_ID), 16)
    v["ids"] = {
        "deviceId": {"staticSecretKey": h(STATIC_SK), "staticPublicKey": h(STATIC_PK), "deviceId": h(DEVICE_ID)},
        "versionId": {
            "versionIdKey": h(k_version), "itemId": h(ITEM_ID),
            "hlc": {"physicalMs": HLC[0], "counter": HLC[1], "deviceId": h(HLC[2])}, "versionId": h(version_id),
        },
        "vaultKeyRecordId": {"keyEpoch": KEY_EPOCH, "recordId": h(vk_record_id)},
        "recoveryEnvelopeRecordId": {"vaultId": h(VAULT_ID), "recordId": h(env_record_id)},
    }

    # bip39
    m = Mnemonic("english")
    words = m.to_mnemonic(PHRASE_ENTROPY)
    assert len(words.split()) == 24 and m.to_entropy(words) == PHRASE_ENTROPY
    typed = "  " + words.upper().replace(" ", "   \t") + "\n"
    bad_checksum = " ".join(words.split()[:-1] + [w for w in m.wordlist if w != words.split()[-1]][:1])
    assert not m.check(bad_checksum)
    v["bip39"] = {
        "entropy": h(PHRASE_ENTROPY), "mnemonic": words, "recoveryKek": h(recovery_kek),
        "envelopeKey": h(k_envelope), "keyslotPublicKey": h(keyslot_pk),
        "keyslotXWingPublicKey": h(xwing_pk),
        "acceptedInput": typed,
        "rejectedInput": [
            {"case": "bad checksum", "input": bad_checksum},
            {"case": "23 words", "input": " ".join(words.split()[:23])},
            {"case": "word not in list", "input": " ".join(words.split()[:23] + ["blindvault"])},
        ],
    }

    # argon2id
    decomposed = "pa\u0308ssword\u00a0correct horse"
    nfc_bytes = normalize_password(decomposed)
    assert nfc_bytes == "p\u00e4ssword correct horse".encode("utf-8")
    salt = seq(0xF0, 16)
    ops, mem = 2, 64 * 1024 * 1024
    dkek = pwhash.argon2id.kdf(32, nfc_bytes, salt, opslimit=ops, memlimit=mem)
    v["argon2id"] = {
        "passwordAsTyped": decomposed, "passwordNormalizedUtf8": h(nfc_bytes), "salt": h(salt),
        "normalization": [
            {"input": "cafe\u0301", "output": h(normalize_password("cafe\u0301"))},
            {"input": "a\u00a0b\u2003c", "output": h(normalize_password("a\u00a0b\u2003c"))},
        ],
        "rejectedPasswords": ["", " \u00a0\t\u3000", "abc\u0007def", "line\nbreak"],
        "opslimit": ops, "memlimit": mem, "deviceKek": h(dkek),
        "acceptedRange": {"memlimit": [64 * 1024 * 1024, 256 * 1024 * 1024], "opslimit": [2, 64]},
        "rejectedParameters": [
            {"memlimit": 32 * 1024 * 1024, "opslimit": 2},
            {"memlimit": 512 * 1024 * 1024, "opslimit": 2},
            {"memlimit": 64 * 1024 * 1024, "opslimit": 1},
            {"memlimit": 64 * 1024 * 1024, "opslimit": 65},
        ],
    }

    # pad
    v["pad"] = [{"length": n, "padded": h(pad(bytes([0x41]) * n))} for n in (0, 1, 255, 256, 257)]

    # records (a fresh record key per write, section 9.3)
    content = {"templateId": "login", "templateVersion": 1, "title": "Example"}
    content_cbor = cbor(content)
    rk_item, rk_purged, rk_env = RECORD_KEY, record_key(1), record_key(2)
    item_env = envelope(
        RT_ITEM, ITEM_ID, KEY_EPOCH, HLC, False,
        wk=sealed_cbor(seal(VAULT_KEY, aad_live, rk_item, nonce(1))),
        ct=sealed_cbor(seal(rk_item, aad_live, pad(content_cbor), nonce(2))),
    )
    purged_env = envelope(
        RT_ITEM, ITEM_ID, KEY_EPOCH, HLC, True,
        wk=sealed_cbor(seal(VAULT_KEY, aad_deleted, rk_purged, nonce(3))),
        ct=sealed_cbor(seal(rk_purged, aad_deleted, b"", nonce(4))),
    )
    assert len(purged_env["ct"]["c"]) == 16
    vk_hlc = (1_760_000_000_000, 0, DEVICE_ID)
    vk_aad = record_aad(RT_VAULT_KEY, vk_record_id, KEY_EPOCH, vk_hlc, False)
    vk_env = envelope(
        RT_VAULT_KEY, vk_record_id, KEY_EPOCH, vk_hlc, False,
        ct=sealed_cbor(seal(k_vkwrap, vk_aad, VAULT_KEY, nonce(5))),
    )
    assert len(vk_env["ct"]["c"]) == 48

    env_hlc = (1_760_000_000_000, 1, DEVICE_ID)
    env_aad = record_aad(RT_RECOVERY_ENVELOPE, env_record_id, KEY_EPOCH, env_hlc, False)
    metadata = {"keyslotPublicKey": keyslot_pk, "phraseCreatedAt": 1_760_000_000_000, "phraseId": PHRASE_ID}
    rec_env = envelope(
        RT_RECOVERY_ENVELOPE, env_record_id, KEY_EPOCH, env_hlc, False,
        mk=sealed_cbor(seal(k_envelope, env_aad, MASTER_KEY, nonce(6))),
        wk=sealed_cbor(seal(VAULT_KEY, env_aad, rk_env, nonce(7))),
        ct=sealed_cbor(seal(rk_env, env_aad, pad(cbor(metadata)), nonce(8))),
    )

    # The same Recovery Envelope as above for an envelope written after D337: its metadata holds
    # keyslotXWingPublicKey, not keyslotPublicKey. Own record key and nonces, so it does not repeat `rec_env`.
    metadata_xwing = {"keyslotXWingPublicKey": xwing_pk, "phraseCreatedAt": 1_760_000_000_000, "phraseId": PHRASE_ID}
    rk_env_xwing = record_key(3)
    rec_env_xwing = envelope(
        RT_RECOVERY_ENVELOPE, env_record_id, KEY_EPOCH, env_hlc, False,
        mk=sealed_cbor(seal(k_envelope, env_aad, MASTER_KEY, nonce(13))),
        wk=sealed_cbor(seal(VAULT_KEY, env_aad, rk_env_xwing, nonce(14))),
        ct=sealed_cbor(seal(rk_env_xwing, env_aad, pad(cbor(metadata_xwing)), nonce(15))),
    )

    def flip_last(sealed):
        c = bytearray(sealed["c"]); c[-1] ^= 1
        return {"n": sealed["n"], "c": bytes(c)}

    def flip_first(sealed):
        c = bytearray(sealed["c"]); c[0] ^= 1
        return {"n": sealed["n"], "c": bytes(c)}

    other_vault = record_aad(RT_ITEM, ITEM_ID, KEY_EPOCH, HLC, False, vault_id=seq(0xA1, 16))
    later_hlc = record_aad(RT_ITEM, ITEM_ID, KEY_EPOCH, (HLC[0] + 1, HLC[1], HLC[2]), False)
    env_later = record_aad(RT_RECOVERY_ENVELOPE, env_record_id, KEY_EPOCH, (env_hlc[0] + 1, env_hlc[1], env_hlc[2]), False)
    must_not_open = [
        ("item wk under the deleted=true AAD", VAULT_KEY, aad_deleted, item_env["wk"]),
        ("item ct under another vaultId", rk_item, other_vault, item_env["ct"]),
        ("item wk under keyEpoch 2", VAULT_KEY, record_aad(RT_ITEM, ITEM_ID, 2, HLC, False), item_env["wk"]),
        ("item ct under a later hlc", rk_item, later_hlc, item_env["ct"]),
        ("item ct under recordType Folder", rk_item, record_aad(RT_FOLDER, ITEM_ID, KEY_EPOCH, HLC, False), item_env["ct"]),
        ("item ct with its tag flipped", rk_item, aad_live, flip_last(item_env["ct"])),
        ("item ct with its first ciphertext byte flipped", rk_item, aad_live, flip_first(item_env["ct"])),
        ("item wk with its tag flipped", VAULT_KEY, aad_live, flip_last(item_env["wk"])),
        ("recovery envelope mk under a later hlc", k_envelope, env_later, rec_env["mk"]),
        ("recovery envelope mk opened as wk (Vault Key)", VAULT_KEY, env_aad, rec_env["mk"]),
        ("recovery envelope wk opened as mk (envelope key)", k_envelope, env_aad, rec_env["wk"]),
    ]
    for _, key, aad, sealed in must_not_open:
        assert not opens(key, aad, sealed)
    v["records"] = {
        "vaultKey": h(VAULT_KEY), "vaultKeyWrapKey": h(k_vkwrap), "envelopeKey": h(k_envelope),
        "maxCiphertextLength": MAX_CT, "itemCap": ITEM_CAP, "maxEnvelopeLength": MAX_ENVELOPE,
        "item": {"recordKey": h(rk_item), "content": content, "contentCbor": h(content_cbor), "aad": h(aad_live),
                 "envelope": h(cbor(item_env))},
        "purgedTombstone": {"recordKey": h(rk_purged), "aad": h(aad_deleted), "envelope": h(cbor(purged_env))},
        "vaultKeyRecord": {"hlc": {"physicalMs": vk_hlc[0], "counter": vk_hlc[1], "deviceId": h(vk_hlc[2])},
                           "aad": h(vk_aad), "envelope": h(cbor(vk_env))},
        "recoveryEnvelope": {"recordKey": h(rk_env), "masterKey": h(MASTER_KEY),
                             "hlc": {"physicalMs": env_hlc[0], "counter": env_hlc[1], "deviceId": h(env_hlc[2])},
                             "metadataCbor": h(cbor(metadata)), "aad": h(env_aad), "envelope": h(cbor(rec_env))},
        "recoveryEnvelopeXWing": {"recordKey": h(rk_env_xwing), "masterKey": h(MASTER_KEY),
                                  "hlc": {"physicalMs": env_hlc[0], "counter": env_hlc[1], "deviceId": h(env_hlc[2])},
                                  "metadataCbor": h(cbor(metadata_xwing)), "aad": h(env_aad),
                                  "envelope": h(cbor(rec_env_xwing))},
        "mustNotOpen": [
            {"case": c, "key": h(key), "aad": h(aad), "n": h(sealed["n"]), "c": h(sealed["c"])}
            for c, key, aad, sealed in must_not_open
        ],
    }

    # local wraps
    lc_part = LOCAL_ENCRYPTED_PART
    assert classify_local_encrypted(lc_part) == "valid"
    v["local"] = {
        "deviceKek": h(dkek), "prfKek": h(prf_kek), "keystoreKek": h(keystore_kek), "localConfigKey": h(k_localconfig),
        "mkWrapDeviceKek": {k: h(x) for k, x in seal(dkek, local_aad("bv.v1.mk-wrap.device-kek"), MASTER_KEY, nonce(9)).items()},
        "mkWrapPrfKek": {k: h(x) for k, x in seal(prf_kek, local_aad("bv.v1.mk-wrap.prf-kek"), MASTER_KEY, nonce(10)).items()},
        "mkWrapKeystoreKek": {k: h(x) for k, x in seal(keystore_kek, local_aad("bv.v1.mk-wrap.keystore-kek"), MASTER_KEY,
                                                        nonce(12)).items()},
        "encryptedPart": {"plaintextCbor": h(cbor(lc_part)),
                          **{k: h(x) for k, x in seal(k_localconfig, local_aad("bv.v1.local-config"), pad(cbor(lc_part)), nonce(11)).items()}},
    }
    dk_wrap = seal(dkek, local_aad("bv.v1.mk-wrap.device-kek"), MASTER_KEY, nonce(9))
    ks_wrap = seal(keystore_kek, local_aad("bv.v1.mk-wrap.keystore-kek"), MASTER_KEY, nonce(12))
    local_must_not_open = [
        ("device-kek wrap under another localConfigId", dkek, dk_wrap,
         layout(label("bv.v1.mk-wrap.device-kek"), VAULT_ID, seq(0xB1, 16))),
        ("device-kek wrap under another vaultId", dkek, dk_wrap,
         layout(label("bv.v1.mk-wrap.device-kek"), seq(0xA1, 16), LOCAL_CONFIG_ID)),
        ("device-kek wrap under the prf-kek purpose", dkek, dk_wrap, local_aad("bv.v1.mk-wrap.prf-kek")),
        ("keystore-kek wrap under another localConfigId", keystore_kek, ks_wrap,
         layout(label("bv.v1.mk-wrap.keystore-kek"), VAULT_ID, seq(0xB1, 16))),
        ("keystore-kek wrap under another vaultId", keystore_kek, ks_wrap,
         layout(label("bv.v1.mk-wrap.keystore-kek"), seq(0xA1, 16), LOCAL_CONFIG_ID)),
        ("keystore-kek wrap under the prf-kek purpose", keystore_kek, ks_wrap, local_aad("bv.v1.mk-wrap.prf-kek")),
        ("keystore-kek wrap under the device-kek purpose", keystore_kek, ks_wrap, local_aad("bv.v1.mk-wrap.device-kek")),
        ("keystore-kek wrap with the key of another secret", kdf(seq(0x91, 32), 1, "bvkskek_"), ks_wrap,
         local_aad("bv.v1.mk-wrap.keystore-kek")),
    ]
    for _, key, wrap, aad in local_must_not_open:
        assert not opens(key, aad, wrap)
    v["local"]["mustNotOpen"] = [
        {"case": c, "key": h(key), "aad": h(aad), "n": h(wrap["n"]), "c": h(wrap["c"])}
        for c, key, wrap, aad in local_must_not_open
    ]

    # transcripts
    payload_i, payload_r = b"pairing payload initiator", b"pairing payload responder"
    fp_i, fp_r = seq(0x10, 32), seq(0x30, 32)
    recon_i, recon_r = b"reconnection payload initiator", b"reconnection payload responder"
    handshake_hash = seq(0x50, 64)
    prologue_xx = layout(label("bv.pairing.v3"), blake2b(payload_i, 32), blake2b(payload_r, 32), fp_i, fp_r)
    prologue_xk = layout(label("bv.sync.v3"), blake2b(recon_i, 32), blake2b(recon_r, 32), fp_i, fp_r)
    v["transcripts"] = {
        "dtlsFingerprintInitiator": h(fp_i), "dtlsFingerprintResponder": h(fp_r),
        "prologueXX": {"payloadInitiator": h(payload_i), "payloadResponder": h(payload_r), "prologue": h(prologue_xx)},
        "prologueXK": {
            "reconnectionInitiator": h(recon_i), "reconnectionResponder": h(recon_r), "prologue": h(prologue_xk),
        },
        "readmissionMac": [
            {"role": role, "handshakeHash": h(handshake_hash), "readmissionKey": h(k_readmission),
             "mac": h(blake2b(layout(label("bv.v1.readmission"), label(role), handshake_hash), 32, key=k_readmission))}
            for role in ("initiator", "responder")
        ],
    }
    # pairing-protocol.md section 6: the commitment to nonce_I and the SAS.
    nonce_i, nonce_r = seq(0x60, 32), seq(0x70, 32)
    # The first responder nonce of a fixed sequence whose SAS is below 1,000: three leading zeros.
    nonce_r_low = next(n for n in (blake2b(u32(k), 32) for k in range(100_000))
                       if sas_of(handshake_hash, nonce_i, n)[1] < 1000)
    v["transcripts"]["pairingCommitment"] = {
        "nonce": h(nonce_i), "commitment": h(blake2b(layout(label("bv.pairing.commit.v3"), nonce_i), 32)),
    }
    v["transcripts"]["sas"] = [
        {"handshakeHash": h(handshake_hash), "nonceInitiator": h(nonce_i), "nonceResponder": h(nr),
         "sasHash": h(sas_of(handshake_hash, nonce_i, nr)[0]), "sas": f"{sas_of(handshake_hash, nonce_i, nr)[1]:06d}"}
        for nr in (nonce_r, nonce_r_low)
    ]
    assert v["transcripts"]["sas"][1]["sas"].startswith("000")
    # crypto-spec.md section 13: the three psks (D337).
    pairing_secret, shared_secret = seq(0xE0, 32), seq(0x90, 32)

    def pairing_psk(secret: bytes, ss: bytes) -> bytes:
        return blake2b(layout(label("bv.pairing.psk.v3"), ss), 32, key=secret)

    def sync_psk(key: bytes, ss: bytes) -> bytes:
        return blake2b(layout(label("bv.sync.psk.v3"), ss), 32, key=key)

    v["transcripts"]["psk"] = {
        "pairing": {"pairingSecret": h(pairing_secret), "sharedSecret": h(shared_secret),
                    "psk": h(pairing_psk(pairing_secret, shared_secret))},
        "sync": {"syncPskKey": h(k_syncpsk), "sharedSecret": h(shared_secret),
                 "psk": h(sync_psk(k_syncpsk, shared_secret))},
        "reconnection": {"syncPskKey": h(k_syncpsk), "psk": h(reconnect_psk(k_syncpsk))},
    }
    # crypto-spec.md section 5: the vault's relay topic (D349), and that of another vault ID.
    def relay_topic(key: bytes, vault_id: bytes) -> bytes:
        return blake2b(layout(label("bv.relay.topic.v1"), vault_id), 32, key=key)

    other_vault_id = seq(0xC0, 16)
    v["transcripts"]["relayTopic"] = {
        "relayTopicKey": h(k_relaytopic), "vaultId": h(VAULT_ID), "topic": h(relay_topic(k_relaytopic, VAULT_ID)),
        "otherVaultId": h(other_vault_id), "otherTopic": h(relay_topic(k_relaytopic, other_vault_id)),
    }
    # sync-protocol.md section 4.2: prologue_K, and the Noise_Kpsk0 message of the first payload vector.
    sync = sync_vectors()
    first = sync["reconnection"]["valid"][0]
    v["transcripts"]["prologueK"] = [
        {"vaultId": h(VAULT_ID), "role": role, "prologue": h(reconnect_prologue(VAULT_ID, role))}
        for role in ("initiator", "responder")
    ]
    v["transcripts"]["noiseKpsk0"] = {
        "senderStatic": h(RECON_KEYS[first["sender"]]), "receiverStatic": h(RECON_KEYS[first["receiver"]]),
        "ephemeral": first["ephemeral"], "prologue": first["prologue"], "syncPskKey": h(RECON_SYNC_PSK),
        "psk": h(reconnect_psk(RECON_SYNC_PSK)),
        "payload": first["plaintext"], "message": first["message"],
    }
    # crypto-spec.md section 13: a whole hybrid handshake of each kind, under fixed keys (D337).
    v["transcripts"]["hybrid"] = [
        hybrid_vector(NOISE_XXPSK3, prologue_xx, {"pairingSecret": h(pairing_secret)},
                      lambda ss: pairing_psk(pairing_secret, ss), lambda ss: pairing_psk(seq(0xE1, 32), ss)),
        hybrid_vector(NOISE_XKPSK3, prologue_xk, {"syncPskKey": h(k_syncpsk)},
                      lambda ss: sync_psk(k_syncpsk, ss), lambda ss: sync_psk(RECON_OTHER_SYNC_PSK, ss)),
    ]

    # negative: each vector violates exactly one rule; every other part is valid, sealed under the
    # AAD of its own (mutated) header, so only the rule at expectedStep (crypto-spec §9.5) rejects it.
    try:
        bindings.sodium_unpad(bytes(PAD_BLOCK), PAD_BLOCK)
        raise AssertionError("all-zero block must fail sodium_unpad")
    except Exception as e:
        if isinstance(e, AssertionError):
            raise
    neg = []
    counter = iter(range(20, 250))

    def add(step, case, data):
        neg.append({"expectedStep": step, "case": case, "envelope": h(data)})

    def item(header=None, plaintext=None, vault_key=VAULT_KEY, rtype=RT_ITEM, extra=None, drop=()):
        hdr = {"v": RECORD_FORMAT_VERSION, "t": rtype, "id": ITEM_ID, "e": KEY_EPOCH, "hlc": list(HLC), "del": False}
        hdr.update(header or {})
        try:
            aad = record_aad(hdr["t"], hdr["id"], hdr["e"], tuple(hdr["hlc"]), bool(hdr["del"]), version=hdr["v"])
        except (struct.error, ValueError):
            aad = aad_live  # header not encodable in the AAD: rejected structurally before any AEAD
        rk = record_key(next(counter))
        pt = pad(content_cbor) if plaintext is None else plaintext
        env = {**hdr,
               "wk": sealed_cbor(seal(vault_key, aad, rk, nonce(next(counter)))),
               "ct": sealed_cbor(seal(rk, aad, pt, nonce(next(counter))))}
        env.update(extra or {})
        for k in drop:
            env.pop(k)
        return env

    good = cbor(item_env)
    pairs = sorted((cbor(k), cbor(x)) for k, x in item_env.items())
    # step 2: encoding
    add(2, "unsorted map keys", _head(5, len(pairs)) + b"".join(k + x for k, x in reversed(pairs)))
    add(2, "non-shortest uint for v", _head(5, len(pairs)) + b"".join(k + (b"\x18\x01" if k == cbor("v") else x) for k, x in pairs))
    add(2, "indefinite-length map", b"\xbf" + good[1:] + b"\xff")
    add(2, "trailing byte", good + b"\x00")
    add(2, "duplicate key", _head(5, len(pairs) + 1) + b"".join(k + x for k, x in pairs[:1]) + b"".join(k + x for k, x in pairs))
    # Sealed under the AAD of counter 0, which u32(-0) would also give: only the encoding rule refuses it.
    e = item({"hlc": [HLC[0], 0, HLC[2]]}); add(2, "hlc counter as -0 (0xf98000)", cbor({**e, "hlc": [HLC[0], -0.0, HLC[2]]}))
    e = item({"hlc": [0, HLC[1], HLC[2]]}); add(2, "hlc physicalMs as -0 (0xf98000)", cbor({**e, "hlc": [-0.0, HLC[1], HLC[2]]}))
    # step 3: structure
    add(3, "del as uint", cbor(item({"del": 0})))
    add(3, "unknown recordType 99", cbor(item({"t": 99})))
    add(3, "reserved recordType Template", cbor(item({"t": 7})))
    add(3, "unknown recordFormatVersion 2", cbor(item({"v": 2})))
    add(3, "keyEpoch 0", cbor(item({"e": 0})))
    add(3, "keyEpoch 2^32", cbor(item({"e": 2**32})))
    add(3, "recordId of 15 bytes", cbor(item({"id": ITEM_ID[:15]})))
    add(3, "hlc with 2 elements", cbor(item({"hlc": [HLC[0], HLC[1]]})))
    add(3, "hlc physicalMs above 2^53-1", cbor(item({"hlc": [2**53, HLC[1], HLC[2]]})))
    add(3, "hlc deviceId of 17 bytes", cbor(item({"hlc": [HLC[0], HLC[1], HLC[2] + b"\x00"]})))
    e = item(); add(3, "ct nonce of 23 bytes", cbor({**e, "ct": {"n": e["ct"]["n"][:23], "c": e["ct"]["c"]}}))
    e = item(); add(3, "wk ciphertext of 47 bytes", cbor({**e, "wk": {"n": e["wk"]["n"], "c": e["wk"]["c"][:47]}}))
    e = item(); add(3, "extra key inside ct", cbor({**e, "ct": {**e["ct"], "x": 1}}))
    add(3, "extra envelope key", cbor(item(extra={"x": 1})))
    add(3, "missing wk", cbor(item(drop=("wk",))))
    add(3, "Vault Key record with wk", cbor({**vk_env, "wk": item_env["wk"]}))
    add(3, "Item with mk", cbor(item(extra={"mk": rec_env["mk"]})))
    # step 4: deletion state not allowed for the type
    vk_del_aad = record_aad(RT_VAULT_KEY, vk_record_id, KEY_EPOCH, vk_hlc, True)
    add(4, "Vault Key record with del true",
        cbor({**vk_env, "del": True, "ct": sealed_cbor(seal(k_vkwrap, vk_del_aad, VAULT_KEY, nonce(next(counter))))}))
    # step 5: ciphertext lengths
    add(5, "padding length not a multiple of 256 (marker at 100 of 300 bytes)",
        cbor(item(plaintext=content_cbor + b"\x80" + bytes(300 - len(content_cbor) - 1))))
    vk_long = seal(k_vkwrap, vk_aad, VAULT_KEY + bytes(16), nonce(next(counter)))
    add(5, "Vault Key ct of 64 bytes", cbor({**vk_env, "ct": sealed_cbor(vk_long)}))
    # step 7: authentication
    add(7, "wk sealed under a Vault Key of an epoch not held (e = 2)", cbor(item({"e": 2}, vault_key=seq(0x21, 32))))
    e = item(); add(7, "ct tag flipped", cbor({**e, "ct": flip_last(e["ct"])}))
    add(7, "Recovery Envelope with wk and mk swapped", cbor({**rec_env, "wk": rec_env["mk"], "mk": rec_env["wk"]}))
    # step 8: plaintext
    add(8, "empty plaintext with del false", cbor(item(plaintext=b"")))
    add(8, "invalid padding (256 zero bytes)", cbor(item(plaintext=bytes(PAD_BLOCK))))
    add(8, "content is an array, not a map", cbor(item(plaintext=pad(cbor(["login"])))))
    bad_meta = {**metadata, "keyslotPublicKey": keyslot_pk[:31]}
    rk = record_key(next(counter))
    add(8, "Recovery Envelope keyslotPublicKey of 31 bytes",
        cbor({**rec_env, "wk": sealed_cbor(seal(VAULT_KEY, env_aad, rk, nonce(next(counter)))),
              "ct": sealed_cbor(seal(rk, env_aad, pad(cbor(bad_meta)), nonce(next(counter))))}))
    # step 8, D337: the metadata of a Recovery Envelope holds exactly one keyslot public key, of the right
    # length. Sealed with keys and nonces derived here, so the counter above is not consumed.
    def env_with_metadata(case: str, md: dict) -> None:
        tag = b"d337 negative " + case.encode("ascii")
        rk_n = blake2b(tag + b" record key", 32)
        add(8, case, cbor({**rec_env,
                           "wk": sealed_cbor(seal(VAULT_KEY, env_aad, rk_n, blake2b(tag + b" wk", 24))),
                           "ct": sealed_cbor(seal(rk_n, env_aad, pad(cbor(md)), blake2b(tag + b" ct", 24)))}))

    env_with_metadata("Recovery Envelope with both keyslot public keys", {**metadata, "keyslotXWingPublicKey": xwing_pk})
    env_with_metadata("Recovery Envelope with neither keyslot public key",
                      {k: x for k, x in metadata.items() if k != "keyslotPublicKey"})
    env_with_metadata("Recovery Envelope keyslotXWingPublicKey of 1215 bytes",
                      {**{k: x for k, x in metadata.items() if k != "keyslotPublicKey"},
                       "keyslotXWingPublicKey": xwing_pk[:1215]})
    # step 10: derived recordId
    wrong_vk_id = blake2b(layout(label("bv.v1.recordid.vault-key"), u32(2)), 16)
    wrong_vk_aad = record_aad(RT_VAULT_KEY, wrong_vk_id, KEY_EPOCH, vk_hlc, False)
    add(10, "Vault Key record whose recordId is that of epoch 2",
        cbor({**vk_env, "id": wrong_vk_id, "ct": sealed_cbor(seal(k_vkwrap, wrong_vk_aad, VAULT_KEY, nonce(next(counter))))}))
    iv_content = {"item": content, "itemId": ITEM_ID}
    add(10, "Item Version whose recordId is not its versionId",
        cbor(item({"id": seq(0x70, 16)}, plaintext=pad(cbor(iv_content)), rtype=RT_ITEM_VERSION)))
    iv_ok = item({"id": version_id}, plaintext=pad(cbor(iv_content)), rtype=RT_ITEM_VERSION)
    v["records"]["itemVersion"] = {"contentCbor": h(cbor(iv_content)), "envelope": h(cbor(iv_ok))}
    future = {**content, "x-future": [1.5, -3, None, 100000.5, 1e300, float("nan")]}
    future_env = item(plaintext=pad(cbor(future)))
    v["records"]["itemWithFutureContent"] = {"contentCbor": h(cbor(future)), "envelope": h(cbor(future_env))}
    collision_env = item({"id": vk_record_id})
    v["records"]["identityCollision"] = {
        "case": "valid Item whose recordId equals the Vault Key recordId of epoch 1: a different record (D158)",
        "recordId": h(vk_record_id), "envelope": h(cbor(collision_env)),
    }
    def raw_content(extra_value: bytes) -> bytes:
        items = sorted([(cbor(k), cbor(x)) for k, x in content.items()] + [(cbor("x-future"), extra_value)])
        return _head(5, len(items)) + b"".join(k + x for k, x in items)
    add(8, "content float 1.5 encoded as float64", cbor(item(plaintext=pad(raw_content(b"\xfb" + struct.pack(">d", 1.5))))))
    add(8, "content holding a tag", cbor(item(plaintext=pad(raw_content(b"\xc1\x00")))))
    add(8, "content holding undefined", cbor(item(plaintext=pad(raw_content(b"\xf7")))))
    add(8, "content NaN with a non-canonical payload", cbor(item(plaintext=pad(raw_content(b"\xf9\x7e\x01")))))

    # D260, checked here and listed by length below, since a vector would be over 1 MiB: content
    # above the record cap that padding lets through step 5, and a trashOperationId other than
    # 16 bytes, which counts toward the item cap.
    def notes_of(length: int) -> dict:
        n = RECORD_CAP - (len(cbor({**content, "notes": "x" * RECORD_CAP})) - length)
        sized = {**content, "notes": "x" * n}
        assert len(cbor(sized)) == length
        return sized
    by_length_checks = (
        (8, notes_of(RECORD_CAP + 1)),
        (9, {**content, "trashOperationId": bytes(ITEM_CAP - len(cbor(content)))}),
    )
    for step, sized in by_length_checks:
        try:
            verify(cbor(item(plaintext=pad(cbor(sized)))), VAULT_ID, {KEY_EPOCH: VAULT_KEY}, k_vkwrap, k_version)
            raise AssertionError(f"accepted a step {step} case")
        except Reject as r:
            assert r.step == step, f"rejected at step {r.step}, expected {step} ({r})"

    # every valid record passes the reference verifier; every negative vector fails at its step
    held = {KEY_EPOCH: VAULT_KEY}
    for name in ("item", "purgedTombstone", "vaultKeyRecord", "recoveryEnvelope", "recoveryEnvelopeXWing", "itemVersion",
                 "itemWithFutureContent", "identityCollision"):
        verify(bytes.fromhex(v["records"][name]["envelope"]), VAULT_ID, held, k_vkwrap, k_version)
    for n in neg:
        try:
            verify(bytes.fromhex(n["envelope"]), VAULT_ID, held, k_vkwrap, k_version)
            raise AssertionError(f"accepted: {n['case']}")
        except Reject as r:
            assert r.step == n["expectedStep"], f"{n['case']}: rejected at step {r.step}, expected {n['expectedStep']} ({r})"

    for n in neg:
        assert len(bytes.fromhex(n["envelope"])) <= MAX_ENVELOPE
    v["negative"] = {
        "envelopes": neg,
        "byLength": [
            {"expectedStep": 1, "case": "envelope longer than maxEnvelopeLength", "envelopeLength": MAX_ENVELOPE + 1},
            {"expectedStep": 5, "case": "ct.c longer than maxCiphertextLength", "ctLength": MAX_CT + 1},
            {"expectedStep": 9, "case": "item content longer than itemCap", "itemContentLength": ITEM_CAP + 1},
            {"expectedStep": 8, "case": "unpadded content longer than recordCap", "contentLength": RECORD_CAP + 1},
            {"expectedStep": 9, "case": "item content longer than itemCap through a trashOperationId other than 16 bytes",
             "itemContentLength": ITEM_CAP + 1},
        ],
    }

    real = [cbor(vk_env), cbor(rec_env), cbor(item_env)]
    real_xwing = [cbor(vk_env), cbor(rec_env_xwing), cbor(item_env)]
    backup = backup_vectors(real, keyslot_pk, metadata["phraseCreatedAt"], 1, xwing_pk)
    backup_v2 = backup_vectors(real, keyslot_pk, metadata["phraseCreatedAt"], 2, xwing_pk)
    backup_v3 = backup_vectors(real_xwing, keyslot_pk, metadata["phraseCreatedAt"], 3, xwing_pk, real)
    for path, data in ((OUT, v), (OUT_CONTENT, content_vectors()), (OUT_BACKUP, backup), (OUT_BACKUP_V2, backup_v2),
                       (OUT_BACKUP_V3, backup_v3),
                       (OUT_PAIRING, pairing_vectors()), (OUT_SYNC, sync), (OUT_BLOB, blob_vectors())):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
        print(f"wrote {path}")


if __name__ == "__main__":
    main()
