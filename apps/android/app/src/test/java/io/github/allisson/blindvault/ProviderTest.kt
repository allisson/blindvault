package io.github.allisson.blindvault

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.MessageDigest
import java.util.Base64

// android.md §7.3 to §7.7 (D301, D303): who asks, what the window is told, what the window may answer, and the
// response JSON the shell writes for Credential Manager.
class ProviderTest {
    private val browser = Caller.Browser("https://example.com", "com.android.chrome")
    private val app = Caller.App("org.example.app", listOf("ab".repeat(32)))

    private fun b64url(bytes: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    private fun field(length: Int, fill: Int = 1) = b64url(ByteArray(length) { fill.toByte() })

    private fun sha256(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))

    /** Authenticator data of `length` bytes whose `rpIdHash` is that of `rpId` (§7.7, D336). */
    private fun authData(length: Int, rpId: String = "example.com") =
        b64url(sha256(rpId).copyOf(32) + ByteArray(length - 32) { 3 })

    /** The `android:apk-key-hash` origin of `app`'s one certificate, whose SHA-256 is 32 bytes of 0xab. */
    private val appOrigin = "android:apk-key-hash:" + b64url(ByteArray(32) { 0xab.toByte() })

    /** The window's `clientDataJSON` for an app, padded with spaces to `length` bytes when asked. */
    private fun clientData(
        type: String,
        challenge: String = "AA",
        origin: String = appOrigin,
        length: Int? = null,
    ): String {
        val json = JSONObject().put("type", type).put("challenge", challenge).put("origin", origin).put("crossOrigin", false).toString()
        return b64url((if (length == null) json else json.padEnd(length)).toByteArray(Charsets.UTF_8))
    }

    private fun hex(text: String) = ByteArray(text.length / 2) { text.substring(2 * it, 2 * it + 2).toInt(16).toByte() }

    private fun bytesOf(b64: String) = Base64.getUrlDecoder().decode(b64)

    /** `{"fmt": "none", "attStmt": {}, "authData": h'…'}` before the byte string's head, as `webauthn.ts` writes it. */
    private val attestationHead = hex("a363666d74646e6f6e656761747453746d74a06861757468446174")

    /** The CBOR byte string of `data`, its length in the shortest form, or in `head` when given. */
    private fun bstr(data: ByteArray, head: ByteArray? = null) = (head ?: when {
        data.size < 24 -> byteArrayOf((0x40 + data.size).toByte())
        data.size < 256 -> byteArrayOf(0x58, data.size.toByte())
        else -> byteArrayOf(0x59, (data.size shr 8).toByte(), data.size.toByte())
    }) + data

    /** The `none` attestation object over the authenticator data `authData` (base64url), D336. */
    private fun attestation(authData: String) = b64url(attestationHead + hex("61") + bstr(bytesOf(authData)))

    private fun created(app: Boolean = false) = JSONObject()
        .put("kind", "created")
        .put("id", field(32))
        .put("attestationObject", attestation(authData(100)))
        .put("authenticatorData", authData(100))
        .put("publicKey", field(91, 4))
        .put("publicKeyAlgorithm", -7)
        .also { if (app) it.put("clientDataJSON", clientData("webauthn.create")) }

    private fun asserted(app: Boolean = false) = JSONObject()
        .put("kind", "asserted")
        .put("id", field(32))
        .put("authenticatorData", authData(37))
        .put("signature", field(70, 6))
        .put("userHandle", field(32, 7))
        .also { if (app) it.put("clientDataJSON", clientData("webauthn.get")) }

    /** The `requestJson` of a passkey request for `rpId`, as Credential Manager passes it; none for a password. */
    private fun requestJson(kind: RequestKind, rpId: String? = "example.com"): String? = when (kind) {
        RequestKind.PASSWORD, RequestKind.FILL, RequestKind.CARD, RequestKind.IDENTITY, RequestKind.SAVE -> null
        RequestKind.GET -> JSONObject().put("challenge", "AA").also { if (rpId != null) it.put("rpId", rpId) }.toString()
        RequestKind.CREATE -> JSONObject().put("challenge", "AA").put("rp", JSONObject().also { if (rpId != null) it.put("id", rpId) }).toString()
    }

    private fun parse(
        result: JSONObject,
        kind: RequestKind,
        caller: Caller,
        bound: Set<String> = setOf("example.com"),
        json: String? = requestJson(kind),
    ) = parseCallerAnswer(result, kind, caller, bound, json)

    private fun refused(
        result: JSONObject,
        kind: RequestKind,
        caller: Caller,
        bound: Set<String> = setOf("example.com"),
        json: String? = requestJson(kind),
    ) = assertNull(result.toString(), parse(result, kind, caller, bound, json))

    private fun password(userName: Any = "ana", password: Any = "hunter2") =
        JSONObject().put("kind", "password").put("userName", userName).put("password", password)

    // Caller

    private val certs = listOf(byteArrayOf(1, 2, 3), byteArrayOf(4, 5))
    private val oneCert = listOf(byteArrayOf(1, 2, 3))

    @Test
    fun aBrowserThatSetAnOriginInTheAllowlistIsTrusted() {
        assertEquals(
            Caller.Browser("https://example.com", "com.android.chrome"),
            callerOf("com.android.chrome", certs, true) { "https://example.com" },
        )
        // The origin is trusted as `getOrigin` returns it, even when the flag says nothing was set.
        assertEquals(
            Caller.Browser("https://example.com", "com.android.chrome"),
            callerOf("com.android.chrome", certs, false) { "https://example.com" },
        )
    }

    @Test
    fun stripsOneTrailingSlashFromTheOrigin() {
        assertEquals(
            Caller.Browser("https://example.com", "p"),
            callerOf("p", certs, true) { "https://example.com/" },
        )
        assertEquals(
            Caller.Browser("https://example.com:8443", "p"),
            callerOf("p", certs, true) { "https://example.com:8443/" },
        )
    }

    @Test
    fun refusesAnOriginSetByACallerOutsideTheAllowlist() {
        assertEquals(Caller.Refused, callerOf("p", certs, true) { throw IllegalStateException("not privileged") })
    }

    @Test
    fun refusesABadAllowlist() {
        assertEquals(Caller.Refused, callerOf("p", certs, true) { throw IllegalArgumentException("bad json") })
        assertEquals(Caller.Refused, callerOf("p", certs, false) { throw IllegalArgumentException("bad json") })
    }

    @Test
    fun refusesAnOriginPopulatedWithNoOrigin() {
        assertEquals(Caller.Refused, callerOf("p", certs, true) { null })
    }

