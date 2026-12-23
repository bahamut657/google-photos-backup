# post-download-deletion Specification

## Purpose

Lets the user opt in to having the tool move photos and videos it has safely backed up to the Google Photos trash, so the library no longer has to be cleaned up by hand, while guaranteeing that nothing is removed unless a verified local copy exists.

## Requirements

### Requirement: Opt-in deletion switch
The tool SHALL remove items from Google Photos only when it is started with the `--delete-after-download` command-line switch. The switch SHALL be accepted together with `--headless=false`, in any order. Without the switch, the tool SHALL neither record nor remove any item.

#### Scenario: Run without the switch
- **WHEN** the tool is run as `npm start`
- **THEN** it downloads items exactly as before
- **AND** it does not record any item as pending deletion and does not remove any item from Google Photos

#### Scenario: Switch combined with headful mode
- **WHEN** the tool is run as `npm start -- --delete-after-download --headless=false` or `npm start -- --headless=false --delete-after-download`
- **THEN** the browser runs in headful mode
- **AND** deletion is enabled

### Requirement: Verified download before an item becomes deletable
With the switch set, the tool SHALL record an item as pending deletion only after its download is verified: the final file exists under `download/`, its size is greater than zero, and its size equals the size of the temporary file the browser downloaded. Items that fail to download or fail verification SHALL NOT be recorded. A photo sequence SHALL be recorded as one entry that lists its photos; the entry becomes deletable only when every photo of the sequence is verified in the same way.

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

#### Scenario: Complete sequence is recorded
- **GIVEN** the switch is set
- **WHEN** all the photos of a sequence are downloaded and verified
- **THEN** the registry holds one entry for the sequence, with the URL, local path and size of each photo, marked as complete

#### Scenario: Incomplete sequence is recorded but not deletable
- **GIVEN** the switch is set
- **WHEN** at least one photo of a sequence is not downloaded or not verified, or its list of photos could not be read in full
- **THEN** the registry holds one entry for the sequence, marked as incomplete, with the photos verified so far
- **AND** no photo of that sequence can be moved to the trash while the entry is incomplete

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
With the switch set, after the download loop reaches the latest photo, the tool SHALL process every item in the registry, including items left by earlier runs, before exiting. The single items (not sequences) SHALL be moved to the trash together, in a single multi-selection in the Google Photos grid followed by a single trash action and confirmation, not one item page at a time. Complete sequences SHALL be moved to the trash one sequence at a time, each with its own confirmation. The deletion phase SHALL NOT run when the download loop ends any other way.

#### Scenario: Regular end of run
- **GIVEN** the switch is set and the registry contains items from this run and from a previous interrupted run
- **WHEN** the download loop reaches the latest photo
- **THEN** the tool moves every single item that passes the local re-check, and every complete sequence whose photos all pass it, to the Google Photos trash, before closing the browser
- **AND** the single items are trashed as one multi-selection with one trash confirmation

#### Scenario: Abnormal end of run
- **GIVEN** the switch is set
- **WHEN** the run ends because of an unhandled error or a timeout before reaching the latest photo
- **THEN** no item is moved to the trash

#### Scenario: Large registry
- **GIVEN** the switch is set and the registry contains many single items that all pass the local re-check
- **WHEN** the deletion phase runs
- **THEN** the number of trash confirmations does not grow with the number of single items
- **AND** the items are still moved to the trash without any item page being opened for each of them

#### Scenario: Registry with single items and sequences
- **GIVEN** the registry contains 50 single items and 2 complete sequences, all passing the local re-check
- **WHEN** the deletion phase runs without failures
- **THEN** the 50 single items are trashed with one confirmation
- **AND** each sequence is trashed with its own confirmation

### Requirement: Items are moved to trash, never permanently deleted
The tool SHALL remove an item only by moving it to the Google Photos trash. It SHALL NOT empty the trash or permanently delete any item.

