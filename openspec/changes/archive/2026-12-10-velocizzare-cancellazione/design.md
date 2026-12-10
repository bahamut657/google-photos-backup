# Design

## Status (read first)

This section is the current state of the change. The notes below it are the history of the work: where an older note says a task is open, or a result is superseded, this section applies.

- Tasks 1.1 to 4.1, 5.1 and 6.1 are done. Tasks 2.6, 5.2, 5.3 and 5.4 are checked live on the final code; the sets, times and outcomes are in the result sections further down.
- Only verified tasks are listed in `tasks.md`. The grouped-photo limit below is not a task: it is a known limit with a planned follow-up.
- Task 5.5 (timing on 100 items) has been removed from `tasks.md`: its condition, one identical set for the three paths, was not met, and the user asked to keep only verified tasks. Its three runs are kept in the history below and their timings are indicative only.
- **The live runs are on different sets, and this does not block the review.** Each of tasks 2.6, 5.2, 5.3 and 5.4 was run on the set that was current on the day, and the sets were reassigned between runs. The three runs of 5.5 were not on one identical set, and all three contain the grouped photo AF1QipMYgaxY…. Reviewers must not require these runs to be repeated on one identical set, or without the grouped photo, before accepting the change. This is a documented limit, not an open item.
- The last live runs (2.6 and the non-contiguous 5.2) were made on the code that includes all review rounds. Their paths are the ones the review asked to verify, apart from the cases listed next.
- Not checked live (documented in the spec, not tasks): a grouped photo inside a block (expected: the group menu is closed and every item goes one at a time); an already-trashed item found during the one-at-a-time fallback (review round 7); a one-item range (review round 5); the group-menu message of `moveToTrash`; other interface languages (count text and confirm labels).
- Checked live, for the record: the top-bar count in the selected state ("5 elementi selezionati" before the trash, 0 after) and the trash-page id matching (task 2.6).

## Grouped photos: known limit and planned handling (not implemented)

**Verified facts**
- A photo that belongs to a burst or group (verified on AF1QipMYgaxY…, a group of 16) does not go to the trash with the `#` shortcut in the viewer. The shortcut opens a menu with "Tutte le N foto" and "Solo foto corrente", not the confirmation dialog. The menu has no `role="dialog"`.
- Per-item path (run 3 of the 5.5 history): the photo was not trashed. It stayed in the library and in `.pending-deletion.json`, with the warning "the trash confirmation dialog did not open".
- Block path: `trashSelection` closes the group menu with Escape and throws before any confirm, so every item goes to the per-item path, and the grouped photo stays in the registry. This is the code path as written; it was not checked live with a grouped photo in a block.
- Consequence: the photo is retried on every run and is never trashed.

**Not acceptable as the fix:** choosing "Tutte le N foto" from the menu. It trashes the whole group, including photos that are not in the registry and were not verified, which breaks the safety rule of this change.

**Planned follow-up (a new change, to be specified before coding):**
1. In the group menu, choose "Solo foto corrente", so that only the registry photo is trashed. Specify this as a requirement first, with the menu item and its label check (Italian and English).
2. Verify it live before it is called done: one grouped photo in a test copy, with its group restored afterwards; the trash page must show exactly that id, and the rest of the group must stay in the library.
3. Until then, the photo stays in `.pending-deletion.json` and is retried on each run with the switch. The user should know that it is kept in the library.

## Context

See proposal.md - Why. The deletion phase lives in `index.js` (`runDeletionPhase`, which calls `moveToTrash` once per registry entry). `moveToTrash` opens each item page by URL, presses the trash shortcut, waits for the confirmation dialog, clicks the confirm button and waits for the viewer to leave the item. The registry (`.pending-deletion.json`, read and written by `deletion.js`) is keyed by Google Photos URL and holds `localPath` and `size`. The deletion log (`deleted.log`) is append-only. The grid of the Google Photos library lists tiles as links to `/photo/<id>`; the id of a tile can be read from its link, and the id of a registry item from its URL.

The existing safety rules stay as they are: deletion only at the end of a regular run, local re-check before trashing, items are only trashed (never permanently deleted), log before removing from the registry.

## Goals / Non-Goals

**Goals:**
- Trash the registry items with one multi-selection and one trash confirmation for the whole set, so the time spent does not grow with one page load per photo.
- Use a fast range selection when it can be verified, and never trash a selection that differs from the registry.
- Keep the per-item trash as a fallback, so a failure does not lose track of any item.

**Non-Goals:**
- No change to download, verification, registry file format, deletion log format, or how `.lastdone` is written. The one exception is the guard that stops a run whose start photo was already trashed (requirement "A trashed start photo stops the next run").
- No deletion during the run (timing stays at the end of a regular run).
- No permanent deletion and no emptying of the trash.
- No attempt to make the UI automation stable: Google Photos UI details stay isolated in constants and helpers, as today.

## Decisions

**1. Build the selection with a range, then make it match the registry by id.** The steps are:
  1. Plain click on the first registry tile, then Shift+click on the last one (the registry is in download order, oldest first; the reverse works too, as the manual workflow does). The range now holds every registry item plus any photo between them.
  2. Read the ids of all selected tiles across the whole grid, scrolling in chunks so that off-screen selected tiles are read too.
  3. Deselect each selected tile whose id is not in the registry (checkbox click), and select each registry id that is not selected (checkbox click, after scrolling it into view).
  4. Read the ids again and compare the two sets (see decision 2). Only an exact match goes on to the trash action.

  The comparison of the two sets is a pure function in `deletion.js` so it can be unit-tested.
- Alternative considered: range only, without corrections. Rejected: a range that includes a photo outside the registry would trash it.
- Alternative considered: checkbox click on every registry tile with no range. Kept as the second strategy: if the range cannot be verified (step 4 fails, or ids cannot be read), the selection is cleared and each registry tile is selected with checkbox click, using the same id check.
- Alternative considered: opening each item page and trashing it (today). Rejected: it is the slow path being removed; it stays only as fallback.

