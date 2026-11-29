package com.rafelo.vibes

import android.content.Context
import org.json.JSONObject

/** All user settings, stored in SharedPreferences. */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("rafelo", Context.MODE_PRIVATE)

    var startUrl by str("startUrl", "https://vibes.ai/")
    var prompts by str("prompts", "")
    var project by str("project", "vibes")
    var prefix by str("prefix", "")
    var suffix by str("suffix", "")
    var delayMin by int("delayMin", 8)
    var delayMax by int("delayMax", 20)
    var timeoutSec by int("timeoutSec", 480)
    var stableSec by int("stableSec", 8)
    var retries by int("retries", 2)
    var mediaType by str("mediaType", "video") // all | video | image
    var useEnter by bool("useEnter", true)
    var autoDownload by bool("autoDownload", true)
    var minMediaSize by int("minMediaSize", 256)
    var inputSelector by str("inputSelector", "")
    var sendSelector by str("sendSelector", "")
    var busySelector by str("busySelector", "")
    var nextIndex by int("nextIndex", 0)
    var desktopMode by bool("desktopMode", true)
    var perPrompt by int("perPrompt", 1)
    var chainScenes by bool("chainScenes", false)
    var aspect by str("aspect", "9:16") // "" = leave it to the site
    private var settingsVersion by int("settingsVersion", 0)

    /** One-time update of settings saved by older versions to the values that work on vibes.ai. */
    fun migrate() {
        if (settingsVersion < 8) {
            useEnter = true
            mediaType = "video"
            settingsVersion = 8
        }
        if (settingsVersion < 9) {
            desktopMode = true // vibes.ai shows all its options only at computer width
            settingsVersion = 9
        }
        if (settingsVersion < 10) {
            timeoutSec = maxOf(timeoutSec, 480) // four 5-second videos can take several minutes
            settingsVersion = 10
        }
    }
    var savedLists by str("savedLists", "{}") // JSON: name -> prompts text

    // Story Studio
    var storyIdea by str("storyIdea", "")
    var storyCharacters by str("storyCharacters", "")
    var storySetting by str("storySetting", "")
    var storyScenes by int("storyScenes", 6)
    var storyAspect by str("storyAspect", "9:16")
    var storyStyle by int("storyStyle", 0)
    var storyMood by int("storyMood", 0)
    var geminiKey by str("geminiKey", "")
    var geminiModel by str("geminiModel", "gemini-flash-latest")

    /** Prompt list: one per line, blank lines and lines starting with # are skipped. */
    fun promptList(): List<String> =
        prompts.lines().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("#") }

    fun jsConfig(): String = JSONObject()
        .put("inputSelector", inputSelector)
        .put("sendSelector", sendSelector)
        .put("busySelector", busySelector)
        .put("minMediaSize", minMediaSize)
        .toString()

    private fun str(key: String, def: String) = object : kotlin.properties.ReadWriteProperty<Any, String> {
        override fun getValue(thisRef: Any, property: kotlin.reflect.KProperty<*>) = sp.getString(key, def) ?: def
        override fun setValue(thisRef: Any, property: kotlin.reflect.KProperty<*>, value: String) =
            sp.edit().putString(key, value).apply()
    }

    private fun int(key: String, def: Int) = object : kotlin.properties.ReadWriteProperty<Any, Int> {
        override fun getValue(thisRef: Any, property: kotlin.reflect.KProperty<*>) = sp.getInt(key, def)
        override fun setValue(thisRef: Any, property: kotlin.reflect.KProperty<*>, value: Int) =
            sp.edit().putInt(key, value).apply()
    }

    private fun bool(key: String, def: Boolean) = object : kotlin.properties.ReadWriteProperty<Any, Boolean> {
        override fun getValue(thisRef: Any, property: kotlin.reflect.KProperty<*>) = sp.getBoolean(key, def)
        override fun setValue(thisRef: Any, property: kotlin.reflect.KProperty<*>, value: Boolean) =
            sp.edit().putBoolean(key, value).apply()
    }
}
