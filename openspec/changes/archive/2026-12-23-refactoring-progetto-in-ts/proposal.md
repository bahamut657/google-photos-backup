# Proposal

## Why

Il progetto è scritto in JavaScript senza tipi: `index.js` supera le 1000 righe e passa in giro strutture come le voci del registro, le sequenze e le date EXIF senza un contratto. Così ogni modifica è fragile. Anche le dipendenze sono ferme a versioni vecchie: exiftool-vendored 22 contro 39, user-agents 1 contro 2, `standard` non supporta TypeScript e `pino` è dichiarato ma mai usato. Convertire il codice in TypeScript e aggiornare la toolchain rende il codice verificabile dal compilatore e allineato agli standard attuali.

## What Changes

- **Conversione in TypeScript** di tutto il codice (`index.js`, `deletion.js`, `mediaDate.js`, `setup.js`) e dei test, con `strict` attivo. I sorgenti vanno in `src/`, i test in `test/` come `.ts`.
- **Suddivisione di `index.js`** in moduli coesi dentro `src/` (avvio del browser, download, visualizzatore e sequenze, griglia e selezione, fase di cancellazione, entry point). Il comportamento non cambia, con una sola eccezione: la correzione descritta sotto.
- **Esecuzione con `tsx`**, senza passo di build. **BREAKING**: i comandi `node index.js` e `node setup.js` sono sostituiti da script npm:
  - `npm run setup`: login nella sessione del browser
  - `npm start`: download, con le opzioni passate dopo `--`, per esempio `npm start -- --headless=false --delete-after-download`
  - `npm test`: test con `node:test` eseguiti tramite tsx
  - `npm run typecheck`, `npm run lint`, `npm run format`
- **Aggiornamento delle dipendenze** all'ultima major: exiftool-vendored 39 e user-agents 2. Playwright resta alla 1.35.1 (fissata esatta, insieme a `playwright-core`): con le versioni più recenti Google rifiuta il login. **Rimozione** di `pino`, che non è usato, e di `move-file`, sostituito da un helper interno basato su `node:fs` che conserva la stessa semantica: crea le cartelle, gestisce lo spostamento tra filesystem diversi e rifiuta la sovrascrittura salvo richiesta esplicita.
- **Toolchain**: TypeScript 6.0, ESLint 10 con typescript-eslint al posto di `standard`, e Prettier con lo stile attuale (niente punto e virgola, apici singoli, 2 spazi). Si aggiunge `engines.node >= 22`, richiesto da exiftool-vendored 39.
- **Correzione di un bug trovato nelle prove reali** (già presente nella versione JavaScript): nella griglia di Google Foto le tessere di video e animazioni hanno la stessa classe delle sequenze, quindi i video venivano presi per copertine di sequenza e non finivano mai nel cestino con `--delete-after-download`. Una sequenza ora si riconosce dall'etichetta "N foto in sequenza" (funzione `isSequenceTile`); la classe da sola non basta per video e animazioni. È l'unica modifica funzionale della change: è stata tenuta qui perché emersa dalla prova 5.2 su questo codice.
- **README** aggiornato con i nuovi comandi e i requisiti.

**Fuori ambito**: nuove funzionalità, modifiche ai selettori e ai testi dell'interfaccia di Google Foto, cambi di formato a `.pending-deletion.json`, `deleted.log` e `.lastdone`, pubblicazione su npm, CI.

## Capabilities

### New Capabilities
- `tool-invocation`: come si installa e si avvia il tool (setup della sessione, download, opzioni da riga di comando, test), più la versione minima di Node.js richiesta.

### Modified Capabilities
- `post-download-deletion`: gli scenari del requisito "Opt-in deletion switch" citano `node index.js`. Diventano gli equivalenti `npm start -- …`, mentre il comportamento dello switch resta lo stesso.
- `post-download-deletion`: il requisito "Unrecognized sequences never enter the block" precisa che la tessera di un video o di un'animazione non è una sequenza (nuovo scenario "Video in the registry").

## Impact

- **Codice**: tutti i file `.js` della root e di `test/` vengono sostituiti da file `.ts` in `src/` e `test/`.
- **Dipendenze**: `package.json` e `package-lock.json` cambiano. Si aggiungono `typescript`, `tsx`, `@types/node`, `eslint`, `typescript-eslint`, `prettier` e `eslint-config-prettier`. Si rimuovono `standard`, `pino` e `move-file`.
- **Configurazione**: nuovi `tsconfig.json`, `eslint.config.js` e `.prettierrc`.
- **Utenti**: devono usare i comandi npm al posto di `node index.js` e `node setup.js`, e avere Node.js 22 o successivo. I file di stato esistenti (`session/`, `.lastdone`, `.pending-deletion.json`, `deleted.log`, `download/`) restano validi senza migrazione.