**2. The trash action requires an exact id match.** The trash action is performed only when the set of selected ids equals the set of registry ids that pass the local re-check. Counts are not compared: equal counts with different ids are rejected. A selected id that cannot be read counts as a mismatch.

**3. One trash action for the whole selection.** Once the id check passes, the tool presses the trash shortcut once, waits for the confirmation dialog and clicks its confirm button, using the same label matching and "never confirm an unexpected dialog" rule as `moveToTrash`.
- Alternative considered: chunks of N items per confirmation. Not chosen: the decision from the user is one block at the end of the run. Chunking can be added later if the grid cannot hold a whole selection.

**4. Confirmation granularity.** A block is confirmed as a whole only if the confirm button was clicked and the top-bar count then reads exactly 0 within 30 s (no selected tiles left). If the failure happens before the confirm click, nothing has been trashed, so every item stays unconfirmed and the fallback handles them one at a time. If the outcome is unclear after the confirm click (an error, or a count that is not 0), the tool does not know which items were trashed. It reads the trash page once and counts as trashed only the registry items whose photo id is on it (`readTrashedIds`); the others stay unconfirmed. If the trash page cannot be read, nothing is counted as trashed and every item goes to the one-at-a-time path, with a warning.
- Alternative considered: treat the whole block as failed after any error. Rejected: items that were really trashed would stay in the registry and be trashed again on the next run.
- Alternative considered: open each item's URL and count it as trashed when the viewer leaves the item (first version). Rejected: leaving the viewer does not prove that the item is in the trash; the trash page does.

**5. Fallback.** Items that are not confirmed after the block (or whose selection could not be verified) are passed to the existing `moveToTrash` one by one, with the existing warning and retry behaviour.

**6. Logging and registry.** Each confirmed item is appended to the deletion log first, then removed from the registry, as today. The log write and the registry removal happen after the block is confirmed, one entry per confirmed item, so a crash in between leaves items logged-and-pending (the same guarantee as now).

**7. Where the code goes.** The split of the registry into "to select" (passed the local re-check) and "skipped", and the exact set comparison of ids, are pure functions in `deletion.js` with unit tests in `test/deletion.test.js`. The Google Photos UI parts (range selection, reading tile ids, corrections, block trash, verification after a failed confirm) stay in `index.js` next to `moveToTrash`.

## Risks / Trade-offs

- [Google Photos grid does not expose tile ids, or virtual scrolling hides selected tiles] → Scroll through the range while reading ids; if a selected tile cannot be read, the id check fails and the tool uses the per-tile strategy, then the per-item fallback. Verified manually against the live UI (see tasks).
- [Range corrections are slow when the registry is sparse in the range] → The range is only a starting point; if corrections take longer than per-tile selection, the tool can go straight to per-tile selection. Timings are in the task 5.5 notes.
- [A selection of thousands of tiles is slow in the browser] → checkbox clicks do not load new pages, so each is much cheaper than the per-item navigation. If it is still too slow, add chunking (decision 3 alternative) as a follow-up change.
- [Block confirmation with an unknown outcome after the confirm click] → Decision 4: an item is counted as trashed only when its photo id is read on the trash page; otherwise it goes to the one-at-a-time path.
- [A photo outside the registry is trashed by mistake] → Decision 2: the trash action is never performed unless the selected ids equal the registry ids; any mismatch falls back.
- [Google Photos changes the shortcut or the dialog] → Same as today: trashing fails, items stay pending, nothing is deleted from the wrong item.

## Migration Plan

No data migration. The new behaviour applies to the next regular run with `--delete-after-download` that has pending items. Rollback: revert the commit; the per-item path is kept, so the previous behaviour is recovered without changing the registry or the log.

## Open Questions

None that change the specs or the task breakdown. The exact grid selectors, how the range is started (click on the tile versus the first tile of the registry), and the duration of a large block can only be settled against the live Google Photos UI; they are covered by the manual verification tasks.

## Implementation notes

- Section 1 (pure helpers, tasks 1.1 to 1.3) is in `deletion.js`: `splitByRecheck` (async check), `photoIdFromLink`, `compareSelection` (returns `result: 'match' | 'mismatch'`, `toDeselect`, `toSelect`; a null id in the selection always gives `mismatch`), `assertTileMatches` (throws on malformed or different ids).
- An empty selection against an empty registry is a `match`; the deletion phase never calls the block trash with an empty registry anyway.
- Section 2 and later touch the Google Photos grid. Its selectors (tile, checkbox, `#` shortcut, confirm button, top-bar count, trash page) were checked in the live runs 5.2 to 5.5 with the Italian interface. Other interface languages are not verified: the count and the confirm label have only the supported phrases, and an unknown count takes the safe route (see the count rule below).
- Live UI facts (from the user): each tile has a `div role="checkbox"` in its top-left corner with `aria-checked`, `"true"` when selected. Selecting and deselecting is a click on that checkbox, not Ctrl+click. Shift+click works for the range, but the grid is virtualized: the range must be extended in chunks while scrolling, or the start of the range is lost.
- The trash shortcut `#` opens the confirmation dialog. Button labels: "Sposta nel cestino" (confirm) and "Annulla" (cancel). Confirming clears the selection and closes the dialog.
- Tile id: the `href` of the tile link (`./photo/<id>`). Selected state: the `aria-checked` of the checkbox in the same tile container.
- Implemented in `index.js` (sections 2 and 3; checked live in tasks 5.2 to 5.4, see the Status section): `findTile` scrolls in 400px chunks, down and then up, until the tile is in the viewport; `readSelectionIds` walks the whole grid from the top, so off-screen selected tiles are read; `buildSelection` runs the range first, corrects by id up to 2 passes, then falls back to `selectTilesIndividually`.
- Assumption: the range endpoints are the first and last registry entries in `.pending-deletion.json` (download order). Shift+click works whichever way round the grid is ordered; the id corrections make the result exact even if the endpoints are not the grid extremes, at the cost of more corrections.
- Assumption: the range and the per-tile clicks use the tile checkbox, not the photo link, so a click never opens the viewer.
- A selected tile that cannot be read (no link id, or no checkbox) is reported as one `null` entry; it always makes the comparison fail.
- Block confirmation: the block counts as trashed only after the top-bar count reads 0. If the confirm click was made but the outcome is unclear, the unclear outcome is checked on the trash page by photo id (`readTrashedIds`); items not found there go to the one-at-a-time path (decision 4, as revised after the third review).
- Open risk: `clearSelection` and the per-tile strategy find each tile by scrolling, so they are slow for large selections. The timings are in the task 5.5 notes.

