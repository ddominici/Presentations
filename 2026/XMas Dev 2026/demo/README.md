# 🎄 Il Grinch non ruberà le nostre ricerche (vettoriali)!

Demo kit della sessione su **SQL Server 2025**: embeddings generati nel database, ricerca semantica esatta e approssimata (DiskANN), full-text e **Hybrid Search con Reciprocal Rank Fusion**. È tutto in un'unica web app, **GrinchShop**, e ogni schermata mostra il T-SQL eseguito con i tempi misurati dentro il batch.

```
grinch-vector-demo/
├── docker-compose.yml          SQL Server 2025 + Full-Text · proxy HTTPS Caddy
├── docker/sqlserver/Dockerfile immagine SQL Server + mssql-server-fts + CA demo
├── docker/proxy/Caddyfile      Caddy :11435 -> Ollama sul Mac :11434
├── certs/                      certificati generati da scripts/make-certs.sh
├── sql/
│   ├── 01_setup.sql            DB, PREVIEW_FEATURES, schema, registro modelli, SP, full-text
│   ├── 02_catalogo.sql         135 regali (generati da tools/catalogo.py)
│   ├── 03_modelli.sql          credential + EXTERNAL MODEL OpenAI / Ollama
│   ├── 04_embeddings_e_indici.sql  vettorizzazione + CREATE VECTOR INDEX
│   ├── 10_demo_palco.sql       tutte le demo in T-SQL puro (piano B)
│   ├── 20_trigrammi.sql        SERIE 2: 202.500 SKU, indice a trigrammi, fuzzy, vocabolario
│   └── 21_demo_trigrammi_palco.sql  SERIE 2 in T-SQL puro (piano B)
├── web/                        app Next.js, API server-side e interfaccia React
├── scripts/                    setup.sh, check.sh, make-certs.sh
└── tools/catalogo.py           generatore del catalogo demo
```

## Architettura

```
 Browser ──► Next.js (web/) ──TDS──► SQL Server 2025 (container x86_64)
                                         │  AI_GENERATE_EMBEDDINGS / VECTOR_DISTANCE / VECTOR_SEARCH
                                         │  FREETEXTTABLE / AI_GENERATE_CHUNKS
                                         ├──HTTPS──► api.openai.com            (EMB_OPENAI_LARGE)
                                         └──HTTPS──► Caddy :11435 ──HTTP──► Ollama sul Mac (Metal)
                                                                             (EMB_QWEN3_06B, EMB_GEMMA_300M)
```

Next.js gestisce l'interfaccia e le API; il codice server si collega a SQL Server con il driver `mssql` (Tedious), senza ODBC. Embeddings e ricerca vengono richiesti al database con T-SQL.

**Nota sul proxy locale:** SQL Server richiede HTTPS per le chiamate REST. Il kit crea un certificato locale e lo installa nel trust store del container; tuttavia `sp_invoke_external_rest_endpoint` può rifiutare certificati emessi da CA private con `Msg 31608` / `HRESULT: 0x80070008`, anche quando `curl` verifica lo stesso certificato. In tal caso la chiamata non raggiunge Caddy e la configurazione locale Ollama non funziona dal motore SQL. Per il percorso SQL → Ollama serve un endpoint HTTPS con certificato di una CA pubblicamente attendibile e hostname raggiungibile dal container. La sola verifica `curl` di `scripts/check.sh` non prova che SQL Server accetti il certificato. Vedi Troubleshooting.

## Modelli di embedding: perché questi tre

| Chiave | Modello | Dove | Dimensioni | Perché |
|---|---|---|---|---|
| `qwen3-06b` | `qwen3-embedding:0.6b` | Ollama | **1024** (native) | Modello predefinito nel `.env.example`; 0.6B parametri, sta nella RAM del portatile insieme a SQL Server; multilingue e adatto al confronto semantico in italiano. |
| `gemma-300m` | `embeddinggemma:300m` | Ollama | **768** | Modello piccolo e rapido per confrontare qualità e tempi con Qwen e OpenAI. |
| `openai-large` | `text-embedding-3-large` | OpenAI | 3072 → **1536** | Modello cloud opzionale; ridotto a 1536 dimensioni per il limite del tipo `vector`. |

Note pratiche:
- **Qwen3-Embedding** vuole un'**istruzione sulla query** (`Instruct: … \nQuery: …`) e niente sui documenti. **EmbeddingGemma** vuole `task: search result | query: …` per le domande e `title: … | text: …` per i documenti. `/api/embed` di Ollama **non** aggiunge prompt, quindi i prefissi sono in `dbo.ModelliEmbedding` e li applica il T-SQL. È anche un buon momento della sessione.
- Puoi cambiare i tag Ollama tramite `QWEN_MODEL` e `GEMMA_MODEL` in `.env`. Qwen deve restituire 1024 dimensioni con il parametro `dimensions`; la tabella SQL resta `vector(1024)`. Se cambi modello o prefissi, rigenera gli embeddings.
- `embeddinggemma-2` è appena uscito, ma quando ho controllato non aveva ancora punteggi MTEB pubblicati. Per una demo dal vivo ho scelto la versione consolidata.

