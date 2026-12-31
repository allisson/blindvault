// The autofill service's decisions that need no Android object (android.md §8, D304, D371): the user name, password and
// code fields of a structure, or a card's or an identity's, who asks, and the requests the shell keeps for the provider window under a random token.
// Pure Kotlin, so the JVM tests run it as the app does. Nothing here reads, logs or stores a field's value: only a
// save carries them (Saving.kt).
package io.github.allisson.blindvault

/** A node of the `AssistStructure`, as `FillService` copies it; `id` is its autofill ID, `null` when it has none. */
class StructureNode<T>(
    val id: T?,
    /** `autofillType` is `AUTOFILL_TYPE_TEXT`. */
    val textInput: Boolean,
    val focused: Boolean,
    val hints: List<String>,
    /** The HTML `type` attribute, lowercase, `textarea` for one, or `null`. */
    val htmlType: String?,
    /** The HTML `autocomplete` attribute, or `null`. */
    val htmlAutocomplete: String?,
    val inputType: Int,
    val webDomain: String?,
    val webScheme: String?,
    val children: List<StructureNode<T>>,
    /** The HTML `form`: Chrome gives it the page's domain, and each field its own frame's (§8 "Frames"). */
    val form: Boolean = false,
    /** The most characters the field takes, or `null`. */
    val maxLength: Int? = null,
    /** The options of a list (`AUTOFILL_TYPE_LIST`), or `null` for any other type. */
    val options: List<String>? = null,
    /** The HTML `placeholder` or a view's hint, or `null`. */
    val placeholder: String? = null,
    val visible: Boolean = true,
    /** What the field holds, copied for a save the user accepted only (Saving.kt); `null` for a fill. */
    val value: String? = null,
)

/** A text input or a list with an autofill ID, with the web domain and scheme of the nearest node that sets a domain. */
class FieldNode<T>(
    val id: T,
    val focused: Boolean,
    val hints: List<String>,
    val htmlType: String?,
    val htmlAutocomplete: String?,
    val inputType: Int,
    val webDomain: String?,
    val webScheme: String?,
    /** The field's domain and scheme are its form's, or neither has one: not in a frame of another domain. */
    val inPage: Boolean,
    val maxLength: Int?,
    val options: List<String>?,
    val placeholder: String?,
    val visible: Boolean,
    val value: String?,
)

/** The fields to fill, at least one of them, of one kind, a card's and an identity's with what each takes, and the domain they share. */
class FoundFields<T>(
    val fields: Map<FillField, T>,
    val webDomain: String?,
    val webScheme: String?,
    val shapes: Map<FillField, FieldShape> = emptyMap(),
)

// android.text.InputType, copied: its constants are not on the JVM the tests run on.
private const val TYPE_MASK_CLASS = 0x0000000f
private const val TYPE_MASK_VARIATION = 0x00000ff0
private const val TYPE_CLASS_TEXT = 0x00000001
private const val TYPE_TEXT_FLAG_MULTI_LINE = 0x00020000
private const val VARIATION_NORMAL = 0x00000000
private const val VARIATION_EMAIL_ADDRESS = 0x00000020
private const val VARIATION_PASSWORD = 0x00000080
private const val VARIATION_VISIBLE_PASSWORD = 0x00000090
private const val VARIATION_WEB_EMAIL_ADDRESS = 0x000000d0
private const val VARIATION_WEB_PASSWORD = 0x000000e0

private val PASSWORD_VARIATIONS = setOf(VARIATION_PASSWORD, VARIATION_VISIBLE_PASSWORD, VARIATION_WEB_PASSWORD)
private val TEXT_VARIATIONS = setOf(VARIATION_NORMAL, VARIATION_EMAIL_ADDRESS, VARIATION_WEB_EMAIL_ADDRESS)
private val USER_NAME_HINTS = setOf("username", "emailaddress", "email")
private val CODE_HINTS = setOf("one-time-code", "2faappotpcode")

/** Declarations of a value that is neither the user name nor the current password, with `cc-*` and `creditCard*`. */
private val ANY_CODE_HINTS = CODE_HINTS + setOf("smsotpcode", "emailotpcode")
private val OTHER_HINTS = ANY_CODE_HINTS + setOf("new-password", "newpassword")

/** The shortest code (`TotpValue`): a field that takes fewer characters is one box of several, or something else. */
private const val CODE_MIN = 6

