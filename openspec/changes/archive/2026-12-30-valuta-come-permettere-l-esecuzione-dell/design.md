# Design

## Context

Motivazione e ambito sono in proposal.md. I vincoli che guidano l'approccio:

- `src/config.ts` definisce tutti i percorsi di stato (`./session`, `./download`, `.lastdone`, `.pending-deletion.json`, `deleted.log`) relativi alla cartella corrente. Anche `localPath` nel registro è relativo (`./download/...`).
- `src/index.ts` è un processo a esecuzione singola: opzioni da `process.argv`, `exiftool.end()` alla fine, nessun gestore di segnali proprio. Playwright intercetta SIGTERM e chiude il browser; le chiamate successive falliscono e il processo esce con codice 1.
- Playwright è bloccato alla 1.35.1 perché con versioni più recenti Google rifiuta il login. Il login richiede un browser visibile (`headless: false`), quindi un display.
- Playwright 1.35.1 riconosce Debian solo fino alla 11, ed esiste l'immagine ufficiale `v1.35.1-jammy` (Ubuntu 22.04). Il suo Node è precedente al 22 richiesto dal progetto.
- `tsx` è una devDependency, ma serve a runtime.
- Sul PC è già installato HAProxy, che gestisce HTTPS e certificati.

## Goals / Non-Goals

**Goals:**
- Riusare download e cancellazione senza toccarne la logica.
- Isolare i profili a livello di processo e di cartella, non solo di interfaccia.
- Nessuna nuova dipendenza npm e nessun passo di build per la pagina.

**Non-Goals:**
- Gestire certificati, HTTPS o la configurazione del reverse proxy, a parte un esempio nel README.
- Protezione da chi amministra il PC: può leggere foto e sessioni di tutti.
- Esposizione su Internet, più istanze del server sulla stessa cartella dati, immagini per ARM.

## Decisions

### 1. Un processo figlio per attività, avviato nella cartella del profilo
Il server lancia `src/index.ts` con `child_process.fork`, `cwd` uguale alla cartella del profilo e gli stessi argomenti della riga di comando. I percorsi relativi diventano così per profilo senza modifiche, e una cartella esistente funziona copiandola.
- tsx va caricato con percorso assoluto (`execArgv: ['--import', import.meta.resolve('tsx')]`), perché la cartella corrente non è quella del progetto.
- Un blocco o un crash del browser resta confinato al run. Il server non importa mai Playwright.
- *Alternativa*: passare i percorsi come parametri ed eseguire i run nel server. Tocca quasi tutti i moduli, e `exiftool.end()` e i segnali sarebbero condivisi tra run.
- *Alternativa*: un container per utente. Isolamento migliore, ma servono più porte e la gestione dei profili passerebbe da Compose.

### 2. Struttura
```
src/server/
  index.ts        avvio: server HTTP, arresto
  config.ts       impostazioni dalle variabili d’ambiente
  startPoint.ts   URL incollato, .lastdone
  linking.ts      collegamenti a Google in corso: processo, ultima immagine, scadenza
  routes.ts       API e file statici
  auth.ts         scrypt, accessi, blocco dei tentativi
  profiles.ts     profiles.json, validazione dei nomi, percorsi
  jobs.ts         coda, processi figli, stato
  webState.ts     web-state.json
  profileCli.ts   npm run profile -- add|passwd|list|remove <nome>
  public/         index.html, app.js, style.css (senza framework)
src/events.ts        notifiche al processo padre
src/googleLogin.ts   processo figlio del collegamento
src/loginMessages.ts  comandi e immagini tra server e collegamento
src/findOldest.ts    processo figlio della ricerca

$DATA_DIR/
  profiles.json     nome, sale, impronta (permessi 0600)
  profiles/<nome>/  session/ .lastdone .pending-deletion.json deleted.log download/ web-state.json last-run.log last-search.log
```
`node:http` basta per le poche API; Express non porterebbe vantaggi.

