package com.rafelo.vibes

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.RadioGroup
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch

/** Story Studio: turns one idea into a full scene-by-scene prompt list for Vibes. */
class StoryActivity : AppCompatActivity() {

    private lateinit var prefs: Prefs
    private lateinit var sceneBox: LinearLayout
    private lateinit var titleView: TextView
    private lateinit var busy: ProgressBar
    private var story: Story? = null
    private val promptFields = ArrayList<EditText>()
    private var bibleField: EditText? = null

    /** Arabic label shown to the user -> English phrase sent to the generator. */
    private val styles = listOf(
        "كرتون ثلاثي الأبعاد (مثل أفلام الأطفال)" to "high quality 3D animated family movie style, cute expressive characters",
        "أنمي ياباني" to "Japanese anime style, vibrant colours, detailed backgrounds",
        "واقعي سينمائي" to "photorealistic cinematic film, 35mm, shallow depth of field",
        "رسوم ثنائية الأبعاد ملونة" to "colourful 2D hand-drawn cartoon style",
        "طين وصلصال (ستوب موشن)" to "claymation stop-motion style, handmade miniature sets",
        "خيال ملحمي" to "epic fantasy concept art style, dramatic sky, magical light",
        "قصص الأطفال (ألوان مائية)" to "soft watercolor children's book illustration style",
    )
    private val moods = listOf(
        "مغامرة" to "adventurous", "مضحك" to "funny and lighthearted", "مؤثر" to "emotional and heartwarming",
        "غامض" to "mysterious", "مخيف قليلًا" to "slightly spooky", "ملحمي" to "epic", "هادئ" to "calm and peaceful",
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_story)
        title = getString(R.string.story_title)
        prefs = Prefs(this)

        sceneBox = findViewById(R.id.sceneBox)
        titleView = findViewById(R.id.storyName)
        busy = findViewById(R.id.storyBusy)

        spinner(R.id.style, styles.map { it.first })
        spinner(R.id.mood, moods.map { it.first })
        spinner(R.id.sceneCount, (3..12).map { getString(R.string.n_scenes, it) })
        findViewById<Spinner>(R.id.style).setSelection(prefs.storyStyle.coerceIn(0, styles.size - 1))
        findViewById<Spinner>(R.id.mood).setSelection(prefs.storyMood.coerceIn(0, moods.size - 1))
        findViewById<Spinner>(R.id.sceneCount).setSelection((prefs.storyScenes - 3).coerceIn(0, 9))
        findViewById<RadioGroup>(R.id.aspect).check(
            when (prefs.storyAspect) { "16:9" -> R.id.a169; "1:1" -> R.id.a11; else -> R.id.a916 }
        )
        field(R.id.idea).setText(prefs.storyIdea)
        field(R.id.characters).setText(prefs.storyCharacters)
        field(R.id.setting).setText(prefs.storySetting)
        field(R.id.apiKey).setText(prefs.geminiKey)

