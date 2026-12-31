// The credential provider's decisions that need no Android object (android.md §7.3 to §7.7, D301, D303): who
// asks, what the provider window is told about the request, what it may answer, whether an app is bound to
// a domain by its `assetlinks.json`, and the response JSON written for Credential Manager. Pure Kotlin on org.json:
// JSON from outside (`requestJson`, an app's `clientDataJSON`, `assetlinks.json`) is parsed only once
// `strictObject` or `strictArray` has checked it is strict JSON, since Android's org.json reads more than JSON and
// Maven's, which the JVM tests run, differs from it (AD-02). The shell never sees a key: a signed response passes
// through it toward the caller that asked.
package io.github.allisson.blindvault

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URISyntaxException
import java.security.MessageDigest

/** The most UTF-8 bytes of the WebAuthn options JSON the window is given (§7.7). */
const val REQUEST_JSON_MAX = 64 * 1024

/** A SHA-256 digest: the `clientDataHash` of a privileged browser. */
const val CLIENT_DATA_HASH_LENGTH = 32

enum class RequestKind(val wire: String) {
    GET("get"),
    CREATE("create"),

    /** A password of a Login item (§7.6, D303). */
    PASSWORD("password"),

    /** An autofill request's fields, from a Login item (§8, D371). */
    FILL("fill"),

    /** An autofill request's fields, from a Card item: it may go to any app, so it never carries a login's (§8, D371). */
    CARD("card"),

    /** An autofill request's fields, from an Identity item: to any app, as a card's (§8, D371). */
    IDENTITY("identity"),

    /** A login typed on a site, which the user accepted to save: nothing goes out (§8, D372). */
    SAVE("save"),
}

/** A value an autofill request may ask for, and the kind of request that does (§7.7, D371). */
enum class FillField(val wire: String, val kind: RequestKind = RequestKind.FILL) {
    USER_NAME("userName"),
    PASSWORD("password"),
    CODE("code"),

    // A card's, asked with a `FieldShape`: never its PIN.
    NUMBER("number", RequestKind.CARD),
    CARDHOLDER("cardholder", RequestKind.CARD),
    EXPIRY("expiry", RequestKind.CARD),
    EXPIRY_MONTH("expiryMonth", RequestKind.CARD),
    EXPIRY_YEAR("expiryYear", RequestKind.CARD),
    CVV("cvv", RequestKind.CARD),

    // An identity's, asked with a `FieldShape`.
    NAME("name", RequestKind.IDENTITY),
    FIRST_NAME("firstName", RequestKind.IDENTITY),
    LAST_NAME("lastName", RequestKind.IDENTITY),
    EMAIL("email", RequestKind.IDENTITY),
    PHONE("phone", RequestKind.IDENTITY),
    BIRTH_DATE("birthDate", RequestKind.IDENTITY),
    ADDRESS("address", RequestKind.IDENTITY),
    ADDRESS_LINE1("addressLine1", RequestKind.IDENTITY),
}

/**
 * What a card's or an identity's field takes (§7.7, D371): the format of an expiry, the most characters, a list's
 * options, and whether an address may have several lines.
 */
data class FieldShape(val format: String?, val maxLength: Int?, val options: List<String>?, val multiline: Boolean = false)

/** The public-key DOM exceptions the window may ask for (§7.1 "Ending"). */
enum class DomError(val wire: String) {
    NOT_ALLOWED("NotAllowedError"),
    INVALID_STATE("InvalidStateError"),
}

/** Who asks (§7.3). */
sealed interface Caller {
    /** A privileged browser, and the origin it set: the site's. */
    data class Browser(val origin: String, val packageName: String) : Caller

    /** No origin set: a native app, with the SHA-256 of each signing certificate, lowercase hex. */
    data class App(val packageName: String, val certSha256: List<String>) : Caller

    /** An origin set by a caller outside the allowlist, or an allowlist `getOrigin` refused: nothing is served. */
    data object Refused : Caller
}

