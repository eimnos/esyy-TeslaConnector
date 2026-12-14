# Rhoss IUT 10 · 14 dicembre 2026

ESYY Energy Telemetry su ESYY-PC usa UDP unicast porta 7000 e AES ECB Gree V1. La chiave dell'associazione locale autorizzata resta in rhoss.dpapi nel profilo Windows del servizio. Il processo periodico usa esclusivamente scan senza chiave o status con chiave. Nessun comando operativo. Non trasferire la chiave nel repository.

Il thread legge a ogni ciclo di circa 10 s e allega il risultato al campione successivo. Per allineare Shelly sottrarre rhoss_age_s dal timestamp della riga. Timeout 1,6 s. Tentativi a 0,6, 3,8 e 7 s dall’avvio del ciclo in background. Alla prima risposta valida si interrompono i tentativi. Sempre richiesti i campi CORE, anche sui recuperi. offset_ms registra i tempi dei tentativi, utc è l’ora di ricezione per i campioni validi. I gruppi aggiuntivi ruotano se uno dei primi due tentativi riesce in meno di 900 ms. Non si replicano dati scaduti. L'archivio locale data/rhoss_diagnostics/AAAA-MM-GG.jsonl.gz conserva risposte decodificate, tempi ed errori in UTC. Supabase riceve una selezione nei campioni esistenti. La disponibilità in Diagnostica conta risposte di stato su tentativi archiviati, esclusi periodi senza campioni del PC.

Confermati mid 9300, V5.0.0.0 e 43 nomi di campo distinti, inclusi byte separati. Decodifica indicativa Hi - 100 + Lo / 10. Confrontare con display. Mod 4 indica combinazione di riscaldamento e ACS secondo il progetto Versati. Pow non misura il compressore. HeWatOutTemSet non dimostra l'obiettivo della curva. SwDisFct non dimostra un ciclo in corso.

Avviso rhossMismatch indicativo con WatBoxElcHeRunSta=1 per almeno 120 s, massimo 22 s tra conferme, potenza Shelly sotto 1800 W e campioni elettrici distanti al massimo 16 s. AllErr diverso da zero genera rhossError. Registrazione in Diagnostica. Nessuna notifica esterna. Non certifica la disinfezione. COP, ripartizione elettrica per modalità, sbrinamento, compressore, ventola, circolatore e temperatura esterna restano da verificare.

Riferimenti
- https://github.com/sarunasr/ha-gree-versati3
- https://github.com/hass-gree/gree-climate/blob/master/docs/protocol.md
- https://github.com/tomikaa87/gree-remote/issues/59
