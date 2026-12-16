package com.getinfinitary.app.store

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.view.KeyEvent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getinfinitary.app.MainActivity
import com.getinfinitary.app.R
import com.getinfinitary.kit.PhoneMessages as Words
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** The Play listing uses the installed app's own sample and catalog, without a join or a test home. */
@RunWith(AndroidJUnit4::class)
class PlayListingCapture {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val args = InstrumentationRegistry.getArguments()

    @Test fun capture() {
        assertEquals(args.getString("catalogLanguage"), compose.activity.getString(R.string.catalog_language))
        val shape = requireNotNull(args.getString("listingShape"))
        shown("open-sample").performClick()
        shown("card-sample-photo")
        when (shape) {
            "phone" -> {
                photo("01-choice", "card-sample-photo", Words.`phoneSampleCardPhotoTitle`())
                nextCard()
                photo("02-decision", "card-sample-friday", Words.`phoneSampleCardFridayTitle`())
                nextCard()
                photo("03-update", "card-sample-swap", Words.`phoneSampleCardSwapTitle`())
                key(KeyEvent.KEYCODE_2)
                photo("04-tasks", "task-sample-3", Words.`phoneTabTasks`())
                shown("task-sample-3").performClick()
                photo("05-task-record", "record-tabs", Words.`phoneSampleTaskNewsletter`())
                key(KeyEvent.KEYCODE_3)
                photo("06-activity", "activity-text", Words.`phoneTabActivity`())
                key(KeyEvent.KEYCODE_I)
                photo("07-computer", "home-name", Words.`phoneAppYourComputer`())
                key(KeyEvent.KEYCODE_ESCAPE, 0)
                shown("settings-button").performClick()
                photo("08-settings", "settings-computer", Words.`phoneCommonSettings`())
            }
            "tablet" -> {
                photo("01-choice", "card-sample-photo", Words.`phoneSampleCardPhotoTitle`())
                showTasksWithCard()
                photo("02-tasks", "task-sample-3", Words.`phoneTabTasks`())
                shown("task-sample-3").performClick()
                photo("03-task-record", "record-tabs", Words.`phoneSampleTaskNewsletter`())
                key(KeyEvent.KEYCODE_3)
                photo("04-activity", "activity-text", Words.`phoneTabActivity`())
            }
            "square-inner", "wide-inner" -> {
                showTasksWithCard()
                val name = if (shape == "square-inner") "01-square-inner" else "02-wide-inner"
                photo(name, "card-sample-photo", Words.`phoneSampleCardPhotoTitle`())
            }
            "wide-outer" -> photo("03-wide-outer", "card-sample-photo", Words.`phoneSampleCardPhotoTitle`())
            else -> error("No screenshot set for $shape")
        }
    }

    private fun showTasksWithCard() {
        key(KeyEvent.KEYCODE_2)
        if (compose.onAllNodesWithTag("phone-sidebar").fetchSemanticsNodes().isEmpty()) {
            shown("toggle-phone-panels").performClick()
        }
        shown("task-sample-3")
    }

    private fun shown(tag: String) = if (tag == "activity-text") {
        val rows = compose.onAllNodesWithTag(tag)
        compose.waitUntil(15_000) { rows.fetchSemanticsNodes().isNotEmpty() && rows[0].isDisplayed() }
        rows[0]
    } else {
        compose.onNodeWithTag(tag).also { node ->
            compose.waitUntil(15_000) { node.isDisplayed() }
            node.assertIsDisplayed()
        }
    }

    private fun photo(name: String, tag: String, caption: String) {
        shown(tag)
        if (tag.startsWith("card-sample-")) {
            val body = compose.onAllNodes(hasTestTag("card-body") and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true)
            // The WebView stays at its 48 dp placeholder until its first body layout reaches Compose.
            val placeholder = 48 * compose.activity.resources.displayMetrics.density
            compose.waitUntil(15_000) { body.fetchSemanticsNodes().any { it.boundsInRoot.height > placeholder } }
        }
        instrumentation.uiAutomation.waitForIdle(250, 5_000)
        val display = args.getString("captureDisplay")?.takeUnless { it == "none" }?.let {
            require(it.all(Char::isDigit) && it.isNotEmpty())
            " -d $it"
        }.orEmpty()
        val image = ParcelFileDescriptor.AutoCloseInputStream(
            instrumentation.uiAutomation.executeShellCommand("screencap -p$display")
        ).use { requireNotNull(BitmapFactory.decodeStream(it)) }
        // Play's PNGs must be opaque; keep the emulator's full raster without scaling or framing it.
        image.setHasAlpha(false)
        val out = File(compose.activity.filesDir, "play-listing").apply { mkdirs() }
        try {
            File(out, "$name.png").outputStream().use { assertTrue(image.compress(Bitmap.CompressFormat.PNG, 100, it)) }
            File(out, "$name.txt").writeText("$caption\n")
        } finally {
            image.recycle()
        }
    }

    private fun nextCard() = key(KeyEvent.KEYCODE_RIGHT_BRACKET, KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON)

    private fun key(code: Int, meta: Int = KeyEvent.META_CTRL_ON) {
        val now = SystemClock.uptimeMillis()
        for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP)) {
            instrumentation.sendKeySync(KeyEvent(now, SystemClock.uptimeMillis(), action, code, 0, meta))
        }
        compose.waitForIdle()
    }
}
