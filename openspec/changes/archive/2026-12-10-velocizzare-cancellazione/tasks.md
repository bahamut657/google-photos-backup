# Tasks

## 1. Pure helpers in deletion.js

- [x] 1.1 Add a helper in `deletion.js` that splits registry entries into those that pass the local re-check and those that do not, given a check function; verify with `test/deletion.test.js` covering all-pass, all-fail, mixed, and an empty registry (`npm test` passes, including `test/mediaDate.test.js`)
- [x] 1.2 Add a helper that compares the set of selected photo ids with the set of registry ids that pass the re-check and returns the ids to deselect and the ids to select; it returns "match" only when both sets are equal. Verify with unit tests for equal sets, equal counts with different ids (must not match), a selection with extra ids, a selection missing ids, unreadable ids (must not match), and an empty registry
- [x] 1.3 Add a helper that asserts a tile's photo id matches a registry URL id before it is selected; verify with unit tests for a match, a mismatch, and a malformed link

## 2. Grid selection in index.js

- [x] 2.1 Add a function that selects the registry range in the grid: a plain click on the first registry tile, then Shift+click on the last (registry in download order, oldest first), scrolling as needed; it throws if a registry tile cannot be found
- [x] 2.2 Add a function that reads the ids of all selected tiles across the whole grid, scrolling in chunks so that off-screen selected tiles are read too; unreadable tiles are reported, not ignored
- [x] 2.3 Add a correction step that uses the helper from 1.2: checkbox click to deselect selected tiles not in the registry, checkbox click to select registry tiles not selected, then read the ids again; the trash action is allowed only on "match"
- [x] 2.4 Add a per-tile selection strategy used when the range strategy cannot reach "match": clear the selection and checkbox click each registry tile by its `/photo/<id>` link, with the id check from 1.3; it returns the ids it selected and throws before any confirmation if a tile cannot be found or does not match
- [x] 2.5 Add a function that presses the trash shortcut once with the selection present, waits for the confirmation dialog, clicks the confirm button (same label matching as `moveToTrash`) and waits for the dialog to close and the selection to clear; any other dialog is closed with Escape and the attempt fails
- [x] 2.6 Add a verification for a block whose confirm click succeeded but whose outcome is unclear: read the trash page and count as trashed only the registry items whose ids are in it (the trash tiles expose the id in their markup)
  - Note: checked live on the final code. An error was injected after the confirm click in a test copy; the five registry items were found on the trash page and logged, with no per-item failure (222 s).

## 3. Deletion phase

- [x] 3.1 In `runDeletionPhase`, run the local re-check for every entry first; entries that fail stay in the registry with the existing warning and are never selected
- [x] 3.2 Build the selection: range strategy (2.1 to 2.3) first; if the range does not reach "match", per-tile strategy (2.4); if neither reaches "match", no trash action is performed and all items go to 3.4. A registry tile that cannot be found, or a tile whose id cannot be read, skips the per-tile strategy: the whole block goes straight to 3.4 (as the spec scenario "Ids cannot be read")
- [x] 3.3 Run the trash action (2.5) only after "match"; on success log each confirmed item to `deleted.log` first and then remove it from the registry, as `runDeletionPhase` does today
- [x] 3.4 For items not confirmed after the block (no match, selection failure before confirm, or failure after confirm that 2.6 does not count as trashed), run the existing per-item `moveToTrash` and keep the current warnings and retry behaviour
- [x] 3.5 Keep the summary lines (`moved to trash`, `skipped`, `failed`) accurate for the block and the fallback

## 4. Documentation

- [x] 4.1 Update the README section on removing downloaded items: the bulk trash uses a grid selection of verified items, checked by photo id before trashing, and a failed block falls back to one item at a time

## 5. Verification

- [x] 5.1 `npm test` passes with the new unit tests
- [x] 5.2 Manual check against the live Google Photos UI with a small registry (3 to 5 verified items, non-contiguous in the grid, with at least one unverified photo between two of them): only the registry items are trashed, the photos between them are untouched, and `deleted.log` lists exactly the trashed items
  - Note: checked live on the final code with a non-contiguous set of three items and two unregistered photos between them (641 s).
- [x] 5.3 Manual check of the id check: with a deliberately wrong registry entry in a local test copy, confirm that no trash action is performed and the item goes to the fallback
  - Note: checked live on the final code with a reassigned set (321 s).
- [x] 5.4 Manual check of the fallback: force a failure of the block (for example by changing the confirm label in a local test copy) and confirm that the remaining items are trashed one at a time and nothing is lost from the registry
  - Note: checked live on the final code with a reassigned set (163 s).

## Workflow follow-up

- Run `/opsx:apply` to implement after this change is reviewed
- Archive the change with `/opsx:archive` after implementation and verification

## 6. Stop point

- [x] 6.1 Read the latest photo from the top of the photo grid (`getLatestPhoto`) instead of the keyboard, and stop the run before any download when the newest tile cannot be read. Checked in the live runs of 5.2 to 5.4, where each run printed the expected latest photo
