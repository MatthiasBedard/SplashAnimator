package studio.splash.animator

import android.app.Activity
import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract as Docs
import android.provider.DocumentsContract.Document as Doc
import android.webkit.MimeTypeMap
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONObject

private const val MANIFEST = "project.json"
private const val AUTOSAVE = ".splash/autosaves/latest.json"
private const val CONFLICT = "Project changed on the drive. Reopen it or use Save As."
// How long a drive may show no progress on a file it was sent before Save gives up.
private const val SETTLE_MS = 15_000L

// Provider I/O can block on a network share. Serialize it away from the Activity
// thread and keep the grants private to this instance of the editor.
@TauriPlugin
class ProjectTreePlugin(private val host: Activity) : Plugin(host) {
    private val io = Executors.newSingleThreadExecutor()
    private val projects = mutableMapOf<String, ProjectTree>()
    private val remembered = host.getSharedPreferences("recent-project-trees", Activity.MODE_PRIVATE)

    private fun treeFor(root: Uri): Uri =
        Docs.buildTreeDocumentUri(root.authority!!, Docs.getTreeDocumentId(root))

    // The webview knows only the working folder. It can retain or forget a
    // selection but cannot supply a provider URI or grant itself new access.
    @Command
    fun recent(invoke: Invoke) = run(invoke) {
        val list = invoke.getArgs().getJSONArray("folders")
        val keep = (0 until list.length()).map { list.getString(it) }.toSet()
        val old = remembered.all
        val edit = remembered.edit()
        for (path in old.keys - keep) edit.remove(path)
        for (path in keep) {
            val project = projects[path] ?: continue
            val tree = treeFor(project.root)
            val resolver = host.contentResolver
            try {
                resolver.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            } catch (_: SecurityException) {
                try {
                    resolver.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                } catch (_: SecurityException) {
                    continue // Some providers only permit access until the app closes.
                }
            }
            edit.putString(path, project.root.toString())
        }
        edit.apply()
        for (path in old.keys - keep) releaseUnused(treeFor(Uri.parse(old[path] as String)))
        null
    }

    private fun releaseUnused(tree: Uri) {
        if (projects.values.any { treeFor(it.root) == tree } ||
            remembered.all.values.any { treeFor(Uri.parse(it as String)) == tree }) return
        runCatching {
            host.contentResolver.releasePersistableUriPermission(tree,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
    }

    private fun run(invoke: Invoke, work: () -> JSObject?) {
        io.execute {
            try {
                val response = work()
                if (response == null) invoke.resolve() else invoke.resolve(response)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Project folder unavailable. Check the drive and permissions.")
            }
        }
    }

    @Command
    fun pick(invoke: Invoke) {
        val path = invoke.getArgs().getString("recent", null)
        if (path != null) {
            run(invoke) {
                if (path in projects) return@run JSObject().put("folder", path)
                val saved = remembered.getString(path, null)
                    ?: error("Use Browse to grant access to this folder again.")
                val root = Uri.parse(saved)
                val drive = Drive(host.contentResolver, treeFor(root))
                attach(drive, root, drive.name(root), false, path)
            }
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PREFIX_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        )
        startActivityForResult(invoke, intent, "selected")
    }

    @ActivityCallback
    fun selected(invoke: Invoke, result: ActivityResult) {
        val tree = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || tree == null) {
            invoke.resolve()
            return
        }
        run(invoke) {
            val drive = Drive(host.contentResolver, tree)
            val parent = Docs.buildDocumentUriUsingTree(tree, Docs.getTreeDocumentId(tree))
            val create = invoke.getArgs().getString("name", null)
            val name = create ?: drive.name(parent)
            require(name.endsWith(".spl") && name.length > 4 && '/' !in name && '\\' !in name) {
                "Choose a .spl project folder containing project.json."
            }
            val root = if (create == null) parent else {
                require(!drive.name(parent).endsWith(".spl")) { "Choose a parent folder outside the project." }
                drive.create(parent, name, true)
            }
            attach(drive, root, name, create != null)
        }
    }

    private fun attach(drive: Drive, root: Uri, name: String, create: Boolean, recent: String? = null): JSObject {
        // The same project may be selected directly or through its parent.
        // Display names alone would alias two drives with identically named projects.
        val key = UUID.nameUUIDFromBytes(("${root.authority}/" + Docs.getDocumentId(root)).toByteArray())
        val base = File(host.cacheDir, "project-trees/$key").canonicalFile
        val folder = File(base, name)
        require(recent == null || folder.path == recent) { "Folder renamed. Use Browse to select it again." }
        if (folder.path !in projects) {
            check(projects.values.none { it.folder.parentFile == base }) {
                "This folder was renamed. Close its open tab before reopening it."
            }
            check(!base.exists() || base.deleteRecursively()) { "Could not refresh the project cache." }
            check(base.mkdirs()) { "Cannot create the project cache." }
            val project = ProjectTree(drive, root, folder)
            try {
                if (!create) project.open()
                projects[folder.path] = project
            } catch (e: Exception) {
                base.deleteRecursively()
                throw e
            }
        }
        return JSObject().put("folder", folder.path)
    }

    @Command
    fun publish(invoke: Invoke) = run(invoke) {
        val args = invoke.getArgs()
        val project = projects[args.getString("folder")] ?: error("Reopen the project to reconnect the drive.")
        project.publish(args.getString("target"), args.getString("stage"))
        null
    }

    @Command
    fun cleanupScan(invoke: Invoke) = run(invoke) {
        val project = projects[invoke.getArgs().getString("folder")] ?: error("Reopen the project.")
        project.cleanupScan()
    }

    @Command
    fun cleanupApply(invoke: Invoke) = run(invoke) {
        val args = invoke.getArgs()
        val project = projects[args.getString("folder")] ?: error("Reopen the project.")
        val files = args.getJSONArray("files")
        project.cleanupApply(args.getString("token"), (0 until files.length()).map { files.getString(it) })
        null
    }

    @Command
    fun release(invoke: Invoke) = run(invoke) {
        projects.remove(invoke.getArgs().getString("folder"))?.let {
            it.folder.parentFile?.deleteRecursively()
            releaseUnused(treeFor(it.root))
        }
        null
    }

    override fun onDestroy(activity: androidx.appcompat.app.AppCompatActivity) {
        io.shutdown()
    }
}

private data class Entry(val uri: Uri, val directory: Boolean, val size: Long = 0, val modified: Long = 0)

private class Drive(private val resolver: ContentResolver, private val tree: Uri) {
    private val listings = mutableMapOf<Uri, MutableMap<String, Entry>>()

