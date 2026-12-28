# Changelog

All notable changes to PartEngine are documented here. Versions follow
[Semantic Versioning](https://semver.org/).

## [1.0.6] — 2026-12-28

### Novità
- **Aggiornamenti da una pagina dedicata**: da questa versione il programma li cerca nella pagina
  pubblica PartEngine-releases. Nell'uso non cambia nulla, ma questa versione va installata: la 1.0.5 e
  le precedenti non troverebbero più quelle nuove.

### Correzioni
- L'installer contiene solo i file che servono al programma.

## [1.0.5] — 2026-12-26

### Novità
- **Più slot in una volta**: con "+ Slot" scegli quanti crearne, per esempio 10 per 10 buste. I numeri
  sono progressivi e continuano dall'ultimo slot, oppure partono da quello che indichi.
- **Etichette dei componenti più leggibili**: le righe vanno a capo nei punti giusti ("D-" o "0603" non
  restano più da soli) e, se il testo è lungo, il QR gli cede un po' di larghezza: il testo dei LED è
  più grande.
- **Logo nel QR** ridisegnato in nero pieno: le stampanti termiche non hanno i grigi e quello metallico
  usciva a puntini. Attorno al logo non restano più quadratini tagliati a metà.
- **Trasformatori**: dieci parametri in più, per descrivere anche quelli SMD e a impulsi: tipo, corrente
  del primario, induttanza con la sua tolleranza, induttanza dispersa, resistenza di primario e
  secondario, frequenza di lavoro, montaggio e formato. I dati già inseriti restano come sono.
- **Nuova categoria LED indirizzabili** (WS2812, SK6812 e simili), con quello che serve per usarli:
  driver integrato, alimentazione, segnale e velocità dei dati, temperatura del bianco, corrente,
  intensità e lunghezza d'onda di ogni colore. Cercando "led" si trovano insieme agli altri.
- **Altri parametri**, dalla verifica di un magazzino reale: temperatura del bianco e colore RGBW (LED),
  package, montaggio e indirizzo I2C (sensori), chip, montaggio e dimensioni (moduli wireless), contatti
  e passo (interruttori), tipo di connessione (morsettiere), VGS massima (MOSFET).
- **Cambio di categoria**: spostando un componente restano i parametri che le due categorie hanno in
  comune. Prima si svuotavano tutti.
- **Suoni su ogni interazione**: nuovi suoni per la stampa delle etichette e per la chiusura delle
  finestre, e nessun pulsante, elenco, casella o salvataggio resta muto. Clic, aperture e chiusure si
  disattivano insieme in Preferenze, dove si possono anche ascoltare.

### Correzioni
- **Caselle di spunta**: cambiano solo cliccando dentro il quadratino. Prima bastava un clic sulla
  scritta o nello spazio accanto, e un parametro come "Polarizzato" si attivava senza accorgersene.
- **Testi incollati**: tabulazioni e spazi copiati da un sito vengono tolti al salvataggio, e anche dai
  componenti già inseriti. Cercando "SOT-23" un componente così non si trovava.

## [1.0.4] — 2026-12-26

### Novità
- **Etichette delle ubicazioni**: codice e tipo ("A-01", "Contenitore") riempiono tutta l'etichetta, in
  qualsiasi formato, invece di avere una dimensione fissa.
- **Contenuto di uno slot**: nuova casella di scansione in Ubicazioni. Leggendo il QR di uno slot (o il
  suo barcode, o scrivendone il codice) compaiono i componenti che contiene, con le quantità. Per
  un'ubicazione principale li elenca slot per slot. Si apre anche con il pulsante "Contenuto" e
  scansionando lo slot dalla casella di Componenti.
- **Ubicazioni più ordinate**: gli slot si aprono e si chiudono con la freccetta accanto a ogni
  ubicazione principale, che mostra quanti ne contiene. Il programma ricorda quali hai lasciato aperte.
- **Scelta dell'ubicazione**: anche nei movimenti, negli ordini, nei kit e nell'inventario gli slot sono
  raccolti per ubicazione, con la freccetta per aprirla. Si può scrivere o scansionare il codice.
- **Nuovo componente**: dopo il salvataggio si apre subito la sua scheda, con il cursore sulla quantità
  da caricare, senza doverlo cercare nell'elenco.
- **Nuova categoria Portafusibili**, separata dai fusibili.
- **Nuovi parametri**: dimensioni (condensatori), angolo di visione (LED), bobina AC o DC (relè),
  frequenza minima e massima e connettore dell'antenna (moduli wireless), uscita regolabile e
  montaggio (convertitori Buck), sezione del cavo (connettori). Arrivano anche nei magazzini già in
  uso, senza toccare i dati, e non entrano nel codice: le etichette già stampate restano valide.
- **Ricerca componenti**: la X a destra (o il tasto Esc) cancella il testo e mostra di nuovo tutto.

### Correzioni
- **Etichette dei componenti**: con un codice o un nome lungo il testo usciva e la stampa occupava due
  etichette. Ora si rimpicciolisce quanto serve per starci tutto, senza tagliare il nome. Le
  parole non si spezzano più per una lettera ("MECCANIC / O"), salvo quelle lunghissime.
- **Etichette più nitide**: il QR è disegnato sui punti della stampante (203 dpi, modificabile in
  Preferenze), con quadratini tutti uguali, e il testo è nero pieno invece che grigio scuro.
- La stampa diretta usa il formato scelto in Preferenze: prima era sempre 50×30 mm.
- Tema scuro: le freccette dei campi numerici, le tendine e le caselle di spunta seguono i colori del
  tema, invece di restare bianche.

## [1.0.3] — 2026-12-26

### Correzioni
- Installazione: la riga "Passo 1 di 2 - Estrazione dei file" non lampeggia più. Ora mostra solo la
  percentuale e si aggiorna con calma.
- "Nuovo componente" parte dalla categoria selezionata a sinistra, con i suoi parametri. Con "Tutte" la
  categoria va scelta: prima partiva sempre da "Alimentatori AC/DC".

## [1.0.2] — 2026-12-26

### Novità
- **Avviso di aggiornamento** rinnovato: mostra le novità della versione, l'avanzamento del download
  in MB e si può rimandare con "Più tardi" (si riapre dall'etichetta in basso a sinistra).
- **Verifica aggiornamenti**: nuovo pulsante in Impostazioni per controllare subito, oltre al
  controllo automatico.
- **Suggerimenti "?"** su cosa inserire in Categorie e parametri, Componenti, Ubicazioni, Fornitori
  e Utenti; si leggono anche con la tastiera e sugli schermi touch.
- **Categorie**: esempio guidato, slug e chiave dei parametri proposti in automatico, avviso se
  l'unità di misura ha un prefisso (mA invece di A).
- **Suoni** più naturali, con tre stili (Morbido, Cristallo, Classico) da ascoltare in Preferenze.
  Carico, scarico, codice letto ed eliminazione ora si distinguono; il clic nei menu si può togliere.
- **Esporta magazzino**: nuovo pulsante in Impostazioni che salva tutto (dati, utenti e allegati) in
  un unico file, per esempio prima di formattare il PC. "Importa" lo ripristina, anche dalla
  schermata del primo avvio.
- **16 nuove categorie**, anche nei magazzini esistenti: Termistori, Varistori, Reti resistive, Quarzi e
  risonatori, Ponti raddrizzatori, IGBT, Comparatori, Timer e orologi (RTC), Oscillatori, Moduli
  DC/DC, Portabatterie, Zoccoli IC, Moduli e breakout, Antenne, Encoder e joystick, Buzzer e
  altoparlanti (nel nuovo gruppo Audio).
- **Parametri delle categorie predefinite** rivisti, anche nei magazzini esistenti: tensione minima e
  massima per integrati, sensori e moduli; formato per induttori, ferriti, trimmer e fusibili; testa e
  impronta per le viti; più scelte per LED, condensatori, batterie, diodi, sensori, relè e moduli
  wireless.
- **Ricerca**: riconosce più parole ("vite", "motore", "pulsante", "cavo", "triac"…) e "3.3V" trova
  anche i componenti che funzionano da 2 a 3.6 V.

### Correzioni
- Valori scritti nel modo consueto, prima rifiutati: 2000mAh, 16MB, 1%, ±5%, 620nm, 30nC, 1Mbps, 10mm.
- Nome e codice automatici distinguono anche viti, connettori, morsettiere, distanziali, guaine,
  display, schede e gli altri componenti descritti a parole: prima due viti diverse ricevevano lo
  stesso codice e la seconda non si poteva salvare. I codici già assegnati non cambiano.
- Le unità senza multipli si leggono bene: 2000mcd e 1550nm, non più "2kmcd" e "1.55knm".
- La ricerca di "regolatore" non trovava nulla.
- Se il download di un aggiornamento fallisce, l'app lo segnala e permette di riprovare: prima
  l'avviso spariva senza spiegazioni.
- I parametri aggiunti a una categoria restano nell'ordine in cui li inserisci: prima l'ordine poteva
  cambiare, e con lui i nomi proposti in automatico.
- Il suono di conferma non parte più due volte insieme e quello di errore non manca più in alcune
  schermate.

### Sicurezza
- Servizio API aggiornato a NestJS 11 ed Express 5: chiude l'ultima vulnerabilità nota.

### Note
- Le nuove categorie predefinite, di questa e delle prossime versioni, arrivano anche ai magazzini
  esistenti: si aggiungono solo quelle mancanti e le tue non vengono toccate. Se ne elimini una, non
  torna; se ne hai già una con lo stesso nome, resta la tua.
- I parametri predefiniti che hai modificato restano come li hai lasciati, e quelli che contengono
  dati non vengono tolti: per esempio "Tensione", se l'hai già usata, resta accanto a minima e massima.
- Database: aggiunta una tabella di servizio e aggiornati i parametri predefiniti, in automatico al
  primo avvio.

## [1.0.1] — 2026-12-26

### Sicurezza
- Next.js 15.5.31: corregge falle critiche, tra cui l'esecuzione di codice senza login sui server Windows.
- Electron 45 (era 33, non più supportato).
- Aggiornate le altre librerie con vulnerabilità note (multer, express/body-parser, proxy-addr, qs, sharp, js-yaml…).
- Disattivato l'ottimizzatore immagini di Next.js, che l'app non usa.

### Novità
- **Fornitore preferito**: la stella in "Prezzi fornitore" sceglie il fornitore proposto per primo
  nel riordino; senza stella si usa il più economico.

### Correzioni
- Allegati oltre 10 MB: il caricamento falliva con errore 500; ora funziona fino al limite di 50 MB,
  con un messaggio chiaro oltre il limite.
- Allegati con lettere accentate nel nome: il nome non viene più alterato.

### Note
- L'elenco stampanti non segnala più quale sia la predefinita (dato rimosso da Electron);
  "Predefinita di sistema" continua a usarla.
- Nessuna modifica al database.

## [1.0.0] — 2026-12-25

First public release: the Windows all-in-one desktop app (installer + portable,
embedded PostgreSQL, automatic updates from GitHub Releases) and the self-hosted
web/API stack.

### Catalogo e ricerca
- Catalogo componenti con categorie e campi dinamici (parametri tipizzati con unità).
- Ricerca intelligente: testo su più parole, parametri con tolleranza (100nF, 3.3uF, 2.2pF…),
  ordinamento consapevole delle unità, elenco paginato con "Carica altri".
- Codici interni generati senza collisioni (µ, milli, valori negativi).
- Allegati (datasheet, immagini), produttori, fornitori e prezzi per fornitore.
- Etichette con QR configurabili (dimensioni, posizione, valori stampati).

### Magazzino
- Magazzini, ubicazioni e slot; movimenti di carico, scarico, trasferimento e correzione.
- Prenotazioni: lo scarico non può intaccare le quantità riservate, anche con operazioni concorrenti.
- **Inventario fisico**: sessioni di conteggio per magazzino o ubicazione, componenti trovati,
  applicazione atomica delle differenze sulla giacenza attuale.
- **Kit**: assemblaggio atomico dal magazzino, quanti kit si possono assemblare per ubicazione,
  kit creati da una BOM.
- BOM con verifica della disponibilità e import CSV.

### Acquisti
- Ordini d'acquisto: bozza → invio → ricezione parziale/totale → annullamento,
  con quantità "in ordine", prezzo ultimo e medio.
- **Riordino sotto scorta**: suggerimenti che contano riservato, in ordine e in bozza,
  scelta del fornitore (preferito → più economico) e minimo d'ordine; una bozza per fornitore.

### Avvisi
- Notifiche per sotto scorta, esaurito, componenti senza ubicazione o senza datasheet,
  ordini in ritardo; si chiudono da sole quando la condizione è risolta.

### Utenti e sicurezza
- Ruoli (amministratore, responsabile magazzino, acquisti, tecnico, sola lettura) e accesso per magazzino.
- Autenticazione JWT con refresh, limiti di richiesta, audit delle operazioni.

### Desktop
- PostgreSQL integrato con arresto pulito e migrazioni transazionali.
- Backup completi (database, allegati, chiavi) con ripristino da Impostazioni.
- Riavvio automatico dei servizi, log a rotazione, aggiornamenti automatici.
- Funziona anche installato "per tutti gli utenti" (`C:\Program Files`): il database integrato
  non tenta più di cambiare gli attributi dei propri eseguibili, operazione che Windows lì vieta.
- L'installer mostra cosa sta facendo: percentuale di estrazione, copia dei file, registrazione.
- Corretto un crash dell'installer all'avvio (la finestra non compariva dopo "Esegui comunque").

### Note
- Lo schema `0_init` è quello della 1.0.0 ed è congelato: le modifiche future al database
  arrivano come nuove migrazioni.

[1.0.2]: https://github.com/v3ct0r-ez/PartEngine/releases/tag/v1.0.2
[1.0.1]: https://github.com/v3ct0r-ez/PartEngine/releases/tag/v1.0.1
[1.0.0]: https://github.com/v3ct0r-ez/PartEngine/releases/tag/v1.0.0
