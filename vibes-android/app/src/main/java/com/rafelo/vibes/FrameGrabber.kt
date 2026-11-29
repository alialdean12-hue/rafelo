package com.rafelo.vibes

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

/** Takes the last frame of a saved video as a JPEG data URL. */
object FrameGrabber {
    suspend fun lastFrame(context: Context, uri: Uri): String? = withContext(Dispatchers.IO) {
        val r = MediaMetadataRetriever()
        try {
            r.setDataSource(context, uri)
            val durMs = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            val atUs = maxOf(0L, durMs - 120) * 1000
            val bmp: Bitmap = r.getFrameAtTime(atUs, MediaMetadataRetriever.OPTION_CLOSEST)
                ?: r.getFrameAtTime(atUs, MediaMetadataRetriever.OPTION_PREVIOUS_SYNC)
                ?: return@withContext null
            val out = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.JPEG, 92, out)
            "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        } catch (e: Exception) {
            null
        } finally {
            r.release()
        }
    }
}
