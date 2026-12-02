# Tasks

## 1. Infrastruttura di test

- [x] 1.1 Aggiungere a `package.json` lo script `"test": "node --test"` e verificare che `npm test` termini con codice 0 anche con la cartella `test/` vuota o con un test segnaposto

## 2. Modulo `mediaDate.js`: validazione EXIF

- [x] 2.1 Creare `mediaDate.js` (ESM) che esporta `isValidExifDate(value, now = new Date())`. Deve rifiutare valori non oggetto/stringhe, anno o mese a 0 o mancanti, le date 1970-01-01 e 1904-01-01, e (anno, mese) successivi a `now`. Verificare con `test/mediaDate.test.js` che copra gli scenari "Date EXIF non valide trattate come mancanti" della spec (inclusa una data valida, es. `{year: 1985, month: 6, day: 12}`, accettata) e che `npm test` passi

## 3. Modulo `mediaDate.js`: data dal nome file

- [x] 3.1 Implementare in `mediaDate.js` `dateFromFilename(fileName, now = new Date())` per i timestamp Unix: nome base di esattamente 10 o 13 cifre, interpretato in UTC. Verificare con test su `1681556096000.jpg` → 2023/4, `1546300800.jpg` → 2019/1 e `FB_1681556096000.jpg` → `null`
- [x] 3.2 Estendere `dateFromFilename` con la regex unica per `YYYYMMDD` / `YYYY<sep>MM<sep>DD` (stesso separatore `-`, `_` o `.`, lookaround sulle cifre), scegliendo la prima corrispondenza valida da sinistra. Verificare con test su tutti gli esempi delle requirement "formato compatto" e "con separatori" della spec (`IMG_20230415_123456`, `PXL_20221231_235959123`, `VID-20190704-WA0012`, `IMG_120230415999`, `Screenshot_2023-04-15-12-34-56`, `2020-02-29 18.30.00`, `photo_2018_05_20`)
- [x] 3.3 Aggiungere la validazione di plausibilità: data di calendario esistente, anno ≥ 1990, (anno, mese) non successivi a `now`. Verificare con test su `IMG_20231345_000000` → `null`, `IMG_20230230_000000` → `null`, `scan_19850612` → `null`, una data futura rispetto a un `now` fissato → `null`, `99999999_IMG_20210704` → 2021/7, e che `npm test` passi

## 4. Integrazione in `index.js`

- [x] 4.1 Modificare `getMonthAndYear(metadata, page, fileName)` in `index.js` per applicare l'ordine DateTimeOriginal → CreateDate → `dateFromFilename` → HTML → default, usando `isValidExifDate` per i due tag EXIF e impostando `dateType` a `DateTimeOriginal` / `CreateDate` / `Filename` / `HTML` / `default`. Verificare a lettura che la richiesta HTML venga eseguita solo quando EXIF e nome file falliscono, e che `node --check index.js` passi
- [x] 4.2 In `downloadPhoto`, passare `fileName` a `getMonthAndYear` e includere `dateType` nel messaggio `Download Complete` (es. `Download Complete: 2023/4/IMG-20230415-WA0001.jpg (Filename)`). Verificare con `node --check index.js` e controllando a lettura il formato del log
- [x] 4.3 Aggiornare la sezione "Bugs" del `README.md`: i file senza EXIF valido vengono collocati usando la data nel nome file (con i formati supportati) o quella della pagina, e finiscono in `download/1970/1` solo se nessuna fonte fornisce una data. Documentare anche `npm test`. Verificare rileggendo il README

## 5. Verifica di integrazione

- [x] 5.1 Eseguire `npm test` (tutti verdi) e `npx standard mediaDate.js test/` senza errori sui file nuovi
- [x] 5.2 Verifica manuale end-to-end: eseguire `node index.js --headless=false` con `.lastdone` su un media senza EXIF e con data nel nome (es. uno screenshot o un file WhatsApp). Verificare che finisca in `download/<anno>/<mese>/` corretto e che il log riporti `(Filename)`

## Workflow follow-up

- Archiviare la change con `/opsx:archive` dopo review e merge.
