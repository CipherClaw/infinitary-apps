package com.getinfinitary.app

import android.app.Application
import com.getinfinitary.kit.PhoneMessages
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The merge card's step lines on Android, as the Mac's `stepMomentLines` draws them (INF-14081's approved plan, part
 * step-moment: "Strips show the pick"): a step waiting for a tag or an outside event says so under it, and a step that
 * waits only for the merge adds nothing, since the lead already says it. The iPhone's `PhoneStepMomentLinesTests` reads
 * the same steps.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class StepMomentLinesTest {
    private fun lines(step: String) = stepMomentLines(Json.parseToJsonElement(step))

    @Test fun aTagStepNamesItsExpressionAndAnEventStepItsEvent() {
        assertEquals(
            listOf(PhoneMessages.`planStepAsksAfter`(need = PhoneMessages.`planNeedTagMatching`(expression = "^v[0-9]"))),
            lines("""{"id":"tell","moment":"tag","moment_tag":"^v[0-9]"}"""),
        )
        assertEquals(
            listOf(PhoneMessages.`planStepAsksAfter`(need = PhoneMessages.`planNeedTag`())),
            lines("""{"id":"tell","moment":"tag"}"""),
        )
        assertEquals(
            listOf(PhoneMessages.`planStepAsksAfter`(need = PhoneMessages.`planNeedEvent`(event = "the production deploy run"))),
            lines("""{"id":"tell","waits_for":{"integration":"github","event":"deployment_status","why":"the production deploy run"}}"""),
        )
    }

    @Test fun aStepAtTheMergeOrWithNoMomentAddsNoLine() {
        assertEquals(emptyList<String>(), lines("""{"id":"tell","at_merge":true}"""))
        assertEquals(emptyList<String>(), lines("""{"id":"tell"}"""))
    }
}
