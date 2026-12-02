# media-date-organization Specification

## Purpose

Definisce come il sistema stabilisce anno e mese di ogni foto o video scaricato da Google Photos. Da questi dipende la cartella di destinazione `download/<anno>/<mese>/`, anche quando i metadati EXIF mancano o non sono validi.

## Requirements

### Requirement: Cartella di destinazione per anno e mese
Il sistema SHALL salvare ogni media scaricato in `download/<anno>/<mese>/<nome file>`. `<anno>` è a quattro cifre; `<mese>` è un numero da 1 a 12 senza zero iniziale (es. `2023/4`). Anno e mese sono quelli determinati dalla catena di risoluzione della data.

#### Scenario: Media con data risolta
- **WHEN** per il file `IMG_0001.jpg` viene risolta una data di aprile 2023
- **THEN** il file viene salvato in `download/2023/4/IMG_0001.jpg`

### Requirement: Priorità delle fonti di data
Il sistema SHALL determinare la data del media consultando le fonti in quest'ordine e usando la prima che fornisce una data valida: (1) EXIF `DateTimeOriginal`, (2) EXIF `CreateDate`, (3) nome del file scaricato, (4) data mostrata nella pagina di Google Photos, (5) catch-all 1970/1.

#### Scenario: EXIF valido ha la precedenza sul nome file
- **WHEN** un file `IMG_20200101_120000.jpg` ha EXIF `DateTimeOriginal` = 2021-06-10
- **THEN** il file viene salvato in `download/2021/6/`

#### Scenario: CreateDate usato in assenza di DateTimeOriginal
- **WHEN** un file non ha `DateTimeOriginal` ma ha EXIF `CreateDate` valido = 2019-03-05
- **THEN** il file viene salvato in `download/2019/3/`

#### Scenario: Nome file usato in assenza di EXIF
- **WHEN** il file `IMG-20230415-WA0001.jpg` non ha né `DateTimeOriginal` né `CreateDate`
- **THEN** il file viene salvato in `download/2023/4/`
- **AND** la pagina di Google Photos non viene interrogata per la data

#### Scenario: Pagina usata quando il nome file non contiene una data
- **WHEN** il file `photo.jpg` non ha EXIF validi e la pagina di Google Photos riporta una data di luglio 2018
- **THEN** il file viene salvato in `download/2018/7/`

#### Scenario: Catch-all quando nessuna fonte fornisce una data
- **WHEN** il file `photo.jpg` non ha EXIF validi e né il nome file né la pagina forniscono una data valida
- **THEN** il file viene salvato in `download/1970/1/`

### Requirement: Date EXIF non valide trattate come mancanti
Il sistema SHALL ignorare un valore EXIF `DateTimeOriginal` o `CreateDate` non valido e passare alla fonte successiva. È non valido quando non è interpretabile come data, ha anno o mese a zero, coincide con l'1 gennaio 1970 o l'1 gennaio 1904 (valori di default comuni), oppure ha anno/mese successivi a quelli correnti.

#### Scenario: CreateDate azzerato in un video
- **WHEN** il video `VID_20220812_183000.mp4` ha EXIF `CreateDate` = `0000:00:00 00:00:00` e nessun `DateTimeOriginal`
- **THEN** il file viene salvato in `download/2022/8/`

#### Scenario: Data EXIF di default epoch
- **WHEN** il file `Screenshot_2021-11-02-09-15-00.png` ha EXIF `DateTimeOriginal` = 1970-01-01 00:00:00
- **THEN** il file viene salvato in `download/2021/11/`

#### Scenario: Data EXIF nel futuro
- **WHEN** il file `IMG_20200105_101010.jpg` ha EXIF `DateTimeOriginal` con anno/mese successivi a quelli correnti
- **THEN** la data EXIF viene ignorata e il file viene salvato in `download/2020/1/`

#### Scenario: Data DateTimeOriginal non valida con CreateDate valido
- **WHEN** un file ha `DateTimeOriginal` = `0000:00:00 00:00:00` e `CreateDate` = 2017-09-20
- **THEN** il file viene salvato in `download/2017/9/`

### Requirement: Data dal nome file in formato compatto
Il sistema SHALL riconoscere nel nome del file una data compatta `YYYYMMDD`: otto cifre consecutive senza altre cifre immediatamente prima o dopo, ovunque nel nome (es. `IMG_20230415_123456`, `PXL_20230415_…`, `IMG-20230415-WA0001`, `20230415_123456`).

