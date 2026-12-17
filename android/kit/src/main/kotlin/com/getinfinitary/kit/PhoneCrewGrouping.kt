package com.getinfinitary.kit

/**
 * INF-14053's plan: Group crew animation on this phone, under Settings, Appearance beside its Theme, kept in the app's
 * preferences and never sent to the computer (docs/android.md, "Grouping the crew"), as the iPhone's
 * `PhoneCrewGrouping`. Nothing saved means this phone has not chosen yet, so it starts from the computer's own choice,
 * once.
 */
object PhoneCrewGrouping {
    const val KEY = "phone-crew-grouping"

    /** Each choice in the order Settings lists them, as the computer names them. */
    val choices = listOf("computer", "project", "none")

    /** This phone's choice, or null while it has none; a value this version does not know is none. */
    fun saved(saved: PhoneSaved): String? = saved.read(KEY)?.takeIf { it in choices }

    fun save(grouping: String, saved: PhoneSaved) {
        if (grouping in choices) saved.write(KEY, grouping)
    }

    /**
     * What the crew scene draws: this phone's choice, else the computer's as heard, else by computer. A computer without
     * `crew-grouping` offers no choice, so its crew sit by computer.
     */
    fun drawn(saved: String?, heard: String?, homeGroupsCrew: Boolean): String =
        if (!homeGroupsCrew) "computer" else saved ?: heard ?: "computer"
}
