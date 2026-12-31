// The autofill service (android.md §8, D304): it holds no session, so it cannot know what the vault holds. For a
// structure with a login's, a card's or an identity's fields, it answers one BlindVault dataset whose authentication opens
// ProviderActivity, which unlocks, lists the items and fills the fields on the user's tap. Who asks and which
// fields stay here, under a random token the intent's data carries; the structure Android appends to that intent
// is never read. Nothing is read from the vault, logged or stored here.
// A site's page with a password field also asks Android to offer saving it (D372): the values come only once the user
// accepted Android's question, and wait in memory under a token of their own for the window, which asks before it writes.
package io.github.allisson.blindvault

import android.app.PendingIntent
import android.app.assist.AssistStructure
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.content.pm.PackageManager
import android.content.pm.SigningInfo
import android.net.Uri
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.Field
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.Presentations
import android.service.autofill.SaveCallback
import android.service.autofill.SaveInfo
import android.service.autofill.SaveRequest
import android.view.View
import android.view.autofill.AutofillId
import android.view.autofill.AutofillValue
import android.widget.RemoteViews
import androidx.credentials.provider.CallingAppInfo
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicInteger

/** The scheme of the authentication intent's data, `blindvault-autofill:<token>`. */
const val AUTOFILL_SCHEME = "blindvault-autofill"

/** The scheme of a save's intent data, `blindvault-save:<token>`. */
const val SAVE_SCHEME = "blindvault-save"

/** How long a login typed on a page is kept, in ms (§8 "Values"). */
private const val SAVE_MS = 5 * 60_000L

private const val DATASET_NAME = "BlindVault"

/** The requests waiting for the window: a few, since each fill request replaces the user's last. */
val autofillRequests = AutofillRequests<PendingAutofill<AutofillId>>(16) { ByteArray(32).also { SecureRandom().nextBytes(it) } }

/** The save waiting for the window: a newer one replaces it. */
val saveRequests = AutofillRequests<PendingSave>(1) { ByteArray(32).also { SecureRandom().nextBytes(it) } }

private val requestCodes = AtomicInteger()

/** The menu entry: BlindVault. */
private fun presentations(context: Context): Presentations =
    Presentations.Builder()
        .setMenuPresentation(
            RemoteViews(context.packageName, android.R.layout.simple_list_item_1).apply {
                setTextViewText(android.R.id.text1, DATASET_NAME)
            },
        )
        .build()

/** The dataset the window answers: its values for the fields found (§8 "Window"). */
fun filledDataset(context: Context, pending: PendingAutofill<AutofillId>, values: Map<FillField, String>): Dataset {
    val dataset = Dataset.Builder(presentations(context))
    for ((field, id) in pending.fields) {
        val text = values[field] ?: continue
        // A list takes the index of the option the shell checked is there once.
        val value = pending.shapes[field]?.options?.let { AutofillValue.forList(it.indexOf(text)) } ?: AutofillValue.forText(text)
        dataset.setField(id, Field.Builder().setValue(value).build())
    }
    return dataset.build()
}

/** `values`: for a save the user accepted, never for a fill. */
private fun nodeOf(node: AssistStructure.ViewNode, values: Boolean): StructureNode<AutofillId> {
    val html = node.htmlInfo
    fun attribute(name: String) = html?.attributes?.firstOrNull { it.first.equals(name, ignoreCase = true) }?.second
    return StructureNode(
        id = node.autofillId,
        textInput = node.autofillType == View.AUTOFILL_TYPE_TEXT,
        focused = node.isFocused,
        hints = node.autofillHints?.toList() ?: emptyList(),
        htmlType = when (html?.tag?.lowercase()) {
            "input" -> attribute("type")?.lowercase() ?: "text"
            "textarea" -> "textarea"
            else -> null
        },
        htmlAutocomplete = attribute("autocomplete"),
        inputType = node.inputType,
        webDomain = node.webDomain,
        webScheme = node.webScheme,
        children = (0 until node.childCount).map { nodeOf(node.getChildAt(it), values) },
        form = html?.tag.equals("form", ignoreCase = true),
        maxLength = (attribute("maxlength")?.toIntOrNull() ?: node.maxTextLength).takeIf { it >= 0 },
        options = if (node.autofillType == View.AUTOFILL_TYPE_LIST) node.autofillOptions?.map { it.toString() } ?: emptyList() else null,
        placeholder = node.hint ?: attribute("label"),
        visible = node.visibility == View.VISIBLE,
        value = if (values) node.autofillValue?.takeIf { it.isText }?.textValue?.toString() else null,
    )
}

