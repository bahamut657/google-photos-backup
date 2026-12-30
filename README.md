<div align="center">
<h1>Google Photos Backup <a href=""><img alt="npm" src="https://img.shields.io/github/package-json/v/vikas5914/google-photos-backup/master"></a></h1>
</div>

# Why?

Google recently closed Google Domain, which made me think about my photos. I have more than 10k photos on Google Photos, and I don't want to download them one by one.

Currently, the Google Photos API does not allow downloading photos in their original quality. Google Takeout is slow and manual, and it does not support incremental photo downloads.

So, I was looking for a solution to download all my photos in their original quality and incrementally. I found [gphotos-cdp](https://github.com/perkeep/gphotos-cdp), but it has issues and has not been updated in 3 years. So, I decided to write my own.

## How it works?
 
This project uses Playwright to open Google Photos in a headless browser. It then starts downloading all the images from the last image to the top. It also downloads images incrementally and sorts them in year and month folders. It also saves the progress in a `.lastdone` file. So, if you stop the download in between, you can start from where you left off.

## Using it from the devices of your home (LAN server)

Instead of the command line, every person of the house can save their photos from the browser of their own computer or phone. A server runs in Docker on one PC, with a web page in Italian; each person has a **profile** with a name, a password and a folder of their own (Google session, `.lastdone`, deletion files and `download/`).

You need, on that PC: Docker with Compose, an x86-64 processor, and a reverse proxy that serves HTTPS (the app only speaks HTTP, and only to this machine).

### Install

```bash
git clone https://github.com/bahamut657/google-photos-backup
cd google-photos-backup
mkdir -p ~/google-photos-data
cp .env.example .env
```

Edit `.env`:

- `PUBLIC_URL`: the HTTPS address people will open, for example `https://foto.casa.lan`. It must be the root of a host name, and commands are accepted only from it. The server does not start without it.
- `DATA_DIR`: the full path of the data folder created above.
- `PUID` and `PGID`: the output of `id -u` and `id -g`. The files of the data folder belong to this user.
- `TZ`, `PORT`, `MAX_CONCURRENT_RUNS` (default 2): optional.

```bash
docker compose up -d --build
docker compose logs app
```

The server starts again by itself with Docker.

### Reverse proxy

Any HTTPS reverse proxy on the same PC will do. An example for HAProxy (`/etc/haproxy/haproxy.cfg`):

```haproxy
defaults
    mode http
    timeout connect 5s
    timeout client 60s
    timeout server 60s

frontend web
    bind :80
    bind :443 ssl crt /etc/haproxy/certs/foto.casa.lan.pem
    http-request redirect scheme https unless { ssl_fc }
    use_backend google_photos_backup if { hdr(host) -i foto.casa.lan }

backend google_photos_backup
    server app 127.0.0.1:8080
```

The page waits up to 20 seconds for each new image during the Google login: keep `timeout server` at 30 seconds or more. The certificate file holds the certificate and its key; how to get it, and how to make your devices trust it, is up to you.

`BIND_ADDRESS` in `.env` is only for a proxy on another machine (or one in a container that cannot reach `127.0.0.1` of the PC). Passwords then travel unencrypted up to the app, so open the port to the proxy only, with the firewall.

### Profiles

Only the administrator creates them, on the PC. The password is asked without being shown.

```bash
docker compose exec app npm run profile -- add anna
docker compose exec app npm run profile -- list
docker compose exec app npm run profile -- passwd anna
docker compose exec app npm run profile -- remove anna
```

Names use lowercase letters without accents, digits and hyphens. A new profile and a new password work at once; `passwd` and `remove` close the accesses already open. `remove` keeps the folder and the photos.

### What each person does

1. Open the address, choose the profile and enter the password.
2. **Collega Google Foto**: the page shows a browser running on the server; sign in to Google in it. If Google offers a passkey or a security key, choose another method (for example a confirmation on the phone). The browser closes after 10 minutes without commands.
3. **Punto di partenza**: search the oldest photo of the library and confirm it, or paste the address of a photo.
4. **Avvia**. The download goes on even with the page closed. The option to move what was downloaded to the Google Photos trash is off at every start and asks for confirmation; it follows the rules of [`--delete-after-download`](#removing-downloaded-items-from-google-photos-optional).

### Bringing in an existing installation

Stop the tool, then copy its files into the folder of the profile (skip those you do not have), create the profile and restart the server. From the folder of the old installation:

```bash
mkdir -p ~/google-photos-data/profiles/anna
cp -a session .lastdone .pending-deletion.json deleted.log download ~/google-photos-data/profiles/anna/
```

Then, from the folder of the server:

```bash
docker compose exec app npm run profile -- add anna
docker compose restart
```

Use only one of the two from then on: Google renews the session while it is used, so the other copy stops being accepted. To go back to the old installation, copy `session/` and the state files back, or run `npm run setup` there. If Google does not accept the copied session, link the account again from the page.

### Update and stop

```bash
git pull
docker compose up -d --build
```

Profiles, linked accounts, progress and photos stay in the data folder. A restart closes every access and interrupts the activities under way, which are not resumed: start them again from the page. `docker compose down` stops the server.

### What to share, and what not

- Share only `profiles/<name>/download/` (Samba, NAS, backup of the photos).
- **Never share a profile folder or the whole data folder**: `session/` gives access to the Google account, and `profiles.json` holds the password hashes. The profile folders are readable only by `PUID`, so a file server must read the photos as that user.

### Limits

- Whoever administers the PC can read the photos and the Google sessions of everybody.
- For the home network only: do not expose it to the Internet.
- Five wrong passwords block that profile for a minute, for anyone on the network.
- No page to look at the photos, no scheduled runs, no disk quotas.
- As from the command line, moving to the trash is verified with the Italian interface of Google Photos only.

## Installation

To get started with this project, follow these steps:

### Clone the repository:
```bash
git clone https://github.com/vikas5914/google-photos-backup
```

### Install dependencies:

Node.js 22 or later is required. The tool is written in TypeScript and runs with [tsx](https://tsx.is/), so there is no build step. (To use it from a web page on your home network, see [LAN server](#using-it-from-the-devices-of-your-home-lan-server).)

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

### Expired or missing login

If Google Photos does not open the library, because there is no login in `session/` or it has expired, the tool stops before downloading anything and prints:

```
The Google session is missing or expired: log in again (npm run setup, or "Collega Google Foto" in the web page) and then run the tool again.
```

It exits with code **3** (other errors exit with code 1), so a script can tell the two apart. `.lastdone` and the deletion files are not changed: run `npm run setup` again, then `npm start`.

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

The source is in `src/` (`index.ts` is the entry point, `setup.ts` the login, `server/` the LAN server) and the tests in `test/`. The existing state files (`session/`, `.lastdone`, `.pending-deletion.json`, `deleted.log`, `download/`) are used as they are: no migration is needed when updating from the JavaScript version.

## Bugs

- If no source provides a valid date (no usable EXIF data, no date in the file name and none on the page), the file is saved in the `download/1970/1` folder.

## Credits
[perkeep/gphotos-cdp](https://github.com/perkeep/gphotos-cdp)

## License
This project is licensed under the MIT License - see the [LICENSE.md](LICENSE.md) file for details.