/**
 * The caller, from `CallingAppInfo.getOrigin(allowlist)` as `getOrigin`. An origin it returns is the
 * privileged browser's; `IllegalStateException`, an origin set by a caller outside the allowlist, and
 * `IllegalArgumentException`, a bad allowlist, refuse; `null` is an app, unless the caller did set an
 * origin (`originPopulated`), which is refused. An app that does not have exactly one current signer is
 * refused too: its `android:apk-key-hash` origin would name one of them (§7.3, D303).
 */
fun callerOf(
    packageName: String,
    signingCertificates: List<ByteArray>,
    originPopulated: Boolean,
    getOrigin: () -> String?,
): Caller {
    val origin = try {
        getOrigin()
    } catch (e: IllegalStateException) {
        return Caller.Refused
    } catch (e: IllegalArgumentException) {
        return Caller.Refused
    }
    if (origin != null) {
        val site = origin.removeSuffix("/")
        return if (site.isEmpty()) Caller.Refused else Caller.Browser(site, packageName)
    }
    if (originPopulated) return Caller.Refused
    if (signingCertificates.size != 1) return Caller.Refused
    return Caller.App(packageName, signingCertificates.map { sha256Hex(it) })
}

/**
 * Who gets entries and credentials: a privileged browser or an app, never a refused caller (§7.2, D303). Whether
 * an app is bound to a domain is checked in the window (§7.4), not here.
 */
fun servesCaller(caller: Caller): Boolean = caller !== Caller.Refused

/** The request the window is told about. */
class ProviderRequest(
    val kind: RequestKind,
    val caller: Caller,
    /** The WebAuthn options JSON of a passkey request; `null` for a password (§7.7). */
    val requestJson: String?,
    /** 32 bytes, from a privileged browser only. */
    val clientDataHash: ByteArray?,
    /** The fields of an autofill request, at least one; empty for any other. */
    val fields: Set<FillField> = emptySet(),
    /** A card or identity request's fields, each with what it takes; empty for any other. */
    val shapes: Map<FillField, FieldShape> = emptyMap(),
    /** What a save read from the page; `null` for any other. */
    val save: SaveRead? = null,
)

/** A save for the window (§8, D372). */
fun saveRequestOf(pending: PendingSave) = ProviderRequest(RequestKind.SAVE, pending.caller, null, null, save = pending.read)

/**
 * An autofill request for the window (§8, D371), of the kind its fields share: a card's or an identity's comes with
 * the `shapes`. `null` when the caller is refused or there is no field.
 */
fun fillRequestOf(caller: Caller, fields: Set<FillField>, shapes: Map<FillField, FieldShape> = emptyMap()): ProviderRequest? {
    val kind = fields.map { it.kind }.distinct().singleOrNull()
    return when {
        caller === Caller.Refused || kind == null -> null
        kind == RequestKind.FILL -> ProviderRequest(kind, caller, null, null, fields)
        else -> ProviderRequest(kind, caller, null, null, shapes = shapes)
    }
}

/**
 * The request for the window, `null` when the caller is refused, the options JSON of a passkey request is
 * missing or over its bound, or a browser passed no `clientDataHash` of 32 bytes: the activity then answers
 * `NotAllowedError` without loading the window. An app's `clientDataJSON` is the window's own, so it gets no
 * hash. A password request has neither options JSON nor hash: both are ignored, whoever asks (§7.7).
 */
fun providerRequestOf(kind: RequestKind, caller: Caller, requestJson: String?, clientDataHash: ByteArray?): ProviderRequest? {
    if (caller === Caller.Refused || kind == RequestKind.FILL || kind == RequestKind.SAVE || kind in TO_ANY_APP) return null
    if (kind == RequestKind.PASSWORD) return ProviderRequest(kind, caller, null, null)
    if (requestJson == null || requestJson.toByteArray(Charsets.UTF_8).size > REQUEST_JSON_MAX) return null
    val hash = if (caller is Caller.Browser) {
        if (clientDataHash == null || clientDataHash.size != CLIENT_DATA_HASH_LENGTH) return null
        clientDataHash
    } else {
        null
    }
    return ProviderRequest(kind, caller, requestJson, hash)
}

