# Proposal

## Why

Today the `--delete-after-download` switch moves each pending item to the Google Photos trash one at a time: open the item page, press `#`, confirm the dialog, wait for the viewer to move away. On a library of thousands of photos this takes a long time. While the deletion phase runs, a phone that is short of space can upload new photos, which fills the space again and makes the cleanup pointless.

Google Photos already supports multi-selection in its grid (select the last item, Shift+click the first, press remove). Trashing the whole pending set in one selection and one confirmation should be much faster. The selection must still never include a photo that is not verified locally, because the grid range between two items can contain photos that were never downloaded. Range selection is therefore allowed only when the selected set is checked, by photo id, against the registry before anything is trashed.

## What Changes

- The bulk deletion phase at the end of a regular run trashes the pending items in **one multi-selection in the Google Photos grid** (one trash action and one confirmation for the whole block), instead of one item page per photo.
- The selection is built first as a **Shift+click range** between the first and the last registry item (the registry is in download order, oldest first). The ids of every selected tile are then compared with the registry: photos in the range that are not in the registry are deselected with checkbox click, and registry items outside the range or missing from it are selected with checkbox click.
- **The trash action is allowed only when the selected set equals the registry set, by photo id.** Equal counts are not enough: two different sets can have the same size. If the ids of a selected tile cannot be read, the whole block goes to the per-item fallback. If the sets cannot be made equal by corrections, the selection is cleared and each registry item is selected individually with a checkbox click instead; if that also cannot be verified, the whole block goes to the per-item fallback.
- The local re-check (file exists, recorded size matches) still runs for every item before it is selected. Items that fail the check are never selected and stay in the registry.
- Timing is unchanged: the deletion phase still runs once, at the end of a regular run, after the download loop reaches the latest photo. No deletion happens on an abnormal end of run.
- The latest photo, which marks the end of the download loop, is read from the top of the photo grid (the newest tile) instead of with the keyboard. The download itself is unchanged. If the newest photo cannot be read, the run stops before downloading.
- If the block trash fails part-way (unexpected dialog, timeout, an item cannot be selected), the tool falls back to the current one-item-at-a-time trash for the items that are not yet confirmed as trashed. An unclear outcome after the confirm is checked on the trash page by photo id: only the items whose ids are found there count as trashed. Items already confirmed are logged and removed from the registry; anything still unconfirmed stays in the registry for the next run.
- **BREAKING** (for the operator, not the data): the Google Photos UI automation changes from per-item-page navigation to grid multi-selection. The per-item path remains only as a fallback.

## Capabilities

### New Capabilities
<!-- None -->

### Modified Capabilities
- `post-download-deletion`: the requirements about bulk deletion at the end of a regular run and about failed trash attempts change; a new requirement makes the multi-selection match the registry by photo id before trashing.

## Impact

- `index.js`: `runDeletionPhase` builds the block from the registry after the local re-check; new grid helpers for the range selection, the id comparison and corrections, and the per-tile selection fallback; the block trash replaces the per-item part of `moveToTrash` for the block; the existing `moveToTrash` is kept as the fallback path.
- `deletion.js`: pure helpers to split the registry into "to select" and "skipped", and to compare a selected id set with the registry id set; no change to the registry file format or the deletion log format.
- `test/deletion.test.js`: unit tests for the split and for the id comparison.
- `README.md`: the deletion section describes the grid multi-selection, the id check and the fallback.
- Depends on the Google Photos web UI (grid range selection, tile links, trash shortcut and confirmation dialog). It is not a stable API; if the selection cannot be reproduced, the tool falls back to the current per-item trash, so no item is lost but the speed-up is not reached.
- No new npm dependencies.