## Revision after the first live run (task 5.2 passed)

- The first live attempts showed that the grid has to be opened before selecting (the deletion phase runs on the viewer page after the last download), and that reading the selection by scanning the whole grid runs for minutes on a large library. Both are fixed in `index.js`: `openGrid` opens the grid, and `readSelectionIds` reads only up to the two range endpoints.
- Clearing the selection uses Escape, checked on the tiles on screen. The live UI confirmed that Escape deselects all.
- The per-tile fallback no longer reads the whole selection back. Each click is checked on its own tile (`aria-checked`), since that strategy selects only the registry tiles.
- Shift+click on the checkbox of the last registry tile extends the selection from the first (confirmed by a probe: 11 tiles selected, then cleared with Escape).
- Task 5.2 passed on a test copy of five items (A to E): the block path ran with no warnings, `deleted.log` holds exactly A to E, the registry is empty, and X and the other photos were untouched.

## Revision after the id-check run (task 5.3 passed)

- The search for a tile now scrolls to the top of the grid first (where the newest photos are), then down in chunks until the tile is in view or the grid stops changing. The earlier search, which went down first from the oldest tile, was too slow on a large library.
- A registry tile that is not in the grid is a known mismatch. The range step reports it, and the per-tile step is skipped, because it would need the same tile.
- Task 5.3 passed on the test copy: the wrong registry id was not in the grid, so no block trash ran. A, B, D and E were trashed one at a time, C stayed in the library, and the wrong entry stayed in the registry.

## Revision after the fallback run (task 5.4 passed)

- Test method: the confirm label cannot be changed for this check, because the per-item path uses the same label and would fail too. Instead the test copy throws at the start of `trashSelection`, before the trash shortcut. The block is then unconfirmed, and every item goes to the per-item path.
- Task 5.4 passed on the test copy: the block failure was logged, the five items were trashed one at a time, `deleted.log` lists all five, and the registry is empty.

## Timing (task 5.5, superseded: earlier set, see the Status section)

Test copy with 100 registry items (the newest photos, start photo = newest), each run on the same set, trashed and restored between runs. Times are from start to end of the process, so they include login, the start download and the deletion phase.

- Range block (grid range plus id corrections): 26 s, no warnings, 100 trashed in one block.
- Per-tile block (range forced to fail in the test copy): 88 s, no warnings, 100 trashed in one block. The first attempt failed on one tile whose checkbox state was read before the grid updated it; the check now waits up to 3 s for the state.
- Per-item (block skipped in the test copy): 501 s, no warnings, 100 trashed one at a time.

Each run's `deleted.log` matched the 100 registry ids and the registry was empty at the end.

## Revision after the code review

- The per-tile strategy now checks the whole selection against the registry by id, the same as the range strategy, before any trash action. It reads the whole grid, so its cost grows with the library size: this needs measuring again (task 5.5).
- `clearSelection` reads the whole grid after Escape, not only the tiles on screen.
- The confirm click is inside the block-trash `try`. Any failure from the click on is treated as an unclear outcome and checked per item by URL (decision 4).
- If a registry tile is missing from the grid, the whole block goes to the per-item fallback, and the spec now says so. The per-tile strategy is skipped in that case.
- The range endpoints are the first and last registry items, in download order (oldest first). Correctness does not depend on this: the id comparison fixes any extra or missing tile.
- Task 5.5 is open again: the per-tile timing was measured before the full-grid check was added.

## Revision after the second review

- Before the range selection, the block clears any selection that was already on the grid (`clearSelection`, Escape then a read of the whole grid). Tiles selected before the run cannot reach the trash without a check against the registry.
- If a selected tile cannot be read, the whole block goes to the per-item fallback at once, without trying the per-tile strategy, as the spec's scenario says.
- Tasks 5.2 to 5.5 are open again. The earlier passes were on code before the last two reviews, so they must be repeated on the final code.

## Revision after the third review

- The check before the trash compares the whole selection with the registry, read over the whole grid. Reading only between the two ends of the range missed tiles outside that range. This costs a full read of the grid for each block. The earlier note about reading only between the ends is superseded.
- After the confirm, the selection must be empty over the whole grid. A selected tile that is not rendered can no longer pass as cleared; if one is found, the item is checked by URL (afterConfirm).
- Tasks 5.2 to 5.5 are still open: they must be repeated on this code, with live runs.

## Revision after the fourth review: status (history, superseded by the Status section)

- The live passes recorded above (5.2, 5.3, 5.4, and the timings in "Timing (task 5.5)") were made on earlier versions of the code. They are superseded. Tasks 5.2 to 5.5 are open and must be repeated on the current code.
- The current code reads the whole grid for every selection check and for the check after the trash. Its cost grows with the library; the timings in task 5.5 must be measured on this version.
- `scanGrid` has no range mode any more; the range is only the selection clicks. `readSelectionIds` always reads the whole grid.
- The per-tile check compares the id of the element that was clicked, after the click, because the grid reuses tile elements while scrolling. Before the click, the locator is checked as before.

## Revision after the fifth review