    fun refresh() = listings.clear()

    fun name(uri: Uri): String {
        resolver.query(uri, arrayOf(Doc.COLUMN_DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) return it.getString(0)
        }
        error("Cannot read the selected folder. Check your connection and try again.")
    }

    fun children(parent: Uri, details: Boolean = false): Map<String, Entry> = listings.getOrPut(parent) {
        val result = mutableMapOf<String, Entry>()
        val uri = Docs.buildChildDocumentsUriUsingTree(tree, Docs.getDocumentId(parent))
        var fields = arrayOf(Doc.COLUMN_DOCUMENT_ID, Doc.COLUMN_DISPLAY_NAME, Doc.COLUMN_MIME_TYPE)
        if (details) fields += arrayOf(Doc.COLUMN_SIZE, Doc.COLUMN_LAST_MODIFIED)
        val cursor = resolver.query(uri, fields, null, null, null) ?: error("Drive unavailable.")
        cursor.use {
            check(!it.extras.getBoolean(Docs.EXTRA_LOADING) && !it.extras.containsKey(Docs.EXTRA_ERROR)) {
                "The drive hasn’t finished loading. Check your connection and try again."
            }
            while (it.moveToNext()) {
                val child = Docs.buildDocumentUriUsingTree(tree, it.getString(0))
                val name = it.getString(1)
                val entry = Entry(child, it.getString(2) == Doc.MIME_TYPE_DIR,
                    if (details && !it.isNull(3)) it.getLong(3) else 0,
                    if (details && !it.isNull(4)) it.getLong(4) else 0)
                require(result.put(name, entry) == null) {
                    "Ambiguous name on drive: $name"
                }
            }
        }
        result
    }

    // A provider names a new file after the requested type as well as the requested name.
    // Asked for plain binary data called main.ts, many of them (network shares above all)
    // store main.ts.bin, because Android knows .ts as another type. Asking for the type
    // Android gives the extension keeps the name. Unknown extensions stay plain binary data.
    private fun type(label: String): String =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(label.substringAfterLast('.', "").lowercase())
            ?: "application/octet-stream"

