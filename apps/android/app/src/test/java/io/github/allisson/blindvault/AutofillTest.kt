package io.github.allisson.blindvault

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test
import java.io.File

// android.md §8 (D304): the fields found in a structure, who asks the autofill service, and the requests the
// shell keeps for the provider window.
class AutofillTest {
    private val text = 0x01
    private val password = 0x81
    private val webPassword = 0xe1
    private val visiblePassword = 0x91
    private val email = 0x21
    private val numberPassword = 0x12

    private fun node(
        id: String?,
        textInput: Boolean = true,
        focused: Boolean = false,
        hints: List<String> = emptyList(),
        htmlType: String? = null,
        autocomplete: String? = null,
        inputType: Int = 0,
        webDomain: String? = null,
        webScheme: String? = null,
        children: List<StructureNode<String>> = emptyList(),
        form: Boolean = false,
        maxLength: Int? = null,
        options: List<String>? = null,
        placeholder: String? = null,
        visible: Boolean = true,
    ) = StructureNode(id, textInput, focused, hints, htmlType, autocomplete, inputType, webDomain, webScheme, children, form, maxLength, options, placeholder, visible)

    /** A page as Chrome gives it (§8 "What Chrome declares"): the form with the page's domain, each field with its own. */
    private fun page(vararg fields: StructureNode<String>, domain: String = "example.com") =
        node(null, textInput = false, form = true, webDomain = domain, webScheme = "https", children = fields.toList())

    private fun input(
        id: String, vararg hints: String, type: String = "text", focused: Boolean = false, domain: String = "example.com",
        scheme: String = "https", maxLength: Int? = null, placeholder: String? = null, visible: Boolean = true,
    ) = node(
        id, focused = focused, hints = hints.toList(), htmlType = type, webDomain = domain, webScheme = scheme, maxLength = maxLength,
        placeholder = placeholder, visible = visible,
    )

    private fun select(id: String, vararg hints: String, options: List<String>, focused: Boolean = false) =
        node(id, textInput = false, focused = focused, hints = hints.toList(), webDomain = "example.com", webScheme = "https", options = options)

    private fun find(vararg nodes: StructureNode<String>) = findFields(flatten(nodes.toList()))

    // Fields

    @Test
    fun aPasswordAndTheTextFieldBeforeIt() {
        val found = find(node("search", inputType = text), node("user", inputType = text), node("pass", inputType = password))!!
        assertEquals("user", found.fields[FillField.USER_NAME])
        assertEquals("pass", found.fields[FillField.PASSWORD])
    }

    @Test
    fun aHintedUserNameWinsOverTheFieldBeforeThePassword() {
        val found = find(
            node("mail", hints = listOf("emailAddress"), inputType = email),
            node("other", inputType = text),
            node("pass", inputType = password),
        )!!
        assertEquals("mail", found.fields[FillField.USER_NAME])
        assertEquals("pass", found.fields[FillField.PASSWORD])
    }

    @Test
    fun everyPasswordSignalCounts() {
        assertEquals("p", find(node("p", hints = listOf("password")))!!.fields[FillField.PASSWORD])
        assertEquals("p", find(node("p", htmlType = "password"))!!.fields[FillField.PASSWORD])
        assertEquals("p", find(node("p", inputType = password))!!.fields[FillField.PASSWORD])
        assertEquals("p", find(node("p", inputType = webPassword))!!.fields[FillField.PASSWORD])
        assertEquals("p", find(node("p", inputType = visiblePassword))!!.fields[FillField.PASSWORD])
    }

    @Test
    fun aNumberPasswordIsNotOne() {
        assertNull(find(node("u", inputType = text), node("pin", inputType = numberPassword)))
    }

    @Test
    fun aNewPasswordIsNeverFilled() {
        assertNull(find(node("u", inputType = text), node("new", htmlType = "password", autocomplete = "new-password")))
        val change = find(
            node("current", htmlType = "password", autocomplete = "current-password"),
            node("new", htmlType = "password", autocomplete = "section-a new-password"),
        )!!
        assertEquals("current", change.fields[FillField.PASSWORD])
    }

    @Test
    fun aHintedUserNameAloneIsASignInInTwoSteps() {
        val found = find(node("u", htmlType = "email", autocomplete = "username"))!!
        assertEquals("u", found.fields[FillField.USER_NAME])
        assertNull(found.fields[FillField.PASSWORD])
    }

