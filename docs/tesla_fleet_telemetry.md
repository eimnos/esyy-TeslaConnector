# Pilot push Tesla Fleet Telemetry

Il ricevitore Fleet Telemetry ufficiale deve essere raggiungibile da Internet via TLS. La chiave virtuale pubblicata sul dominio ESYY deve essere associata all'auto e la configurazione va firmata con la chiave privata corrispondente. Conservare la chiave privata sul sistema autorizzato a firmare. Verificare firmware, associazione ed endpoint pubblico prima di inviare la configurazione.

## Campi del pilot

Usare `fields.pilot.json` come mappa dei campi, con hostname, porta e CA forniti dal ricevitore effettivo. Per la posizione serve lo scope `vehicle_location`. Gli intervalli limitano la frequenza dei cambiamenti, senza garantire un nuovo campione a ogni intervallo. Verificare unità e tipi sul primo flusso reale.

Il ricevitore deve correlare gli eventi per veicolo e per ora di osservazione. Conservare internamente la posizione necessaria al controllo di casa e pubblicare soltanto la misura filtrata. Mostrare potenza e SOC solo con cavo confermato e posizione compatibile con casa; invalidare il dato quando si scollega, quando arriva una posizione fuori casa o quando la conferma scade. Testare eventi in ritardo, campi invalidi e ricarica ferma con cavo inserito prima di sostituire la lettura periodica.

Riferimenti:
- https://developer.tesla.com/docs/fleet-api/fleet-telemetry
- https://developer.tesla.com/docs/fleet-api/fleet-telemetry/available-data

## Preflight del ricevitore

Il compose in `tools/tesla-fleet-telemetry` avvia il ricevitore ufficiale in modalità preflight. Usa il tag Tesla verificato sul registro e imposta `TESLA_TLS_DIR` su una directory contenente `tls.crt` (catena del server) e `tls.key`. L'indirizzo predefinito è locale. L'host definitivo deve inoltrare TCP preservando la terminazione mTLS sul ricevitore.

Questa configurazione serve a controllare il servizio e il certificato prima dell'associazione. Per ricevere misure serve configurare un dispatcher per i dati veicolo e attivare il filtro casa/cavo prima di inviare la configurazione all'auto.
