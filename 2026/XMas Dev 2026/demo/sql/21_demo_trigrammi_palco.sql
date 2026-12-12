/* =====================================================================
   SERIE 2 - 21_demo_trigrammi_palco.sql
   Le demo della pagina /trigrammi in T-SQL puro (piano B). Blocco per blocco.
   ===================================================================== */
USE GrinchShop;
GO
SET QUOTED_IDENTIFIER ON;   -- necessario: ArticoliTrigrammi ha una vista indicizzata
GO

/* ---------- 1. Anatomia di un trigramma ------------------------------ */
SELECT Trigramma FROM dbo.TrigrammiParole(N'trekking');   -- "  t", " tr", "tre", ... "ng "
SELECT Trigramma FROM dbo.TrigrammiParole(N'treking');

-- Similarità di Jaccard: trigrammi in comune / trigrammi totali
WITH a AS (SELECT Trigramma FROM dbo.TrigrammiParole(N'trekking')),
     b AS (SELECT Trigramma FROM dbo.TrigrammiParole(N'treking'))
SELECT Comuni   = (SELECT COUNT(*) FROM a JOIN b ON a.Trigramma = b.Trigramma),
       Unione   = (SELECT COUNT(*) FROM (SELECT Trigramma FROM a UNION SELECT Trigramma FROM b) AS u),
       Jaccard  = CAST((SELECT COUNT(*) FROM a JOIN b ON a.Trigramma = b.Trigramma) AS float)
                / (SELECT COUNT(*) FROM (SELECT Trigramma FROM a UNION SELECT Trigramma FROM b) AS u);

-- Le funzioni fuzzy di SQL Server 2025 (GA da CU11, prima PREVIEW_FEATURES)
SELECT s1, s2,
       EDIT_DISTANCE(s1, s2)            AS EditDistance,
       EDIT_DISTANCE_SIMILARITY(s1, s2) AS EditSimilarity,
       JARO_WINKLER_SIMILARITY(s1, s2)  AS JaroWinkler
FROM (VALUES (CAST(N'trekking' AS nvarchar(50)), CAST(N'treking' AS nvarchar(50))),
             (N'panettone', N'panetone'), (N'ciaspole', N'ciaspolle'), (N'FROM', N'FORM')) AS v (s1, s2);
GO

/* ---------- 2. LIKE '%...%' su 202.500 SKU --------------------------- */
SET STATISTICS IO, TIME ON;

-- a) leading wildcard: scansione (anche con l'indice su Sku)
SELECT TOP (50) a.ArticoloId, a.Sku
FROM dbo.Articoli AS a
WHERE a.Sku LIKE '%015-NER-XL%'
ORDER BY a.Sku;

-- b) con l'indice a trigrammi: seek + verifica
EXEC dbo.usp_CercaSkuTrigrammi @cerca = '015-NER-XL';

SET STATISTICS IO, TIME OFF;
GO

/* ---------- 3. Errori di battitura sui nomi prodotto ----------------- */
DECLARE @q nvarchar(200) = N'panetone cioccolatto';

SELECT Nome FROM dbo.Prodotti WHERE Nome LIKE N'%' + @q + N'%';                          -- 0
SELECT p.Nome FROM FREETEXTTABLE(dbo.Prodotti, Nome, @q, LANGUAGE 1040) AS ft
JOIN dbo.Prodotti AS p ON p.ProdottoId = ft.[KEY];                                          -- 0

WITH qt AS (SELECT Trigramma FROM dbo.TrigrammiParole(@q)),
c AS (
    SELECT pt.ProdottoId, Comuni = COUNT(*)
    FROM dbo.ProdottiTrigrammi AS pt
    JOIN qt ON qt.Trigramma = pt.Trigramma
    GROUP BY pt.ProdottoId
)
SELECT TOP (5) p.Nome,
       Copertura = CAST(c.Comuni AS float) / (SELECT COUNT(*) FROM qt)
FROM c JOIN dbo.Prodotti AS p ON p.ProdottoId = c.ProdottoId
ORDER BY Copertura DESC;
GO

/* ---------- 4. Forse cercavi... --------------------------------------- */
DECLARE @q nvarchar(200) = N'zaino ventlato per escursoni estive';

SELECT w.ordinal, Parola = w.value,
       Correzione = COALESCE(best.Parola, w.value), best.Distanza
FROM STRING_SPLIT(dbo.Normalizza(@q), N' ', 1) AS w
OUTER APPLY (
    SELECT TOP (1) c.Parola, c.Distanza
    FROM (
        SELECT vt.Parola,
               Distanza = EDIT_DISTANCE(CAST(w.value AS nvarchar(60)) COLLATE Latin1_General_100_CI_AI, vt.Parola, 2),
               Comuni   = COUNT(*)
        FROM dbo.TrigrammiParole(w.value) AS g
        JOIN dbo.VocabolarioTrigrammi AS vt ON vt.Trigramma = g.Trigramma
        GROUP BY vt.Parola
    ) AS c
    JOIN dbo.Vocabolario AS v ON v.Parola = c.Parola
    WHERE c.Distanza <= CASE WHEN LEN(w.value) <= 5 THEN 1 ELSE 2 END   -- parole corte: 1 errore al massimo
      AND LEN(w.value) >= 4
      AND NOT EXISTS (SELECT 1 FROM dbo.Vocabolario AS x WHERE x.Parola = CAST(w.value AS nvarchar(60)) COLLATE Latin1_General_100_CI_AI)
    ORDER BY c.Distanza, c.Comuni DESC, v.Frequenza DESC
) AS best
WHERE w.value <> N''
ORDER BY w.ordinal;
GO

/* ---------- 5. Manutenzione ------------------------------------------ */
INSERT INTO dbo.Articoli (ProdottoId, Sku, Colore, Taglia, Lotto)
VALUES (15, 'OUT015-GRINCH-XL-9999', N'verde', 'XL', 9999);

EXEC dbo.usp_CercaSkuTrigrammi @cerca = 'GRINCH';            -- trovato subito: lo ha indicizzato il trigger

DELETE FROM dbo.Articoli WHERE Sku = 'OUT015-GRINCH-XL-9999';
GO
