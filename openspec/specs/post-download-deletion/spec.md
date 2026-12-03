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
With the switch set, after the download loop reaches the latest photo, the tool SHALL process every item in the registry, including items left by earlier runs, before exiting. The deletion phase SHALL NOT run when the download loop ends any other way.

#### Scenario: Regular end of run
- **GIVEN** the switch is set and the registry contains items from this run and from a previous interrupted run
- **WHEN** the download loop reaches the latest photo
- **THEN** the tool attempts to move every registry item to the Google Photos trash before closing the browser

#### Scenario: Abnormal end of run
- **GIVEN** the switch is set
- **WHEN** the run ends because of an unhandled error or a timeout before reaching the latest photo
- **THEN** no item is moved to the trash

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
If moving an item to the trash fails, the tool SHALL print a warning, keep the item in the registry, and continue with the remaining items. Successfully trashed items SHALL be removed from the registry.

#### Scenario: One item cannot be trashed
- **GIVEN** the registry contains three items
- **WHEN** moving the second item to the trash fails
- **THEN** the first and third items are trashed and removed from the registry
- **AND** the second item stays in the registry and is retried by the next regular run with the switch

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
