# Proposal

## Why

Oggi il tool serve una persona alla volta: c'è una sola `session/`, un solo `.lastdone` e un solo registro delle cancellazioni, e per cambiare account bisogna rinominare cartelle a mano e usare la riga di comando. Chi vive in casa deve poter salvare le proprie foto dal browser del proprio dispositivo, senza terminale e senza toccare i dati degli altri.

## What Changes

- Un server web per la LAN di casa, eseguito in Docker, con una pagina in italiano utilizzabile da computer e telefono.
- Un profilo per ogni persona, con nome e password. Ogni profilo ha la propria cartella di lavoro: sessione Google, `.lastdone`, `.pending-deletion.json`, `deleted.log` e `download/`.
- I profili li crea l'amministratore con un comando sul server. Gli altri utenti non usano mai la riga di comando.
- Login a Google dalla pagina web: la pagina mostra il browser del server e gli inoltra tocchi, clic e testo.
- Punto di partenza trovato automaticamente (la foto più vecchia della libreria), da confermare, oppure indicato incollando un URL.
- Avvio, stato, log e interruzione dei download dalla pagina. Run di profili diversi in parallelo fino a un limite configurabile (predefinito 2), gli altri in coda.
- Cancellazione dopo il download disponibile dalla pagina, disattivata a ogni avvio e con conferma esplicita.
- HTTPS affidato a un reverse proxy esterno già presente sul server (nel caso d'uso di riferimento, HAProxy). L'app risponde in HTTP solo al proxy.
- Il tool riconosce una sessione Google assente o scaduta e lo segnala con un esito dedicato, invece di un errore generico.
- `npm run setup` e `npm start` continuano a funzionare come oggi nella cartella del progetto.

Fuori ambito: certificati e gestione del reverse proxy, consultare o scaricare le foto dalla pagina, condividere le cartelle (Samba, NAS), accesso da Internet, run pianificati, pagina di amministrazione.

## Capabilities

### New Capabilities
- `household-profiles`: profili di casa, gestione da parte dell'amministratore, accesso con password e isolamento dei dati tra profili.
- `google-web-login`: collegamento dell'account Google di un profilo attraverso la pagina web.
- `web-runs`: punto di partenza, avvio, coda, stato, interruzione e cancellazione opzionale dei run dalla pagina web.
- `lan-server`: installazione in Docker, pubblicazione dietro un reverse proxy HTTPS, persistenza dei dati e comportamento ai riavvii.

### Modified Capabilities
- `tool-invocation`: i percorsi dei file di stato sono relativi alla cartella del progetto per i comandi npm e alla cartella del profilo per i run web; nuovo esito per la sessione Google non valida.

## Impact

- **Codice**: nuova cartella `src/server/` (server, autenticazione, coda, pagine), nuovi processi per login e ricerca del punto di partenza, comando di gestione dei profili. Modifiche limitate a `src/index.ts` (esito della sessione, notifiche di avanzamento) e `src/grid.ts` (ricerca della foto più vecchia). La logica di download e di cancellazione non cambia.
- **Dipendenze**: nessuna nuova dipendenza npm; `tsx` passa da `devDependencies` a `dependencies`. Playwright resta alla 1.35.1.
- **Sistema**: nuovi `Dockerfile` e `compose.yaml`, un volume dati e una porta HTTP locale, a cui si collega il reverse proxy dell'amministratore.
- **Sicurezza**: il server conserva le sessioni Google di più persone; chi amministra il PC può accedervi.
- **Dati esistenti**: le cartelle attuali si possono copiare in un profilo senza conversione.
