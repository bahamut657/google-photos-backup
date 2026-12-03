# Design

## Context

See proposal.md (Why) and `specs/post-download-deletion/spec.md` for the required behaviour.

Current state of `index.js` that matters here:

- Arguments: only `process.argv[2] === '--headless=false'` is checked, so a second flag cannot be added without changing parsing.
- `downloadPhoto(page, overwrite)` triggers `Shift+D`, waits for the `download` event, reads EXIF from the temporary file, and moves it to `download/<year>/<month>/<name>` with `moveFile`. It returns nothing; on download timeout it logs and returns early. Its `catch` fallback (when the move fails) refers to `path`, which in that scope is the imported `path` module rather than the destination string, so the fallback destination is broken today.
- The main loop goes from the start link (`.lastdone`) towards the latest photo by clicking the "previous" arrow, downloads each item and saves the current URL to `.lastdone`. It ends with `console.log('Reached the latest photo, exiting...')`, then closes the browser and `exiftool`.
- URLs may contain `/u/<n>/`; `clean()` removes it and is already used to compare URLs.
- Google Photos is driven through its web UI; there is no API for deletion.

## Goals / Non-Goals

**Goals:**
- Keep the download loop and navigation unchanged; add deletion as a separate phase after it.
- Make every decision to delete depend on data written to disk, so a crash at any point can never cause an item to be trashed without a verified local copy.

**Non-Goals:**
- Permanent deletion or emptying the trash.
- Automatically finding a new start link after a deletion run (the user updates `.lastdone`).
- Deleting items downloaded by earlier runs that did not use the switch.
- Hashing / content comparison beyond file size.

## Decisions

### 1. Argument parsing
Replace the positional check with a lookup over `process.argv.slice(2)`: `headless = !args.includes('--headless=false')`, `deleteAfterDownload = args.includes('--delete-after-download')`. Unknown arguments keep being ignored, as today.
*Alternative:* a CLI parsing library — not worth a dependency for two flags.

### 2. `downloadPhoto` returns a verification result
`downloadPhoto` returns `null` when the download is skipped, otherwise `{ url, localPath, size }` for a verified file:
- `fs.stat` the temporary file before the move (`tempSize`).
- After the move (either branch), `fs.stat` the actual final path; verified iff it exists, `size > 0` and `size === tempSize`.
- On failed verification, log a warning and return `null`.
- `url` is `clean(page.url())` captured at download time.

The `catch` fallback is fixed to build a real destination (`download/<year>/<month>/<name>_<random><ext>`, truncated if too long), because verification needs the real final path. If the fallback move also fails, the item is reported as not verified.
*Alternative:* verifying in the main loop — rejected, the final path is only known inside `downloadPhoto`.

### 3. Pending-deletion registry: `.pending-deletion.json`
A JSON array of `{ url, localPath, size, downloadedAt }`, keyed by cleaned `url` (a re-download replaces the entry, keeping a single one). Written after each verified download (only when the switch is set), via write-to-temp-file + `rename` so a crash cannot leave a half-written file. Loaded at start-up; a missing file means empty. A file that exists but cannot be parsed stops the tool with an error rather than being overwritten (it may be the only record of pending items).
*Alternative:* JSON Lines append — simpler writes but needs de-duplication and compaction when items are removed; the registry is small, so whole-file rewrites are fine.

### 4. Deletion phase
Runs only in the branch that logs "Reached the latest photo", before `browser.close()`. For each registry entry, sequentially:
1. Re-`stat` `localPath`; if missing or size differs → warn, keep the entry, continue.
2. `page.goto(url)` and wait for the photo viewer.
3. Press the Google Photos "delete" shortcut (`#`) to open the "Move to trash?" dialog, then click its confirm button.
4. Confirm success by waiting for the dialog to close and the URL to change away from the item (bounded by `timeoutValue`).
5. On success: append to the deletion log, remove the entry from the registry, rewrite the registry. On any error/timeout: warn, keep the entry, continue.

At the end print a summary (trashed / skipped / failed). Trashing one item at a time from its own URL is slower than multi-select in the grid but uses the exact URL that was verified, so the wrong item can never be selected.
*Alternative:* multi-select in the grid — faster but needs fragile grid selectors and cannot guarantee that the selected thumbnails are exactly the verified items.

### 5. Deletion log: `deleted.log`
JSON Lines, append-only: `{ url, localPath, size, deletedAt }`. Never rewritten. Written after the trash is confirmed and before the registry entry is removed, so a crash between the two leaves at worst an item logged and still pending (the next attempt simply fails to find it and keeps warning) — never a trashed item missing from the log.

### 6. Trashed start link detection
In `getProgress`, after reading `.lastdone`, if `deleted.log` exists and contains an entry whose `url` equals `clean(startLink)`, throw an error with an explanatory message (start photo moved to trash; set `.lastdone` to the oldest photo still in the library). This applies with or without the switch. `.lastdone` itself is left untouched.
*Alternative:* clearing `.lastdone` after the deletion phase — reuses the existing "empty file" error but loses the information and gives a less helpful message.

### 7. File locations
`.pending-deletion.json` and `deleted.log` live in the project root next to `.lastdone`, and are added to `.gitignore`.