    @Test
    fun nothingWithoutAPasswordOrAHintedUserName() {
        assertNull(find())
        assertNull(find(node("a", inputType = text), node("b", htmlType = "text")))
        // Not a text input: a password node that takes no text is not a field.
        assertNull(find(node("p", textInput = false, inputType = password)))
        // No autofill ID: nothing to fill.
        assertNull(find(node(null, inputType = password)))
    }

    @Test
    fun theUserNameFallbackIsATextOrEmailField() {
        val found = find(node("check", htmlType = "checkbox"), node("pass", htmlType = "password"))!!
        assertNull(found.fields[FillField.USER_NAME])
        assertEquals("pass", found.fields[FillField.PASSWORD])
    }

    @Test
    fun aNewPasswordChromeDeclaresAsAHintIsNeverFilled() {
        assertNull(find(page(input("new", "new-password", type = "password"))))
        assertNull(find(page(input("new", "section-a", "NEW-PASSWORD", type = "password"))))
        assertNull(find(node("new", hints = listOf("newPassword"), inputType = password)))
        val change = find(page(input("new", "new-password", type = "password"), input("current", "current-password", type = "password")))!!
        assertEquals("current", change.fields[FillField.PASSWORD])
    }

    @Test
    fun aFieldThatDeclaresACodeOrACardNeverGetsTheLogin() {
        for (hint in listOf("one-time-code", "smsOTPCode", "emailOTPCode", "cc-csc", "creditCardSecurityCode")) {
            val found = find(page(input("other", hint, type = "password", maxLength = 4)))
            val login = found?.fields.orEmpty().keys intersect setOf(FillField.USER_NAME, FillField.PASSWORD, FillField.CODE)
            assertEquals(hint, emptySet<FillField>(), login)
            assertEquals(hint, hint.startsWith("c"), found != null)
        }
        val found = find(page(input("number", "cc-number"), input("pass", type = "password")))!!
        assertEquals(mapOf(FillField.PASSWORD to "pass"), found.fields)
    }

    @Test
    fun aDeclaredCodeIsFound() {
        assertEquals(mapOf(FillField.CODE to "c"), find(page(input("c", "one-time-code", maxLength = 6)))!!.fields)
        assertEquals(mapOf(FillField.CODE to "c"), find(page(input("c", "section-a", "One-Time-Code", type = "password")))!!.fields)
        // An app's own field.
        assertEquals(mapOf(FillField.CODE to "c"), find(node("c", hints = listOf("2faAppOTPCode"), inputType = text))!!.fields)
        val all = find(page(input("u", "username"), input("p", type = "password"), input("c", "one-time-code")))!!
        assertEquals(mapOf(FillField.USER_NAME to "u", FillField.PASSWORD to "p", FillField.CODE to "c"), all.fields)
    }

    @Test
    fun theFocusedCodeWinsOverTheFirst() {
        assertEquals(
            mapOf(FillField.CODE to "b"),
            find(page(input("a", "one-time-code"), input("b", "one-time-code", focused = true)))!!.fields,
        )
        assertEquals(
            mapOf(FillField.CODE to "a"),
            find(page(input("a", "one-time-code"), input("b", "one-time-code"), input("x", focused = true)))!!.fields,
        )
    }

    @Test
    fun aCodeSentByAnotherChannelOrNotDeclaredOrInOneBoxPerDigitIsNotFound() {
        assertNull(find(node("c", hints = listOf("smsOTPCode"), inputType = text)))
        assertNull(find(node("c", hints = listOf("emailOTPCode"), inputType = text)))
        assertNull(find(page(input("otp", maxLength = 6))))
        assertNull(find(page(input("c", "one-time-code", maxLength = 1))))
        assertNull(find(page(input("c", "one-time-code", maxLength = 5))))
    }

