/* =====================================================================
   10_demo_palco.sql  -  le stesse demo dell'app, in T-SQL puro.
   Piano B se il browser o la rete ti tradiscono. Esegui blocco per blocco.
   Modello di default: qwen3-06b (locale). Per OpenAI sostituisci
   EMB_QWEN3_06B -> EMB_OPENAI_LARGE, Emb_Qwen3_06B -> Emb_OpenAI_Large, 1024 -> 1536.
   ===================================================================== */
USE GrinchShop;
GO

/* ---------- ATTO 1 - La LIKE che il Grinch adora --------------------- */
SELECT ProdottoId, Nome, Categoria, Prezzo
FROM dbo.Prodotti
WHERE TestoRicerca LIKE N'%trekking%';
-- 10 risultati: piumini, ciaspole, ramponi... chi odia il freddo ringrazia.

SELECT ProdottoId, Nome
FROM dbo.Prodotti
WHERE TestoRicerca LIKE N'%regalo per chi ama il trekking ma odia il freddo%';
-- 0 risultati. Natale rubato.
GO

/* ---------- ATTO 2 - Un embedding, dentro il database ---------------- */
SELECT AI_GENERATE_EMBEDDINGS(N'Buon Natale' USE MODEL EMB_GEMMA_300M) AS Embedding;
GO
DECLARE @a vector(768) = CAST(CAST(AI_GENERATE_EMBEDDINGS(N'task: search result | query: scarpe da montagna' USE MODEL EMB_GEMMA_300M) AS nvarchar(max)) AS vector(768));
DECLARE @b vector(768) = CAST(CAST(AI_GENERATE_EMBEDDINGS(N'task: search result | query: scarponi da escursione' USE MODEL EMB_GEMMA_300M) AS nvarchar(max)) AS vector(768));
DECLARE @c vector(768) = CAST(CAST(AI_GENERATE_EMBEDDINGS(N'task: search result | query: panettone al cioccolato' USE MODEL EMB_GEMMA_300M) AS nvarchar(max)) AS vector(768));
SELECT 'scarpe vs scarponi'   AS Coppia, VECTOR_DISTANCE('cosine', @a, @b) AS DistanzaCoseno
UNION ALL
SELECT 'scarpe vs panettone',          VECTOR_DISTANCE('cosine', @a, @c);
GO

/* ---------- ATTO 3 - Ricerca semantica esatta (kNN) ------------------ */
DECLARE @testo nvarchar(400) = N'un regalo per chi ama il trekking ma odia il freddo';
DECLARE @q nvarchar(max) = (SELECT PrefissoQuery FROM dbo.ModelliEmbedding WHERE Chiave = 'qwen3-06b') + @testo;
DECLARE @qv vector(1024) = CAST(CAST(AI_GENERATE_EMBEDDINGS(@q USE MODEL EMB_QWEN3_06B) AS nvarchar(max)) AS vector(1024));

SELECT TOP (10) p.ProdottoId, p.Nome, p.Categoria, p.Prezzo,
       VECTOR_DISTANCE('cosine', e.Embedding, @qv) AS Distanza
FROM dbo.Emb_Qwen3_06B AS e
JOIN dbo.Prodotti     AS p ON p.ProdottoId = e.ProdottoId
ORDER BY Distanza;
GO

/* ---------- ATTO 4 - ANN con DiskANN (VECTOR_SEARCH, preview) -------- */
DECLARE @q nvarchar(max) = (SELECT PrefissoQuery FROM dbo.ModelliEmbedding WHERE Chiave = 'qwen3-06b')
                         + N'qualcosa per un nonno che vuole provare la tecnologia senza impazzire';
DECLARE @qv vector(1024) = CAST(CAST(AI_GENERATE_EMBEDDINGS(@q USE MODEL EMB_QWEN3_06B) AS nvarchar(max)) AS vector(1024));

-- sintassi degli indici "latest version" (build recenti)
SELECT TOP (10) WITH APPROXIMATE
       p.ProdottoId, p.Nome, p.Prezzo, s.distance
FROM VECTOR_SEARCH(
        TABLE      = dbo.Emb_Qwen3_06B AS e,
        COLUMN     = Embedding,
        SIMILAR_TO = @qv,
        METRIC     = 'cosine') AS s
JOIN dbo.Prodotti AS p ON p.ProdottoId = e.ProdottoId
WHERE p.Prezzo <= 250            -- filtro applicato DURANTE la ricerca (iterative filtering)
ORDER BY s.distance;