    fun create(parent: Uri, label: String, directory: Boolean = false): Uri {
        check(label !in children(parent)) { "$label already exists. Choose another name." }
        val mime = if (directory) Doc.MIME_TYPE_DIR else type(label)
        var uri = Docs.createDocument(resolver, parent, mime, label)
            ?: error("Cannot create $label. Check write access or use Save As.")
        var stored = name(uri)
        if (stored != label) {
            // The provider chose another name after all. Renaming the new, still empty
            // document usually gives it the one that was asked for.
            val renamed = try {
                Docs.renameDocument(resolver, uri, label)
            } catch (_: Exception) {
                null
            }
            if (renamed != null) {
                uri = renamed
                stored = name(uri)
            }
        }
        if (stored != label) {
            runCatching { Docs.deleteDocument(resolver, uri) }
            error("This drive stores $label as $stored and will not rename it, so the project " +
                "could not be opened from there again. Save to another folder or drive.")
        }
        listings.getValue(parent)[label] = Entry(uri, directory)
        return uri
    }

    fun input(uri: Uri): InputStream = resolver.openInputStream(uri) ?: error("Cannot read the drive.")

    fun remove(entry: Entry) {
        check(!entry.directory && Docs.deleteDocument(resolver, entry.uri)) { "The drive refused to delete a file." }
    }

    // How many bytes a stream held, and their SHA-256.
    private fun digest(stream: InputStream): Pair<Long, ByteArray> {
        val hash = MessageDigest.getInstance("SHA-256")
        var size = 0L
        stream.use {
            val buf = ByteArray(65536)
            while (true) {
                val count = it.read(buf)
                if (count < 0) break
                hash.update(buf, 0, count)
                size += count
            }
        }
        return Pair(size, hash.digest())
    }

    fun matches(uri: Uri, file: File): Boolean =
        digest(input(uri)).second.contentEquals(digest(file.inputStream()).second)

    // Closing the stream does not mean the file has arrived. Many providers, network shares
    // above all, send what was written in the background, and until they are done a read
    // returns nothing, a part of the file, or an error. So the drive is asked to finish where
    // it can be asked, and then gets time: for as long as more of the file keeps arriving,
    // and SETTLE_MS after that stops. Only then is the file called incomplete.
    private fun upload(uri: Uri, file: File, name: String = file.name) {
        val output = resolver.openOutputStream(uri, "w") ?: error("Cannot write to this drive.")
        output.use { out ->
            file.inputStream().use { it.copyTo(out, 65536) }
            out.flush()
            // Not every provider's stream can be synced. The read below decides either way.
            runCatching { (out as? FileOutputStream)?.fd?.sync() }
        }
        val wanted = digest(file.inputStream())
        var held = -2L
        var quiet = 0L
        var pause = 50L
        while (true) {
            val stored = try {
                digest(input(uri))
            } catch (_: Exception) {
                null
            }
            if (stored != null && stored.first == wanted.first && stored.second.contentEquals(wanted.second)) return
            val size = stored?.first ?: -1L
            if (size != held) {
                held = size
                quiet = 0L
            }
            if (quiet >= SETTLE_MS) break
            Thread.sleep(pause)
            quiet += pause
            pause = (pause * 2).coerceAtMost(1000L)
        }
        error(when {
            held < 0 -> "The drive accepted $name but it cannot be read back. Check the connection and retry Save."
            held != wanted.first ->
                "The drive holds $held of ${wanted.first} bytes of $name. Check the connection and retry Save."
            else -> "The drive returns other contents for $name than were saved. Retry Save."
        })
    }

    fun component(parent: Uri, file: File) {
        val existing = children(parent)[file.name]
        if (existing != null) {
            check(matches(existing.uri, file)) { CONFLICT }
            return
        }
        val uri = create(parent, file.name)
        try {
            upload(uri, file)
        } catch (e: Exception) {
            runCatching { Docs.deleteDocument(resolver, uri) }
            throw e
        }
    }

    private fun rename(uri: Uri, label: String): Uri =
        Docs.renameDocument(resolver, uri, label) ?: error("This drive cannot rename files. Use Save As.")