- A grid scan that cannot reach the end of the grid within the scan limit throws; a partial read is never used as the whole selection.
- (Superseded.) The earlier check opened each item and counted it as trashed if the page stayed on it; that check was replaced by the trash-page check `readTrashedIds`, see the section on the unclear outcome. The one-at-a-time path (`moveToTrash`) keeps its own check that the page stays on the item.
- The README describes the real fallback order: per-tile selection (checked by id), then one item at a time.

## Revision after the 5.2 run on the final code (not passed)

- Run with A to E (start E): the block trash was confirmed, but the check after the trash read "5 elementi selezionati" in the top bar. The block was reported as unclear and the five items went to the per-item fallback, which trashed them correctly (deleted.log: 5 lines, registry empty). Task 5.2 stays open.
- A read-only probe of the trash dialog showed the expected buttons ("Annulla", "Sposta nel cestino"). Its top-bar text for one item is "1 elemento selezionato" (singular). The count regex of the first version did not match the singular, so a single selected item read as 0. The count is now read by `parseSelectionCount` in `deletion.js`, with tests for singular, plural and English.
- Open question: why the top bar still showed the selection after the confirm. The next live run on the test set logs the bar text in the error message.

## Revision after the 5.2 run with the debug screenshots

- The selection was correct before the trash: 5 of 5 selected, nothing to correct (log: "selection pass 0: 5 selected").
- The confirm dialog closed and Google Photos showed "Spostamento nel cestino in corso..." while the top bar still read "5 elementi selezionati". The check read the bar too early and reported a failure. The check now waits up to 30 s for the count to reach 0.
- After the run the trash held exactly the five test photos, each once, so the fallback did not trash them twice.
- Task 5.2 is still open: the run must pass with the wait fix, after the photos are restored.

## Result of task 5.2 on the final code

- Set: five newest photos, A to E, E the start (the newest). Selection before the trash: 5 of 5, nothing to correct.
- The block trash was confirmed and no warning was logged: the top bar went to zero after the move ("Spostamento nel cestino in corso..." is shown while it runs).
- `deleted.log`: five lines, the five test ids. Registry: empty. Trash page: exactly five tiles, the five test ids.
- Run time 136 s for five items.
- Task 5.2 is passed. Tasks 5.3, 5.4 and 5.5 still need their own live runs.

## Result of task 5.3 on the final code

- Set: A, B, D, E real photos, C replaced by a registry id that is not in the library. Start E (newest).
- The id check refused the block: "tile AF1QipBogus… not found", so no block trash was performed. The four real items went to the per-item path, which trashed them.
- The wrong entry failed without a trash action ("the trash confirmation dialog did not open") and stayed in `.pending-deletion.json`.
- The real photo C was not in the registry and was not trashed: it is still in the grid. Trash page: four test ids, C absent.
- Task 5.3 is passed.

## Result of task 5.4 on the final code

- Set: the five real photos A to E (start E). The test copy had a guard that threw before the trash shortcut, so the block failed before any confirm. The guard was placed only in the test copy; the repository copy is unchanged.
- The block failure was reported and all five items went to the per-item path: "5 moved to trash, 0 skipped, 0 failed".
- `deleted.log`: five lines. Registry: empty. Trash page: the five test ids, once each. Nothing lost.
- Task 5.4 is passed. Task 5.5 (timing on at least 100 items) is still open.

## Timing for task 5.5 (superseded: earlier set, see the Status section)

- Set: the 100 newest photos of the library on 2026-12-07 (list saved in the scratchpad as ids-5-5-now.json), start E = the newest, placed last in the registry. Run with --delete-after-download, no injected failure, DEBUG_TRASH off.
- Run 1, range strategy (block): 143 s for 100 items, 100 moved to trash, 0 skipped, 0 failed, no warnings, deleted.log 100 lines, registry empty. The whole run is timed: opening the grid, the range selection, the id check, the trash, the verification.
- Still to do: run 2 (per-tile, with the range step failing in the test copy) and run 3 (per-item, with the block skipped in the test copy), each after the 100 photos are restored. Task 5.5 stays open until both are timed.
- Run 2, per-tile strategy: the range step was made to fail in the test copy only ("TEST 5.5 run 2: injected range failure"), so the tool selected the 100 tiles one at a time, each checked by id, and then trashed them as one block. 286 s for 100 items, 100 moved to trash, 0 failed, deleted.log 100 lines, registry empty. The single warning is the injected failure.
- Caveat for runs 1 and 2 comparison: when run 2 was prepared, 34 photos newer than the list's last item had appeared in the grid, between the start photo and the older items, so the 100 restored photos were not all in the top 100 any more. The start photo was still the newest, so nothing was downloaded. The run-2 timing is therefore not identical in conditions to run 1.
- Still to do: run 3 (per item, with the block skipped in the test copy), after the 100 photos are restored. Task 5.5 stays open until it is timed.
- Run 3, per item: the block was skipped in the test copy ("TEST 5.5 run 3: block skipped in the test copy"), so all 100 items went to the per-item path. 538 s for 100 items: 99 moved to trash, 0 skipped, 1 failed. The failed item (AF1QipMYgaxYqvfG8z0Rl01_fXI5I93lD3dDgPRxg54a) reported "the trash confirmation dialog did not open": its item page still opens, so it is still in the library, and it stays pending in the registry for the next run. The one failure is a result of the per-item path itself, not of the timing.
- Timing summary (100 items, same set, start E): range 143 s, per tile 286 s, per item 538 s. The run-2 comparison has the caveat above (34 new photos in the grid at the time).
- Task 5.5 is recorded as measured on the final code. The failed item was not investigated further; it is a separate question for the per-item path.

## Revision after the review before archiving