/** What declares each of a card's values, by `autocomplete` token and by Android hint, lowercase (§8 "Card fields"). */
private val CARD_TOKENS = mapOf(
    "cc-number" to FillField.NUMBER,
    "cc-name" to FillField.CARDHOLDER,
    "cc-exp" to FillField.EXPIRY,
    "cc-exp-month" to FillField.EXPIRY_MONTH,
    "cc-exp-year" to FillField.EXPIRY_YEAR,
    "cc-csc" to FillField.CVV,
)
private val CARD_HINTS = mapOf(
    "creditcardnumber" to FillField.NUMBER,
    "creditcardexpirationdate" to FillField.EXPIRY,
    "creditcardexpirationmonth" to FillField.EXPIRY_MONTH,
    "creditcardexpirationyear" to FillField.EXPIRY_YEAR,
    "creditcardsecuritycode" to FillField.CVV,
)

/** The same for an identity's values (§8 "Identity fields"). */
private val IDENTITY_TOKENS = mapOf(
    "name" to FillField.NAME,
    "given-name" to FillField.FIRST_NAME,
    "family-name" to FillField.LAST_NAME,
    "email" to FillField.EMAIL,
    "tel" to FillField.PHONE,
    "bday" to FillField.BIRTH_DATE,
    "street-address" to FillField.ADDRESS,
    "address-line1" to FillField.ADDRESS_LINE1,
)
private val IDENTITY_HINTS = mapOf(
    "personname" to FillField.NAME,
    "persongivenname" to FillField.FIRST_NAME,
    "personfamilyname" to FillField.LAST_NAME,
    "emailaddress" to FillField.EMAIL,
    "phonenumber" to FillField.PHONE,
    "streetaddress" to FillField.ADDRESS,
)
private val TOKENS = CARD_TOKENS + IDENTITY_TOKENS
private val HINTS = CARD_HINTS + IDENTITY_HINTS

/** The bounds of a list's options, the page's own text (§7.7). */
private const val OPTIONS_MAX = 200
private const val OPTION_LENGTH_MAX = 200

/** The year's letters at the end of a placeholder, in the languages that write them so: YYYY, AAAA, JJJJ. */
private val YEAR_LETTERS = Regex("([yaj])\\1+\\s*$", RegexOption.IGNORE_CASE)

/** The text inputs and lists with an autofill ID, in the structure's order, each with its inherited domain (§8 "Domain"). */
fun <T> flatten(roots: List<StructureNode<T>>): List<FieldNode<T>> {
    val fields = mutableListOf<FieldNode<T>>()
    fun walk(node: StructureNode<T>, domain: String?, scheme: String?, page: Pair<String?, String?>?) {
        val (d, s) = if (node.webDomain != null) node.webDomain to node.webScheme else domain to scheme
        val form = if (node.form) d to s else page
        val id = node.id
        if ((node.textInput || node.options != null) && id != null) {
            val inPage = form?.first == d && form?.second == s
            fields += FieldNode(
                id, node.focused, node.hints, node.htmlType, node.htmlAutocomplete, node.inputType, d, s, inPage,
                node.maxLength, node.options, node.placeholder, node.visible, node.value,
            )
        }
        node.children.forEach { walk(it, d, s, form) }
    }
    roots.forEach { walk(it, null, null, null) }
    return fields
}

private fun autocomplete(field: FieldNode<*>): List<String> =
    field.htmlAutocomplete?.lowercase()?.split(Regex("\\s+"))?.filter { it.isNotEmpty() } ?: emptyList()

/** What the field declares, lowercase: Chrome gives the tokens of `autocomplete` as hints, never as an attribute. */
internal fun declared(field: FieldNode<*>): List<String> = field.hints.map { it.lowercase() } + autocomplete(field)

private fun declaresOther(field: FieldNode<*>): Boolean =
    declared(field).any { it in OTHER_HINTS || it.startsWith("cc-") || it.startsWith("creditcard") }

/** What holds neither a user name nor a password, a new one included (Saving.kt). */
internal fun declaresCodeOrCard(field: FieldNode<*>): Boolean =
    declared(field).any { it in ANY_CODE_HINTS || it.startsWith("cc-") || it.startsWith("creditcard") }

/** A field that declares an app's one-time code, never one of a frame of another domain (§8 "Fields", D371). */
private fun isCode(field: FieldNode<*>): Boolean =
    field.inPage && declared(field).any { it in CODE_HINTS } && (field.maxLength ?: CODE_MIN) >= CODE_MIN

private fun textClass(field: FieldNode<*>) = field.inputType and TYPE_MASK_CLASS == TYPE_CLASS_TEXT