    @Test
    fun refusesAnEmptyOrigin() {
        assertEquals(Caller.Refused, callerOf("p", certs, true) { "" })
        assertEquals(Caller.Refused, callerOf("p", certs, true) { "/" })
    }

    @Test
    fun aCallerWithNoOriginIsAnAppWithItsCertificatesSha256() {
        val caller = callerOf("org.example.app", oneCert, false) { null }
        assertEquals(Caller.App("org.example.app", listOf(sha256Hex(byteArrayOf(1, 2, 3)))), caller)
        caller as Caller.App
        for (hash in caller.certSha256) assertTrue(hash, Regex("^[0-9a-f]{64}$").matches(hash))
    }

    @Test
    fun anAppWithNoSignerOrMoreThanOneIsRefused() {
        assertEquals(Caller.Refused, callerOf("org.example.app", emptyList(), false) { null })
        assertEquals(Caller.Refused, callerOf("org.example.app", certs, false) { null })
        assertEquals(Caller.Refused, callerOf("org.example.app", certs + byteArrayOf(6), false) { null })
        assertTrue(callerOf("org.example.app", oneCert, false) { null } is Caller.App)
    }

    @Test
    fun aBrowserIsServedWhateverItsSigners() {
        assertEquals(Caller.Browser("https://example.com", "p"), callerOf("p", certs, true) { "https://example.com" })
        assertEquals(Caller.Browser("https://example.com", "p"), callerOf("p", emptyList(), true) { "https://example.com" })
    }

    @Test
    fun aBrowserAndAnAppAreServedARefusedCallerIsNot() {
        assertTrue(servesCaller(browser))
        assertTrue(servesCaller(app))
        assertFalse(servesCaller(Caller.Refused))
    }

    // provider-request

    private val hash = ByteArray(32) { it.toByte() }

    @Test
    fun answersTheWindowAGetFromABrowser() {
        val request = providerRequestOf(RequestKind.GET, browser, """{"challenge":"x"}""", hash)!!
        val fields = providerRequestFields(request)
        assertEquals(setOf("kind", "caller", "requestJson", "clientDataHash"), fields.keys().asSequence().toSet())
        assertEquals("get", fields.getString("kind"))
        assertEquals("""{"challenge":"x"}""", fields.getString("requestJson"))
        assertEquals(b64url(hash), fields.getString("clientDataHash"))
        val caller = fields.getJSONObject("caller")
        assertEquals(setOf("kind", "origin", "packageName"), caller.keys().asSequence().toSet())
        assertEquals("browser", caller.getString("kind"))
        assertEquals("https://example.com", caller.getString("origin"))
        assertEquals("com.android.chrome", caller.getString("packageName"))
    }

    @Test
    fun answersTheWindowACreateAndAnAppWithNoClientDataHash() {
        val create = providerRequestFields(providerRequestOf(RequestKind.CREATE, browser, "{}", hash)!!)
        assertEquals("create", create.getString("kind"))
        val fromApp = providerRequestFields(providerRequestOf(RequestKind.GET, app, "{}", null)!!)
        assertEquals(setOf("kind", "caller", "requestJson"), fromApp.keys().asSequence().toSet())
        val caller = fromApp.getJSONObject("caller")
        assertEquals(setOf("kind", "packageName", "certSha256"), caller.keys().asSequence().toSet())
        assertEquals("app", caller.getString("kind"))
        assertEquals("org.example.app", caller.getString("packageName"))
        assertEquals(JSONArray(listOf("ab".repeat(32))).toString(), caller.getJSONArray("certSha256").toString())
    }

    @Test
    fun anAppGetsNoClientDataHashEvenIfOneIsPassed() {
        val request = providerRequestOf(RequestKind.GET, app, "{}", hash)!!
        assertNull(request.clientDataHash)
        assertFalse(providerRequestFields(request).has("clientDataHash"))
    }

    @Test
    fun refusesABrowserRequestWithoutAClientDataHashOf32Bytes() {
        assertNull(providerRequestOf(RequestKind.GET, browser, "{}", null))
        assertNull(providerRequestOf(RequestKind.GET, browser, "{}", ByteArray(31)))
        assertNull(providerRequestOf(RequestKind.GET, browser, "{}", ByteArray(33)))
        assertNull(providerRequestOf(RequestKind.CREATE, browser, "{}", ByteArray(0)))
    }

    @Test
    fun refusesARefusedCaller() {
        assertNull(providerRequestOf(RequestKind.GET, Caller.Refused, "{}", hash))
        assertNull(providerRequestOf(RequestKind.PASSWORD, Caller.Refused, null, null))
    }

    @Test
    fun aPasswordRequestIgnoresTheJsonAndTheHashWhoeverAsks() {
        for (caller in listOf(browser, app)) {
            for ((json, h) in listOf<Pair<String?, ByteArray?>>(null to null, "{}" to hash, "x".repeat(REQUEST_JSON_MAX + 1) to ByteArray(3))) {
                val request = providerRequestOf(RequestKind.PASSWORD, caller, json, h)!!
                assertNull(request.requestJson)
                assertNull(request.clientDataHash)
                val fields = providerRequestFields(request)
                assertEquals(setOf("kind", "caller"), fields.keys().asSequence().toSet())
                assertEquals("password", fields.getString("kind"))
            }
        }
    }

    @Test
    fun aPasskeyRequestNeedsItsJson() {
        assertNull(providerRequestOf(RequestKind.GET, browser, null, hash))
        assertNull(providerRequestOf(RequestKind.CREATE, app, null, null))
    }

    @Test
    fun boundsTheRequestJsonAt64KibOfUtf8() {
        assertNotNull(providerRequestOf(RequestKind.GET, browser, "x".repeat(REQUEST_JSON_MAX), hash))
        assertNull(providerRequestOf(RequestKind.GET, browser, "x".repeat(REQUEST_JSON_MAX + 1), hash))
        // Bytes, not characters: 32,769 two-byte characters are 65,538 bytes.
        assertNotNull(providerRequestOf(RequestKind.GET, browser, "é".repeat(REQUEST_JSON_MAX / 2), hash))
        assertNull(providerRequestOf(RequestKind.GET, browser, "é".repeat(REQUEST_JSON_MAX / 2 + 1), hash))
    }

    // provider-result: what the window may answer