### 3. Notifiche tra processi
`events.ts` espone `report(evento)`, che usa `process.send` se esiste e altrimenti non fa nulla: da riga di comando il comportamento non cambia. `index.ts` notifica fase (`download`, `deletion`), numero di elementi visitati e riepilogo. `runDeletionPhase` restituisce i conteggi che oggi stampa soltanto.
- L'esito dipende dal codice di uscita: 0 completato, 3 sessione non valida, altro fallito. Se è stato il server a fermare il processo, l'esito è "interrotto".
- stdout e stderr vanno in `last-run.log`, riscritto a ogni run; la pagina ne mostra le ultime 200 righe. La ricerca scrive in `last-search.log` e ha un proprio esito, così non cancella quelli dell'ultimo run.
- *Alternativa*: interpretare il testo dei log. Si romperebbe a ogni ritocco dei messaggi.

### 4. Riconoscimento della sessione non valida
Dopo `goto('https://photos.google.com')`, se l'host finale non è `photos.google.com` la sessione non è valida: messaggio, notifica e `process.exitCode = 3`, passando dal `finally` esistente. La regola è una funzione pura, condivisa dai tre processi. Gli indirizzi reali a cui Google rimanda vanno verificati dal vivo (task 2.2).

### 5. Login a Google: immagini via CDP e input via richieste HTTP
`googleLogin.ts` apre il browser visibile su un display virtuale (Xvfb, avviato dal container). Prende le immagini con `Page.startScreencast` e le passa al server via IPC. La pagina le ottiene con una richiesta che resta in attesa dell'immagine successiva, al massimo 20 secondi per restare sotto i timeout abituali dei proxy, e invia clic, scorrimento, tasti e testo con POST in sequenza.
- Il testo passa da un campo di input reale, così funziona la tastiera del telefono; Invio, Tab e Backspace sono pulsanti e tasti dedicati.
- Il processo segue l'ultima scheda aperta e termina da solo quando compare la griglia di Google Foto (`tileSelector`) o la libreria vuota.
- Il server tiene in memoria solo l'ultima immagine e non registra mai gli eventi di input.
- Senza sessione, Google Foto mostra una pagina di presentazione: il processo apre direttamente l'accesso di `accounts.google.com` con ritorno a Google Foto.
- Se la pagina che chiede il collegamento è stretta, il browser usa 480×720 invece di 1280×720: su un telefono il testo sarebbe illeggibile.
- La libreria vuota non ha tessere: vale come collegata la pagina principale di `photos.google.com` rimasta senza tessere per 10 secondi. Non provata con un account vuoto.
- La scadenza di 10 minuti è del server, che chiude il processo. `DEBUG` è tolto dall'ambiente del processo, perché Playwright potrebbe scrivere nei log il testo digitato.
- Verifica dal vivo (task 7.2): una stringa di prova digitata e inviata nella pagina di accesso non compare in `DATA_DIR`, in `/tmp` del container né nei log.
- *Alternativa*: noVNC con x11vnc. È collaudato, ma richiede un display per utente, un proxy WebSocket e gestisce male la tastiera dei telefoni.
- *WebSocket scartato*: servirebbero una dipendenza in più e timeout dedicati nel proxy (`timeout tunnel` in HAProxy).

### 6. Accesso
- Password con `crypto.scrypt`, sale casuale per profilo e confronto a tempo costante.
- Cookie con token casuale: `HttpOnly`, `Secure`, `SameSite=Strict`, 7 giorni. Gli accessi stanno in memoria, quindi un riavvio del server li chiude.
- Il profilo si ricava solo dall'accesso: nessuna API accetta il nome del profilo, tranne l'entrata.
- Ogni accesso ricorda l'impronta della password. Il server rilegge `profiles.json` quando cambia, quindi password reimpostate e profili rimossi hanno effetto senza riavvio.
- I POST richiedono un `Origin` uguale a quello di `PUBLIC_URL`. Il confronto non dipende da `Host` o `X-Forwarded-*`, che un proxy può riscrivere o un client falsificare. La pagina ha una Content-Security-Policy limitata a sé stessa e inserisce i log solo come testo.
- Il blocco dei tentativi è per profilo, non per IP: dietro il proxy e la rete di Docker le connessioni arrivano tutte dallo stesso IP.

