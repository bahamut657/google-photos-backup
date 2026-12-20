# Design

## Context

Motivazione in proposal.md (Why). Stato attuale rilevante:

- Il ciclo di download in `index.js` scarica l'elemento aperto (`downloadPhoto`, scorciatoia Shift+D), poi clicca la freccia sinistra del visualizzatore e aspetta che l'URL cambi. Termina quando l'URL coincide con quello di `getLatestPhoto` (prima tessera della griglia).
- `downloadPhoto` lascia Shift premuto; le funzioni di cancellazione lo rilasciano prima di agire.
- Il registro `.pending-deletion.json` è un array di `{ url, localPath, size, downloadedAt }`, con chiave `url`.
- La cancellazione seleziona in blocco le tessere, confronta gli id e conferma una volta. Se fallisce, passa a `moveToTrash`, una foto alla volta.

Fatti sull'interfaccia e loro origine:

| Fatto | Origine |
|---|---|
| Aprendo una sequenza compare una striscia di miniature; le frecce saltano all'elemento successivo della galleria | riferito dall'utente |
| Passando da una foto all'altra della sequenza l'URL `/photo/<id>` cambia | riferito dall'utente |
| Cestinare in blocco la copertina porta nel cestino tutta la sequenza | osservato dall'utente con l'app |
| Nel visualizzatore `#` apre un menu ("Tutte le N foto" / "Solo foto corrente") senza `role="dialog"` | verificato dal vivo nella change `velocizzare-cancellazione` |
| Striscia, indicatore sulla tessera, menu di gruppo | osservati il 2026-12-20, vedi sotto |

Osservato nel visualizzatore il 2026-12-20 (interfaccia in italiano, sequenze da 4, 6, 10 e 17 foto e foto singole):

- Le miniature sono `[role="button"]` con `aria-label` che inizia con "Miniatura". Le etichette cambiano con il tipo: "Miniatura serie di foto a raffica (2/4 totali)", con "- Foto principale" sulla copertina, e "Miniatura della serie di foto simili (2/6in totale)", con "- foto di copertina". In comune hanno "Miniatura", "serie di foto" e `(i/N`.
- L'id di ogni foto è nel markup della miniatura (attributo `jslog`, `8:<id>;`) e coincide con l'id dell'URL dopo il clic.
- Nessuna virtualizzazione fino a 17 foto: tutte le miniature sono nel DOM. Oltre 17 non è stato osservato.
- La striscia compare entro circa 0,5 s, sia con `goto` sia arrivando con la freccia. Le foto singole non hanno miniature.
- Dopo il clic su una miniatura il focus resta lì e Shift+D non scarica nulla. Dopo `blur()`, oppure aprendo l'URL interno con `goto`, scarica la foto mostrata.
- In griglia il link della tessera di una sequenza ha `aria-label` "Serie di foto a raffica - … - N foto in sequenza" (o "Serie di foto simili - …"). Il suo id è quello della prima miniatura.
- `#` su una foto di una sequenza apre un `UL[role="menu"]` con un testo di avviso, `menuitem` "Tutte le N foto" e "Solo foto corrente".
- **Scegliere "Tutte le N foto" cestina subito: non segue nessun dialogo.** Provato con la rete tagliata: compare "Impossibile eseguire l'eliminazione" e la sequenza resta intera.
- La freccia porta alla copertina anche arrivando dall'elemento più vecchio. Dalla copertina, la freccia sinistra porta all'elemento più recente e la destra al più vecchio.
- **Da una foto interna le frecce sono nascoste e non navigano** (né con clic da codice né con la tastiera). Dopo `goto` alla copertina la freccia funziona di nuovo.

Il terzo fatto spiega il problema: il controllo per id attuale non basta, perché la griglia espone solo l'id della copertina e l'insieme "coincide" anche se la tessera vale 16 foto.

## Goals / Non-Goals

