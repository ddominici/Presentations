/**
 * SERIE 1 - Il Grinch non ruberà le nostre ricerche (vettoriali)!
 * Tutto il lavoro "AI" lo fa il database: qui si costruisce T-SQL e si restituisce
 * esattamente il T-SQL eseguito, con i tempi misurati dentro il batch.
 */
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { DbError, first, run, Result, Row } from "../db";
import { env, kitRoot } from "../env";
import { HttpError, int, num, str } from "../http";
import * as lessicale from "../lessicale";
import { DEFAULT_MODEL, embedQv, IDENT, Modello, modelli, modello, TIMING } from "../modelli";

type Body = Record<string, any>;

const risposta = (res: Result, extra: Row = {}): Row => ({ sql: res.displaySql, ms_totali: res.ms, sets: res.sets, ...extra });
const tempi = (res: Result, set = 1) => res.sets[set]?.[0] ?? {};

// --------------------------------------------------------------------------- stato / configurazione
export async function stato() {
  const m = await modelli(true);
  const res = await run(`
SELECT Versione   = CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(30)),
       Edizione   = CAST(SERVERPROPERTY('Edition') AS nvarchar(60)),
       Motore     = CASE CAST(SERVERPROPERTY('EngineEdition') AS int) WHEN 5 THEN 'Azure SQL Database' ELSE 'SQL Server' END,
       Preview    = (SELECT CAST(value AS int) FROM sys.database_scoped_configurations WHERE name = 'PREVIEW_FEATURES'),
       Prodotti   = (SELECT COUNT(*) FROM dbo.Prodotti);
SELECT name AS Nome FROM sys.external_models ORDER BY name;
SELECT OBJECT_NAME(object_id) AS Tabella, name AS Indice FROM sys.vector_indexes;`);
  const [info, ext = [], idx = []] = res.sets;
  const extNames = new Set(ext.map((r) => r.Nome));
  const idxTab = new Set(idx.map((r) => r.Tabella));
  const righe = [];
  for (const v of m.values()) {
    const tab = v.TabellaEmbedding;
    const cnt = IDENT.test(tab) ? first(await run(`SELECT COUNT(*) AS n FROM dbo.[${tab}]`)).n : 0;
    righe.push({ ...v, Embeddings: cnt, ExternalModelPresente: extNames.has(v.ModelloEsterno), IndiceVettoriale: idxTab.has(tab) });
  }
  return {
    server: { ...(info?.[0] ?? {}), Lessicale: await lessicale.etichetta() },
    modelli: righe,
    default: DEFAULT_MODEL(),
    openai_key: Boolean(env("OPENAI_API_KEY")),
  };
}

export async function categorie() {
  const r = await run("SELECT DISTINCT Categoria FROM dbo.Prodotti ORDER BY Categoria");
  return r.sets[0].map((x) => x.Categoria as string);
}