/* se la build risponde con errore di sintassi, usa la forma precedente:
SELECT p.ProdottoId, p.Nome, p.Prezzo, s.distance
FROM VECTOR_SEARCH(TABLE = dbo.Emb_Qwen3_06B AS e, COLUMN = Embedding,
                   SIMILAR_TO = @qv, METRIC = 'cosine', TOP_N = 10) AS s
JOIN dbo.Prodotti AS p ON p.ProdottoId = e.ProdottoId
WHERE p.Prezzo <= 250
ORDER BY s.distance;
*/
GO

/* ---------- ATTO 5 - Full-text: bravo sui nomi esatti ---------------- */
SELECT TOP (10) p.ProdottoId, p.Nome, ft.[RANK]
FROM FREETEXTTABLE(dbo.Prodotti, (Nome, Descrizione, Tag), N'Lumen X200 per escursioni notturne', LANGUAGE 1040) AS ft
JOIN dbo.Prodotti AS p ON p.ProdottoId = ft.[KEY]
ORDER BY ft.[RANK] DESC;
GO

/* ---------- ATTO 6 - Hybrid Search con Reciprocal Rank Fusion -------- */
DECLARE @testo nvarchar(400) = N'Lumen X200 per escursioni notturne';
DECLARE @k int = 60;                  -- costante RRF
DECLARE @wFt float = 1.0, @wVec float = 1.0;
DECLARE @q nvarchar(max) = (SELECT PrefissoQuery FROM dbo.ModelliEmbedding WHERE Chiave = 'qwen3-06b') + @testo;
DECLARE @qv vector(1024) = CAST(CAST(AI_GENERATE_EMBEDDINGS(@q USE MODEL EMB_QWEN3_06B) AS nvarchar(max)) AS vector(1024));

WITH ft AS (
    SELECT TOP (50) [KEY] AS ProdottoId, ROW_NUMBER() OVER (ORDER BY [RANK] DESC) AS Rk
    FROM FREETEXTTABLE(dbo.Prodotti, (Nome, Descrizione, Tag), @testo, LANGUAGE 1040)
    ORDER BY [RANK] DESC
),
vec AS (
    SELECT TOP (50) e.ProdottoId,
           ROW_NUMBER() OVER (ORDER BY VECTOR_DISTANCE('cosine', e.Embedding, @qv)) AS Rk
    FROM dbo.Emb_Qwen3_06B AS e
    ORDER BY VECTOR_DISTANCE('cosine', e.Embedding, @qv)
)
SELECT TOP (10) p.ProdottoId, p.Nome, p.Prezzo,
       ft.Rk  AS RankFullText,
       vec.Rk AS RankVettoriale,
       ISNULL(@wFt / (@k + ft.Rk), 0) + ISNULL(@wVec / (@k + vec.Rk), 0) AS PunteggioRRF
FROM ft
FULL OUTER JOIN vec ON vec.ProdottoId = ft.ProdottoId
JOIN dbo.Prodotti AS p ON p.ProdottoId = COALESCE(ft.ProdottoId, vec.ProdottoId)
ORDER BY PunteggioRRF DESC;
GO

/* ---------- BONUS - La letterina a Babbo Natale (AI_GENERATE_CHUNKS) - */
DECLARE @letterina nvarchar(max) = N'Caro Babbo Natale, quest''anno mio papà ha detto che vuole camminare di più ma solo dove c''è il sole. '
 + N'La mamma beve sei caffè al giorno e poi non dorme. Il nonno vorrebbe vedere le foto dei nipoti ma non sa usare il telefono. '
 + N'Io vorrei imparare a programmare un robot. Grazie, Sofia.';

SELECT c.chunk_order, c.chunk,
       CAST(AI_GENERATE_EMBEDDINGS(N'task: search result | query: ' + c.chunk USE MODEL EMB_GEMMA_300M) AS nvarchar(max)) AS Emb
INTO #chunk
FROM AI_GENERATE_CHUNKS(SOURCE = @letterina, CHUNK_TYPE = FIXED, CHUNK_SIZE = 110, OVERLAP = 10) AS c;

SELECT c.chunk_order, c.chunk, x.Nome, x.Prezzo, x.Distanza
FROM #chunk AS c
CROSS APPLY (
    SELECT TOP (2) p.Nome, p.Prezzo,
           VECTOR_DISTANCE('cosine', e.Embedding, CAST(c.Emb AS vector(768))) AS Distanza
    FROM dbo.Emb_Gemma_300M AS e
    JOIN dbo.Prodotti AS p ON p.ProdottoId = e.ProdottoId
    ORDER BY Distanza
) AS x
ORDER BY c.chunk_order, x.Distanza;
DROP TABLE #chunk;
GO