#### Scenario: Item removed
- **WHEN** the deletion phase removes an item
- **THEN** the item is in the Google Photos trash and can be restored from there

### Requirement: Local copy re-checked before trashing
Immediately before moving an item to the trash, the tool SHALL check that the local file recorded for that item still exists and still has the recorded size. If the check fails, the item SHALL NOT be trashed and SHALL remain in the registry. For a sequence, the check SHALL cover every photo, and one failed photo SHALL block the whole sequence.

#### Scenario: Local file missing at deletion time
- **GIVEN** an item is in the registry
- **WHEN** its local file has been deleted or changed size before the deletion phase
- **THEN** the item is not moved to the trash
- **AND** the tool prints a warning naming the item and its local path
- **AND** the item stays in the registry

#### Scenario: Local file of one sequence photo missing
- **GIVEN** a complete sequence of 5 photos is in the registry
- **WHEN** the local file of one of them has been deleted or changed size before the deletion phase
- **THEN** no photo of the sequence is moved to the trash
- **AND** the tool prints a warning naming the sequence and the local path
- **AND** the sequence stays in the registry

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
- **GIVEN** the multi-selection contains a photo of a burst or group that was not recognized as such
- **WHEN** the trash key opens the group menu instead of the confirmation dialog
- **THEN** the menu is closed with Escape, no confirm is clicked, and the block is not counted as trashed
- **AND** every item goes to the one-at-a-time path

#### Scenario: Grouped photo in the one-at-a-time path
- **GIVEN** a registry entry recorded as a single item is in fact a photo of a burst or group
- **WHEN** the item is moved to the trash one at a time and the trash key opens the group menu
- **THEN** the menu is closed with Escape and nothing is trashed
- **AND** the item stays in the registry, with a warning saying that the sequence must be downloaded again to become deletable

#### Scenario: One sequence cannot be trashed
- **GIVEN** the registry contains two complete sequences
- **WHEN** moving the first one to the trash fails
- **THEN** the first stays in the registry and is retried by the next regular run with the switch
- **AND** the second is still processed

#### Scenario: Sequence outcome unclear after the confirm
- **GIVEN** the trash of a sequence was confirmed but its outcome is unclear
- **WHEN** the trash page is checked
- **THEN** the sequence counts as trashed only if all its photo ids are found there
- **AND** otherwise the entry stays in the registry with a warning

### Requirement: Deletion log
For every item moved to the trash, including every photo of a sequence, the tool SHALL append an entry to a local deletion log containing the Google Photos URL, the local file path, the file size and the date and time of deletion. Entries SHALL never be removed by the tool.

#### Scenario: Trashed item is logged
- **WHEN** an item is moved to the trash
- **THEN** an entry with its URL, local path, size and timestamp is appended to the deletion log

#### Scenario: Trashed sequence is logged
- **WHEN** a sequence of 5 photos is moved to the trash
- **THEN** 5 entries are appended to the deletion log, one per photo, each with its own URL, local path, size and timestamp and with the URL that identifies the sequence

### Requirement: Start link that was trashed
At start-up, if the start link in `.lastdone` refers to an item listed in the deletion log, the tool SHALL stop before downloading anything and print a message telling the user to set `.lastdone` to the oldest photo still in the library.

#### Scenario: Next run after a deletion run
- **GIVEN** a previous run trashed the item whose URL is in `.lastdone`
- **WHEN** the tool is started, with or without the switch
- **THEN** it exits without downloading or deleting anything
- **AND** it prints a message explaining that the start photo was moved to trash and that `.lastdone` must be updated

### Requirement: Multi-selection must match the registry by photo id
Before the trash action is performed, the set of photo ids of the selected tiles SHALL equal the set of photo ids of the single registry items that pass the local re-check and are not marked as a sequence in the grid. The tool SHALL NOT trash a selection whose set differs from that set, even if the two sets have the same number of items. A range selection (Shift+click) MAY be used to build the selection, provided this check passes after its corrections.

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

