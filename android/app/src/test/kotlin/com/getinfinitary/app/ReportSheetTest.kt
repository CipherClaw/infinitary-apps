package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import kotlinx.serialization.json.JsonArray
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A model's card or reply reported from the phone (ReportSheet.kt). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class ReportSheetTest : PhoneScreenFixture() {
    /** The shown card's Report: the fixture's chart card, which the first mate wrote, comes first. */
    private val chartReport = hasTestTag("card-report") and hasAnyAncestor(hasTestTag("card-c-chart"))

    /**
     * INF-14415, the captain's choice "Privately to Infinitary Labs, typed facts only, no words" (docs/sharing.md, "A
     * report of a model's words"): a card a model wrote has Report beside its size. The sheet lists what would go, with the
     * kind of model the computer names (the chart card's chip names a Codex model); Send waits for a reason; once sent,
     * Send goes, the sheet says so and points to /feedback, and the head's Cancel reads Done, the sheet's one Done. The send names the card, the reason picked and
     * this phone's kind.
     */
    @Test fun aModelsCardOffersReportWhoseSendCarriesThePickedReason() {
        val computer = StandInComputer(mapOf(
            PhoneRequest.`reportPreview`.raw to PhoneJson.parse("""{"place":"card","writer":"firstmate","model":{"kind":"named","name":"Codex"},"sends":"yes"}"""),
            PhoneRequest.`report`.raw to PhoneJson.parse("""{"outcome":"sent"}"""),
        ))
        inReach(computer, changes = listOf(PhoneContract.outputReport))
        compose.onNode(chartReport).assertContentDescriptionEquals(PhoneMessages.`phoneReportCard`())
        picture("card-report-bar")
        compose.onNode(chartReport).performClick()
        val model = PhoneMessages.`phoneReportFactModel`(`model` = "Codex")
        until { computer.answer(); compose.onAllNodesWithText(model).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(PhoneMessages.`phoneReportFactFirstmate`()).assertExists()
        compose.onNodeWithTag("report-send").assertIsNotEnabled()
        compose.onNodeWithTag("report-reason-violent").performClick().assertIsSelected()
        compose.onNodeWithTag("report-send").assertIsEnabled()
        picture("report-sheet-reason")
        val before = computer.invokes.size
        compose.onNodeWithTag("report-send").performScrollTo().performClick()
        until { computer.answer(); showing("report-more") }
        compose.onNodeWithTag("report-send").assertDoesNotExist()
        compose.onNodeWithTag("viewer-done").assertTextEquals(PhoneMessages.`phoneCommonDone`())
        compose.onAllNodesWithText(PhoneMessages.`phoneCommonDone`()).assertCountEquals(1)
        compose.onNodeWithTag("report-line").assertTextEquals(PhoneMessages.`phoneReportSent`())
        compose.onNodeWithTag("report-more").assertTextEquals(PhoneMessages.`phoneReportMore`())
        picture("report-sheet-sent")
        assertEquals(
            PhoneJson.parse("""{"target":{"place":"card","cardId":"c-chart"},"reason":"violent","device":"android_phone"}"""),
            asked(computer, PhoneRequest.`report`, before).single()["args"].list.single(),
        )
    }

    /** A computer from before reports is asked nothing: the sheet says to update it, and Send stays off with a reason picked. */
    @Test fun aComputerThatCannotTakeReportsSaysToUpdateItAndSendWaits() {
        val computer = StandInComputer()
        inReach(computer)
        compose.onNode(chartReport).performClick()
        until { showing("report-line") }
        compose.onNodeWithTag("report-line").assertTextEquals(PhoneMessages.`phoneReportUpdate`(`computer` = "Studio"))
        compose.onNodeWithTag("report-reason-other").performClick().assertIsSelected()
        compose.onNodeWithTag("report-send").assertIsNotEnabled()
        assertEquals(0, asked(computer, PhoneRequest.`reportPreview`).size)
    }

    /**
     * The first mate's reply on the strip is reported from its menu: a long press opens it, and so does the context-menu
     * key once the round has focus. The sheet reports the reply by its place.
     */
    @Test fun theFirstMatesReplyOffersReportFromALongPressAndTheContextMenuKey() {
        val computer = StandInComputer(mapOf(PhoneRequest.`lastTurn`.raw to conversation["lastTurn"]!!))
        inReach(computer, cards = JsonArray(emptyList()), changes = listOf(PhoneContract.outputReport))
        until { showing("last-turn-reply") }
        compose.onNodeWithTag("last-turn-reply", useUnmergedTree = true).performTouchInput { longClick() }
        until { showing("last-turn-reply-report") }
        compose.onNodeWithTag("last-turn-reply-report").assertTextContains(PhoneMessages.`phoneReportReply`()).performClick()
        until { showing("report-sheet") }
        compose.onNodeWithText(PhoneMessages.`phoneReportFactReply`()).assertExists()
        compose.onNodeWithText(PhoneMessages.`phoneReportFactFirstmate`()).assertExists()
        compose.onNodeWithTag("viewer-done").assertTextEquals(PhoneMessages.`phoneCommonCancel`()).performClick()
        until { !showing("report-sheet") }

        leaveTouchMode((compose as androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>).activity.window.decorView)
        compose.onNodeWithTag("last-turn").requestFocus().assertIsFocused().performKeyInput { pressKey(Key.Menu) }
        until { showing("last-turn-reply-report") }
        compose.onNodeWithTag("last-turn-reply-report").performClick()
        until { showing("report-sheet") }
        compose.onNodeWithText(PhoneMessages.`phoneReportFactReply`()).assertExists()
    }

    /** The sample shows Report on its cards, and its Send sends nothing and says so, then points to /feedback. */
    @Test fun theSamplesReportSendsNothingAndSaysSo() {
        val session = PhoneSession.sample(scope)
        compose.setContent { PhoneLook(dark = false, appearance = null) { PhoneWorkspace(PhoneHome(context, scope, "1.0.0"), session, null) } }
        session.start()
        val photo = hasTestTag("card-report") and hasAnyAncestor(hasTestTag("card-sample-photo"))
        until { compose.onAllNodes(photo).fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(photo).performClick()
        until { showing("report-sheet") }
        compose.onNodeWithTag("report-reason-offensive").performClick()
        compose.onNodeWithTag("report-send").performScrollTo().performClick()
        until { showing("report-more") }
        compose.onNodeWithTag("report-line").assertTextEquals(PhoneMessages.`phoneReportSample`())
        picture("report-sheet-sample")
    }
}
