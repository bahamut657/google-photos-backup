# Spec Delta

## ADDED Requirements

### Requirement: Sessione Google non valida
Quando la sessione Google è assente o scaduta, il tool SHALL terminare prima di scaricare, con un messaggio che chiede di rifare il login e con codice di uscita 3, diverso da quello degli altri errori. I file di stato non SHALL cambiare.

#### Scenario: Sessione scaduta da riga di comando
- **GIVEN** una sessione Google scaduta
- **WHEN** l'utente lancia `npm start`
- **THEN** il tool chiede di rifare il login e termina con codice 3
- **AND** `.lastdone` e `.pending-deletion.json` restano invariati

## MODIFIED Requirements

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