**Goals:**
- Nessuna foto di una sequenza finisce nel cestino senza copia locale verificata, anche se un singolo selettore di Google Foto smette di funzionare.
- Il percorso delle foto singole resta com'è, in velocità e comportamento.

**Non-Goals:**
- Accelerare la cancellazione delle sequenze raggruppandole.
- Supportare lingue dell'interfaccia diverse da italiano e inglese.

## Decisions

**1. Riconoscimento dopo il download della foto aperta.** La striscia può comparire in ritardo rispetto alla foto. Il tool scarica prima l'elemento aperto e poi cerca la striscia: il tempo del download fa da attesa e le foto singole non rallentano.
- Alternativa: attesa fissa prima di ogni download. Scartata: costerebbe secondi su ogni foto singola.
- **Corretta il 2026-12-20.** Il download non basta come attesa: arrivando con la freccia è finito in 172 ms, la striscia è comparsa dopo 400–800 ms e la sequenza è passata per foto singola. Ora un elemento è considerato singolo solo se la striscia manca dopo 1,5 s dalla sua apertura. Il download conta in quei 1,5 s, quindi una foto singola scaricata in fretta aspetta fino a circa 1,3 s in più: l'obiettivo "stessa velocità" non è più pieno.

**2. Gli id si ricavano visitando le miniature.** Si rilascia Shift, si clicca ogni miniatura in ordine, si aspetta che URL e foto siano stabili e si legge l'id dall'URL. La miniatura già attiva non cambia URL e va gestita a parte. L'elenco è completo solo se gli id distinti sono tanti quante le miniature; se la striscia è virtualizzata va scorsa fino in fondo. Se 1.1 mostra che gli id sono già nel markup, si leggono da lì e il clic serve solo ad aprire la foto.
- Prima di ogni download si controlla che l'URL sia quello atteso, e lo si ricontrolla dopo. Se è diverso, il file resta su disco ma la foto conta come mancante.

**3. Ritorno alla copertina prima di proseguire.** A fine sequenza il tool riapre con `page.goto` l'URL da cui è entrato, poi clicca la freccia come oggi. È lo stesso meccanismo usato per partire da `.lastdone`, quindi già collaudato. `.lastdone` e il confronto con l'ultima foto usano l'URL di ingresso, non `page.url()`. Il ciclo termina se l'id dell'ultima foto è l'id di ingresso **o** uno degli id della sequenza, così funziona anche con `.lastdone` su una foto interna.

**4. Voce di registro per sequenza.** Una sola voce, scritta quando la visita è finita:

```json
{
  "url": "<url di ingresso>",
  "sequence": {
    "complete": true,
    "total": 16,
    "photos": [{ "url": "...", "localPath": "...", "size": 123 }]
  },
  "downloadedAt": "..."
}
```

Le voci senza `sequence` sono foto singole, comprese quelle già esistenti. L'inserimento elimina ogni voce che condivide un id con la nuova. `total` è `null` se il numero non è leggibile, e in quel caso `complete` è `false`.
- Alternativa: una voce per foto con un campo `sequenceId`. Scartata: un'interruzione o una modifica parziale lascerebbe un gruppo che sembra completo.

**5. Ordine della fase di cancellazione.** (a) completamento delle sequenze incomplete, un tentativo ciascuna; (b) ricontrollo locale; (c) blocco delle foto singole; (d) sequenze complete, una alla volta; (e) riepilogo.

**6. Sequenze cestinate dal visualizzatore, non dalla griglia.** Per ogni sequenza: si apre l'URL di ingresso, si rileggono gli id e li si confronta con il registro, si preme `#`, si legge N da "Tutte le N foto" e si sceglie quella voce solo se N coincide. Quella scelta è la conferma: non segue nessun dialogo, quindi tutti i controlli vengono prima. Se invece compare un dialogo, si chiude con Escape. "Solo foto corrente" non viene mai scelta.
- Motivo: N è un conteggio dichiarato da Google, indipendente dalla nostra lettura della striscia. Nella griglia non c'è un controllo equivalente.
- Alternativa: lasciare le sequenze complete nel blocco. Sarebbe più veloce, ma una foto aggiunta alla sequenza dopo il download verrebbe cestinata senza copia.
- Costo: una pagina e una conferma per sequenza.
- Esito incerto dopo la conferma: si legge la pagina del cestino e la sequenza conta come cestinata solo se ci sono tutti gli id.

