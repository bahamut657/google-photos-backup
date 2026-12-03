# Tasks

## 1. Test setup and argument parsing

- [x] 1.1 Create root-level `deletion.js` (same pattern as `mediaDate.js`) exporting `parseArgs(argv)` returning `{ headless, deleteAfterDownload }`; verify with `test/deletion.test.js` covering no flags, each flag alone, and both flags in either order (`npm test` passes, including the existing `test/mediaDate.test.js`)
- [x] 1.2 Use `parseArgs(process.argv.slice(2))` in `index.js` in place of the `process.argv[2]` check; verify `node index.js --headless=false` still opens a visible browser

## 2. Verified download result

- [x] 2.1 Add `verifyDownload(finalPath, tempSize)` to `deletion.js` (exists, size > 0, size === tempSize); verify unit tests for matching file, empty file, size mismatch and missing file
- [x] 2.2 Change `downloadPhoto` to stat the temporary file before the move, verify the actual final path after the move, and return `{ url: clean(page.url()), localPath, size }` or `null` (skip / failed verification, with a warning); verify by running a short download and checking the console shows no warnings and files land in `download/<year>/<month>/`
- [x] 2.3 Fix the `catch` fallback in `downloadPhoto` so it builds a real destination `download/<year>/<month>/<name>_<random><ext>` (truncated when too long) and returns it for verification; verify with a unit test of the path builder in `deletion.js` (randomized name keeps the extension, long paths truncated to ≤ 225 chars)

## 3. Pending-deletion registry

- [x] 3.1 Add `loadRegistry(file)`, `upsertPending(file, entry)` and `removePending(file, url)` to `deletion.js`, storing a JSON array keyed by `url`, written atomically (temp file + rename); missing file = empty registry, unparseable file = thrown error; verify unit tests for empty start, de-duplication on repeated upsert, removal, persistence across reloads and corrupt-file error
- [x] 3.2 In the main loop of `index.js` (including the first `downloadPhoto(page, true)` call), call `upsertPending('.pending-deletion.json', result)` for each non-null result only when `deleteAfterDownload` is true; verify manually that a run with the switch interrupted with Ctrl+C leaves the downloaded items in `.pending-deletion.json` and a run without the switch creates no such file
- [x] 3.3 Add `.pending-deletion.json` and `deleted.log` to `.gitignore`; verify `git status` does not show them after a run

## 4. Deletion log and trashed start link

- [x] 4.1 Add `appendDeletionLog(file, entry)` (JSON Lines, append-only, adds `deletedAt`) and `isTrashed(file, url)` to `deletion.js`; verify unit tests for appending multiple entries, lookup hit/miss, and missing log file
- [x] 4.2 In `getProgress`, stop with an explanatory error when `isTrashed('deleted.log', clean(lastDone))` is true (start photo moved to trash, set `.lastdone` to the oldest photo still in the library); verify by writing a log entry for the current `.lastdone` URL and checking the tool exits before opening the browser with that message

## 5. Trash and deletion phase

- [x] 5.1 Implement `moveToTrash(page, url)` in `index.js`: `page.goto(url)`, wait for the viewer, press `#`, click the "Move to trash" confirm button, and confirm success by the dialog closing and the URL changing (bounded by `timeoutValue`); throw on any failure. Verify manually on a test account that one item ends up in the Google Photos trash and a bogus URL throws without trashing anything
- [x] 5.2 Implement the deletion phase, called only after "Reached the latest photo" and before `browser.close()` when `deleteAfterDownload` is true: for each registry entry re-check the local file with `verifyDownload(localPath, size)`, call `moveToTrash`, then `appendDeletionLog` and `removePending`; on failure warn and keep the entry; print a trashed/skipped/failed summary. Verify manually on a test account: a regular run trashes all items, logs them in `deleted.log` and empties the registry; an entry whose local file was deleted beforehand is skipped and stays pending
- [x] 5.3 Verify that an abnormal end (Ctrl+C or a forced error during the download loop) never runs the deletion phase: Google Photos trash unchanged, registry intact

## 6. Documentation

- [x] 6.1 Document `--delete-after-download` in `README.md`: what it does (move to trash only, at the end of a regular run), the verification rule, `.pending-deletion.json` and `deleted.log`, retrying of pending items, how to restore from trash, and the need to update `.lastdone` after a deletion run; verify the documented commands match `parseArgs`

## 7. Integration check

- [x] 7.1 End-to-end on a test account with a few photos and a video: run with `--delete-after-download` to completion, confirm every trashed item has a local file of equal size and a `deleted.log` entry, confirm the next run stops with the `.lastdone` message, then update `.lastdone` and confirm a run without the switch works normally

## Implementation notes

There is no logged-in Google session or Playwright browser in the implementation environment, so browser-driven checks cannot be run there (dependencies were installed with `npm ci --ignore-scripts` for start-up checks). Tasks whose verification needed a real browser or Google account were implemented and committed first, and checked only after the user verified them manually:

- 1.2 — verified manually by the user on 2026-12-04: `node index.js --headless=false` opens a visible browser.
- 2.2 — verified manually by the user on 2026-12-04: a real run downloaded 6 photos into `download/2025/4/` and `download/2025/5/` with no warnings.
- 3.2 — verified manually by the user on 2026-12-04: a run without the switch created no `.pending-deletion.json`; a run with the switch interrupted with Ctrl+C left 10 entries in `.pending-deletion.json` (one per URL, start photo included, all local files present with the recorded size).
- 5.1 — verified 2026-12-04 after the fix: the first live run matched the viewer toolbar's trash button behind the dialog and trashed nothing; with the lookup scoped to the dialog, 3 test photos were moved to the trash (user confirmed them in the Google Photos trash), and a bogus URL failed with "the trash confirmation dialog did not open" in about 30 s without trashing anything.
- 5.2 — verified 2026-12-04: summary "3 moved to trash, 1 skipped, 1 failed"; the 3 trashed items are in `deleted.log` with local files of the recorded size, and were removed from the registry; the entry with a missing local file was skipped and the bogus-URL entry failed, and both stayed pending.
- 5.3 — verified manually by the user on 2026-12-04 (Ctrl+C case): after interrupting a run with the switch, the Google Photos trash was unchanged, no `deleted.log` was created and the registry stayed intact.
- 7.1 — verified 2026-12-04: full runs with the switch trashed 3 photos, and then a photo plus a video (`.mp4`, ~10 MB). Every trashed item has a local file of equal size and a `deleted.log` entry, and the user confirmed all of them in the Google Photos trash. The next run stopped with the `.lastdone` message before opening the browser. After `.lastdone` was updated, a run without the switch downloaded normally, created no `.pending-deletion.json` and left `deleted.log` unchanged.
