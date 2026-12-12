/* =====================================================================
   SQL Server 2025 - Il Grinch non ruberà le nostre ricerche (vettoriali)!
   01_setup.sql  -  database, configurazione, schema, full-text
   Eseguire come sysadmin (sa). Idempotente: può essere rilanciato.
   ===================================================================== */
USE master;
GO
-- Le chiamate REST verso OpenAI / Ollama passano da questo motore
EXEC sp_configure 'external rest endpoint enabled', 1;
RECONFIGURE WITH OVERRIDE;
GO

IF DB_ID('GrinchShop') IS NULL
    CREATE DATABASE GrinchShop COLLATE Latin1_General_100_CI_AS_SC_UTF8;
GO
ALTER DATABASE GrinchShop SET COMPATIBILITY_LEVEL = 170;  -- richiesto da AI_GENERATE_CHUNKS
GO
USE GrinchShop;
GO
-- Vector index, VECTOR_SEARCH e AI_GENERATE_CHUNKS sono ancora in preview su SQL Server 2025
ALTER DATABASE SCOPED CONFIGURATION SET PREVIEW_FEATURES = ON;
GO
-- La master key protegge i DATABASE SCOPED CREDENTIAL (API key OpenAI)
IF NOT EXISTS (SELECT 1 FROM sys.symmetric_keys WHERE name = '##MS_DatabaseMasterKey##')
    CREATE MASTER KEY ENCRYPTION BY PASSWORD = N'N0n-Rub4re-I-Vettori!';
GO

/* ---------------------------------------------------------------------
   Schema
   --------------------------------------------------------------------- */
IF OBJECT_ID('dbo.Prodotti') IS NULL
CREATE TABLE dbo.Prodotti
(
    ProdottoId   int            NOT NULL CONSTRAINT PK_Prodotti PRIMARY KEY CLUSTERED,
    Nome         nvarchar(200)  NOT NULL,
    Categoria    nvarchar(60)   NOT NULL,
    Prezzo       decimal(10,2)  NOT NULL,
    Descrizione  nvarchar(2000) NOT NULL,
    Tag          nvarchar(400)  NOT NULL,
    -- il testo che diventa embedding (e su cui gira la LIKE "classica")
    TestoRicerca AS (Nome + N'. ' + Descrizione + N' Categoria: ' + Categoria + N'. Tag: ' + Tag) PERSISTED
);
GO

-- Registro dei modelli: l'app legge da qui dimensioni, tabella, prefissi
IF OBJECT_ID('dbo.ModelliEmbedding') IS NULL
CREATE TABLE dbo.ModelliEmbedding
(
    Chiave            varchar(30)    NOT NULL CONSTRAINT PK_ModelliEmbedding PRIMARY KEY,
    Etichetta         nvarchar(100)  NOT NULL,
    Provider          varchar(10)    NOT NULL CHECK (Provider IN ('openai','ollama')),
    ModelloEsterno    sysname        NOT NULL,   -- nome dell'EXTERNAL MODEL
    ModelloProvider   nvarchar(100)  NOT NULL,   -- nome del modello lato provider
    Dimensioni        int            NOT NULL,
    TabellaEmbedding  sysname        NOT NULL,
    PrefissoQuery     nvarchar(400)  NOT NULL DEFAULT N'',
    TemplateDocumento nvarchar(400)  NOT NULL DEFAULT N'{testo}',
    Note              nvarchar(400)  NULL
);
GO