    @Test
    fun acceptsACreatedAndAnAssertedResult() {
        val c = parse(created(), RequestKind.CREATE, browser) as CallerAnswer.Created
        assertEquals(field(32), c.id)
        assertEquals(attestation(authData(100)), c.attestationObject)
        assertEquals(authData(100), c.authenticatorData)
        assertEquals(field(91, 4), c.publicKey)
        assertEquals(-7, c.publicKeyAlgorithm)
        assertNull(c.clientDataJson)
        val withClientData = parse(created(app = true), RequestKind.CREATE, app) as CallerAnswer.Created
        assertEquals(clientData("webauthn.create"), withClientData.clientDataJson)
        val a = parse(asserted(), RequestKind.GET, browser) as CallerAnswer.Asserted
        assertEquals(field(70, 6), a.signature)
        assertEquals(field(32, 7), a.userHandle)
        assertNull(a.clientDataJson)
        val appAsserted = parse(asserted(app = true), RequestKind.GET, app) as CallerAnswer.Asserted
        assertEquals(clientData("webauthn.get"), appAsserted.clientDataJson)
        assertEquals(-8, (parse(created().put("publicKeyAlgorithm", -8), RequestKind.CREATE, browser) as CallerAnswer.Created).publicKeyAlgorithm)
    }

    @Test
    fun acceptsErrorCancelledAndBrowserForBothPasskeyKinds() {
        for (kind in listOf(RequestKind.GET, RequestKind.CREATE)) {
            assertEquals(
                CallerAnswer.Dom(DomError.NOT_ALLOWED),
                parse(JSONObject().put("kind", "error").put("name", "NotAllowedError"), kind, browser),
            )
            assertEquals(CallerAnswer.Cancelled, parse(JSONObject().put("kind", "cancelled"), kind, browser))
            assertEquals(CallerAnswer.UseAnother, parse(JSONObject().put("kind", "browser"), kind, browser))
        }
        assertEquals(
            CallerAnswer.Dom(DomError.INVALID_STATE),
            parse(JSONObject().put("kind", "error").put("name", "InvalidStateError"), RequestKind.CREATE, browser),
        )
    }

    @Test
    fun checksTheKindAgainstThePendingRequest() {
        refused(created(), RequestKind.GET, browser)
        refused(asserted(), RequestKind.CREATE, browser)
        refused(JSONObject().put("kind", "error").put("name", "InvalidStateError"), RequestKind.GET, browser)
    }

    @Test
    fun aPasswordRequestTakesCancelledAndBrowserOnly() {
        for (caller in listOf(browser, app)) {
            assertEquals(CallerAnswer.Cancelled, parse(JSONObject().put("kind", "cancelled"), RequestKind.PASSWORD, caller, bound = emptySet()))
            assertEquals(CallerAnswer.UseAnother, parse(JSONObject().put("kind", "browser"), RequestKind.PASSWORD, caller, bound = emptySet()))
            refused(JSONObject().put("kind", "error").put("name", "NotAllowedError"), RequestKind.PASSWORD, caller)
            refused(JSONObject().put("kind", "error").put("name", "InvalidStateError"), RequestKind.PASSWORD, caller)
            refused(created(app = caller is Caller.App), RequestKind.PASSWORD, caller)
            refused(asserted(app = caller is Caller.App), RequestKind.PASSWORD, caller)
        }
    }

    @Test
    fun acceptsAPasswordForAPasswordRequest() {
        val fromBrowser = parse(password(), RequestKind.PASSWORD, browser, bound = emptySet()) as CallerAnswer.Password
        assertEquals("ana", fromBrowser.userName)
        assertEquals("hunter2", fromBrowser.password)
        val fromApp = parse(password(), RequestKind.PASSWORD, app, bound = setOf("example.com")) as CallerAnswer.Password
        assertEquals("ana", fromApp.userName)
        assertEquals("hunter2", fromApp.password)
        val longest = "p".repeat(16384)
        assertNotNull(parse(password(longest, longest), RequestKind.PASSWORD, app))
        assertNotNull(parse(password("u", "p"), RequestKind.PASSWORD, app))
    }

    @Test
    fun refusesAPasswordForAPasskeyRequest() {
        refused(password(), RequestKind.GET, browser)
        refused(password(), RequestKind.CREATE, browser)
        refused(password(), RequestKind.GET, app)
        refused(password(), RequestKind.CREATE, app)
    }

    @Test
    fun refusesAPasswordWithOtherKeysOrBadStrings() {
        refused(password().put("extra", 1), RequestKind.PASSWORD, browser)
        refused(password().apply { remove("userName") }, RequestKind.PASSWORD, browser)
        refused(password().apply { remove("password") }, RequestKind.PASSWORD, browser)
        refused(JSONObject().put("kind", "password"), RequestKind.PASSWORD, browser)
        refused(password(userName = ""), RequestKind.PASSWORD, browser)
        refused(password(password = ""), RequestKind.PASSWORD, browser)
        refused(password(userName = "u".repeat(16385)), RequestKind.PASSWORD, browser)
        refused(password(password = "p".repeat(16385)), RequestKind.PASSWORD, browser)
        for (value in listOf<Any>(7, true, 1.5, JSONArray(), JSONObject(), JSONObject.NULL)) {
            refused(password(userName = value), RequestKind.PASSWORD, browser)
            refused(password(password = value), RequestKind.PASSWORD, browser)
        }
    }

    // A card's autofill request (§8, D371, CRYPTO-INV-036)

    private val shapes = mapOf(
        FillField.NUMBER to FieldShape(null, 16, null),
        FillField.CARDHOLDER to FieldShape(null, null, null),
        FillField.EXPIRY to FieldShape("MM/YY", null, null),
        FillField.EXPIRY_MONTH to FieldShape("MM", null, listOf("Month", "1", "2", "2")),
        FillField.CVV to FieldShape(null, 4, null),
    )

    private fun card(vararg values: Pair<String, Any>) = JSONObject().put("kind", "card").also { for ((k, v) in values) it.put(k, v) }

    private fun parseCard(
        result: JSONObject, card: Map<FillField, FieldShape> = shapes, caller: Caller = browser, kind: RequestKind = RequestKind.CARD,
    ) = parseCallerAnswer(result, kind, caller, emptySet(), null, allFields, card)

    @Test
    fun aCardRequestNamesWhatEachFieldTakes() {
        val asked = fillRequestOf(browser, shapes.keys, shapes)!!
        assertEquals(RequestKind.CARD, asked.kind)
        val fields = providerRequestFields(asked)
        assertEquals(setOf("kind", "caller", "fields"), fields.keys().asSequence().toSet())
        assertEquals("card", fields.getString("kind"))
        val list = fields.getJSONArray("fields")
        assertEquals(5, list.length())
        assertEquals("number", list.getJSONObject(0).getString("field"))
        assertEquals(16, list.getJSONObject(0).getInt("maxLength"))
        assertEquals(setOf("field"), list.getJSONObject(1).keys().asSequence().toSet())
        assertEquals("MM/YY", list.getJSONObject(2).getString("format"))
        assertEquals(4, list.getJSONObject(3).getJSONArray("options").length())
        assertNull(fillRequestOf(Caller.Refused, shapes.keys, shapes))
        assertNull(providerRequestOf(RequestKind.CARD, browser, "{}", hash))
    }