#### Scenario: Foto Android
- **WHEN** il nome file è `IMG_20230415_123456.jpg`
- **THEN** la data dedotta è aprile 2023

#### Scenario: Pixel
- **WHEN** il nome file è `PXL_20221231_235959123.jpg`
- **THEN** la data dedotta è dicembre 2022

#### Scenario: WhatsApp
- **WHEN** il nome file è `VID-20190704-WA0012.mp4`
- **THEN** la data dedotta è luglio 2019

#### Scenario: Otto cifre dentro una sequenza più lunga
- **WHEN** il nome file è `IMG_120230415999.jpg`
- **THEN** nessuna data compatta viene dedotta da quella sequenza

### Requirement: Data dal nome file con separatori
Il sistema SHALL riconoscere nel nome del file una data `YYYY<sep>MM<sep>DD`, dove `<sep>` è `-`, `_` o `.`, senza altre cifre immediatamente prima o dopo (es. `Screenshot_2023-04-15-12-34-56`, `2023-04-15 12.34.56`, `signal-2023-04-15-123456`, `Screen Shot 2023-04-15 at 10.00.00`).

#### Scenario: Screenshot Android
- **WHEN** il nome file è `Screenshot_2023-04-15-12-34-56.png`
- **THEN** la data dedotta è aprile 2023

#### Scenario: Nome con spazi e punti
- **WHEN** il nome file è `2020-02-29 18.30.00.jpg`
- **THEN** la data dedotta è febbraio 2020

#### Scenario: Separatore underscore
- **WHEN** il nome file è `photo_2018_05_20.jpg`
- **THEN** la data dedotta è maggio 2018

### Requirement: Data dal nome file come timestamp Unix
Il sistema SHALL interpretare come timestamp Unix (in UTC) un nome file la cui parte senza estensione è composta solo da 10 cifre (secondi) o 13 cifre (millisecondi). Altre sequenze numeriche non SHALL essere interpretate come timestamp.

#### Scenario: Timestamp in millisecondi
- **WHEN** il nome file è `1681556096000.jpg`
- **THEN** la data dedotta è aprile 2023

#### Scenario: Timestamp in secondi
- **WHEN** il nome file è `1546300800.jpg`
- **THEN** la data dedotta è gennaio 2019

#### Scenario: Timestamp con prefisso non riconosciuto
- **WHEN** il nome file è `FB_1681556096000.jpg` e non contiene altre date riconoscibili
- **THEN** dal nome file non viene dedotta alcuna data

### Requirement: Plausibilità della data dedotta dal nome file
Il sistema SHALL accettare una data dedotta dal nome del file solo se è una data di calendario esistente, con anno ≥ 1990 e anno/mese non successivi a quelli correnti. Se più date sono riconoscibili nel nome, SHALL usare la prima valida da sinistra.

#### Scenario: Mese inesistente
- **WHEN** il nome file è `IMG_20231345_000000.jpg`
- **THEN** dal nome file non viene dedotta alcuna data

#### Scenario: Giorno inesistente
- **WHEN** il nome file è `IMG_20230230_000000.jpg`
- **THEN** dal nome file non viene dedotta alcuna data

#### Scenario: Anno troppo vecchio
- **WHEN** il nome file è `scan_19850612.jpg`
- **THEN** dal nome file non viene dedotta alcuna data

#### Scenario: Data futura
- **WHEN** il nome file contiene una data con anno/mese successivi a quelli correnti
- **THEN** dal nome file non viene dedotta alcuna data

#### Scenario: Prima corrispondenza non valida, seconda valida
- **WHEN** il nome file è `99999999_IMG_20210704.jpg`
- **THEN** la data dedotta è luglio 2021

### Requirement: Fonte della data nel log
Il sistema SHALL indicare, nel messaggio di download completato, quale fonte ha fornito la data: `DateTimeOriginal`, `CreateDate`, `Filename`, `HTML` o `default`.

#### Scenario: Data dal nome file
- **WHEN** un media viene salvato con data dedotta dal nome file
- **THEN** il messaggio di download completato riporta la fonte `Filename`

#### Scenario: Catch-all
- **WHEN** un media viene salvato in `download/1970/1/` per mancanza di date valide
- **THEN** il messaggio di download completato riporta la fonte `default`
