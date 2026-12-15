package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * INF-13695, as the iPhone kit's `PhoneLinkedWordsTests` (INF-7045's plan, part 2): Android links a thread reply's
 * addresses exactly where the computer does. Each reading is a reply and the computer's own split of it
 * (`splitCardBodyUrls`, written by scripts/generate-phone-scene.ts).
 */
class PhoneLinkedWordsTest {
    @Test fun splitsEachReplyAsTheComputerDoes() {
        val readings = iosFixture("PhoneLinkedWords.generated.json").list
        assertTrue(readings.isNotEmpty())
        for (reading in readings) {
            val text = reading["text"].text!!
            val expected = reading["parts"].list.map {
                val value = it["value"].text!!
                if (it["type"].text == "url") PhoneLinkedWords.Part.Address(value) else PhoneLinkedWords.Part.Text(value)
            }
            assertEquals(text, expected, PhoneLinkedWords.parts(text))
        }
    }
}