/** The answer to `provider-request` (§7.7): `requestJson` is absent for a password. */
fun providerRequestFields(request: ProviderRequest): JSONObject {
    val caller = JSONObject()
    when (val c = request.caller) {
        is Caller.Browser -> caller.put("kind", "browser").put("origin", c.origin).put("packageName", c.packageName)
        is Caller.App -> caller.put("kind", "app").put("packageName", c.packageName).put("certSha256", JSONArray(c.certSha256))
        Caller.Refused -> throw IllegalArgumentException("a refused caller gets no request")
    }
    val fields = JSONObject()
        .put("kind", request.kind.wire)
        .put("caller", caller)
    request.requestJson?.let { fields.put("requestJson", it) }
    request.clientDataHash?.let { fields.put("clientDataHash", base64url(it)) }
    if (request.shapes.isNotEmpty()) {
        val shaped = request.shapes.map { (field, shape) ->
            JSONObject().put("field", field.wire).also { json ->
                shape.format?.let { json.put("format", it) }
                shape.maxLength?.let { json.put("maxLength", it) }
                shape.options?.let { json.put("options", JSONArray(it)) }
                if (shape.multiline) json.put("multiline", true)
            }
        }
        fields.put("fields", JSONArray(shaped))
    }
    if (request.fields.isNotEmpty()) fields.put("fields", JSONArray(request.fields.map { it.wire }))
    request.save?.let { putSaveRead(fields, it) }
    return fields
}

/** What the activity answers Credential Manager, from the window's `provider-result` or its own failure. */
sealed interface CallerAnswer {
    /** Byte fields are canonical base64url without padding, within their bounds. */
    class Created(
        val id: String,
        val attestationObject: String,
        val authenticatorData: String,
        val publicKey: String,
        val publicKeyAlgorithm: Int,
        val clientDataJson: String?,
    ) : CallerAnswer

    class Asserted(
        val id: String,
        val authenticatorData: String,
        val signature: String,
        val userHandle: String,
        val clientDataJson: String?,
    ) : CallerAnswer

    /** The user name and password of the login the user picked, for a `GetCredentialResponse` (§7.6, D303). */
    class Password(val userName: String, val password: String) : CallerAnswer

    /** The values of an autofill request's fields, at least one (§8, D371). */
    class Fill(val values: Map<FillField, String>) : CallerAnswer

    /** The vault holds the login the user confirmed (§8, D372). */
    data object Saved : CallerAnswer

    /** The public-key DOM exception of that name. */
    data class Dom(val error: DomError) : CallerAnswer

    /** A cancellation exception: it ends the caller's call. */
    data object Cancelled : CallerAnswer

    /** "Use another authenticator": `RESULT_CANCELED`, and Android shows its sheet again. */
    data object UseAnother : CallerAnswer

    /** The shell could not read the request Credential Manager passed. Never from the window. */
    data object Unknown : CallerAnswer
}

// Byte bounds of §7.7, decoded.
private val ID_BYTES = 1..1023
private val USER_HANDLE_BYTES = 1..64
private val SIGNATURE_BYTES = 1..80
private val AUTHENTICATOR_DATA_BYTES = 37..1024
private val ATTESTATION_OBJECT_BYTES = 1..2048
private val PUBLIC_KEY_BYTES = 1..512
private val CLIENT_DATA_JSON_BYTES = 1..4096

/** ES256 and EdDSA, the algorithms the window signs with (§7.5). */
private val ALGORITHMS = setOf(-7L, -8L)

private const val CLIENT_DATA_JSON = "clientDataJSON"

/** The characters of a `password` result's `userName` and `password` (§7.7). */
private const val CREDENTIAL_TEXT_MAX = 16384

/** A one-time code of a `fill` result (§7.7). */
private val CODE = Regex("[0-9]{6,8}")

