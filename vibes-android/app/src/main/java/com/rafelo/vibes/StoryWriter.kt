package com.rafelo.vibes

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** What the user tells the Story Studio. */
data class StoryRequest(
    val idea: String,
    val style: String,       // English style phrase, e.g. "Pixar-style 3D animation"
    val characters: String,  // free text, one character per line
    val setting: String,
    val scenes: Int,
    val aspect: String,      // "9:16" | "16:9" | "1:1"
    val mood: String,
)

/** One scene: an Arabic summary for the user and the prompt sent to Vibes. */
data class Scene(val summary: String, val prompt: String)

/**
 * [bible] is the fixed look (art style + every character's exact appearance). The app adds it,
 * word for word, to every scene prompt so characters stay the same from clip to clip.
 */
data class Story(val title: String, val scenes: List<Scene>, val bible: String = "")

object StoryWriter {

    private fun aspectWords(a: String) = when (a) {
        "16:9" -> "horizontal 16:9 widescreen"
        "1:1" -> "square 1:1"
        else -> "vertical 9:16"
    }

    // ------------------------------------------------------------------ AI (Gemini)

    /** Writes the story with Google Gemini. Needs the user's own free API key. */
    private fun buildInstruction(req: StoryRequest): String = """
You are a film director writing a short story for an AI video generator (Meta Vibes) that makes ~5–10 second clips.
The user writes in Arabic or English. Write a complete story with a clear beginning, problem, climax and ending,
split into exactly ${req.scenes} scenes. Each scene becomes ONE short video clip.

User idea: ${req.idea}
Main characters (may be empty — invent fitting ones): ${req.characters}
Setting (may be empty — invent one): ${req.setting}
Mood: ${req.mood}
Visual style: ${req.style}
Format: ${aspectWords(req.aspect)}

First design a fixed look, then the scenes.

"style": one English line with the visual style and format words (it will be repeated in every clip).
"characters": every recurring character, "name" written in Latin letters only (e.g. Lulu, Sami),
  with a precise English "look" of 20–40 words
  (species/age, face, hair or fur colour, eye colour, exact clothes and colours, one distinctive item).
  These exact words are pasted into every clip, so be concrete; never use vague words like "cute outfit".

Rules for every scene "action":
- English, 25–55 words: the one simple action that happens, where, the camera shot
  (e.g. close-up, wide shot, slow dolly-in) and the lighting.
- Refer to characters by NAME only — do not describe their looks again (the look is added automatically).
- No on-screen text, no subtitles, no logos, no real famous people.
Rules for "summary": one short Arabic sentence telling the user what happens in that scene.

Reply with JSON only, in this shape:
{"title": "Arabic title", "style": "...", "characters": [{"name": "...", "look": "..."}],
 "scenes": [{"summary": "...", "action": "..."}]}
""".trimIndent()