    @Test
    fun aCodeNeverGoesIntoAFrameOfAnotherDomain() {
        // Focused in the frame, and with the page's own field focused.
        for (domain in listOf("evil.example", "login.example.com", "null")) {
            assertNull(domain, find(page(input("c", "one-time-code", domain = domain, focused = true))))
            assertNull(domain, find(page(input("x", focused = true), input("c", "one-time-code", domain = domain))))
        }
        assertNull(find(page(input("c", "one-time-code", scheme = "http", focused = true))))
        // No form with the page's domain: the frame cannot be told from the page.
        assertNull(find(input("c", "one-time-code", focused = true)))
        // A frame's login is still the frame's own (D304), without the code.
        val framed = find(page(input("p", type = "password", domain = "login.example.com", focused = true), input("c", "one-time-code", domain = "login.example.com")))!!
        assertEquals(mapOf(FillField.PASSWORD to "p"), framed.fields)
    }

    // A card's fields (D371, CRYPTO-INV-036)

    @Test
    fun aCardsDeclaredFieldsAreFoundWithWhatEachTakes() {
        val found = find(
            page(
                input("n", "section-a", "billing", "CC-Number", type = "tel", maxLength = 19), input("h", "cc-name"),
                select("m", "cc-exp-month", options = listOf("Month", "01", "02")), input("y", "cc-exp-year", maxLength = 2),
                input("c", "cc-csc", "webauthn", type = "password", maxLength = 4),
            ),
        )!!
        assertEquals(
            mapOf(
                FillField.NUMBER to "n", FillField.CARDHOLDER to "h", FillField.EXPIRY_MONTH to "m", FillField.EXPIRY_YEAR to "y",
                FillField.CVV to "c",
            ),
            found.fields,
        )
        assertEquals(
            mapOf(
                FillField.NUMBER to CardShape(null, 19, null), FillField.CARDHOLDER to CardShape(null, null, null),
                FillField.EXPIRY_MONTH to CardShape("MM", null, listOf("Month", "01", "02")),
                FillField.EXPIRY_YEAR to CardShape("YY", 2, null), FillField.CVV to CardShape(null, 4, null),
            ),
            found.card,
        )
        assertEquals("example.com", found.webDomain)
        // An app's own fields.
        val app = find(
            node("n", hints = listOf("creditCardNumber"), inputType = text), node("e", hints = listOf("creditCardExpirationDate"), inputType = text),
            node("c", hints = listOf("creditCardSecurityCode"), inputType = numberPassword),
        )!!
        assertEquals(mapOf(FillField.NUMBER to "n", FillField.EXPIRY to "e", FillField.CVV to "c"), app.fields)
    }

    @Test
    fun theExpirysFormatIsWhatTheFieldDeclares() {
        fun format(type: String = "text", maxLength: Int? = null, placeholder: String? = null) =
            find(page(input("e", "cc-exp", type = type, maxLength = maxLength, placeholder = placeholder)))!!.card[FillField.EXPIRY]!!.format
        assertEquals("MM/YY", format())
        assertEquals("MM/YY", format(maxLength = 5))
        assertEquals("MM/YYYY", format(maxLength = 7))
        assertEquals("MM/YYYY", format(placeholder = "MM / AAAA "))
        assertEquals("MM/YY", format(maxLength = 7, placeholder = "mm/yy"))
        assertEquals("YYYY-MM", format(type = "month"))
        assertEquals("YYYY", find(page(input("y", "cc-exp-year")))!!.card[FillField.EXPIRY_YEAR]!!.format)
    }

    @Test
    fun aRequestIsForALoginOrForACardNeverBoth() {
        fun checkout(focused: String) = find(
            page(
                input("u", "username", focused = focused == "u"), input("p", type = "password", focused = focused == "p"),
                input("n", "cc-number", focused = focused == "n"), input("x", focused = focused == "x"),
            ),
        )!!
        for (focused in listOf("u", "p", "x", "")) {
            assertEquals(focused, setOf(FillField.USER_NAME, FillField.PASSWORD), checkout(focused).fields.keys)
            assertEquals(focused, emptyMap<FillField, CardShape>(), checkout(focused).card)
        }
        assertEquals(setOf(FillField.NUMBER), checkout("n").fields.keys)
        assertEquals(setOf(FillField.NUMBER), checkout("n").card.keys)
    }

