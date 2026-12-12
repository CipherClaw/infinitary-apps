package com.getinfinitary.app.journeys

import android.os.SystemClock
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.fail
import java.util.regex.Pattern

/**
 * What the Secrets and take over parts share (scripts/android-test-plan.ts): the emulator's screen lock, which answers
 * the system's question where the iPhone's simulator answers with Face ID, and the card's own scrolling to a choice
 * below the fold. The emulator has no fingerprint, so the system asks for the screen lock's PIN, which the journey types
 * as a person would.
 */
abstract class SecretsJourney : Journey() {
    private var locked = false

    /**
     * Sets the emulator's screen lock PIN, which Android Keystore needs before it makes a key that asks for the person,
     * and keeps the screen on so the lock never closes over the app.
     */
    protected fun setScreenLock() {
        device.executeShellCommand("svc power stayon true")
        // A run that ended before its own clean-up leaves the PIN set, and a new PIN then needs the old one.
        device.executeShellCommand("locksettings clear --old $PIN")
        val said = device.executeShellCommand("locksettings set-pin $PIN")
        if (!said.contains("set to", ignoreCase = true)) fail("The emulator refused its screen lock PIN: $said")
        locked = true
    }

    @After fun clearScreenLock() {
        if (locked) device.executeShellCommand("locksettings clear --old $PIN")
        locked = false
    }

    /**
     * Answers the system's own question with the screen lock's PIN: the field is the system's, never the app's, and the
     * question closes once the PIN is entered.
     */
    protected fun answerScreenLock() {
        val field = device.wait(Until.findObject(SYSTEM_FIELD), WAIT_MS) ?: fail("The system never asked for the screen lock\n${dump()}").let { error("unreachable") }
        field.click()
        device.executeShellCommand("input text $PIN")
        device.executeShellCommand("input keyevent 66")
        if (!device.wait(Until.gone(SYSTEM_FIELD), WAIT_MS)) fail("The system's question stayed after the PIN\n${dump()}")
    }

    /** Waits until the system's question shows, then backs out of it as a person who changes their mind would. */
    protected fun cancelScreenLock() {
        device.wait(Until.findObject(SYSTEM_FIELD), WAIT_MS) ?: fail("The system never asked for the screen lock\n${dump()}")
        device.pressBack()
        if (!device.wait(Until.gone(SYSTEM_FIELD), WAIT_MS)) fail("The system's question stayed after Back\n${dump()}")
    }

    /**
     * The control with this tag on the shown card, scrolled into view the way a person scrolls: UiAutomator sees only
     * what is on the screen, and the card's foot sits below the fold once its body, note and choices are drawn.
     */
    protected fun reveal(selector: BySelector, why: String, tag: String? = null): UiObject2 {
        // A card redrawn as its body settles replaces the node just found, which then reads as stale.
        if (waitFor(selector, 2_000) != null) shown(selector)?.let { return it }
        if (tag != null) CardNodes.reveal(device) { CardNodes.bounds(instrumentation, tag) }
        requireVisible(selector, why, 5_000)
        return shown(selector) ?: throw AssertionError("Only a neighbouring card showed $why\n${dump()}")
    }

    protected fun reveal(tag: String, why: String = tag): UiObject2 = reveal(By.res(tag), why, tag)

    /**
     * Brings the card titled `title` to the stage and reveals its control `tag`, which only that card carries. The row
     * keeps the card it shows by its id, but a card the computer sends again just after it arrives can take the stage
     * back to its neighbour, so the card is paged to again until its control is on screen.
     */
    protected fun onCard(title: String, tag: String, why: String = tag): UiObject2 {
        repeat(MOST_PAGINGS) {
            // A card scrolled past its title shows no title to page by, and its control on screen says it is the one shown.
            if (!onStage(tag) && stageTitle() != title) pageTo(title)
            if (waitFor(By.res(tag), 3_000) != null && onStage(tag)) return reveal(tag, why)
            if (stageTitle() == title) return reveal(tag, why)
        }
        return reveal(tag, why)
    }