        findViewById<TextView>(R.id.keyHelp).setOnClickListener {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://aistudio.google.com/apikey")))
        }
        findViewById<Button>(R.id.btnAi).setOnClickListener { write(useAi = true) }
        findViewById<Button>(R.id.btnTemplate).setOnClickListener { write(useAi = false) }
        findViewById<Button>(R.id.btnSend).setOnClickListener { sendToQueue() }
        findViewById<Button>(R.id.btnIngredients).setOnClickListener {
            startActivity(Intent(this, PanelActivity::class.java).putExtra("scrollToIngredients", true))
        }
    }

    override fun onPause() {
        super.onPause()
        saveForm()
    }

    private fun request(): StoryRequest {
        val aspect = when (findViewById<RadioGroup>(R.id.aspect).checkedRadioButtonId) {
            R.id.a169 -> "16:9"; R.id.a11 -> "1:1"; else -> "9:16"
        }
        return StoryRequest(
            idea = field(R.id.idea).text.toString().trim(),
            style = styles[findViewById<Spinner>(R.id.style).selectedItemPosition].second,
            characters = field(R.id.characters).text.toString(),
            setting = field(R.id.setting).text.toString(),
            scenes = findViewById<Spinner>(R.id.sceneCount).selectedItemPosition + 3,
            aspect = aspect,
            mood = moods[findViewById<Spinner>(R.id.mood).selectedItemPosition].second,
        )
    }

    private fun saveForm() {
        val r = request()
        prefs.storyIdea = r.idea
        prefs.storyCharacters = r.characters
        prefs.storySetting = r.setting
        prefs.storyScenes = r.scenes
        prefs.storyAspect = r.aspect
        prefs.storyStyle = findViewById<Spinner>(R.id.style).selectedItemPosition
        prefs.storyMood = findViewById<Spinner>(R.id.mood).selectedItemPosition
        prefs.geminiKey = field(R.id.apiKey).text.toString().trim()
    }

    private fun write(useAi: Boolean) {
        saveForm()
        val req = request()
        if (req.idea.isEmpty()) { toast(getString(R.string.story_need_idea)); return }
        if (!useAi) { show(StoryWriter.offline(req)); return }
        setBusy(true)
        lifecycleScope.launch {
            var geminiError: String? = null
            try {
                val story = if (prefs.geminiKey.isNotEmpty()) {
                    try {
                        StoryWriter.withGemini(req, prefs.geminiKey, prefs.geminiModel)
                    } catch (e: Exception) {
                        // Bad key, quota or region: fall back to the free writer.
                        geminiError = e.message
                        StoryWriter.withFree(req)
                    }
                } else StoryWriter.withFree(req)
                show(story)
                geminiError?.let { toast(getString(R.string.story_gemini_fallback, it.take(120))) }
            } catch (e: Exception) {
                AlertDialog.Builder(this@StoryActivity)
                    .setTitle(R.string.story_ai_failed)
                    .setMessage(listOfNotNull(geminiError, e.message).joinToString("\n\n"))
                    .setPositiveButton(R.string.story_use_template) { _, _ -> show(StoryWriter.offline(req)) }
                    .setNegativeButton(android.R.string.cancel, null).show()
            } finally {
                setBusy(false)
            }
        }
    }

    private fun setBusy(on: Boolean) {
        busy.visibility = if (on) View.VISIBLE else View.GONE
        findViewById<TextView>(R.id.busyText).visibility = if (on) View.VISIBLE else View.GONE
        findViewById<Button>(R.id.btnAi).isEnabled = !on
        findViewById<Button>(R.id.btnTemplate).isEnabled = !on
    }

    /** Shows each scene: the Arabic summary and an editable prompt. */
    private fun show(s: Story) {
        story = s
        titleView.text = "🎬 ${s.title}"
        titleView.visibility = View.VISIBLE
        sceneBox.removeAllViews()
        promptFields.clear()
        sceneBox.addView(TextView(this).apply {
            text = getString(R.string.bible_label)
            textSize = 15f
            setPadding(0, 20, 0, 4)
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        })
        sceneBox.addView(TextView(this).apply { text = getString(R.string.bible_help); textSize = 12f })
        bibleField = EditText(this).apply {
            setText(s.bible)
            textSize = 13f
            textDirection = View.TEXT_DIRECTION_LTR
            minLines = 3
        }
        sceneBox.addView(bibleField)
        s.scenes.forEachIndexed { i, scene ->
            val head = TextView(this).apply {
                text = getString(R.string.scene_head, i + 1, scene.summary.removePrefix("${i + 1}. "))
                textSize = 15f
                setPadding(0, 28, 0, 4)
                setTypeface(typeface, android.graphics.Typeface.BOLD)
            }
            val edit = EditText(this).apply {
                setText(scene.prompt)
                textSize = 13f
                textDirection = View.TEXT_DIRECTION_LTR
                minLines = 3
            }
            sceneBox.addView(head)
            sceneBox.addView(edit)
            promptFields.add(edit)
        }
        findViewById<Button>(R.id.btnSend).visibility = View.VISIBLE
        val scroll = findViewById<android.widget.ScrollView>(R.id.scroll)
        scroll.postDelayed({ scroll.smoothScrollTo(0, titleView.top) }, 150)
        toast(getString(R.string.story_written, s.scenes.size))
    }

    private fun sendToQueue() {
        val s = story ?: return
        val bible = bibleField?.text?.toString()?.replace("\n", " ")?.trim().orEmpty()
        val prompts = promptFields.map { it.text.toString().replace("\n", " ").trim() }
            .filter { it.isNotEmpty() }
            .map { if (bible.isEmpty()) it else "$it $bible" }
        if (prompts.isEmpty()) return
        val doApply = {
            prefs.prompts = prompts.joinToString("\n")
            prefs.project = MediaSaver.safe(s.title)
            prefs.mediaType = "video"
            prefs.aspect = request().aspect
            prefs.chainScenes = findViewById<android.widget.CheckBox>(R.id.storyChain).isChecked
            prefs.prefix = ""
            prefs.suffix = ""
            prefs.nextIndex = 0
            setResult(Activity.RESULT_OK)
            finish()
        }
        if (prefs.promptList().isNotEmpty()) {
            AlertDialog.Builder(this).setMessage(R.string.story_replace_question)
                .setPositiveButton(android.R.string.ok) { _, _ -> doApply() }
                .setNegativeButton(android.R.string.cancel, null).show()
        } else doApply()
    }

    private fun spinner(id: Int, items: List<String>) {
        findViewById<Spinner>(id).adapter =
            ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, items)
    }

    private fun field(id: Int): EditText = findViewById(id)
    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()
}