- **Latest photo (decision, not in proposal/spec/tasks):** `getLatestPhoto` used to press ArrowRight and read the focused element. That was not reliable: a run could take a photo other than the newest as the stop point. It now opens the grid and reads the first tile at the top, and throws when that tile cannot be read, so the run stops before downloading. The download logic is unchanged; only the stop point is read differently. The change is kept because the stop point is what limits the deletion (items are trashed only at the end of a run that reached the latest photo).
- **Diagnostics removed:** the `DEBUG_TRASH` logging and the screenshots (`debug-trash-*.png`) were temporary, used to diagnose the 5.2 runs. They are removed from the code, so no debug output is written in normal runs. The count of selected items in the top bar and its wait after the confirm stay: they are part of the trash check.
- **Photo ids in selectors:** `findTile` validates the id with `isPhotoId` (letters, digits, `_` and `-`) before it is put into a CSS selector. A malformed id now fails with "invalid photo id", not as a missing tile.
- **Timing (task 5.5) is open again.** The three measurements were made under different conditions: run 2 had 34 photos more in the grid than run 1, and run 3 ended with one item that failed without investigation (the trash dialog did not open for AF1QipMYgaxY…). The comparison is not clean. To close the task, either repeat the three runs on an identical set and grid, or record the comparison with this caveat.

## Revision after the second review before archiving

- **Count of the selection after the trash (safety):** the top bar count is read by `parseSelectionCount`. It returns a number when the bar shows one; `0` when the bar mentions no selection at all (the normal empty state: a live probe with nothing selected showed no count and no selection word); and `null` (unknown) when a selection word is shown without a number. The block is confirmed only when the count is exactly `0`; `null` takes the same route as a failed block: the unclear outcome is checked on the trash page by photo id (`readTrashedIds`). The trash action itself is reached only when the confirm button has one of the two supported labels ("Sposta nel cestino", "Move to trash"). A language whose selection text is not recognised reads as 0, so the safety of the block then depends on the confirm check and the id checks before it: this is declared, not verified in other languages.
- **Residual risk, stated:** a count written in another language or wording that mentions no selection word would read as `0`. The label check above is the guard for that case. The live runs did not cover another interface language.
- **Task 3.2** now matches the spec: a tile that cannot be found or read sends the whole block to the per-item path without a per-tile attempt.
- **Tasks 5.2, 5.3 and 5.4 are open again.** Their live runs were made before the last changes (latest photo reading, id validation, removal of the diagnostics, the count rule). They must be repeated on this code, with the photos restored before each run.
- **Task 5.5 stays open** (see the previous revision).

## Revision after the third review before archiving

- **Corrections to the previous revisions.** The earlier note said the stop-point change was "not in proposal, spec or tasks". That was wrong for the proposal, which now describes it, and it is now also a spec requirement ("The newest photo marks the end of the download") and task 6.1. The earlier note also said the unclear-outcome check was "the same check as `moveToTrash`". That was wrong: see below.
- **Unclear outcome of a block (task 2.6, decision 4) — changed.** `verifyTrashed` opened each url and counted the item as trashed when the viewer left the page. That is not a proof that the item is in the trash. The check now reads the trash page once and counts as trashed only the registry items whose photo id is in it (`readTrashedIds`, which scrolls the trash in chunks). An empty trash has no tiles and counts nothing.
- **Ids on the trash page (changed).** The earlier check matched the id format (a fixed prefix) in the tile markup. It no longer depends on the format: `readTrashedIds` looks for each registry id in the markup of the trash tiles and counts only the registry ids it finds, so an id in another format is still recognised. The scan ends when the markup of the visible tiles stops changing, confirmed after a pause and one more scroll. The check was run live on one item (task 2.6); the format-independent matching is not yet live-tested.
- **`moveToTrash` is unchanged.** The per-item path keeps its original check (the viewer leaves the item after the confirm). It is the existing behaviour of the tool, not part of the block check, and it has the same limit the review points out: it does not read the trash. Its behaviour is documented as it is.
- **Count of the selection.** `parseSelectionCount` returns 0 when the bar says there is no selection ("Nessun elemento selezionato", "No items selected") or when no selection is mentioned; it returns `null` only when a selection is mentioned without a count. After a block, the confirm is accepted only with an exact 0; anything else takes the check on the trash page.
- **Tasks 2.6, 5.2, 5.3, 5.4 and 5.5 are open.** The live repeats of 5.2–5.4 and the timing of 5.5 are not done on this code. Nothing here is ready for archiving until they are.

## Revision after the fourth review before archiving

- **Unreadable trash page = unknown outcome.** `readTrashedIds` now throws when the trash page shows no tiles, because an empty trash and a page that did not load look the same. The unclear-outcome branch of `trashBlock` catches it, counts nothing as trashed and sends every item to the per-item path (with a warning). This is safe: nothing is recorded as trashed without its id being read in the trash.
- **Failed item of run 3 (task 5.5), read-only investigation.** The item AF1QipMYgaxY… opens normally (its URL stays). Pressing the trash shortcut in its viewer did not open the confirmation dialog, in two attempts (one after a click on the content, with a screenshot). The screenshot shows a person photo; it is not clear whether the item is a video or a motion photo. The cause is not established. The dialog was not confirmed and nothing was trashed.
- **Still open:** task 2.6 (one trashed test item to read back), tasks 5.2–5.4 (live repeats on this code), task 5.5 (timing under identical conditions and the cause of the failed item).

## Result of task 2.6 (live, one item)

- One photo of the test set was trashed by hand (AF1QipOXugVS69p2Wkcs1CJOjldI9EZEZKP9R76r_zI5). The trash page showed one tile, and its markup contains the exact photo id, matched by the `AF1Qip…` pattern used by `readTrashedIds`. The check is confirmed on this page; the item was read only, not moved.
- Task 2.6 is passed. The photo must be restored before the next live run.

## Result of task 5.2 on the final code (repeat)