/**
 * The packages of Google's privileged list that are not browsers (`privileged-apps.txt`): trusted for
 * passkeys as listed, but never for the `webDomain` autofill reads, which only a browser sets for a site
 * (android.md §8, D309).
 */
val NOT_BROWSERS = setOf(
    "com.google.android.gms",
    "com.fido.fido2client",
    "com.oplus.credential",
    "com.citrix.Receiver",
    "io.github.jqssun.helium",
)

/** The allowlist's JSON without the entries of `NOT_BROWSERS`, in the same structure `getOrigin` takes. */
fun browsersOnly(allowlist: String): String {
    val json = JSONObject(allowlist)
    val apps = json.getJSONArray("apps")
    val kept = JSONArray()
    for (i in 0 until apps.length()) {
        val app = apps.getJSONObject(i)
        if (app.getJSONObject("info").getString("package_name") !in NOT_BROWSERS) kept.put(app)
    }
    return json.put("apps", kept).toString()
}

/**
 * The allowlist `getOrigin` takes for a request (§7.3, D336): `browsers` for a password, whose result names no
 * site, so only a browser's origin may pick one, as in autofill (§8, D309); the whole list for a passkey.
 */
fun allowlistFor(kind: RequestKind, all: String, browsers: String): String =
    if (kind == RequestKind.GET || kind == RequestKind.CREATE) all else browsers

/**
 * The `rpId` a passkey request's `requestJson` names: `rpId` for a get, `rp.id` for a create; `null` without one,
 * or when `requestJson` is not strict JSON (a repeated key included).
 */
fun requestRpId(kind: RequestKind, requestJson: String?): String? {
    val json = strictObject(requestJson ?: return null) ?: return null
    val rpId = when (kind) {
        RequestKind.GET -> json.opt("rpId")
        RequestKind.CREATE -> json.optJSONObject("rp")?.opt("id")
        RequestKind.PASSWORD, RequestKind.FILL, RequestKind.CARD, RequestKind.IDENTITY, RequestKind.SAVE -> null
    }
    return (rpId as? String)?.takeIf { it.isNotEmpty() }
}

/** What holds no URL to bind: the user picks it for the app the window names (§8, D371). */
private val TO_ANY_APP = setOf(RequestKind.CARD, RequestKind.IDENTITY)

/**
 * Whether an app's credential may go out (§7.4, AND-1): for a passkey, the `rpId` its request names is one of
 * the domains this request got `bound` for; for a password or a fill, whose result names no domain, any of them. A
 * browser's origin is the site's: nothing to check, nor for a card or an identity (`TO_ANY_APP`).
 */
private fun appBound(kind: RequestKind, caller: Caller, bound: Set<String>, requestJson: String?): Boolean {
    if (caller !is Caller.App || kind in TO_ANY_APP) return true
    if (kind == RequestKind.PASSWORD || kind == RequestKind.FILL) return bound.isNotEmpty()
    val rpId = requestRpId(kind, requestJson) ?: return false
    return rpId.lowercase() in bound
}

/**
 * The `rpId` a passkey result must be signed for (§7.7, D336): the one the request names, or, for a browser's
 * request that names none, its origin's host, as the window chooses (`extension.md` §7.2).
 */
private fun signedRpId(kind: RequestKind, caller: Caller, requestJson: String?): String? {
    requestRpId(kind, requestJson)?.let { return it }
    val origin = (caller as? Caller.Browser)?.origin ?: return null
    return try {
        URI(origin).host?.takeIf { it.isNotEmpty() }
    } catch (e: URISyntaxException) {
        null
    }
}

/** Whether `authenticatorData` starts with the `rpIdHash` of `rpId`: SHA-256 of its UTF-8 (D336). */
private fun signedFor(authenticatorData: String, rpId: String): Boolean {
    val data = decodeBase64url(authenticatorData, AUTHENTICATOR_DATA_BYTES.first, AUTHENTICATOR_DATA_BYTES.last) ?: return false
    val hash = MessageDigest.getInstance("SHA-256").digest(rpId.toByteArray(Charsets.UTF_8))
    return data.copyOfRange(0, hash.size).contentEquals(hash)
}