    @Test
    fun aCardResultHasOnlyValuesItsFieldsTake() {
        val answer = parseCard(card("number" to "4111111111111111", "expiryMonth" to "1")) as CallerAnswer.Fill
        assertEquals(mapOf(FillField.NUMBER to "4111111111111111", FillField.EXPIRY_MONTH to "1"), answer.values)
        assertNotNull(parseCard(card("cardholder" to "ANA B", "expiry" to "05/30", "cvv" to "123")))
        for (bad in listOf(
            card(), card("number" to "4111 1111"), card("number" to "41111111111111111"), card("cvv" to "12a"), card("cvv" to ""),
            card("expiry" to "05/2030"), card("expiry" to "5/30"), card("expiryMonth" to "3"), card("expiryMonth" to "2"),
            card("expiryYear" to "2030"), card("pin" to "1234"), card("cvv" to "123", "pin" to "1234"), card("cvv" to 123),
        )) assertNull("$bad", parseCard(bad))
    }

    @Test
    fun aCardAndALoginNeverAnswerEachOthersRequest() {
        val result = card("cvv" to "123")
        for (kind in RequestKind.entries - RequestKind.CARD) assertNull("$kind", parseCard(result, kind = kind))
        assertNull(parseCard(card("password" to "p")))
        assertNull(parseCard(fill("password" to "p")))
        assertNull(parseCard(password()))
        assertNull(parseCard(JSONObject().put("kind", "error").put("name", "NotAllowedError")))
        assertEquals(CallerAnswer.Cancelled, parseCard(JSONObject().put("kind", "cancelled")))
    }

    @Test
    fun aCardNeedsNoBindingAndNeverGoesToARefusedCaller() {
        assertNotNull(parseCard(card("cvv" to "123"), caller = app))
        assertNull(parseCard(card("cvv" to "123"), caller = Caller.Refused))
    }

    // An identity's autofill request (§8, D371, CRYPTO-INV-036)

    private val identityShapes = mapOf(
        FillField.NAME to FieldShape(null, 10, null),
        FillField.BIRTH_DATE to FieldShape(null, null, null),
        FillField.ADDRESS to FieldShape(null, null, null, multiline = true),
        FillField.ADDRESS_LINE1 to FieldShape(null, null, null),
        FillField.PHONE to FieldShape(null, null, listOf("1", "2", "2")),
    )

    private fun identity(vararg values: Pair<String, Any>) = JSONObject().put("kind", "identity").also { for ((k, v) in values) it.put(k, v) }

    private fun parseIdentity(result: JSONObject, caller: Caller = browser, kind: RequestKind = RequestKind.IDENTITY) =
        parseCallerAnswer(result, kind, caller, emptySet(), null, allFields, identityShapes)

    @Test
    fun anIdentityRequestNamesWhatEachFieldTakes() {
        val asked = fillRequestOf(app, identityShapes.keys, identityShapes)!!
        assertEquals(RequestKind.IDENTITY, asked.kind)
        val fields = providerRequestFields(asked)
        assertEquals(setOf("kind", "caller", "fields"), fields.keys().asSequence().toSet())
        assertEquals("identity", fields.getString("kind"))
        val list = fields.getJSONArray("fields")
        assertEquals(listOf("name", "birthDate", "address", "addressLine1", "phone"), (0 until 5).map { list.getJSONObject(it).getString("field") })
        assertEquals(true, list.getJSONObject(2).get("multiline"))
        for (i in listOf(0, 1, 3, 4)) assertEquals(false, list.getJSONObject(i).has("multiline"))
        assertNull(fillRequestOf(Caller.Refused, identityShapes.keys, identityShapes))
        assertNull(fillRequestOf(app, setOf(FillField.NAME, FillField.CVV), identityShapes))
        assertNull(providerRequestOf(RequestKind.IDENTITY, browser, "{}", hash))
    }

    @Test
    fun anIdentityResultHasOnlyValuesItsFieldsTake() {
        val answer = parseIdentity(identity("name" to "Ana Braga", "address" to "Rua A, 1\nRecife", "phone" to "1")) as CallerAnswer.Fill
        assertEquals(mapOf(FillField.NAME to "Ana Braga", FillField.ADDRESS to "Rua A, 1\nRecife", FillField.PHONE to "1"), answer.values)
        assertNotNull(parseIdentity(identity("birthDate" to "1990-05-04", "addressLine1" to "Rua A, 1")))
        for (bad in listOf(
            identity(), identity("name" to ""), identity("name" to "Ana Braga B"), identity("name" to "Ana\nB"), identity("name" to 7),
            identity("addressLine1" to "Rua A\nRecife"), identity("addressLine1" to "Rua A\rRecife"), identity("birthDate" to "04/05/1990"),
            identity("phone" to "2"), identity("phone" to "3"), identity("email" to "a@b.c"), identity("name" to "Ana", "email" to "a@b.c"),
            identity("name" to "Ana", "pin" to "1234"),
        )) assertNull("$bad", parseIdentity(bad))
    }

    @Test
    fun anIdentityAnswersOnlyItsOwnRequest() {
        val result = identity("name" to "Ana")
        for (kind in RequestKind.entries - RequestKind.IDENTITY) assertNull("$kind", parseIdentity(result, kind = kind))
        for (other in listOf(card("name" to "Ana"), card("cvv" to "123"), fill("password" to "p"), password())) assertNull("$other", parseIdentity(other))
        assertNull(parseCard(identity("cvv" to "123")))
        assertEquals(CallerAnswer.Cancelled, parseIdentity(JSONObject().put("kind", "cancelled")))
    }

    @Test
    fun anIdentityNeedsNoBindingAndNeverGoesToARefusedCaller() {
        assertNotNull(parseIdentity(identity("name" to "Ana"), caller = app))
        assertNull(parseIdentity(identity("name" to "Ana"), caller = Caller.Refused))
    }

    // An autofill request (§8, D371)

    private val allFields = setOf(FillField.USER_NAME, FillField.PASSWORD, FillField.CODE)

