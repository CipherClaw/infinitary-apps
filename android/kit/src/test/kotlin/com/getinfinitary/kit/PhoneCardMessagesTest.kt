package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The lines a card's back shows, as the iPhone's `PhoneCardPane.messages` reads them: INF-3071, a card its author ended
 * after the captain saw it carries the computer's app line in its thread, among the messages by when it ended, as on the
 * Mac. The ended fact is as `CardService` writes it (src/shared/endedCard.ts), its line as `endedLineWords` words it.
 */
class PhoneCardMessagesTest {
    private val question = mapOf("who" to "crewmate", "text" to "Should the meter read kWh or MWh?", "at" to 1_793_000_001_000)
    private val reply = mapOf("who" to "captain", "text" to "kWh, as the bills do.", "at" to 1_793_000_002_000)
    private val later = mapOf("who" to "crewmate", "text" to "Started the kWh change on the meter page.", "at" to 1_793_000_004_000)
    private val line = "Your first mate ended this card: The crewmate on this task answered it under its own card. Nothing on it waits on you."
    private val thread = json(mapOf("cardId" to "meter-plan", "messages" to listOf(question, reply, later)))

    private fun card(extra: Map<String, Any?>) = PhoneCard.read(json(mapOf(
        "id" to "meter-plan", "title" to "The meter reads kWh", "author" to "crewmate", "taskId" to "t-meter",
        "body" to "<p>The meter page reads kWh.</p>", "actions" to emptyList<Any>(),
    ) + extra))

    @Test fun anEndedCardsLineReadsAmongItsThreadByWhenItEnded() {
        val ended = card(mapOf("ended" to mapOf("by" to "firstmate", "at" to 1_793_000_003_000, "line" to line)))
        assertEquals(
            json(listOf(question, reply, mapOf("who" to "host", "text" to line, "at" to 1_793_000_003_000), later)).list,
            ended.messages(thread),
        )
    }

    @Test fun aCardNoOneEndedShowsItsThreadAndAPastCardItsOwnLines() {
        assertEquals(json(listOf(question, reply, later)).list, card(emptyMap()).messages(thread))
        // A past card's lines are its own, kept with its ending; the computer's thread no longer speaks for it.
        val past = card(mapOf("ending" to mapOf("by" to "captain", "at" to 1_793_000_005_000), "messages" to listOf(question)))
        assertEquals(json(listOf(question)).list, past.messages(thread))
    }
}
