# post-download-deletion Specification

## Purpose

Lets the user opt in to having the tool move photos and videos it has safely backed up to the Google Photos trash, so the library no longer has to be cleaned up by hand, while guaranteeing that nothing is removed unless a verified local copy exists.

## Requirements

### Requirement: Opt-in deletion switch
The tool SHALL remove items from Google Photos only when it is started with the `--delete-after-download` command-line switch. The switch SHALL be accepted together with `--headless=false`, in any order. Without the switch, the tool SHALL neither record nor remove any item.

#### Scenario: Run without the switch
- **WHEN** the tool is run as `node index.js`
- **THEN** it downloads items exactly as before
- **AND** it does not record any item as pending deletion and does not remove any item from Google Photos

#### Scenario: Switch combined with headful mode
- **WHEN** the tool is run as `node index.js --delete-after-download --headless=false` or `node index.js --headless=false --delete-after-download`
- **THEN** the browser runs in headful mode
- **AND** deletion is enabled
### Requirement: Verified download before an item becomes deletable
With the switch set, the tool SHALL record an item as pending deletion only after its download is verified: the final file exists under `download/`, its size is greater than zero, and its size equals the size of the temporary file the browser downloaded. Items that fail to download or fail verification SHALL NOT be recorded.

#### Scenario: Verified download is recorded
- **GIVEN** the switch is set
- **WHEN** an item is downloaded and moved to its final path with a non-zero size equal to the temporary file size
- **THEN** the item is recorded as pending deletion with its Google Photos URL, its final local path and its size

#### Scenario: Download error
- **GIVEN** the switch is set
- **WHEN** the download of an item times out or fails and the tool skips it
- **THEN** the item is not recorded as pending deletion

#### Scenario: Size mismatch or empty file
- **GIVEN** the switch is set
- **WHEN** the final file is missing, empty, or its size differs from the temporary file size
- **THEN** the item is not recorded as pending deletion
- **AND** the tool prints a warning naming the item
### Requirement: Persistent pending-deletion registry
Pending items SHALL be stored in a file on disk, written as each item is recorded, so they survive the end of the process. The same Google Photos item SHALL appear in the registry at most once.

#### Scenario: Interrupted run keeps pending items
- **GIVEN** the switch is set and some items were recorded as pending deletion
- **WHEN** the run stops before reaching the latest photo (error, Ctrl+C, timeout)
- **THEN** those items remain in the registry on disk
- **AND** no item is removed from Google Photos during that run

#### Scenario: Item downloaded twice
- **WHEN** an item already in the registry is downloaded and verified again (for example the start photo, which is always re-downloaded)
- **THEN** the registry still contains a single entry for that item
### Requirement: Bulk deletion at the end of a regular run
With the switch set, after the download loop reaches the latest photo, the tool SHALL process every item in the registry, including items left by earlier runs, before exiting. The items SHALL be moved to the trash together, in a single multi-selection in the Google Photos grid followed by a single trash action and confirmation, not one item page at a time. The deletion phase SHALL NOT run when the download loop ends any other way.

#### Scenario: Regular end of run
- **GIVEN** the switch is set and the registry contains items from this run and from a previous interrupted run
- **WHEN** the download loop reaches the latest photo
- **THEN** the tool moves every registry item that passes the local re-check to the Google Photos trash, before closing the browser
- **AND** the items are trashed as one multi-selection with one trash confirmation

#### Scenario: Abnormal end of run
- **GIVEN** the switch is set
- **WHEN** the run ends because of an unhandled error or a timeout before reaching the latest photo
- **THEN** no item is moved to the trash

#### Scenario: Large registry
- **GIVEN** the switch is set and the registry contains many items that all pass the local re-check
- **WHEN** the deletion phase runs
- **THEN** the number of trash confirmations does not grow with the number of items
- **AND** the items are still moved to the trash without any item page being opened for each of them
### Requirement: Items are moved to trash, never permanently deleted
The tool SHALL remove an item only by moving it to the Google Photos trash. It SHALL NOT empty the trash or permanently delete any item.

#### Scenario: Item removed
- **WHEN** the deletion phase removes an item
- **THEN** the item is in the Google Photos trash and can be restored from there
### Requirement: Local copy re-checked before trashing
Immediately before moving an item to the trash, the tool SHALL check that the local file recorded for that item still exists and still has the recorded size. If the check fails, the item SHALL NOT be trashed and SHALL remain in the registry.

#### Scenario: Local file missing at deletion time
- **GIVEN** an item is in the registry
- **WHEN** its local file has been deleted or changed size before the deletion phase
- **THEN** the item is not moved to the trash
- **AND** the tool prints a warning naming the item and its local path
- **AND** the item stays in the registry
### Requirement: Failed trash attempts are retried later
If moving the items to the trash fails, the tool SHALL print a warning and keep every item that is not confirmed as trashed in the registry. Items confirmed as trashed SHALL be logged and removed from the registry. If the multi-selection trash fails part-way, the tool SHALL fall back to moving the remaining unconfirmed items to the trash one at a time, and SHALL continue with the remaining items after any item that cannot be trashed.

#### Scenario: Item already in the trash after a failed attempt
- **GIVEN** an item fails in the one-at-a-time path, but its id is on the trash page (an earlier unclear block trashed it)
- **WHEN** the failure is checked on the trash page
- **THEN** the item is logged to the deletion log and removed from the registry, as a trashed item
- **AND** if the trash page cannot be read, the item stays in the registry with a warning

#### Scenario: One item cannot be trashed
- **GIVEN** the registry contains three items
- **WHEN** moving the second item to the trash fails
- **THEN** the first and third items are trashed and removed from the registry
- **AND** the second item stays in the registry and is retried by the next regular run with the switch

