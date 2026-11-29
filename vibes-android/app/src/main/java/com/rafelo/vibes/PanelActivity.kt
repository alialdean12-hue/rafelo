package com.rafelo.vibes

import android.os.Bundle
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.RadioGroup
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.widget.doAfterTextChanged
import org.json.JSONObject

/** Prompt list + all settings. Everything is saved when the screen closes. */
class PanelActivity : AppCompatActivity() {

    private lateinit var prefs: Prefs
    private lateinit var prompts: EditText
    private lateinit var count: TextView

    private val importTxt = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@registerForActivityResult
        try {
            val text = contentResolver.openInputStream(uri)!!.bufferedReader().use { it.readText() }
            val lines = parseImported(text)
            val current = prompts.text.toString().trimEnd()
            prompts.setText(if (current.isEmpty()) lines else "$current\n$lines")
            toast(getString(R.string.imported, lines.lines().size))
        } catch (e: Exception) {
            toast("⚠️ ${e.message}")
        }
    }

    private var pickingKind = "character"
    private val pickImage = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@registerForActivityResult
        if (Ingredients.save(this, pickingKind, uri)) toast(getString(R.string.ing_saved)) else toast("⚠️")
        refreshIngredients()
    }

    private val ingredientRows = mapOf(
        "character" to Triple(R.id.ingCharImg, R.id.ingCharPick, R.id.ingCharClear),
        "style" to Triple(R.id.ingStyleImg, R.id.ingStylePick, R.id.ingStyleClear),
        "scene" to Triple(R.id.ingSceneImg, R.id.ingScenePick, R.id.ingSceneClear),
    )

    private fun refreshIngredients() {
        for ((kind, ids) in ingredientRows) {
            val img = findViewById<android.widget.ImageView>(ids.first)
            val f = Ingredients.file(this, kind)
            if (f.exists()) {
                img.setImageBitmap(android.graphics.BitmapFactory.decodeFile(f.absolutePath))
                img.visibility = android.view.View.VISIBLE
            } else img.visibility = android.view.View.GONE
            findViewById<Button>(ids.third).isEnabled = f.exists()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_panel)
        title = getString(R.string.panel_title)
        prefs = Prefs(this)

        prompts = findViewById(R.id.prompts)
        count = findViewById(R.id.count)
        prompts.setText(prefs.prompts)
        prompts.doAfterTextChanged { updateCount() }
        updateCount()

        text(R.id.project).setText(prefs.project)
        text(R.id.prefix).setText(prefs.prefix)
        text(R.id.suffix).setText(prefs.suffix)
        text(R.id.delayMin).setText(prefs.delayMin.toString())
        text(R.id.delayMax).setText(prefs.delayMax.toString())
        text(R.id.timeout).setText(prefs.timeoutSec.toString())
        text(R.id.stable).setText(prefs.stableSec.toString())
        text(R.id.retries).setText(prefs.retries.toString())
        text(R.id.minSize).setText(prefs.minMediaSize.toString())
        text(R.id.perPrompt).setText(prefs.perPrompt.toString())
        findViewById<RadioGroup>(R.id.aspectRg).check(
            when (prefs.aspect) { "16:9" -> R.id.as169; "1:1" -> R.id.as11; "" -> R.id.asNone; else -> R.id.as916 }
        )
        text(R.id.startUrl).setText(prefs.startUrl)
        text(R.id.inputSel).setText(prefs.inputSelector)
        text(R.id.sendSel).setText(prefs.sendSelector)
        text(R.id.busySel).setText(prefs.busySelector)
        findViewById<CheckBox>(R.id.useEnter).isChecked = prefs.useEnter
        findViewById<CheckBox>(R.id.autoDownload).isChecked = prefs.autoDownload
        findViewById<CheckBox>(R.id.chainScenes).isChecked = prefs.chainScenes
        findViewById<RadioGroup>(R.id.mediaType).check(
            when (prefs.mediaType) { "video" -> R.id.typeVideo; "image" -> R.id.typeImage; else -> R.id.typeAll }
        )

        findViewById<Button>(R.id.btnImport).setOnClickListener {
            importTxt.launch(arrayOf("text/plain", "text/csv", "text/comma-separated-values", "text/*"))
        }
        findViewById<Button>(R.id.btnClear).setOnClickListener {
            AlertDialog.Builder(this).setMessage(R.string.clear_question)
                .setPositiveButton(android.R.string.ok) { _, _ -> prompts.setText(""); prefs.nextIndex = 0 }
                .setNegativeButton(android.R.string.cancel, null).show()
        }
        findViewById<Button>(R.id.btnSaveList).setOnClickListener { saveListDialog() }
        findViewById<Button>(R.id.btnLoadList).setOnClickListener { loadListDialog() }
        findViewById<Button>(R.id.btnDone).setOnClickListener { finish() }
        for ((kind, ids) in ingredientRows) {
            findViewById<Button>(ids.second).setOnClickListener { pickingKind = kind; pickImage.launch("image/*") }
            findViewById<Button>(ids.third).setOnClickListener { Ingredients.clear(this, kind); refreshIngredients() }
        }
        refreshIngredients()
        if (intent.getBooleanExtra("scrollToIngredients", false)) {
            val sv = findViewById<android.widget.ScrollView>(R.id.panelScroll)
            sv.postDelayed({ sv.smoothScrollTo(0, findViewById<android.view.View>(R.id.ingSection).top) }, 200)
        }
    }

    override fun onPause() {
        super.onPause()
        save()
    }

    private fun save() {
        val newPrompts = prompts.text.toString()
        if (newPrompts != prefs.prompts) prefs.nextIndex = 0
        prefs.prompts = newPrompts
        prefs.project = text(R.id.project).text.toString().trim().ifEmpty { "vibes" }
        prefs.prefix = text(R.id.prefix).text.toString()
        prefs.suffix = text(R.id.suffix).text.toString()
        prefs.delayMin = num(R.id.delayMin, 8)
        prefs.delayMax = num(R.id.delayMax, 20)
        prefs.timeoutSec = num(R.id.timeout, 300).coerceAtLeast(20)
        prefs.stableSec = num(R.id.stable, 8).coerceAtLeast(2)
        prefs.retries = num(R.id.retries, 2).coerceIn(0, 10)
        prefs.minMediaSize = num(R.id.minSize, 256)
        prefs.perPrompt = num(R.id.perPrompt, 1).coerceIn(1, 8)
        prefs.aspect = when (findViewById<RadioGroup>(R.id.aspectRg).checkedRadioButtonId) {
            R.id.as169 -> "16:9"; R.id.as11 -> "1:1"; R.id.asNone -> ""; else -> "9:16"
        }
        prefs.startUrl = text(R.id.startUrl).text.toString().trim().ifEmpty { "https://vibes.ai/" }
        prefs.inputSelector = text(R.id.inputSel).text.toString().trim()
        prefs.sendSelector = text(R.id.sendSel).text.toString().trim()
        prefs.busySelector = text(R.id.busySel).text.toString().trim()
        prefs.useEnter = findViewById<CheckBox>(R.id.useEnter).isChecked
        prefs.autoDownload = findViewById<CheckBox>(R.id.autoDownload).isChecked
        prefs.chainScenes = findViewById<CheckBox>(R.id.chainScenes).isChecked
        prefs.mediaType = when (findViewById<RadioGroup>(R.id.mediaType).checkedRadioButtonId) {
            R.id.typeVideo -> "video"; R.id.typeImage -> "image"; else -> "all"
        }
    }

    private fun updateCount() {
        val n = prompts.text.lines().map { it.trim() }.count { it.isNotEmpty() && !it.startsWith("#") }
        count.text = getString(R.string.prompt_count, n)
    }

    /** TXT: one prompt per line. CSV: first column (quotes removed). */
    private fun parseImported(text: String): String =
        text.lines().map { line ->
            val l = line.trim()
            if (l.startsWith("\"")) l.removePrefix("\"").substringBefore("\"").trim() else l
        }.filter { it.isNotEmpty() }.joinToString("\n")

    private fun lists(): JSONObject = try { JSONObject(prefs.savedLists) } catch (e: Exception) { JSONObject() }

    private fun saveListDialog() {
        val input = EditText(this).apply { hint = getString(R.string.list_name) }
        AlertDialog.Builder(this).setTitle(R.string.btn_save_list).setView(input)
            .setPositiveButton(android.R.string.ok) { _, _ ->
                val name = input.text.toString().trim().ifEmpty { "list ${lists().length() + 1}" }
                prefs.savedLists = lists().put(name, prompts.text.toString()).toString()
                toast(getString(R.string.list_saved, name))
            }
            .setNegativeButton(android.R.string.cancel, null).show()
    }

    private fun loadListDialog() {
        val all = lists()
        val names = all.keys().asSequence().toList().sorted()
        if (names.isEmpty()) { toast(getString(R.string.no_lists)); return }
        AlertDialog.Builder(this).setTitle(R.string.btn_load_list)
            .setItems(names.toTypedArray()) { _, i ->
                AlertDialog.Builder(this).setTitle(names[i])
                    .setPositiveButton(R.string.list_load) { _, _ -> prompts.setText(all.getString(names[i])) }
                    .setNeutralButton(R.string.list_delete) { _, _ ->
                        all.remove(names[i]); prefs.savedLists = all.toString()
                    }
                    .setNegativeButton(android.R.string.cancel, null).show()
            }
            .show()
    }

    private fun text(id: Int): EditText = findViewById(id)
    private fun num(id: Int, def: Int) = text(id).text.toString().trim().toIntOrNull()?.coerceAtLeast(0) ?: def
    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()
}
