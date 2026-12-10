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
```bash
npm install
npx playwright install --with-deps chrome
```

### Setup login session:

```bash
node setup.js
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
node index.js
```

Run without headless mode:

```bash
node index.js --headless=false
```

## Removing downloaded items from Google Photos (optional)

With the `--delete-after-download` switch, the tool moves every photo/video it has safely downloaded to the Google Photos **trash**, so you don't have to clean up the library by hand. Without the switch nothing is ever removed. The switch can be combined with `--headless=false`, in any order:

```bash
node index.js --delete-after-download
node index.js --delete-after-download --headless=false
```

How it works:

- **Verification.** An item becomes deletable only if its download is verified: the final file exists in `download/`, it is not empty, and its size equals the size of the file the browser downloaded. Items that fail to download or fail verification are never removed (a warning is printed).
- **Pending registry.** Verified items are recorded in `.pending-deletion.json` as soon as they are downloaded. If this file becomes corrupt the tool stops instead of overwriting it; fix or remove it by hand.
- **Deletion only at the end of a regular run.** Items are moved to the trash only after the download reaches the latest photo. If the run stops for any other reason (error, timeout, Ctrl+C), nothing is removed and the pending items stay in `.pending-deletion.json`.
- **Re-check before trashing.** Right before moving an item to the trash, the tool checks again that its local file still exists with the recorded size. If it doesn't, the item is skipped and stays pending.
- **One grid selection.** The items that pass the re-check are selected together in the Google Photos grid (a range from the first to the last registry item, corrected by photo id) and moved to the trash with a single action and confirmation. The trash action runs only when the selected photo ids are exactly the registry ids; photos between them are never trashed. If the selection cannot be verified by photo id, the tool selects each item on its own and checks it the same way; if that also cannot be verified, each item is moved to the trash one at a time, as before. Photos that belong to a burst or group are the exception: the one-at-a-time path cannot trash them (the trash key opens a menu for the group, not the confirmation), so they stay in `.pending-deletion.json` and are reported as failed. Whether the grid selection trashes them has not been checked live.
- **Trash only.** Items are moved to the trash, never permanently deleted, and the trash is never emptied. Google keeps them there for its trash retention period.
- **Retries.** Items that could not be moved to the trash (for example because the Google Photos page changed) stay in `.pending-deletion.json` and are retried by the next regular run that uses the switch. If you have already removed such an item by hand, delete its entry from `.pending-deletion.json` to stop the warnings.
- **Deletion log.** Every trashed item is appended to `deleted.log` (one JSON object per line: Google Photos URL, local path, size, deletion time). The tool never removes entries from it.

A summary (moved to trash / skipped / failed) is printed at the end of the run.

### After a run that removed items

The last downloaded photo, saved in `.lastdone`, has been moved to the trash too. The next run (with or without the switch) detects this and stops with a message. Before running again, set `.lastdone` to the oldest photo still in the library, as described in [Create .lastdone file](#create-lastdone-file).

### Restoring items

Open the Google Photos **Trash** (https://photos.google.com/trash), select the items and choose **Restore**. Use the URLs and file names in `deleted.log` to find what the tool removed.

The trash step depends on the Google Photos web interface (the `#` shortcut and the "Move to trash" / "Sposta nel cestino" button in the confirmation dialog), which may change. When it does, trashing fails and items stay pending; nothing else is removed.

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

## Tests

```bash
npm test
```

## Bugs

- If no source provides a valid date (no usable EXIF data, no date in the file name and none on the page), the file is saved in the `download/1970/1` folder.

## Credits
[perkeep/gphotos-cdp](https://github.com/perkeep/gphotos-cdp)

## License
This project is licensed under the MIT License - see the [LICENSE.md](LICENSE.md) file for details.