    private fun fill(vararg values: Pair<String, Any>) = JSONObject().put("kind", "fill").also { for ((k, v) in values) it.put(k, v) }

    private fun parseFill(
        result: JSONObject, fields: Set<FillField> = allFields, caller: Caller = browser, bound: Set<String> = emptySet(),
        kind: RequestKind = RequestKind.FILL,
    ) = parseCallerAnswer(result, kind, caller, bound, null, fields)

    @Test
    fun aFillRequestNamesItsFieldsAndNothingElse() {
        val fields = providerRequestFields(fillRequestOf(browser, setOf(FillField.PASSWORD, FillField.CODE))!!)
        assertEquals(setOf("kind", "caller", "fields"), fields.keys().asSequence().toSet())
        assertEquals("fill", fields.getString("kind"))
        assertEquals("""["password","code"]""", fields.getJSONArray("fields").toString())
        assertNull(fillRequestOf(browser, emptySet()))
        assertNull(fillRequestOf(Caller.Refused, allFields))
        // Credential Manager never asks for one.
        assertNull(providerRequestOf(RequestKind.FILL, browser, "{}", hash))
    }

    @Test
    fun aFillResultHasValuesForTheRequestsFieldsOnly() {
        val answer = parseFill(fill("userName" to "ana", "code" to "123456")) as CallerAnswer.Fill
        assertEquals(mapOf(FillField.USER_NAME to "ana", FillField.CODE to "123456"), answer.values)
        assertNotNull(parseFill(fill("code" to "12345678")))
        assertNull(parseFill(fill()))
        assertNull(parseFill(fill("password" to "p"), fields = setOf(FillField.CODE)))
        assertNull(parseFill(fill("code" to "123456", "password" to "p"), fields = setOf(FillField.CODE)))
        assertNull(parseFill(fill("code" to "123456", "extra" to "x")))
        for (code in listOf<Any>("", "12345", "123456789", "12a456", "123 456", "123456\n", 123456)) {
            assertNull("$code", parseFill(fill("code" to code)))
        }
        for (text in listOf<Any>("", "p".repeat(16385), 7, JSONObject.NULL)) assertNull(parseFill(fill("password" to text)))
    }

    @Test
    fun aFillBelongsToAnAutofillRequestAndToABoundApp() {
        val result = fill("code" to "123456")
        for (kind in listOf(RequestKind.PASSWORD, RequestKind.GET, RequestKind.CREATE)) assertNull(parseFill(result, kind = kind))
        assertNull(parseFill(password()))
        assertNull(parseFill(JSONObject().put("kind", "error").put("name", "NotAllowedError")))
        assertEquals(CallerAnswer.Cancelled, parseFill(JSONObject().put("kind", "cancelled")))
        assertNull(parseFill(result, caller = app))
        assertNotNull(parseFill(result, caller = app, bound = setOf("example.com")))
    }

    @Test
    fun anAppGetsNoCredentialUntilItsDomainAnsweredBound() {
        refused(created(app = true), RequestKind.CREATE, app, bound = emptySet())
        refused(asserted(app = true), RequestKind.GET, app, bound = emptySet())
        refused(password(), RequestKind.PASSWORD, app, bound = emptySet())
        assertNotNull(parse(created(app = true), RequestKind.CREATE, app, bound = setOf("example.com")))
        assertNotNull(parse(asserted(app = true), RequestKind.GET, app, bound = setOf("example.com")))
        // A browser's origin is the site's: no binding to check.
        assertNotNull(parse(created(), RequestKind.CREATE, browser, bound = emptySet()))
        assertNotNull(parse(asserted(), RequestKind.GET, browser, bound = emptySet()))
        // What is not a credential needs no binding: an app may still decline.
        assertNotNull(parse(JSONObject().put("kind", "error").put("name", "NotAllowedError"), RequestKind.GET, app, bound = emptySet()))
        assertEquals(CallerAnswer.Cancelled, parse(JSONObject().put("kind", "cancelled"), RequestKind.GET, app, bound = emptySet()))
        assertEquals(CallerAnswer.UseAnother, parse(JSONObject().put("kind", "browser"), RequestKind.CREATE, app, bound = emptySet()))
    }

    @Test
    fun anAppGetsAPasskeyOnlyForTheRpIdItsRequestNamesAndThatAnsweredBound() {
        // Bound for another domain than the request's `rpId` (AND-1).
        refused(created(app = true), RequestKind.CREATE, app, bound = setOf("other.com"))
        refused(asserted(app = true), RequestKind.GET, app, bound = setOf("other.com"))
        assertNotNull(parse(asserted(app = true), RequestKind.GET, app, bound = setOf("other.com", "example.com")))
        // A request that names no `rpId` binds nothing.
        refused(asserted(app = true), RequestKind.GET, app, json = requestJson(RequestKind.GET, rpId = null))
        refused(created(app = true), RequestKind.CREATE, app, json = requestJson(RequestKind.CREATE, rpId = null))
        refused(asserted(app = true), RequestKind.GET, app, json = "not json")
        // A password names no domain in its result: any domain bound for this request lets it through (§7.4).
        assertNotNull(parse(password(), RequestKind.PASSWORD, app, bound = setOf("other.com")))
        // A browser's origin is the site's: no binding to check.
        assertNotNull(parse(asserted(), RequestKind.GET, browser, bound = emptySet(), json = requestJson(RequestKind.GET, rpId = null)))
    }

    @Test
    fun aPasskeyResultMustBeSignedForTheRequestsRpId() {
        // AN-1, D336: the authenticator data's rpIdHash is SHA-256 of the rpId the request names.
        refused(created(app = true).withAuthData(authData(100, "bank.example")), RequestKind.CREATE, app)
        refused(asserted(app = true).put("authenticatorData", authData(37, "bank.example")), RequestKind.GET, app)
        refused(created().withAuthData(authData(100, "bank.example")), RequestKind.CREATE, browser)
        refused(asserted().put("authenticatorData", authData(37, "bank.example")), RequestKind.GET, browser)
        // The rpId as the request names it, not lowercased.
        refused(asserted().put("authenticatorData", authData(37, "Example.com")), RequestKind.GET, browser)
        // A browser's get that names no rpId is signed for its origin's host.
        val noRpId = requestJson(RequestKind.GET, rpId = null)
        assertNotNull(parse(asserted(), RequestKind.GET, browser, json = noRpId))
        refused(asserted().put("authenticatorData", authData(37, "other.com")), RequestKind.GET, browser, json = noRpId)
    }

