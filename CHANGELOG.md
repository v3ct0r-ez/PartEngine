# Changelog

All notable changes to PartEngine are documented here. Versions follow
[Semantic Versioning](https://semver.org/).

## [1.0.1] — 2026-12-25

### Correzioni
- Desktop: l'app non partiva se installata "per tutti gli utenti" (`C:\Program Files`).
  All'avvio il database integrato provava a cambiare gli attributi del proprio `postgres.exe`
  e Windows lo vietava (`EPERM: operation not permitted, chmod`). Su Windows il passaggio
  ora viene saltato, e un eventuale errore non può più chiudere l'app senza spiegazione.

## [1.0.0] — 2026-12-18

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

### Note
- Lo schema `0_init` è quello della 1.0.0 ed è congelato: le modifiche future al database
  arrivano come nuove migrazioni.

[1.0.1]: https://github.com/v3ct0r-ez/PartEngine/releases/tag/v1.0.1
[1.0.0]: https://github.com/v3ct0r-ez/PartEngine/releases/tag/v1.0.0
