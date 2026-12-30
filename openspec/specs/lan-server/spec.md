# lan-server Specification

## Purpose

Definisce come l'app viene installata e resa disponibile sulla rete di casa, come si affida a un reverse proxy per la cifratura e come conserva i dati tra riavvii e aggiornamenti.

## Requirements

### Requirement: Installazione in Docker
Il progetto SHALL fornire una configurazione Docker Compose che avvia il server con tutto il necessario, browser compreso, e lo riavvia insieme a Docker. I requisiti sul PC SHALL essere solo Docker con Compose su architettura x86-64 e un reverse proxy HTTPS.

#### Scenario: Primo avvio
- **GIVEN** il reverse proxy configurato per inoltrare all'app
- **WHEN** l'amministratore lancia `docker compose up -d --build`
- **THEN** la pagina di accesso è raggiungibile in HTTPS dagli altri dispositivi della LAN

#### Scenario: Riavvio del PC
- **GIVEN** il server avviato e Docker attivo all'accensione
- **WHEN** il PC viene riavviato
- **THEN** la pagina torna disponibile senza comandi

### Requirement: HTTPS affidato a un reverse proxy
Il server SHALL rispondere in HTTP e affidare HTTPS e certificati a un reverse proxy esterno. Per impostazione predefinita SHALL essere raggiungibile solo dal PC che lo ospita, così che gli altri dispositivi passino dal proxy.

#### Scenario: Accesso attraverso il proxy
- **GIVEN** un reverse proxy HTTPS sullo stesso PC che inoltra all'app
- **WHEN** un dispositivo della LAN apre l'indirizzo pubblico
- **THEN** può entrare nel profilo e usare tutte le funzioni, collegamento a Google compreso

#### Scenario: Accesso diretto dalla LAN
- **GIVEN** la configurazione predefinita
- **WHEN** un altro dispositivo della LAN prova a collegarsi direttamente alla porta dell'app
- **THEN** la connessione non riesce

### Requirement: Indirizzo pubblico configurato
L'amministratore SHALL indicare l'indirizzo pubblico HTTPS dell'app. Senza un indirizzo HTTPS valido il server SHALL terminare all'avvio con un messaggio che spiega cosa configurare; l'unica eccezione SHALL essere un indirizzo `http://localhost`, per lo sviluppo.

#### Scenario: Indirizzo mancante o non cifrato
- **WHEN** il server parte senza indirizzo pubblico o con `http://foto.casa.lan`
- **THEN** termina con un errore che nomina l'impostazione da correggere

### Requirement: Accesso valido solo in HTTPS
Con un indirizzo pubblico HTTPS, il browser dell'utente SHALL inviare la prova dell'accesso solo su connessioni cifrate.

#### Scenario: Pagina aperta in HTTP
- **GIVEN** un utente entrato attraverso l'indirizzo HTTPS
- **WHEN** apre lo stesso nome host in HTTP
- **THEN** il browser non invia la prova dell'accesso

### Requirement: Richieste da altri siti rifiutate
Il server SHALL rifiutare i comandi inviati da pagine con un'origine diversa dall'indirizzo pubblico configurato, anche se l'utente ha un accesso valido.

#### Scenario: Sito esterno
- **GIVEN** un utente entrato nel proprio profilo
- **WHEN** un altro sito aperto nello stesso browser prova ad avviare un run
- **THEN** il server rifiuta la richiesta

### Requirement: Dati conservati fuori dal container
Profili e cartelle di lavoro SHALL stare in una cartella dati del PC scelta dall'amministratore, e SHALL restare intatti quando il container viene ricreato o aggiornato. I file SHALL appartenere all'utente del PC configurato.

#### Scenario: Aggiornamento dell'app
- **GIVEN** profili collegati a Google e foto scaricate
- **WHEN** l'amministratore ricostruisce e ricrea il container
- **THEN** gli utenti ritrovano profili, account collegati, avanzamento e foto

### Requirement: Arresto e riavvio del server
All'arresto il server SHALL interrompere le attività in corso e chiudere i browser. Al riavvio non SHALL riprendere da solo run o code, e SHALL mostrare come interrotto il run che era attivo.

#### Scenario: Arresto con un run attivo
- **GIVEN** un run attivo
- **WHEN** il server viene arrestato e riavviato
- **THEN** la pagina mostra il run come interrotto
- **AND** l'utente può riavviarlo dall'ultimo avanzamento salvato

#### Scenario: Arresto improvviso
- **GIVEN** un container terminato senza preavviso durante un run
- **WHEN** viene ricreato e l'utente avvia un nuovo run
- **THEN** il run parte senza che l'amministratore debba rimuovere file di blocco del browser
