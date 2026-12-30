# Tasks

## 1. Container e verifica del login

- [x] 1.1 Spostare `tsx` in `dependencies` e creare `Dockerfile`, `.dockerignore` e script di ingresso (design §10); verificare con `docker build` e, nel container, che `node --version` sia ≥22, che `npm test` passi e che exiftool legga i dati di una foto
- [x] 1.2 Verificare che `npm start` in modalità headless funzioni nel container con una copia di una sessione esistente e `.lastdone` vicino alla foto più recente; annotare in design.md se la sessione copiata viene accettata
- [x] 1.3 Verificare con l'utente che un login Google da zero riesca nel browser visibile su Xvfb dentro il container, con un prototipo minimo di immagini e input via CDP; annotare l'esito in design.md e, se Google lo rifiuta, fermarsi e rivedere l'approccio con l'utente

## 2. Adattamenti del tool

- [x] 2.1 Creare `src/events.ts` e notificare da `src/index.ts` fase, elementi visitati e riepilogo; far restituire i conteggi a `runDeletionPhase`; verificare con un test che `report` non faccia nulla senza processo padre e che `npm test` e `npm run typecheck` passino
- [x] 2.2 Riconoscere la sessione non valida (design §4) con messaggio e codice di uscita 3; verificare con test sulla funzione pura e lanciando `npm start` con una `session/` vuota: codice 3, `.lastdone` e registro invariati
- [x] 2.3 Documentare nel README il codice di uscita 3 e il messaggio; verificare che il testo corrisponda all'output reale

## 3. Profili e accesso

- [x] 3.1 Implementare `src/server/profiles.ts` (validazione dei nomi, `profiles.json` atomico con permessi 0600, cartelle 0700, rilettura quando cambia); verificare con test su nomi validi e non validi, `../papo` compreso, duplicati e cartella già presente
- [x] 3.2 Implementare `src/server/auth.ts` (scrypt, accessi di 7 giorni, blocco dopo 5 tentativi per 60 secondi, chiusura degli accessi al cambio di password); verificare con test a orologio simulato per ogni scenario di `household-profiles`
- [x] 3.3 Implementare `src/server/profileCli.ts` e lo script `npm run profile` (`add`, `passwd`, `list`, `remove`) con password non visibile a schermo o letta da stdin; verificare con test che `remove` conservi la cartella e che nessuna password compaia nell'output

## 4. Coda ed esecuzione

- [x] 4.1 Implementare `src/server/jobs.ts`: avvio dei figli nella cartella del profilo, `last-run.log`, esiti, `web-state.json`; verificare con test e un finto processo figlio che gli esiti completato, fallito, interrotto e sessione scaduta siano corretti e che due profili scrivano solo nelle proprie cartelle
- [x] 4.2 Aggiungere coda FIFO, limite `MAX_CONCURRENT_RUNS`, una sola attività per profilo e annullamento in coda; verificare con test sugli scenari "Limite raggiunto", "Uscita dalla coda" e "Doppio avvio"
- [x] 4.3 Aggiungere interruzione (SIGTERM, poi SIGKILL dopo 20 secondi), rifiuto durante la cancellazione, arresto ordinato, stato "interrotto" al riavvio e pulizia dei file `Singleton*`; verificare con test e un figlio che ignora SIGTERM

## 5. Punto di partenza

- [x] 5.1 Implementare la validazione dell'URL incollato, la scrittura atomica di `.lastdone` e il controllo del punto di partenza nel cestino; verificare con test su URL con `/u/1/`, album, link condivisi, altri host e foto presente in `deleted.log`
- [x] 5.2 Implementare `src/findOldest.ts` e la funzione di ricerca in `src/grid.ts` (design §9); verificare su una libreria reale che la foto proposta sia la più vecchia e, abbassando il limite di passi, che non venga proposto nulla

## 6. Server e API

