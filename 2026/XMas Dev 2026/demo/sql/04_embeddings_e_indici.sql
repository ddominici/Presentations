/* =====================================================================
   04_embeddings_e_indici.sql  -  vettorizza il catalogo e crea gli indici
   Prima della sessione: lancialo per i modelli che userai (l'app sa farlo
   anche dal tab "Sotto il cofano", con barra di avanzamento).
   ===================================================================== */
USE GrinchShop;
GO
SET NOCOUNT ON;

-- Attende la fine del popolamento full-text
WHILE FULLTEXTCATALOGPROPERTY('ftcGrinch', 'PopulateStatus') <> 0
    WAITFOR DELAY '00:00:01';
PRINT 'Full-text popolato.';
GO

DECLARE @modelli TABLE (Chiave varchar(30));
INSERT @modelli VALUES ('qwen3-06b'), ('gemma-300m');   -- aggiungi 'openai-large' se hai la chiave
-- INSERT @modelli VALUES ('openai-large');

DECLARE @k varchar(30);
DECLARE @r TABLE (Generati int, Mancanti int, Totale int);
DECLARE c CURSOR LOCAL FAST_FORWARD FOR SELECT Chiave FROM @modelli;
OPEN c; FETCH NEXT FROM c INTO @k;
WHILE @@FETCH_STATUS = 0
BEGIN
    -- su build più vecchie la tabella con vector index è read-only: prima lo togliamo
    EXEC dbo.usp_RicostruisciIndiceVettoriale @Chiave = @k, @SoloDrop = 1;
    WHILE 1 = 1
    BEGIN
        DELETE @r;
        INSERT @r EXEC dbo.usp_GeneraEmbeddings @Chiave = @k, @Batch = 25;
        DECLARE @m int = (SELECT Mancanti FROM @r);
        RAISERROR('%s: mancanti %d', 0, 1, @k, @m) WITH NOWAIT;
        IF @m = 0 BREAK;
    END;
    EXEC dbo.usp_RicostruisciIndiceVettoriale @Chiave = @k;
    RAISERROR('%s: vector index creato', 0, 1, @k) WITH NOWAIT;
    FETCH NEXT FROM c INTO @k;
END;
CLOSE c; DEALLOCATE c;
GO

SELECT * FROM sys.vector_indexes;
GO