#### Scenario: Multi-selection fails part-way
- **GIVEN** the registry contains several items that pass the local re-check
- **WHEN** the multi-selection trash fails (for example an unexpected dialog or a timeout) before every item is confirmed as trashed
- **THEN** the items confirmed as trashed are logged and removed from the registry
- **AND** each remaining item is moved to the trash one at a time, as before
- **AND** any item that still cannot be trashed stays in the registry for the next regular run with the switch

#### Scenario: Outcome unclear after the confirm
- **GIVEN** the confirm button of the multi-selection was clicked, but afterwards the top bar does not show a count of exactly 0 (an error, or a count that cannot be read)
- **WHEN** the outcome is checked
- **THEN** the trash page is read once, and only the registry items whose photo id is on it are logged and removed from the registry
- **AND** the other items are moved to the trash one at a time
- **AND** if the trash page cannot be read, no item is counted as trashed, every item goes to the one-at-a-time path, and a warning is printed

#### Scenario: Grouped photo in the block
- **GIVEN** the multi-selection contains a photo of a burst or group
- **WHEN** the trash key opens the group menu instead of the confirmation dialog
- **THEN** the menu is closed with Escape, no confirm is clicked, and the block is not counted as trashed
- **AND** every item goes to the one-at-a-time path, so the grouped photo stays in the registry (known limit, see design.md, section "Grouped photos")
- **AND** this path has not been checked live with a grouped photo in the block

#### Scenario: Grouped photo in the one-at-a-time path
- **GIVEN** a registry item is a photo of a burst or group (the trash key opens a menu for the group, not the confirmation dialog)
- **WHEN** the item is moved to the trash one at a time
- **THEN** the tool does not trash it and prints a warning that names the group menu (the trash key opens a menu for the group, not the confirmation dialog); the menu is closed with Escape
- **AND** the item stays in the registry for the next regular run with the switch
- **AND** this is a known limit: the item is not trashed by any path and stays in the registry; the planned handling is in design.md, section "Grouped photos"
### Requirement: Deletion log
For every item moved to the trash, the tool SHALL append an entry to a local deletion log containing the Google Photos URL, the local file path, the file size and the date and time of deletion. Entries SHALL never be removed by the tool.

#### Scenario: Trashed item is logged
- **WHEN** an item is moved to the trash
- **THEN** an entry with its URL, local path, size and timestamp is appended to the deletion log
### Requirement: Start link that was trashed
At start-up, if the start link in `.lastdone` refers to an item listed in the deletion log, the tool SHALL stop before downloading anything and print a message telling the user to set `.lastdone` to the oldest photo still in the library.

#### Scenario: Next run after a deletion run
- **GIVEN** a previous run trashed the item whose URL is in `.lastdone`
- **WHEN** the tool is started, with or without the switch
- **THEN** it exits without downloading or deleting anything
- **AND** it prints a message explaining that the start photo was moved to trash and that `.lastdone` must be updated
### Requirement: Multi-selection must match the registry by photo id
Before the trash action is performed, the set of photo ids of the selected tiles SHALL equal the set of photo ids of the registry items that pass the local re-check. The tool SHALL NOT trash a selection whose set differs from that set, even if the two sets have the same number of items. A range selection (Shift+click) MAY be used to build the selection, provided this check passes after its corrections.

#### Scenario: Range contains photos outside the registry
- **GIVEN** the registry contains the first and the last of a range of photos in the Google Photos grid, and some photos between them are not in the registry
- **WHEN** the range selection is made and its ids are read
- **THEN** the photos in the range that are not in the registry are deselected before the trash action
- **AND** they are not moved to the trash

#### Scenario: Registry item outside the range
- **GIVEN** a registry item that is not selected by the range
- **WHEN** the selection is compared with the registry
- **THEN** that item is selected individually before the trash action

#### Scenario: Same count, different photos
- **GIVEN** the selection has as many items as the registry, but at least one selected photo is not in the registry, and at least one registry item is not selected
- **WHEN** the selection is compared with the registry
- **THEN** the selection is corrected until the sets are equal, or the tool clears it and selects each registry item individually
- **AND** the trash action is not performed while the sets differ

#### Scenario: Ids cannot be read
- **GIVEN** the ids of some selected tiles cannot be read or a registry item cannot be found in the grid
- **WHEN** the selection is checked
- **THEN** the tool does not trash the selection
- **AND** the whole block is not trashed: every item of the block goes to the per-item fallback

#### Scenario: Item not in the registry is never trashed
- **GIVEN** a photo that was never downloaded or whose download was not verified
- **WHEN** the deletion phase runs
- **THEN** that photo is not selected and not moved to the trash
### Requirement: The newest photo marks the end of the download

The download loop SHALL stop at the newest photo of the library, read as the first tile at the top of the photo grid. The deletion phase runs only after that stop.

#### Scenario: Newest photo read from the grid
- **GIVEN** the photo grid is open
- **WHEN** the run starts the download loop
- **THEN** the newest photo is the first tile at the top of the grid
- **AND** the download loop stops when it reaches that photo

#### Scenario: Newest photo cannot be read
- **GIVEN** the first tile at the top of the grid has no photo id
- **WHEN** the run starts the download loop
- **THEN** the run stops with an error before downloading anything
### Requirement: A trashed start photo stops the next run
The next run SHALL check the start photo in `.lastdone` against the deletion log. If that photo was already moved to the trash, the run SHALL stop before downloading, with a message asking the user to set `.lastdone` to the oldest photo still in the library.

#### Scenario: Start photo already trashed
- **GIVEN** `.lastdone` holds the url of a photo that has an entry in `deleted.log`
- **WHEN** a run starts
- **THEN** the run stops before opening the download loop
- **AND** it prints the message asking to set `.lastdone` again