    @Test
    fun anAppsClientDataJsonMustBeTheWindowsForItsRequest() {
        // AN-1, D336: type, challenge and origin of clientDataJSON, for the request and the app that asked.
        refused(created(app = true).put("clientDataJSON", clientData("webauthn.get")), RequestKind.CREATE, app)
        refused(asserted(app = true).put("clientDataJSON", clientData("webauthn.create")), RequestKind.GET, app)
        refused(asserted(app = true).put("clientDataJSON", clientData("webauthn.get", challenge = "AQ")), RequestKind.GET, app)
        refused(created(app = true).put("clientDataJSON", clientData("webauthn.create", challenge = "AQ")), RequestKind.CREATE, app)
        val otherApp = "android:apk-key-hash:" + b64url(ByteArray(32) { 0xcd.toByte() })
        refused(asserted(app = true).put("clientDataJSON", clientData("webauthn.get", origin = otherApp)), RequestKind.GET, app)
        refused(asserted(app = true).put("clientDataJSON", clientData("webauthn.get", origin = "https://example.com")), RequestKind.GET, app)
        refused(asserted(app = true).put("clientDataJSON", b64url("not json".toByteArray())), RequestKind.GET, app)
        refused(asserted(app = true).put("clientDataJSON", b64url("[1]".toByteArray())), RequestKind.GET, app)
        // A request whose challenge is missing has nothing to match.
        refused(asserted(app = true), RequestKind.GET, app, json = JSONObject().put("rpId", "example.com").toString())
    }

    @Test
    fun readsOnlyStrictJsonFromTheCallerAndTheWindow() {
        // AD-02: Android's org.json reads each of these as the window's clientDataJSON or the request's rpId;
        // the shell reads JSON only (android.md §7.7, §13).
        val json = """{"type":"webauthn.get","challenge":"AA","origin":"$appOrigin"}"""
        assertNotNull(parse(asserted(app = true).put("clientDataJSON", b64url(json.toByteArray())), RequestKind.GET, app))
        for (bent in listOf(
            "$json // x",
            "$json x",
            "$json{}",
            json.replace("\"", "'"),
            json.replace("\"type\"", "type"),
            json.replace("\"type\":", "\"type\"=>"),
            json.replace(",\"challenge\"", ";\"challenge\""),
            // A repeated key: Android's keeps the last.
            json.replace("\"origin\":", "\"origin\":\"https://evil.example\",\"origin\":"),
            json.replace("\"type\":", "\"type\":\"webauthn.create\",\"type\":"),
        )) {
            assertNotEquals(json, bent)
            refused(asserted(app = true).put("clientDataJSON", b64url(bent.toByteArray())), RequestKind.GET, app)
        }
        val get = """{"challenge":"AA","rpId":"example.com"}"""
        val create = """{"challenge":"AA","rp":{"id":"example.com"}}"""
        assertNotNull(parse(asserted(app = true), RequestKind.GET, app, json = get))
        assertNotNull(parse(created(app = true), RequestKind.CREATE, app, json = create))
        for (bent in listOf(
            "$get // x",
            get.replace("\"", "'"),
            get.replace("\"rpId\":", "\"rpId\"="),
            get.replace("\"rpId\":", "\"rpId\":\"other.com\",\"rpId\":"),
            get.replace("\"challenge\":", "\"challenge\":\"AQ\",\"challenge\":"),
        )) {
            assertNotEquals(get, bent)
            assertNull(bent, requestRpId(RequestKind.GET, bent))
            refused(asserted(app = true), RequestKind.GET, app, json = bent)
        }
        for (bent in listOf("$create x", create.replace("\"id\":", "id:"), create.replace("\"rp\":", "\"rp\":{},\"rp\":"))) {
            assertNotEquals(create, bent)
            assertNull(bent, requestRpId(RequestKind.CREATE, bent))
            refused(created(app = true), RequestKind.CREATE, app, json = bent)
        }
        assertEquals("example.com", requestRpId(RequestKind.GET, get))
        assertEquals("example.com", requestRpId(RequestKind.CREATE, create))
    }

    @Test
    fun refusesAnUnknownOrMistypedKindOrErrorName() {
        refused(JSONObject(), RequestKind.GET, browser)
        for (kind in listOf<Any?>("Created", "created ", "", "error2", "lifecycle", 7, true, null, JSONObject())) {
            refused(JSONObject().put("kind", kind ?: JSONObject.NULL), RequestKind.CREATE, browser)
        }
        for (name in listOf<Any?>("SecurityError", "notallowederror", "", "AbortError", "UnknownError", 7, null)) {
            refused(JSONObject().put("kind", "error").put("name", name ?: JSONObject.NULL), RequestKind.CREATE, browser)
        }
        refused(JSONObject().put("kind", "error"), RequestKind.GET, browser)
    }

    @Test
    fun refusesKeysTheKindDoesNotTake() {
        refused(JSONObject().put("kind", "cancelled").put("name", "NotAllowedError"), RequestKind.GET, browser)
        refused(JSONObject().put("kind", "browser").put("id", field(32)), RequestKind.GET, browser)
        refused(JSONObject().put("kind", "error").put("name", "NotAllowedError").put("message", "x"), RequestKind.GET, browser)
        refused(created().put("extra", 1), RequestKind.CREATE, browser)
        refused(asserted().put("attestationObject", field(10)), RequestKind.GET, browser)
        refused(created().put("signature", field(10)), RequestKind.CREATE, browser)
        refused(asserted().put("publicKey", field(10)), RequestKind.GET, browser)
        refused(created(app = true).put("extra", JSONObject.NULL), RequestKind.CREATE, app)
    }

    @Test
    fun refusesAMissingField() {
        for (key in created().keys().asSequence().filter { it != "kind" }.toList()) {
            refused(created().apply { remove(key) }, RequestKind.CREATE, browser)
        }
        for (key in asserted().keys().asSequence().filter { it != "kind" }.toList()) {
            refused(asserted().apply { remove(key) }, RequestKind.GET, browser)
        }
    }

