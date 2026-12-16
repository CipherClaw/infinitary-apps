package com.getinfinitary.app.pictures

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.getinfinitary.app.LocalPalette
import com.getinfinitary.app.PhoneLook
import com.getinfinitary.app.ShortcutPanel
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneShortcut

/**
 * The app shortcuts' panel (docs/android.md, "App shortcuts") over the app's own background, standing in for the app in
 * use under it: Message asking for words, Message sending them, and its answer once the computer accepted.
 */
@Composable
private fun OverApp(content: @Composable () -> Unit) = PhoneLook {
    Box(Modifier.fillMaxSize().background(LocalPalette.current.background)) { content() }
}

@Composable
fun ShortcutMessagePicture() = OverApp {
    ShortcutPanel(
        title = PhoneMessages.`phoneShortcutMessageTitle`(), state = ShortcutPanel.Asking,
        words = "Ship the release notes after the checks pass", onClose = {},
    )
}

@Composable
fun ShortcutSendingPicture() = OverApp {
    ShortcutPanel(
        title = PhoneMessages.`phoneShortcutMessageTitle`(), state = ShortcutPanel.Sending,
        words = "Ship the release notes after the checks pass", onClose = {},
    )
}

@Composable
fun ShortcutSentPicture() = OverApp {
    ShortcutPanel(
        title = PhoneMessages.`phoneShortcutMessageTitle`(),
        state = ShortcutPanel.Answered(PhoneShortcut.said(PhoneShortcut.Sent.Accepted, "Studio")), onClose = {},
    )
}

/** Check's panel while it tries the computer. */
@Composable
fun ShortcutCheckingPicture() = OverApp {
    ShortcutPanel(title = PhoneMessages.`phoneShortcutCheckTitle`(), state = ShortcutPanel.Checking, onClose = {})
}
