// Saving a login typed on a site (android.md §8 "Saving a login", D372, D375): which fields Android watches to ask its
// question, and the login read from them once the user accepted it, by the rules of extension.md §6.5. Pure Kotlin, so
// the JVM tests run it as the app does. Nothing here logs or stores a value.
package io.github.allisson.blindvault

import org.json.JSONObject

/** The longest user name taken from a page, which can put anything in a field; a longer one counts as none. */
const val SAVE_USER_NAME_MAX = 1024

/** The longest password taken from a page; a longer one is nothing to save. */
const val SAVE_PASSWORD_MAX = 4096

/** What the user typed, or why there is nothing to save, which the window says. */
sealed interface SaveRead {
    /** `userName` is empty when the page has none: the user types it. No `toString`, so no value reaches a log. */
    class Login(val userName: String, val password: String) : SaveRead

    /** Several passwords, and no telling which is the new one. */
    data object Unclear : SaveRead

    data object NoLogin : SaveRead
}

/** A save the window serves: only a site in a privileged browser has one. */
class PendingSave(val caller: Caller.Browser, val read: SaveRead, /** When it is forgotten, in `elapsedRealtime`. */ val ends: Long)

/** The fields Android watches: it asks once every required one was typed. */
class SavableFields<T>(val required: List<T>, val optional: List<T>, val webDomain: String?, val webScheme: String?)

/** The login read from the page of that domain. */
class TypedOnPage(val read: SaveRead, val webDomain: String?, val webScheme: String?)

private val USER_NAME_TYPES = setOf("text", "email", "tel")
private val NEW_PASSWORD = setOf("new-password", "newpassword")

private fun declaresNew(field: FieldNode<*>) = declared(field).any { it in NEW_PASSWORD }

/** A password field of the page itself, never one that declares a code or a card's value. */
private fun isSavedPassword(field: FieldNode<*>) =
    field.inPage && field.webDomain != null && field.htmlType == "password" && !declaresCodeOrCard(field)

/** A field that can hold the user name, never a password shown as text. */
private fun canBeUserName(field: FieldNode<*>) =
    field.inPage && field.htmlType in USER_NAME_TYPES && !declaresCodeOrCard(field) &&
        declared(field).none { it.endsWith("-password") || it == "password" || it in NEW_PASSWORD }

/** The user name's field for `password`: the one declared `username`, else the last one before it (extension.md §6.1). */
private fun <T> userNameOf(scope: List<FieldNode<T>>, password: FieldNode<T>, among: List<FieldNode<T>>): FieldNode<T>? =
    among.firstOrNull { "username" in declared(it) }
        ?: scope.takeWhile { it !== password }.lastOrNull { it in among }

private fun <T> sameSite(fields: List<FieldNode<T>>, one: FieldNode<T>) =
    fields.filter { it.webDomain == one.webDomain && it.webScheme == one.webScheme }

/**
 * What the response's `SaveInfo` names: the visible fields declared `new-password`, else every visible password field;
 * the other passwords and the user name are optional. `null` with no such field, or when the focus is in a frame of
 * another domain, whose request this is.
 */
fun <T> findSavable(fields: List<FieldNode<T>>): SavableFields<T>? {
    if (fields.firstOrNull { it.focused }?.inPage == false) return null
    val first = fields.firstOrNull { isSavedPassword(it) && it.visible } ?: return null
    val scope = sameSite(fields, first)
    val passwords = scope.filter { isSavedPassword(it) }
    val shown = passwords.filter { it.visible }
    val required = shown.filter { declaresNew(it) }.ifEmpty { shown }
    val userName = userNameOf(scope, required.first(), scope.filter { canBeUserName(it) })
    return SavableFields(
        required.map { it.id },
        (passwords - required.toSet() + listOfNotNull(userName)).map { it.id },
        first.webDomain,
        first.webScheme,
    )
}

/**
 * The login typed on the page, its fields read with their values once the user accepted Android's question. A field's
 * visibility does not count: the page may have hidden its form by then. `null` when the structure names no page.
 */
fun <T> readTyped(fields: List<FieldNode<T>>): TypedOnPage? {
    val first = fields.firstOrNull { isSavedPassword(it) && !it.value.isNullOrEmpty() }
        ?: fields.firstOrNull { it.inPage && it.webDomain != null }
        ?: return null
    val scope = sameSite(fields, first)
    val typed = scope.filter { isSavedPassword(it) && !it.value.isNullOrEmpty() }
    return TypedOnPage(loginOf(scope, typed), first.webDomain, first.webScheme)
}

private fun <T> loginOf(scope: List<FieldNode<T>>, typed: List<FieldNode<T>>): SaveRead {
    if (typed.isEmpty()) return SaveRead.NoLogin
    val values = typed.mapNotNull { it.value }
    // Of several, the one declared new, else the one value typed twice: anything else is a guess.
    val password = values.singleOrNull()
        ?: typed.filter { declaresNew(it) }.mapNotNull { it.value }.distinct().singleOrNull()
        ?: values.filter { value -> values.count { it == value } == 2 }.distinct().singleOrNull()
        ?: return SaveRead.Unclear
    if (password.length > SAVE_PASSWORD_MAX) return SaveRead.NoLogin
    val names = scope.filter { canBeUserName(it) && !it.value.isNullOrEmpty() }
    val userName = userNameOf(scope, typed.first { it.value == password }, names)?.value?.trim().orEmpty()
    return SaveRead.Login(userName.takeIf { it.length <= SAVE_USER_NAME_MAX }.orEmpty(), password)
}

/** What `provider-request` answers of a save (§7.7): the login, or why there is none. */
fun putSaveRead(fields: JSONObject, read: SaveRead) {
    when (read) {
        is SaveRead.Login -> fields.put("login", JSONObject().put("userName", read.userName).put("password", read.password))
        SaveRead.Unclear -> fields.put("problem", "unclear")
        SaveRead.NoLogin -> fields.put("problem", "no-login")
    }
}