### 7. HTTPS delegato al reverse proxy
L'app ascolta in HTTP e Compose pubblica la porta solo su `127.0.0.1`. HTTPS, certificati e reindirizzamento da HTTP spettano al proxy, HAProxy nel caso di riferimento. L'app non dipende da un proxy specifico.
- `PUBLIC_URL` (per esempio `https://foto.casa.lan`) è obbligatorio e serve al controllo di `Origin`. Il cookie è sempre `Secure`; con `http://localhost` si omette, solo per lo sviluppo.
- Fuori da Docker il server ascolta solo su `127.0.0.1` (`LISTEN_ADDRESS`); l'immagine imposta `0.0.0.0`, ed è Compose a limitare la porta.
- L'app va pubblicata alla radice di un nome host dedicato, non in un sottopercorso: cookie e indirizzi restano semplici.
- README: esempio di frontend e backend HAProxy, con `timeout server` di almeno 30 secondi.
- *Alternativa*: HTTPS nell'app con certificato autofirmato. Duplicherebbe ciò che HAProxy fa già e mostrerebbe avvisi sui dispositivi.

### 8. Coda
Una coda FIFO in memoria con `MAX_CONCURRENT_RUNS` (predefinito 2) per run e ricerche. Il collegamento a Google non occupa un posto, perché richiede l'utente presente, ma esclude altre attività dello stesso profilo.
- Interruzione: SIGTERM e, dopo 20 secondi, SIGKILL al gruppo di processi. Durante la fase `deletion` il server la rifiuta, per non fermarsi tra lo spostamento nel cestino e la scrittura in `deleted.log`.
- `web-state.json` conserva stato del collegamento ed esito dell'ultimo run. Un'attività rimasta "attiva" all'avvio del server diventa "interrotta"; una rimasta in coda viene scartata.
- Lo stato del collegamento parte da "sconosciuto": se `session/` ha già contenuto, come in una cartella migrata, il profilo vale come collegato finché un run o una ricerca non dicono il contrario.

### 9. Ricerca della foto più vecchia
`findOldest.ts` apre la griglia, scorre verso il basso finché le tessere visibili non cambiano più, riusa l'attesa e la seconda lettura di `gridEnded`, poi prende l'ultima tessera in basso a destra. Restituisce id e `aria-label`, che contiene la data.
- Se raggiunge il limite di passi non propone nulla: una foto intermedia farebbe saltare senza avviso tutte le precedenti.
- Per lo stesso motivo serve la conferma dell'utente, che vede data e link.
- L'URL incollato viene ridotto a `https://photos.google.com/photo/<id>` dopo il controllo di host, percorso e id. Il browser del server non apre mai un indirizzo arbitrario.
- Anche un `.lastdone` già presente passa lo stesso controllo dell'URL incollato: se non è l'indirizzo di una foto, l'avvio non è disponibile e la pagina lo segnala. Il file non viene modificato, e `npm start` si comporta come prima.
- La pagina scrive `.lastdone` in modo atomico e solo senza attività in corso. L'avvio controlla prima `deleted.log` con `isTrashed`.

### 10. Immagine Docker
Base `mcr.microsoft.com/playwright:v1.35.1-jammy`, con Node 22 copiato dall'immagine ufficiale `node:22`, più `perl` (per exiftool) e `xvfb`. `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`, perché il browser è già nell'immagine.
- Lo script di ingresso avvia Xvfb in background e poi fa `exec node`, così i segnali arrivano al server. `xvfb-run` non li inoltra.
- `compose.yaml`: `init: true`, `restart: unless-stopped`, `stop_grace_period: 40s`, `user: ${PUID}:${PGID}`, `TZ`, `HOME` scrivibile, `hostname` fisso, volume `${DATA_DIR}:/data` e porta `${BIND_ADDRESS:-127.0.0.1}:${PORT:-8080}:8080`.
- All'avvio, prima di accettare richieste, il server rimuove i file `Singleton*` dalle sessioni. Chromium li lascia dopo un arresto brusco e, se cambia il nome host, rifiuta di partire. È sicuro perché in quel momento nessun browser è attivo.
- L'immagine di base contiene il repository nodesource di Node 18, che non esiste più: va rimosso, altrimenti `apt-get update` fallisce.
- Lo script di ingresso rimuove il lock di Xvfb rimasto in `/tmp` dopo un arresto del container, e `/tmp/.X11-unix` è creata nell'immagine perché il container non gira come root.
- *Alternativa*: `node:22-bookworm`. Playwright 1.35.1 non supporta Debian 12.