/**
 * `{"fmt": "none", "attStmt": {}, "authData": …}` up to the byte string's head, in the core deterministic CBOR
 * `packages/crypto/src/webauthn.ts` writes: three keys, sorted, `attStmt` empty.
 */
private val ATTESTATION_HEAD = byteArrayOf(
    0xa3.toByte(),
    0x63, 0x66, 0x6d, 0x74, 0x64, 0x6e, 0x6f, 0x6e, 0x65, // "fmt": "none"
    0x67, 0x61, 0x74, 0x74, 0x53, 0x74, 0x6d, 0x74, 0xa0.toByte(), // "attStmt": {}
    0x68, 0x61, 0x75, 0x74, 0x68, 0x44, 0x61, 0x74, 0x61, // "authData"
)

/**
 * Whether `attestationObject` is the window's `none` attestation object over `authenticatorData` (D336): the
 * one encoding `ATTESTATION_HEAD`, the byte string's head in its shortest form, then the authenticator data,
 * nothing after. Each value has one deterministic encoding, so equal bytes are that object and nothing else:
 * no other `fmt` or statement, no other key, order or length form, no trailing byte, and the `authData` a
 * relying party verifies is the `authenticatorData` checked for its `rpIdHash`.
 */
private fun attests(attestationObject: String, authenticatorData: String): Boolean {
    val att = decodeBase64url(attestationObject, ATTESTATION_OBJECT_BYTES.first, ATTESTATION_OBJECT_BYTES.last) ?: return false
    val data = decodeBase64url(authenticatorData, AUTHENTICATOR_DATA_BYTES.first, AUTHENTICATOR_DATA_BYTES.last) ?: return false
    // AUTHENTICATOR_DATA_BYTES starts at 37: a length of one byte (24 to 255) or two (256 to 65535).
    val head = if (data.size < 256) byteArrayOf(0x58, data.size.toByte()) else byteArrayOf(0x59, (data.size shr 8).toByte(), data.size.toByte())
    return att.contentEquals(ATTESTATION_HEAD + head + data)
}

/** `hex`, lowercase, as bytes. */
private fun hexBytes(hex: String): ByteArray = ByteArray(hex.length / 2) { hex.substring(2 * it, 2 * it + 2).toInt(16).toByte() }

/**
 * Whether an app's `clientDataJSON` is the window's for this request (§7.3, D336): a strict JSON object with
 * `type`, the request's `challenge` as it names it, and the app's `android:apk-key-hash` origin, no key repeated.
 */
private fun clientDataOf(clientDataJson: String, type: String, app: Caller.App, requestJson: String?): Boolean {
    val bytes = decodeBase64url(clientDataJson, CLIENT_DATA_JSON_BYTES.first, CLIENT_DATA_JSON_BYTES.last) ?: return false
    val cert = app.certSha256.singleOrNull() ?: return false
    val clientData = strictObject(String(bytes, Charsets.UTF_8)) ?: return false
    val challenge = strictObject(requestJson ?: return false)?.opt("challenge") as? String ?: return false
    return clientData.opt("type") == type &&
        clientData.opt("challenge") == challenge &&
        clientData.opt("origin") == "android:apk-key-hash:" + base64url(hexBytes(cert))
}

/**
 * `provider-result`'s `result` checked against the pending request and its caller (§7.7): the kind, each
 * key, every byte field canonical and bounded, `clientDataJSON` present for an app only. `bound` holds the
 * domains this request got a `bound` answer to `provider-assetlinks` for (§7.4): an app gets a passkey only
 * for the `rpId` its `requestJson` names, when bound, and a password only once a domain is bound. A passkey
 * result is signed for the request's `rpId`, a `created` result's attestation object is the `none` one over its
 * `authenticatorData`, and an app's `clientDataJSON` has the request's type, challenge and the app's origin (D336). A `password` result belongs to a password request, which takes no `created`,
 * `asserted` or `error`. A `fill` result belongs to an autofill request and has values for its `fields` only, and a `card` or `identity` result to a request of that kind, each value as its shape takes it (D371).
 * `null` for anything else; the activity then answers `invalid` and ends with a
 * cancellation.
 */
