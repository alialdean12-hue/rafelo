package com.rafelo.vibes

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Joins a project's scene videos, in scene order, into one film. */
class FilmMaker(private val context: Context) {

    data class Clip(val uri: Uri, val name: String)

    /** Videos saved in Movies/RafeloVibes/<project>/, sorted by name (001_, 002_, …). */
    fun clips(project: String, firstOfEachScene: Boolean): List<Clip> {
        val folder = "${Environment.DIRECTORY_MOVIES}/RafeloVibes/${MediaSaver.safe(project)}/"
        val out = ArrayList<Clip>()
        context.contentResolver.query(
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
            arrayOf(MediaStore.Video.Media._ID, MediaStore.Video.Media.DISPLAY_NAME),
            "${MediaStore.Video.Media.RELATIVE_PATH} = ?",
            arrayOf(folder),
            "${MediaStore.Video.Media.DISPLAY_NAME} ASC",
        )?.use { c ->
            while (c.moveToNext()) {
                val name = c.getString(1)
                if (name.startsWith("FILM_")) continue
                out.add(Clip(ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, c.getLong(0)), name))
            }
        }
        if (!firstOfEachScene) return out
        // Files are named NNN_<prompt>_<k>.ext — keep the first video of every scene number.
        return out.groupBy { it.name.substringBefore('_') }.toSortedMap().values.map { it.first() }
    }

    /** Exports the film and saves it next to the clips. Returns the saved path. */
    @OptIn(UnstableApi::class)
    suspend fun make(project: String, clips: List<Clip>): String {
        require(clips.size >= 2) { "need 2+ clips" }
        val tmp = File(context.cacheDir, "film_${System.currentTimeMillis()}.mp4")
        val items = clips.map { EditedMediaItem.Builder(MediaItem.fromUri(it.uri)).build() }
        val composition = Composition.Builder(EditedMediaItemSequence(items))
            .experimentalSetForceAudioTrack(true)
            .build()

        // Transformer must be created and started on the main thread.
        suspendCancellableCoroutine { cont ->
            val transformer = Transformer.Builder(context)
                .addListener(object : Transformer.Listener {
                    override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                        if (cont.isActive) cont.resume(Unit)
                    }

                    override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
                        if (cont.isActive) cont.resumeWithException(exportException)
                    }
                })
                .build()
            cont.invokeOnCancellation { transformer.cancel() }
            transformer.start(composition, tmp.absolutePath)
        }

        return withContext(Dispatchers.IO) {
            val name = "FILM_${MediaSaver.safe(project).replace(' ', '_')}_${System.currentTimeMillis() / 1000}.mp4"
            val relative = "${Environment.DIRECTORY_MOVIES}/RafeloVibes/${MediaSaver.safe(project)}"
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, "video/mp4")
                put(MediaStore.MediaColumns.RELATIVE_PATH, relative)
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) ?: error("cannot create file")
            resolver.openOutputStream(uri)!!.use { out -> tmp.inputStream().use { it.copyTo(out) } }
            values.clear()
            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            tmp.delete()
            "$relative/$name"
        }
    }
}
