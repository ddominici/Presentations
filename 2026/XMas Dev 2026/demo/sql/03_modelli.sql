/* =====================================================================
   03_modelli.sql  -  EXTERNAL MODEL per OpenAI e Ollama
   Eseguire in modalità SQLCMD (SSMS: Query > SQLCMD Mode) oppure con
   scripts/setup.sh, che passa le variabili da .env.
   L'app fa la stessa cosa dal tab "Sotto il cofano" > "Applica configurazione".
   ===================================================================== */
-- In SSMS (SQLCMD Mode) togli il "--" a queste righe.
-- NON lasciarle attive con scripts/setup.sh: :setvar prevale su sqlcmd -v.
--:setvar OPENAI_API_KEY "sk-INSERISCI-LA-TUA-CHIAVE"
--:setvar OLLAMA_SQL_URL "https://ollama-proxy:11435/api/embed"
--:setvar QWEN_MODEL "qwen3-embedding:0.6b"
--:setvar GEMMA_MODEL "embeddinggemma:300m"

USE GrinchShop;
GO

/* ---------- OpenAI ----------------------------------------------------
   Il nome del credential deve essere il prefisso dell'URL chiamato.     */
IF EXISTS (SELECT 1 FROM sys.database_scoped_credentials WHERE name = 'https://api.openai.com')
    ALTER DATABASE SCOPED CREDENTIAL [https://api.openai.com]
        WITH IDENTITY = 'HTTPEndpointHeaders', SECRET = '{"Authorization":"Bearer $(OPENAI_API_KEY)"}';
ELSE
    CREATE DATABASE SCOPED CREDENTIAL [https://api.openai.com]
        WITH IDENTITY = 'HTTPEndpointHeaders', SECRET = '{"Authorization":"Bearer $(OPENAI_API_KEY)"}';
GO

IF EXISTS (SELECT 1 FROM sys.external_models WHERE name = 'EMB_OPENAI_LARGE') DROP EXTERNAL MODEL EMB_OPENAI_LARGE;
GO
CREATE EXTERNAL MODEL EMB_OPENAI_LARGE
WITH (
    LOCATION   = 'https://api.openai.com/v1/embeddings',
    API_FORMAT = 'OpenAI',
    MODEL_TYPE = EMBEDDINGS,
    MODEL      = 'text-embedding-3-large',
    CREDENTIAL = [https://api.openai.com],
    PARAMETERS = '{"dimensions":1536,"sql_rest_options":{"retry_count":3}}'
);
GO

/* ---------- Ollama (in locale, dietro un proxy HTTPS) -----------------
   SQL Server accetta solo endpoint HTTPS: docker compose avvia Caddy
   (servizio "ollama-proxy") che termina TLS e inoltra a Ollama sul Mac. */
IF EXISTS (SELECT 1 FROM sys.external_models WHERE name = 'EMB_QWEN3_4B') DROP EXTERNAL MODEL EMB_QWEN3_4B;  -- vecchio nome
GO
IF EXISTS (SELECT 1 FROM sys.external_models WHERE name = 'EMB_QWEN3_06B') DROP EXTERNAL MODEL EMB_QWEN3_06B;
GO
CREATE EXTERNAL MODEL EMB_QWEN3_06B
WITH (
    LOCATION   = '$(OLLAMA_SQL_URL)',
    API_FORMAT = 'Ollama',
    MODEL_TYPE = EMBEDDINGS,
    MODEL      = '$(QWEN_MODEL)',
    PARAMETERS = '{"dimensions":1024}'      -- 0.6b: 1024 native; con 4b/8b riduce a 1024 (Matryoshka)
);
GO
IF EXISTS (SELECT 1 FROM sys.external_models WHERE name = 'EMB_GEMMA_300M') DROP EXTERNAL MODEL EMB_GEMMA_300M;
GO
CREATE EXTERNAL MODEL EMB_GEMMA_300M
WITH (
    LOCATION   = '$(OLLAMA_SQL_URL)',
    API_FORMAT = 'Ollama',
    MODEL_TYPE = EMBEDDINGS,
    MODEL      = '$(GEMMA_MODEL)'
);
GO

-- Smoke test: lunghezza dei vettori restituiti
SELECT Modello = 'EMB_QWEN3_06B',
       Dim = (SELECT COUNT(*) FROM OPENJSON(CAST(AI_GENERATE_EMBEDDINGS(N'Buon Natale' USE MODEL EMB_QWEN3_06B) AS nvarchar(max))));
SELECT Modello = 'EMB_GEMMA_300M',
       Dim = (SELECT COUNT(*) FROM OPENJSON(CAST(AI_GENERATE_EMBEDDINGS(N'Buon Natale' USE MODEL EMB_GEMMA_300M) AS nvarchar(max))));
GO
SELECT * FROM sys.external_models;
GO
