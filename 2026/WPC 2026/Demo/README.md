# Inside Azure PostgreSQL — le demo della sessione

Questa cartella contiene le sei demo della sessione *Inside Azure PostgreSQL: architettura, scaling e sicurezza per architetti* (WPC 2026), pronte da ripetere sulla tua sottoscrizione Azure con **Azure Database for PostgreSQL – Flexible Server**.

Per ogni demo trovi:
- **che cosa dimostra** e perché è importante per chi progetta;
- **come funziona**, cioè che cosa fanno gli script e che cosa succede dentro il servizio;
- **i passi** con i comandi;
- **che cosa dovresti vedere**;
- **cosa fare se qualcosa non va**.

> **Stato di verifica.** I comandi Azure CLI e i parametri vengono da Microsoft Learn (pagine lette il 4 novembre 2026, elencate in fondo). Prima di usarli in un contesto importante, provali su un ambiente di test. I punti non verificati sono segnati con ⚠.

---

## Indice

0. [Prima di iniziare](#0-prima-di-iniziare)
1. [Demo 1 — Dentro il server e PgBouncer](#demo-1--dentro-il-server-e-pgbouncer)
2. [Demo 2 — Failover forzato misurato dal client](#demo-2--failover-forzato-misurato-dal-client)
3. [Demo 3 — PITR dopo un errore umano](#demo-3--pitr-dopo-un-errore-umano)
4. [Demo 4 — Accesso senza password con Microsoft Entra ID](#demo-4--accesso-senza-password-con-microsoft-entra-id)
5. [Demo 5 — Private endpoint e DNS privato](#demo-5--private-endpoint-e-dns-privato)
6. [Demo 6 — Query Store, attese e autonomous tuning](#demo-6--query-store-attese-e-autonomous-tuning)
7. [Demo opzionali: elastic cluster e replica logica](#demo-opzionali)
8. [Pulizia](#pulizia-obbligatoria)
9. [Fonti](#fonti)

---

## 0. Prima di iniziare

### Contenuto della cartella

```
Demo/
├── README.md                    questa guida
├── scripts/
│   ├── env.example.sh           modello delle variabili: copialo in env.sh
│   ├── 00-check-prereq.sh       verifica strumenti, login e variabili
│   ├── 01-create-server.sh      crea gruppo di risorse e server (con o senza HA)
│   ├── 02-pgbouncer-bench.sh    Demo 1: stesso carico su 5432 e su 6432
│   ├── 03-failover-probe.sh     Demo 2: sonda che scrive una riga al secondo
│   ├── 04-pitr.sh               Demo 3: DROP TABLE e ripristino point-in-time
│   ├── 05-private-endpoint.sh   Demo 5: VNet, private endpoint, DNS privato
│   ├── 06-query-store-setup.sh  Demo 6: abilita Query Store e autonomous tuning
│   └── 99-cleanup.sh            elimina l'intero gruppo di risorse
└── sql/
    ├── 01-inspect.sql           Demo 1: parametri, processi, WAL, file
    ├── 03-precious.sql          Demo 3: la tabella da "perdere"
    ├── 06-load.sql              Demo 6: tabella da 2 milioni di righe senza indice
    ├── 06-orders-select.pgbench Demo 6: la query del carico
    └── 06-query-store.sql       Demo 6: interrogazioni su Query Store
```

### Cosa serve
- Una **sottoscrizione Azure** in cui puoi creare risorse.
- **Azure CLI** (`az`). Dalla versione 2.87.0 il parametro `--high-availability` è stato sostituito da `--zonal-resiliency`; `01-create-server.sh` rileva da solo quale usare. Controlla la versione con `az version`.
- **psql**, **pgbench** e **pg_dump**, versione 16 o successiva (su Linux i pacchetti `postgresql-client` e `postgresql-contrib`; su macOS `brew install libpq` o `postgresql@16`).
- Una shell **bash**: Linux, macOS o WSL su Windows. Cloud Shell va bene per quasi tutto, ma Learn segnala che la creazione del server da lì è lenta.
- Solo per la **Demo 4**: un tenant Microsoft Entra in cui puoi diventare amministratore Entra del server e, per la parte sui gruppi, creare un gruppo.

### Costi e sicurezza
- I server si pagano a ore. **Con l'alta disponibilità paghi anche lo standby, alla stessa tariffa del primario.** Per i prezzi usa il calcolatore ufficiale di Azure.
- Lavora in **un gruppo di risorse dedicato** e **eliminalo alla fine** (vedi [Pulizia](#pulizia-obbligatoria)). È il modo più sicuro per non lasciare risorse accese.
- `scripts/env.sh` contiene la tua password: non metterlo in un repository e non condividerlo.
- Il firewall del server viene aperto solo al tuo IP. Non usare dati reali.

### Preparazione (una volta sola)

```bash
cd Demo
cp scripts/env.example.sh scripts/env.sh
# modifica scripts/env.sh: sottoscrizione, regione, gruppo di risorse, nome server, password, IP
az login
source ./scripts/env.sh
./scripts/00-check-prereq.sh        # deve finire con "Tutto pronto."
```

**Come funziona `env.sh`.** Oltre alle variabili usate dagli script (`RG`, `SRV`, `LOC`, `ADMIN`, `ADMIN_PASSWORD`, `MY_IP`), esporta le variabili standard di libpq (`PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `PGSSLMODE`). Per questo `psql`, `pgbench` e `pg_dump` si collegano al server senza parametri: basta `psql`. Lo script imposta anche la sottoscrizione attiva con `az account set`. Va caricato con `source` (non eseguito) in **ogni** terminale che usi.

**Scelte da fare in `env.sh`:**
- **Regione con zone di disponibilità**, necessaria per l'HA zone-redundant (Demo 2). L'elenco è in Learn, *Overview → Azure regions*.
- **Nome del server**: minuscolo e unico a livello globale, perché diventa `<nome>.postgres.database.azure.com`.
- **IP pubblico** da cui ti colleghi (per esempio da `curl ifconfig.me`).

**SKU.** Lo script usa `Standard_D4ds_v5` (General Purpose, 4 vCore), perché autonomous tuning (Demo 6) richiede almeno 4 vCore. Se non è disponibile nella tua regione, esporta `SKU=<altra SKU General Purpose>` scelta dalla tabella *Compute options* di Learn. Per le demo 1–5 basta una SKU più piccola, per esempio `SKU=Standard_D2ds_v5`, che costa meno.

### Mappa demo ↔ slide

| Demo | Slide | In sessione | Server necessario |
|---|---|---|---|
| 1 Dentro il server e PgBouncer | 13 | dal vivo (breve) | qualunque, non Burstable |
| 2 Failover forzato misurato dal client | 17 | dal vivo | HA zone-redundant |
| 3 PITR dopo un errore umano | 20 | screencast | qualunque |
| 4 Accesso con Microsoft Entra ID | 30 | dal vivo | qualunque |
| 5 Private endpoint e DNS privato | 27–28 | screencast | accesso pubblico (non VNet integration) |
| 6 Query Store e autonomous tuning | 36 | dal vivo, dati preparati prima | almeno 4 vCore, non Burstable |

**Un solo server per tutto.** Crea un server con HA (`./scripts/01-create-server.sh ha`) e fai tutte le demo su quello. Se vuoi spendere meno, crealo senza HA (`./scripts/01-create-server.sh`) e salta la Demo 2.

**Ordine consigliato:** 6 (passi 1–3, perché richiede attese lunghe) → 1 → 2 → 3 → 4 → 5 → 6 (passi 4–7) → pulizia.

### Che cosa fa `01-create-server.sh`

```bash
./scripts/01-create-server.sh       # senza HA
./scripts/01-create-server.sh ha    # con HA zone-redundant
```

1. Crea il gruppo di risorse `$RG` nella regione `$LOC`.
2. Crea un Flexible Server PostgreSQL 16, tier General Purpose, 32 GB di storage, con accesso pubblico limitato a `$MY_IP` (`--public-access` crea anche la regola di firewall).
3. Con l'argomento `ha` aggiunge l'HA zone-redundant: primario nella **zona 1**, standby nella **zona 2**. Prima controlla nell'help della CLI se esiste `--zonal-resiliency` (CLI ≥ 2.87) e altrimenti usa `--high-availability ZoneRedundant`.

La creazione richiede qualche minuto, di più con l'HA perché il servizio deve preparare anche lo standby.

---

## Demo 1 — Dentro il server e PgBouncer

**Che cosa dimostra.** Flexible Server esegue PostgreSQL "vero": vedi i parametri del motore, i processi, il WAL e i file come su un'installazione tua. Poi vedi il pooler integrato (PgBouncer, porta 6432) che assorbe molte connessioni client con poche connessioni al server.

### Come funziona

**`sql/01-inspect.sql`** usa solo viste e funzioni standard di PostgreSQL:

| Sezione | Cosa interroga | Che cosa mostra |
|---|---|---|
| 1. Parametri | `pg_settings` | memoria (`shared_buffers`, `work_mem`, `effective_cache_size`), connessioni, WAL e checkpoint. La colonna `context` dice se un parametro richiede riavvio (`postmaster`) o è dinamico. |
| 2. Processi | `pg_stat_activity` | PostgreSQL usa **un processo per connessione**: ogni riga ha un `pid` del sistema operativo. Vedi anche i processi di servizio (`checkpointer`, `walwriter`, `autovacuum launcher`…). |
| 3. WAL | `pg_current_wal_lsn()` prima e dopo un `INSERT` | Ogni commit scrive prima nel Write-Ahead Log. Il Log Sequence Number (LSN) cresce: è lo stesso flusso che alimenta standby, repliche e backup. |
| 4. File | `pg_relation_filepath()` | Una tabella è un file sul disco (`base/<oid_db>/<relfilenode>`). |
| 5. Database | `pg_database` | Oltre a `postgres` trovi `azure_maintenance` e `azure_sys`, usati dal servizio (in `azure_sys` vive Query Store, Demo 6). |

Lo script crea una tabella `wal_demo` e la elimina alla fine.

**`scripts/02-pgbouncer-bench.sh`**:
1. Imposta `pgbouncer.enabled=true` e `metrics.pgbouncer_diagnostics=on`. Sono parametri dinamici: non serve riavviare.
2. Prova `select 1` sulla porta 6432 ogni 10 secondi, fino a 2 minuti, finché PgBouncer risponde.
3. Inizializza il database di pgbench (`pgbench -i -s 10`, circa 1 milione di righe in `pgbench_accounts`). Lo fa a ogni esecuzione.
4. Lancia due volte lo stesso carico di sola lettura (`pgbench -S`, `CLIENTS` client per `SECS` secondi): prima sulla **5432** (diretto al server), poi sulla **6432** (PgBouncer). Aspetta che tu prema Invio prima di ciascun lancio, così hai il tempo di guardare le metriche.

**Perché PgBouncer cambia il quadro.** Ogni connessione diretta costa un processo e la sua memoria sul server. PgBouncer accetta molte connessioni client e le fa passare su un piccolo pool di connessioni al server, assegnandole per transazione. Il server vede un numero di backend stabile anche quando i client crescono.

### Passi
1. Crea il server, se non l'hai già fatto:
   ```bash
   ./scripts/01-create-server.sh
   ```
2. Verifica la connessione:
   ```bash
   psql -c "select version();"
   ```
   *Atteso:* PostgreSQL 16 e una connessione SSL.
3. Ispeziona il server:
   ```bash
   psql -f sql/01-inspect.sql
   ```
4. Confronta le due porte:
   ```bash
   CLIENTS=50 SECS=60 ./scripts/02-pgbouncer-bench.sh
   ```
   Nel portale apri **Monitoring → Metrics** e aggiungi *Active Connections* e, tra le metriche PgBouncer, *Active client connections*.

### Che cosa dovresti vedere
- In `01-inspect.sql`: due LSN diversi (`lsn_prima` < `lsn_dopo`), un percorso del tipo `base/…/…` e i tre database.
- In `02-pgbouncer-bench.sh`: con la 5432 le *Active Connections* del server salgono di circa `CLIENTS`; con la 6432 restano basse e stabili, mentre crescono le *client connections* di PgBouncer. Confronta anche `tps` e `latency average` nell'output di pgbench.

### Se qualcosa non va
- **`Connection timed out`**: manca la regola di firewall per il tuo IP (o il tuo IP è cambiato):
  ```bash
  az postgres flexible-server firewall-rule create --resource-group "$RG" --name "$SRV" \
    --rule-name AllowMyIP --start-ip-address "$MY_IP" --end-ip-address "$MY_IP"
  ```
  Qui `--name` è il nome del **server**.
- **`too many clients` sulla 5432**: hai superato `max_connections`, che dipende dalla SKU. È proprio il limite che il pooler aggira. Riduci `CLIENTS` e rilancia.
- **La 6432 non risponde**: aspetta qualche decina di secondi dopo l'attivazione. PgBouncer non è disponibile sul tier Burstable.
- **Nessuna metrica PgBouncer**: servono **entrambi** i parametri e le metriche compaiono dopo circa un minuto.

---

## Demo 2 — Failover forzato misurato dal client

**Che cosa dimostra.** Quanto dura davvero un failover dal punto di vista dell'applicazione, al posto dei valori indicati sulle slide. Learn indica **60–120 secondi** per l'HA zone-redundant, a volte di più. Vedi anche primario e standby scambiarsi le zone.

### Come funziona

**L'HA zone-redundant di Flexible Server.** Il servizio mantiene uno standby in un'altra zona di disponibilità e gli invia il WAL in **replica sincrona**: un commit viene confermato al client solo quando il WAL è al sicuro anche sullo standby (RPO pari a zero). Quando il primario si guasta, o quando chiedi un failover, lo standby applica il WAL che gli manca e viene promosso; poi il servizio aggiorna il record DNS del nome del server perché punti al nuovo primario. Infine ricrea uno standby nella zona che ha lasciato.

Ne seguono due cose pratiche:
- l'applicazione deve collegarsi con l'**FQDN** (`<srv>.postgres.database.azure.com`), mai con un IP;
- l'applicazione deve **riconnettersi e ripetere** le operazioni fallite: le connessioni aperte cadono.

**`scripts/03-failover-probe.sh`** è una piccola applicazione di prova:
1. Crea, se non c'è, la tabella `hb` (heartbeat).
2. Ogni secondo apre una **nuova connessione** all'FQDN ed esegue un `INSERT`. Il timeout di connessione è 2 secondi (`PGCONNECT_TIMEOUT=2`), così una connessione bloccata non ferma il loop.
3. Ogni 10 scritture riuscite stampa `ok (N scritture riuscite)`.
4. Al primo errore annota l'ora (`FAIL: …`); alla prima scrittura riuscita dopo un errore stampa `RIPRESA: scritture fallite per circa N s`.

Siccome ogni scrittura usa una connessione nuova, la sonda misura anche il tempo di propagazione del DNS verso il tuo client. La precisione è di qualche secondo.

**Il comando di failover**:
```bash
az postgres flexible-server restart --resource-group "$RG" --name "$SRV" --failover Forced
```
`Forced` simula un guasto: il primario viene fermato subito e lo standby promosso. `Planned` è il failover pianificato, più ordinato, che puoi usare per esempio per riportare il primario nella zona dell'applicazione.

### Prerequisito
Un server con **HA zone-redundant** in stato *Healthy*:
```bash
./scripts/01-create-server.sh ha
```
oppure, su un server esistente:
```bash
# CLI >= 2.87
az postgres flexible-server update -g "$RG" -n "$SRV" --zonal-resiliency Enabled
# CLI <= 2.86
az postgres flexible-server update -g "$RG" -n "$SRV" --high-availability ZoneRedundant
```
Nel portale, **Settings → High availability** deve mostrare *Healthy* e le zone di primario e standby.

### Passi
1. **Terminale A**, la sonda:
   ```bash
   source ./scripts/env.sh
   ./scripts/03-failover-probe.sh
   ```
   *Atteso:* una riga `ok (…)` ogni dieci secondi.
2. **Terminale B**, il failover:
   ```bash
   source ./scripts/env.sh
   az postgres flexible-server restart --resource-group "$RG" --name "$SRV" --failover Forced
   ```
3. Nel terminale A compaiono `FAIL: …` e, dopo un po', `RIPRESA: scritture fallite per circa N s`. **Annota N.**
4. Nel portale (*High availability*) le zone di primario e standby risultano **invertite**. Lo stato passa da *Failing Over* a *Replicating Data* e torna *Healthy*.
5. Confronta tre numeri: il tuo N, i 60–120 s di Learn e la durata totale dell'operazione nel portale. Quest'ultima è più lunga, perché comprende la ricostruzione dello standby, che non è un disservizio per l'applicazione.
6. Ferma la sonda con Ctrl+C.

**Non ripetere il failover prima di 15–20 minuti**: lo standby deve essere ricostruito.

### Perché il tuo N può essere diverso
- Se lo standby deve recuperare molto WAL (per esempio dopo un carico di scritture pesante) il failover può superare i 120 s.
- La cache DNS del client può allungare il tempo.
- La sonda ha una risoluzione di qualche secondo (2 s di timeout più 1 s di pausa).

### Se qualcosa non va
- `Failing over can only be triggered for zone redundant or same zone servers`: il server non ha HA.
- `… not in active state`: l'HA non è ancora *Healthy*. Aspetta.
- La sonda non riprende: controlla che `PGHOST` sia l'FQDN e non un IP. Se hai fatto prima la Demo 4, esegui di nuovo `source ./scripts/env.sh`: `PGPASSWORD` potrebbe contenere ancora un token Entra scaduto.

---

## Demo 3 — PITR dopo un errore umano

**Che cosa dimostra.** L'alta disponibilità non protegge dagli errori umani: lo standby riceve il `DROP TABLE` come qualunque altra modifica. Contro gli errori serve il ripristino point-in-time (PITR), che in Flexible Server crea **un server nuovo**.

### Come funziona

**I backup di Flexible Server.** Il servizio fa backup automatici dei file di dati (snapshot) e archivia il WAL in modo continuo. Per ripristinare a un istante T parte dal backup più recente prima di T e riapplica il WAL fino a T. Il WAL viene archiviato a intervalli, per questo il punto scelto deve essere un po' nel passato.

**`scripts/04-pitr.sh`**, passo per passo:
1. Esegue `sql/03-precious.sql`: crea la tabella `precious` e la riempie con 1000 righe.
2. Annota l'ora corrente in UTC: è il punto di ripristino `T0`.
3. **Aspetta 6 minuti**, così il WAL che contiene le 1000 righe è sicuramente archiviato.
4. Simula l'errore: `DROP TABLE precious` e verifica che la tabella non esista più (`to_regclass` restituisce NULL).
5. Lancia il ripristino:
   ```bash
   az postgres flexible-server restore --resource-group "$RG" --name "${SRV}-restored" \
     --source-server "$SRV" --restore-time "<T0>"
   ```
   Il comando aspetta che il nuovo server sia pronto: richiede alcuni minuti.
6. Conta le righe di `precious` sul server `${SRV}-restored`.
7. Stampa il comando per riportare **solo** la tabella sul server originale e quello per eliminare il server ripristinato.

### Prerequisito
Il server deve esistere da qualche minuto, così c'è già un backup. Nel portale, *Overview → Restore* mostra l'*Earliest restore point*: T0 deve essere successivo.

### Passi
1. Esegui lo script (circa 6 minuti di attesa più la creazione del server ripristinato):
   ```bash
   ./scripts/04-pitr.sh
   ```
2. *Atteso:* sul server originale `precious` non esiste più; sul server `${SRV}-restored` ci sono **1000 righe**.
3. Riporta solo la tabella persa sul server originale:
   ```bash
   PGHOST="${SRV}-restored.postgres.database.azure.com" pg_dump -d postgres -t precious | psql -d postgres
   ```
   `pg_dump` deve avere una versione uguale o superiore a quella del server (16).
4. Nel portale (*Overview → Restore*) guarda le opzioni: *Latest restore point*, *Custom restore point*, *Fast restore point* (solo da snapshot, più veloce ma meno preciso).
5. Elimina il server ripristinato:
   ```bash
   az postgres flexible-server delete --resource-group "$RG" --name "${SRV}-restored" --yes
   ```

### Da sapere
- Il PITR ripristina **l'intero server**, non una tabella. Per recuperare un singolo oggetto si passa da `pg_dump`, come al passo 3.
- Il server ripristinato è nella stessa regione e ha la stessa versione major; **non ha HA**, anche se l'originale ce l'aveva.
- Il server ripristinato è una risorsa a pagamento a sé: eliminalo quando hai finito.
- ⚠ Se non riesci a collegarti al server ripristinato, controlla che la regola di firewall per il tuo IP esista anche lì.

---

## Demo 4 — Accesso senza password con Microsoft Entra ID

**Che cosa dimostra.** Ci si collega a PostgreSQL con un token Microsoft Entra al posto di una password, e si dà accesso a un **gruppo** Entra con un unico ruolo nel database: entrare o uscire dal gruppo concede o toglie l'accesso.

### Come funziona
- Con l'autenticazione Entra attiva, il server accetta come password un **token di accesso** Entra emesso per la risorsa `oss-rdbms`. Il server verifica la firma e la validità del token e lo associa a un ruolo PostgreSQL.
- `az account get-access-token --resource-type oss-rdbms` chiede il token per l'utente con cui hai fatto `az login`. Il token scade dopo circa un'ora.
- La funzione `pgaadauth_create_principal('<nome>', is_admin, is_mfa)` crea nel database un ruolo collegato a un utente o a un gruppo Entra. Il ruolo è legato all'**ID dell'oggetto Entra**, non al nome.
- Per un gruppo: ti colleghi con **il nome del gruppo** come utente e **il tuo token personale** come password. Il server verifica che tu appartenga al gruppo.

### Passi
1. **Portale → il tuo server → Security → Authentication.** Scegli *PostgreSQL and Microsoft Entra authentication*, poi **Add Microsoft Entra Admins**, seleziona il tuo utente (o un gruppo) e salva. ⚠ Il cambio del metodo di autenticazione **riavvia il server**: aspetta che finisca.
2. Ottieni il token e collegati:
   ```bash
   az login
   export PGPASSWORD=$(az account get-access-token --resource-type oss-rdbms --query accessToken -o tsv)
   export PGUSER=$(az ad signed-in-user show --query userPrincipalName -o tsv)
   psql -d postgres -c "select current_user;"
   ```
   *Atteso:* `current_user` è il tuo UPN (per esempio `nome@dominio.com`).
3. Crea il ruolo per un gruppo Entra (devi essere admin Entra del server):
   ```sql
   select * from pgaadauth_create_principal('Nome del tuo gruppo', false, false);
   ```
   Il nome deve coincidere esattamente con il nome visualizzato del gruppo, **maiuscole comprese**.
4. Collegati come membro del gruppo: utente = **nome del gruppo**, password = il **tuo** token.
   ```bash
   PGUSER="Nome del tuo gruppo" psql -d postgres -c "select current_user;"
   ```
5. Revoca: togli l'utente dal gruppo in Entra e riprova con un token nuovo. Un token già emesso resta valido fino alla scadenza (fino a 60 minuti); per una revoca immediata elimina anche il ruolo nel database.
6. Alla fine ripristina le credenziali di amministratore:
   ```bash
   source ./scripts/env.sh
   ```

### Se qualcosa non va
- **Autenticazione fallita dopo un po'**: il token è scaduto. Rigeneralo (comando del passo 2).
- **Server con VNet integration**: serve una regola NSG in uscita verso il service tag `AzureActiveDirectory`.
- **Utente cancellato e ricreato in Entra con lo stesso nome**: il vecchio ruolo non vale per il nuovo utente, perché è legato all'ID. Ricrea il ruolo.

---

## Demo 5 — Private endpoint e DNS privato

**Che cosa dimostra.** Il punto in cui molti progetti di rete privata si bloccano: il **DNS**. Il private endpoint da solo non basta, serve che il nome del server venga risolto nell'IP privato.

### Come funziona

Flexible Server ha due modelli di rete, da scegliere **alla creazione**:
- **VNet integration**: il server vive dentro una subnet delegata. Non supporta private endpoint.
- **Accesso pubblico**, con firewall, a cui puoi aggiungere uno o più **private endpoint**: un'interfaccia di rete con IP privato in una tua VNet, collegata al server tramite Private Link.

La risoluzione del nome funziona così:
```
pgwpc-xx.postgres.database.azure.com
   └─ CNAME → pgwpc-xx.privatelink.postgres.database.azure.com
         ├─ dalla VNet collegata alla zona privata → record A 10.20.1.x (IP privato)
         └─ da Internet → indirizzo pubblico
```
Il client usa sempre lo stesso nome. Che arrivi all'IP privato dipende dal fatto che la sua VNet sia **collegata** alla zona DNS privata `privatelink.postgres.database.azure.com` e che in quella zona ci sia il record A del server.

**`scripts/05-private-endpoint.sh`**:
1. Crea la VNet `vnet-pg` (10.20.0.0/16) con la subnet `snet-pe` (10.20.1.0/24).
2. Crea il private endpoint `pe-<srv>` verso il server, con sub-resource `postgresqlServer`.
3. Mostra lo stato della connessione Private Link (atteso *Approved*: lo approvi automaticamente perché sei proprietario di entrambe le risorse).
4. Crea un **DNS zone group** sull'endpoint, che scrive e tiene aggiornato il record A nella zona `privatelink.postgres.database.azure.com`.
5. Elenca i record A della zona privata.
6. Esegue `nslookup` dal tuo computer, cioè **fuori** dalla VNet: vedi la risoluzione pubblica.

⚠ Il DNS zone group richiede che la zona privata esista già, e la VNet deve essere collegata alla zona per risolvere in privato. Se lo script si ferma al passo 4, crea zona e collegamento e rilancia dal passo 4:
```bash
az network private-dns zone create --resource-group "$RG" --name privatelink.postgres.database.azure.com
az network private-dns link vnet create --resource-group "$RG" \
  --zone-name privatelink.postgres.database.azure.com --name link-vnet-pg \
  --virtual-network vnet-pg --registration-enabled false
az network private-endpoint dns-zone-group create --resource-group "$RG" \
  --endpoint-name "pe-$SRV" --name default \
  --private-dns-zone privatelink.postgres.database.azure.com \
  --zone-name privatelink-postgres-database-azure-com
az network private-dns record-set a list --resource-group "$RG" \
  --zone-name privatelink.postgres.database.azure.com --output table
```

### Prerequisito
Un server con **accesso pubblico** (quello creato da `01-create-server.sh`) e la VNet nella stessa regione del server.

### Passi
1. Esegui:
   ```bash
   ./scripts/05-private-endpoint.sh
   ```
2. *Atteso:* stato della connessione `Approved` (descrizione `Auto-Approved`), un record A con un IP `10.20.1.x`, e da fuori un `nslookup` che restituisce l'indirizzo pubblico.
3. **Facoltativo:** crea una VM nella stessa subnet e verifica la risoluzione dall'interno. ⚠ Comando generico di Azure CLI, non preso dalla documentazione di PostgreSQL:
   ```bash
   az vm create --resource-group "$RG" --name vm-test --image Ubuntu2204 \
     --vnet-name vnet-pg --subnet snet-pe --admin-username azureuser --generate-ssh-keys
   ssh azureuser@<ip-pubblico-della-vm>
   nslookup <srv>.postgres.database.azure.com     # deve restituire 10.20.1.x
   ```
4. Riproduci l'errore più comune: nel portale, zona privata → *Virtual network links*, elimina il collegamento con `vnet-pg`. Ripeti `nslookup` dalla VM: il nome non viene più risolto nell'IP privato. Ricrea il collegamento per tornare alla situazione corretta.

### Da sapere
- Un server con VNet integration **non** può avere private endpoint: la scelta del modello di rete si fa alla creazione.
- Con DNS personalizzati o on-premises serve un inoltro condizionale per `privatelink.postgres.database.azure.com` verso il resolver di Azure (168.63.129.16), per esempio tramite Azure DNS Private Resolver.
- ⚠ Una pagina Learn mostra un esempio con `--group-id sites`; per PostgreSQL il valore corretto è `postgresqlServer`.

---

## Demo 6 — Query Store, attese e autonomous tuning

**Che cosa dimostra.** Il ciclo completo *osserva → diagnostica → raccomanda → misura*: Query Store trova la query più costosa, il campionamento delle attese dice dove passa il tempo, autonomous tuning propone un indice, e un nuovo carico misura il risultato.

### Come funziona
- **Query Store** registra testo, numero di esecuzioni e tempi delle query, aggregati per intervalli. I dati stanno nel database `azure_sys`, schema `query_store` (`qs_view`).
- **Wait sampling** campiona periodicamente gli eventi di attesa delle sessioni (I/O, lock, CPU…) e li espone in `query_store.pgms_wait_sampling_view`.
- **Autonomous tuning** (index tuning) analizza a intervalli regolari il carico registrato da Query Store, valuta indici ipotetici (con l'estensione `hypopg`) e propone `CREATE INDEX`, `DROP INDEX` e altre azioni. Stima il miglioramento del **costo del piano**, non del tempo. In modalità `report` **non applica nulla**: raccomanda e basta.

**`scripts/06-query-store-setup.sh`** imposta:

| Parametro | Valore | Significato |
|---|---|---|
| `pg_qs.query_capture_mode` | `top` | Query Store registra le query di primo livello |
| `pgms_wait_sampling.query_capture_mode` | `all` | campiona le attese di tutte le query |
| `pg_qs.interval_length_minutes` | `1` | intervalli di aggregazione da 1 minuto (ammessi 1–30, default 15) |
| `index_tuning.mode` | `report` | autonomous tuning attivo, solo raccomandazioni |
| `index_tuning.analysis_interval` | `60` | analisi ogni 60 minuti (il minimo; default 720) |

**`sql/06-load.sql`** crea `orders` con 2 milioni di righe e circa 100.000 clienti distinti, con la chiave primaria su `id` ma **nessun indice su `customer_id`**.

**`sql/06-orders-select.pgbench`** è uno script pgbench personalizzato: a ogni transazione sceglie un `customer_id` a caso ed esegue `select count(*), max(created_at) from orders where customer_id = :cid`. Senza indice ogni esecuzione legge l'intera tabella: è il caso tipico che autonomous tuning deve trovare.

**`sql/06-query-store.sql`** legge da `azure_sys` le 5 query su `orders` con il tempo totale più alto e i 10 eventi di attesa più frequenti.

### Tempi
I primi dati di Query Store arrivano dopo **fino a 20 minuti**; la prima analisi di autonomous tuning parte dopo **almeno 60 minuti** e serve carico in quell'intervallo. Fai i passi 1–3 con largo anticipo, anche il giorno prima.

### Passi
1. Abilita le funzioni:
   ```bash
   ./scripts/06-query-store-setup.sh
   ```
   Se il portale (*Server parameters*) segnala che un parametro richiede il riavvio:
   ```bash
   az postgres flexible-server restart --resource-group "$RG" --name "$SRV"
   ```
2. Crea la tabella senza indice:
   ```bash
   psql -f sql/06-load.sql
   ```
3. Genera carico, più volte nell'arco dell'ora di attesa:
   ```bash
   pgbench -n -c 4 -j 2 -T 300 -f sql/06-orders-select.pgbench
   ```
   (`-n` salta il VACUUM delle tabelle standard di pgbench, che qui non servono). Annota **latency average** e **tps**: sono il "prima".
4. Interroga Query Store:
   ```bash
   psql -d azure_sys -f sql/06-query-store.sql
   ```
   *Atteso:* la query su `orders` in cima per tempo totale; tra le attese, eventi di I/O se la tabella non sta tutta in memoria.
5. Leggi le raccomandazioni dal portale (**Intelligent Performance → Autonomous tuning**) o dalla CLI:
   ```bash
   az postgres flexible-server autonomous-tuning list-index-recommendations \
     --resource-group "$RG" --server-name "$SRV" --recommendation-type createindex \
     --query "[].{motivo:recommendationReason, sql:implementationDetails.script}" --output table
   ```
6. **Valuta** lo script suggerito e applicalo. È un `CREATE INDEX CONCURRENTLY`, quindi non può stare dentro una transazione:
   ```bash
   psql -d postgres -c '<script suggerito>'
   ```
7. Rilancia il carico del passo 3 e confronta latenza e tps con il "prima".

### Da sapere
- Autonomous tuning **raccomanda, non applica**; propone solo indici B-tree.
- Non considera tabelle partizionate, viste e tabelle temporanee; non funziona su repliche né su server in sola lettura.
- Richiede almeno 4 vCore. Query Store non va attivato sul tier Burstable.
- Se non vedi raccomandazioni: c'è stato abbastanza carico durante l'intervallo di analisi? Sono passati almeno 60 minuti dall'attivazione?

---

## Demo opzionali

### A — Elastic cluster (scale-out con Citus)

> ⚠ A giugno 2026 la CLI ha cambiato il comando: `--cluster-option` è stato rimosso, ora si usa `--node-count`. Controlla con `az postgres flexible-server create --help`. Verifica su Learn se la funzione è GA o preview nella tua regione. **Costo:** ogni nodo è un server: elimina il cluster subito dopo.

**Come funziona.** Un elastic cluster è un insieme di nodi Flexible Server con l'estensione Citus. Le tabelle distribuite vengono divise in shard tra i nodi in base a una colonna (sharding per riga) oppure assegnando interi schemi a un nodo (sharding per schema, comodo per il multi-tenant). Sulla porta **5432** ti colleghi al nodo coordinatore (DDL e operazioni di cluster); sulla **7432** a un nodo qualunque, scelto per bilanciare il carico (DML).

1. Crea il cluster (esempio con 2 nodi):
   ```bash
   az postgres flexible-server create --resource-group "$RG" --name "${SRV}-ec" --location "$LOC" \
     --admin-user "$ADMIN" --admin-password "$ADMIN_PASSWORD" --node-count 2 --public-access "$MY_IP"
   ```
   Aggiungi `--tier` e `--sku-name` se la tua versione di CLI li richiede.
2. Sharding per schema:
   ```sql
   CREATE SCHEMA exampleschema;
   SELECT citus_schema_distribute('exampleschema');
   SELECT * FROM citus_schemas;
   ```
3. Sharding per riga:
   ```sql
   CREATE TABLE events(tenant_id int, id bigserial, payload text, PRIMARY KEY (tenant_id, id));
   SELECT create_distributed_table('events', 'tenant_id');
   ```
   La chiave primaria deve includere la colonna di distribuzione.
4. Dove stanno gli shard, e ribilanciamento online:
   ```sql
   SELECT nodename, nodeport, table_name, pg_size_pretty(sum(shard_size))
   FROM citus_shards GROUP BY 1,2,3;
   SELECT citus_rebalance_start();
   ```

### B — Replica logica tra due server (dal workshop Microsoft)

**Come funziona.** La replica logica invia le modifiche riga per riga (non i blocchi del WAL fisico), quindi funziona anche tra versioni major diverse ed è usata per migrazioni e aggiornamenti. Il publisher espone una *publication*; il subscriber si iscrive con una *subscription*, che crea uno slot di replica sul publisher. **Lo schema non viene replicato**: le tabelle vanno create prima sul subscriber.

1. Crea due server (per esempio PostgreSQL 16 come publisher e 14 come subscriber) e le **stesse tabelle** sul subscriber.
2. Sul publisher:
   ```sql
   ALTER ROLE <utente> WITH REPLICATION;
   CREATE PUBLICATION my_pub;
   ALTER PUBLICATION my_pub ADD TABLE t1;
   ```
3. Sul subscriber:
   ```sql
   CREATE SUBSCRIPTION my_pub_subscription
   CONNECTION 'host=<publisher>.postgres.database.azure.com port=5432 dbname=<db> user=<utente> password=<password>'
   PUBLICATION my_pub
   WITH (copy_data=true, enabled=true, create_slot=true, slot_name='my_pub_slot');
   ```
4. Inserisci righe sul publisher e leggile sul subscriber.

⚠ Il lab originale non dice quali parametri impostare sul publisher (per esempio `wal_level = logical`, che richiede un riavvio). Controlla la pagina Learn *Logical replication* prima di provare. Con l'HA attiva, gli slot logici vanno sincronizzati sullo standby, altrimenti un failover può interrompere la replica.

---

## Pulizia (obbligatoria)

```bash
source ./scripts/env.sh
./scripts/99-cleanup.sh
```

Lo script mostra il gruppo di risorse, ti chiede di **scriverne il nome** per conferma e lancia `az group delete --name "$RG" --yes --no-wait`. Elimina tutto quello che sta nel gruppo: server, server ripristinati, VNet, endpoint, zona DNS, VM. È **irreversibile**: vengono eliminati anche i backup.

L'eliminazione prosegue in background. Controlla che sia finita con:
```bash
az group exists --name "$RG"     # deve restituire false
```

---

## Fonti

**Microsoft Learn** (Azure Database for PostgreSQL – Flexible Server): *Quickstart: create server*; *Configure high availability* (creazione, aggiornamento, failover forzato e pianificato); *Read replicas*; *Restore to latest restore point*; *PgBouncer*; *Query Store*; *Autonomous tuning* e *Use autonomous tuning recommendations*; *Microsoft Entra authentication* (concetti e configurazione); *Add private endpoint connections*; *Private access / Private Link*; *Elastic clusters* (creazione e modelli di sharding) e *Tutorial: microservices*; *Configure and access logs*; *Allow extensions*.

**Citus** (docs.citusdata.com): scelta della colonna di distribuzione, `create_distributed_table`.

**Workshop Microsoft** `github.com/microsoft/azure_pg_dev_workshop` (licenza MIT): lab PgBouncer e replica logica. Alcuni dati del repository sono datati e gli esempi non sono pensati per la produzione.