-- Una tabella di embedding per modello: dimensioni diverse, indici vettoriali separati.
-- Requisito del vector index: chiave primaria clustered su una singola colonna int.
IF OBJECT_ID('dbo.Emb_OpenAI_Large') IS NULL
CREATE TABLE dbo.Emb_OpenAI_Large
(
    ProdottoId int NOT NULL CONSTRAINT PK_Emb_OpenAI_Large PRIMARY KEY CLUSTERED
               CONSTRAINT FK_Emb_OpenAI_Large REFERENCES dbo.Prodotti(ProdottoId),
    Embedding  vector(1536) NOT NULL,
    GeneratoIl datetime2(0) NOT NULL DEFAULT SYSUTCDATETIME()
);
-- Migrazione da qwen3-embedding:4b (troppa RAM sul portatile): via la vecchia tabella
IF OBJECT_ID('dbo.Emb_Qwen3_4B') IS NOT NULL DROP TABLE dbo.Emb_Qwen3_4B;
IF OBJECT_ID('dbo.ModelliEmbedding') IS NOT NULL DELETE dbo.ModelliEmbedding WHERE Chiave = 'qwen3-4b';
IF OBJECT_ID('dbo.Emb_Qwen3_06B') IS NULL
CREATE TABLE dbo.Emb_Qwen3_06B
(
    ProdottoId int NOT NULL CONSTRAINT PK_Emb_Qwen3_06B PRIMARY KEY CLUSTERED
               CONSTRAINT FK_Emb_Qwen3_06B REFERENCES dbo.Prodotti(ProdottoId),
    Embedding  vector(1024) NOT NULL,
    GeneratoIl datetime2(0) NOT NULL DEFAULT SYSUTCDATETIME()
);
IF OBJECT_ID('dbo.Emb_Gemma_300M') IS NULL
CREATE TABLE dbo.Emb_Gemma_300M
(
    ProdottoId int NOT NULL CONSTRAINT PK_Emb_Gemma_300M PRIMARY KEY CLUSTERED
               CONSTRAINT FK_Emb_Gemma_300M REFERENCES dbo.Prodotti(ProdottoId),
    Embedding  vector(768) NOT NULL,
    GeneratoIl datetime2(0) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------------------------------------------------------------------
   Registro modelli
   - OpenAI text-embedding-3-large ridotto a 1536 dimensioni (Matryoshka):
     il tipo vector float32 arriva a 1998 dimensioni.
   - Qwen3-Embedding 0.6B: 1024 dim native (il parametro "dimensions" resta per
     poter passare a 4b/8b, che ne hanno 2560/4096, senza cambiare tabella).
     Vuole un'istruzione sulla QUERY, nessun prefisso sui documenti.
   - EmbeddingGemma 300M: 768 dim, prompt "task: ... | query:" e "title: ... | text:".
   Ollama /api/embed NON applica prompt template: i prefissi li mettiamo noi.
   --------------------------------------------------------------------- */
MERGE dbo.ModelliEmbedding AS t
USING (VALUES
 ('openai-large', N'OpenAI text-embedding-3-large (1536)', 'openai', N'EMB_OPENAI_LARGE', N'text-embedding-3-large', 1536, N'Emb_OpenAI_Large',
   N'', N'{testo}', N'Cloud. Migliore qualità OpenAI, dimensioni ridotte con il parametro dimensions.'),
 ('qwen3-06b', N'Ollama qwen3-embedding:0.6b (1024)', 'ollama', N'EMB_QWEN3_06B', N'qwen3-embedding:0.6b', 1024, N'Emb_Qwen3_06B',
   N'Instruct: Given a Christmas gift request, retrieve the catalog products that best satisfy it' + NCHAR(10) + N'Query: ', N'{testo}',
   N'Locale. Multilingue, leggero (0.6B): gira comodo su un portatile accanto a SQL Server.'),
 ('gemma-300m', N'Ollama embeddinggemma:300m (768)', 'ollama', N'EMB_GEMMA_300M', N'embeddinggemma:300m', 768, N'Emb_Gemma_300M',
   N'task: search result | query: ', N'title: {nome} | text: {testo}',
   N'Locale. 300M parametri, velocissimo: il modello "da portatile".')
) AS s (Chiave, Etichetta, Provider, ModelloEsterno, ModelloProvider, Dimensioni, TabellaEmbedding, PrefissoQuery, TemplateDocumento, Note)
ON t.Chiave = s.Chiave
WHEN MATCHED THEN UPDATE SET Etichetta = s.Etichetta, Provider = s.Provider, ModelloEsterno = s.ModelloEsterno,
     ModelloProvider = s.ModelloProvider, Dimensioni = s.Dimensioni, TabellaEmbedding = s.TabellaEmbedding,
     PrefissoQuery = s.PrefissoQuery, TemplateDocumento = s.TemplateDocumento, Note = s.Note
WHEN NOT MATCHED THEN INSERT VALUES (s.Chiave, s.Etichetta, s.Provider, s.ModelloEsterno, s.ModelloProvider, s.Dimensioni,
     s.TabellaEmbedding, s.PrefissoQuery, s.TemplateDocumento, s.Note);
GO

/* ---------------------------------------------------------------------
   Stored procedure: genera gli embeddings mancanti a blocchi
   (l'app la chiama in loop per mostrare la barra di avanzamento)
   --------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_GeneraEmbeddings
    @Chiave varchar(30),
    @Batch  int = 20
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @tab sysname, @model sysname, @dim int, @tpl nvarchar(400), @sql nvarchar(max);

    SELECT @tab = TabellaEmbedding, @model = ModelloEsterno, @dim = Dimensioni, @tpl = TemplateDocumento
    FROM dbo.ModelliEmbedding WHERE Chiave = @Chiave;
    IF @tab IS NULL THROW 50001, 'Modello non registrato in dbo.ModelliEmbedding', 1;

    SET @sql = N'
    DECLARE @t TABLE (ProdottoId int PRIMARY KEY, Emb nvarchar(max));

    INSERT INTO @t (ProdottoId, Emb)
    SELECT TOP (@Batch) p.ProdottoId,
           CAST(AI_GENERATE_EMBEDDINGS(
                   REPLACE(REPLACE(@tpl, N''{nome}'', p.Nome), N''{testo}'', p.TestoRicerca)
                   USE MODEL ' + QUOTENAME(@model) + N') AS nvarchar(max))
    FROM dbo.Prodotti AS p
    WHERE NOT EXISTS (SELECT 1 FROM dbo.' + QUOTENAME(@tab) + N' AS e WHERE e.ProdottoId = p.ProdottoId)
    ORDER BY p.ProdottoId;

    IF EXISTS (SELECT 1 FROM @t) AND NOT EXISTS (SELECT 1 FROM @t WHERE Emb IS NOT NULL)
        THROW 50002, ''Il modello non ha restituito embeddings: controlla endpoint, certificato e XEvent ai_generate_embeddings_summary'', 1;

    INSERT INTO dbo.' + QUOTENAME(@tab) + N' (ProdottoId, Embedding)
    SELECT ProdottoId, CAST(Emb AS vector(' + CAST(@dim AS nvarchar(10)) + N'))
    FROM @t WHERE Emb IS NOT NULL;

    SELECT Generati = @@ROWCOUNT,
           Mancanti = (SELECT COUNT(*) FROM dbo.Prodotti p
                       WHERE NOT EXISTS (SELECT 1 FROM dbo.' + QUOTENAME(@tab) + N' e WHERE e.ProdottoId = p.ProdottoId)),
           Totale   = (SELECT COUNT(*) FROM dbo.Prodotti);';

    EXEC sp_executesql @sql, N'@Batch int, @tpl nvarchar(400)', @Batch = @Batch, @tpl = @tpl;
END;
GO

/* ---------------------------------------------------------------------
   Stored procedure: (ri)crea l'indice vettoriale DiskANN per un modello
   --------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_RicostruisciIndiceVettoriale
    @Chiave varchar(30),
    @SoloDrop bit = 0
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @tab sysname, @idx sysname, @sql nvarchar(max);
    SELECT @tab = TabellaEmbedding FROM dbo.ModelliEmbedding WHERE Chiave = @Chiave;
    IF @tab IS NULL THROW 50001, 'Modello non registrato', 1;
    SET @idx = N'VIX_' + @tab;

    IF EXISTS (SELECT 1 FROM sys.indexes        WHERE name = @idx AND object_id = OBJECT_ID(N'dbo.' + @tab))
    OR EXISTS (SELECT 1 FROM sys.vector_indexes WHERE name = @idx AND object_id = OBJECT_ID(N'dbo.' + @tab))
    BEGIN
        SET @sql = N'DROP INDEX ' + QUOTENAME(@idx) + N' ON dbo.' + QUOTENAME(@tab) + N';';
        EXEC (@sql);
    END;
    IF @SoloDrop = 1 RETURN;

    -- l'indice richiede almeno 100 righe
    DECLARE @n int;
    SET @sql = N'SELECT @n = COUNT(*) FROM dbo.' + QUOTENAME(@tab) + N';';
    EXEC sp_executesql @sql, N'@n int OUTPUT', @n = @n OUTPUT;
    IF @n < 100 THROW 50003, 'Servono almeno 100 righe di embedding per creare il vector index', 1;

    SET @sql = N'CREATE VECTOR INDEX ' + QUOTENAME(@idx) + N' ON dbo.' + QUOTENAME(@tab) + N'(Embedding)
        WITH (METRIC = ''cosine'', TYPE = ''diskann'');';
    EXEC (@sql);
END;
GO

/* ---------------------------------------------------------------------
   Full-text (italiano = LCID 1040)
   --------------------------------------------------------------------- */
IF FULLTEXTSERVICEPROPERTY('IsFullTextInstalled') = 0
    PRINT '*** ATTENZIONE: Full-Text Search non installato. Usa l''immagine docker/sqlserver con mssql-server-fts.';
ELSE
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.fulltext_catalogs WHERE name = 'ftcGrinch')
        CREATE FULLTEXT CATALOG ftcGrinch AS DEFAULT;
    IF NOT EXISTS (SELECT 1 FROM sys.fulltext_indexes WHERE object_id = OBJECT_ID('dbo.Prodotti'))
        CREATE FULLTEXT INDEX ON dbo.Prodotti
        (
            Nome        LANGUAGE 1040,
            Descrizione LANGUAGE 1040,
            Tag         LANGUAGE 1040
        )
        KEY INDEX PK_Prodotti ON ftcGrinch
        WITH CHANGE_TRACKING AUTO;
END;
GO
PRINT 'Setup completato.';
GO