    @Test
    fun aCardGoesOnlyIntoADeclaredVisibleFieldThatCanHoldIt() {
        assertNull(find(page(input("cardnumber", type = "tel", maxLength = 19, placeholder = "Card number"))))
        assertNull(find(page(input("n", "cc-number", "shipping"))))
        assertNull(find(page(input("t", "cc-type"), input("g", "cc-given-name"))))
        assertNull(find(page(input("n", "cc-number", visible = false))))
        for (type in listOf("email", "checkbox", "hidden", "month")) assertNull(type, find(page(input("n", "cc-number", type = type))))
        assertNull(find(page(input("e", "cc-exp", type = "number"))))
        assertNull(find(page(select("m", "cc-exp-month", options = emptyList()))))
        assertNull(find(page(select("m", "cc-exp-month", options = List(201) { "$it" }))))
        assertNull(find(page(select("m", "cc-exp-month", options = listOf("x".repeat(201))))))
        // Two meanings are none.
        assertNull(find(node("n", hints = listOf("creditCardNumber", "creditCardSecurityCode"), inputType = text)))
        // A hidden field gives way to the one the user sees.
        assertEquals("b", find(page(input("a", "cc-number", visible = false), input("b", "cc-number")))!!.fields[FillField.NUMBER])
    }

    @Test
    fun theFocusedCardFieldWinsOverTheFirst() {
        val found = find(page(input("a", "cc-number"), input("b", "cc-number", focused = true), input("c", "cc-csc")))!!
        assertEquals(mapOf(FillField.NUMBER to "b", FillField.CVV to "c"), found.fields)
    }

    @Test
    fun aCardNeverGoesIntoAFrameOfAnotherDomain() {
        for (domain in listOf("pay.example", "pay.example.com", "null")) {
            assertNull(domain, find(page(input("n", "cc-number", domain = domain, focused = true))))
            assertNull(domain, find(page(input("x", focused = true), input("n", "cc-number", domain = domain))))
            val own = find(page(input("h", "cc-name", focused = true), input("n", "cc-number", domain = domain)))!!
            assertEquals(domain, mapOf(FillField.CARDHOLDER to "h"), own.fields)
        }
        assertNull(find(page(input("n", "cc-number", scheme = "http", focused = true))))
        assertNull(find(input("n", "cc-number", focused = true)))
    }

    @Test
    fun aListNeverTakesALogin() {
        assertNull(find(page(select("u", "username", options = listOf("ana", "eva"), focused = true))))
        assertNull(find(page(select("p", "password", options = listOf("a")), select("c", "one-time-code", options = listOf("a")))))
    }

    // Domain

    @Test
    fun aNodeTakesTheDomainOfTheNearestNodeThatSetsOne() {
        val fields = flatten(
            listOf(
                node(
                    null, textInput = false, webDomain = "example.com", webScheme = "https",
                    children = listOf(
                        node("u", inputType = text),
                        node(null, textInput = false, webDomain = "frame.example.net", webScheme = "https", children = listOf(node("p", inputType = password))),
                    ),
                ),
            ),
        )
        assertEquals(listOf("u", "p"), fields.map { it.id })
        assertEquals(listOf("example.com", "frame.example.net"), fields.map { it.webDomain })
    }

    @Test
    fun nothingIsFilledIntoAFrameOfAnotherDomain() {
        val page = node(
            null, textInput = false, webDomain = "example.com", webScheme = "https",
            children = listOf(
                node("u", focused = true, inputType = text),
                node(null, textInput = false, webDomain = "evil.example", webScheme = "https", children = listOf(node("p", inputType = password))),
            ),
        )
        assertNull(find(page))
        val framed = node(
            null, textInput = false, webDomain = "example.com", webScheme = "https",
            children = listOf(
                node("u", inputType = text),
                node(null, textInput = false, webDomain = "login.example.com", webScheme = "https", children = listOf(node("p", focused = true, inputType = password))),
            ),
        )
        val found = find(framed)!!
        assertNull(found.fields[FillField.USER_NAME])
        assertEquals("p", found.fields[FillField.PASSWORD])
        assertEquals("login.example.com", found.webDomain)
        assertEquals("https", found.webScheme)
    }

    // Who asks

    private val cert = ByteArray(8) { 1 }

    private fun caller(
        packageName: String = "com.android.chrome",
        signers: List<ByteArray>? = listOf(cert),
        scheme: String? = "https",
        domain: String? = "example.com",
        getOrigin: (String) -> String? = { it },
    ) = autofillCallerOf(packageName, "io.github.allisson.blindvault", signers, scheme, domain, getOrigin)

