# Proposal

## Why

Le foto e i video scaricati senza dati EXIF utilizzabili finiscono quasi sempre in `download/1970/1`. Succede con screenshot, file di WhatsApp/Telegram/Signal, video con `CreateDate = 0000:00:00` e foto a cui sono stati tolti i metadati. Oggi l'unico fallback è il parsing dell'`aria-label` HTML di Google Photos, che funziona solo con l'interfaccia in inglese. In molti di questi casi però la data è scritta nel nome del file (es. `IMG-20230415-WA0001.jpg`, `Screenshot_2023-04-15-12-34-56.png`). Il README stesso indica questo comportamento come bug noto.

## What Changes

- Nuovo fallback: quando EXIF non fornisce una data valida, anno e mese vengono dedotti dal nome del file scaricato (`suggestedFilename`).
- Nuovo ordine di risoluzione: EXIF `DateTimeOriginal` → EXIF `CreateDate` → **nome file** → `aria-label` HTML → catch-all `1970/1`. Il fallback HTML viene quindi interrogato solo se il nome del file non basta.
- Le date EXIF presenti ma non valide o non plausibili (es. `0000:00:00`, epoch 1970, epoch QuickTime 1904, date future) vengono trattate come mancanti e fanno scattare i fallback successivi.
- Formati di nome file riconosciuti:
  - data compatta `YYYYMMDD` (es. `IMG_20230415_123456`, `VID_20230415_…`, `PXL_20230415_…`, `IMG-20230415-WA0001`, `20230415_123456`);
  - data con separatori `YYYY-MM-DD` / `YYYY_MM_DD` / `YYYY.MM.DD` (es. `Screenshot_2023-04-15-12-34-56`, `2023-04-15 12.34.56`, `signal-2023-04-15-123456`, `Screen Shot 2023-04-15 at …`);
  - timestamp Unix in secondi (10 cifre) o millisecondi (13 cifre) che costituisce l'intero nome base (es. `1681556096000.jpg`).
- Le date dedotte devono essere plausibili (anno da 1990 fino alla data corrente, mese 1–12, giorno valido); altrimenti si ignorano.
- Il catch-all `1970/1` resta invariato quando nessuna fonte fornisce una data.
- Nel log di download compare la fonte della data usata (`DateTimeOriginal`, `CreateDate`, `Filename`, `HTML`, `default`).
- La logica di parsing del nome file viene estratta in un modulo puro con unit test `node:test` e uno script `npm test`.

## Capabilities

### New Capabilities

- `media-date-organization`: come il sistema stabilisce anno e mese di un media scaricato (fonti, priorità, validazione, fallback) e quindi la cartella `download/<anno>/<mese>/` di destinazione.

### Modified Capabilities

_Nessuna: non esistono ancora spec in `openspec/specs/`._

## Impact

- `index.js`: `getMonthAndYear` (nuova catena di priorità, validazione EXIF, firma estesa con il nome del file) e `downloadPhoto` (passa `fileName`, logga la fonte della data).
- Nuovo modulo (es. `dateFromFilename.js`) e test in `test/`.
- `package.json`: script `test` (`node --test`). Nessuna nuova dipendenza.
- `README.md`: aggiornare la sezione "Bugs" sul comportamento senza EXIF.
- Compatibilità: i file che oggi hanno una data EXIF valida finiscono nella stessa cartella di prima. Cambia cartella solo chi oggi finisce in `1970/1`, oppure in una cartella derivata da una data EXIF non valida. Non serve migrare i file già scaricati.