fun parseCallerAnswer(
    result: JSONObject,
    kind: RequestKind,
    caller: Caller,
    bound: Set<String>,
    requestJson: String?,
    fields: Set<FillField> = emptySet(),
    shapes: Map<FillField, FieldShape> = emptyMap(),
): CallerAnswer? {
    if (caller === Caller.Refused) return null
    val keys = result.keys().asSequence().toSet()
    val app = caller is Caller.App
    val allowed = appBound(kind, caller, bound, requestJson)
    val clientData = if (app) setOf(CLIENT_DATA_JSON) else emptySet()
    // What the window signed: for the request's rpId, and, for an app, over its own clientDataJSON (AN-1).
    val signed = { authenticatorData: String, clientDataJson: String?, type: String ->
        val rpId = signedRpId(kind, caller, requestJson)
        rpId != null && signedFor(authenticatorData, rpId) &&
            (caller !is Caller.App || (clientDataJson != null && clientDataOf(clientDataJson, type, caller, requestJson)))
    }
    return when (result.opt("kind") as? String) {
        "created" -> {
            if (kind != RequestKind.CREATE || !allowed) return null
            if (keys != setOf("kind", "id", "attestationObject", "authenticatorData", "publicKey", "publicKeyAlgorithm") + clientData) return null
            CallerAnswer.Created(
                id = field(result, "id", ID_BYTES) ?: return null,
                attestationObject = field(result, "attestationObject", ATTESTATION_OBJECT_BYTES) ?: return null,
                authenticatorData = field(result, "authenticatorData", AUTHENTICATOR_DATA_BYTES) ?: return null,
                publicKey = field(result, "publicKey", PUBLIC_KEY_BYTES) ?: return null,
                publicKeyAlgorithm = integer(result.opt("publicKeyAlgorithm"))?.takeIf { it in ALGORITHMS }?.toInt() ?: return null,
                clientDataJson = if (app) field(result, CLIENT_DATA_JSON, CLIENT_DATA_JSON_BYTES) ?: return null else null,
            ).takeIf { attests(it.attestationObject, it.authenticatorData) && signed(it.authenticatorData, it.clientDataJson, "webauthn.create") }
        }
        "asserted" -> {
            if (kind != RequestKind.GET || !allowed) return null
            if (keys != setOf("kind", "id", "authenticatorData", "signature", "userHandle") + clientData) return null
            CallerAnswer.Asserted(
                id = field(result, "id", ID_BYTES) ?: return null,
                authenticatorData = field(result, "authenticatorData", AUTHENTICATOR_DATA_BYTES) ?: return null,
                signature = field(result, "signature", SIGNATURE_BYTES) ?: return null,
                userHandle = field(result, "userHandle", USER_HANDLE_BYTES) ?: return null,
                clientDataJson = if (app) field(result, CLIENT_DATA_JSON, CLIENT_DATA_JSON_BYTES) ?: return null else null,
            ).takeIf { signed(it.authenticatorData, it.clientDataJson, "webauthn.get") }
        }
        "password" -> {
            if (kind != RequestKind.PASSWORD || !allowed) return null
            if (keys != setOf("kind", "userName", "password")) return null
            CallerAnswer.Password(
                userName = credentialText(result, "userName") ?: return null,
                password = credentialText(result, "password") ?: return null,
            )
        }
        "fill" -> {
            if (kind != RequestKind.FILL || !allowed) return null
            val asked = fields.filter { it.wire in keys }
            if (asked.isEmpty() || keys != asked.map { it.wire }.toSet() + "kind") return null
            CallerAnswer.Fill(
                asked.associateWith { field ->
                    credentialText(result, field.wire)?.takeIf { field != FillField.CODE || CODE.matches(it) } ?: return null
                },
            )
        }
        "card", "identity" -> {
            if (kind !in TO_ANY_APP || result.opt("kind") != kind.wire) return null
            val asked = shapes.filterKeys { it.wire in keys }
            if (asked.isEmpty() || keys != asked.keys.map { it.wire }.toSet() + "kind") return null
            CallerAnswer.Fill(
                asked.mapValues { (field, shape) ->
                    credentialText(result, field.wire)?.takeIf { valueFits(field, shape, it) } ?: return null
                },
            )
        }
        "error" -> {
            if ((kind != RequestKind.GET && kind != RequestKind.CREATE) || keys != setOf("kind", "name")) return null
            when (result.opt("name") as? String) {
                DomError.NOT_ALLOWED.wire -> CallerAnswer.Dom(DomError.NOT_ALLOWED)
                // A create only: a get has no excluded credential to name.
                DomError.INVALID_STATE.wire -> if (kind == RequestKind.CREATE) CallerAnswer.Dom(DomError.INVALID_STATE) else null
                else -> null
            }
        }
        "saved" -> if (kind == RequestKind.SAVE && keys == setOf("kind")) CallerAnswer.Saved else null
        "cancelled" -> if (keys == setOf("kind")) CallerAnswer.Cancelled else null
        "browser" -> if (keys == setOf("kind")) CallerAnswer.UseAnother else null
        else -> null
    }
}