### 11. Esiti delle verifiche dal vivo
- **Sessione copiata (task 1.2, 29/12/2026)**: una copia di `session/` creata sull'host con `npm run setup` è accettata dal container. `npm start` headless è partito dalla foto più recente, ha scaricato una sequenza di 4 foto ed è terminato regolarmente. La migrazione per copia (Migration Plan, punto 2) funziona, con l'avvio come utente non root e nome host diverso da quello del PC.

- **Sessione assente (task 2.2)**: senza sessione, `photos.google.com` rimanda a `www.google.com/photos/about/`; "Visit Google Photos" porta poi a `accounts.google.com`. `npm start` con `session/` vuota termina con codice 3 senza toccare i file di stato. Anche una sessione realmente scaduta (una copia di un'installazione di un anno prima) rimanda a `www.google.com/photos/about/`.

- **Login da zero nel container (task 1.3, 29/12/2026)**: riuscito con un prototipo di §5 (`Page.startScreencast`, input con `page.mouse` e `page.keyboard`) sul browser visibile su Xvfb. L'utente ha completato l'accesso dal computer e un successivo browser headless ha aperto la libreria con la stessa sessione. L'approccio è confermato. Non ancora provato dal telefono (task 8.3).

- **Ricerca della foto più vecchia (task 5.2)**: sulla libreria della sessione copiata la foto proposta è quella in fondo alla griglia e dal visualizzatore non se ne raggiunge una più vecchia. Con `FIND_MAX_STEPS=2` non viene proposto nulla. La libreria provata è piccola (ricerca di pochi secondi): su una libreria di migliaia di foto resta da osservare. La ricerca scorre a passi di 3000 px e considera finita la griglia quando tessere e posizioni non cambiano più, anche dopo la pausa.

- **Pagina web (task 8.1 e 8.2)**: gli scenari di `web-runs` sono stati provati in Chromium a 1280 e 390 px contro il server reale, con processi figli finti al posto di run e ricerche.

- **HAProxy (task 9.2)**: sul PC di sviluppo HAProxy non risulta installato, a differenza di quanto scritto in Context. L'esempio del README è stato controllato con `haproxy -c` nell'immagine ufficiale `haproxy:lts`.

- **Riavvii con un run reale (task 10.4)**: con `docker compose restart` e con `docker kill` seguito dalla ricreazione, il run risulta interrotto e uno nuovo parte senza interventi. L'arresto ordinato richiede circa un secondo, come l'interruzione dalla pagina. In questa configurazione Chromium non ha lasciato file `Singleton*`; creati a mano, vengono rimossi all'avvio. Dopo un arresto brusco il numero di elementi visitati non è conservato.

- **Login reale dalla pagina (task 7.1, 30/12/2026)**: accesso completato dal telefono attraverso HAProxy in HTTPS; il profilo è risultato collegato e la ricerca e il run successivi hanno riusato la sessione.
- **Una copia della sessione invalida l'originale (task 10.3)**: dopo aver usato per delle prove una copia di `session/`, l'originale sul PC veniva rifiutata, mentre la copia funzionava ancora. La causa più probabile è il rinnovo dei cookie nella copia; non è stata verificata in modo isolato. Conseguenze: la migrazione è un trasferimento, non una copia in uso parallelo, e per tornare a `npm start` (Migration Plan, punto 3) va ricopiata indietro anche `session/`, oppure va rifatto `npm run setup`.

- **Cancellazione dalla pagina (task 10.3, 30/12/2026)**: con la conferma, una sequenza di 4 foto è stata scaricata e spostata nel cestino (4 spostate, 0 saltate, 0 fallite). Le 4 foto sono nel cestino di Google Foto e non più in libreria, sono in `deleted.log`, il registro è vuoto e la pagina chiede un nuovo punto di partenza.

- **Telefono (task 8.3)**: login completato da un telefono Android con la vista a 480×720. iPhone non provato, perché non disponibile per la prova.

- **Attraverso HAProxy (task 10.1)**: HAProxy in un container temporaneo (rete dell'host, certificato autofirmato, indirizzo IP del PC). Accesso, comandi e collegamento a Google dal telefono senza errori né timeout; cookie `Secure`; porta dell'app non raggiungibile dalla LAN. Il proxy definitivo dell'utente non è stato provato.

- **Due profili e limite a 1 (task 10.2)**: con due account reali, il secondo run (avviato dal telefono) è rimasto in coda in posizione 1 ed è partito da solo un secondo dopo lo stop del primo (avviato dal PC). Pagina chiusa e riaperta: stato ritrovato. File di stato e foto separati, nessun contenuto in comune.
- **Da indagare, fuori da questa change**: il run di `jo` del task 10.2 è poi fallito con "could not move past the sequence" su una sequenza di 3 foto del 22/12, dopo averne attraversate diverse. La logica di download e del visualizzatore è identica a `master`; non è stato verificato se succeda anche da riga di comando sul PC.

- **Correzioni dalla review**: oltre al controllo di `.lastdone` (§9), il messaggio di un aggiornamento automatico fallito ora sparisce al primo aggiornamento riuscito. Il rifiuto di un comando resta visibile.

## Risks / Trade-offs
- [L'arresto del server interrompe anche un run che sta spostando nel cestino, e un elemento potrebbe non finire in `deleted.log`] → Accettato: il registro resta in sospeso e il run successivo riconosce che l'elemento è già nel cestino, lo annota e lo toglie dal registro (regola già esistente). Il rifiuto di "Interrompi" vale per l'utente, non per l'arresto del server.

- [Google rifiuta il login dal browser nel container] → Si verifica per primo (task 1.3), prima di costruire il resto. In caso di esito negativo ci si ferma e si rivede l'approccio con l'utente.
- [Porta HTTP esposta sulla LAN cambiando `BIND_ADDRESS`: le password viaggerebbero in chiaro fino all'app] → Predefinito `127.0.0.1`; README: cambiarlo solo se il proxy è su un'altra macchina, limitando la porta a quella macchina con il firewall.
- [`PUBLIC_URL` diverso dall'indirizzo usato: i comandi vengono rifiutati] → Messaggio di errore che indica l'indirizzo atteso.
- [Passkey e chiavi di sicurezza non funzionano in un browser remoto] → La pagina suggerisce "Prova un altro metodo", per esempio la conferma sul telefono.
- [Le sessioni Google di tutta la famiglia stanno su un PC] → Permessi 0700 sulle cartelle dei profili; README: condividere solo `download/`, mai la cartella del profilo.
- [La ricerca si ferma prima della fine su una connessione lenta] → Attesa e seconda lettura, limite senza proposta, conferma con la data.
- [Chiunque sulla LAN può bloccare per 60 secondi l'accesso a un profilo] → Accettato: gli accessi già aperti non ne risentono.
- [Il disco si riempie con più utenti] → I download non riusciti non diventano cancellabili, regola già esistente. Quote fuori ambito.
- [La cancellazione è verificata solo con l'interfaccia italiana] → Limite già esistente: gli elementi restano in sospeso. README aggiornato.

## Migration Plan

1. L'amministratore imposta `.env` (`DATA_DIR`, `PUBLIC_URL`, `PUID`, `PGID`, `TZ`), lancia `docker compose up -d --build` e aggiunge in HAProxy un backend verso `127.0.0.1:8080`.
2. Per ogni installazione esistente copia, a tool fermo, `session/`, `.lastdone`, `.pending-deletion.json`, `deleted.log` e `download/` in `$DATA_DIR/profiles/<nome>/`, poi crea il profilo e riavvia il container. Se la sessione copiata non viene accettata, basta ricollegare l'account dalla pagina.
3. Ritorno indietro: `docker compose down` e rimozione del backend da HAProxy. Se nel frattempo ci sono stati run web, vanno ricopiati indietro i file di stato aggiornati, `session/` compresa (§11); altrimenti basta `npm run setup`.