    @Test
    fun boundsEveryByteField() {
        val bounds = mapOf(
            "id" to (1..1023),
            "userHandle" to (1..64),
            "signature" to (1..80),
            "authenticatorData" to (37..1024),
            "publicKey" to (1..512),
            "clientDataJSON" to (1..4096),
        )
        for ((key, range) in bounds) {
            for ((base, kind, caller) in listOf(
                Triple({ created(true) }, RequestKind.CREATE, app),
                Triple({ asserted(true) }, RequestKind.GET, app),
            )) {
                if (!base().has(key)) continue
                // Authenticator data starts with its rpIdHash, and clientDataJSON is JSON (D336): sized, not filled.
                val type = if (kind == RequestKind.CREATE) "webauthn.create" else "webauthn.get"
                val sized = { n: Int ->
                    when (key) {
                        "authenticatorData" -> authData(n)
                        "clientDataJSON" -> clientData(type, length = n)
                        else -> field(n)
                    }
                }
                // A created result's attestation object carries its authenticator data (D336): both change together.
                val with = { n: Int ->
                    val result = base()
                    if (key == "authenticatorData" && result.has("attestationObject")) result.withAuthData(sized(n)) else result.put(key, sized(n))
                }
                // No JSON object fits in one byte: the smallest clientDataJSON is refused by its content.
                if (key != "clientDataJSON") assertNotNull("$key min", parse(with(range.first), kind, caller))
                assertNotNull("$key max", parse(with(range.last), kind, caller))
                refused(with(range.last + 1), kind, caller)
                if (range.first > 1) refused(with(range.first - 1), kind, caller)
                refused(base().put(key, ""), kind, caller)
            }
        }
    }

    @Test
    fun boundsTheAttestationObject() {
        // Its own bound, 1 to 2048 bytes, before its content: the smallest and largest it can be are those of
        // the authenticator data it carries.
        refused(created().put("attestationObject", field(2049)), RequestKind.CREATE, browser)
        refused(created().put("attestationObject", ""), RequestKind.CREATE, browser)
        assertNotNull(parse(created().withAuthData(authData(37)), RequestKind.CREATE, browser))
        assertNotNull(parse(created().withAuthData(authData(255)), RequestKind.CREATE, browser))
        assertNotNull(parse(created().withAuthData(authData(256)), RequestKind.CREATE, browser))
        assertNotNull(parse(created().withAuthData(authData(1024)), RequestKind.CREATE, browser))
    }

    @Test
    fun acceptsTheAttestationObjectThePasskeyCodeWrites() {
        // `createPasskey("example.com", "EdDSA")` of packages/crypto/src/webauthn.ts, as it wrote them.
        val authenticatorData = "a379a6f6eeafb9a55e378c118034e2751e682fab9f2d30ab13d2125586ce19475d00000000000000000000000000000000000000000010ba4af9545600aa9de9805e135f37e1d1a40101032720062158203f28bbf1018d0c009eabfb861e70bb37e818319f3c69a1ff91c78e9bc798f5c6"
        val attestationObject = "a363666d74646e6f6e656761747453746d74a06861757468446174615871$authenticatorData"
        val result = created().put("authenticatorData", b64url(hex(authenticatorData))).put("attestationObject", b64url(hex(attestationObject)))
        assertNotNull(parse(result, RequestKind.CREATE, browser))
    }

    @Test
    fun theAttestationObjectMustCarryTheAuthenticatorData() {
        // AD-01, D336: a relying party verifies the authData inside the attestation object at registration.
        val data = bytesOf(authData(100))
        val other = bytesOf(authData(100, "bank.example"))
        val tail = hex("61") + bstr(data)
        fun refusedAttestation(bytes: ByteArray) {
            for ((caller, result) in listOf(browser to created(), app to created(app = true))) {
                refused(result.put("attestationObject", b64url(bytes)), RequestKind.CREATE, caller)
            }
        }
        // Another authData: another rpIdHash, another byte, shorter, longer.
        refusedAttestation(attestationHead + hex("61") + bstr(other))
        refusedAttestation(attestationHead + hex("61") + bstr(data.copyOf(99) + byteArrayOf(9)))
        refusedAttestation(attestationHead + hex("61") + bstr(data.copyOf(99)))
        refusedAttestation(attestationHead + hex("61") + bstr(data + byteArrayOf(3)))
        // Not CBOR, or not the attestation object: the old fixture, an empty map, the authData alone.
        refusedAttestation(ByteArray(120) { 2 })
        refusedAttestation(hex("a0"))
        refusedAttestation(data)
        // Trailing bytes, a length that is not the shortest, an indefinite length.
        refusedAttestation(attestationHead + tail + byteArrayOf(0))
        refusedAttestation(attestationHead + hex("61") + bstr(data, hex("590064")))
        refusedAttestation(attestationHead + hex("61") + hex("5f") + bstr(data) + hex("ff"))
        refusedAttestation(hex("bf63666d74646e6f6e656761747453746d74a06861757468446174") + tail + hex("ff"))
        // Another fmt, a statement, another key order, another or an extra key.
        refusedAttestation(hex("a363666d74667061636b65646761747453746d74a06861757468446174") + tail)
        refusedAttestation(hex("a363666d74646e6f6e656761747453746d74a1616101") + hex("6861757468446174") + tail)
        refusedAttestation(hex("a3" + "6761747453746d74a0" + "63666d74646e6f6e65" + "686175746844617461") + bstr(data))
        refusedAttestation(hex("a3" + "686175746844617461") + bstr(data) + hex("63666d74646e6f6e65" + "6761747453746d74a0"))
        refusedAttestation(hex("a463666d74646e6f6e656761747453746d74a06861757468446174") + tail + hex("6165f5"))
        refusedAttestation(hex("a363666d74646e6f6e656761747453746d74a06861757468446174") + hex("62") + bstr(data))
        // The text string authData in place of the byte string.
        refusedAttestation(attestationHead + hex("61") + hex("7864") + data)
        // The same object over the right data is accepted, for both callers.
        assertNotNull(parse(created(), RequestKind.CREATE, browser))
        assertNotNull(parse(created(app = true), RequestKind.CREATE, app))
    }

    @Test
    fun refusesBytesNotInCanonicalBase64urlWithoutPadding() {
        val bad = listOf(
            field(32) + "=", // padding
            field(31) + "==",
            "AAAAAAAAAAAAAAAAAAAAAB", // unused bits set
            Base64.getEncoder().withoutPadding().encodeToString(ByteArray(32) { -5 }), // standard alphabet
            "AAAA AAAA",
            "AAAAA", // 5 characters: no byte count
            "AA\nAA",
        )
        for (key in listOf("id", "attestationObject", "authenticatorData", "publicKey")) {
            for (text in bad) refused(created().put(key, text), RequestKind.CREATE, browser)
        }
        for (key in listOf("id", "authenticatorData", "signature", "userHandle")) {
            for (text in bad) refused(asserted().put(key, text), RequestKind.GET, browser)
        }
        for (text in bad) refused(created(app = true).put("clientDataJSON", text), RequestKind.CREATE, app)
    }