    /** Free AI writer, no key needed (text.pollinations.ai, OpenAI-compatible). */
    suspend fun withFree(req: StoryRequest): Story = withContext(Dispatchers.IO) {
        val body = JSONObject()
            .put("model", "openai")
            .put("messages", JSONArray().put(JSONObject().put("role", "user").put("content", buildInstruction(req))))
            .put("response_format", JSONObject().put("type", "json_object"))
        val conn = (URL("https://text.pollinations.ai/openai").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 20_000
            readTimeout = 120_000
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
        }
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray()) }
            val code = conn.responseCode
            val text = (if (code in 200..299) conn.inputStream else conn.errorStream)
                ?.bufferedReader()?.use { it.readText() } ?: ""
            if (code !in 200..299) error("AI $code: ${text.take(150)}")
            val content = JSONObject(text).getJSONArray("choices").getJSONObject(0)
                .getJSONObject("message").getString("content")
            parse(content)
        } finally {
            conn.disconnect()
        }
    }

    /** Writes the story with Google Gemini. Needs the user's own free API key. */
    suspend fun withGemini(req: StoryRequest, apiKey: String, model: String): Story = withContext(Dispatchers.IO) {
        val instruction = buildInstruction(req)

        // Try the fast settings first; fall back if a model name or option is not accepted.
        val models = listOf(model.ifBlank { "gemini-flash-latest" }, "gemini-2.5-flash", "gemini-flash-latest").distinct()
        var lastError: Exception? = null
        for (m in models) {
            for (fast in listOf(true, false)) {
                try {
                    return@withContext parse(call(instruction, apiKey, m, fast))
                } catch (e: GeminiHttp) {
                    lastError = e
                    // Wrong key / quota: trying other models will not help.
                    if (e.code == 401 || e.code == 403 || e.code == 429) throw e
                } catch (e: org.json.JSONException) {
                    lastError = e
                }
            }
        }
        throw lastError ?: IllegalStateException("Gemini")
    }

    class GeminiHttp(val code: Int, msg: String) : Exception(msg)

    private fun call(instruction: String, apiKey: String, model: String, fast: Boolean): String {
        val gen = JSONObject().put("responseMimeType", "application/json").put("temperature", 0.9)
        if (fast) gen.put("thinkingConfig", JSONObject().put("thinkingBudget", 0))
        val body = JSONObject()
            .put("contents", JSONArray().put(JSONObject().put("parts", JSONArray().put(JSONObject().put("text", instruction)))))
            .put("generationConfig", gen)
        val url = "https://generativelanguage.googleapis.com/v1beta/models/" +
            URLEncoder.encode(model, "UTF-8") + ":generateContent"
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 20_000
            readTimeout = 90_000
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            setRequestProperty("x-goog-api-key", apiKey.trim())
        }
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray()) }
            val code = conn.responseCode
            val text = (if (code in 200..299) conn.inputStream else conn.errorStream)
                ?.bufferedReader()?.use { it.readText() } ?: ""
            if (code !in 200..299) {
                val msg = try { JSONObject(text).getJSONObject("error").getString("message") } catch (e: Exception) { text.take(200) }
                throw GeminiHttp(code, "Gemini $code: $msg")
            }
            return JSONObject(text).getJSONArray("candidates").getJSONObject(0)
                .getJSONObject("content").getJSONArray("parts").getJSONObject(0).getString("text")
        } finally {
            conn.disconnect()
        }
    }

    private fun parse(answer: String): Story {
        val start = answer.indexOf('{')
        val end = answer.lastIndexOf('}')
        val o = JSONObject(answer.substring(start, end + 1))
        val arr = o.getJSONArray("scenes")
        val scenes = (0 until arr.length()).map {
            val s = arr.getJSONObject(it)
            val text = s.optString("action").ifBlank { s.optString("prompt") }
            Scene(s.optString("summary"), text.replace("\n", " ").trim())
        }.filter { it.prompt.isNotEmpty() }
        require(scenes.isNotEmpty()) { "empty story" }
        val chars = o.optJSONArray("characters")
        val list = if (chars == null) emptyList() else (0 until chars.length()).map {
            val c = chars.getJSONObject(it)
            "${c.optString("name")}: ${c.optString("look")}".trim()
        }.filter { it.length > 2 }
        return Story(o.optString("title").ifBlank { "قصتي" }, scenes, bible(o.optString("style"), list))
    }

    /** The fixed text appended to every scene. */
    fun bible(style: String, characters: List<String>): String = buildString {
        if (style.isNotBlank()) append(style.trim().trimEnd('.')).append(". ")
        if (characters.isNotEmpty()) {
            append("Characters (must look exactly the same in every scene): ")
            append(characters.joinToString("; ")).append(". ")
        }
        append("Keep the same faces, hair, clothes, colours and art style as described. No text, no subtitles.")
    }

    // -------------------------------------------------------- Offline (no key needed)

    private data class Beat(val ar: String, val en: String)

    /** Classic story arc. Picked evenly so any scene count keeps start, problem, climax and end. */
    private val beats = listOf(
        Beat("لقطة افتتاحية للمكان", "Opening establishing wide shot of the setting, slow camera push-in, calm atmosphere"),
        Beat("تعريف بالبطل", "Introduce the main character in their everyday life, medium shot, gentle smile"),
        Beat("البطل وحلمه أو هدفه", "The main character looks into the distance dreaming about their goal, close-up on the face"),
        Beat("ظهور المشكلة", "Something unexpected goes wrong, the main character looks shocked, dramatic lighting change"),
        Beat("القرار وبداية الرحلة", "The main character decides to act and sets off on a journey, tracking shot from behind"),
        Beat("أول عقبة", "The main character faces a difficult obstacle and struggles, dynamic handheld camera"),
        Beat("ظهور صديق أو مساعدة", "A friendly helper appears and offers help, warm light, two-shot"),
        Beat("أصعب لحظة", "The darkest moment: the main character almost gives up, moody low light, slow motion"),
        Beat("الذروة والمواجهة", "Climax: the main character bravely confronts the problem, epic wide shot, intense action"),
        Beat("الانتصار", "Victory: the problem is solved, the main character celebrates, bright golden light"),
        Beat("العودة والاحتفال", "The main character returns home and celebrates with friends, joyful atmosphere"),
        Beat("المشهد الختامي", "Final shot: the main character watches the sunset, camera slowly pulls back, peaceful ending"),
    )

    fun offline(req: StoryRequest): Story {
        val n = req.scenes.coerceIn(3, beats.size)
        val picked = (0 until n).map { i -> beats[Math.round(i * (beats.size - 1f) / (n - 1)).toInt()] }
        val chars = req.characters.lines().map { it.trim() }.filter { it.isNotEmpty() }.joinToString("; ")
            .ifEmpty { "a young hero with a distinctive outfit" }
        val setting = req.setting.trim().ifEmpty { "a place that fits the story" }
        val scenes = picked.mapIndexed { i, b ->
            val prompt = listOf(
                "Story: ${req.idea.trim()}.",
                "Scene ${i + 1} of $n: ${b.en}.",
                "Setting: $setting.",
            ).joinToString(" ")
            Scene("${i + 1}. ${b.ar}", prompt)
        }
        val style = "${req.style}, ${aspectWords(req.aspect)}, ${req.mood} mood, cinematic lighting"
        return Story(req.idea.trim().take(40).ifEmpty { "قصتي" }, scenes, bible(style, listOf(chars)))
    }
}