private val DIGITS = Regex("[0-9]+")

private val DATE = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
private val LINE_BREAK = Regex("[\\r\\n]")

/** Whether a card's or an identity's value is one its field takes (§7.7): a list's own option, or a text of its form and length. */
private fun valueFits(field: FillField, shape: FieldShape, value: String): Boolean {
    if (shape.options != null) return shape.options.count { it == value } == 1
    if (shape.maxLength != null && value.length > shape.maxLength) return false
    if (!shape.multiline && LINE_BREAK.containsMatchIn(value)) return false
    if (shape.format != null) return Regex(shape.format.replace(Regex("[MY]"), "[0-9]")).matches(value)
    return when (field) {
        FillField.NUMBER, FillField.CVV -> DIGITS.matches(value)
        FillField.BIRTH_DATE -> DATE.matches(value)
        else -> true
    }
}

/** The text of a user name or password: 1 to 16384 characters. */
private fun credentialText(result: JSONObject, key: String): String? =
    (result.opt(key) as? String)?.takeIf { it.length in 1..CREDENTIAL_TEXT_MAX }

/** The text of a byte field when it is canonical base64url without padding and within `bytes`. */
private fun field(result: JSONObject, key: String, bytes: IntRange): String? {
    val text = result.opt(key) as? String ?: return null
    return if (decodeBase64url(text, bytes.first, bytes.last) != null) text else null
}

private val DOMAIN_LABEL = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?"
private val ASSETLINKS_DOMAIN = Regex("$DOMAIN_LABEL(\\.$DOMAIN_LABEL)+")
private const val DOMAIN_MAX = 253
private val ALL_DIGITS = Regex("[0-9]+")

/**
 * `domain` when the shell may fetch its `assetlinks.json` (§7.4, D303): a lowercase ASCII host name with a
 * dot, at most 253 characters, no trailing dot, and not an IP address (a last label of digits only). `null`
 * for anything else: the bridge then answers `invalid`.
 */
fun assetLinksDomain(text: String): String? {
    if (text.length > DOMAIN_MAX || !ASSETLINKS_DOMAIN.matches(text)) return null
    if (ALL_DIGITS.matches(text.substringAfterLast('.'))) return null
    return text
}

private const val GET_LOGIN_CREDS = "delegate_permission/common.get_login_creds"