    @Test
    fun refusesAByteFieldOfAnotherType() {
        for (value in listOf<Any>(7, true, 1.5, JSONArray(), JSONObject(), JSONObject.NULL)) {
            refused(created().put("id", value), RequestKind.CREATE, browser)
            refused(asserted().put("signature", value), RequestKind.GET, browser)
            refused(asserted().put("userHandle", value), RequestKind.GET, browser)
        }
    }

    @Test
    fun acceptsOnlyTheAlgorithmsEs256AndEdDsa() {
        for (algorithm in listOf<Any>(-257, -35, 0, 7, -9, -6, -7.5, -7.0, "-7", "ES256", true, JSONObject.NULL, Long.MAX_VALUE)) {
            refused(created().put("publicKeyAlgorithm", algorithm), RequestKind.CREATE, browser)
        }
        refused(created().apply { remove("publicKeyAlgorithm") }, RequestKind.CREATE, browser)
    }

    @Test
    fun clientDataJsonBelongsToAnAppOnly() {
        refused(created().put("clientDataJSON", field(130)), RequestKind.CREATE, browser)
        refused(asserted().put("clientDataJSON", field(130)), RequestKind.GET, browser)
        refused(created(app = false), RequestKind.CREATE, app)
        refused(asserted(app = false), RequestKind.GET, app)
    }

    @Test
    fun aRefusedCallerGetsNoResultAtAll() {
        refused(created(), RequestKind.CREATE, Caller.Refused)
        refused(asserted(), RequestKind.GET, Caller.Refused)
        refused(JSONObject().put("kind", "cancelled"), RequestKind.GET, Caller.Refused)
        refused(password(), RequestKind.PASSWORD, Caller.Refused)
    }

    // The response JSON for Credential Manager

    private fun keys(json: JSONObject) = json.keys().asSequence().toSet()

    /** The value with every object's keys sorted: JSON equality, whatever order `JSONObject` keeps. */
    private fun canonical(value: Any?): String = when (value) {
        is JSONObject -> value.keys().asSequence().sorted().joinToString(",", "{", "}") { "\"$it\":" + canonical(value.get(it)) }
        is JSONArray -> List(value.length()) { canonical(value.get(it)) }.joinToString(",", "[", "]")
        is String -> JSONObject.quote(value)
        else -> value.toString()
    }

    @Test
    fun writesTheCreatedResponse() {
        val answer = parse(created(), RequestKind.CREATE, browser) as CallerAnswer.Created
        val expected = JSONObject()
            .put("id", field(32))
            .put("rawId", field(32))
            .put("type", "public-key")
            .put("authenticatorAttachment", "platform")
            .put(
                "response",
                JSONObject()
                    .put("attestationObject", attestation(authData(100)))
                    .put("authenticatorData", authData(100))
                    .put("transports", JSONArray(listOf("internal", "hybrid")))
                    .put("publicKey", field(91, 4))
                    .put("publicKeyAlgorithm", -7),
            )
            .put("clientExtensionResults", JSONObject().put("credProps", JSONObject().put("rk", true)))
        val json = responseJson(answer)
        assertEquals(json, canonical(expected), canonical(JSONObject(json)))
        assertEquals(
            listOf("internal", "hybrid"),
            JSONObject(json).getJSONObject("response").getJSONArray("transports").let { t -> List(t.length()) { t.getString(it) } },
        )
        assertFalse(json.contains("clientDataJSON"))
    }

    @Test
    fun writesTheCreatedResponseWithClientDataJson() {
        val answer = parse(created(app = true), RequestKind.CREATE, app) as CallerAnswer.Created
        val response = JSONObject(responseJson(answer)).getJSONObject("response")
        assertEquals(clientData("webauthn.create"), response.getString("clientDataJSON"))
        assertEquals(
            setOf("attestationObject", "authenticatorData", "transports", "publicKey", "publicKeyAlgorithm", "clientDataJSON"),
            keys(response),
        )
    }

    @Test
    fun writesTheAssertedResponse() {
        val answer = parse(asserted(), RequestKind.GET, browser) as CallerAnswer.Asserted
        val expected = JSONObject()
            .put("id", field(32))
            .put("rawId", field(32))
            .put("type", "public-key")
            .put("authenticatorAttachment", "platform")
            .put(
                "response",
                JSONObject()
                    .put("authenticatorData", authData(37))
                    .put("signature", field(70, 6))
                    .put("userHandle", field(32, 7)),
            )
            .put("clientExtensionResults", JSONObject())
        val json = responseJson(answer)
        assertEquals(json, canonical(expected), canonical(JSONObject(json)))
        assertFalse(json.contains("clientDataJSON"))
        assertFalse(json.contains("credProps"))
    }

    @Test
    fun writesTheAssertedResponseWithClientDataJson() {
        val answer = parse(asserted(app = true), RequestKind.GET, app) as CallerAnswer.Asserted
        val response = JSONObject(responseJson(answer)).getJSONObject("response")
        assertEquals(clientData("webauthn.get"), response.getString("clientDataJSON"))
        assertEquals(setOf("authenticatorData", "signature", "userHandle", "clientDataJSON"), keys(response))
    }

    @Test
    fun theResponseHasNoNullAndNoPadding() {
        val texts = listOf(
            responseJson(parse(created(), RequestKind.CREATE, browser) as CallerAnswer.Created),
            responseJson(parse(created(app = true), RequestKind.CREATE, app) as CallerAnswer.Created),
            responseJson(parse(asserted(), RequestKind.GET, browser) as CallerAnswer.Asserted),
            responseJson(parse(asserted(app = true), RequestKind.GET, app) as CallerAnswer.Asserted),
        )
        for (text in texts) {
            assertFalse(text, text.contains("null"))
            assertFalse(text, text.contains("="))
            assertFalse(text, text.contains("+"))
            assertFalse(text, text.contains("/"))
        }
    }

    @Test
    fun theWireNamesAreThoseOfTheDocument() {
        assertEquals(listOf("get", "create", "password", "fill", "card", "identity", "save"), RequestKind.entries.map { it.wire })
        assertEquals(
            listOf("userName", "password", "code", "number", "cardholder", "expiry", "expiryMonth", "expiryYear", "cvv", "name", "firstName", "lastName", "email", "phone",
                "birthDate", "address", "addressLine1"),
            FillField.entries.map { it.wire },
        )
        assertEquals(listOf("NotAllowedError", "InvalidStateError"), DomError.entries.map { it.wire })
    }

    /** The result with `authenticatorData` and an attestation object over it, so only the data changes. */
    private fun JSONObject.withAuthData(data: String) = put("authenticatorData", data).put("attestationObject", attestation(data))
}
