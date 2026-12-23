# Design

## Context

Lo stato attuale e le motivazioni sono in proposal.md. I vincoli che guidano l'approccio sono questi:

- Il progetto è già ESM (`"type": "module"`). `mediaDate.js` e `deletion.js` sono puri, senza Playwright, e coperti da test `node:test`. `index.js`, di circa 1100 righe, contiene tutto il resto: avvio del browser, download, visualizzatore e sequenze, griglia e selezione, cestino, ciclo principale.
- `setup.js` e `index.js` duplicano la configurazione del browser: user agent, plugin stealth, argomenti di Chromium e viewport.
- Molte funzioni passano codice al browser con `page.evaluate(() => document…)`, quindi il type-check deve conoscere anche i tipi del DOM.
- typescript-eslint 8 accetta TypeScript fino alla 6.0 (peer `typescript <6.1`). TypeScript 7, scritto in Go, non è ancora supportato.
- exiftool-vendored 39 richiede Node ≥22. Gli altri pacchetti accettano versioni più vecchie.
- Playwright scarica i file temporanei in una cartella di sistema, di solito `/tmp`, che spesso è su un filesystem diverso da `download/`. Lo spostamento tra filesystem diversi è quindi il caso normale, non un'eccezione.

## Goals / Non-Goals

**Goals:**
- Il type-check con `strict` passa senza errori, senza `any` espliciti e senza `@ts-ignore`, salvo casi motivati da un commento.
- Ogni modulo ha una responsabilità sola. I moduli puri restano importabili dai test senza Playwright.
- Comportamento invariato: stessi log, stessi file di stato, stessi selettori e tempi. Un'unica eccezione dichiarata: la correzione del riconoscimento delle tessere di video e animazioni (vedi proposta e task 6.1).

**Non-Goals:**
- Riscrivere la logica, cambiare i selettori o rendere i log più "belli".
- Aggiungere test end-to-end con un browser vero.
- Produrre un pacchetto compilato o pubblicabile.

## Decisions

### 1. Esecuzione con tsx, type-check con tsc `noEmit`
Gli script npm lanciano `tsx src/index.ts`, `tsx src/setup.ts` e `tsx --test test/*.test.ts`, mentre `tsc` serve solo come type-checker (`npm run typecheck`).
- *Alternative*: Node nativo con type stripping, che vieta `enum` e parameter properties e non legge `tsconfig`, oppure una build con `tsc` in `dist/`, che aggiunge un passo da ricordare e una cartella da ignorare. L'utente ha scelto tsx.
- Si attiva comunque `erasableSyntaxOnly`, che non costa nulla e lascia aperto un futuro passaggio all'esecuzione nativa.

