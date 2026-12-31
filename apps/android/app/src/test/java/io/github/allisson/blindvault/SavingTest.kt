package io.github.allisson.blindvault

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

// android.md §8 "Saving a login" (D372, D375, CRYPTO-INV-037): the fields Android watches, the login read from them,
// and what the window is told and may answer.
class SavingTest {
    private val site = "example.com"

    private fun input(
        id: String, value: String? = null, vararg hints: String, type: String = "password", domain: String = site,
        scheme: String = "https", visible: Boolean = true, focused: Boolean = false,
    ) = StructureNode(
        id, true, focused, hints.toList(), type, null, 0, domain, scheme, emptyList(), visible = visible, value = value,
    )

    private fun page(vararg fields: StructureNode<String>, form: Boolean = true) =
        flatten(listOf(StructureNode<String>(null, false, false, emptyList(), null, null, 0, site, "https", fields.toList(), form)))

    private fun login(vararg fields: StructureNode<String>): Pair<String, String> {
        val read = readTyped(page(*fields))!!.read as SaveRead.Login
        return read.userName to read.password
    }

    private fun read(vararg fields: StructureNode<String>) = readTyped(page(*fields))!!.read

    // What Android watches

    @Test
    fun aSignInWatchesItsPasswordAndUserName() {
        val found = findSavable(page(input("search", type = "text"), input("user", type = "email"), input("pass")))!!
        assertEquals(listOf("pass"), found.required)
        assertEquals(listOf("user"), found.optional)
        assertEquals(site to "https", found.webDomain to found.webScheme)
    }

    @Test
    fun theDeclaredNewPasswordsAreRequiredElseEveryPassword() {
        val declared = findSavable(
            page(input("old", null, "current-password"), input("new", null, "new-password"), input("again", null, "new-password")),
        )!!
        assertEquals(listOf("new", "again"), declared.required)
        assertEquals(listOf("old"), declared.optional)
        assertEquals(listOf("a", "b", "c"), findSavable(page(input("a"), input("b"), input("c")))!!.required)
    }

    @Test
    fun aHiddenPasswordIsNeverRequiredSinceItIsNeverTyped() {
        val found = findSavable(page(input("hidden", visible = false), input("pass")))!!
        assertEquals(listOf("pass"), found.required)
        assertNull(findSavable(page(input("hidden", visible = false))))
    }

    @Test
    fun nothingIsWatchedWithoutAPasswordOfThePage() {
        assertNull(findSavable(page(input("user", type = "text"))))
        assertNull(findSavable(page(input("code", null, "one-time-code"))))
        assertNull(findSavable(page(input("cvv", null, "cc-csc"))))
        // An app's field has no HTML type; a page without a form does not tell its frames apart.
        assertNull(findSavable(flatten(listOf(StructureNode("p", true, false, listOf("password"), null, null, 0x81, null, null, emptyList())))))
        assertNull(findSavable(page(input("pass"), form = false)))
    }

    @Test
    fun aFrameOfAnotherDomainIsNeverWatchedNorAsks() {
        assertNull(findSavable(page(input("ad", domain = "ads.example"))))
        assertNull(findSavable(page(input("sandbox", domain = "null"))))
        val both = findSavable(page(input("ad", domain = "ads.example"), input("pass")))!!
        assertEquals(listOf("pass"), both.required)
        assertEquals(emptyList<String>(), both.optional)
        assertNull(findSavable(page(input("ad", domain = "ads.example", focused = true), input("pass"))))
    }

    // Which login

    @Test
    fun aSignInGivesItsUserNameAndPassword() {
        assertEquals("ana" to "pw", login(input("user", " ana ", type = "text"), input("pass", "pw")))
        assertEquals("" to "pw", login(input("pass", "pw")))
    }

    @Test
    fun ofSeveralPasswordsTheDeclaredNewOneElseTheOneTypedTwice() {
        assertEquals("" to "new", login(input("old", "old", "current-password"), input("new", "new", "new-password")))
        assertEquals("" to "new", login(input("old", "old"), input("new", "new"), input("again", "new")))
        assertEquals("ana" to "new", login(input("user", "ana", type = "email"), input("new", "new"), input("again", "new")))
    }

    @Test
    fun anythingElseIsUnclear() {
        assertSame(SaveRead.Unclear, read(input("a", "one"), input("b", "two")))
        assertSame(SaveRead.Unclear, read(input("a", "one"), input("b", "one"), input("c", "one")))
        assertSame(SaveRead.Unclear, read(input("a", "one", "new-password"), input("b", "two", "new-password")))
    }

