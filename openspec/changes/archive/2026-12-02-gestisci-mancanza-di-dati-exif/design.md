# Design

## Context

Tutto il codice sta in `index.js`. `downloadPhoto` legge i metadati con `exiftool.read(temp)` (`exiftool-vendored`) e poi chiama `getMonthAndYear(metadata, page)`. Questa usa `DateTimeOriginal`, poi `CreateDate`, poi fa una `page.request.get(page.url())` ed estrae la data dall'`aria-label`; altrimenti restituisce `1970/1`. I tag EXIF vengono usati come oggetti `ExifDateTime` senza alcuna validazione: se `year` vale 0, il file finisce in `download/0/0/`. Il nome del file (`download.suggestedFilename()`) è disponibile in `downloadPhoto` ma non viene passato a `getMonthAndYear`. Il progetto non ha test né script npm. Motivazione: vedi proposal.md, Why. Requisiti: vedi `specs/media-date-organization/spec.md`.

## Goals / Non-Goals

**Goals:**
- Logica di parsing del nome file e di validazione delle date pura (senza I/O, senza Playwright) e testabile con `node:test`.
- Ordine delle fonti esplicito e leggibile in un solo punto.
- Nessuna nuova dipendenza npm.

**Non-Goals:**
- Riorganizzare i file già presenti in `download/1970/1` (nessuno script di migrazione).
- Scrivere la data dedotta nei metadati EXIF del file.
- Localizzare o irrobustire il parsing `aria-label` HTML (resta com'è, solo spostato dopo il nome file).
- Correggere il bug preesistente nel ramo `catch` di `downloadPhoto`, dove `path` si riferisce al modulo `path` e non al percorso calcolato. Va segnalato in un'issue/change separata.
- Leggere tag EXIF/QuickTime aggiuntivi (`MediaCreateDate`, `TrackCreateDate`, `FileModifyDate`). Possibile estensione futura.

## Decisions

### Nuovo modulo `mediaDate.js` con funzioni pure
Esporta:
- `dateFromFilename(fileName, now = new Date())` → `{ year, month } | null`
- `isValidExifDate(value, now = new Date())` → `boolean`

`now` è iniettabile così i test sulle date future sono deterministici.
*Alternativa*: lasciare tutto in `index.js`. Scartata perché `index.js` avvia il browser al momento dell'import (IIFE top-level), quindi non si può importare nei test.

### Catena in `getMonthAndYear(metadata, page, fileName)`
L'ordine è DateTimeOriginal → CreateDate → `dateFromFilename` → HTML → default. Ogni ramo imposta `dateType` (`DateTimeOriginal`, `CreateDate`, `Filename`, `HTML`, `default`). Il valore restituito resta `{ year, month, dateType }`. `downloadPhoto` passa `fileName` e include `dateType` nel `console.log` di download completato.
*Alternativa*: nome file dopo l'HTML. Scartata su decisione dell'utente: il nome file è locale, deterministico e non richiede una richiesta HTTP aggiuntiva.

### Validazione EXIF
`isValidExifDate` accetta solo oggetti con `year` e `month` numerici e > 0 (le istanze `ExifDateTime`/`ExifDate` di exiftool-vendored). Una stringa grezza, come quella che exiftool restituisce per `0000:00:00 00:00:00`, non è valida. Sono non valide anche le date 1970-01-01 e 1904-01-01 (confronto su anno/mese/giorno) e quelle con (anno, mese) successivi a quelli di `now`. Non c'è limite inferiore sull'anno EXIF: una foto scansionata può avere legittimamente una data del 1985.

### Pattern del nome file
Si lavora sul nome base senza estensione (`path.parse(fileName).name`).
1. Timestamp: se il nome base corrisponde a `^\d{10}$` o `^\d{13}$`, si converte con `new Date(n * 1000)` o `new Date(n)` e si leggono `getUTCFullYear()`/`getUTCMonth() + 1`.
2. Altrimenti si cercano, in ordine di posizione da sinistra, le corrispondenze di `(?<!\d)(\d{4})([-_.]?)(\d{2})\2(\d{2})(?!\d)`. Il gruppo `\2` impone lo stesso separatore (oppure nessuno) tra le tre parti, coprendo con una sola regex sia `YYYYMMDD` sia `YYYY-MM-DD`/`YYYY_MM_DD`/`YYYY.MM.DD`. Si usa la prima corrispondenza che supera la validazione.
3. Validazione: la data deve esistere (`Date.UTC` e verifica che giorno e mese non siano stati "riportati"), l'anno deve essere ≥ 1990 e (anno, mese) non successivi a quelli di `now`.

*Alternativa*: una regex per ogni app (WhatsApp, Pixel, Signal…). Scartata perché fragile e prolissa; i lookaround sulle cifre bastano a evitare falsi positivi dentro sequenze più lunghe.
*Alternativa*: interpretare i timestamp in ora locale. Scartata perché rende i test dipendenti dal fuso orario e i file con timestamp sono già normalmente in UTC.

### Test
`test/mediaDate.test.js` con `node:test` e `node:assert/strict`, eseguito da `"test": "node --test"` in `package.json`. Copre tutti gli scenari della spec che riguardano nome file e validazione EXIF. Gli EXIF si simulano con oggetti `{ year, month, day }`, perché la validazione si basa solo su questi campi. La catena completa in `getMonthAndYear` dipende da Playwright e si verifica a mano.

## Risks / Trade-offs

- [Falsi positivi: un nome con 8 cifre casuali che sembrano una data valida, es. un ID `20150312`] → Il rischio è basso: la data deve essere esistente, ≥ 1990 e non futura, ed EXIF valido ha comunque la precedenza. Il caso peggiore è una cartella sbagliata invece di `1970/1`, non peggiore di oggi.
- [La data nel nome file è quella di invio/salvataggio (es. WhatsApp), non quella di scatto] → È accettato: è comunque molto più vicina al vero rispetto al 1970.
- [Timestamp UTC vs. ora locale ai confini del mese] → Al massimo un mese di scostamento per file scattati a cavallo di mezzanotte di fine mese; è accettato per avere determinismo.
- [Trattare 1970-01-01 come non valido scarta una foto davvero datata 1/1/1970] → È un caso praticamente inesistente per un backup di Google Photos.
- [Ordine cambiato: il nome file ora precede l'HTML] → Se un file senza EXIF ha un nome con una data diversa da quella mostrata da Google Photos, prevale il nome. È la scelta dell'utente.

## Migration Plan

Nessuna migrazione dei dati. Il nuovo comportamento si applica ai download successivi. Per riordinare i file già in `download/1970/1` si possono cancellare e riscaricare (riportando `.lastdone` indietro), oppure spostarli a mano. Rollback: revert del commit.

## Implementation Notes

- **1.1** `npm test` (`node --test`, Node 24) termina con codice 0 anche senza file di test, quindi non è servito un test segnaposto.
- **2.1** `isValidExifDate` rifiuta anche un mese fuori da 1–12 (oltre a 0/mancante): è un caso di "non interpretabile come data" della spec. Il confronto con `now` per gli EXIF usa l'ora locale (`getFullYear`/`getMonth`), perché le date EXIF sono ora locale dello scatto. Le date di default 1970-01-01 e 1904-01-01 si confrontano su anno/mese/giorno, quindi altri giorni di gennaio 1970 restano validi.
- **3.2** Il timestamp ha la precedenza sulla regex: un nome base di 10/13 cifre non viene mai letto come `YYYYMMDD` (la regex fallirebbe comunque per i lookaround). La scansione usa `matchAll` sulla regex globale; il controllo di plausibilità è isolato in `isPlausibleDate`, completato nel task 3.3. Separatori misti (es. `2018-05_20`) non vengono riconosciuti.
- **3.3** La plausibilità (data esistente, anno ≥ 1990, non futura) si applica anche ai timestamp Unix, perché la requirement "Plausibilità della data dedotta dal nome file" vale per qualunque data presa dal nome. Così, ad esempio, `0000000001.jpg` (1970) non viene accettato. Il confronto con `now` usa l'ora locale come per gli EXIF; l'esistenza della data si verifica con `Date.UTC`.
- **4.1** `getMonthAndYear` usa ritorni anticipati invece della variabile mutabile: ogni fonte restituisce subito `{ year, month, dateType }`, quindi la richiesta HTTP alla pagina parte solo dopo che EXIF e nome file hanno fallito. La regex `aria-label` resta identica all'originale, compreso il carattere U+202F (narrow no-break space) prima di `[APM]{2}`. `index.js` ha terminatori CRLF, che vanno preservati nelle modifiche.
- **4.2** `dateType` compare anche nel secondo `Download Complete` (ramo `catch`), per coerenza con la requirement "Fonte della data nel log". Il bug preesistente di quel ramo (`path` che punta al modulo) resta fuori scope, come previsto nei Non-Goals.
- **4.3** Nel README (in inglese, CRLF) sono state aggiunte le sezioni "How files are organized by date" (catena delle fonti, formati supportati, regole di validità, formato del log) e "Tests" (`npm test`). La voce in "Bugs" ora dice che `download/1970/1` si usa solo quando nessuna fonte fornisce una data.
- **5.1** `npm test`: 37 test verdi. `npx standard mediaDate.js test/`: nessun errore. Verifica extra con `exiftool-vendored` reale su JPEG generati: `0000:00:00 00:00:00` viene restituito come stringa e rifiutato; `1970:01:01 00:00:00` arriva come `ExifDateTime` ed è rifiutato; `2021:06:10` è accettato. Questo conferma l'assunzione della Decision "Validazione EXIF". Con il codice precedente la stringa azzerata avrebbe prodotto `download/undefined/undefined/`. L'`npm install` locale modificava `package-lock.json` (solo flag `peer`); la modifica è stata scartata.
- **5.2** Verifica manuale end-to-end eseguita dall'utente con `node index.js --headless=false`: il media senza EXIF e con la data nel nome è finito nella cartella `download/<anno>/<mese>/` corretta, con fonte `(Filename)` nel log.