    @Test
    fun anAllowlistedBrowserOnHttpsIsTheSite() {
        assertEquals(Caller.Browser("https://example.com", "com.android.chrome"), caller())
        assertEquals(Caller.Browser("https://example.com:8443", "com.android.chrome"), caller(domain = "Example.COM:8443", scheme = "HTTPS"))
    }

    @Test
    fun anAllowlistedBrowserWithoutHttpsOrADomainGetsNothing() {
        assertSame(Caller.Refused, caller(scheme = "http"))
        assertSame(Caller.Refused, caller(scheme = null))
        assertSame(Caller.Refused, caller(domain = null))
        assertSame(Caller.Refused, caller(domain = "example.com/path"))
        assertSame(Caller.Refused, caller(domain = "exa mple.com"))
    }

    @Test
    fun anyOtherAppIsItselfWhateverDomainItReports() {
        val app = caller(packageName = "org.evil.app") { throw IllegalStateException("not privileged") }
        assertEquals(Caller.App("org.evil.app", listOf(sha256Hex(cert))), app)
        assertEquals(Caller.App("org.evil.app", listOf(sha256Hex(cert))), caller(packageName = "org.evil.app", scheme = null, domain = null) { null })
    }

    @Test
    fun ownPackageNoSignerManySignersOrABadAllowlistGetNothing() {
        assertSame(Caller.Refused, caller(packageName = "io.github.allisson.blindvault"))
        assertSame(Caller.Refused, caller(signers = null))
        assertSame(Caller.Refused, caller(signers = emptyList()))
        assertSame(Caller.Refused, caller(signers = listOf(cert, ByteArray(8) { 2 })))
        assertSame(Caller.Refused, caller { throw IllegalArgumentException("bad allowlist") })
    }

    // Requests kept for the window

    @Test
    fun aRequestIsTakenOnceByItsToken() {
        val requests = AutofillRequests<String>(4) { ByteArray(32).also { java.security.SecureRandom().nextBytes(it) } }
        val pending = PendingAutofill(Caller.App("org.example", listOf("ab")), mapOf(FillField.USER_NAME to "u", FillField.PASSWORD to "p"))
        val token = requests.put(pending)
        val other = requests.put(pending)
        assertNotEquals(token, other)
        assertSame(pending, requests.take(token))
        assertNull(requests.take(token))
        assertNull(requests.take("unknown"))
    }

    @Test
    fun theOldestRequestIsDroppedPastTheBound() {
        var n = 0
        val requests = AutofillRequests<String>(2) { ByteArray(32) { (++n).toByte() } }
        val pending = PendingAutofill(Caller.App("org.example", listOf("ab")), mapOf(FillField.PASSWORD to "p"))
        val first = requests.put(pending)
        val second = requests.put(pending)
        val third = requests.put(pending)
        assertNull(requests.take(first))
        assertSame(pending, requests.take(second))
        assertSame(pending, requests.take(third))
    }

    @Test
    fun tokensAreUrlSafeAnd32Bytes() {
        val requests = AutofillRequests<String>(1) { ByteArray(32) { 0xff.toByte() } }
        val token = requests.put(PendingAutofill(Caller.App("a", listOf("ab")), mapOf(FillField.PASSWORD to "p")))
        assertEquals(43, token.length)
        assertEquals(token, token.filter { it.isLetterOrDigit() || it == '-' || it == '_' })
    }

    // Manifest

    @Test
    fun theAutofillServiceIsBoundBySystemOnly() {
        val manifest = File("src/main/AndroidManifest.xml").readText()
        val service = Regex("""<service\s+android:name="\.FillService"[^>]*>""").find(manifest)!!.value
        assert(service.contains("""android:permission="android.permission.BIND_AUTOFILL_SERVICE"""")) { service }
        assert(manifest.contains("""<action android:name="android.service.autofill.AutofillService" />"""))
    }

    @Test
    fun theServiceCanSeeThePackageThatAsks() {
        // Measured on the A54 (D304): without it, getPackageInfo cannot find the package and no dataset is answered.
        val manifest = File("src/main/AndroidManifest.xml").readText()
        assert(manifest.contains("""<uses-permission android:name="android.permission.QUERY_ALL_PACKAGES" />"""))
    }
}
