<div align="center">
<h1>Google Photos Backup <a href=""><img alt="npm" src="https://img.shields.io/github/package-json/v/vikas5914/google-photos-backup/master"></a></h1>
</div>

# Why?

Google recently closed Google Domain, which made me think about my photos. I have more than 10k photos on Google Photos, and I don't want to download them one by one.

Currently, the Google Photos API does not allow downloading photos in their original quality. Google Takeout is slow and manual, and it does not support incremental photo downloads.

So, I was looking for a solution to download all my photos in their original quality and incrementally. I found [gphotos-cdp](https://github.com/perkeep/gphotos-cdp), but it has issues and has not been updated in 3 years. So, I decided to write my own.

## How it works?
 
This project uses Playwright to open Google Photos in a headless browser. It then starts downloading all the images from the last image to the top. It also downloads images incrementally and sorts them in year and month folders. It also saves the progress in a `.lastdone` file. So, if you stop the download in between, you can start from where you left off.

## Installation

To get started with this project, follow these steps:

### Clone the repository:
```bash
git clone https://github.com/vikas5914/google-photos-backup
```

### Install dependencies:

Node.js 22 or later is required. The tool is written in TypeScript and runs with [tsx](https://tsx.is/), so there is no build step.

```bash
npm install
npx playwright install --with-deps chromium
```

Playwright is pinned to version 1.35.1 (`playwright` and `playwright-core`): with newer versions Google refuses the login ("this browser may not be secure"). Do not upgrade it until the login works with a newer Chromium.

### Setup login session:

```bash
npm run setup
```

This will open a Chrome browser and ask you to log in to your Google Photos account. After logging in, either press ctrl+c or close the browser. This will save your login session in the `session` folder.

### Create .lastdone file:

Create a `.lastdone` file in the root of the project. This file stores the starting point of the download.

```bash
touch .lastdone
```

Go to the Google Photos web app, scroll all the way to the bottom, find the last image, open it. Copy the resulting URL and then (you can use any text editor to edit this file):

```bash
echo -e "$URL" > .lastdone
```

### Run the project:

```bash
npm start
```

Options go after `--`. Run without headless mode:

```bash
npm start -- --headless=false
```

## Photo sequences (bursts and similar photos)

Google Photos stacks bursts and similar photos: the grid shows only one of them. The tool opens every photo of such a sequence in the browser and downloads it, with or without `--delete-after-download`. The log shows `Sequence: photo 3 of 16`, and each file goes to `download/<year>/<month>/` according to its own date, like any other photo. When the sequence is done, the run goes on with the next item of the library.

- At the end of a regular run a summary reports how many sequences were found, how many photos were downloaded from them and the URL of every incomplete one. If you know your library has sequences and the summary says 0, the Google Photos page may have changed.
- `.lastdone` is updated only when a whole sequence has been visited. A run interrupted in the middle visits it again from the start, so some files are saved twice, with a `_1` suffix.
- To recognize single photos reliably, the tool gives each item at least 1.5 seconds after opening it, so a very fast download is followed by a short pause.
- **Sequences passed by earlier versions** have only one photo saved. To get the others, set `.lastdone` to a photo older than the sequence and run again. Everything after that point is downloaded again, and existing files are kept (new copies get a `_1` suffix).

## Removing downloaded items from Google Photos (optional)

With the `--delete-after-download` switch, the tool moves every photo/video it has safely downloaded to the Google Photos **trash**, so you don't have to clean up the library by hand. Without the switch nothing is ever removed. The switch can be combined with `--headless=false`, in any order:

```bash
npm start -- --delete-after-download
npm start -- --delete-after-download --headless=false
```

How it works:

- **Verification.** An item becomes deletable only if its download is verified: the final file exists in `download/`, it is not empty, and its size equals the size of the file the browser downloaded. Items that fail to download or fail verification are never removed (a warning is printed).
- **Pending registry.** Verified items are recorded in `.pending-deletion.json` as soon as they are downloaded. If this file becomes corrupt the tool stops instead of overwriting it; fix or remove it by hand.
- **Deletion only at the end of a regular run.** Items are moved to the trash only after the download reaches the latest photo. If the run stops for any other reason (error, timeout, Ctrl+C), nothing is removed and the pending items stay in `.pending-deletion.json`.
- **Re-check before trashing.** Right before moving an item to the trash, the tool checks again that its local file still exists with the recorded size. If it doesn't, the item is skipped and stays pending.
- **Sequences are all or nothing.** A sequence is recorded as one entry and goes to the trash only when every one of its photos has a verified local copy. If one is missing, the whole sequence stays on Google Photos; before trashing anything, the next runs with the switch try once to download the missing photos. A local file of the sequence that you have deleted or changed blocks the whole sequence.
- **Sequences are trashed one at a time.** After the single items, each sequence is opened in the viewer and trashed with the "all N photos" item of its menu, only if the photos shown are exactly the verified ones and N is their number. That menu item trashes at once, without a confirmation dialog. "Only this photo" is never chosen. If the outcome is unclear, the sequence counts as trashed only when all its photos are found in the trash.
- **One grid selection.** The single items that pass the re-check are selected together in the Google Photos grid (a range from the first to the last one, corrected by photo id) and moved to the trash with a single action and confirmation. The trash action runs only when the selected photo ids are exactly the ids of those items; photos between them are never trashed. If the selection cannot be verified by photo id, the tool selects each item on its own and checks it the same way; if that also cannot be verified, each item is moved to the trash one at a time.
- **Sequences stay out of the selection.** A grid tile marked as a sequence is never part of it. Videos and animations are not sequences, even though Google Photos gives their tiles the same visual class: a sequence is recognized by the "N foto in sequenza" label of its tile. An item recorded as a single photo whose tile is a sequence (for example a cover saved by an earlier version) is not trashed and stays pending: download the whole sequence as described in [Photo sequences](#photo-sequences-bursts-and-similar-photos). If a sequence known to the tool shows no mark in the grid, the marks are not trusted and no grid selection is trashed.
- **Trash only.** Items are moved to the trash, never permanently deleted, and the trash is never emptied. Google keeps them there for its trash retention period.
- **Retries.** Items that could not be moved to the trash (for example because the Google Photos page changed) stay in `.pending-deletion.json` and are retried by the next regular run that uses the switch. If you have already removed such an item by hand, delete its entry from `.pending-deletion.json` to stop the warnings.
- **Deletion log.** Every trashed photo is appended to `deleted.log` (one JSON object per line: Google Photos URL, local path, size, deletion time and, for a photo of a sequence, the URL of the sequence). The tool never removes entries from it.

A summary (moved to trash / skipped / failed) is printed at the end of the run.

One risk remains: if the Google Photos page stopped showing sequences both in the viewer and in the grid, and the registry held no sequence that reveals it, a cover could be trashed with the rest of its sequence. The photos can be restored from the trash. Check the number of sequences in the summary: an unexpected 0 is the warning sign. Before going back to an earlier version of the tool, remove the entries that have a `sequence` field from `.pending-deletion.json`.

### After a run that removed items

The last downloaded photo, saved in `.lastdone`, has been moved to the trash too. The next run (with or without the switch) detects this and stops with a message. Before running again, set `.lastdone` to the oldest photo still in the library, as described in [Create .lastdone file](#create-lastdone-file).

### Restoring items

Open the Google Photos **Trash** (https://photos.google.com/trash), select the items and choose **Restore**. Use the URLs and file names in `deleted.log` to find what the tool removed.

The trash step depends on the Google Photos web interface (the `#` shortcut, the sequence marks and menu (verified with the Italian interface only) and the "Move to trash" / "Sposta nel cestino" button in the confirmation dialog), which may change. When it does, trashing fails and items stay pending; nothing else is removed.

If Google shows a different dialog instead of the confirmation (for example the one-time notice about the trash retention period changing to 30 days), the tool closes it without confirming and reports the item as failed. Open any photo in Google Photos, press `#`, accept the notice, then cancel the confirmation that follows; the next run will work normally.

## How files are organized by date

Each file is saved in `download/<year>/<month>/` (e.g. `download/2023/4/`). The date is taken from the first source that provides a valid one:

1. EXIF `DateTimeOriginal`
2. EXIF `CreateDate`
3. The file name, in one of these formats:
   - compact date `YYYYMMDD` (e.g. `IMG_20230415_123456.jpg`, `PXL_20230415_...`, `IMG-20230415-WA0001.jpg`)
   - date with separators `YYYY-MM-DD`, `YYYY_MM_DD` or `YYYY.MM.DD` (e.g. `Screenshot_2023-04-15-12-34-56.png`, `2023-04-15 12.34.56.jpg`)
   - a Unix timestamp in seconds (10 digits) or milliseconds (13 digits) as the whole name (e.g. `1681556096000.jpg`)
4. The date shown on the Google Photos page (English interface only)

EXIF dates that are zeroed (`0000:00:00`), set to a default (1970-01-01, 1904-01-01) or in the future are ignored. Dates from the file name must be real calendar dates, from 1990 onwards and not in the future. The source used is shown in the log, e.g. `Download Complete: 2023/4/IMG-20230415-WA0001.jpg (Filename)`.

## Development

```bash
npm test             # automated tests (node:test, run with tsx), no browser needed
npm run typecheck    # TypeScript type check (tsc --noEmit)
npm run lint         # ESLint with typescript-eslint
npm run format       # Prettier (npm run format:check only checks)
```

The source is in `src/` (`index.ts` is the entry point, `setup.ts` the login) and the tests in `test/`. The existing state files (`session/`, `.lastdone`, `.pending-deletion.json`, `deleted.log`, `download/`) are used as they are: no migration is needed when updating from the JavaScript version.

## Bugs

- If no source provides a valid date (no usable EXIF data, no date in the file name and none on the page), the file is saved in the `download/1970/1` folder.

## Credits
[perkeep/gphotos-cdp](https://github.com/perkeep/gphotos-cdp)

## License
This project is licensed under the MIT License - see the [LICENSE.md](LICENSE.md) file for details.
