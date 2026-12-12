/* =====================================================================
   SERIE 2 - Il Grinch sbaglia a scrivere: trigrammi e fuzzy search
   20_trigrammi.sql  -  articoli (SKU), indice a trigrammi, fuzzy, vocabolario
   Prerequisiti: 01_setup.sql e 02_catalogo.sql già eseguiti.
   Idempotente. Tempo indicativo: un paio di minuti in emulazione x86 su Mac.
   ===================================================================== */
USE GrinchShop;
GO
-- Le viste indicizzate richiedono queste opzioni (sqlcmd di default ha QUOTED_IDENTIFIER OFF)
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;
SET NOCOUNT ON;
GO

/* ---------------------------------------------------------------------
   Pulizia (ordine inverso delle dipendenze)
   --------------------------------------------------------------------- */
DROP TRIGGER IF EXISTS dbo.trg_Articoli_Trigrammi;
DROP VIEW IF EXISTS dbo.vTrigrammiFrequenza;
DROP TABLE IF EXISTS dbo.ArticoliTrigrammi;
DROP TABLE IF EXISTS dbo.Articoli;
DROP TABLE IF EXISTS dbo.ProdottiTrigrammi;
DROP TABLE IF EXISTS dbo.VocabolarioTrigrammi;
DROP TABLE IF EXISTS dbo.Vocabolario;
DROP FUNCTION IF EXISTS dbo.TrigrammiParole;
DROP FUNCTION IF EXISTS dbo.Trigrammi;
DROP FUNCTION IF EXISTS dbo.Normalizza;
GO

/* ---------------------------------------------------------------------
   1) Funzioni
   --------------------------------------------------------------------- */
-- Sottostringhe di 3 caratteri, maiuscole, senza duplicati: per i codici (SKU)
CREATE FUNCTION dbo.Trigrammi (@s varchar(100))
RETURNS TABLE
WITH SCHEMABINDING
AS RETURN
    SELECT DISTINCT
           Trigramma = CAST(SUBSTRING(UPPER(@s), g.value, 3) AS char(3)) COLLATE Latin1_General_100_BIN2
    FROM GENERATE_SERIES(1, LEN(@s) - 2, 1) AS g;   -- step esplicito: con stringhe corte la serie è vuota
GO

-- Testo "pulito": minuscolo, punteggiatura -> spazio (12 caratteri sostituiti da 12 spazi)
CREATE FUNCTION dbo.Normalizza (@s nvarchar(400))
RETURNS nvarchar(400)
WITH SCHEMABINDING
AS
BEGIN
    RETURN TRANSLATE(LOWER(@s), N'.,;:!?''"()-/', N'            ');
END;
GO

-- Trigrammi stile pg_trgm: ogni parola diventa "  parola " e viene spezzata a 3 a 3.
-- Collation CI_AI: "caffè" e "caffe" producono gli stessi trigrammi.
CREATE FUNCTION dbo.TrigrammiParole (@s nvarchar(400))
RETURNS TABLE
WITH SCHEMABINDING
AS RETURN
    SELECT DISTINCT
           Trigramma = CAST(SUBSTRING(N'  ' + w.value + N' ', g.value, 3) AS nchar(3)) COLLATE Latin1_General_100_CI_AI
    FROM STRING_SPLIT(dbo.Normalizza(@s), N' ') AS w
    CROSS APPLY GENERATE_SERIES(1, DATALENGTH(N'  ' + w.value + N' ') / 2 - 2, 1) AS g
    WHERE w.value <> N'';
GO

/* ---------------------------------------------------------------------
   2) Articoli: 135 prodotti x 10 colori x 5 taglie x 30 lotti = 202.500 SKU
      Formato: OUT015-NER-XL-0017  (categoria, prodotto, colore, taglia, lotto)
   --------------------------------------------------------------------- */
CREATE TABLE dbo.Articoli
(
    ArticoloId int IDENTITY(1,1) NOT NULL CONSTRAINT PK_Articoli PRIMARY KEY CLUSTERED,
    ProdottoId int          NOT NULL CONSTRAINT FK_Articoli_Prodotti REFERENCES dbo.Prodotti(ProdottoId),
    Sku        varchar(40)  NOT NULL,
    Colore     nvarchar(20) NOT NULL,
    Taglia     varchar(4)   NOT NULL,
    Lotto      int          NOT NULL
);

