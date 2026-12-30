# tool-invocation Specification

## Purpose

Definisce come l'utente installa, configura e avvia il tool: login nella sessione del browser, download con le opzioni da riga di comando, esecuzione dei test e versione minima di Node.js richiesta.

## Requirements

### Requirement: Versione minima di Node.js
Il progetto SHALL dichiarare in `package.json` che richiede Node.js 22 o successivo. Con le dipendenze installate, il tool SHALL girare su Node.js 22 e successivi senza un passo di compilazione separato.

#### Scenario: Node.js supportato
- **GIVEN** Node.js 22 o successivo e le dipendenze installate con `npm install`
- **WHEN** l'utente lancia uno dei comandi npm del tool
- **THEN** il comando parte senza che prima serva un comando di build

#### Scenario: Node.js non supportato
- **GIVEN** una versione di Node.js precedente alla 22
- **WHEN** l'utente lancia `npm install`
- **THEN** npm segnala che la versione di Node.js non soddisfa il requisito `engines` del progetto

### Requirement: Login nella sessione del browser
Il comando `npm run setup` SHALL aprire un browser visibile su Google Foto e usare la cartella di sessione persistente `session/`, così che l'utente faccia il login una volta sola e i run successivi la riusino.

#### Scenario: Primo login
- **WHEN** l'utente lancia `npm run setup`
- **THEN** si apre un browser visibile su `https://photos.google.com/`
- **AND** il terminale chiede di chiudere il browser dopo aver fatto il login

#### Scenario: Sessione già esistente
- **GIVEN** una cartella `session/` creata con la versione JavaScript del tool
- **WHEN** l'utente lancia `npm start`
- **THEN** il tool riusa la sessione senza chiedere un nuovo login

### Requirement: Avvio del download
Il comando `npm start` SHALL avviare il download in modalità headless. Le opzioni scritte dopo `--` SHALL arrivare al tool con lo stesso significato che avevano con `node index.js`, in qualsiasi ordine.

#### Scenario: Avvio predefinito
- **WHEN** l'utente lancia `npm start`
- **THEN** il tool scarica in modalità headless, senza cancellazione, ripartendo da `.lastdone`

#### Scenario: Opzioni passate al tool
- **WHEN** l'utente lancia `npm start -- --headless=false --delete-after-download`
- **THEN** il browser è visibile
- **AND** la cancellazione dopo il download è attiva

### Requirement: Compatibilità dei file di stato
Il tool SHALL leggere e scrivere `.lastdone`, `.pending-deletion.json`, `deleted.log`, `session/` e `download/<anno>/<mese>/` nello stesso formato e negli stessi percorsi relativi usati dalla versione JavaScript. I percorsi SHALL partire dalla cartella del progetto per i comandi npm e dalla cartella di lavoro del profilo per i run avviati dalla pagina web. Non SHALL servire alcuna conversione dei file.

#### Scenario: Ripresa dopo l'aggiornamento
- **GIVEN** `.lastdone`, `.pending-deletion.json` e `deleted.log` scritti dalla versione JavaScript
- **WHEN** l'utente lancia `npm start -- --delete-after-download`
- **THEN** il tool riparte dalla foto in `.lastdone`
- **AND** tratta le voci in sospeso del registro come prima

#### Scenario: Cartella esistente usata da un profilo
- **GIVEN** `session/`, `.lastdone`, `.pending-deletion.json`, `deleted.log` e `download/` copiati dalla cartella del progetto alla cartella di lavoro di un profilo
- **WHEN** l'utente avvia un run dalla pagina web
- **THEN** il run riparte dalla foto in `.lastdone`
- **AND** ritrova le copie locali delle voci in sospeso del registro

### Requirement: Esecuzione dei test
Il comando `npm test` SHALL eseguire tutti i test automatici del progetto senza un browser e senza accesso a Google Foto, e SHALL terminare con codice diverso da zero se almeno un test fallisce.

#### Scenario: Test superati
- **WHEN** l'utente lancia `npm test` su un checkout pulito con le dipendenze installate
- **THEN** vengono eseguiti i test delle date dei file e della cancellazione
- **AND** il comando termina con codice 0

#### Scenario: Test fallito
- **WHEN** un test fallisce
- **THEN** `npm test` termina con codice diverso da zero e indica il test fallito

### Requirement: Sessione Google non valida
Quando la sessione Google è assente o scaduta, il tool SHALL terminare prima di scaricare, con un messaggio che chiede di rifare il login e con codice di uscita 3, diverso da quello degli altri errori. I file di stato non SHALL cambiare.

#### Scenario: Sessione scaduta da riga di comando
- **GIVEN** una sessione Google scaduta
- **WHEN** l'utente lancia `npm start`
- **THEN** il tool chiede di rifare il login e termina con codice 3
- **AND** `.lastdone` e `.pending-deletion.json` restano invariati