#### Scenario: Sequence cover inside the range
- **GIVEN** the cover of a sequence lies between the first and the last selected item
- **WHEN** the selection is compared with the registry
- **THEN** the cover is deselected before the trash action, whether or not the sequence is in the registry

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

### Requirement: Sequences are trashed all or nothing
The tool SHALL move a sequence to the trash only as a whole, and only when, immediately before the action, the photo ids shown by Google Photos equal the ids of the verified photos in the registry and the number of photos offered by the trash menu equals their count. Otherwise no photo of the sequence SHALL be trashed and the entry SHALL stay in the registry.

#### Scenario: Complete sequence
- **GIVEN** a sequence of 16 photos, all verified
- **WHEN** Google Photos shows the same 16 ids and the menu offers to trash all 16 photos
- **THEN** the 16 photos are moved to the trash

#### Scenario: Photo added to the sequence after the download
- **GIVEN** a complete entry with 16 photos
- **WHEN** Google Photos now shows 17 photos in that sequence
- **THEN** no photo is trashed
- **AND** the entry becomes incomplete, so that the new photo is downloaded by the next attempt

#### Scenario: Count missing or different
- **WHEN** the number of photos cannot be read from the menu, or differs from the number of verified photos
- **THEN** the menu is closed without choosing anything, no photo is trashed and a warning is printed

### Requirement: Incomplete sequences are completed before deletion
With the switch set, before trashing anything at the end of a regular run, the tool SHALL try once to download the missing photos of every incomplete sequence in the registry, including those left by earlier runs. Photos already verified SHALL NOT be downloaded again.

#### Scenario: Missing photo recovered
- **GIVEN** an entry with 15 verified photos out of 16
- **WHEN** the missing photo is downloaded and verified in the attempt
- **THEN** the entry becomes complete and the sequence is trashed in the same run

#### Scenario: Photo still missing
- **WHEN** the missing photo cannot be downloaded in the attempt either
- **THEN** the sequence stays whole on Google Photos and its entry stays in the registry for the next regular run with the switch
- **AND** the tool prints a warning naming the sequence

### Requirement: Unrecognized sequences never enter the block
The tool SHALL NOT include in the multi-selection any tile that the grid marks as a sequence. A tile of a video or of an animation SHALL NOT be taken as a sequence, even if the grid gives it the same visual class as a sequence: a sequence is recognized by its label ("N photos in a sequence"). If the grid does not mark as a sequence a tile that the registry knows as one, the marks SHALL be considered unreliable and the block trash SHALL NOT be performed.

#### Scenario: Entry from a version without sequence support
- **GIVEN** the registry contains, as a single item, the cover of a sequence recorded by an earlier version of the tool
- **WHEN** the deletion phase runs
- **THEN** no photo of that sequence is trashed and the entry stays in the registry
- **AND** the tool prints a warning explaining how to download the whole sequence

#### Scenario: Marks not readable
- **GIVEN** the registry contains a sequence whose grid tile carries no sequence mark
- **WHEN** the selection is checked
- **THEN** the block trash is not performed and the single items are trashed one at a time, where a group menu is never confirmed for a single item

#### Scenario: Video in the registry
- **GIVEN** the registry contains a verified video, whose grid tile is labeled "Video - …" and has the same class as a sequence tile
- **WHEN** the deletion phase runs
- **THEN** the video is trashed with the other single items and is not reported as the cover of a sequence

### Requirement: Registry compatible with earlier versions
The tool SHALL accept a registry written by earlier versions, treating its entries as single items. A photo SHALL appear in at most one entry: recording a sequence SHALL replace every entry that refers to one of its photos.

#### Scenario: Old cover entry replaced
- **GIVEN** the registry contains a single entry for the cover of a sequence
- **WHEN** the whole sequence is downloaded and recorded
- **THEN** the registry contains only the sequence entry for those photos