async function creaModello(nome: string, location: string, fmt: string, model: string, credential: string | null, params: string | null) {
  const opts = [`LOCATION   = '${location}'`, `API_FORMAT = '${fmt}'`, "MODEL_TYPE = EMBEDDINGS", `MODEL      = '${model}'`];
  if (credential) opts.push(`CREDENTIAL = ${credential}`);
  if (params) opts.push(`PARAMETERS = '${params}'`);
  await run(
    `IF EXISTS (SELECT 1 FROM sys.external_models WHERE name = '${nome}') DROP EXTERNAL MODEL ${nome};\n` +
      `EXEC('CREATE EXTERNAL MODEL ${nome} WITH (` + opts.map((o) => o.replace(/'/g, "''")).join(", ") + ")');",
  );
  return `CREATE EXTERNAL MODEL ${nome}\nWITH (\n    ` + opts.join(",\n    ") + "\n);";
}

/** (Ri)crea credential ed EXTERNAL MODEL leggendo .env: provider e modelli configurabili. */
export async function applicaConfigurazione() {
  const key = env("OPENAI_API_KEY");
  const url = env("OLLAMA_SQL_URL", "https://ollama-proxy:11435/api/embed");
  const qwen = env("QWEN_MODEL", "qwen3-embedding:0.6b");
  const gemma = env("GEMMA_MODEL", "embeddinggemma:300m");
  if ([url, qwen, gemma].some((v) => v.includes("'"))) throw new HttpError(400, "Valore non valido in .env");
  const passi: string[] = [];
  if (key) {
    const secret = JSON.stringify({ Authorization: `Bearer ${key}` }).replace(/'/g, "''");
    await run(
      `IF EXISTS (SELECT 1 FROM sys.database_scoped_credentials WHERE name = 'https://api.openai.com')
    ALTER DATABASE SCOPED CREDENTIAL [https://api.openai.com] WITH IDENTITY = 'HTTPEndpointHeaders', SECRET = '${secret}';
ELSE
    CREATE DATABASE SCOPED CREDENTIAL [https://api.openai.com] WITH IDENTITY = 'HTTPEndpointHeaders', SECRET = '${secret}';`,
      [],
      "-- credential OpenAI aggiornato (segreto nascosto)",
    );
    passi.push(await creaModello("EMB_OPENAI_LARGE", "https://api.openai.com/v1/embeddings", "OpenAI", "text-embedding-3-large",
      "[https://api.openai.com]", '{"dimensions":1536,"sql_rest_options":{"retry_count":3}}'));
  } else {
    passi.push("-- OPENAI_API_KEY vuota: modello OpenAI non configurato");
  }
  passi.push(await creaModello("EMB_QWEN3_06B", url, "Ollama", qwen, null, '{"dimensions":1024}'));
  passi.push(await creaModello("EMB_GEMMA_300M", url, "Ollama", gemma, null, null));
  await run(
    "UPDATE dbo.ModelliEmbedding SET ModelloProvider = ? WHERE Chiave = 'qwen3-06b'; " +
      "UPDATE dbo.ModelliEmbedding SET ModelloProvider = ? WHERE Chiave = 'gemma-300m';",
    [qwen, gemma],
  );
  await modelli(true);
  return { sql: passi.join("\n\n") };
}

export async function genera(b: Body) {
  const m = await modello(b.modello);
  if (b.primo) await run("EXEC dbo.usp_RicostruisciIndiceVettoriale @Chiave = ?, @SoloDrop = 1;", [m.Chiave]);
  const res = await run("EXEC dbo.usp_GeneraEmbeddings @Chiave = ?, @Batch = ?;", [m.Chiave, int(b.batch, 20, 1, 200)]);
  const r = res.sets.at(-1)?.[0] ?? { Generati: 0, Mancanti: 0, Totale: 0 };
  return { sql: res.displaySql, ms: res.ms, ...r, modello: m.Etichetta };
}

export async function ricostruisci(b: Body) {
  const m = await modello(b.modello);
  const res = await run("EXEC dbo.usp_RicostruisciIndiceVettoriale @Chiave = ?;", [m.Chiave]);
  return { sql: res.displaySql, ms: res.ms };
}

function getHttps(url: string, ca?: Buffer): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { ca, timeout: 3000 }, (r) => {
      r.resume();
      resolve(r.statusCode ?? 0);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

export async function diagnostica() {
  const out: Row = {};
  const ollama = env("OLLAMA_URL", "http://localhost:11434");
  try {
    const r = await fetch(`${ollama}/api/tags`, { signal: AbortSignal.timeout(3000) });
    out.ollama = ((await r.json()).models ?? []).map((m: Row) => m.name);
  } catch (e) {
    out.ollama = `non raggiungibile: ${(e as Error).message}`;
  }
  const caPath = path.join(kitRoot(), "certs", "demo-ca.crt");
  try {
    const ca = fs.existsSync(caPath) ? fs.readFileSync(caPath) : undefined;
    out.proxy_https = `ok (HTTP ${await getHttps("https://localhost:11435/api/tags", ca)})`;
  } catch (e) {
    out.proxy_https = `errore: ${(e as Error).message}`;
  }
  out.openai_key = env("OPENAI_API_KEY") ? "presente" : "assente";
  try {
    // dal database verso il proxy: è il percorso che usa AI_GENERATE_EMBEDDINGS
    await run("EXEC sp_invoke_external_rest_endpoint @url = N'https://ollama-proxy:11435/api/tags', @method = 'GET';");
    out.sql_verso_proxy = "ok";
  } catch (e) {
    out.sql_verso_proxy = `errore: ${(e as Error).message} (vedi README, Msg 31608: ./scripts/trust-ca.sh)`;
  }
  try {
    out.external_models = (await run("SELECT TOP (20) * FROM sys.external_models;")).sets[0];
  } catch (e) {
    out.external_models = String(e);
  }
  return out;
}

// --------------------------------------------------------------------------- ATTO 1: LIKE
export async function cercaLike(b: Body) {
  const testo = str(b.testo, "testo");
  let text: string;
  let params: unknown[];
  if (b.modalita === "parole") {
    let parole = (testo.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((p) => p.length > 3).slice(0, 8);
    if (!parole.length) parole = [testo];
    const cond = parole.map(() => "CASE WHEN p.TestoRicerca LIKE ? THEN 1 ELSE 0 END").join("\n    + ");
    text = `SELECT TOP (20) p.ProdottoId, p.Nome, p.Categoria, p.Prezzo, p.Descrizione, p.Tag,
       Corrispondenze = ${cond}
FROM dbo.Prodotti AS p
WHERE ${parole.map(() => "p.TestoRicerca LIKE ?").join(" OR ")}
ORDER BY Corrispondenze DESC, p.ProdottoId;`;
    const pat = parole.map((w) => `%${w}%`);
    params = [...pat, ...pat];
  } else {
    text = `SELECT p.ProdottoId, p.Nome, p.Categoria, p.Prezzo, p.Descrizione, p.Tag
FROM dbo.Prodotti AS p
WHERE p.TestoRicerca LIKE ?
ORDER BY p.ProdottoId;`;
    params = [`%${testo}%`];
  }
  return risposta(await run(text, params));
}

// --------------------------------------------------------------------------- ATTO 3/4: semantica
interface Semantica {
  testo: string;
  modello?: string;
  k: number;
  prezzo_max: number | null;
  categoria: string | null;
  ann: boolean;
}

function leggiSemantica(b: Body): Semantica {
  return {
    testo: str(b.testo, "testo"),
    modello: b.modello,
    k: int(b.k, 10, 1, 50),
    prezzo_max: b.prezzo_max ? num(b.prezzo_max, 0, 0, 1e7) : null,
    categoria: b.categoria ? String(b.categoria).slice(0, 60) : null,
    ann: Boolean(b.ann),
  };
}

function sqlSemantica(m: Modello, q: Semantica, legacy = false): [string, unknown[]] {
  const { Dimensioni: dim, ModelloEsterno: model, TabellaEmbedding: tab } = m;
  const filtri: string[] = [];
  let head = "DECLARE @testo nvarchar(4000) = ?;\n" + embedQv(dim, model);
  let params: unknown[] = [q.testo, m.Chiave];
  if (q.prezzo_max) {
    filtri.push("p.Prezzo <= @prezzo_max");
    head = "DECLARE @prezzo_max decimal(10,2) = ?;\n" + head;
    params = [q.prezzo_max, ...params];
  }
  if (q.categoria) {
    filtri.push("p.Categoria = @categoria");
    head = "DECLARE @categoria nvarchar(60) = ?;\n" + head;
    params = [q.categoria, ...params];
  }
  const where = filtri.length ? "WHERE " + filtri.join("\n  AND ") : "";
  const k = q.k;
  let body: string;
  if (!q.ann) {
    body = `-- 2) ricerca ESATTA (kNN): distanza calcolata su tutte le righe
SELECT TOP (${k}) p.ProdottoId, p.Nome, p.Categoria, p.Prezzo, p.Descrizione, p.Tag,
       Distanza = VECTOR_DISTANCE('cosine', e.Embedding, @qv)
FROM dbo.${tab} AS e
JOIN dbo.Prodotti AS p ON p.ProdottoId = e.ProdottoId
${where}
ORDER BY Distanza;`;
  } else if (!legacy) {
    body = `-- 2) ricerca APPROSSIMATA (ANN) con indice DiskANN
SELECT TOP (${k}) WITH APPROXIMATE
       p.ProdottoId, p.Nome, p.Categoria, p.Prezzo, p.Descrizione, p.Tag,
       Distanza = s.distance
FROM VECTOR_SEARCH(
        TABLE      = dbo.${tab} AS e,
        COLUMN     = Embedding,
        SIMILAR_TO = @qv,
        METRIC     = 'cosine') AS s
JOIN dbo.Prodotti AS p ON p.ProdottoId = e.ProdottoId
${where}
ORDER BY s.distance;`;
  } else {
    body = `-- 2) ricerca APPROSSIMATA (ANN) - sintassi indici versione precedente (TOP_N)
SELECT p.ProdottoId, p.Nome, p.Categoria, p.Prezzo, p.Descrizione, p.Tag,
       Distanza = s.distance
FROM VECTOR_SEARCH(
        TABLE      = dbo.${tab} AS e,
        COLUMN     = Embedding,
        SIMILAR_TO = @qv,
        METRIC     = 'cosine',
        TOP_N      = ${k}) AS s
JOIN dbo.Prodotti AS p ON p.ProdottoId = e.ProdottoId
${where}
ORDER BY s.distance;`;
  }
  return [head + body + "\n" + TIMING, params];
}

async function semantica(q: Semantica) {
  const m = await modello(q.modello);
  let [text, params] = sqlSemantica(m, q);
  let nota: string | null = null;
  let res: Result;
  try {
    res = await run(text, params);
  } catch (e) {
    if (!q.ann || !(e instanceof DbError)) throw e;
    // build con indici "earlier version": riprova con TOP_N
    [text, params] = sqlSemantica(m, q, true);
    res = await run(text, params);
    nota = `Sintassi TOP (N) WITH APPROXIMATE non accettata da questa build (${e.short}); usato TOP_N.`;
  }
  return risposta(res, { righe: res.sets[0] ?? [], tempi: tempi(res), nota, modello: m.Etichetta });
}

export const cercaSemantica = (b: Body) => semantica(leggiSemantica(b));

export async function confronta(b: Body) {
  const base = leggiSemantica(b);
  const out: Row[] = [];
  for (const [chiave, m] of await modelli(true)) {
    if (!IDENT.test(m.TabellaEmbedding)) continue;
    const n = first(await run(`SELECT COUNT(*) AS n FROM dbo.[${m.TabellaEmbedding}]`)).n;
    if (!n) {
      out.push({ chiave, modello: m.Etichetta, errore: "nessun embedding generato" });
      continue;
    }
    try {
      const r = await semantica({ ...base, modello: chiave, ann: false });
      out.push({ chiave, modello: m.Etichetta, righe: r.righe, tempi: r.tempi, sql: r.sql });
    } catch (e) {
      out.push({ chiave, modello: m.Etichetta, errore: (e as Error).message });
    }
  }
  return out;
}

// --------------------------------------------------------------------------- ATTO 5: ricerca lessicale
export async function cercaFulltext(b: Body) {
  const testo = str(b.testo, "testo");
  const motore = await lessicale.motore();
  let text: string;
  if (b.modo === "contains") {
    if (motore !== "fulltext")
      throw new HttpError(400, "CONTAINSTABLE richiede il Full-Text Search, che su questo motore non c'è " +
        "(container Azure SQL su ARM64). Usa FREETEXTTABLE/BM25 o il profilo sql2025.");
    text = `-- CONTAINSTABLE: sintassi booleana, es.  trekking AND NOT (neve OR freddo)
SELECT TOP (20) p.ProdottoId, p.Nome, p.Categoria, p.Prezzo, p.Descrizione, p.Tag, Rank = ft.[RANK]
FROM CONTAINSTABLE(dbo.Prodotti, (Nome, Descrizione, Tag), ?, LANGUAGE 1040) AS ft
JOIN dbo.Prodotti AS p ON p.ProdottoId = ft.[KEY]
ORDER BY ft.[RANK] DESC;`;
  } else if (motore === "fulltext") {
    text = `-- FREETEXTTABLE: linguaggio naturale, stemming e thesaurus italiano (LCID 1040)
SELECT TOP (20) p.ProdottoId, p.Nome, p.Categoria, p.Prezzo, p.Descrizione, p.Tag, Rank = ft.[RANK]
FROM FREETEXTTABLE(dbo.Prodotti, (Nome, Descrizione, Tag), ?, LANGUAGE 1040) AS ft
JOIN dbo.Prodotti AS p ON p.ProdottoId = ft.[KEY]
ORDER BY ft.[RANK] DESC;`;
  } else {
    text = `-- BM25 in T-SQL: indice invertito + formula BM25, stesse colonne di FREETEXTTABLE
-- (il Full-Text del container Azure SQL in preview esiste solo su x64)
SELECT TOP (20) p.ProdottoId, p.Nome, p.Categoria, p.Prezzo, p.Descrizione, p.Tag, Rank = ft.[RANK]
FROM dbo.CercaLessicale(?) AS ft
JOIN dbo.Prodotti AS p ON p.ProdottoId = ft.[KEY]
ORDER BY ft.[RANK] DESC;`;
  }
  return risposta(await run(text, [testo]), { motore: await lessicale.etichetta() });
}

// --------------------------------------------------------------------------- ATTO 6: ibrida
export async function cercaIbrida(b: Body) {
  const testo = str(b.testo, "testo");
  const m = await modello(b.modello);
  const k = int(b.k, 10, 1, 30);
  const wFt = num(b.w_ft, 1, 0, 5);
  const wVec = num(b.w_vec, 1, 0, 5);
  const rrfK = int(b.rrf_k, 60, 1, 500);
  const text =
    "DECLARE @testo nvarchar(4000) = ?;\n" +
    "DECLARE @k int = ?, @w_ft float = ?, @w_vec float = ?;   -- RRF: costante k e pesi\n" +
    embedQv(m.Dimensioni, m.ModelloEsterno) +
    `-- 2) due classifiche indipendenti...
WITH ft AS (
    SELECT TOP (50) ProdottoId = [KEY], Rk = ROW_NUMBER() OVER (ORDER BY [RANK] DESC)
    FROM ${await lessicale.sorgente("@testo")}
    ORDER BY [RANK] DESC
),
vec AS (
    SELECT TOP (50) e.ProdottoId,
           Rk = ROW_NUMBER() OVER (ORDER BY VECTOR_DISTANCE('cosine', e.Embedding, @qv))
    FROM dbo.${m.TabellaEmbedding} AS e
    ORDER BY VECTOR_DISTANCE('cosine', e.Embedding, @qv)
)
-- 3) ...fuse con Reciprocal Rank Fusion: score = somma di w / (k + rank)
SELECT TOP (${k}) p.ProdottoId, p.Nome, p.Categoria, p.Prezzo, p.Descrizione, p.Tag,
       RankFullText   = ft.Rk,
       RankVettoriale = vec.Rk,
       PunteggioRRF   = ISNULL(@w_ft / (@k + ft.Rk), 0) + ISNULL(@w_vec / (@k + vec.Rk), 0)
FROM ft
FULL OUTER JOIN vec ON vec.ProdottoId = ft.ProdottoId
JOIN dbo.Prodotti AS p ON p.ProdottoId = COALESCE(ft.ProdottoId, vec.ProdottoId)
ORDER BY PunteggioRRF DESC;
` +
    TIMING;
  // i pesi vanno passati come float anche quando sono interi (1, 2...)
  const res = await run(text, [testo, rrfK, wFt + 0.0, wVec + 0.0, m.Chiave]);
  return risposta(res, { righe: res.sets[0] ?? [], tempi: tempi(res), modello: m.Etichetta, motore: await lessicale.etichetta() });
}

// --------------------------------------------------------------------------- ATTO 2: playground
export async function playground(b: Body) {
  const m = await modello(b.modello);
  const testi: string[] = (Array.isArray(b.testi) ? b.testi : [])
    .map((t: unknown) => String(t ?? "").trim().slice(0, 4000))
    .filter(Boolean)
    .slice(0, 6);
  if (!testi.length) throw new HttpError(400, "Inserisci almeno un testo");
  const dim = m.Dimensioni;
  const values = testi.map((_, i) => `(${i + 1}, ?)`).join(",\n       ");
  const pref = b.come_query === false ? "N''" : "PrefissoQuery";
  const text = `DECLARE @pref nvarchar(400) = (SELECT ${pref} FROM dbo.ModelliEmbedding WHERE Chiave = ?);
CREATE TABLE #t (Id int PRIMARY KEY, Testo nvarchar(4000), Emb nvarchar(max));
INSERT INTO #t (Id, Testo)
VALUES ${values};

DECLARE @t0 datetime2(7) = SYSDATETIME();
UPDATE #t SET Emb = CAST(AI_GENERATE_EMBEDDINGS(@pref + Testo USE MODEL ${m.ModelloEsterno}) AS nvarchar(max));
DECLARE @t1 datetime2(7) = SYSDATETIME();

-- dimensioni, norma e primi valori di ciascun vettore
SELECT t.Id, t.Testo,
       Dimensioni = (SELECT COUNT(*) FROM OPENJSON(t.Emb)),
       Norma      = VECTOR_NORM(CAST(t.Emb AS vector(${dim})), 'norm2'),
       Anteprima  = (SELECT STRING_AGG(CAST(CAST(value AS float) AS decimal(9,5)), ', ') WITHIN GROUP (ORDER BY CAST([key] AS int))
                     FROM OPENJSON(t.Emb) WHERE CAST([key] AS int) < 48)
FROM #t AS t ORDER BY t.Id;

-- matrice delle distanze coseno (0 = identici, 2 = opposti)
SELECT a.Id AS IdA, b.Id AS IdB,
       Distanza = VECTOR_DISTANCE('cosine', CAST(a.Emb AS vector(${dim})), CAST(b.Emb AS vector(${dim})))
FROM #t AS a CROSS JOIN #t AS b
ORDER BY a.Id, b.Id;

SELECT ms_embedding = DATEDIFF(microsecond, @t0, @t1) / 1000.0;
DROP TABLE #t;`;
  const res = await run(text, [m.Chiave, ...testi]);
  return risposta(res, { vettori: res.sets[0] ?? [], distanze: res.sets[1] ?? [], tempi: tempi(res, 2), modello: m.Etichetta });
}

// --------------------------------------------------------------------------- BONUS: letterina
export async function letterina(b: Body) {
  const testo = str(b.testo, "testo", 20000);
  const m = await modello(b.modello ?? "gemma-300m");
  const dim = m.Dimensioni;
  const text = `DECLARE @letterina nvarchar(max) = ?;
DECLARE @size int = ?, @overlap int = ?;
DECLARE @pref nvarchar(400) = (SELECT PrefissoQuery FROM dbo.ModelliEmbedding WHERE Chiave = ?);
DECLARE @t0 datetime2(7) = SYSDATETIME();

-- 1) AI_GENERATE_CHUNKS spezza il testo, AI_GENERATE_EMBEDDINGS vettorizza ogni pezzo
SELECT c.chunk_order, c.chunk,
       Emb = CAST(AI_GENERATE_EMBEDDINGS(@pref + c.chunk USE MODEL ${m.ModelloEsterno}) AS nvarchar(max))
INTO #chunk
FROM AI_GENERATE_CHUNKS(SOURCE = @letterina, CHUNK_TYPE = FIXED,
                        CHUNK_SIZE = @size, OVERLAP = @overlap) AS c;
DECLARE @t1 datetime2(7) = SYSDATETIME();

-- 2) per ogni pezzo, i 3 regali più vicini
SELECT c.chunk_order, c.chunk, x.ProdottoId, x.Nome, x.Categoria, x.Prezzo, x.Distanza
FROM #chunk AS c
CROSS APPLY (
    SELECT TOP (3) p.ProdottoId, p.Nome, p.Categoria, p.Prezzo,
           Distanza = VECTOR_DISTANCE('cosine', e.Embedding, CAST(c.Emb AS vector(${dim})))
    FROM dbo.${m.TabellaEmbedding} AS e
    JOIN dbo.Prodotti AS p ON p.ProdottoId = e.ProdottoId
    ORDER BY Distanza
) AS x
ORDER BY c.chunk_order, x.Distanza;

${TIMING}
DROP TABLE #chunk;`;
  const res = await run(text, [testo, int(b.chunk_size, 120, 30, 2000), int(b.overlap, 10, 0, 50), m.Chiave]);
  return risposta(res, { righe: res.sets[0] ?? [], tempi: tempi(res), modello: m.Etichetta });
}
