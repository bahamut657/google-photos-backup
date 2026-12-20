# Tasks

Le prove dal vivo che cestinano foto vanno concordate con l'utente: si usano una copia di prova del tool e sequenze scelte dall'utente, da ripristinare dal cestino al termine.

## 1. Verifica dell'interfaccia (sola lettura, nessuna cancellazione)

- [x] 1.1 Ispezionare nel visualizzatore una sequenza corta, una lunga (oltre 10 foto) e una foto singola: selettore della striscia e delle miniature, presenza degli id nel markup, virtualizzazione, ritardo di comparsa, effetto di Shift+D su una foto interna, arrivo della freccia sinistra dopo il ritorno alla copertina. Verifica: risultati annotati in `design.md` (Context), ognuno indicato come osservato
- [x] 1.2 Ispezionare la griglia e il menu `#`: indicatore di sequenza sulla tessera, corrispondenza tra id della tessera e URL di ingresso, testo del menu in italiano, dialogo dopo "Tutte le N foto" (da chiudere con Annulla). Verifica: risultati annotati in `design.md`; se l'indicatore o N non esistono, fermarsi e rivedere le decisioni 6 e 7 con l'utente

## 2. Helper puri in deletion.js

- [x] 2.1 Costruzione della voce di sequenza e calcolo di `complete` e delle foto mancanti. Verifica: test per sequenza completa, foto mancante, `total` nullo, id duplicati
- [x] 2.2 Estendere l'inserimento nel registro perché sostituisca ogni voce che condivide un id con la nuova. Verifica: test con vecchia voce di copertina, sequenza riscaricata, registro del formato precedente; i test esistenti passano
- [x] 2.3 Ricontrollo locale di una voce di sequenza su tutte le sue foto. Verifica: test con tutti i file presenti, uno mancante, uno con dimensione diversa
- [x] 2.4 Lettura di N dal menu di gruppo (italiano e inglese) e confronto tra id mostrati e id del registro. Verifica: test con N uguale, diverso, illeggibile, e con stesso numero ma id diversi
- [x] 2.5 Esclusione dal blocco delle tessere con indicatore e rilevamento dell'indicatore inaffidabile. Verifica: test per copertina nota, copertina registrata come foto singola, sequenza nota senza indicatore, nessuna sequenza

## 3. Visita e download in index.js

- [x] 3.1 Rilevare la striscia dopo il download dell'elemento aperto e ricavare gli id, rilasciando Shift prima dei clic. Verifica: dal vivo, 0 falsi positivi su 10 foto singole e numero corretto sulle sequenze di 1.1
- [x] 3.2 Aprire e scaricare ogni altra foto della sequenza, controllando l'URL prima e dopo, con log `Sequence: photo X of N`; un errore su una foto non ferma le altre. Verifica: dal vivo su una sequenza, un file per foto nella cartella del proprio mese
- [x] 3.3 Tornare all'URL di ingresso e proseguire; usare l'URL di ingresso per `.lastdone` e confrontare la fine del ciclo anche con gli id interni. Verifica: dal vivo, run che attraversa una sequenza seguita da una foto singola, run che termina su una sequenza, run che parte da una foto interna
- [x] 3.4 Registrare la voce di sequenza solo con lo switch, a visita finita. Verifica: dal vivo, una voce completa con lo switch e registro invariato senza; interrompendo a metà sequenza, `.lastdone` resta all'elemento precedente
- [x] 3.5 Stampare il riepilogo delle sequenze (trovate, foto, incomplete con URL). Verifica: visibile nei run di 3.3, anche con 0 sequenze
- [x] 3.6 Aggiornare il README: download delle sequenze, recupero del pregresso reimpostando `.lastdone`, duplicati `_1`. Verifica: il testo corrisponde al comportamento visto in 3.3

## 4. Cancellazione in index.js

