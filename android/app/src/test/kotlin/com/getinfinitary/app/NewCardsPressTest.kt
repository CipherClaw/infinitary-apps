package com.getinfinitary.app

import android.app.Application
import android.view.KeyEvent
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneSwipeToDecide
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Ctrl+Alt+Shift+] shows the next new card among the cards Home shows now (docs/android.md, "Keyboard"), after the
 * computer changed the stack while Home's row or deck stayed on screen. The bug: the keys journey's one press showed
 * nothing on the tablet when the new cards replaced the stack under a row that stayed, since the press walked the cards
 * the row first drew. Data: the iPhone kit's Home fixture cards, and two more made from its chart card.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = WIDE)
class NewCardsPressTest : PhoneScreenFixture() {
    private val window get() = (compose as AndroidComposeTestRule<*, *>).activity.window.decorView
    private val chart = StandInComputer.home.list[0]
    private val buoys = StandInComputer.home.list[1]
    private val plan = card("c-plan", "Plan the harbour clean-up")
    private val pilot = card("c-pilot", "Answer the pilot's call")

    private fun card(id: String, title: String) = JsonObject(chart.jsonObject + mapOf(
        "id" to JsonPrimitive(id), "title" to JsonPrimitive(title), "lifecycleId" to JsonPrimitive("life-$id"),
        "offerId" to JsonPrimitive("offer-$id"), "currentUpdateId" to JsonPrimitive("update-$id"),
    ))

    /** The computer's new stack, sent while Home stays on screen. */
    private fun restack(computer: StandInComputer, session: PhoneSession, cards: List<JsonElement>) {
        val ids = cards.map { it["id"].text }
        computer.frame("t" to "push", "seq" to 1, "channel" to "inf:cards", "payload" to JsonArray(cards))
        until { computer.answer(JsonArray(cards)); session.cards.value.map { it.id } == ids }
        compose.waitForIdle()
    }

    private fun showing(position: Int, total: Int) =
        compose.onNodeWithTag("card-pager-count").assertTextEquals(PhoneMessages.`phoneCardsPagerPosition`(`position` = "$position", `total` = "$total"))

    private fun nextNewByKeys() = press(
        window, KeyEvent.KEYCODE_RIGHT_BRACKET,
        KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON or KeyEvent.META_ALT_ON or KeyEvent.META_ALT_LEFT_ON or
            KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON,
    )

    /** The keys journey's step: one card on the row, then three new ones in its place, and the press shows the second. */
    @Test fun theKeysShowTheNextNewCardAfterTheStackIsReplacedUnderTheRow() {
        val computer = StandInComputer()
        val session = inReach(computer, cards = JsonArray(listOf(buoys)))
        restack(computer, session, listOf(chart, plan, pilot))
        showing(1, 3)
        nextNewByKeys()
        showing(2, 3)
    }

    /** Swipe to decide's deck takes the same keys: one card, then three new ones in its place, and the press shows the second. */
    @Test fun theKeysShowTheNextNewCardAfterTheStackIsReplacedUnderTheDeck() {
        val saved = PreferencesSaved(context)
        PhoneSwipeToDecide.save(true, saved)
        val computer = StandInComputer()
        val session = inReach(computer, cards = JsonArray(listOf(buoys)), appearance = PhoneAppearance(saved))
        compose.onNodeWithTag("card-deck").assertExists()
        restack(computer, session, listOf(chart, plan, pilot))
        showing(1, 3)
        nextNewByKeys()
        showing(2, 3)
    }
}