/** The strings of a JSON array, anything else in it skipped; empty when `value` is no array. */
private fun strings(value: Any?): List<String> {
    val array = value as? JSONArray ?: return emptyList()
    return (0 until array.length()).mapNotNull { array.opt(it) as? String }
}

/**
 * Whether the `assetlinks.json` text binds the app (§7.4): a statement with the relation
 * `delegate_permission/common.get_login_creds` whose `android_app` target names `packageName` and lists
 * every one of `certSha256` (lowercase hex) among its `sha256_cert_fingerprints`, written with colons or not.
 * Anything that is not a strict JSON array of such statements (`strictArray`: no comment, no single quote, no
 * repeated key) binds nothing, and never throws.
 */
fun bindsApp(json: String, packageName: String, certSha256: List<String>): Boolean {
    if (certSha256.isEmpty()) return false
    val statements = strictArray(json) ?: return false
    return (0 until statements.length()).any { i ->
        val statement = statements.opt(i) as? JSONObject ?: return@any false
        val target = statement.opt("target") as? JSONObject ?: return@any false
        GET_LOGIN_CREDS in strings(statement.opt("relation")) &&
            target.opt("namespace") == "android_app" &&
            target.opt("package_name") == packageName &&
            strings(target.opt("sha256_cert_fingerprints")).map { it.replace(":", "").lowercase() }.containsAll(certSha256)
    }
}

/** What the window is told of an app's binding to a domain (§7.4). */
enum class Binding(val wire: String) {
    BOUND("bound"),
    UNBOUND("unbound"),
    REDIRECT("redirect"),
    NETWORK("network"),
}

/** Whether a `Content-Type` header names `application/json`, whatever its parameters or case. */
fun isJsonMediaType(contentType: String?): Boolean =
    contentType != null && contentType.substringBefore(';').trim().equals("application/json", ignoreCase = true)

/**
 * The binding from the response of the `assetlinks.json` fetch (§7.4): a `3xx` is a redirect, another status
 * or media type binds nothing, and a `null` body, which the fetcher passes when the size or the read failed,
 * is the network's. The fetcher fetches no body for a status other than `200`.
 */
fun bindingOf(status: Int, contentType: String?, body: String?, packageName: String, certSha256: List<String>): Binding = when {
    status in 300..399 -> Binding.REDIRECT
    status != 200 -> Binding.UNBOUND
    !isJsonMediaType(contentType) -> Binding.UNBOUND
    body == null -> Binding.NETWORK
    bindsApp(body, packageName, certSha256) -> Binding.BOUND
    else -> Binding.UNBOUND
}

private val TRANSPORTS = listOf("internal", "hybrid")

private fun credential(id: String, response: JSONObject, extensions: JSONObject): String =
    JSONObject()
        .put("id", id)
        .put("rawId", id)
        .put("type", "public-key")
        .put("authenticatorAttachment", "platform")
        .put("response", response)
        .put("clientExtensionResults", extensions)
        .toString()

/** The registration response JSON (§7.7): `credProps.rk` true, `transports` `["internal", "hybrid"]`. */
fun responseJson(answer: CallerAnswer.Created): String {
    val response = JSONObject()
        .put("attestationObject", answer.attestationObject)
        .put("authenticatorData", answer.authenticatorData)
        .put("transports", JSONArray(TRANSPORTS))
        .put("publicKey", answer.publicKey)
        .put("publicKeyAlgorithm", answer.publicKeyAlgorithm)
    answer.clientDataJson?.let { response.put(CLIENT_DATA_JSON, it) }
    return credential(answer.id, response, JSONObject().put("credProps", JSONObject().put("rk", true)))
}

/** The authentication response JSON (§7.7). */
fun responseJson(answer: CallerAnswer.Asserted): String {
    val response = JSONObject()
        .put("authenticatorData", answer.authenticatorData)
        .put("signature", answer.signature)
        .put("userHandle", answer.userHandle)
    answer.clientDataJson?.let { response.put(CLIENT_DATA_JSON, it) }
    return credential(answer.id, response, JSONObject())
}
