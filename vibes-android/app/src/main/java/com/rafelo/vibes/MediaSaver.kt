package com.rafelo.vibes

import android.content.ContentValues
import android.content.Context
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/** Saves images and videos into the phone gallery under RafeloVibes/<project>/. */
class MediaSaver(private val context: Context, private val userAgent: () -> String) {

    /** The most recently saved video (used to take its last frame for scene linking). */
    @Volatile var lastVideoUri: android.net.Uri? = null

    /** Downloads an http(s) URL with the WebView's cookies. Returns the saved file name. */
    suspend fun saveUrl(url: String, baseName: String, project: String, referer: String?): String =
        withContext(Dispatchers.IO) {
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 30_000
                readTimeout = 120_000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", userAgent())
                CookieManager.getInstance().getCookie(url)?.let { setRequestProperty("Cookie", it) }
                referer?.let { setRequestProperty("Referer", it) }
            }
            try {
                if (conn.responseCode !in 200..299) error("HTTP ${conn.responseCode}")
                val mime = conn.contentType?.substringBefore(';')?.trim()
                    ?: guessMime(url)
                conn.inputStream.use { write(it, baseName, mime, project) }
            } finally {
                conn.disconnect()
            }
        }

    /** Saves a data: URL (used for blob: media read inside the page). */
    suspend fun saveDataUrl(dataUrl: String, baseName: String, project: String, mimeHint: String): String =
        withContext(Dispatchers.IO) {
            val comma = dataUrl.indexOf(',')
            require(comma > 0) { "bad data url" }
            val header = dataUrl.substring(5, comma)
            val mime = header.substringBefore(';').ifEmpty { mimeHint }.ifEmpty { "application/octet-stream" }
            val bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT)
            bytes.inputStream().use { write(it, baseName, mime, project) }
        }

    private fun guessMime(url: String): String {
        val ext = MimeTypeMap.getFileExtensionFromUrl(url)
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
    }

    private fun write(input: InputStream, baseName: String, mime: String, project: String): String {
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
            ?: when {
                mime.startsWith("video") -> "mp4"
                mime.startsWith("image") -> "jpg"
                else -> "bin"
            }
        val isVideo = mime.startsWith("video")
        val isImage = mime.startsWith("image")
        val (collection, root) = when {
            isVideo -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI to Environment.DIRECTORY_MOVIES
            isImage -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI to Environment.DIRECTORY_PICTURES
            else -> MediaStore.Downloads.EXTERNAL_CONTENT_URI to Environment.DIRECTORY_DOWNLOADS
        }
        val name = "$baseName.$ext"
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, "$root/RafeloVibes/${safe(project)}")
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val resolver = context.contentResolver
        val uri = resolver.insert(collection, values) ?: error("cannot create file")
        try {
            resolver.openOutputStream(uri)!!.use { out -> input.copyTo(out) }
            values.clear()
            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            if (isVideo) lastVideoUri = uri
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
        }
        return "$root/RafeloVibes/${safe(project)}/$name"
    }

    companion object {
        fun safe(s: String): String =
            s.replace(Regex("[\\\\/:*?\"<>|\\n\\r\\t]"), " ").trim().take(60).ifEmpty { "vibes" }
    }
}