## Prerequisiti (configurazione di riferimento: Mac Apple Silicon)

1. **Docker Desktop**. SQL Server gira come `linux/amd64`; su Apple Silicon abilita Rosetta per l'emulazione x86_64. Assegna almeno 6 GB di RAM alla VM Docker; il container SQL ha `MSSQL_MEMORY_LIMIT_MB=4096`.
2. **Node.js 20.9 o superiore** e npm per la web app.
3. **Ollama** nativo sul Mac, se vuoi usare modelli locali. Installa Ollama e scarica i modelli indicati in `.env`; lo script di setup non li scarica automaticamente.
4. (Opzionale) una **API key OpenAI** per `text-embedding-3-large`.

Non serve installare ODBC per la web app. Python serve solo se vuoi rigenerare `sql/02_catalogo.sql` da `tools/catalogo.py`.

## Setup (una volta, ~10 minuti)

```bash
cp .env.example .env            # modifica le password/modelli; OPENAI_API_KEY è opzionale
# Scarica in Ollama i due modelli configurati in .env (valori predefiniti):
ollama pull qwen3-embedding:0.6b
ollama pull embeddinggemma:300m
./scripts/setup.sh              # certificati, container, database, modelli, SKU, embeddings e indici
./scripts/check.sh              # controlli pre-flight

cd web
npm ci
npm run dev                     # http://localhost:8025
```

Se hai cambiato `QWEN_MODEL` o `GEMMA_MODEL` in `.env`, scarica quei tag con `ollama pull <tag>`. Lo script `setup.sh` mostra un promemoria ma i comandi `ollama pull` al suo interno sono disattivati.

Per il modello OpenAI, imposta `OPENAI_API_KEY` nel `.env` prima del setup. Dall'app puoi poi usare **⚙ Sotto il cofano › Applica configurazione** e generare gli embeddings per `openai-large`.

### Configurazione

`scripts/setup.sh` carica `.env` come file di shell: racchiudi tra virgolette i valori contenenti `;`, in particolare `SQL_CONN`. Il file `.env.example` lo fa già. La web app legge il `.env` nella radice del progetto; le variabili SQL opzionali sono `SQL_SERVER` (default `localhost`), `SQL_PORT` (`1433`), `SQL_USER` (`sa`) e `SQL_DATABASE` (`GrinchShop`). `SA_PASSWORD`, `DEFAULT_MODEL`, `OPENAI_API_KEY`, `OLLAMA_URL`, `OLLAMA_SQL_URL`, `QWEN_MODEL` e `GEMMA_MODEL` sono le altre impostazioni usate dal kit.

`./scripts/setup.sh --no-embed` salta solo la fase 6 (generazione embeddings e indici). La fase 5 continua a creare e provare i modelli esterni.

## La web app: un tab per atto (scorciatoie `⌥1` … `⌥8`)

| Tab | Cosa mostra | Funzionalità SQL Server 2025 |
|---|---|---|
| 1 · La LIKE del Grinch | `LIKE '%trekking%'` → 10 risultati, 8 invernali ❄. La frase completa → 0 risultati | il problema |
| 2 · Embeddings | vettori, norma, "barcode" dei primi 48 valori, matrice delle distanze (anche IT↔EN) | `AI_GENERATE_EMBEDDINGS`, `VECTOR_NORM`, `VECTOR_DISTANCE` |
| 3 · Ricerca semantica | kNN esatto oppure ANN, con filtri su prezzo e categoria | `vector`, `VECTOR_DISTANCE`, `VECTOR_SEARCH` + `TOP (N) WITH APPROXIMATE` |
| 4 · Full-text | nomi e codici esatti (Lumen X200), sintassi booleana `AND NOT` | `FREETEXTTABLE`, `CONTAINSTABLE` (italiano, LCID 1040) |
| 5 · Hybrid search | tre colonne affiancate: FT, vettoriale, RRF. Pesi e *k* regolabili dal vivo | RRF in un'unica query T-SQL |
| 6 · Modelli a confronto | stessa domanda, tre modelli, tempi di embedding e di ricerca separati | `EXTERNAL MODEL` multipli |
| 7 · Letterina | la letterina viene spezzata in chunk e per ogni desiderio escono 3 regali | `AI_GENERATE_CHUNKS` + embeddings in `CROSS APPLY` |
| ⚙ Sotto il cofano | versione, FTS, preview, external model, avanzamento embeddings, indici DiskANN, diagnostica | `sys.external_models`, `sys.vector_indexes` |

