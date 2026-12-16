package com.getinfinitary.app

import android.app.Application
import android.os.SystemClock
import android.view.MotionEvent
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import com.getinfinitary.kit.StandInComputer
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.ParameterizedRobolectricTestRunner.Parameters
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The approved Android plan's stylus part (INF-10381, part 8): a stylus touch anywhere moves the message box to the top
 * of Home's column with the card under it, on a phone, an upright tablet and a tablet on its side, notes that the device
 * has seen a stylus, and a finger's focus on the box puts it back at the foot. The pictures go into
 * `build/outputs/roborazzi` as `stylus-<pose>.png`.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35])
class PhoneStylusScreensTest(private val pose: Pose) : PhoneScreenFixture() {
    enum class Pose(val widthDp: Int, val heightDp: Int) { Phone(411, 891), TabletUpright(800, 1280), TabletOnItsSide(1280, 800) }

    private fun top(tag: String): Float = compose.onNode(hasTestTag(tag), useUnmergedTree = true).getBoundsInRoot().top.value
    private fun card() = compose.onNode(hasTestTag("card-title") and hasText(HERO), useUnmergedTree = true).getBoundsInRoot()

    /** A stylus pressed and lifted at `x`, `y` dp in the window, as the system hands a pen's touch to it. */
    private fun stylusTap(window: android.view.View, x: Float, y: Float) {
        val properties = arrayOf(MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_STYLUS })
        val coords = arrayOf(MotionEvent.PointerCoords().apply { this.x = x * 2; this.y = y * 2; pressure = 1f; size = 1f })
        val down = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, 1, properties, coords, 0, 0, 1f, 1f, 0, 0,
                android.view.InputDevice.SOURCE_STYLUS, 0)
            window.dispatchTouchEvent(event)
            event.recycle()
        }
        compose.waitForIdle()
    }

    @Test fun aStylusMovesTheMessageBoxToTheTopAndAFingerPutsItBack() {
        RuntimeEnvironment.setQualifiers("w${pose.widthDp}dp-h${pose.heightDp}dp-xhdpi")
        val prefs = PhoneFoldPrefs(MemorySaved())
        inReach(StandInComputer(), foldPrefs = prefs)
        compose.waitForIdle()
        assertTrue("the message box starts at the foot, under the card", top("message-box") > card().bottom.value)

        val window = (compose as androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>).activity.window.decorView
        val card = card()
        // The stylus touches the card's empty lower part, which no control takes.
        stylusTap(window, (card.left.value + card.right.value) / 2, top("message-box") - 120f)
        assertTrue("a stylus was noted", prefs.stylusSeen.value)
        assertTrue("the message box stands over the card", top("message-box") < card().top.value)
        picture("stylus-${pose.name.lowercase()}-top")

        compose.onNode(hasTestTag("message-input"), useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertTrue("a finger's focus puts the box back at the foot", top("message-box") > card().bottom.value)
    }

    companion object {
        /** The Home fixture's shown card. */
        private const val HERO = "Chart the northern entrance"

        @JvmStatic
        @Parameters(name = "{0}")
        fun cases(): List<Array<Any>> = Pose.entries.map { arrayOf(it) }
    }
}