    @Test
    fun theUserNameIsTheDeclaredOneElseTheLastTextBeforeThePassword() {
        assertEquals("ana" to "pw", login(input("u", "ana", "username", type = "text"), input("city", "Recife", type = "text"), input("p", "pw")))
        assertEquals("eva" to "pw", login(input("q", "shoes", type = "text"), input("u", "eva", type = "text"), input("p", "pw"), input("after", "x", type = "text")))
        assertEquals("ana" to "pw", login(input("u", "ana", type = "text"), input("empty", "", type = "text"), input("p", "pw")))
    }

    @Test
    fun aCodeACardOrAPasswordShownAsTextIsNoUserName() {
        for (hint in listOf("one-time-code", "smsOTPCode", "cc-number", "creditCardNumber", "current-password", "new-password", "password")) {
            assertEquals(hint, "" to "pw", login(input("x", "secret", hint, type = "text"), input("p", "pw")))
        }
    }

    @Test
    fun aFieldOfAFrameIsNeverRead() {
        assertEquals("" to "pw", login(input("ad", "eve", type = "text", domain = "ads.example"), input("p", "pw")))
        assertSame(SaveRead.NoLogin, read(input("ad", "pw", domain = "ads.example"), input("user", "ana", type = "text")))
        assertNull(readTyped(page(input("ad", "pw", domain = "ads.example"))))
        assertNull(readTyped(page(input("p", "pw", scheme = "http"))))
    }

    @Test
    fun theFormMayBeHiddenOnceSent() {
        assertEquals("ana" to "pw", login(input("u", "ana", type = "text", visible = false), input("p", "pw", visible = false)))
    }

    @Test
    fun whatAPagePutsInAFieldIsBounded() {
        val long = "u".repeat(SAVE_USER_NAME_MAX + 1)
        assertEquals("" to "pw", login(input("u", long, type = "text"), input("p", "pw")))
        assertEquals(SAVE_PASSWORD_MAX, login(input("p", "p".repeat(SAVE_PASSWORD_MAX))).second.length)
        assertSame(SaveRead.NoLogin, read(input("p", "p".repeat(SAVE_PASSWORD_MAX + 1))))
        assertSame(SaveRead.NoLogin, read(input("p", "")))
    }

    // The window

    private val browser = Caller.Browser("https://example.com", "com.android.chrome")

    private fun fieldsOf(read: SaveRead) = providerRequestFields(saveRequestOf(PendingSave(browser, read, 0)))

    @Test
    fun theWindowIsToldTheSiteAndTheLoginOrWhyThereIsNone() {
        val told = fieldsOf(SaveRead.Login("ana", "pw"))
        assertEquals(setOf("kind", "caller", "login"), told.keys().asSequence().toSet())
        assertEquals("save", told.getString("kind"))
        assertEquals("https://example.com", told.getJSONObject("caller").getString("origin"))
        assertEquals("ana" to "pw", told.getJSONObject("login").let { it.getString("userName") to it.getString("password") })
        assertEquals("unclear", fieldsOf(SaveRead.Unclear).getString("problem"))
        assertEquals("no-login", fieldsOf(SaveRead.NoLogin).getString("problem"))
        assertFalse(fieldsOf(SaveRead.Unclear).has("login"))
    }

    private fun parse(text: String, kind: RequestKind = RequestKind.SAVE) = parseCallerAnswer(JSONObject(text), kind, browser, emptySet(), null)

    @Test
    fun aSaveIsAnsweredSavedOrCancelledAndNothingElse() {
        assertSame(CallerAnswer.Saved, parse("""{"kind":"saved"}"""))
        assertSame(CallerAnswer.Cancelled, parse("""{"kind":"cancelled"}"""))
        for (text in listOf(
            """{"kind":"saved","password":"pw"}""",
            """{"kind":"fill","password":"pw"}""",
            """{"kind":"password","userName":"ana","password":"pw"}""",
            """{"kind":"card","number":"4"}""",
            """{"kind":"error","name":"NotAllowedError"}""",
        )) assertNull(text, parse(text))
        for (kind in RequestKind.entries - RequestKind.SAVE) assertNull("$kind", parse("""{"kind":"saved"}""", kind))
    }

    @Test
    fun aSaveIsNeverCredentialManagers() {
        assertNull(providerRequestOf(RequestKind.SAVE, browser, "{}", ByteArray(CLIENT_DATA_HASH_LENGTH)))
    }

    @Test
    fun noValueReachesATextOfTheLogin() {
        val login = SaveRead.Login("ana", "hunter2")
        assertFalse("$login ${PendingSave(browser, login, 0)}".contains("hunter2"))
        assertTrue("$login".contains("Login@"))
    }
}
