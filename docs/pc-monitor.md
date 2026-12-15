# ESYY-PC

Il monitor esistente in C:\workspace\esyy-local-supervisor\monitor\monitor.py scrive monitor.jsonl ogni minuto. Dopo la scrittura richiama il Python del connettore con -B -m src.pc_sync dalla root del progetto, timeout 16 secondi. Nessun altro accesso al driver. Copia precedente monitor.before-pc-export.bak sul PC. Il servizio Healthchecks Monitor rimane separato dalle attività Energy.

L'esportazione usa la credenziale locale protetta e le autorizzazioni di lettura del sito esyy-home. Nella tabella condivisa le righe esyy_pc contengono le letture del minuto e le righe esyy_pc_hour contengono gli stessi campioni a risoluzione intera per ora UTC conclusa. L'app deduplica per utc. La finestra iniziale è limitata allo storico disponibile. Il cursore in EsyyMonitor/energy-sync.json avanza dopo conferma. Recupero da previous.jsonl e monitor.jsonl finché i file locali conservano le letture. Nessuna cancellazione automatica su Supabase.

La dashboard segnala assenza dopo tre minuti e calcola l'ultimo avvio da uptime_s. Il segnale Energy verifica il file Afore, Flow il suo heartbeat o attività in corso. Le discontinuità non provano la causa di un blocco.

Push termico facoltativo per l'account principale, un dispositivo per volta. In .venv/pcpush è installato pywebpush 2.5.0. Chiavi private DPAPI in EsyyEnergy, chiavi pubbliche in alerts.js. Abbonamento cifrato RSA-OAEP nei metadati personali. Solo UID ammessi da pc-readers.json. Per revocare togliere l'UID anche dal file locale. Il processo deve restare attivo e online per inviare notifiche. Soglia visiva iniziale 80 °C, regolabile, con riarmo tre gradi sotto soglia. Nessun comando termico o modifica ai limiti AMD.

Test con node --test tests/pc-monitor.test.mjs. Verificare anche la freschezza dei dati dopo aggiornamenti del supervisore.
