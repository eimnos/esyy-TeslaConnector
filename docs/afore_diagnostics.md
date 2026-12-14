# Diagnostica Afore su ESYY-PC

Il servizio ESYY Energy Telemetry registra in data/afore_diagnostics/AAAA-MM-GG.jsonl.gz un campione per ciclo, con orario UTC. Confrontare utc con sample_timestamp della telemetria principale. File locali giornalieri senza cancellazione automatica.

Protocollo v1.4, Operation Information 04. Solo letture. raw contiene le parole originali. missing identifica blocchi non disponibili o saltati dopo 2 secondi, senza sostituire i valori mancanti con zero. Il limite viene verificato prima di ciascuna richiesta, non interrompe richieste pendenti.

- 2500–2504 stato e maschere di limitazione e controllo. 3 rete, 4 isola, 6 passaggio a isola, 7 ritorno rete, 8 gestione perdita alimentazione, 10 guasto.
- 3000–3027 quattordici coppie U32 di errori e avvisi. Conservare i valori grezzi per verifica firmware.
- 1503–1510 EPS fase R. Frequenza presente anche con tensione nulla, da sola non indica backup attivo.
- 2000–2016 batteria. Stato 4 carica, 5 scarica. StorConn grezzo da validare.

Il campionamento a 10 s può perdere transitori. Non si misura direttamente la posizione fisica del relè né si ricostruiscono eventi precedenti all'attivazione. I dati aggiuntivi restano locali.