    // A provider cannot promise atomic replacement. Never truncate the original.
    // Check it immediately before swapping, and retain a recoverable backup if
    // the connection drops during the two renames.
    fun replace(parent: Uri, label: String, expected: File?, staged: File) {
        val id = UUID.randomUUID()
        val temp = create(parent, "splash-$id.tmp")
        try {
            upload(temp, staged, label)
            refresh()
            val current = children(parent)[label]?.uri
            if (expected == null) check(current == null) { CONFLICT }
            else check(current != null && matches(current, expected)) { CONFLICT }
            val backupName = "splash-$id.bak"
            val backup = current?.let { rename(it, backupName) }
            try {
                val saved = rename(temp, label)
                val kept = name(saved)
                check(kept == label) { "This drive stores $label as $kept. Save to another folder or drive." }
            } catch (e: Exception) {
                if (backup != null) {
                    try {
                        refresh()
                        check(label !in children(parent))
                        rename(backup, label)
                    } catch (_: Exception) {
                        error("Save interrupted. Check $label and its backup $backupName on the drive.")
                    }
                }
                throw e
            }
            if (backup != null) runCatching { Docs.deleteDocument(resolver, backup) }
        } catch (e: Exception) {
            runCatching { if (name(temp) == "splash-$id.tmp") Docs.deleteDocument(resolver, temp) }
            throw e
        } finally {
            refresh()
        }
    }
}

// The existing Rust project, WAV and Save As code uses real files. Materialize
// just the current revisions, their assets and the user-editable companion files.
// The provider remains authoritative for every published revision.
private class ProjectTree(
    private val drive: Drive,
    val root: Uri,
    val folder: File
) {
    private val synced = mutableSetOf<String>()
    private val segment = Regex("[A-Za-z0-9_.-]+")

    // Historical files live on the provider, not in the temporary working copy.
    // Send only manifest references and file metadata to the shared Rust planner.
    fun cleanupScan(files: MutableMap<String, Entry> = mutableMapOf()): JSObject {
        drive.refresh()
        val result = JSObject()
        val identities = mutableSetOf<Uri>()
        val top = drive.children(root, true)
        // Some network providers hide dot folders. With no visible recovery
        // location we cannot distinguish old components from backup data.
        val recoveryVisible = ".splash" in top || "splash-autosaves" in top
        for (dir in listOf("", ".splash/autosaves", "splash-autosaves", "vectors", "scenes", "timelines")) {
            val location = if (dir.isEmpty()) root else parent("$dir/file", false) ?: continue
            for ((name, entry) in drive.children(location, true).toSortedMap()) {
                val path = if (dir.isEmpty()) name else "$dir/$name"
                if (path == "project.json.lock" || path == "$AUTOSAVE.lock" ||
                    path == "splash-autosaves/latest.json.lock") error("Another editor is saving.")
                if (name.startsWith("splash-") && name.endsWith(".bak"))
                    error("An interrupted save left a backup. Check it before cleanup.")
                if (!name.endsWith(".json")) continue
                val manifest = path == MANIFEST || path == AUTOSAVE || path == "splash-autosaves/latest.json" ||
                    path.startsWith(".splash/autosaves/previous-")
                if (!segment.matches(name)) {
                    check(!manifest) { "Unexpected recovery file name." }
                    continue
                }
                if (!manifest && dir !in listOf("vectors", "scenes", "timelines")) continue
                check(!entry.directory && identities.add(entry.uri)) { "Ambiguous project file on drive." }
                val item = JSObject().put("size", entry.size.coerceAtLeast(0))
                    .put("modified", if (recoveryVisible) entry.modified.coerceAtLeast(0) else 0L)
                    .put("identity", entry.uri.toString())
                if (manifest) {
                    val text = drive.input(entry.uri).bufferedReader().use { reader ->
                        val buffer = CharArray(8192)
                        buildString {
                            while (true) {
                                val n = reader.read(buffer)
                                if (n < 0) break
                                check(length + n <= 32 * 1024 * 1024) { "Project manifest too large." }
                                append(buffer, 0, n)
                            }
                        }
                    }
                    val keys = arrayOf("format", "revision", "savedAt", "scene", "sceneCatalog", "timeline", "vectors")
                    item.put("manifest", JSONObject(JSONObject(text), keys))
                    item.put("digest", digest(text))
                }
                result.put(path, item)
                files[path] = entry
            }
        }
        return JSObject().apply {
            put("entries", result)
            put("token", digest(result.toString()))
        }
    }

    private fun digest(text: String) = android.util.Base64.encodeToString(
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray()), android.util.Base64.NO_WRAP)

    fun cleanupApply(token: String, names: List<String>) {
        val files = mutableMapOf<String, Entry>()
        check(token == cleanupScan(files).getString("token")) { "Project changed. Scan again." }
        for (path in names) {
            check(path.startsWith(".splash/autosaves/previous-") ||
                path.substringBefore('/') in listOf("vectors", "scenes", "timelines"))
            drive.remove(files.getValue(path))
            synced.remove(path)
        }
        drive.refresh()
    }

    private fun local(path: String): File {
        require(path.split('/').all { segment.matches(it) && it != "." && it != ".." }) {
            "Unsafe project file name."
        }
        return File(folder, path)
    }

    private fun parent(path: String, create: Boolean): Uri? {
        var current = root
        for (part in path.split('/').dropLast(1)) {
            val entry = drive.children(current)[part]
            if (entry == null) {
                if (!create) return null
                current = drive.create(current, part, true)
            } else {
                require(entry.directory) { "$part is not a folder." }
                current = entry.uri
            }
        }
        return current
    }

