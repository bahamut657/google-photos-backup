# Proposal

## Why

Today, once the tool has finished backing up a library, the user has to open Google Photos and manually remove every photo/video that was copied. This is slow and error-prone, and it is the step most likely to cause data loss (removing something that was never saved locally). The tool already knows exactly which items it saved, so it should be able to remove them itself — but only when the local copy is provably safe.

## What Changes

- Add a new opt-in command-line switch `--delete-after-download`. Without it, behaviour is unchanged.
- When the switch is set, every item whose download is **verified** (final file exists in `download/`, size > 0, size equal to the temporary downloaded file) is recorded in a persistent **pending-deletion registry** on disk. Items whose download fails or cannot be verified are never recorded and never deleted.
- Deletion happens **in bulk at the end of a regular run** (i.e. only when the download loop reaches the latest photo). Each pending item is moved to the Google Photos **Trash** ("Move to trash"); items are never permanently deleted, so they stay recoverable for Google's trash retention period.
- If a run ends abnormally (error, Ctrl+C, timeout), no deletion happens; pending items stay in the registry and are trashed by the next regular run that uses the switch.
- Immediately before trashing an item, the tool re-checks that its local file still exists with the recorded size; if not, the item is not trashed.
- Every trashed item is appended to a local **deletion log** (Google Photos URL, local path, size, timestamp) for audit and recovery.
- Because the last downloaded photo (saved in `.lastdone`) gets trashed too, the next run detects that its start link refers to a trashed item and stops with a clear message asking the user to set a new start link.
- Command-line parsing is extended so that `--headless=false` and `--delete-after-download` can be combined in any order (today only `process.argv[2]` is inspected).

## Capabilities

### New Capabilities
- `post-download-deletion`: opt-in removal (move to trash) from Google Photos of items that were downloaded and verified locally, including the verification rules, the persistent pending-deletion registry, the end-of-run bulk deletion, the deletion log, and the handling of a start link that has been trashed.

### Modified Capabilities
<!-- None: there are no existing specs under openspec/specs/. The download flow itself keeps its current behaviour when the switch is not set. -->

## Impact

- `index.js`: argument parsing, `downloadPhoto` (return the verified result instead of only logging), main loop (record pending items, run the deletion phase after "Reached the latest photo"), `getProgress` (detect a trashed start link), new trash/registry/log helpers.
- New local state files in the project root: pending-deletion registry and deletion log; both added to `.gitignore`.
- `README.md`: document the switch, its safety guarantees, and the need to update `.lastdone` after a deletion run.
- Depends on the Google Photos web UI (keyboard shortcut / "Move to trash" confirmation dialog), which is not a stable API and may change.
- No new npm dependencies.
