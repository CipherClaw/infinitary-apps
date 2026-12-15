package com.getinfinitary.app

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.getinfinitary.kit.PhoneGlance
import com.getinfinitary.kit.PhoneGlanceSlots
import java.io.File
import java.security.KeyStore
import java.security.UnrecoverableKeyException
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The home screen widget's record (docs/android.md, "The home screen widget"): the app's slot and the push slot, each
 * one file in the app's no-backup folder sealed with AES-256-GCM under a key Android Keystore makes and never lets out,
 * so neither a backup nor a move to a new phone carries a title along. Each file is written whole and renamed into
 * place, so the widget, drawn in this process, never reads half a record.
 */
class PhoneGlanceStore(private val folder: File, private val seal: Seal = KeystoreSeal(ALIAS)) {
    /** Seals and opens a slot's bytes; `open` is null for bytes the key no longer opens. */
    interface Seal {
        fun seal(plain: ByteArray): ByteArray
        fun open(sealed: ByteArray): ByteArray?
    }

    /**
     * A slot's record, or null when none is kept. A file the key no longer opens, such as after Android cleared the
     * app's keys, or one of another version, reads as none and is let go; the next write replaces it.
     */
    fun read(slot: PhoneGlance.Slot): PhoneGlance? = synchronized(lock) {
        val file = file(slot)
        if (!file.exists()) return null
        val glance = seal.open(file.readBytes())?.let(PhoneGlance::decode)
        if (glance == null) file.delete()
        glance
    }

    fun save(glance: PhoneGlance, slot: PhoneGlance.Slot): Unit = synchronized(lock) {
        val staged = File(folder, "${name(slot)}.new")
        staged.writeBytes(seal.seal(PhoneGlance.encode(glance)))
        if (!staged.renameTo(file(slot))) error("The widget's record could not be saved")
    }

    fun forget(slot: PhoneGlance.Slot): Unit = synchronized(lock) {
        val file = file(slot)
        if (file.exists() && !file.delete()) error("The widget's record could not be emptied")
    }

    /** What the widget draws: the app's record, or the push's facts of the same computer when they are newer. */
    fun shown(): PhoneGlance? = synchronized(lock) {
        PhoneGlance.shown(runCatching { read(PhoneGlance.Slot.App) }.getOrNull(), runCatching { read(PhoneGlance.Slot.Push) }.getOrNull())
    }

    /** A sealed push's facts, kept by `PhoneGlanceSlots.keepPushed`; true when it wrote. */
    fun keepPushed(glance: PhoneGlance): Boolean = synchronized(lock) {
        PhoneGlanceSlots.keepPushed(glance, { read(PhoneGlance.Slot.App) }, { read(PhoneGlance.Slot.Push) }) { save(it, PhoneGlance.Slot.Push) }
    }

    private fun file(slot: PhoneGlance.Slot) = File(folder, name(slot))

    private fun name(slot: PhoneGlance.Slot) = when (slot) {
        PhoneGlance.Slot.App -> "glance-app.sealed"
        PhoneGlance.Slot.Push -> "glance-push.sealed"
    }

    companion object {
        const val ALIAS = "infinitary-glance"
        /** One lock for every store in the process: the app's writes and the widget's reads hold separate stores. */
        private val lock = Any()
    }
}

/** AES-256-GCM under the Android Keystore key `alias`, made on the first seal; Keystore picks each 12-byte nonce. */
class KeystoreSeal(private val alias: String) : PhoneGlanceStore.Seal {
    override fun seal(plain: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key()) }
        return cipher.iv + cipher.doFinal(plain)
    }

    override fun open(sealed: ByteArray): ByteArray? {
        val key = existingKey() ?: return null
        if (sealed.size <= NONCE) return null
        return try {
            Cipher.getInstance(CIPHER).run {
                init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, sealed, 0, NONCE))
                doFinal(sealed, NONCE, sealed.size - NONCE)
            }
        } catch (_: AEADBadTagException) { null }
    }

    private fun store(): KeyStore = KeyStore.getInstance(KeystoreKey.STORE).apply { load(null) }

    private fun existingKey(): SecretKey? = try {
        (store().getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.secretKey
    } catch (_: UnrecoverableKeyException) { null }

    private fun key(): SecretKey = existingKey() ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KeystoreKey.STORE).run {
        init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        generateKey()
    }

    private companion object {
        const val CIPHER = "AES/GCM/NoPadding"
        const val NONCE = 12
        const val TAG_BITS = 128
    }
}