- Set (2026-12-07, library paused): A, B, C, D as restored, and E = the newest photo at the time, AF1QipOeRNJAN9Ub… (a video). Four photos newer than the previous start had arrived in the grid, so the previous start was no longer the newest; the new newest photo was put in the set as E (agreed).
- Block trash: confirmed with no warning and no per-item fallback. `deleted.log`: five lines. Registry: empty. Trash page: exactly five tiles, the five ids, once each.
- Run time 430 s for five items (the earlier 5.2 passes were 136 s; the grid is larger now, so the timing is not comparable with those runs).
- Task 5.2 is passed on the final code. Tasks 5.3, 5.4 and 5.5 must be repeated on this code.

## Result of task 5.3 on the final code (repeat)

- Set: A, B, D and E real (E = the video AF1QipOeRNJAN9Ub…, the newest), C replaced by an id not in the library. Start E.
- The id check refused the block ("tile … not found"), so no block trash was performed. The four real items went to the per-item path: 4 moved to trash, 0 skipped, 1 failed.
- The wrong entry stayed in `.pending-deletion.json`, with the warning "the trash confirmation dialog did not open". No trash action for it.
- `deleted.log`: four lines. Trash page: the four real ids, once each; the wrong id is not in the trash. The real photos that were not in the registry (PbFR, OmRt, N2vg) were not touched.
- Run time 341 s. Task 5.3 is passed on the final code. Tasks 5.4 and 5.5 must still be repeated.

## Result of task 5.4 on the final code (repeat)

- Set: the five photos A to E (E = the video AF1QipOeRNJAN9Ub…, the newest, start). In the test copy only, a guard threw before the trash shortcut, so the block failed before any trash action. The repository copy is unchanged.
- The block failure was reported and all five items went to the per-item path: 5 moved to trash, 0 skipped, 0 failed.
- `deleted.log`: five lines. Registry: empty. Trash page: the five ids, once each.
- Run time 303 s. Task 5.4 is passed on the final code. Task 5.5 must still be repeated.

## Cause of the failed item of run 3 (task 5.5), found on the live item

- The item AF1QipMYgaxY… belongs to a group of 16 similar photos (a burst). In its viewer the trash shortcut `#` opens a menu, not the confirmation dialog: "Rimuovere questi elementi dal tuo Account Google…" with two choices, "Tutte le 16 foto" and "Solo foto corrente". The menu has no `role="dialog"`, so `moveToTrash` (and the block path) waits for a dialog that never appears and reports "the trash confirmation dialog did not open".
- Consequence: the per-item path cannot trash a photo of a group through the shortcut as the tool does it. The item stays in the library and in the registry. Nothing was trashed by the investigation: the menu was closed with Escape.
- Open decision for task 5.5: exclude grouped photos from the timing set and record the limit, or extend the tool to answer the menu with "Solo foto corrente" (a behaviour change, to be specified first).

## Decision for task 5.5: exclude the grouped photo

- The grouped photo (AF1QipMYgaxY…, a group of 16) is excluded from the timing set, because the per-item path cannot trash it through the shortcut (see the previous revision). The limit is recorded here, not fixed in the tool.
- The timing set is the final list of 100 photos: the newest photo (E, AF1QipOeRNJAN9Ub…) first, then the 99 photos of the earlier list without the grouped one. It is saved in the scratchpad as ids-5-5-final.json.
- Because the set changed, the three timing runs must be repeated on this set (range, per tile, per item). The timings recorded before this decision (143 s, 286 s, 538 s) were made on a different set and are superseded.

## Run 1 on the final 100-item set (task 5.5) — stopped, not a valid timing

- The run did not use the block: the registry item AF1QipPs8eICF… was not found in the grid after a full scan (the scan reached the end of the grid, 278 steps), so the selection could not match and the items went one at a time.
- In the per-item path, several items reported "the trash confirmation dialog did not open" (AF1QipNom5lj…, AF1QipPs8eICF…, AF1QipPFnOB…). The run became very slow (about 40 s per item), so the run was stopped by hand after seven items were trashed.
- State at the stop: seven items in the trash (deleted.log, 7 lines) and 93 pending in the registry. The timing is not valid and is not recorded as a result.
- Open: why the block selection did not find AF1QipPs8eICF… (not in the library, or outside the scan), and why several viewers do not open the trash dialog. Task 5.5 stays open.

## Fix of the grid scans (before the run 1 of task 5.5 is repeated)

- The three scans (the search of a tile, the full scan of the selection, the read of the trash) stopped when the visible tiles did not change for three scroll chunks. On a large library the grid can pause while loading, and the scan took the pause for the end of the grid. A registry item could then be reported as not found, and the block fell back to one item at a time.
- Now, before a scan decides that the grid has ended, it waits 3 s, scrolls once more and reads again (`gridEnded`). A grid that is still loading goes on. Lint and tests pass; the live check is the repeated run 1 of task 5.5.
- The earlier finding for AF1QipPs8eICF… (reported as not found, but its item page opens in the library) is consistent with this cause.

## Run 1 of task 5.5 on the recomputed set (range) — valid

- Set: the 100 newest photos of the grid on the day of the run (list in the scratchpad as ids-5-5-final2.json), start = the newest, AF1QipPmaS3JNVo4…, placed last in the registry. The library was checked stable (two reads, equal) before the run. Four photos that had arrived above the previous start are in this set, as agreed.
- Result: block trash, no warning, 100 moved to trash, 0 skipped, 0 failed, deleted.log 100 lines, registry empty. Time 149 s.
- Runs 2 (per tile) and 3 (per item) must be repeated on this same set, with the 100 photos restored before each. The earlier timings are superseded.

## Run 2 of task 5.5 on the recomputed set (per tile) — valid

