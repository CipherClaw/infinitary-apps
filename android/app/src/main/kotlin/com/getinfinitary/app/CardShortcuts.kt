package com.getinfinitary.app

import android.content.Context
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import com.getinfinitary.kit.PhoneGlance
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneShortcut
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The waiting cards a press and hold on the app's icon offers beside the three fixed shortcuts (docs/android.md, "App
 * shortcuts"): the widget's record's cards in Home's order, each opening its card through the widget's link. They follow
 * every write of the record, so once the phone shows no computer, as after Leave, none is offered. A card shortcut a
 * person placed on the home screen cannot be taken off it by the app, so once its card no longer waits it loses its title
 * and turns off, and no title stays outside the app.
 */
object CardShortcuts {
    /** Offers the cards of the record the widget draws now. A refusal by Android, such as its rate limit, waits for the next write. */
    suspend fun follow(context: Context) {
        val glance = withContext(Dispatchers.IO) { ShortcutActivity.record(context) }
        runCatching { offer(context, glance) }
    }

    private fun offer(context: Context, glance: PhoneGlance?) {
        val shortcuts = context.getSystemService(ShortcutManager::class.java) ?: return
        val offered = PhoneShortcut.cardShortcuts(glance)
        val ids = offered.map { it.id }.toSet()
        val pinned = shortcuts.pinnedShortcuts.filter { PhoneShortcut.isCardShortcut(it.id) }
        val gone = pinned.filter { it.id !in ids }
        if (gone.isNotEmpty()) {
            shortcuts.updateShortcuts(gone.map { untitled(context, it.id) })
            shortcuts.disableShortcuts(gone.map { it.id }, PhoneMessages.`cardOverlayNothing`())
        }
        // A placed card shortcut whose card waits again is offered again.
        pinned.filter { it.id in ids && !it.isEnabled }.map { it.id }.takeIf { it.isNotEmpty() }?.let(shortcuts::enableShortcuts)
        shortcuts.setDynamicShortcuts(offered.mapIndexed { rank, card -> shortcut(context, card, rank) })
    }

    private fun shortcut(context: Context, card: PhoneShortcut.CardShortcut, rank: Int): ShortcutInfo =
        ShortcutInfo.Builder(context, card.id)
            .setShortLabel(card.title)
            .setLongLabel(card.title)
            .setIcon(Icon.createWithResource(context, R.drawable.shortcut_card))
            .setIntent(ShortcutActivity.link(context, card.link))
            .setRank(rank)
            .build()

    /** A placed card shortcut whose card no longer waits, named by the fixed shortcut's words rather than the card's title. */
    private fun untitled(context: Context, id: String): ShortcutInfo =
        ShortcutInfo.Builder(context, id)
            .setShortLabel(PhoneMessages.`phoneShortcutOpenTitle`())
            .setLongLabel(PhoneMessages.`phoneShortcutOpenTitle`())
            .build()
}
