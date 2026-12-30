# household-profiles Specification

## Purpose

Definisce i profili delle persone di casa: come l'amministratore li gestisce, come si accede e come i dati di ciascuno restano separati da quelli degli altri.

## Requirements

### Requirement: Gestione dei profili da parte dell'amministratore
Il sistema SHALL offrire sul server un comando per creare un profilo, elencare i profili, reimpostare una password e rimuovere un profilo. La pagina web non SHALL permettere di creare o rimuovere profili.

#### Scenario: Nuovo profilo
- **WHEN** l'amministratore crea il profilo `anna` e ne inserisce la password
- **THEN** `anna` può accedere alla pagina senza riavviare il server
- **AND** il profilo ha una propria cartella di lavoro

#### Scenario: Profilo già esistente
- **GIVEN** il profilo `anna`
- **WHEN** l'amministratore prova a creare di nuovo `anna`
- **THEN** il comando termina con un errore e non modifica il profilo né la sua password

#### Scenario: Cartella di lavoro già presente
- **GIVEN** una cartella di lavoro `papo` copiata da un'installazione precedente e nessun profilo `papo`
- **WHEN** l'amministratore crea il profilo `papo`
- **THEN** il profilo usa i file già presenti senza modificarli

#### Scenario: Rimozione
- **WHEN** l'amministratore rimuove il profilo `anna`
- **THEN** `anna` non può più accedere
- **AND** la sua cartella di lavoro, foto comprese, resta sul server

### Requirement: Nome del profilo valido
Il nome di un profilo SHALL contenere solo lettere minuscole senza accenti, cifre e trattini, iniziare con una lettera o una cifra e avere al massimo 32 caratteri. Ogni altro nome SHALL essere rifiutato.

#### Scenario: Nome che uscirebbe dalla cartella dei profili
- **WHEN** l'amministratore prova a creare il profilo `../papo`
- **THEN** il comando termina con un errore e non crea alcun file

### Requirement: Accesso con password
La pagina SHALL richiedere la scelta del profilo e la sua password prima di mostrare dati o accettare comandi. L'accesso SHALL scadere dopo 7 giorni o quando l'utente esce.

#### Scenario: Password corretta
- **WHEN** l'utente sceglie `anna` e inserisce la password corretta
- **THEN** vede la pagina del profilo `anna`

#### Scenario: Password errata
- **WHEN** l'utente inserisce una password errata
- **THEN** l'accesso è negato e non viene mostrato alcun dato del profilo

#### Scenario: Richiesta senza accesso
- **WHEN** arriva una richiesta di dati o un comando senza un accesso valido
- **THEN** il server la rifiuta senza eseguirla

### Requirement: Blocco dei tentativi ripetuti
Dopo 5 password errate consecutive per lo stesso profilo, il sistema SHALL rifiutare nuovi tentativi per quel profilo per 60 secondi. Gli accessi già aperti non SHALL essere interrotti.

#### Scenario: Troppi tentativi
- **GIVEN** 5 password errate consecutive per `anna`
- **WHEN** arriva un altro tentativo entro 60 secondi, anche con la password corretta
- **THEN** il tentativo è rifiutato con un messaggio che invita ad aspettare

### Requirement: Password reimpostata o profilo rimosso
Quando l'amministratore reimposta la password di un profilo o lo rimuove, il sistema SHALL chiudere tutti gli accessi già aperti di quel profilo.

#### Scenario: Password reimpostata
- **GIVEN** `anna` ha la pagina aperta sul telefono
- **WHEN** l'amministratore reimposta la password di `anna`
- **THEN** la richiesta successiva dal telefono è rifiutata e viene chiesto di nuovo l'accesso

### Requirement: Password conservate in modo non reversibile
Il sistema SHALL conservare solo un'impronta non reversibile e con sale di ogni password, e non SHALL scrivere password nei log.

#### Scenario: Lettura del file dei profili
- **WHEN** qualcuno legge il file dei profili sul server
- **THEN** non vi trova alcuna password in chiaro

### Requirement: Cartella di lavoro separata
Ogni profilo SHALL avere una cartella di lavoro propria con sessione Google, punto di avanzamento, registro delle cancellazioni in sospeso, log delle cancellazioni e foto scaricate. Un run SHALL leggere e scrivere solo nella cartella del proprio profilo.

#### Scenario: Due profili scaricano insieme
- **WHEN** `anna` e `papo` hanno un run attivo nello stesso momento
- **THEN** le foto e i file di stato di ciascuno finiscono solo nella rispettiva cartella

### Requirement: Nessun accesso ai dati degli altri profili
Un utente SHALL poter vedere e comandare solo il proprio profilo. Degli altri SHALL poter conoscere soltanto il nome, mostrato nella pagina di accesso.

#### Scenario: Comando verso un altro profilo
- **GIVEN** un utente entrato come `anna`
- **WHEN** invia una richiesta costruita per leggere o comandare il profilo `papo`
- **THEN** la richiesta non ha effetto su `papo` e non ne rivela stato, log o foto