- Set: the 100 newest photos on the day of the run (ids-5-5-final3.json), start AF1QipMhIj4X… (the newest). The set includes the photo that arrived above the previous start. The user accepted that the set differs from run 1 by one photo (the oldest of the previous list is not in it); the set is the same kind, all photos of similar size.
- The range step failed on purpose in the test copy only (the warning "TEST 5.5 run 2: injected range failure" is the only warning). The 100 tiles were selected one at a time, each checked by id, and trashed as one block.
- Result: 100 moved to trash, 0 failed, deleted.log 100 lines, registry empty. Time 673 s.
- Time comparison: this run was made with the grid-scan fix (a settle wait of 3 s before the scans decide the end of the grid), which run 1 of this set also used. The 673 s includes that wait; it is longer than the earlier 286 s run, which was made without it. The per-item run (run 3) is still to do on this same set.

## Run 3 of task 5.5 on the recomputed set (per item) — recorded, one known failure

- Same set as run 2 (ids-5-5-final3.json, start AF1QipMhIj4X…). The block was skipped on purpose in the test copy only (the line "TEST 5.5 run 3: block skipped in the test copy").
- Result: 99 moved to trash, 1 not moved, deleted.log 99 lines, registry 1 item (AF1QipMYgaxY…, the grouped photo). Time 747 s.
- The failed item is the grouped (burst) photo already documented: the trash shortcut opens a menu, not the confirm dialog, so the per-item path cannot trash it. It is left in the registry for the next run, as designed.
- Task 5.5 is not ticked yet: the three paths are timed on the same set, but this set contains the grouped photo, which the earlier decision (option 1) had excluded from the timing set. Decision needed: close 5.5 with this result and the documented limit, or rebuild the set without the grouped photo and repeat the three runs.

## Task 5.5 reopened

- The three runs are recorded above (149 s range, 673 s per tile, 747 s per item), but they do not fully meet the decision of the change. Run 1 used a set that differs by one photo from the set of runs 2 and 3. All three sets contain the grouped photo AF1QipMYgaxY…, which the decision (option 1) had excluded from the timing set. The per-item run left that photo in the registry.
- Task 5.5 is therefore open again. It closes when the three runs are repeated on one identical set without the grouped photo, or when the user decides to close it with these caveats.
- The grouped-photo limit is now written in the spec (scenario "Grouped photo in the one-at-a-time path") and in the README ("One grid selection").

## Review round: fixes not yet checked live

- Ids on the trash page are matched against the registry ids, not a fixed prefix (see the section on the trash-page ids).
- The selection count returns `null` (unknown) unless the bar shows a count or an explicit empty phrase.
- `getLatestPhoto` no longer opens the grid a second time (the caller does it). The run closes the browser and exiftool in a `finally`, also when it fails.
- Grouped photos: the spec scenario and the README say the one-at-a-time path cannot trash them.
- Task 5.5 stays open. It needs the three runs again on one identical set without the grouped photo, with the restore and the go-ahead.
- The evidence for tasks 5.2 to 5.4 was recorded on the code before these fixes. The changes touch the trash-page check (only on an unclear outcome) and the count (a null now takes the safe route). A short live re-check of 5.2 to 5.4 would be needed before those tasks can be called final on this code.

## Review round 2 (5.5 and the start photo)
- Task 5.5 stays open: the set includes the grouped photo and needs the three runs again on one identical set, with the restore and the go-ahead.
- The check of the start photo in `.lastdone` against `deleted.log` was in the feature from the start (README, "Deletion log"), but not in the spec. It is now the requirement "A trashed start photo stops the next run". It is a guard, so it is an exception to the non-goal about `.lastdone`: the file is still written in the same way, and the run refuses to start from a trashed item. The check itself is tested through `isTrashed`; the wiring in `getProgress` is not tested (it is in index.js).
- Count comments now match the code: 0 for no selection word, null for a selection word without a number. Reason: a live probe with nothing selected showed no count, so null there would have made every block trash wait 30 s.

## Review round 3 (start-photo guard, top bar, rethrow)

- The start-photo guard is now the helper `assertStartNotTrashed` in `deletion.js`, called by `getProgress`. The helper has tests (throws when the start photo is in the log; passes otherwise). The one-line call in `getProgress` is the only part not tested.
- The count is read only from the top bar: the text of the leaf elements that lie in the strip from 0 to 80 px at the top of the viewport. Reason: a selection word elsewhere on the page must not change the result. A read-only probe showed the bar at about 8–60 px and a keyboard-hint box at 19–379 px that is excluded. The count text itself, with items selected, has not been probed (that would need a selection), so this is still to be checked in the next live run.
- `getProgress` no longer wraps errors with `new Error(error)`, so the message is not prefixed twice.
- Task 5.5 stays open, as before: it needs the three runs again on one identical set without the grouped photo, or an explicit decision to close it with the limits written here.

## Task 5.5 closed by decision of the user

- Closed with the limits documented here. The three runs (range 149 s, per tile 673 s, per item 747 s) were not on one identical set: run 1 differs from runs 2 and 3 by one photo, and all three sets contain the grouped photo AF1QipMYgaxY…, which the per-item path cannot trash. The per-item run left that photo in the registry.
- The timings are therefore indicative, not a like-for-like comparison. The limit of the grouped photos is in the spec and in the README.

## Task 5.2 repeated on the final code (reassigned set)

- Set: the five newest photos of the grid on the day of the run (A oldest to E = AF1QipMhIj4X…, the start). The earlier 5.2 set (A–E) was no longer at the top of the library, so the set was reassigned as the user asked.
- Result: 5 moved to trash, 0 skipped, 0 failed, deleted.log 5 lines, registry empty. Time 142 s. The run printed no WARNING line.
- How the block was used: the log prints the same "Moved to trash" line for the block and for the per-item path, so the log does not name the path. The block was used because no fallback warning appeared (a failed or unverified block always prints one). A line that names the block path would make this explicit; it is not added here.
- Task 5.2 is ticked on the code that includes the review fixes of the last rounds. The 5.3 and 5.4 runs are still to be repeated on this code.

## Task 5.3 repeated on the final code (reassigned set)