/** A password field, never one that declares a new password, a code or a card's value (§8 "Fields"). */
private fun isPassword(field: FieldNode<*>): Boolean {
    if (declaresOther(field)) return false
    return field.hints.any { it.equals("password", ignoreCase = true) } ||
        field.htmlType == "password" ||
        (textClass(field) && field.inputType and TYPE_MASK_VARIATION in PASSWORD_VARIATIONS)
}

private fun isHintedUserName(field: FieldNode<*>): Boolean =
    field.hints.any { it.lowercase() in USER_NAME_HINTS } || autocomplete(field).any { it == "username" || it == "email" }

private fun isTextOrEmail(field: FieldNode<*>): Boolean =
    if (field.htmlType != null) field.htmlType == "text" || field.htmlType == "email"
    else textClass(field) && field.inputType and TYPE_MASK_VARIATION in TEXT_VARIATIONS

/** The card's or identity's value the field declares, by one Android hint or its last `autocomplete` token (§8). */
private fun meaningOf(field: FieldNode<*>): FillField? {
    val tokens = declared(field)
    return tokens.mapNotNull { HINTS[it] }.distinct().singleOrNull()
        ?: TOKENS[(if (tokens.lastOrNull() == "webauthn") tokens.dropLast(1) else tokens).lastOrNull()]
}

/**
 * The card's or identity's value the field declares and can take, never one of a frame of another domain nor one the
 * user cannot see.
 */
private fun declaredValue(field: FieldNode<*>): FillField? {
    val meaning = meaningOf(field)?.takeIf { field.inPage && field.visible } ?: return null
    if (field.options != null) {
        return meaning.takeIf { field.options.size in 1..OPTIONS_MAX && field.options.all { it.length <= OPTION_LENGTH_MAX } }
    }
    val card = meaning.kind == RequestKind.CARD
    val takes = when (field.htmlType) {
        null, "text", "tel" -> true
        "password" -> card
        "number" -> card && meaning != FillField.CARDHOLDER && meaning != FillField.EXPIRY
        "month" -> meaning == FillField.EXPIRY
        "email", "textarea" -> !card
        "date" -> meaning == FillField.BIRTH_DATE
        else -> false
    }
    return meaning.takeIf { takes }
}

/** What the field takes, from what it declares (`extension.md` §6.4). */
private fun shapeOf(field: FieldNode<*>, meaning: FillField): FieldShape {
    val format = when (meaning) {
        FillField.EXPIRY -> {
            val letters = field.placeholder?.let { YEAR_LETTERS.find(it) }?.value?.trim()
            val long = if (letters == null) field.maxLength == 7 else letters.length == 4
            if (field.htmlType == "month") "YYYY-MM" else if (long) "MM/YYYY" else "MM/YY"
        }
        FillField.EXPIRY_MONTH -> "MM"
        FillField.EXPIRY_YEAR -> if (field.maxLength == 2) "YY" else "YYYY"
        else -> null
    }
    val lines = field.htmlType == "textarea" ||
        (field.htmlType == null && textClass(field) && field.inputType and TYPE_TEXT_FLAG_MULTI_LINE != 0)
    val multiline = meaning == FillField.ADDRESS && field.options == null && lines
    return FieldShape(format, field.maxLength.takeIf { field.options == null }, field.options, multiline)
}

/**
 * Whether the fields are a form that asks who the user is, not a sign-in: no current password, and an identity's value
 * other than the email. Its email is the identity's, never a login's user name (§8 "Fields").
 */
private fun asksIdentity(scope: List<FieldNode<*>>): Boolean =
    scope.none { isPassword(it) } &&
        scope.any { field -> declaredValue(field).let { it?.kind == RequestKind.IDENTITY && it != FillField.EMAIL } }

/**
 * The fields of one request (§8 "Fields"): a card's or an identity's when the focused field is one, else a login's,
 * else a card's, else an identity's. Only among those of the focused field's domain, or of the first candidate's when
 * none is focused, so nothing goes into a frame of another domain; `null` when there is none.
 */
fun <T> findFields(fields: List<FieldNode<T>>): FoundFields<T>? {
    val anchor = fields.firstOrNull { it.focused }
        ?: fields.firstOrNull { it.options == null && (isPassword(it) || isHintedUserName(it) || isCode(it)) }
        ?: fields.firstOrNull { declaredValue(it) != null }
        ?: return null
    val scope = fields.filter { it.webDomain == anchor.webDomain && it.webScheme == anchor.webScheme }
    val identity = asksIdentity(scope)
    val focused = declaredValue(anchor)?.takeIf { it != FillField.EMAIL || identity }
    if (focused != null) return findDeclared(scope, anchor, focused.kind)
    return findLogin(scope, anchor, identity)
        ?: findDeclared(scope, anchor, RequestKind.CARD)
        ?: findDeclared(scope, anchor, RequestKind.IDENTITY).takeIf { identity }
}