    // Some Android providers strip leading dots when creating a directory.
    // Keep existing .splash autosaves compatible and avoid hidden names on new drives.
    private fun recoveryPath() = if (".splash" in drive.children(root)) AUTOSAVE else "splash-autosaves/latest.json"

    private fun parts(manifest: File, visit: (String, Boolean) -> Unit) {
        val json = JSONObject(manifest.readText())
        require(json.getString("format") == "splash-directory") { "Invalid .spl project." }
        for (key in listOf("scene", "timeline", "vectors", "sceneCatalog")) {
            if (key != "sceneCatalog" || json.has(key)) visit(json.getString(key), true)
        }
        val assets = json.getJSONObject("document").getJSONArray("assets")
        for (i in 0 until assets.length()) {
            val path = assets.getJSONObject(i).getString("path")
            require(path.startsWith("assets/")) { "Invalid asset path." }
            visit(path, false)
        }
    }

    private fun download(path: String, uri: Uri) {
        val file = local(path)
        val limit = if (path.startsWith("assets/") && !path.endsWith(".json")) 256 else 32
        file.parentFile!!.mkdirs()
        check(file.createNewFile()) { "Duplicate project file: $path" }
        drive.input(uri).use { input ->
            file.outputStream().use { output ->
                val buffer = ByteArray(65536)
                var remaining = limit * 1024 * 1024
                while (true) {
                    val count = input.read(buffer)
                    if (count == -1) break
                    remaining -= count
                    check(remaining >= 0) { "$path exceeds the $limit MiB limit." }
                    output.write(buffer, 0, count)
                }
            }
        }
        synced.add(path)
    }

    private fun openRevision(target: String, remote: String) {
        val entry = parent(remote, false)?.let { drive.children(it)[remote.substringAfterLast('/')] }
        if (entry == null && target == AUTOSAVE) return
        require(entry != null && !entry.directory) { "Choose a .spl folder containing project.json." }
        download(target, entry.uri)
        parts(local(target)) { path, required ->
            val file = local(path)
            if (path !in synced) {
                val item = parent(path, false)?.let { drive.children(it)[file.name] }
                if (item != null) download(path, item.uri)
                else require(!required) { "Could not find $path on the drive." }
            }
        }
    }

    private fun companions(dir: Uri, path: String) {
        require(path.count { it == '/' } < 32) { "Project folders are nested too deeply." }
        for ((name, entry) in drive.children(dir)) {
            if (!segment.matches(name) || name.startsWith('.') || name.endsWith(".lock")) continue
            val child = "$path/$name"
            if (entry.directory) companions(entry.uri, child)
            else if (path == "settings" || name.endsWith(".ts")) download(child, entry.uri)
        }
    }

    fun open() {
        openRevision(MANIFEST, MANIFEST)
        // An unreadable recovery snapshot must not block access to the saved
        // project. The editor reports invalid or incomplete snapshots separately.
        try {
            openRevision(AUTOSAVE, recoveryPath())
        } catch (_: Exception) {
            if (AUTOSAVE !in synced) local(AUTOSAVE).delete()
        }
        for (path in listOf("scripts", "settings")) {
            drive.children(root)[path]?.let { if (it.directory) companions(it.uri, path) }
        }
        drive.refresh()
    }

    private fun upload(path: String, required: Boolean) {
        val file = local(path)
        if (!required && !file.isFile) return
        check(file.isFile) { "Missing project component: $path" }
        val parent = parent(path, true)!!
        if (path !in synced || file.name !in drive.children(parent)) {
            drive.component(parent, file)
            synced.add(path)
        }
    }

    fun publish(target: String, stage: String) {
        val original = local(target)
        require(segment.matches(stage) && stage.endsWith(".tmp"))
        val staged = File(original.parentFile, stage)
        drive.refresh()
        val remote = if (target == AUTOSAVE) recoveryPath() else target
        val dir = parent(remote, true)!!
        // Save As copies a working directory, including any prior autosave.
        // Only a revision read from or written to THIS drive is a valid baseline.
        val expected = if (target in synced) original else null
        if (target == MANIFEST || target == AUTOSAVE) {
            if (MANIFEST !in synced) {
                for (path in listOf("scripts", "settings")) {
                    local(path).walkTopDown().filter { it.isFile && !it.name.endsWith(".lock") }
                        .forEach { upload(it.relativeTo(folder).invariantSeparatorsPath, true) }
                }
            }
            parts(staged, ::upload)
        }
        drive.replace(dir, original.name, expected, staged)
        synced.add(target)
    }
}