**7. Due segnali indipendenti a protezione del blocco.** Il visualizzatore può classificare per errore una sequenza come foto singola. La griglia dà un secondo segnale, l'indicatore sulla tessera, letto durante la scansione completa che già avviene prima del cestino:
- tessera con indicatore: mai nel blocco. Se il registro la conosce come foto singola, la voce resta in sospeso con un avviso;
- sequenza del registro la cui tessera è in griglia senza indicatore: il lettore dell'indicatore è inaffidabile, niente blocco. Le foto singole passano a `moveToTrash`, dove una sequenza apre il menu di gruppo e non viene mai confermata.

**8. Dove va il codice.** In `deletion.js`, puro e testato: costruzione e inserimento delle voci di sequenza, completezza, elenco delle foto mancanti, confronto degli id, lettura di N dal menu, esclusione delle tessere con indicatore. In `index.js`: selettori in costanti, visita della striscia, menu di gruppo.

**9. Log di cancellazione.** Una riga per foto, con un campo `sequence` che contiene l'URL di ingresso. `isTrashed` cerca per `url`, quindi il blocco su `.lastdone` funziona anche per le foto interne senza modifiche. Tutte le righe si scrivono prima di togliere la voce dal registro.

## Risks / Trade-offs

- [Visualizzatore e griglia smettono entrambi di segnalare le sequenze, e il registro non ne contiene nessuna che lo riveli] → Rischio residuo: una copertina potrebbe entrare nel blocco. Le foto restano recuperabili dal cestino. Il riepilogo stampa sempre il numero di sequenze, così uno 0 inatteso si nota; il README lo segnala.
- [La striscia compare dopo il controllo] → La sequenza sembra una foto singola: l'indicatore in griglia ne impedisce la cancellazione. In un run senza switch si perderebbe il download delle foto interne; l'attività 1.1 misura il ritardo.
- [Senza lo switch le foto mancanti non vengono ritentate] → Come oggi per le foto singole: il registro esiste solo con lo switch. Il riepilogo elenca le sequenze incomplete.
- [Sequenza visitata di nuovo, per interruzione o perché punto di partenza] → File duplicati con suffisso `_1`, come già accade per la foto iniziale.
- [La pagina del cestino potrebbe mostrare la sequenza come una sola tessera] → In caso di esito incerto la voce resta in sospeso: mai un falso positivo, al più un avviso da risolvere a mano.
- [Un selettore cambia] → Sequenza incompleta o cestino fallito: nulla viene cancellato.

## Migration Plan

Nessuna migrazione: il registro esistente resta leggibile. Le copertine già registrate da versioni precedenti restano in sospeso finché la sequenza non viene riscaricata, reimpostando `.lastdone` a un elemento precedente.

Rollback: prima di tornare alla versione precedente, togliere dal registro le voci con `sequence`. Il codice vecchio non le conosce: non avendo `localPath`, il ricontrollo locale non può approvarle.

## Note di implementazione

**Decisioni dopo 1.1 e 1.2 (2026-12-20).** Indicatore e N esistono: le decisioni 6 e 7 restano. Cambiano questi dettagli:

- Decisione 2: gli id si leggono dal `jslog` delle miniature. N si legge da `(i/N` e l'elenco è completo solo se gli id distinti sono N. Ogni foto si apre con `goto` sul suo URL, senza clic sulle miniature (così non c'è il problema del focus).
- Decisione 3: a fine sequenza si riapre la **copertina** (la miniatura etichettata "foto di copertina" o "Foto principale", non sempre la prima: vedi la prova dal vivo del 2026-12-21), non l'URL di ingresso, perché da una foto interna le frecce non funzionano. `.lastdone` continua a ricevere l'URL di ingresso.
- Decisione 6: scegliere "Tutte le N foto" è l'azione di cestino.
- L'account usato per le prove ha una libreria reale (oltre 700 elementi, 236 sequenze): le verifiche che cestinano foto richiedono un via libera esplicito.

**Ordine delle attività (2026-12-19).** Le attività 2.1–2.5 (logica pura, con test) sono state fatte prima di 1.1 e 1.2: la sessione Google in `./session` è scaduta (anche con le impostazioni di avvio di `index.js` si arriva alla pagina pubblica di Google Foto), quindi l'interfaccia non è stata ispezionata. I fatti "non noti" della tabella in Context restano tali. Se 1.2 mostra che l'indicatore o N non esistono, le decisioni 6 e 7 e le funzioni `checkSequenceTrash`, `parseGroupCount` e `applySequenceMarks` vanno riviste.

**Funzioni in `deletion.js`.** `buildSequenceEntry`, `missingSequenceIds`, `entryIds`, `recheckSequence`, `checkSequenceTrash`, `parseGroupCount`, `applySequenceMarks`. Nessuna è ancora usata da `index.js`, tranne `upsertPending`, che ora sostituisce anche le voci che condividono un id.

- `recheckSequence` non approva una voce incompleta, anche se tutti i suoi file ci sono.
- `parseGroupCount` restituisce `null` anche se il testo propone numeri diversi.
- Una sequenza del registro conta per l'affidabilità dell'indicatore solo se almeno uno dei suoi id è in griglia.

**Conseguenza della decisione 4.** "L'inserimento elimina ogni voce che condivide un id" vale anche per una foto singola: se il visualizzatore non riconosce una sequenza già registrata, la voce singola sostituisce quella di sequenza. La copertina resta protetta solo dall'indicatore in griglia (decisione 7).

**Verifiche dal vivo di 3.x (2026-12-20).** Fatte con una copia di `index.js` in scratchpad, senza la chiamata alla fase di cancellazione; in alcuni run il punto di arrivo era forzato. I task 3.1–3.5 sono un unico intervento sul ciclo di download: il codice è nel commit di 3.1, i commit successivi registrano le verifiche.