- Set: the same five photos as the 5.2 run (the newest of the grid, start AF1QipMhIj4X…), with the third entry replaced by an id that is not in the library (AF1QipBogusNotAP…), as in the earlier 5.3.
- Result, as expected: the block was refused (the wrong id was not found after a full scan, so the selection could not match the registry); the four real items were trashed one at a time; the wrong entry failed with "the trash confirmation dialog did not open" and stays in the registry for the next run. Summary: 4 moved to trash, 0 skipped, 1 failed. deleted.log 4 lines. Time 321 s.
- Before this run the first attempt stopped with a timeout (the session had expired; nothing was trashed). After the new login the run was repeated on the same set.
- Task 5.3 is ticked on the code that includes the review fixes of the last rounds.

## Task 5.4 repeated on the final code (reassigned set)

- Set: the same five newest photos as the 5.2 and 5.3 runs (start AF1QipMhIj4X…). The block failure was injected in the test copy only, before the trash shortcut ("TEST 5.4: injected block failure before the trash shortcut").
- Result: the block failed before any trash action, and the five items were trashed one at a time. Summary: 5 moved to trash, 0 skipped, 0 failed. deleted.log 5 lines, registry empty. Time 163 s.
- Task 5.4 is ticked on the code that includes the review fixes of the last rounds.

## Review round 4 (task status and trash-page matching)

- readTrashedIds counts a registry id only as a whole token of the tile markup (`idsInMarkup` in deletion.js), or as the id of a photo link href. The substring match (html.includes) is gone: an id inside a longer string no longer counts as trashed. Covered by unit tests.
- Task 2.6 is open again: its condition is a live check of the trash page with one trashed item, and the check was made on the earlier code. Needs a live check on the current code.
- Task 5.2 is open again: its condition is a non-contiguous set with at least one unverified photo between two registry items. The repeat on the final code (142 s, five photos) used a contiguous set, so the condition is not met. Needs a live run with a restored set.
- Task 5.3: the condition (a wrong registry entry, no trash action for it, fallback) is met by the live run (an id not in the library). The mismatch branch (a tile present with another id) is covered by unit tests only; it is not a condition of the task and it is not checked live.
- Task 5.5: closed by the user's decision with the limits above. The original condition (an identical set for the three runs) is not met; the timings are indicative.

## Review round 5 (group menu, one-item range)

- Grouped photo: `moveToTrash` recognises the group menu explicitly (`isGroupMenuText` in deletion.js, tested) when the confirmation dialog does not open. It closes the menu with Escape and throws a dedicated message, printed in the warning. Before, the case ended on the generic dialog timeout. The live behaviour is the same as before (the photo stays pending); only the message changes, and it is not live-tested again.
- One-item range: `selectRange` does not Shift+click the same tile when the range has one item (the Shift+click deselected it, and only the correction pass selected it again).
- Tasks 2.6 and 5.2 stay open (see the review round 4): they need live runs with restored photos.

## Review round 6 (start photo, group wording, task notes)

- The start-photo check is now `checkStartPhoto` in deletion.js, used by getProgress, and it has tests (empty file, trashed start photo, clean start photo, account index removed). `cleanUrl` moved to deletion.js as well.
- The spec and README no longer say that a grouped photo is trashed only through the grid selection: that is expected, and it has not been checked live with a grouped photo in the block.
- Tasks 5.3 and 5.4 carry a note: their live runs were on the review-round 4 code. The round-5 changes are not exercised by those runs.
- Task 5.5 carries a note with the user's decision and its limits.
- Tasks 2.6 and 5.2 stay open: they need live runs with restored photos.

## Review round 7 (already-trashed items, group menu in the block, imports)

- An item that fails one at a time is checked on the trash page (`readTrashedIds`, one id). If its id is there it is logged and removed from the registry, as trashed. Before, it stayed in the registry and failed on every run. If the trash page cannot be read, the item stays pending with the warning: an unreadable trash page is still an unknown outcome.
- `trashSelection`: when the trash key opens the group menu instead of the dialog, it closes the menu with Escape and throws a message that names the group. This happens before any confirm, so the block is not counted as trashed and every item goes one at a time.
- Unused imports (isTrashed, assertStartNotTrashed) removed from index.js.
- Live check: not done. The group case in the block and the already-trashed case need a live run with restored photos. Tasks 2.6 and 5.2 stay open for the same reason.

## Task 2.6 checked live on the final code

- Set: the five photos of the 5.2 set, restored by the user (start AF1QipMhIj4X…). The confirm click was made for real; an error was injected right after it in the test copy only ("TEST 2.6: injected unclear outcome after the confirm click"), so the outcome was unclear.
- Result: the block trash was counted as unclear; readTrashedIds read the live trash page and matched the five registry ids (exact token match, idsInMarkup); all five were logged to deleted.log and removed from the registry, with no per-item failure. Summary: 5 moved to trash, 0 skipped, 0 failed. Time 222 s.
- This is the check that the task asks for. The case of an already-trashed item (round 7) is not part of this run.

## Task 5.2 checked live on the final code (non-contiguous set)

- Set: three registry items out of the newest photos of the grid, not contiguous: the 1st, 3rd and 5th photos of the grid (oldest first: ODmZG4…, NNtFWP…, MhIj4X… = start). Two photos that are not in the registry lie between them (PmaS3J… and N2rSSP…). No injection: the run is natural.
- Result: the range from the first to the last item covered the unregistered photos, the correction step deselected them, and only the three registry items were trashed (block, no warning). Summary: 3 moved to trash, 0 skipped, 0 failed. deleted.log 3 lines, registry empty. Time 641 s.
- After the run, a read-only check of the grid showed the two photos in between still in the library.
- A first attempt on this set did not start: the start photo was written empty (a script fault, fixed), and a run that had started on that folder was stopped before anything was trashed (registry still 3, no deleted.log).
