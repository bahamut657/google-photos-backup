# photo-sequences Specification

## Purpose

Definisce come il sistema riconosce le sequenze di foto simili raggruppate da Google Foto, ne apre e scarica tutte le foto e poi riprende la navigazione della galleria, così che il backup non si limiti alla copertina.

## Requirements

### Requirement: Riconoscimento delle sequenze
Per ogni elemento della galleria che apre, il sistema SHALL stabilire se è una foto singola o una sequenza, e nel secondo caso SHALL determinare l'elenco completo degli id delle sue foto, copertina inclusa.

#### Scenario: Elemento singolo
- **WHEN** l'elemento aperto non appartiene a una sequenza
- **THEN** viene scaricato una sola volta, come oggi

#### Scenario: Sequenza
- **WHEN** l'elemento aperto è la copertina di una sequenza di 16 foto
- **THEN** il sistema ricava 16 id distinti, uno dei quali è quello della copertina

#### Scenario: Elenco non leggibile per intero
- **WHEN** l'elemento è una sequenza ma non è possibile leggere tutti gli id delle sue foto
- **THEN** la sequenza è considerata incompleta e viene stampato un avviso con l'URL della copertina
- **AND** le foto raggiungibili vengono comunque scaricate

### Requirement: Visita e download di tutte le foto della sequenza
Il sistema SHALL aprire nel browser ogni foto della sequenza e scaricarla una sola volta, con e senza `--delete-after-download`. Per ogni foto il log SHALL indicare la posizione e il totale.

#### Scenario: Sequenza scaricata per intero
- **GIVEN** una sequenza di 3 foto
- **WHEN** il sistema la incontra durante il ciclo di download
- **THEN** apre e scarica 3 foto distinte
- **AND** il log riporta `photo 1 of 3`, `photo 2 of 3` e `photo 3 of 3`

#### Scenario: Una foto non si scarica
- **GIVEN** una sequenza di 3 foto
- **WHEN** il download della seconda fallisce
- **THEN** viene stampato un avviso e la terza viene scaricata comunque
- **AND** la sequenza è considerata incompleta

#### Scenario: La foto aperta non è quella attesa
- **WHEN** il passaggio a una foto della sequenza non porta alla foto prevista
- **THEN** nessun file viene attribuito a quella foto e la sequenza è considerata incompleta

### Requirement: Destinazione delle foto di una sequenza
Il sistema SHALL salvare ogni foto di una sequenza con le stesse regole delle foto singole: cartella `download/<anno>/<mese>/` ricavata dalla data di quella foto, senza sottocartelle né prefissi dedicati alla sequenza e senza sovrascrivere file esistenti.

#### Scenario: Sequenza a cavallo di due mesi
- **WHEN** una sequenza contiene una foto del 31 marzo 2024 e una del 1 aprile 2024
- **THEN** la prima è salvata in `download/2024/3/` e la seconda in `download/2024/4/`

#### Scenario: Nomi uguali
- **WHEN** due foto della stessa sequenza hanno lo stesso nome file e lo stesso mese
- **THEN** vengono salvati due file distinti, il secondo con un suffisso numerico

### Requirement: Ripresa della navigazione dopo una sequenza
Terminata una sequenza, completa o meno, il sistema SHALL proseguire con l'elemento della galleria adiacente alla sequenza, senza saltare elementi e senza rivisitare la sequenza.

#### Scenario: Elemento successivo
- **GIVEN** una sequenza seguita nella galleria da una foto singola
- **WHEN** il sistema termina la sequenza
- **THEN** l'elemento aperto subito dopo è quella foto singola

#### Scenario: L'ultima foto della libreria è una sequenza
- **GIVEN** l'elemento più recente della libreria è una sequenza
- **WHEN** il sistema la raggiunge
- **THEN** scarica tutte le sue foto e poi termina il ciclo regolarmente

#### Scenario: Il punto di partenza è una sequenza
- **GIVEN** `.lastdone` contiene l'URL di una foto qualsiasi di una sequenza
- **WHEN** il run parte
- **THEN** vengono scaricate tutte le foto della sequenza prima di proseguire

### Requirement: Avanzamento salvato per sequenza
Il sistema SHALL aggiornare `.lastdone` solo quando ha finito di visitare la sequenza, scrivendo l'URL con cui la sequenza è stata aperta dalla galleria.

#### Scenario: Interruzione a metà sequenza
- **WHEN** il processo viene interrotto dopo 5 foto di una sequenza di 16
- **THEN** `.lastdone` indica ancora l'elemento precedente alla sequenza
- **AND** il run successivo visita di nuovo tutta la sequenza

### Requirement: Riepilogo delle sequenze
Al termine regolare del ciclo di download il sistema SHALL stampare quante sequenze ha incontrato, quante foto ne ha scaricato e l'URL di ogni sequenza incompleta.

#### Scenario: Run con una sequenza incompleta
- **WHEN** il run ha incontrato 3 sequenze, una delle quali incompleta
- **THEN** il riepilogo indica 3 sequenze, 1 incompleta, e l'URL di quest'ultima

#### Scenario: Run senza sequenze
- **WHEN** il run non ha incontrato sequenze
- **THEN** il riepilogo indica 0 sequenze
