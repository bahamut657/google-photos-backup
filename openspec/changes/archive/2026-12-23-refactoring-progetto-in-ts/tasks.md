# Tasks

## 1. Toolchain e dipendenze

- [x] 1.1 Leggere i changelog di exiftool-vendored (22→39) e user-agents (1→2) per le API usate (`exiftool.read`, `exiftool.end`, i campi `year`/`month`/`day` delle date EXIF, il costruttore `UserAgent` con i filtri `platform`/`deviceCategory`, `toString()`), annotare in design.md eventuali differenze e verificare che non cambino l'approccio
- [x] 1.2 Aggiornare `package.json`: dipendenze e devDependencies come da design §6, rimuovere `standard`, `pino` e `move-file`, aggiungere `engines.node: ">=22"`, cambiare `main` in `src/index.ts`, aggiungere gli script `start`, `setup`, `test`, `typecheck`, `lint`, `format` e `format:check`; verificare che `npm install` termini senza errori di peer dependency
- [x] 1.3 Aggiungere `tsconfig.json` (design §2), `eslint.config.js` (§7), `.prettierrc` e `.prettierignore`; verificare con `npx tsc --showConfig` che le opzioni siano applicate e che `npx prettier --check .prettierrc` funzioni

## 2. Moduli puri e test

- [x] 2.1 Creare `src/types.ts` con i tipi condivisi (voce del registro, voce di sequenza, foto, esito di verifica, striscia, elemento visitato, data risolta) ricavati dall'uso reale in `deletion.js` e `index.js`; verificare che `npm run typecheck` passi
- [x] 2.2 Convertire `mediaDate.js` in `src/mediaDate.ts` e `test/mediaDate.test.js` in `test/mediaDate.test.ts` con le stesse asserzioni; verificare che `npm test` e `npm run typecheck` passino
- [x] 2.3 Convertire `deletion.js` in `src/deletion.ts` aggiungendo `errorMessage`/`errorCode` (design §8), e `test/deletion.test.js` in `test/deletion.test.ts` con le stesse asserzioni; verificare che `npm test` passi con lo stesso numero di test di prima e che un registro `.pending-deletion.json` della versione JS venga caricato dal test di `loadRegistry`
- [x] 2.4 Implementare `src/moveFile.ts` (design §5) con `test/moveFile.test.ts`: spostamento semplice, creazione della cartella, rifiuto di `overwrite: false` con il sorgente intatto, sovrascrittura di default, fallback `EXDEV` con `rename` iniettato, copia fallita a metà con la destinazione rimossa e il sorgente intatto; verificare che `npm test` passi

## 3. Suddivisione di index.js e setup.js

- [x] 3.1 Creare `src/config.ts` e `src/browser.ts` (`launchBrowser`), convertire `setup.js` in `src/setup.ts` che usa `launchBrowser`; verificare con `npm run typecheck` e lanciando `npm run setup`, che deve aprire Google Foto in un browser visibile riusando `session/`
- [x] 3.2 Creare `src/progress.ts` e `src/download.ts` (`downloadPhoto`, `getMonthAndYear`, `validatePath`) usando `moveFile.ts` al posto di `move-file`; verificare che `npm run typecheck` passi
- [x] 3.3 Creare `src/viewer.ts` (striscia, sequenze, navigazione, `getLatestPhoto`) spostando il codice senza riscriverlo; verificare che `npm run typecheck` passi
- [x] 3.4 Creare `src/grid.ts` (scansione della griglia, tessere, selezione); verificare che `npm run typecheck` passi
- [x] 3.5 Creare `src/trash.ts` (cestino singolo, in blocco, delle sequenze, `runDeletionPhase`) passando i percorsi e lo stato come parametri; verificare che `npm run typecheck` passi e che non ci siano import circolari (`grep` degli import: dipendenze solo nella direzione di design §3)
- [x] 3.6 Creare `src/index.ts` con il ciclo principale (`void main()`), il riepilogo delle sequenze e il `finally` che chiude browser ed exiftool; rimuovere i file `.js` della root e di `test/`; verificare che `git ls-files '*.js'` elenchi solo `eslint.config.js`, che `npm run typecheck` passi senza `any` espliciti né `@ts-ignore` non motivati, e che `npm test` passi

## 4. Lint, formattazione e documentazione

- [x] 4.1 Lanciare `npm run format` e correggere tutti gli errori di `npm run lint` nel codice, senza disattivare regole globalmente; verificare che `npm run lint`, `npm run format:check`, `npm run typecheck` e `npm test` terminino tutti con codice 0
- [x] 4.2 Aggiornare `README.md`: requisito Node.js ≥22, `npm run setup`, `npm start`, `npm start -- --headless=false`, `npm start -- --delete-after-download`, `npm test` e i nuovi script di sviluppo, al posto di `node index.js`/`node setup.js`; verificare con `grep -n "node index.js\|node setup.js" README.md` che non restino riferimenti ai vecchi comandi

## 5. Verifica di integrazione

- [x] 5.1 Prova reale senza cancellazione: con `session/` e `.lastdone` esistenti, puntare `.lastdone` a una foto vicina alla più recente e lanciare `npm start -- --headless=false`; verificare che i log abbiano lo stesso formato di prima, che i file finiscano in `download/<anno>/<mese>/` corretti (confrontando alcuni campioni con la cartella assegnata dalla versione JS) e che nessun elemento venga registrato o cestinato
- [x] 5.2 Prova reale con `npm start -- --delete-after-download --headless=false` su pochi elementi, inclusa almeno una sequenza se disponibile; verificare che `.pending-deletion.json` e `deleted.log` abbiano lo stesso formato di prima e che solo gli elementi verificati finiscano nel cestino
- [x] 5.3 Lanciare `openspec validate refactoring-progetto-in-ts --strict` e verificare che passi

## 6. Correzione dei video mai cestinati

- [x] 6.1 Correggere il riconoscimento delle tessere di sequenza (`isSequenceTile` in `src/deletion.ts`, usata da `readVisibleTiles`): video e animazioni non sono sequenze, con test dedicati e il nuovo scenario "Video in the registry" nel delta di `post-download-deletion`; verificare con `npm test` e con una prova reale (`--delete-after-download`) che i video finiscano nel cestino

## Workflow follow-up

- Archiviare la change con `/opsx:archive` dopo la revisione, così che il delta di `post-download-deletion` e la nuova spec `tool-invocation` vengano riportati nelle spec principali.