### 2. tsconfig
`target` e `lib` ES2023 più `DOM`, perché servono per i callback di `page.evaluate`. Poi `module`/`moduleResolution` `nodenext`, `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `verbatimModuleSyntax`, `allowImportingTsExtensions` e `noEmit`, `skipLibCheck`. Il tsconfig include `src/`, `test/` e `eslint.config.js`.
- Gli import relativi usano l'estensione `.ts`, per esempio `./mediaDate.ts`: è la forma accettata da tsx, da tsc con `allowImportingTsExtensions` e da Node nativo.
- `DOM` è nel tsconfig unico, non in un progetto separato. Il rischio è usare per errore `document` nel codice Node, ma il codice browser vive solo dentro `evaluate` e un tsconfig diviso non varrebbe la complessità.

### 3. Struttura di `src/`
| Modulo | Contenuto (da) |
|---|---|
| `config.ts` | costanti: percorsi di stato, timeout, URL (`index.js`) |
| `types.ts` | tipi condivisi: voce del registro, voce di sequenza, foto, esito della verifica, striscia di miniature, elemento visitato, data risolta |
| `browser.ts` | `launchBrowser({ headless, acceptDownloads })`: user agent, stealth, argomenti. Elimina la duplicazione tra `setup.js` e `index.js` |
| `mediaDate.ts` | invariato, tipizzato (`mediaDate.js`) |
| `deletion.ts` | helper puri di registro, log e confronti, tipizzati (`deletion.js`). Il nome resta uguale per mantenere i test riconoscibili |
| `moveFile.ts` | sostituto di `move-file` (vedi decisione 5) |
| `progress.ts` | `getProgress`, `saveProgress` (`.lastdone`) |
| `download.ts` | `downloadPhoto`, `getMonthAndYear`, `validatePath` |
| `viewer.ts` | striscia delle sequenze, `visitItem`, `findCover`, `leaveSequence`, `clickPreviousArrow`, `waitForStrip`, `completeSequence(s)`, `getLatestPhoto` |
| `grid.ts` | lettura e scorrimento della griglia, ricerca delle tessere, selezione e conteggio |
| `trash.ts` | `moveToTrash`, `trashSelection`, `trashBlock`, `trashSequence`, `readTrashedIds`, `runDeletionPhase` |
| `index.ts` | entry point: argomenti, ciclo principale, riepilogo, `finally` con chiusura del browser e di exiftool |
| `setup.ts` | entry point del login |

- Le dipendenze vanno in una sola direzione: `index` → `trash` → `viewer` → `grid`, con `viewer` → `download` e `trash` → `grid`, poi `download` → `deletion`/`mediaDate`/`moveFile`/`config`/`types`. `viewer` importa da `grid` (`getLatestPhoto` usa la griglia). Non ci sono cicli. Lo stato del run, cioè le opzioni e il contatore delle sequenze, passa come parametro invece di vivere in variabili di modulo.
- Lo spostamento è meccanico: stessi nomi di funzione, stessi commenti, stesso ordine delle operazioni. Una funzione cambia firma solo se serve a togliere uno stato globale, per esempio `deleteAfterDownload`.

### 4. Tipi delle strutture persistenti
`.pending-deletion.json` viene letto con `JSON.parse` e quindi è `unknown`. `loadRegistry` lo restituisce come `RegistryEntry[]` dopo il controllo che fa già (array di oggetti con `url`), senza validazioni nuove che potrebbero rifiutare registri oggi accettati. I campi opzionali, come `sequence`, `complete` e `photos`, sono opzionali anche nel tipo.
- *Alternativa*: uno schema con zod. È una dipendenza in più e potrebbe rifiutare voci che oggi passano, quindi fuori ambito.

### 5. `moveFile.ts` al posto di `move-file`
Riproduce la semantica di move-file 3 usata oggi:
1. il default di `overwrite` è `true`, come in move-file; `downloadPhoto` passa `false` esplicito al primo tentativo;
2. con `overwrite: false`, se la destinazione esiste, lancia un errore prima di toccare il sorgente;
3. crea la cartella di destinazione con `mkdir({ recursive: true })`;
4. prova `fs.rename`; con `EXDEV` fa `copyFile` (con `COPYFILE_EXCL` se `overwrite` è false) e poi `unlink` del sorgente.
- L'implementazione `rename` è iniettabile (parametro opzionale), così il test può simulare `EXDEV` senza due filesystem.
- *Alternativa*: tenere `move-file` 4. L'utente ha scelto di rimuoverlo: la logica è di circa 20 righe e il caso tra filesystem diversi viene coperto da test.

### 6. Dipendenze
- Runtime: `playwright` e `playwright-core` 1.35.1 esatte (vedi note: con le versioni nuove Google rifiuta il login), `playwright-extra` ^4.3.6, `puppeteer-extra-plugin-stealth` ^2.11.2, `exiftool-vendored` ^39, `user-agents` ^2 (ESM, con i tipi inclusi).
- Dev: `typescript` ~6.0 (con la tilde per non salire alla 6.1, che typescript-eslint non supporta), `tsx` ^4, `@types/node` ^22 (allineato al minimo di `engines`), `eslint` ^10, `typescript-eslint` ^8, `prettier` ^3, `eslint-config-prettier` ^10.
- Rimossi: `standard`, `pino`, `move-file`.
- `engines.node`: `>=22`.

### 7. Lint e formattazione
- `eslint.config.js` in formato flat: `typescript-eslint` `recommendedTypeChecked` con `projectService`, poi `eslint-config-prettier` per ultimo, così che ESLint non controlli lo stile. Le regole che segnalano pattern voluti, per esempio `no-floating-promises` sull'IIFE principale, si risolvono nel codice (`void main()`), non disattivandole.
- `.prettierrc`: `semi: false`, `singleQuote: true`, `trailingComma: 'none'`, `printWidth: 120`, `arrowParens: 'avoid'`. È lo stile attuale e il valore 120 evita di andare a capo in quasi tutte le righe esistenti.
- Script: `lint` (`eslint .`), `format` (`prettier --write .`), `format:check`. Un file `.prettierignore` esclude `openspec/`, `download/`, `session/` e `package-lock.json`.

### 8. Errori in `catch`
Con `strict`, la variabile di `catch` ha tipo `unknown`. Un helper `errorMessage(e: unknown)` e uno `errorCode(e: unknown)` in `deletion.ts` sostituiscono gli accessi diretti a `error.message` ed `error.code`, e i messaggi dei log restano identici.

### 9. Test
I due file diventano `test/mediaDate.test.ts` e `test/deletion.test.ts`, con le stesse asserzioni e cambiando solo gli import e i tipi. Si aggiunge `test/moveFile.test.ts`: spostamento semplice, creazione della cartella, rifiuto della sovrascrittura, sovrascrittura esplicita e fallback su `EXDEV` simulato. `npm test` esegue `tsx --test 'test/**/*.test.ts'`.

## Risks / Trade-offs

- [Cambi di API nelle major di exiftool-vendored (22→39) o user-agents (1→2)] → Si controllano i changelog prima di aggiornare. Il compilatore segnala le firme cambiate, e la verifica manuale dei task confronta la cartella anno/mese di alcuni file campione tra la versione vecchia e quella nuova.
- [Lo spezzettamento di `index.js` introduce regressioni silenziose, per esempio l'ordine delle operazioni o uno stato condiviso perso] → Spostamento meccanico senza riscritture, un modulo alla volta con type-check e test a ogni passo, poi una prova reale headful con e senza `--delete-after-download` su pochi elementi.
- [`moveFile` interno diverso da move-file nei casi limite] → Test dedicati, incluso `EXDEV` simulato. Se la copia fallisce a metà, la destinazione parziale viene rimossa e il sorgente resta intatto. In ogni caso `verifyDownload` controlla la dimensione prima che l'elemento diventi cancellabile.
- [Tipi incompleti di `playwright-extra`] → Si usano i tipi di `playwright` (`Page`, `BrowserContext`) per tutto il codice, e i tipi di playwright-extra servono solo in `browser.ts`.
- [TypeScript bloccato alla 6.0 per typescript-eslint] → È accettato: si potrà passare alla 7 quando typescript-eslint la supporterà.
- [BREAKING: comandi cambiati] → README aggiornato. I file di stato restano compatibili (vedi spec `tool-invocation`).

## Migration Plan

1. L'utente aggiorna il checkout, lancia `npm install` con Node ≥22 e usa `npm start` al posto di `node index.js`.
2. Non serve alcuna migrazione dei dati: `session/`, `.lastdone`, `.pending-deletion.json`, `deleted.log` e `download/` vengono riusati così come sono.
3. Rollback: tornare al commit precedente e rilanciare `npm install`. I file di stato restano compatibili in entrambe le direzioni, perché il formato non cambia.

## Note di implementazione

- **1.1 Changelog delle dipendenze** (verificato sui tipi installati: exiftool-vendored 39.6.0, user-agents 2.1.280). Le API usate non cambiano approccio: `exiftool.read(path)` e `exiftool.end(gracefully?)` esistono ancora, `UserAgent` accetta `Filter` (oggetto con `platform`/`deviceCategory`) e ha `toString()`. `user-agents` 2 è ESM con i tipi inclusi e l'export di default è la classe. I campi `year`/`month`/`day` delle date EXIF vanno confermati dal compilatore al task 2.2/3.2.
- **1.2** `npm install` termina senza errori di peer dependency (TypeScript ~6.0.3, ESLint 10.17).
- **1.3** Il tsconfig ha anche `allowJs` perché `eslint.config.js` deve far parte del progetto per il linting tipizzato (`projectService`). `@eslint/js` è stato aggiunto alle devDependencies, perché `eslint.config.js` lo importa direttamente.
- **2.3** `compareSelection` accetta ancora `null` tra gli id del registro (come in JS, dove un id illeggibile rendeva sempre `mismatch`): nella versione tipizzata il controllo è esplicito (`!registry.has(null)`), quindi `checkSequenceTrash` rifiuta ancora una foto verificata senza id. I test sono 96 `it` come prima (133 test in totale con mediaDate).
- **2.4** `moveFile(source, destination, { overwrite }, deps)`: il quarto parametro opzionale inietta `rename` e `copyFile` (non solo `rename` come nel design §5), così il test può simulare anche la copia che fallisce a metà. Con `overwrite: false` il controllo di esistenza avviene prima di toccare il sorgente (stessa semantica di move-file, nessuna protezione contro una corsa tra controllo e spostamento).
- **3.1** `sleep` sta in `config.ts` insieme alle costanti condivise (`timeoutValue`, `trashDialogTimeout`, percorsi di stato): è l'unico helper non costante, e un modulo `util.ts` solo per questo non vale la pena. `user-agents` 2 si importa come `import UserAgent from 'user-agents'`. `launchBrowser` mantiene la configurazione originale (`channel: 'chromium'`, user agent di `user-agents`, argomenti e viewport di prima). Con Playwright 1.35.1 il Chromium richiesto è quello già installato (vedi "Versione di Playwright").
- **3.4 prima di 3.3**: `getLatestPhoto` (in `viewer.ts`) usa la griglia, quindi `grid.ts` è stato creato per primo. `grid.ts` contiene anche `buildSelection` e i suoi helper (selezione, `openGrid`); le costanti della griglia usate anche dal cestino (`tileSelector`, `scrollChunk`, `maxScrollSteps`, `gridSettleMs`) sono esportate. Gli errori con flag (`tileNotFound`, `unreliableMarks`, `afterConfirm`, `inSequence`) restano creati con `Object.assign(new Error(...), { flag: true })` e letti con l'helper `errorFlag` di `deletion.ts`, senza introdurre classi di errore.
- **3.3** In `visitItem` l'id della foto aperta è `photoIdFromLink(url) ?? ''`: la stringa vuota rappresenta l'id illeggibile (`null` in JS) e mantiene i tipi `string`. Per non cambiare il comportamento, anche la condizione di uscita in `index.ts` usa `photoIdFromLink(latestPhoto) ?? ''` senza il controllo `!== null`: se la foto più recente non ha un id leggibile e l'elemento aperto nemmeno, il ciclo esce come faceva `[null].includes(null)` in JS. `waitForStrip` è nel viewer (la usano anche `completeSequence` e `trashSequence`).
- **3.5** `runDeletionPhase`, `completeSequences`, `completeSequence` e `trashSequence` ricevono i percorsi del registro e del log come parametri (`DeletionPaths`). Grafo degli import verificato: `index` → `trash` → `viewer`/`grid`, `viewer` → `grid`/`download`, poi `download` → `deletion`/`mediaDate`/`moveFile`/`config`/`types` (vedi design §3), nessun ciclo. Nel registro, `localPath` e `size` sono opzionali nel tipo: per una voce singola malformata `verifyDownload` riceve `''`/`0` e riporta `file not found (ENOENT)` invece del `TypeError` di prima (stesso esito: voce non verificata, non cancellata).
- **4.1** Lint e formattazione puliti (`lint`, `format:check`, `typecheck`, `test` tutti a 0). Scelte: (a) in `test/**` la regola `@typescript-eslint/no-floating-promises` è spenta solo per quei file, perché `describe`/`it`/`before`/`after` di `node:test` restituiscono promise che il runner attende da sé (non è una disattivazione globale); (b) le `catch` con variabile inutilizzata diventano `catch {`, e dove l'errore originale viene rilanciato con un messaggio nuovo si aggiunge `{ cause }` (messaggi invariati); (c) la regex dell'HTML in `download.ts` usa `\u202F` invece del carattere letterale (stessa corrispondenza, niente whitespace irregolare); (d) `README.md` è in `.prettierignore` finché non viene riscritto al task 4.2.
- **4.2** README aggiornato (Node ≥22, `npm run setup`, `npm start [-- opzioni]`, sezione Development con test/typecheck/lint/format, promemoria `npx playwright install chromium`). `README.md` resta in `.prettierignore`: il suo stile non è quello del codice e riformattarlo produrrebbe un diff enorme fuori ambito.
- **5.3** `openspec validate refactoring-progetto-in-ts --strict` passa.
- **Versione di Playwright: 1.35.1 esatta (deviazione dal piano iniziale, che prevedeva ^1.66; ora la proposta dice 1.35.1)**. Con Playwright 1.66 (Chromium 161) Google rifiuta il login ("browser non sicuro"), anche provando senza user agent casuale, senza `--enable-automation` e con `channel: 'chrome'`; con Playwright 1.35.1 il login funziona nel checkout principale (segnalato dall'utente); in questo worktree è stato verificato con `npm run setup` e con le prove 5.1 e 5.2 (vedi sotto). Le prove con user agent, `ignoreDefaultArgs` e `channel: 'chrome'` sono state annullate: il codice usa la configurazione originale. `playwright-core@1.35.1` è una dipendenza diretta (anch'essa esatta), altrimenti i tipi di `playwright-extra` non si risolvono con il `playwright-core` annidato. Con i tipi 1.35 `download.path()` può essere `null`: in quel caso il download viene saltato come per un errore. L'aggiornamento di Playwright resta fuori ambito finché il login non funziona con le versioni nuove.
- **5.1 confronto della cartella anno/mese con la versione JS**: lo `getMonthAndYear` di `master` (con exiftool-vendored 22 e `mediaDate.js` di master) e quello di `src/download.ts` (exiftool-vendored 39) sono stati eseguiti sugli stessi 39 file già in `download/`: anno, mese e tipo di data coincidono per tutti (diff vuoto).
- **5.1 verificato con Playwright 1.35.1 e `channel: 'chromium'`** (configurazione finale): `npm run setup` ha permesso il login in `session/` e `npm start -- --headless=false` è partito da una foto indicata dall'utente. 45 `Download Complete`, 7 sequenze (30 foto), 0 incomplete, nessun avviso né errore, uscita con codice 0 dopo "Reached the latest photo". Date `DateTimeOriginal` coerenti con i nomi dei file, cartella `2026/12`. Il formato dei log è quello di prima. `.pending-deletion.json` (`[]`) e `deleted.log` (9 righe) sono rimasti identici a prima del run: nessun elemento registrato o cestinato. Le cartelle anno/mese coincidono con quelle della versione JS (confronto sopra). Nota: `.lastdone` a fine run contiene lo stesso URL di prima del run di 5.1 precedente (`…NSmlo…`), da controllare prima del prossimo run reale.
- **5.2 verificato con Playwright 1.35.1 e `channel: 'chromium'`** (`npm start -- --delete-after-download --headless=false`, partendo dalla foto scelta dall'utente, con foto singole, video e 7 sequenze): scaricati 45 elementi (7 sequenze, 30 foto), poi "Moving 22 item(s) to the Google Photos trash": 42 foto messe nel cestino (di cui le 7 sequenze intere), 3 saltate, 0 fallite, uscita con codice 0. Le 3 saltate sono video che la griglia segna come copertina di una sequenza, con l'avviso previsto ("not moving … it is the cover of a sequence. To download the whole sequence, set .lastdone to an older photo and run again"): restano in `.pending-deletion.json` (3 voci con `downloadedAt`, `url`, `localPath`, `size`) e verranno riprovate al run successivo con `--delete-after-download`. `deleted.log` è passato da 9 a 51 righe, tutte nel formato di prima (`url`, `localPath`, `size`, `deletedAt`, e `sequence` per le foto di una sequenza). Solo gli elementi verificati sono finiti nel cestino. Le foto già scaricate nel run precedente sono state salvate con il suffisso del nome di ripiego (`_1`, `_1_2`, …) perché la destinazione esisteva, come nella versione JS. Le foto sono nel cestino di Google Foto e recuperabili da lì; `.lastdone` va riportato alla foto più vecchia ancora in libreria prima del prossimo run.
- **Video mai cestinati (bug già presente in JS, corretto)**: nel run 5.2 i 3 video restavano in `.pending-deletion.json` con l'avviso "it is the cover of a sequence". Causa: la tessera della griglia veniva riconosciuta come sequenza anche solo dalla classe `e37Orb`, ma Google Foto la mette anche su video e animazioni (etichette "Video - …", "Animazione - …"); le sequenze vere hanno sempre nell'etichetta "N foto in sequenza". Il confronto è ora la funzione pura `isSequenceTile(hasClass, label)` in `deletion.ts` (con 3 test, 144 in tutto): l'etichetta di sequenza vale sempre; la classe vale da sola solo se l'etichetta non inizia con video/animazione/animation (resta come segnale per etichette sconosciute, per esempio l'inglese non verificato). `readVisibleTiles` restituisce classe ed etichetta e calcola `marked` in Node. Questa è l'unica deviazione dal "comportamento invariato", voluta e dichiarata in proposta (capability modificata) e nel task 6.1: prima i video non venivano mai cestinati.
- **5.2 ripetuto dopo la correzione** (Playwright 1.35.1, stessa `.lastdone`, dopo che l'utente ha ripristinato le 42 foto dal cestino): i 3 video (`VID_*.mp4`) sono stati messi nel cestino insieme a 31 foto, 34 in tutto, 0 fallite. Rimane 1 voce in `.pending-deletion.json`, la copertina di una raffica da 10 foto: la sua tessera è ancora una sequenza ("10 foto in sequenza") ma in questo run la raffica non è stata riconosciuta come sequenza dal visualizzatore (1 sequenza trovata contro 7 del run precedente: Google Foto, dopo il ripristino dal cestino, non raggruppa più molte delle foto), quindi la copertina non viene cestinata, come previsto dalla garanzia di sicurezza. Prima di questo run `deleted.log` (riferito a foto poi ripristinate) è stato messo da parte, perché il controllo "la foto di `.lastdone` è già stata cestinata" rifiutava il run; il nuovo log ha 34 righe nel formato di prima.
