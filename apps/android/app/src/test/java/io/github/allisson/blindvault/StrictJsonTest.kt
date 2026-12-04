package io.github.allisson.blindvault

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// android.md §13 (AD-02): JSON the shell reads from outside is RFC 8259 text with no repeated key, checked before
// org.json parses it. On the device org.json is Android's, which takes far more than JSON; the JVM tests run
// Maven's, which takes other things. Each text here is one Android's lenient JSONTokener would read.
class StrictJsonTest {
    private fun strict(text: String) = assertTrue(text, isStrictJson(text))

    private fun lenient(text: String) = assertFalse(text, isStrictJson(text))

    @Test
    fun takesJson() {
        for (text in listOf(
            "{}",
            "[]",
            " { } ",
            "\t\r\n[\n]\n",
            """{"a":1,"b":[true,false,null],"c":{"d":"e"}}""",
            """[0,-0,1,-1,10,1.5,-0.25,1e9,1E+9,1e-9,2.5E10,9007199254740993]""",
            """["", "é", "é", "\"\\\/\b\f\n\r\t", "😀", "😀"]""",
            """{"a":{"a":{"a":1}}}""",
            """[{"a":1},{"a":2}]""",
            "\"text\"",
            "7",
            "null",
            "[" .repeat(STRICT_JSON_DEPTH) + "]".repeat(STRICT_JSON_DEPTH),
        )) strict(text)
    }

    @Test
    fun refusesComments() {
        lenient("""{"a":1} // x""")
        lenient("""{"a":1 /* x */}""")
        lenient("""{# x
"a":1}""")
        lenient("""/**/{"a":1}""")
    }

    @Test
    fun refusesStringsNotInDoubleQuotes() {
        lenient("""{'a':1}""")
        lenient("""{"a":'b'}""")
        lenient("""{a:1}""")
        lenient("""{"a":b}""")
        lenient("""[abc]""")
        lenient("""{"origin":android:apk-key-hash:x}""")
    }

    @Test
    fun refusesSeparatorsJsonDoesNotHave() {
        lenient("""{"a"=1}""")
        lenient("""{"a"=>1}""")
        lenient("""{"a":1;"b":2}""")
        lenient("""[1;2]""")
        lenient("""{"a":1,}""")
        lenient("""[1,]""")
        lenient("""[1,,2]""")
        lenient("""{,"a":1}""")
        lenient("""{"a" 1}""")
        lenient("""{"a":1 "b":2}""")
    }

    @Test
    fun refusesARepeatedKey() {
        lenient("""{"a":1,"a":1}""")
        lenient("""{"origin":"x","origin":"y"}""")
        // The same key written another way.
        lenient("""{"a":1,"a":2}""")
        lenient("""{"/":1,"\/":2}""")
        lenient("""{"x":{"a":1,"b":2,"a":3}}""")
        lenient("""[{"a":1,"a":2}]""")
        // The same key in two objects is not repeated.
        strict("""{"a":{"a":1},"b":{"a":1}}""")
    }

    @Test
    fun refusesAnythingAfterTheValue() {
        lenient("""{"a":1}x""")
        lenient("""{"a":1}{}""")
        lenient("""[1]]""")
        lenient("""{"a":1}""" + "\u0000")
        lenient("1 2")
        lenient("""{"a":1} ,""")
    }

    @Test
    fun refusesNumbersJsonDoesNotHave() {
        for (n in listOf("01", "-", "+1", "1.", ".5", "0x1F", "0X1f", "010", "1e", "1e+", "NaN", "Infinity", "-Infinity", "1_000", "1.5.2", "--1")) {
            lenient("[$n]")
        }
    }

    @Test
    fun refusesBadStringsAndLiterals() {
        lenient("\"a")
        lenient("[\"a\nb\"]")
        lenient("[\"a\u0000b\"]")
        lenient("[\"a\u001fb\"]")
        lenient("""["\x41"]""")
        lenient("""["\u00g0"]""")
        lenient("""["\u00e"]""")
        lenient("""["\a"]""")
        lenient("""["\"]""")
        for (literal in listOf("True", "NULL", "nul", "falsey", "undefined", "tru")) lenient("[$literal]")
    }

    @Test
    fun refusesEmptyTextAndUnclosedOrOddContainers() {
        for (text in listOf("", " ", "{", "[", "}", "]", "{\"a\"}", "{\"a\":}", "{1:2}", "[}", "{]", " {}", "{} ", "﻿{}")) {
            lenient(text)
        }
    }

    @Test
    fun refusesNestingPastItsBound() {
        lenient("[".repeat(STRICT_JSON_DEPTH + 1) + "]".repeat(STRICT_JSON_DEPTH + 1))
        lenient("{\"a\":".repeat(STRICT_JSON_DEPTH + 1) + "1" + "}".repeat(STRICT_JSON_DEPTH + 1))
        // Far past it, without a stack overflow.
        lenient("[".repeat(100_000))
    }

    @Test
    fun parsesAStrictObjectOrArrayOnly() {
        assertEquals(1, strictObject("""{"a":1}""")!!.getInt("a"))
        assertEquals(2, strictArray("""[1,2]""")!!.length())
        assertNull(strictObject("""[1]"""))
        assertNull(strictObject("\"x\""))
        assertNull(strictObject("7"))
        assertNull(strictArray("""{"a":1}"""))
        assertNull(strictObject("""{a:1}"""))
        assertNull(strictObject("""{"a":1,"a":2}"""))
        assertNull(strictArray("""[1];"""))
        assertNull(strictArray("""['a']"""))
        assertNotNull(strictObject(""" {"a":[{"b":null}]} """))
    }
}