private fun fieldsOf(structure: AssistStructure, values: Boolean): List<FieldNode<AutofillId>> =
    flatten((0 until structure.windowNodeCount).map { nodeOf(structure.getWindowNodeAt(it).rootViewNode, values) })

class FillService : AutofillService() {
    override fun onFillRequest(request: FillRequest, cancellationSignal: CancellationSignal, callback: FillCallback) {
        val structure = request.fillContexts.lastOrNull()?.structure ?: return callback.onSuccess(null)
        val fields = fieldsOf(structure, values = false)
        val callerAt = callersOf(structure)
        val dataset = findFields(fields)?.let { found ->
            callerAt(found.webScheme, found.webDomain).takeIf { servesCaller(it) }?.let { datasetFor(it, found) }
        }
        // An app gets no question: its fields carry no origin (D372).
        val save = findSavable(fields)?.takeIf { callerAt(it.webScheme, it.webDomain) is Caller.Browser }
        if (dataset == null && save == null) return callback.onSuccess(null)
        val response = FillResponse.Builder()
        dataset?.let { response.addDataset(it) }
        save?.let { response.setSaveInfo(saveInfo(it)) }
        callback.onSuccess(response.build())
    }

    /** The dataset whose authentication opens the window for the fields found. */
    private fun datasetFor(caller: Caller, found: FoundFields<AutofillId>): Dataset {
        val token = autofillRequests.put(PendingAutofill(caller, found.fields, found.shapes))
        val dataset = Dataset.Builder(presentations(this))
        found.fields.values.forEach { dataset.setField(it, Field.Builder().build()) }
        // Mutable: Android adds the structure to it, which is not read.
        return dataset.setAuthentication(windowFor(AUTOFILL_SCHEME, token, PendingIntent.FLAG_MUTABLE)).build()
    }

    private fun saveInfo(found: SavableFields<AutofillId>): SaveInfo {
        val type = SaveInfo.SAVE_DATA_TYPE_USERNAME or SaveInfo.SAVE_DATA_TYPE_PASSWORD
        val info = SaveInfo.Builder(type, found.required.toTypedArray())
        if (found.optional.isNotEmpty()) info.setOptionalIds(found.optional.toTypedArray())
        return info.build()
    }

    /** The user accepted Android's question: the window unlocks, asks and writes (§8 "Saving a login", D372). */
    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
        // The last page alone: an earlier one may be another form's.
        val structure = request.fillContexts.lastOrNull()?.structure ?: return callback.onSuccess()
        val typed = readTyped(fieldsOf(structure, values = true)) ?: return callback.onSuccess()
        val caller = callersOf(structure)(typed.webScheme, typed.webDomain) as? Caller.Browser ?: return callback.onSuccess()
        val token = saveRequests.put(PendingSave(caller, typed.read, SystemClock.elapsedRealtime() + SAVE_MS))
        Handler(Looper.getMainLooper()).postDelayed({ saveRequests.take(token) }, SAVE_MS)
        callback.onSuccess(windowFor(SAVE_SCHEME, token, PendingIntent.FLAG_IMMUTABLE))
    }

    private fun windowFor(scheme: String, token: String, mutability: Int): IntentSender =
        PendingIntent.getActivity(
            this,
            requestCodes.incrementAndGet(),
            Intent(this, ProviderActivity::class.java).setData(Uri.parse("$scheme:$token")),
            mutability or PendingIntent.FLAG_UPDATE_CURRENT,
        ).intentSender

    /** Who asks, from a field's scheme and domain (§8 "Who asks"). */
    private fun callersOf(structure: AssistStructure): (String?, String?) -> Caller {
        val packageName = structure.activityComponent.packageName
        val signing = signingInfo(packageName)
        val signers = signing?.apkContentsSigners?.map { it.toByteArray() }
        return { scheme, domain ->
            autofillCallerOf(packageName, this.packageName, signers, scheme, domain) { origin ->
                CallingAppInfo(packageName, signing!!, origin).getOrigin(Allowlist.browsers(this))
            }
        }
    }

    /** The package's signing information, `null` when the service cannot see it (§8 "Visibility"). */
    private fun signingInfo(packageName: String): SigningInfo? = try {
        packageManager.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo
    } catch (e: PackageManager.NameNotFoundException) {
        null
    }
}
