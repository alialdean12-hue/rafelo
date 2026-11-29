package com.rafelo.vibes

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import java.io.File

/**
 * Pictures attached to every prompt through vibes.ai's "المكونات" (ingredients) menu:
 * a character, a style and a scene. Stored as JPEG files inside the app.
 */
object Ingredients {
    val kinds = listOf("character", "style", "scene")

    fun file(c: Context, kind: String) = File(c.filesDir, "ingredient_$kind.jpg")
    fun has(c: Context, kind: String) = file(c, kind).exists()
    fun clear(c: Context, kind: String) { file(c, kind).delete() }

    /** Copies a picked picture, scaled to at most 1536px, as JPEG. */
    fun save(c: Context, kind: String, uri: Uri): Boolean {
        val bmp = c.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it) } ?: return false
        val scale = minOf(1f, 1536f / maxOf(bmp.width, bmp.height))
        val out = if (scale < 1f) Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt(), (bmp.height * scale).toInt(), true) else bmp
        file(c, kind).outputStream().use { out.compress(Bitmap.CompressFormat.JPEG, 92, it) }
        return true
    }

    fun dataUrl(c: Context, kind: String): String? {
        val f = file(c, kind)
        if (!f.exists()) return null
        return "data:image/jpeg;base64," + Base64.encodeToString(f.readBytes(), Base64.NO_WRAP)
    }
}