    /**
     * Whether a control with this tag sits on the card the stage shows. The pager's neighbours peek in at the screen's
     * edges, a few pixels wide, and their controls read as on the screen there too.
     */
    private fun onStage(tag: String): Boolean = runCatching { device.findObjects(By.res(tag)).any(::onStage) }.getOrDefault(false)

    /** The title of the card the stage shows, never a neighbour's peeking in at the edge, or null. */
    private fun stageTitle(): String? =
        runCatching { device.findObjects(By.res("card-title")).firstOrNull(::onStage)?.text }.getOrNull()

    /**
     * Pages through the pager's chevrons toward the card titled `title`, forward until the stage stops moving and then
     * back, since a card can arrive on either side of the one shown.
     */
    private fun pageTo(title: String) {
        var forward = true
        repeat(MOST_CARDS * 2) {
            val before = stageTitle()
            if (before == title) return
            val chevrons = waitFor(By.res("card-pager"), 2_000)?.let { pager -> runCatching { pager.children.filter { it.isClickable } }.getOrNull() }
            val chevron = (if (forward) chevrons?.lastOrNull() else chevrons?.firstOrNull()) ?: return@repeat
            runCatching { chevron.click() }
            device.waitForIdle()
            if (stageTitle() == before) forward = !forward
        }
    }

    /** Whether the node sits outside every card page, or inside the one the stage shows. */
    private fun onStage(node: UiObject2): Boolean {
        var page: UiObject2? = node
        while (page != null && page.resourceName?.startsWith("card-card-") != true) page = page.parent
        return page == null || page.visibleBounds.width() > device.displayWidth / 2
    }

    /** The first match on screen on the shown card; a node a redraw replaced reads as stale and counts as none. */
    private fun shown(selector: BySelector): UiObject2? =
        runCatching { device.findObjects(selector).firstOrNull { onStage(it) && onScreen(it) } }.getOrNull()

    private fun onScreen(node: UiObject2): Boolean {
        val bounds = node.visibleBounds
        return bounds.height() >= 8 && bounds.bottom <= device.displayHeight
    }

    /** Waits until the control holding `node` takes a press; a card's choices wait for its body to be drawn. */
    protected fun waitUntilEnabled(selector: BySelector, why: String, timeout: Long = 20_000) {
        eventually("$why never took a press", timeout) { device.findObject(selector)?.isEnabled == true }
    }

    /** The words a control shows, its own or its first child's. */
    protected fun textOf(node: UiObject2): String? =
        node.text?.takeIf { it.isNotEmpty() } ?: node.findObject(By.text(ANY_WORDS))?.text

    protected fun eventually(why: String, timeout: Long = WAIT_MS, check: () -> Boolean) {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (SystemClock.uptimeMillis() < deadline) {
            if (runCatching(check).getOrDefault(false)) return
            SystemClock.sleep(200)
        }
        fail("$why\n${dump()}")
    }

    protected fun cardGone(title: String, timeout: Long = 20_000) {
        if (!waitForGone(By.res("card-title").text(title), timeout)) fail("The card \"$title\" stayed\n${dump()}")
    }

    protected fun JSONObject.list(name: String): List<JSONObject> = optJSONArray(name)?.objects().orEmpty()

    protected fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

    protected fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }

    companion object {
        const val PIN = "1234"
        private const val MOST_PAGINGS = 3
        private const val MOST_CARDS = 12
        /** The system's own password field, in whatever package shows it on this Android version. */
        private val SYSTEM_FIELD: BySelector = By.clazz("android.widget.EditText").pkg(Pattern.compile("^(?!com\\.getinfinitary\\.app$).+"))
        private val ANY_WORDS: Pattern = Pattern.compile(".+")
    }
}