WITH colori AS (
    SELECT * FROM (VALUES ('NER', N'nero'), ('BIA', N'bianco'), ('ROS', N'rosso'), ('BLU', N'blu'), ('VER', N'verde'),
                          ('GIA', N'giallo'), ('GRI', N'grigio'), ('ARA', N'arancio'), ('VIO', N'viola'), ('MAR', N'marrone')) AS c (Cod, Nome)
), taglie AS (
    SELECT * FROM (VALUES ('XS'), ('S'), ('M'), ('L'), ('XL')) AS t (T)
)
INSERT INTO dbo.Articoli WITH (TABLOCK) (ProdottoId, Sku, Colore, Taglia, Lotto)
SELECT p.ProdottoId,
       CONCAT(UPPER(LEFT(p.Categoria, 3)),
              RIGHT('000' + CAST(p.ProdottoId AS varchar(3)), 3), '-', c.Cod, '-', t.T, '-',
              RIGHT('0000' + CAST(l.value AS varchar(4)), 4)),
       c.Nome, t.T, l.value
FROM dbo.Prodotti AS p
CROSS JOIN colori AS c
CROSS JOIN taglie AS t
CROSS JOIN GENERATE_SERIES(1, 30) AS l;

-- L'indice "normale" sullo SKU: utile per LIKE 'ABC%', inutile per LIKE '%ABC%'
CREATE NONCLUSTERED INDEX IX_Articoli_Sku ON dbo.Articoli (Sku);
GO

/* ---------------------------------------------------------------------
   3) Indice a trigrammi sugli SKU
   --------------------------------------------------------------------- */
CREATE TABLE dbo.ArticoliTrigrammi
(
    Trigramma  char(3) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ArticoloId int NOT NULL,
    CONSTRAINT PK_ArticoliTrigrammi PRIMARY KEY CLUSTERED (Trigramma, ArticoloId)
        WITH (DATA_COMPRESSION = PAGE)
);

INSERT INTO dbo.ArticoliTrigrammi WITH (TABLOCK) (Trigramma, ArticoloId)
SELECT g.Trigramma, a.ArticoloId
FROM dbo.Articoli AS a
CROSS APPLY dbo.Trigrammi(a.Sku) AS g;
GO

-- Quante righe per trigramma: serve a scegliere i trigrammi più selettivi
CREATE VIEW dbo.vTrigrammiFrequenza
WITH SCHEMABINDING
AS
SELECT Trigramma, Cnt = COUNT_BIG(*)
FROM dbo.ArticoliTrigrammi
GROUP BY Trigramma;
GO
CREATE UNIQUE CLUSTERED INDEX CUQ_vTrigrammiFrequenza ON dbo.vTrigrammiFrequenza (Trigramma);
GO

-- Manutenzione automatica: ogni modifica agli SKU aggiorna i trigrammi
CREATE TRIGGER dbo.trg_Articoli_Trigrammi
ON dbo.Articoli
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM inserted) AND NOT EXISTS (SELECT 1 FROM deleted) RETURN;

    DELETE t
    FROM dbo.ArticoliTrigrammi AS t
    JOIN deleted AS d ON d.ArticoloId = t.ArticoloId;

    INSERT INTO dbo.ArticoliTrigrammi (Trigramma, ArticoloId)
    SELECT g.Trigramma, i.ArticoloId
    FROM inserted AS i
    CROSS APPLY dbo.Trigrammi(i.Sku) AS g;
END;
GO