Il catalogo (135 regali) è costruito con delle **trappole** apposta:
- 8 prodotti **invernali** contengono la parola *trekking*: la LIKE li adora.
- I prodotti giusti per "chi odia il freddo" dicono *escursione*, *cammino*, *hiking*, *sentiero*: la LIKE non li vede, i vettori sì.
- Nomi e codici rari (*Lumen X200*, *Ventoux 28*, *Aurora ANC 700*) sono il terreno del full-text: da qui nasce la necessità dell'ibrida.

Il bollino ❄/☀ sulle card è solo un'evidenziazione visiva lato browser, così il pubblico vede l'errore al volo.

## Scaletta demo consigliata (≈ 25 minuti di demo su 60)

1. **Tab 1** (2'): `trekking` → indica i ❄. Poi il chip con la frase intera → 0 risultati.
2. **Tab 2** (4'): *scarpe da montagna / scarponi da escursione / hiking boots / panettone*. Fai notare la distanza IT↔EN e il T-SQL: un `UPDATE` con `AI_GENERATE_EMBEDDINGS`.
3. **Tab 3** (5'): la frase del trekking → Canarie, Stromboli, sandali. Attiva **ANN**, aggiungi *prezzo max 300*: il filtro è applicato durante la ricerca. Mostra i due tempi (embedding vs ricerca).
4. **Tab 4** (3'): *Lumen X200* (FT perfetto), poi `trekking AND NOT (neve OR freddo OR inverno)`: si può fare anche così, ma bisogna sapere già cosa escludere.
5. **Tab 5** (5'): *Lumen X200 per escursioni notturne*. Le tre colonne, poi muovi i cursori dei pesi.
6. **Tab 6** (3'): cloud contro locale. Il messaggio: **il modello è una scelta di configurazione, non di architettura** (`CREATE EXTERNAL MODEL`).
7. **Tab 7** (3'): la letterina di Sofia, chiusura natalizia.

**Onestà sul palco**: gli embeddings gestiscono male la **negazione** ("odia il freddo"). Funziona perché il modello sposta la query verso "caldo/sole", non perché "capisca il NOT". Provalo prima con il modello che userai: se un prodotto ❄ resta in alto, è un ottimo spunto per l'ibrida e per i filtri strutturati.

## Stato delle funzionalità (verificato a novembre 2026)

- **GA** in SQL Server 2025: tipo `vector`, `VECTOR_DISTANCE`, `VECTOR_NORM`, `CREATE EXTERNAL MODEL`, `AI_GENERATE_EMBEDDINGS`.
- **Preview** in SQL Server 2025 (`PREVIEW_FEATURES = ON`): `CREATE VECTOR INDEX` (DiskANN) e `VECTOR_SEARCH`. Su Azure SQL Database, Managed Instance (always-up-to-date) e SQL database in Fabric sono GA da settembre 2026.
- `VECTOR_SEARCH` con indici *latest version* usa `SELECT TOP (N) WITH APPROXIMATE … ORDER BY distance`. Le build con indici precedenti usano `TOP_N = k`: l'app prova la prima sintassi e, se non va, passa alla seconda (lo segnala in giallo).
- Il vector index richiede almeno **100 righe** e una PK clustered `int` a colonna singola. Non si può fare `TRUNCATE` su una tabella che ha un vector index.

## Troubleshooting

| Sintomo | Causa / rimedio |
|---|---|
| Build: `mssql-server-2025.list` 404 | Controlla `VERSION_ID` dell'immagine (`docker run --rm --entrypoint cat mcr.microsoft.com/mssql/server:2025-latest /etc/os-release`) e la lista su packages.microsoft.com/config/ubuntu/. In alternativa scegli un tag dell'immagine legato a una versione specifica di Ubuntu. |
| `IsFullTextInstalled = 0` | Stai usando l'immagine ufficiale e non `grinch/sqlserver2025-fts`. Ricostruisci: `docker compose build --no-cache sqlserver`. |
| `Msg 31608` / `HRESULT: 0x80070008` chiamando Ollama da SQL | Il messaggio è fuorviante: può indicare che il client REST di SQL Server rifiuta il certificato TLS della CA privata locale. `curl` riuscito non prova che l'engine SQL accetti la stessa CA. Il kit ha verificato questo caso anche dopo aver installato la CA nel container. Per il percorso SQL → Ollama usa un hostname raggiungibile dal container con certificato di una CA pubblicamente attendibile; in alternativa serve spostare la chiamata embedding fuori da SQL (modifica architetturale, non inclusa). Gli XEvent `ai_generate_embeddings_summary` e `external_rest_endpoint_summary` aiutano a confermare l'errore. |
| Il proxy risponde 502 | Ollama non è raggiungibile da Docker. Prova `launchctl setenv OLLAMA_HOST 0.0.0.0` e riavvia l'app Ollama. |
| Dimensione errata (2560 o 4096 invece di 1024) con `qwen3-embedding:4b`/`8b` | Ollama troppo vecchio, ignora `dimensions`: aggiornalo. |
| `ollama pull` non viene eseguito dal setup | È intenzionale: `scripts/setup.sh` stampa un promemoria ma non scarica modelli. Esegui manualmente `ollama pull <tag>` usando i valori di `QWEN_MODEL` e `GEMMA_MODEL` in `.env`. |
| `Msg 156` vicino a `TABLE`, poi `@k` o `@r` non dichiarate | Errori a cascata di sintassi in `sql/04_embeddings_e_indici.sql`. Le dichiarazioni dello scalare e della variabile tabella devono restare separate. |
| Errore "table is read-only" generando embeddings | Build con vector index che blocca le DML: l'app e lo script `04` rimuovono l'indice prima di generare e lo ricreano dopo. |
| OpenAI 401 | Chiave errata. Correggi `.env`, poi **Applica configurazione**. Il nome del credential deve essere `https://api.openai.com`. |
| Wi-Fi della conferenza assente | Ollama locale evita chiamate cloud, ma verifica prima che SQL Server riesca a chiamare il proxy HTTPS locale; il certificato privato può impedire il percorso. |

## Piano B

- `sql/10_demo_palco.sql` contiene tutti gli atti in T-SQL puro, da eseguire in SSMS o VS Code.
- Registra un video di backup della demo completa la sera prima.

---

# 🔤 Serie 2 · Il Grinch sbaglia a scrivere: trigrammi e fuzzy search

Una seconda sessione, separata dalla prima, con deck e demo propri. Usa lo stesso container e lo stesso catalogo e aggiunge **202.500 SKU** (`dbo.Articoli`). La pagina è **http://localhost:8025/trigrammi**, con un link incrociato nell'intestazione delle due pagine. `setup.sh` esegue già `20_trigrammi.sql`.

| Tab | Cosa mostra | Tecnica |
|---|---|---|
| 1 · Anatomia | trigrammi di due parole affiancate, quelli in comune evidenziati; Jaccard vs `EDIT_DISTANCE`, `EDIT_DISTANCE_SIMILARITY`, `JARO_WINKLER_SIMILARITY` | `dbo.TrigrammiParole()` (stile pg_trgm, collation CI_AI) |
| 2 · LIKE '%…%' su 200k SKU | stessa ricerca, due strade: **letture logiche** prese da `SET STATISTICS IO`, CPU, righe | scan vs `dbo.usp_CercaSkuTrigrammi`: 3 trigrammi più rari (vista indicizzata delle frequenze) → `INTERSECT` di seek → verifica `LIKE` |
| 3 · Errori di battitura | “panetone cioccolatto”: LIKE 0, full-text 0, trigrammi trovano il panettone | candidati via trigrammi, ranking con Jaro-Winkler parola per parola |
| 4 · Forse cercavi… | corregge le parole fuori vocabolario e rilancia il full-text | vocabolario del catalogo + trigrammi + `EDIT_DISTANCE(…, 2)` |
| 5 · Manutenzione | MB e righe di ogni struttura, trigrammi comuni e rari, INSERT di uno SKU “GRINCH” indicizzato dal trigger | `sys.dm_db_partition_stats`, trigger, vista indicizzata |

Note tecniche:
- SQL Server non ha un indice a trigrammi nativo: si costruisce con una tabella `(Trigramma, Id)` con chiave clustered, una funzione inline basata su `GENERATE_SERIES` e un trigger. È lo schema reso noto da Paul White e Aaron Bertrand su sqlperformance.com.
- Le funzioni **fuzzy** (`EDIT_DISTANCE`, `EDIT_DISTANCE_SIMILARITY`, `JARO_WINKLER_DISTANCE`, `JARO_WINKLER_SIMILARITY`) sono **GA in SQL Server 2025 dalla CU11**. Sulle build precedenti funzionano con `PREVIEW_FEATURES = ON`, già attivo nel database della demo. Non accettano i tipi `(max)` né le collation `SQL_*`.
- La vista indicizzata impone `QUOTED_IDENTIFIER ON`: `setup.sh` usa `sqlcmd -I`; in SSMS è già il default.
- Le letture logiche arrivano dai messaggi di `STATISTICS IO`. Se il driver non li restituisce, la card mostra "STATISTICS IO non disponibile" e restano i tempi.

Scaletta (≈ 20 minuti di demo): tab 1 (3') → tab 2 con `015-NER-XL`, poi `GRINCH` (5') → tab 3 con i chip (4') → tab 4 (4') → tab 5: inserisci, cerca, rimuovi (4').

---
*Bit, il procione ladro di query, è una mascotte originale della sessione; i suoi SVG sono in `web/public/img/`.*