- [x] 6.1 Implementare `src/server/index.ts` e `routes.ts`: HTTP, `PUBLIC_URL` obbligatorio, cookie `Secure`, file statici, intestazioni di sicurezza, controllo di `Origin`, API di accesso, stato, punto di partenza, avvio e interruzione; verificare con test HTTP che senza accesso, con `Origin` esterno o con cancellazione non confermata le richieste siano rifiutate, e che il server non parta con `PUBLIC_URL` mancante o non HTTPS (salvo `http://localhost`)
- [x] 6.2 Verificare con test HTTP l'isolamento: un utente `anna` non ottiene stato, log, immagini o effetti sul profilo `papo` con richieste costruite a mano

## 7. Collegamento a Google

- [x] 7.1 Implementare `src/googleLogin.ts` (design §5) partendo dal prototipo 1.3: immagini, input, ultima scheda, fine automatica, chiusura dopo 10 minuti; verificare con un login reale che la sessione venga riusata da un run
- [x] 7.2 Aggiungere le API del collegamento, limitate al profilo e in esclusione con run e ricerche; verificare con test l'esclusione e la scadenza, e cercando nei file di `DATA_DIR` e nei log un testo di prova digitato, che non deve comparire

## 8. Pagina web

- [x] 8.1 Creare in `src/server/public/` accesso e pagina del profilo: passi mancanti, punto di partenza con ricerca, conferma e URL incollato, avvio, coda, stato, log, esito, interruzione; verificare gli scenari di `web-runs` nel browser, a larghezza di computer e di telefono
- [x] 8.2 Aggiungere l'opzione di cancellazione, disattivata a ogni avvio, con la conferma esplicita; verificare che annullando non parta nulla e che dopo un run l'opzione torni disattivata
- [x] 8.3 Aggiungere la vista del collegamento a Google con campo di testo, tasti dedicati e suggerimento sulle passkey; verificare un login completo da un telefono Android e da un iPhone, se disponibile

## 9. Installazione e documentazione

- [x] 9.1 Creare `compose.yaml` e `.env.example` (design §7, §10); verificare che la porta risponda su `127.0.0.1` e non dall'indirizzo LAN del PC, e che i file su disco appartengano a `PUID:PGID`
- [x] 9.2 Scrivere nel README la sezione sull'uso in LAN: installazione, `.env`, profili, esempio di configurazione HAProxy, migrazione delle cartelle esistenti, aggiornamento, cartelle da condividere e da non condividere, limiti; verificare eseguendo i comandi così come sono scritti e controllando l'esempio con `haproxy -c`

## 10. Verifica di integrazione

- [x] 10.1 Attraverso HAProxy in HTTPS verificare accesso, comandi e collegamento a Google da un altro dispositivo, senza errori di timeout; verificare che il cookie sia `Secure`
- [x] 10.2 Con due profili reali e il limite a 1, avviare entrambi da due dispositivi: verificare coda, partenza automatica, separazione dei file, chiusura e riapertura della pagina
- [x] 10.3 Eseguire un run con cancellazione confermata su pochi elementi; verificare cestino, `deleted.log`, riepilogo e richiesta di un nuovo punto di partenza
- [x] 10.4 Durante un run eseguire prima `docker compose restart` e poi `docker kill` con ricreazione del container; verificare in entrambi i casi lo stato "interrotto" e un nuovo avvio senza interventi manuali
- [x] 10.5 Verificare che `npm run setup` e `npm start` funzionino come prima nella cartella del progetto e che `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check` e `openspec validate valuta-come-permettere-l-esecuzione-dell --strict` terminino con codice 0

## 11. Correzioni dalla review

- [x] 11.1 Controllare con `parsePhotoUrl` anche il `.lastdone` già presente, con stato "non valido", rifiuto di `POST /api/run` e passo mancante nella pagina; verificare con test su testo qualsiasi, altro sito e pagina principale di Google Foto
- [x] 11.2 Cancellare il messaggio di un aggiornamento automatico fallito al primo aggiornamento riuscito, senza togliere il rifiuto di un comando; verificare nel browser con il server irraggiungibile e poi di nuovo raggiungibile