### 8. Code layout and tests
`index.js` runs its main IIFE on import, so it cannot be unit-tested directly. The pure, file-system-only logic (argument parsing, download verification, registry load/save/upsert/remove, deletion log append/lookup) goes into a new root-level module `deletion.js` with paths passed in as parameters, following the existing `mediaDate.js` pattern, and is tested in `test/deletion.test.js` with the existing `npm test` (`node --test`) setup, adding no dependency. The browser-driven parts (trashing an item, the deletion phase loop) stay in `index.js` and are verified manually against a test Google account.

## Risks / Trade-offs

- [Google Photos changes the delete shortcut or the dialog markup] → Success is confirmed explicitly (step 4), so a UI change produces failures that keep items pending, never false deletions. Selectors are isolated in one helper to make fixes local.
- [An item in the registry was already removed by hand] → Trashing fails, the item stays pending and warns on every run. Acceptable; the user can remove the entry manually. Documented in README.
- [Size equality does not prove content equality] → Accepted trade-off chosen by the user; the trash still keeps items recoverable for Google's retention period.
- [User deletes local files after a run but before the next regular run] → Step 1 re-check prevents trashing.
- [Deletion phase is long for large libraries] → It runs once at the end; an interruption leaves remaining items in the registry for the next run.

## Migration Plan

No migration: the feature is opt-in and new state files are created on first use. Rollback = run without the switch (registry is ignored) or revert the code; trashed items can be restored from the Google Photos trash using `deleted.log` as reference.

## Implementation Notes

Decisions taken while implementing (refine, not contradict, the decisions above):

- `verifyDownload(finalPath, tempSize)` is async and returns `{ ok: true }` or `{ ok: false, reason }` instead of a bare boolean, so the warnings printed by `downloadPhoto` and by the deletion phase can say why an item was not verified (missing, empty, size mismatch, not a regular file).
- The fallback path builder is `buildFallbackPath(dir, fileName, random)` in `deletion.js`. It uses `path.parse`, so names without an extension or with several dots get the random suffix in the right place (the old regex skipped extension-less names). `truncatePath` also moved to `deletion.js` and now uses `path.extname`, so a leading `./` or dots in directory names are no longer mistaken for the extension; truncated paths are at most 225 characters (`MAX_PATH_LENGTH`). The old `truncatePath` in `index.js` was removed.
- If the fallback move also fails, `downloadPhoto` prints a warning and returns `null` instead of crashing the run.
- The registry helpers re-read the file on every `upsertPending` / `removePending` (no in-memory cache), so the file on disk is always the source of truth. The temporary file is `<file>.<pid>.tmp`, renamed over the target. `upsertPending` adds `downloadedAt` (ISO 8601) unless the entry already has one. A file that is valid JSON but not an array is treated like a corrupt file.
- With the switch set, `index.js` loads the registry once at start-up, before launching the browser, so a corrupt `.pending-deletion.json` stops the tool immediately. It also prints how many items are already pending. File names are the `pendingDeletionFile` / `deletionLogFile` constants in `index.js`.
- `.gitignore` also ignores `.pending-deletion.json.*.tmp`, the temporary file left behind if the process dies between write and rename.
- `isTrashed` skips lines it cannot parse instead of failing. A crash in the middle of an append can only cut the last line short, and failing would block every later run. The worst case is not detecting a trashed start link, which is not a safety problem.
- The trashed start link check compares `clean(lastDone.trim())`, because the README's `echo` command leaves a trailing newline in `.lastdone`. A `/u/<n>/` URL matches its cleaned log entry. The message goes through the existing `getProgress` error wrapping, so it is printed as `Error: Error: The start photo in .lastdone was moved to the Google Photos trash ...` and the process exits with code 1 before the browser starts.
- Dependencies were installed in the worktree with `npm ci --ignore-scripts` (no Playwright browser download). This allowed checking start-up behaviour; browser-driven checks still need a real session.
- `moveToTrash` looks for the confirm button by its exact label, "Move to trash" (English UI) or "Sposta nel cestino" (Italian UI), **only inside the `role=dialog` opened by `#`**. The first live test (2026-12-04) showed that a page-wide search also matches the viewer toolbar's trash button, which has the same label and sits behind the dialog: the click was blocked by the dialog, so nothing was trashed. If the dialog that opens has no such button, `moveToTrash` presses Escape and throws with the dialog's text; it never confirms any other dialog. Examples are Google's one-time notice "Ora hai 30 giorni per ripristinare gli elementi del cestino" [Annulla / Ok, continua] (its "Ok, continua" only leads to the real confirmation; once dismissed it does not reappear for the account) or a permanent-deletion prompt. The dialog and its button are awaited for 30 s (`trashDialogTimeout`), not `timeoutValue`, so a bogus URL fails in about 30 s instead of 5 minutes. Closing the dialog and the URL change are still bounded by `timeoutValue`. The real confirmation observed is titled "Rimuovere questi elementi dal tuo Account Google…?" with buttons [Annulla] [Sposta nel cestino].
- `downloadPhoto` presses `Shift` down and never releases it (existing behaviour). `moveToTrash` calls `keyboard.up('Shift')` first so the held key cannot change the `#` press or the click.
- After `page.goto(url)`, `moveToTrash` throws if the page was redirected away from the item, then waits 2 s for the viewer before pressing `#`. There is no stable viewer selector to wait on.
- The deletion phase is called right after the download loop. The loop's only normal exit is the `break` after "Reached the latest photo", and any error or timeout rejects the main IIFE before that point, so the phase cannot run after an abnormal end. The summary also reminds the user to update `.lastdone` when something was trashed. If writing the log or the registry fails after a confirmed trash, the run stops rather than continuing with inconsistent state.
