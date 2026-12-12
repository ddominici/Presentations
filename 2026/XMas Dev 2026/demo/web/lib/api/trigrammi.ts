/**
 * SERIE 2 - Il Grinch sbaglia a scrivere: trigrammi e fuzzy search.
 * Tutto il lavoro lo fa il database.
 * Nota: l'indice a trigrammi ha una vista indicizzata, quindi la sessione deve avere
 * QUOTED_IDENTIFIER e ARITHABORT ON: il driver tedious li imposta così di default.
 */
import { run, Row } from "../db";
import { HttpError, str } from "../http";
import * as lessicale from "../lessicale";

type Body = Record<string, any>;
const SKU_OK = /^[A-Za-z0-9-]{3,40}$/;

/** Somma le letture logiche per tabella dai messaggi di SET STATISTICS IO. */
function ioStats(messages: string[]) {
  const perTabella: Record<string, number> = {};
  let cpu = 0;
  let elapsed = 0;
  for (const m of messages) {
    const t = /Table '([^']+)'.*?logical reads (\d+)/s.exec(m);
    if (t) perTabella[t[1]] = (perTabella[t[1]] ?? 0) + Number(t[2]);
    const c = /CPU time = (\d+) ms,\s+elapsed time = (\d+) ms/.exec(m);
    if (c) {
      cpu += Number(c[1]);
      elapsed += Number(c[2]);
    }
  }
  return {
    letture_logiche: Object.values(perTabella).reduce((a, b) => a + b, 0),
    per_tabella: perTabella,
    cpu_ms: cpu,
    elapsed_ms: elapsed,
  };
}

// --------------------------------------------------------------------------- 1. anatomia
export async function anatomia(b: Body) {
  const coppie: unknown[] = Array.isArray(b.coppie) ? b.coppie.slice(0, 8) : [];
  const righe = coppie.map((c) => {
    if (!Array.isArray(c) || c.length !== 2 || !c.every((x) => String(x ?? "").trim()))
      throw new HttpError(400, "Ogni coppia deve avere due testi");
    return [String(c[0]).trim().slice(0, 100), String(c[1]).trim().slice(0, 100)];
  });
  if (!righe.length) throw new HttpError(400, "Inserisci almeno una coppia");
  const values = righe.map(() => "(?, ?)").join(",\n       ");
  const text = `DECLARE @coppie TABLE (Id int IDENTITY, A nvarchar(100), B nvarchar(100));
INSERT INTO @coppie (A, B)
VALUES ${values};

-- trigrammi di ciascun testo (parole imbottite: "  parola ")
SELECT c.Id, Lato = 'A', g.Trigramma FROM @coppie AS c CROSS APPLY dbo.TrigrammiParole(c.A) AS g
UNION ALL
SELECT c.Id, 'B', g.Trigramma FROM @coppie AS c CROSS APPLY dbo.TrigrammiParole(c.B) AS g
ORDER BY 1, 2, 3;

-- Jaccard sui trigrammi + le funzioni fuzzy di SQL Server 2025 / Azure SQL
SELECT c.Id, c.A, c.B,
       Comuni  = j.Comuni,
       Unione  = j.Unione,
       Jaccard = CAST(j.Comuni AS float) / NULLIF(j.Unione, 0),
       EditDistance   = EDIT_DISTANCE(c.A, c.B),
       EditSimilarity = EDIT_DISTANCE_SIMILARITY(c.A, c.B),
       JaroWinkler    = JARO_WINKLER_SIMILARITY(c.A, c.B)
FROM @coppie AS c
CROSS APPLY (
    SELECT Comuni = (SELECT COUNT(*) FROM dbo.TrigrammiParole(c.A) AS x
                     JOIN dbo.TrigrammiParole(c.B) AS y ON x.Trigramma = y.Trigramma),
           Unione = (SELECT COUNT(*) FROM (SELECT Trigramma FROM dbo.TrigrammiParole(c.A)
                                           UNION SELECT Trigramma FROM dbo.TrigrammiParole(c.B)) AS u)
) AS j
ORDER BY c.Id;`;
  const res = await run(text, righe.flat());
  return { sql: res.displaySql, ms: res.ms, trigrammi: res.sets[0] ?? [], confronti: res.sets[1] ?? [] };
}

