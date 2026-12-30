# web-runs Specification

## Purpose

Definisce come una persona di casa sceglie il punto di partenza, avvia, segue e interrompe il download delle proprie foto dalla pagina web, cancellazione opzionale compresa.

## Requirements

### Requirement: Ricerca automatica del punto di partenza
La pagina SHALL permettere di cercare la foto più vecchia della libreria e SHALL mostrarne data e link. La foto trovata SHALL diventare il punto di partenza solo dopo la conferma dell'utente.

#### Scenario: Foto trovata e confermata
- **GIVEN** un profilo collegato e senza punto di partenza
- **WHEN** l'utente avvia la ricerca e conferma la foto proposta
- **THEN** quella foto diventa il punto di partenza e il download può essere avviato

#### Scenario: Foto non confermata
- **WHEN** l'utente rifiuta la foto proposta
- **THEN** il punto di partenza precedente, se c'è, resta invariato

#### Scenario: Ricerca non riuscita
- **WHEN** la fine della libreria non viene raggiunta o la libreria è vuota
- **THEN** la pagina spiega l'esito e non propone alcuna foto
- **AND** l'utente può incollare un URL

### Requirement: Punto di partenza indicato a mano
La pagina SHALL permettere di incollare l'URL di una foto della propria libreria, nella forma `https://photos.google.com/photo/<id>` con o senza indice dell'account. Ogni altro indirizzo SHALL essere rifiutato senza modificare il punto di partenza.

#### Scenario: URL con indice dell'account
- **WHEN** l'utente incolla `https://photos.google.com/u/1/photo/ABC`
- **THEN** il punto di partenza diventa la foto `ABC`

#### Scenario: Indirizzo non valido
- **WHEN** l'utente incolla l'indirizzo di un altro sito, di un album o di un link condiviso
- **THEN** la pagina mostra un errore con un esempio di URL valido

### Requirement: Avvio del download dalla pagina
La pagina SHALL permettere di avviare il download quando il profilo è collegato e ha un punto di partenza valido. Il run SHALL comportarsi come `npm start` eseguito nella cartella del profilo.

#### Scenario: Run incrementale
- **GIVEN** un run precedente terminato regolarmente
- **WHEN** l'utente preme "Avvia"
- **THEN** il download riparte dall'ultima foto salvata

#### Scenario: Prerequisiti mancanti
- **GIVEN** un profilo non collegato o senza punto di partenza
- **WHEN** l'utente apre la pagina
- **THEN** l'avvio non è disponibile e la pagina indica il passo mancante

#### Scenario: Punto di partenza salvato non valido
- **GIVEN** una cartella di lavoro il cui `.lastdone` non contiene l'indirizzo di una foto, perché copiato o modificato a mano
- **WHEN** l'utente apre la pagina o arriva una richiesta di avvio
- **THEN** l'avvio non è disponibile o è rifiutato, e la pagina chiede di scegliere un nuovo punto di partenza

### Requirement: Punto di partenza già nel cestino
Se il punto di partenza è stato spostato nel cestino da un run precedente, la pagina SHALL indicarlo prima dell'avvio e proporre di cercarne o incollarne uno nuovo.

#### Scenario: Dopo un run con cancellazione
- **GIVEN** un run che ha spostato nel cestino anche l'ultima foto salvata
- **WHEN** l'utente torna sulla pagina
- **THEN** l'avvio non è disponibile finché non viene scelto un nuovo punto di partenza

### Requirement: Cancellazione dopo il download con conferma
La pagina SHALL offrire la cancellazione dopo il download come opzione disattivata a ogni avvio. Se attivata, SHALL chiedere una conferma esplicita che spieghi cosa finirà nel cestino di Google Foto. Il run confermato SHALL seguire le stesse regole di `--delete-after-download`.

#### Scenario: Avvio senza opzione
- **WHEN** l'utente avvia il download senza attivare l'opzione
- **THEN** nessun elemento viene registrato per la cancellazione né rimosso da Google Foto

#### Scenario: Conferma annullata
- **WHEN** l'utente attiva l'opzione e annulla la conferma
- **THEN** non parte alcun run

#### Scenario: Richiesta senza conferma
- **WHEN** al server arriva una richiesta di avvio con cancellazione ma senza conferma
- **THEN** il server la rifiuta e non avvia alcun run

#### Scenario: Avvio successivo
- **GIVEN** un run precedente con cancellazione confermata
- **WHEN** l'utente prepara un nuovo avvio
- **THEN** l'opzione è di nuovo disattivata

### Requirement: Una sola attività per profilo
Per ogni profilo il sistema SHALL accettare al massimo un'attività alla volta, attiva o in coda, tra run e ricerca del punto di partenza.

#### Scenario: Doppio avvio
- **GIVEN** un run di `anna` attivo o in coda
- **WHEN** `anna` preme "Avvia" da un secondo dispositivo
- **THEN** non parte un secondo run e la pagina mostra quello esistente

### Requirement: Limite di attività contemporanee
Il sistema SHALL eseguire contemporaneamente run e ricerche di profili diversi fino a un limite configurabile dall'amministratore, predefinito 2. Le altre richieste SHALL attendere in coda in ordine di arrivo e partire da sole.

#### Scenario: Limite raggiunto
- **GIVEN** due run attivi e il limite predefinito
- **WHEN** un terzo utente avvia il download
- **THEN** la sua pagina mostra che è in coda e la posizione
- **AND** il run parte da solo quando uno dei due termina

#### Scenario: Uscita dalla coda
- **WHEN** l'utente annulla una richiesta in coda
- **THEN** la richiesta viene tolta dalla coda e non parte

### Requirement: Stato del run
La pagina SHALL mostrare fase, numero di elementi visitati, ultime righe del log ed esito dell'ultimo run del profilo. Il run SHALL proseguire anche se l'utente chiude la pagina.

#### Scenario: Pagina riaperta
- **GIVEN** un run avviato dal telefono
- **WHEN** l'utente chiude la pagina e la riapre dal computer
- **THEN** vede lo stato aggiornato dello stesso run

#### Scenario: Run terminato
- **WHEN** un run termina
- **THEN** la pagina mostra se è completato, interrotto o fallito
- **AND** per un run completato mostra sequenze incomplete ed elementi spostati nel cestino, saltati e falliti

### Requirement: Interruzione dalla pagina
L'utente SHALL poter interrompere il proprio run durante il download. Un run interrotto non SHALL cancellare nulla e il run successivo SHALL riprendere dall'ultimo avanzamento salvato.

#### Scenario: Interruzione durante il download
- **WHEN** l'utente preme "Interrompi" durante il download
- **THEN** il run si ferma, il suo browser viene chiuso e l'esito è "interrotto"

#### Scenario: Cancellazione in corso
- **GIVEN** un run che sta spostando elementi nel cestino
- **WHEN** l'utente guarda la pagina
- **THEN** l'interruzione non è disponibile e la pagina ne spiega il motivo
