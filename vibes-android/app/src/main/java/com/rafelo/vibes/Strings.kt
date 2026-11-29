package com.rafelo.vibes

import android.content.Context

/** Log messages used outside of Activities, loaded once from resources (Arabic / English). */
object Strings {
    lateinit var noPrompts: String; lateinit var stopped: String; lateinit var paused: String
    lateinit var resumed: String; lateinit var retry: String; lateinit var failed: String
    lateinit var waiting: String; lateinit var finished: String; lateinit var noInput: String
    lateinit var noSend: String; lateinit var sent: String; lateinit var timeout: String
    lateinit var results: String; lateinit var downloadFailed: String; lateinit var offSite: String; lateinit var textNotSet: String; lateinit var notAccepted: String
    lateinit var linking: String; lateinit var linked: String; lateinit var linkFailed: String
    lateinit var ingredientAdding: String; lateinit var ingredientFailed: String
    lateinit var extending: String; lateinit var extendFallback: String; lateinit var rowSeen: String
    lateinit var noRow: String; lateinit var genFailed: String

    fun init(c: Context) {
        noPrompts = c.getString(R.string.log_no_prompts); stopped = c.getString(R.string.log_stopped)
        paused = c.getString(R.string.log_paused); resumed = c.getString(R.string.log_resumed)
        retry = c.getString(R.string.log_retry); failed = c.getString(R.string.log_failed)
        waiting = c.getString(R.string.log_waiting); finished = c.getString(R.string.log_finished)
        noInput = c.getString(R.string.log_no_input); noSend = c.getString(R.string.log_no_send)
        sent = c.getString(R.string.log_sent); timeout = c.getString(R.string.log_timeout)
        results = c.getString(R.string.log_results); downloadFailed = c.getString(R.string.log_download_failed)
        offSite = c.getString(R.string.log_offsite)
        textNotSet = c.getString(R.string.log_text_not_set); notAccepted = c.getString(R.string.log_not_accepted)
        linking = c.getString(R.string.log_linking); linked = c.getString(R.string.log_linked); linkFailed = c.getString(R.string.log_link_failed)
        ingredientAdding = c.getString(R.string.log_ingredient_adding); ingredientFailed = c.getString(R.string.log_ingredient_failed)
        extending = c.getString(R.string.log_extending); extendFallback = c.getString(R.string.log_extend_fallback)
        rowSeen = c.getString(R.string.log_row_seen); noRow = c.getString(R.string.log_no_row); genFailed = c.getString(R.string.log_gen_failed)
    }
}