// --------------------------------------------------------------------------- 2. LIKE vs trigrammi
export async function sku(b: Body) {
  const raw = String(b.cerca ?? "").trim();
  if (!SKU_OK.test(raw)) throw new HttpError(400, "Usa solo lettere, cifre e trattini (3-40 caratteri)");
  const cerca = raw.toUpperCase();
  const likeSql = `SET STATISTICS IO, TIME ON;
-- leading wildcard: nessun indice può fare seek, si legge tutto
SELECT TOP (50) a.ArticoloId, a.Sku, p.Nome, a.Colore, a.Taglia, a.Lotto
FROM dbo.Articoli AS a
JOIN dbo.Prodotti AS p ON p.ProdottoId = a.ProdottoId
WHERE a.Sku LIKE '%' + ? + '%'
ORDER BY a.Sku;
SET STATISTICS IO, TIME OFF;`;
  const triSql = `SET STATISTICS IO, TIME ON;
-- i 3 trigrammi più rari -> INTERSECT di index seek -> verifica con LIKE
EXEC dbo.usp_CercaSkuTrigrammi @cerca = ?, @top = 50;
SET STATISTICS IO, TIME OFF;`;
  const selSql = `SELECT g.Trigramma, Righe = ISNULL(f.Cnt, 0)
FROM dbo.Trigrammi(?) AS g
LEFT JOIN dbo.vTrigrammiFrequenza AS f WITH (NOEXPAND) ON f.Trigramma = g.Trigramma
ORDER BY Righe, g.Trigramma;`;
  const a = await run(likeSql, [cerca]);
  const t = await run(triSql, [cerca]);
  const s = await run(selSql, [cerca]);
  const tot = (await run("SELECT Totale = COUNT_BIG(*) FROM dbo.Articoli;")).sets[0][0].Totale;
  return {
    articoli: Number(tot),
    like: { sql: a.displaySql, ms: a.ms, righe: a.sets[0] ?? [], io: ioStats(a.messages) },
    tri: { sql: t.displaySql, ms: t.ms, righe: t.sets[0] ?? [], io: ioStats(t.messages) },
    selettivita: s.sets[0] ?? [],
    sql_selettivita: s.displaySql,
  };
}

// --------------------------------------------------------------------------- 3. errori di battitura
export async function fuzzy(b: Body) {
  const q = str(b.testo, "testo", 200);
  const like = await run(
    `SELECT TOP (10) p.ProdottoId, p.Nome, p.Categoria, p.Prezzo
FROM dbo.Prodotti AS p
WHERE p.Nome LIKE N'%' + ? + N'%';`,
    [q],
  );
  const ft = await run(
    `SELECT TOP (10) p.ProdottoId, p.Nome, p.Categoria, p.Prezzo, Rank = ft.[RANK]
FROM ${await lessicale.sorgente("?", "Nome")} AS ft
JOIN dbo.Prodotti AS p ON p.ProdottoId = ft.[KEY]
ORDER BY ft.[RANK] DESC;`,
    [q],
  );
  const tri = await run(
    `DECLARE @q nvarchar(200) = ?;
DECLARE @nq int = (SELECT COUNT(*) FROM dbo.TrigrammiParole(@q));

-- 1) candidati: prodotti che condividono trigrammi con la domanda (index seek)
WITH qt AS (SELECT Trigramma FROM dbo.TrigrammiParole(@q)),
c AS (
    SELECT pt.ProdottoId, Comuni = COUNT(*)
    FROM dbo.ProdottiTrigrammi AS pt
    JOIN qt ON qt.Trigramma = pt.Trigramma
    GROUP BY pt.ProdottoId
),
top_c AS (
    SELECT TOP (20) c.ProdottoId, c.Comuni,
           Copertura = CAST(c.Comuni AS float) / NULLIF(@nq, 0)
    FROM c ORDER BY c.Comuni DESC
)
-- 2) ranking: per ogni parola cercata, la parola del nome più simile (Jaro-Winkler)
SELECT TOP (10) p.ProdottoId, p.Nome, p.Categoria, p.Prezzo,
       t.Comuni, Copertura = t.Copertura,
       JaroWinkler = (
           SELECT AVG(CAST(m.Migliore AS float)) FROM (
               SELECT Migliore = MAX(JARO_WINKLER_SIMILARITY(CAST(qw.value AS nvarchar(100)),
                                                            CAST(nw.value AS nvarchar(100))))
               FROM STRING_SPLIT(dbo.Normalizza(@q), N' ') AS qw
               CROSS JOIN STRING_SPLIT(dbo.Normalizza(p.Nome), N' ') AS nw
               WHERE qw.value <> N'' AND nw.value <> N''
               GROUP BY qw.value) AS m)
FROM top_c AS t
JOIN dbo.Prodotti AS p ON p.ProdottoId = t.ProdottoId
ORDER BY t.Copertura DESC, JaroWinkler DESC;`,
    [q],
  );
  return {
    like: { sql: like.displaySql, righe: like.sets[0] ?? [], ms: like.ms },
    ft: { sql: ft.displaySql, righe: ft.sets[0] ?? [], ms: ft.ms, motore: await lessicale.etichetta() },
    tri: { sql: tri.displaySql, righe: tri.sets[0] ?? [], ms: tri.ms },
  };
}

