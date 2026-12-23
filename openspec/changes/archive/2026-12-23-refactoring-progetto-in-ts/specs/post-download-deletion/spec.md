# Spec Delta

## MODIFIED Requirements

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