- [x] 4.1 Leggere l'indicatore di sequenza durante la scansione della griglia, escludere quelle tessere dal blocco e rinunciare al blocco se l'indicatore è inaffidabile. Verifica: in una copia di prova con la conferma disattivata, una copertina dentro l'intervallo risulta deselezionata
- [x] 4.2 Completare le sequenze incomplete prima di cestinare, un tentativo ciascuna, scaricando solo le foto mancanti. Verifica: in una copia di prova, togliendo una foto da una voce viene scaricata solo quella e la voce diventa completa
- [x] 4.3 Cestinare una sequenza completa dal visualizzatore secondo la decisione 6, compreso l'esito incerto. Verifica: in una copia di prova senza il clic su "Tutte le N foto" (che cestina subito), si arriva a quel punto con N corretto e ci si ferma prima con N alterato
- [x] 4.4 Integrare l'ordine della decisione 5 in `runDeletionPhase`, con una riga di log per foto e il riepilogo finale corretto. Verifica: `npm test` passa e un registro di sole foto singole si comporta come prima
- [x] 4.5 Aggiornare la sezione del README sulla cancellazione: tutto o niente, sequenze una alla volta, voci di vecchie copertine, rischio residuo; togliere il limite noto sulle foto raggruppate. Verifica: nessuna frase contraddice la spec

## 5. Verifica integrata dal vivo (con il consenso dell'utente)

- [x] 5.1 Run con foto singole e una sequenza completa. Verifica: nel cestino ci sono esattamente gli id attesi, `deleted.log` ha una riga per foto, il registro è vuoto
- [x] 5.2 Run con una sequenza resa incompleta, impedendo il download di una foto nella copia di prova. Verifica: la sequenza è intera nella libreria, la voce è ancora nel registro, le foto singole sono cestinate
- [x] 5.3 Run con una vecchia voce di copertina nel registro. Verifica: nessuna foto della sequenza è cestinata e compare l'avviso

## 6. Correzioni dalla review

- [x] 6.1 Rendere incompleta la voce quando nella sequenza compare una foto nuova, anche a parità di totale. Verifica: test su `grownSequenceEntry` e prova offline di `trashSequence`
- [x] 6.2 Avvisare che la sequenza va riscaricata quando una voce singola apre il menu di gruppo. Verifica: prova offline di `moveToTrash` e `runDeletionPhase`
- [x] 6.3 Non togliere foto verificate dalla voce se la striscia è letta solo in parte. Verifica: test su `planCompletion` e `completedSequenceEntry`, prova offline di `completeSequence`
- [x] 6.4 Documentare la verifica di 4.4 su un registro di sole foto singole. Verifica: confronto offline tra codice vecchio e nuovo annotato in `design.md`
- [x] 6.5 Ripristinare i fine riga CRLF di `index.js` e `README.md`. Verifica: il diff rispetto a `043729b` contiene solo le modifiche di contenuto

## 7. Correzioni dalla seconda review

- [x] 7.1 Trattare come sequenza incompleta, con avviso, una striscia che non permette di leggere l'id della foto aperta. Verifica: test su `isStripOf` e prova offline di `visitItem`
- [x] 7.2 Uscire da una sequenza solo da un URL da cui la freccia funziona, senza prendere una foto interna per copertina. Verifica: prova offline di `visitItem` e `leaveSequence`
- [x] 7.3 Controllare il cestino dopo qualsiasi fallimento del cestino di una sequenza, anche nei run successivi. Verifica: prova offline di `trashSequence` e `runDeletionPhase`
- [x] 7.4 Provare dal vivo, senza switch, un run che attraversa una sequenza. Verifica: tutte le foto scaricate e il run prosegue con l'elemento successivo
- [x] 7.5 Riconoscere la copertina dall'etichetta e non dalla posizione, e non attendere 60 s per una freccia che non funziona. Verifica: test su `parseThumbnails` e run dal vivo da copertina e da foto interna di una sequenza da 13
