package com.getinfinitary.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneOutputReport
import com.getinfinitary.kit.PhoneOutputReport.Line
import com.getinfinitary.kit.PhoneSession
import kotlinx.coroutines.launch

/**
 * Report, the iPhone's `PhoneReportSheet` (docs/sharing.md, "A report of a model's words"): a reason, then exactly what
 * would go to Infinitary Labs and what never goes, before Send. One line under Send says why it waits, or how it went.
 * The sample sends nothing and says so.
 */
@Composable
internal fun ReportSheet(session: PhoneSession, target: PhoneOutputReport.Target, onClose: () -> Unit) {
    val palette = LocalPalette.current
    val mac by session.mac.collectAsState()
    // Each changes as the reach and the computer's version do, and `reportWaits` is read from both.
    val changesOff by session.changesOff.collectAsState()
    val takesReports by session.homeTakesReports.collectAsState()
    val waits = remember(changesOff, takesReports) { session.reportWaits }
    var reason by rememberSaveable { mutableStateOf<PhoneOutputReport.Reason?>(null) }
    var preview by remember { mutableStateOf<PhoneOutputReport.Preview?>(null) }
    var outcome by remember { mutableStateOf<Line?>(null) }
    var sending by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val device = PhoneLayout.device(LocalConfiguration.current.smallestScreenWidthDp)
    LaunchedEffect(target, waits == null) { session.reportPreview(target)?.let { preview = it } }
    val line = PhoneOutputReport.line(waits, preview, outcome)
    val finished = outcome == Line.Sent || outcome == Line.Sample
    val computer = mac.name

    fun send() {
        val picked = reason ?: return
        sending = true
        scope.launch {
            try { outcome = session.report(target, picked, device) } finally { sending = false }
        }
    }

    PhoneSheet(frosted = false, onClose = onClose, tall = true) {
        ViewerHead(
            if (target is PhoneOutputReport.Target.Card) PhoneMessages.`phoneReportCard`() else PhoneMessages.`phoneReportReply`(),
            onDone = onClose,
            done = if (finished) PhoneMessages.`phoneCommonDone`() else PhoneMessages.`phoneCommonCancel`(),
        )
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = PhoneTheme.space4)
                .padding(bottom = PhoneTheme.space5).testTag("report-sheet"),
            verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
        ) {
            Text(PhoneMessages.`phoneReportLead`(), style = PhoneFonts.callout, color = palette.secondary)
            Heading(PhoneMessages.`phoneReportWhy`())
            for (each in PhoneOutputReport.Reason.entries) {
                ReasonRow(each.words, chosen = reason == each, enabled = !finished, tag = "report-reason-${each.raw}") { reason = each }
            }
            Heading(PhoneMessages.`phoneReportWhatGoes`())
            Column(Modifier.testTag("report-facts"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                for (fact in PhoneOutputReport.facts(target, preview, computer)) Fact(fact)
            }
            Heading(PhoneMessages.`phoneReportNeverHeading`())
            Text(PhoneMessages.`phoneReportNever`(), style = PhoneFonts.subheadline, color = palette.secondary, modifier = Modifier.testTag("report-never"))
            // Once sent, the head's Cancel reads Done and is the sheet's one way out, as the iPhone's sheet keeps one Done.
            if (!finished) Box(Modifier.padding(top = PhoneTheme.space2)) {
                PhoneButton(
                    PhoneMessages.`phoneReportSend`(), primary = true, tag = "report-send",
                    enabled = PhoneOutputReport.canSend(reason, sending, line), onClick = ::send,
                )
            }
            line?.let {
                val warns = it != Line.Sent && it != Line.Sample
                Text(PhoneOutputReport.words(it, computer), style = PhoneFonts.caption, color = if (warns) palette.warning else palette.secondary,
                    modifier = Modifier.testTag("report-line"))
            }
            if (finished) Text(PhoneMessages.`phoneReportMore`(), style = PhoneFonts.caption, color = palette.secondary, modifier = Modifier.testTag("report-more"))
        }
    }
}

@Composable
private fun Heading(words: String) {
    Text(words, style = PhoneFonts.headline, color = LocalPalette.current.text, modifier = Modifier.padding(top = PhoneTheme.space2).semantics { heading() })
}

/** One line under What is sent, after a dot as the sheet's list draws it. */
@Composable
private fun Fact(words: String) {
    val palette = LocalPalette.current
    Row(horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Box(Modifier.padding(top = 8.dp).size(5.dp).background(palette.secondary, CircleShape))
        Text(words, style = PhoneFonts.subheadline, color = palette.text)
    }
}

/** One reason, drawn as Filter's rows are: the chosen one in the accent with its check. */
@Composable
private fun ReasonRow(words: String, chosen: Boolean, enabled: Boolean, tag: String, pick: () -> Unit) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(PhoneTheme.controlRadius)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(if (chosen) palette.accentDim else palette.raised)
            .border(1.dp, if (chosen) palette.accent else palette.line, shape)
            // A row keeps focus under touch, as Filter's do, so Escape still reaches the sheet after a swipe.
            .focusProperties { canFocus = true }
            .clickable(enabled = enabled, role = Role.RadioButton, onClick = pick).semantics { selected = chosen }
            .padding(PhoneTheme.space3).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(words, style = PhoneFonts.body, color = palette.text, modifier = Modifier.weight(1f))
        if (chosen) Icon(PhoneIcons.check, contentDescription = null, tint = palette.accent, modifier = Modifier.size(18.dp))
    }
}

/**
 * Report on a card's bar, face and back, beside the card's size: a flag that opens Report for a card a model wrote, the
 * first mate's or a crewmate's, past cards among them. It shows whatever the computer's version, since the sheet says
 * when the computer needs an update. A tap the card's scroll or the row took still lands (`tapThroughScroll`).
 */
@Composable
internal fun CardReportButton(session: PhoneSession, card: PhoneCard) {
    if (!PhoneOutputReport.reportable(card)) return
    val palette = LocalPalette.current
    var open by rememberSaveable(card.id) { mutableStateOf(false) }
    val words = PhoneMessages.`phoneReportCard`()
    IconButton(
        onClick = { open = true },
        modifier = Modifier.size(CARD_BAR).tapThroughScroll(enabled = true, onTap = { open = true }).testTag("card-report")
            .semantics { contentDescription = words },
    ) {
        Icon(PhoneIcons.flag, contentDescription = null, tint = palette.secondary, modifier = Modifier.size(18.dp))
    }
    if (open) ReportSheet(session, PhoneOutputReport.Target.Card(card.id, card.author)) { open = false }
}