// --------------------------------------------------------------------------- 4. forse cercavi
export async function correggi(b: Body) {
  const testo = str(b.testo, "testo", 200);
  const text = `DECLARE @q nvarchar(200) = ?;
DECLARE @parole TABLE (Pos bigint, Parola nvarchar(60), Correzione nvarchar(60), Distanza int);

-- per ogni parola che NON è nel vocabolario del catalogo:
-- candidati via trigrammi, scelta con EDIT_DISTANCE (max 1 errore se corta, 2 se lunga)
INSERT INTO @parole (Pos, Parola, Correzione, Distanza)
SELECT w.ordinal, w.value, COALESCE(best.Parola, w.value), best.Distanza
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
    WHERE c.Distanza <= CASE WHEN LEN(w.value) <= 5 THEN 1 ELSE 2 END
      AND LEN(w.value) >= 4
      AND NOT EXISTS (SELECT 1 FROM dbo.Vocabolario AS x
                      WHERE x.Parola = CAST(w.value AS nvarchar(60)) COLLATE Latin1_General_100_CI_AI)
    ORDER BY c.Distanza, c.Comuni DESC, v.Frequenza DESC
) AS best
WHERE w.value <> N'';

SELECT Pos, Parola, Correzione, Distanza FROM @parole ORDER BY Pos;

DECLARE @corretta nvarchar(400) =
    (SELECT STRING_AGG(Correzione, N' ') WITHIN GROUP (ORDER BY Pos) FROM @parole);
SELECT Corretta = @corretta;

-- ricerca lessicale prima e dopo la correzione
SELECT TOP (8) Prima = 1, p.Nome, p.Prezzo, Rank = ft.[RANK]
FROM ${await lessicale.sorgente("@q")} AS ft
JOIN dbo.Prodotti AS p ON p.ProdottoId = ft.[KEY]
ORDER BY ft.[RANK] DESC;

SELECT TOP (8) Prima = 0, p.Nome, p.Prezzo, Rank = ft.[RANK]
FROM ${await lessicale.sorgente("@corretta")} AS ft
JOIN dbo.Prodotti AS p ON p.ProdottoId = ft.[KEY]
ORDER BY ft.[RANK] DESC;`;
  const res = await run(text, [testo]);
  const s = (i: number): Row[] => res.sets[i] ?? [];
  return {
    sql: res.displaySql,
    ms: res.ms,
    parole: s(0),
    motore: await lessicale.etichetta(),
    corretta: s(1)[0]?.Corretta ?? testo,
    prima: s(2),
    dopo: s(3),
  };
}

// --------------------------------------------------------------------------- 5. manutenzione
export async function manutenzione() {
  const res = await run(`-- quanto spazio occupa ogni struttura?
SELECT Oggetto = OBJECT_NAME(ps.object_id),
       Righe   = SUM(CASE WHEN ps.index_id IN (0, 1) THEN ps.row_count ELSE 0 END),
       MB      = CAST(SUM(ps.used_page_count) * 8 / 1024.0 AS decimal(10,1))
FROM sys.dm_db_partition_stats AS ps
WHERE ps.object_id IN (OBJECT_ID('dbo.Articoli'), OBJECT_ID('dbo.ArticoliTrigrammi'),
                       OBJECT_ID('dbo.vTrigrammiFrequenza'), OBJECT_ID('dbo.ProdottiTrigrammi'),
                       OBJECT_ID('dbo.VocabolarioTrigrammi'))
GROUP BY ps.object_id
ORDER BY MB DESC;

-- i trigrammi più comuni (poco selettivi) e i più rari
SELECT TOP (8) Tipo = 'comuni', Trigramma, Righe = Cnt FROM dbo.vTrigrammiFrequenza WITH (NOEXPAND) ORDER BY Cnt DESC;
SELECT TOP (8) Tipo = 'rari', Trigramma, Righe = Cnt FROM dbo.vTrigrammiFrequenza WITH (NOEXPAND) ORDER BY Cnt ASC, Trigramma;`);
  const s = (i: number): Row[] => (res.sets[i] ?? []).map((r) => ({ ...r, Righe: Number(r.Righe) }));
  return { sql: res.displaySql, ms: res.ms, spazio: s(0), comuni: s(1), rari: s(2) };
}

export async function inserisci() {
  const taglie = ["XS", "S", "M", "L", "XL"];
  const codice = `OUT015-GRINCH-${taglie[Math.floor(Math.random() * taglie.length)]}-${9000 + Math.floor(Math.random() * 1000)}`;
  const res = await run(
    `-- il trigger trg_Articoli_Trigrammi indicizza il nuovo SKU nella stessa transazione
INSERT INTO dbo.Articoli (ProdottoId, Sku, Colore, Taglia, Lotto)
VALUES (15, ?, N'verde Grinch', 'XL', 9999);

SELECT Trigrammi = COUNT(*)
FROM dbo.ArticoliTrigrammi AS t
JOIN dbo.Articoli AS a ON a.ArticoloId = t.ArticoloId
WHERE a.Sku = ?;`,
    [codice, codice],
  );
  return { sql: res.displaySql, ms: res.ms, sku: codice, trigrammi: res.sets[0]?.[0]?.Trigrammi ?? 0 };
}

export async function pulisci() {
  const res = await run(
    "DECLARE @n int = (SELECT COUNT(*) FROM dbo.Articoli WHERE Sku LIKE 'OUT015-GRINCH-%');\n" +
      "DELETE FROM dbo.Articoli WHERE Sku LIKE 'OUT015-GRINCH-%';\n" +
      "SELECT Rimossi = @n;",
  );
  return { sql: res.displaySql, ms: res.ms, rimossi: res.sets[0]?.[0]?.Rimossi ?? 0 };
}
