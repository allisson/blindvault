// JSON the shell reads from outside, checked before org.json parses it (android.md §13, AD-02). On the device
// org.json is Android's, whose JSONTokener takes far more than JSON: comments, single-quoted and unquoted
// strings, `=` and `=>` after a key, `;` between members, a repeated key (the last one wins). The JVM tests run
// Maven's org.json, which differs. Text that passes `isStrictJson` is RFC 8259 JSON with no repeated key, whose
// strings and whole numbers both read the same way, so what the tests check is what the app does.
package io.github.allisson.blindvault

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The most nested objects and arrays: deeper than any message, options JSON or `assetlinks.json` the shell reads. */
const val STRICT_JSON_DEPTH = 32

/**
 * Whether `text` is one JSON value (RFC 8259) and nothing else but whitespace, no object repeating a key, as
 * its value after escapes, and no object or array nested past `STRICT_JSON_DEPTH`.
 */
fun isStrictJson(text: String): Boolean {
    val reader = StrictReader(text)
    return reader.value(0) && reader.atEnd()
}

/** `text` as an object when it is strict JSON (`isStrictJson`) and an object; `null` for anything else. */
fun strictObject(text: String): JSONObject? {
    if (!isStrictJson(text) || text.trimStart(' ', '\t', '\n', '\r').firstOrNull() != '{') return null
    return try {
        JSONObject(text)
    } catch (e: JSONException) {
        null
    }
}

/** `text` as an array when it is strict JSON (`isStrictJson`) and an array; `null` for anything else. */
fun strictArray(text: String): JSONArray? {
    if (!isStrictJson(text) || text.trimStart(' ', '\t', '\n', '\r').firstOrNull() != '[') return null
    return try {
        JSONArray(text)
    } catch (e: JSONException) {
        null
    }
}

private class StrictReader(private val text: String) {
    private var at = 0

    private fun space() {
        while (at < text.length && text[at] in " \t\n\r") at++
    }

    private fun take(c: Char): Boolean {
        if (at < text.length && text[at] == c) {
            at++
            return true
        }
        return false
    }

    fun atEnd(): Boolean {
        space()
        return at == text.length
    }

    fun value(depth: Int): Boolean {
        space()
        if (at >= text.length) return false
        return when (text[at]) {
            '{' -> depth < STRICT_JSON_DEPTH && obj(depth + 1)
            '[' -> depth < STRICT_JSON_DEPTH && array(depth + 1)
            '"' -> string() != null
            't' -> literal("true")
            'f' -> literal("false")
            'n' -> literal("null")
            else -> number()
        }
    }

    private fun literal(word: String): Boolean {
        if (!text.startsWith(word, at)) return false
        at += word.length
        return true
    }

    private fun obj(depth: Int): Boolean {
        at++
        space()
        if (take('}')) return true
        val keys = HashSet<String>()
        while (true) {
            space()
            val key = string() ?: return false
            if (!keys.add(key)) return false
            space()
            if (!take(':') || !value(depth)) return false
            space()
            if (take('}')) return true
            if (!take(',')) return false
        }
    }

    private fun array(depth: Int): Boolean {
        at++
        space()
        if (take(']')) return true
        while (true) {
            if (!value(depth)) return false
            space()
            if (take(']')) return true
            if (!take(',')) return false
        }
    }

    /** A string at `at`, as its value after escapes; `null` when there is none. */
    private fun string(): String? {
        if (!take('"')) return null
        val out = StringBuilder()
        while (at < text.length) {
            val c = text[at++]
            when {
                c == '"' -> return out.toString()
                c < ' ' -> return null
                c != '\\' -> out.append(c)
                at >= text.length -> return null
                else -> when (val e = text[at++]) {
                    '"', '\\', '/' -> out.append(e)
                    'b' -> out.append('\b')
                    'f' -> out.append('\u000c')
                    'n' -> out.append('\n')
                    'r' -> out.append('\r')
                    't' -> out.append('\t')
                    'u' -> {
                        if (at + 4 > text.length) return null
                        val hex = text.substring(at, at + 4)
                        if (!hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
                        out.append(hex.toInt(16).toChar())
                        at += 4
                    }
                    else -> return null
                }
            }
        }
        return null
    }

    private fun digits(): Int {
        val start = at
        while (at < text.length && text[at] in '0'..'9') at++
        return at - start
    }

    /** `-? (0 | [1-9][0-9]*) (. [0-9]+)? ([eE] [+-]? [0-9]+)?` */
    private fun number(): Boolean {
        take('-')
        if (take('0')) {
            // No leading zero.
        } else if (at < text.length && text[at] in '1'..'9') {
            digits()
        } else {
            return false
        }
        if (take('.') && digits() == 0) return false
        if (take('e') || take('E')) {
            if (!take('+')) take('-')
            if (digits() == 0) return false
        }
        return true
    }
}