/** The fields of `scope` for a card's or an identity's values, one per value: the focused one, else the first. */
private fun <T> findDeclared(scope: List<FieldNode<T>>, anchor: FieldNode<T>, kind: RequestKind): FoundFields<T>? {
    val found = LinkedHashMap<FillField, FieldNode<T>>()
    for (field in listOf(anchor) + scope) declaredValue(field)?.takeIf { it.kind == kind }?.let { found.putIfAbsent(it, field) }
    if (found.isEmpty()) return null
    return FoundFields(
        found.mapValues { it.value.id }, anchor.webDomain, anchor.webScheme, found.mapValues { shapeOf(it.value, it.key) },
    )
}

/**
 * The user name, password and code fields of `scope`; `null` when there is neither a password field, a code field nor a
 * user name field named by a hint. On a form that `asksIdentity`, an email field is no user name.
 */
private fun <T> findLogin(all: List<FieldNode<T>>, anchor: FieldNode<T>, asksIdentity: Boolean): FoundFields<T>? {
    val scope = all.filter { it.options == null }
    val first = scope.indexOfFirst { isPassword(it) }
    val hinted = scope.firstOrNull {
        !isPassword(it) && isHintedUserName(it) && !(asksIdentity && declaredValue(it) == FillField.EMAIL)
    }
    val userName = hinted ?: scope.take(maxOf(first, 0)).lastOrNull { isTextOrEmail(it) && !declaresOther(it) }
    val code = anchor.takeIf { it.options == null && isCode(it) } ?: scope.firstOrNull { isCode(it) }
    val found = buildMap {
        userName?.let { put(FillField.USER_NAME, it.id) }
        scope.getOrNull(first)?.let { put(FillField.PASSWORD, it.id) }
        code?.let { put(FillField.CODE, it.id) }
    }
    return if (found.isEmpty()) null else FoundFields(found, anchor.webDomain, anchor.webScheme)
}

/** A web host with an optional port, lowercase: what `https://<webDomain>` may be. */
private val WEB_HOST = Regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:[0-9]{1,5})?$")

/**
 * Who asks the autofill service (§8 "Who asks"). `getOrigin` is `CallingAppInfo.getOrigin(allowlist)` for the
 * package and its certificates with the given origin: it returns it for an allowlisted browser, throws
 * `IllegalStateException` for any other package, and `IllegalArgumentException` for a bad allowlist. An allowlisted
 * browser is the site only on `https` with a domain; otherwise it gets nothing. Any other package is an app, the
 * domain it reports ignored. BlindVault itself, a package the service cannot see (`signers` `null`), or one without
 * exactly one signer, gets nothing.
 */
fun autofillCallerOf(
    packageName: String,
    ownPackage: String,
    signers: List<ByteArray>?,
    webScheme: String?,
    webDomain: String?,
    getOrigin: (String) -> String?,
): Caller {
    if (packageName == ownPackage || signers == null || signers.size != 1) return Caller.Refused
    val domain = webDomain?.lowercase()?.takeIf { it.length <= 259 && WEB_HOST.matches(it) }
    val asked = "https://${domain ?: "blindvault.invalid"}"
    val origin = try {
        getOrigin(asked)
    } catch (e: IllegalStateException) {
        null
    } catch (e: IllegalArgumentException) {
        return Caller.Refused
    }
    if (origin == null) return Caller.App(packageName, signers.map { sha256Hex(it) })
    if (!webScheme.equals("https", ignoreCase = true) || domain == null) return Caller.Refused
    return Caller.Browser(asked, packageName)
}

/** An autofill request the window serves: who asks, the fields to fill and, for a card or an identity, what each takes. */
class PendingAutofill<T>(val caller: Caller, val fields: Map<FillField, T>, val shapes: Map<FillField, FieldShape> = emptyMap())

/**
 * The autofill requests, or the saves, waiting for the window, each under a random token of 32 bytes the authentication intent
 * carries in its data, which a fill-in cannot replace (D304). Each is taken once; past `max`, the oldest is dropped.
 */
class AutofillRequests<R>(private val max: Int, private val random: () -> ByteArray) {
    private val pending = LinkedHashMap<String, R>()

    @Synchronized
    fun put(request: R): String {
        val token = base64url(random())
        pending[token] = request
        while (pending.size > max) pending.remove(pending.keys.first())
        return token
    }

    @Synchronized
    fun take(token: String): R? = pending.remove(token)
}
