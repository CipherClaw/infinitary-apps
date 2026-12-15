package com.getinfinitary.kit

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

/**
 * What Settings' This phone says the phone may do on the computer, as the iPhone's Devices page words it: from
 * `changesOff` while `reach` is In reach, which then names the side to update, and all of it otherwise.
 */
fun PhoneSession.Companion.capability(reach: PhoneReach, changesOff: String?): String =
    changesOff?.takeIf { reach == PhoneReach.InReach }?.let { PhoneMessages.`phoneSettingsCapabilityRead`(`update` = it) }
        ?: PhoneMessages.`phoneSettingsCapabilityFull`()

/** A tool call's whole result, which the Crewmate tab opens from its line; null when the computer holds none. */
suspend fun PhoneSession.readResult(taskId: String, ref: String): PhoneResultText? {
    val value = read(PhoneRequest.`result`.raw, listOf(JsonPrimitive(taskId), JsonPrimitive(ref)))
    if (value is JsonNull) return null
    return try { PhoneResultText.read(value) } catch (_: Exception) { throw PhoneError.InvalidReply }
}