- 3.1: sequenze da 4, 6, 10 e 17 foto con il numero corretto; 0 falsi positivi su 11 elementi singoli (uno è un video).
- 3.2: un file per foto in `download/2026/12/`, con `Sequence: photo X of N`. Il caso a cavallo di due mesi non è stato osservato: la cartella si ricava per ogni foto come per le singole. Un errore su una foto non ferma le altre (visto durante l'interruzione di 3.4).
- 3.3: run con sequenze da 6, 4 e 10 seguite da singole (3 sequenze, 20 foto); run che termina sulla sequenza da 4; run che parte da una sua foto interna e prosegue.
- 3.4: con lo switch una voce completa (4 foto); senza switch nessun registro; con Ctrl+C dopo la terza foto `.lastdone` resta al video precedente e la sequenza non è nel registro.
- 3.5: riepilogo visto con 0, 1 e 3 sequenze. Il caso con una sequenza incompleta non è stato provocato dal vivo.

**Verifiche di 4.x (2026-12-20).** Su copie di `index.js` con tutte le azioni di cestino sostituite da un log, con un registro preparato e file locali fittizi. Il codice di 4.1–4.4 è nel commit di 4.1. La tessera di una sequenza si riconosce dalla classe `e37Orb` o dall'etichetta "N foto in sequenza" (quella inglese non è verificata). La fase di cancellazione con pochi elementi ha impiegato 5–7 minuti, quasi tutti per leggere la griglia dell'intera libreria, come prima di questa change.

- 4.1: copertina di una sequenza dentro l'intervallo, registrata come foto singola: deselezionata, voce in sospeso con avviso.
- 4.2: a una voce da 4 mancava una foto; è stata scaricata solo quella e la voce è diventata completa.
- 4.3: con N corretto si arriva alla voce "Tutte le 4 foto"; con N alterato ci si ferma e il menu viene chiuso. L'esito incerto dopo il clic non è stato provocato.
- 4.4: ordine completamento, ricontrollo, blocco, sequenze, riepilogo visto nei log; `npm test` passa. Il registro di sole foto singole è verificato a parte (vedi "Correzioni dalla review"): le prove di 5.x includono tutte una sequenza e non lo coprono.

**Verifiche di 5.x (2026-12-20).** Dal vivo, sui soli 6 elementi creati per la prova (18 foto), con il via libera dell'utente. Le copie di prova rifiutavano ogni azione di cestino su id diversi da quei 18.

- 5.1: 2 foto singole e la sequenza da 10: 12 foto cestinate, id esattamente attesi, 12 righe in `deleted.log` (10 con `sequence`), registro vuoto.
- 5.2: sequenza da 4 con il download di una foto impedito: rimasta intera e nel registro; le 2 foto singole cestinate. In un run successivo senza impedimento (senza registrare nuovi elementi) è stata completata scaricando solo quella foto e cestinata intera.
- 5.3: la copertina della sequenza da 10, registrata come foto singola, non è stata cestinata e ha prodotto l'avviso. Era nello stesso run di 5.2.

Alla fine il cestino conteneva tutti i 18 id; il video e la serie da 6, fuori dalla prova, erano ancora in libreria. La pagina del cestino espone gli id di tutte le foto delle sequenze cestinate. Non provati dal vivo: l'esito incerto di una sequenza, una foto aggiunta a una sequenza dopo il download, l'interfaccia in inglese.

## Correzioni dalla review (2026-12-20)

- **Foto aggiunta e un'altra rimossa (stesso totale).** La voce restava completa e non veniva mai aggiornata. Ora `grownSequenceEntry` la rende incompleta ogni volta che c'è un id in più o il totale cresce, conservando le foto verificate. Il completamento toglie poi quella rimossa.
- **Striscia letta in parte durante il completamento.** Le foto verificate non mostrate venivano tolte dalla voce. Ora si tolgono solo con la striscia letta per intero (`planCompletion`), e una striscia parziale non produce mai una voce completa (`completedSequenceEntry`).
- **Menu di gruppo su una voce singola.** L'avviso ora dice che la sequenza va riscaricata per diventare cancellabile.
- **Fine riga.** `index.js` e `README.md` sono di nuovo CRLF: le modifiche fatte con script li avevano convertiti in LF. I commit intermedi del branch hanno ancora la versione LF; uno squash in fase di merge la toglie dalla storia.

**Verifica offline.** La sessione Google è scaduta e le foto autorizzate erano già nel cestino, quindi queste correzioni e il caso di 4.4 non sono stati provati dal vivo. Con uno script temporaneo sono state eseguite le funzioni di `index.js` con un browser finto:

- sole foto singole, codice di `043729b` contro quello attuale: stesse azioni di cestino, stesso output, stesso `deleted.log` e stesso registro in quattro casi (blocco riuscito con una foto estranea nell'intervallo; blocco fallito con un elemento che fallisce; file locale mancante; selezione che non coincide);
- foto aggiunta e rimossa: cestino rifiutato, voce incompleta con le 3 foto verificate;
- striscia parziale: nessuna foto verificata persa, voce incompleta;
- menu di gruppo: chiuso con Escape, avviso con l'indicazione di riscaricare, voce in sospeso.

La griglia è finta: la lettura delle tessere e la selezione reale non sono coperte da questa verifica.

**Resta aperto.** Se da una sequenza completa viene solo rimossa una foto, senza aggiunte, la voce resta completa e il cestino viene rifiutato a ogni run. Non si perde nulla, ma la sequenza va cestinata a mano.

## Seconda review (2026-12-20)

- **Id non leggibili nella striscia.** Se mancava proprio l'id della foto aperta, la sequenza passava per foto singola senza avviso. Ora una striscia letta solo in parte vale come striscia della foto aperta (`isStripOf`): la voce è incompleta e c'è l'avviso con l'URL.
- **Uscita dalla sequenza (corregge la decisione 3).** `strip.ids[0]` poteva essere una foto interna. La copertina è ora l'id della prima miniatura (`cover`); se è illeggibile si clicca quella miniatura, si legge l'URL e si scarica anche la copertina. Per uscire si provano la copertina e poi l'URL di ingresso, ciascuno per 60 s al massimo, finché la freccia porta fuori dalla sequenza. Se nessuno funziona il run si ferma con un messaggio che dice di impostare `.lastdone` a una foto più recente: la sequenza è già stata registrata e `.lastdone` è aggiornato.
- **Clic su "Tutte le N foto".** È dentro il `try`: dopo un fallimento qualsiasi di `trashSequence` si legge il cestino, e la sequenza conta come cestinata solo se ci sono tutti gli id. Lo stesso controllo copre una sequenza cestinata in un run precedente e rimasta nel registro. Costa una lettura del cestino per ogni sequenza fallita.

**Verifica offline** (funzioni di `index.js` con un browser finto; la sessione Google è scaduta):

- id illeggibile della foto aperta, di tutte le foto, della copertina: sequenza riconosciuta, incompleta, un avviso, uscita riuscita; con tutti gli id leggibili e partenza interna: completa e uscita dalla copertina;
- clic che fallisce dopo aver cestinato e sequenza già nel cestino: 3 righe in `deleted.log` e voce tolta; nulla nel cestino, solo una parte o cestino illeggibile: voce in sospeso.

**Non provato dal vivo.** La nuova uscita dalla sequenza è sul percorso normale di ogni sequenza: va provata con un run prima di considerarla verificata.

**Limite.** Se `jslog` cambiasse formato per tutte le miniature, di ogni sequenza si scaricherebbero solo la foto aperta e la copertina: voce incompleta e avviso, nulla cancellato.

## Prova dal vivo del 2026-12-21 (task 7.4)

Run senza switch, su una copia di prova con la fase di cancellazione disattivata, dopo un nuovo login.

- **Errore trovato.** In una sequenza da 13 foto la copertina era la miniatura 2/13 ("foto di copertina"), non la 1/13. La regola "la copertina è la prima miniatura" era sbagliata: sulla 1/13 la freccia non porta fuori dalla sequenza e il tentativo restava fermo 60 s. Il run era uscito solo perché l'URL di ingresso era la copertina; entrando da una foto interna si sarebbe fermato con l'errore "could not move past the sequence".
- **Correzione.** `parseThumbnails` ricava `cover` dall'etichetta della miniatura (`copertina`, `principale`, `cover`), mai dalla posizione; `findCover` clicca la miniatura con quell'etichetta. Se l'etichetta non c'è, `cover` è `null` e resta l'URL di ingresso. Il controllo della visibilità della freccia non è affidabile (nel browser del tool ha larghezza 0 anche sulla copertina, ma il clic funziona): ci si affida al cambio di URL, atteso al massimo 15 s con `waitUntil: 'commit'` invece di 60 s con `load`.
- **Esito.** Partendo dalla copertina e partendo da una foto interna (1/13): 13 foto scaricate, uscita senza avvisi, run proseguito con foto singole e con due sequenze da 2 (31 file in totale, nessun avviso). 133 test passano.
- **Ancora non provato.** Interfaccia in inglese: le etichette `cover` e `principale` sono ipotesi; senza etichetta si esce dall'URL di ingresso e, se non è la copertina, il run si ferma con il messaggio sopra.
