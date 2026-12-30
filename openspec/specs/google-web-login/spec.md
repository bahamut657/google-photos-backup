# google-web-login Specification

## Purpose

Permette a ogni persona di collegare il proprio account Google al profilo dal browser del proprio dispositivo, senza usare lo schermo o il terminale del server.

## Requirements

### Requirement: Collegamento dell'account dalla pagina
La pagina SHALL permettere di collegare l'account Google mostrando il browser del server aperto su Google Foto e inoltrandogli clic, tocchi, scorrimento e testo dell'utente. La sessione ottenuta SHALL essere salvata nella cartella del profilo e riusata dai run successivi.

#### Scenario: Primo collegamento
- **GIVEN** un profilo senza sessione Google
- **WHEN** l'utente preme "Collega Google Foto" e completa l'accesso a Google nella pagina
- **THEN** il profilo risulta collegato
- **AND** i run successivi non chiedono un nuovo accesso

#### Scenario: Accesso dal telefono
- **WHEN** l'utente completa il collegamento da un telefono, con la tastiera a schermo
- **THEN** può inserire e correggere il testo e confermarlo come da un computer

#### Scenario: Verifica in due passaggi
- **WHEN** Google chiede una conferma sul telefono o un codice
- **THEN** l'utente può completarla e il collegamento prosegue

### Requirement: Riconoscimento dell'accesso riuscito
Il sistema SHALL considerare collegato un profilo solo quando il browser del server mostra la libreria di Google Foto dell'utente. A quel punto SHALL chiudere il browser da solo e aggiornare la pagina.

#### Scenario: Accesso abbandonato
- **WHEN** l'utente chiude il collegamento prima di completare l'accesso a Google
- **THEN** il browser del server viene chiuso
- **AND** il profilo non risulta collegato

### Requirement: Collegamento riservato al proprio profilo
Le immagini del browser SHALL essere visibili e i comandi SHALL essere accettati solo per l'utente entrato nel profilo che ha aperto il collegamento.

#### Scenario: Altro utente durante il collegamento
- **GIVEN** `anna` sta collegando il proprio account
- **WHEN** un utente entrato come `papo` richiede le immagini o invia testo
- **THEN** non riceve le immagini di `anna` e il testo non arriva al suo browser

### Requirement: Riservatezza di quanto digitato
Il sistema non SHALL scrivere su disco o nei log il testo digitato e le immagini del browser durante il collegamento.

#### Scenario: Controllo dopo un accesso
- **WHEN** l'utente ha completato il collegamento
- **THEN** la password di Google non compare in alcun log o file scritto dall'app

### Requirement: Chiusura per inattività
Il sistema SHALL chiudere il browser del collegamento dopo 10 minuti senza comandi dell'utente.

#### Scenario: Pagina dimenticata aperta
- **WHEN** passano 10 minuti senza comandi
- **THEN** il browser del server viene chiuso e la pagina invita a ricominciare

### Requirement: Collegamento e run mai insieme
Per uno stesso profilo il sistema non SHALL tenere aperti insieme il browser del collegamento e un run o una ricerca del punto di partenza.

#### Scenario: Collegamento durante un run
- **GIVEN** un run di `anna` attivo o in coda
- **WHEN** `anna` prova a collegare di nuovo l'account
- **THEN** la richiesta è rifiutata con un messaggio che ne spiega il motivo

### Requirement: Sessione scaduta
Quando un run o una ricerca trova la sessione Google assente o scaduta, la pagina SHALL indicarlo e proporre di collegare di nuovo l'account. Punto di avanzamento e registro delle cancellazioni non SHALL cambiare.

#### Scenario: Run con sessione scaduta
- **GIVEN** un profilo la cui sessione Google è scaduta
- **WHEN** l'utente avvia un run
- **THEN** il run termina senza scaricare né cancellare nulla
- **AND** la pagina propone "Collega Google Foto"