/* ---------------------------------------------------------------------
   4) Ricerca wildcard con trigrammi
      - prende i 3 trigrammi più rari della stringa cercata
      - interseca gli ArticoloId (index seek)
      - verifica i pochi candidati con la LIKE originale
   --------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_CercaSkuTrigrammi
    @cerca varchar(40),
    @top   int = 50
AS
BEGIN
    SET NOCOUNT ON;
    IF LEN(@cerca) < 3 THROW 50010, 'Servono almeno 3 caratteri per usare i trigrammi', 1;

    DECLARE @t1 char(3), @t2 char(3), @t3 char(3);

    WITH sel AS (
        SELECT g.Trigramma, Cnt = ISNULL(f.Cnt, 0),
               rn = ROW_NUMBER() OVER (ORDER BY ISNULL(f.Cnt, 0), g.Trigramma)
        FROM dbo.Trigrammi(@cerca) AS g
        LEFT JOIN dbo.vTrigrammiFrequenza AS f WITH (NOEXPAND) ON f.Trigramma = g.Trigramma
    )
    SELECT @t1 = MAX(CASE WHEN rn = 1 THEN Trigramma END),
           @t2 = MAX(CASE WHEN rn = 2 THEN Trigramma END),
           @t3 = MAX(CASE WHEN rn = 3 THEN Trigramma END)
    FROM sel;

    SELECT @t2 = ISNULL(@t2, @t1), @t3 = ISNULL(@t3, @t1);

    SELECT TOP (@top) a.ArticoloId, a.Sku, p.Nome, a.Colore, a.Taglia, a.Lotto
    FROM dbo.Articoli AS a
    JOIN dbo.Prodotti AS p ON p.ProdottoId = a.ProdottoId
    WHERE a.ArticoloId IN (
              SELECT ArticoloId FROM dbo.ArticoliTrigrammi WHERE Trigramma = @t1
              INTERSECT
              SELECT ArticoloId FROM dbo.ArticoliTrigrammi WHERE Trigramma = @t2
              INTERSECT
              SELECT ArticoloId FROM dbo.ArticoliTrigrammi WHERE Trigramma = @t3)
      AND a.Sku LIKE '%' + @cerca + '%'
    ORDER BY a.Sku;
END;
GO

/* ---------------------------------------------------------------------
   5) Fuzzy sui nomi prodotto: trigrammi delle parole
   --------------------------------------------------------------------- */
CREATE TABLE dbo.ProdottiTrigrammi
(
    Trigramma  nchar(3) COLLATE Latin1_General_100_CI_AI NOT NULL,
    ProdottoId int NOT NULL,
    CONSTRAINT PK_ProdottiTrigrammi PRIMARY KEY CLUSTERED (Trigramma, ProdottoId)
);
INSERT INTO dbo.ProdottiTrigrammi (Trigramma, ProdottoId)
SELECT g.Trigramma, p.ProdottoId
FROM dbo.Prodotti AS p
CROSS APPLY dbo.TrigrammiParole(p.Nome) AS g;
GO

/* ---------------------------------------------------------------------
   6) Vocabolario del catalogo, per il "Forse cercavi…"
   --------------------------------------------------------------------- */
CREATE TABLE dbo.Vocabolario
(
    Parola    nvarchar(60) COLLATE Latin1_General_100_CI_AI NOT NULL CONSTRAINT PK_Vocabolario PRIMARY KEY,
    Frequenza int NOT NULL
);
INSERT INTO dbo.Vocabolario (Parola, Frequenza)
SELECT CAST(w.value AS nvarchar(60)) COLLATE Latin1_General_100_CI_AI, COUNT(*)
FROM dbo.Prodotti AS p
CROSS APPLY STRING_SPLIT(dbo.Normalizza(LEFT(p.TestoRicerca, 400)), N' ') AS w
WHERE LEN(w.value) >= 3
GROUP BY CAST(w.value AS nvarchar(60)) COLLATE Latin1_General_100_CI_AI;

CREATE TABLE dbo.VocabolarioTrigrammi
(
    Trigramma nchar(3)     COLLATE Latin1_General_100_CI_AI NOT NULL,
    Parola    nvarchar(60) COLLATE Latin1_General_100_CI_AI NOT NULL,
    CONSTRAINT PK_VocabolarioTrigrammi PRIMARY KEY CLUSTERED (Trigramma, Parola)
);
INSERT INTO dbo.VocabolarioTrigrammi (Trigramma, Parola)
SELECT g.Trigramma, v.Parola
FROM dbo.Vocabolario AS v
CROSS APPLY dbo.TrigrammiParole(v.Parola) AS g;
GO

/* ---------------------------------------------------------------------
   Riepilogo
   --------------------------------------------------------------------- */
SELECT Tabella = OBJECT_NAME(ps.object_id),
       Righe   = SUM(CASE WHEN ps.index_id IN (0, 1) THEN ps.row_count ELSE 0 END),
       MB      = CAST(SUM(ps.used_page_count) * 8 / 1024.0 AS decimal(10,1))
FROM sys.dm_db_partition_stats AS ps
WHERE ps.object_id IN (OBJECT_ID('dbo.Articoli'), OBJECT_ID('dbo.ArticoliTrigrammi'),
                       OBJECT_ID('dbo.vTrigrammiFrequenza'), OBJECT_ID('dbo.ProdottiTrigrammi'),
                       OBJECT_ID('dbo.Vocabolario'), OBJECT_ID('dbo.VocabolarioTrigrammi'))
GROUP BY ps.object_id
ORDER BY Tabella;
PRINT 'Serie trigrammi pronta.';
GO
