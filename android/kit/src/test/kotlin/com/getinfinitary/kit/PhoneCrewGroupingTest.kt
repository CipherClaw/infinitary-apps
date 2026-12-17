package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * INF-14053's plan, the captain's "make this setting per-device, so different devices can render different grouping":
 * this phone keeps its own Group crew animation, and one that has not chosen draws the computer's choice, as the
 * iPhone's `PhoneCrewGroupingTests` checks.
 */
class PhoneCrewGroupingTest {
    @Test fun eachChoiceIsKeptOnThisPhoneOnly() {
        val kept = mutableMapOf<String, String>()
        val saved = object : PhoneSaved {
            override fun read(key: String) = kept[key]
            override fun write(key: String, value: String?) { if (value == null) kept.remove(key) else kept[key] = value }
        }
        assertNull(PhoneCrewGrouping.saved(saved))
        for (grouping in listOf("none", "project", "computer")) {
            PhoneCrewGrouping.save(grouping, saved)
            assertEquals(grouping, PhoneCrewGrouping.saved(saved))
        }
        // A value a later version saved and this one does not know reads as no choice yet.
        kept["phone-crew-grouping"] = "by-team"
        assertNull(PhoneCrewGrouping.saved(saved))
    }

    @Test fun thisPhonesChoiceIsDrawnOverTheComputersAndByComputerWhereTheComputerCannotGroup() {
        assertEquals("none", PhoneCrewGrouping.drawn(saved = "none", heard = "project", homeGroupsCrew = true))
        assertEquals("project", PhoneCrewGrouping.drawn(saved = null, heard = "project", homeGroupsCrew = true))
        assertEquals("computer", PhoneCrewGrouping.drawn(saved = null, heard = null, homeGroupsCrew = true))
        assertEquals("computer", PhoneCrewGrouping.drawn(saved = "none", heard = null, homeGroupsCrew = false))
    }
}
