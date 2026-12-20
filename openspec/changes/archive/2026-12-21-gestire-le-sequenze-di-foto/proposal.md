# Proposal

## Why

Google Foto raggruppa le foto simili in sequenze: nella griglia compare solo la copertina, le altre foto si raggiungono aprendola. Oggi il tool scarica la sola copertina, ma con `--delete-after-download` la cancellazione in blocco della copertina porta nel cestino l'intera sequenza: si perdono foto mai salvate in locale.

## What Changes

- **Navigazione e visualizzazione**: quando il tool incontra una sequenza, apre nel browser una per una tutte le sue foto, non solo la copertina, e il log mostra l'avanzamento (es. `Sequence: photo 3 of 16`). Finita la sequenza, riprende dalla foto successiva della galleria.
- **Download**: ogni foto della sequenza viene scaricata e salvata in `download/<anno>/<mese>/` in base alla propria data, come una foto normale. Vale con e senza `--delete-after-download`.
- **Cancellazione tutto o niente**: una sequenza va nel cestino solo se tutte le sue foto hanno una copia locale verificata. Altrimenti resta intera su Google Foto e i download mancanti vengono ritentati prima della cancellazione, nello stesso run e nei successivi run con lo switch.
- **Le sequenze escono dalla selezione in blocco**: vengono cestinate una alla volta dal visualizzatore, con la voce "Tutte le N foto" del menu di gruppo, dopo aver controllato che id e numero coincidano con le foto verificate. Le foto singole continuano a essere cestinate in blocco.
- **Protezione per sequenze non riconosciute**: una tessera che la griglia segnala come sequenza, ma che il registro non conosce come sequenza completa, non entra mai nel blocco. Questo copre anche le voci già in `.pending-deletion.json` da run precedenti.
- Il riepilogo finale riporta quante sequenze sono state trovate, quante foto contenevano e quali sono incomplete.

**Fuori ambito**: recupero automatico delle sequenze già incontrate nei run precedenti (il README spiega come farlo reimpostando `.lastdone`), una galleria per sfogliare le foto in locale, la cancellazione di singole foto di una sequenza.

## Capabilities

### New Capabilities
- `photo-sequences`: riconoscimento delle sequenze, visita e download di tutte le loro foto, ripresa della navigazione e riepilogo.

### Modified Capabilities
- `post-download-deletion`: registrazione delle sequenze nel registro, cancellazione tutto o niente, esclusione delle sequenze dalla selezione in blocco, una voce nel log per ogni foto della sequenza.

## Impact

- `index.js`: ciclo di download, nuovi helper per la striscia di miniature, lettura dell'indicatore di sequenza nelle tessere della griglia, fase di cancellazione.
- `deletion.js`: formato del registro esteso con le voci di sequenza (le voci esistenti restano valide), helper puri per completezza e confronto.
- `.pending-deletion.json` e `deleted.log`: nuovi campi, compatibili con i file esistenti.
- `test/deletion.test.js`, `README.md`.
- I run con molte sequenze durano di più: ogni foto interna viene aperta e scaricata, e ogni sequenza richiede una propria conferma di cancellazione.
- Dipende dall'interfaccia web di Google Foto, che non è un'API stabile. Nessuna nuova dipendenza npm.
