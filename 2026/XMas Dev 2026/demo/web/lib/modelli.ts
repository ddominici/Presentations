/** Registro dei modelli di embedding (dbo.ModelliEmbedding), con una piccola cache. */
import { run, Row } from "./db";
import { env } from "./env";
import { HttpError } from "./http";

export const IDENT = /^[A-Za-z0-9_]+$/;
export const DEFAULT_MODEL = () => env("DEFAULT_MODEL", "qwen3-06b");

export interface Modello extends Row {
  Chiave: string;
  Etichetta: string;
  Provider: string;
  ModelloEsterno: string;
  ModelloProvider: string;
  Dimensioni: number;
  TabellaEmbedding: string;
  PrefissoQuery: string;
  TemplateDocumento: string;
  Note: string | null;
}

const cache: { t: number; modelli: Map<string, Modello> } = { t: 0, modelli: new Map() };

export async function modelli(refresh = false): Promise<Map<string, Modello>> {
  if (refresh || Date.now() - cache.t > 10_000) {
    const r = await run(
      "SELECT Chiave, Etichetta, Provider, ModelloEsterno, ModelloProvider, Dimensioni, " +
        "TabellaEmbedding, PrefissoQuery, TemplateDocumento, Note FROM dbo.ModelliEmbedding ORDER BY Chiave",
    );
    cache.modelli = new Map((r.sets[0] as Modello[]).map((m) => [m.Chiave, m]));
    cache.t = Date.now();
  }
  return cache.modelli;
}

export async function modello(chiave: unknown): Promise<Modello> {
  const m = (await modelli()).get(String(chiave ?? DEFAULT_MODEL()));
  if (!m) throw new HttpError(400, `Modello sconosciuto: ${String(chiave)}`);
  for (const k of ["ModelloEsterno", "TabellaEmbedding"] as const) {
    if (!IDENT.test(m[k])) throw new HttpError(400, `Identificatore non valido nel registro: ${m[k]}`);
  }
  return m;
}

/** Blocco comune: embedding della domanda calcolato da SQL Server, con i tempi. */
export const embedQv = (dim: number, model: string) => `DECLARE @pref nvarchar(400) = (SELECT PrefissoQuery FROM dbo.ModelliEmbedding WHERE Chiave = ?);
DECLARE @t0 datetime2(7) = SYSDATETIME();
-- 1) SQL Server calcola embedding della domanda chiamando il modello esterno
DECLARE @qv vector(${dim}) = CAST(CAST(
        AI_GENERATE_EMBEDDINGS(@pref + @testo USE MODEL ${model})
     AS nvarchar(max)) AS vector(${dim}));
DECLARE @t1 datetime2(7) = SYSDATETIME();
`;

export const TIMING = `SELECT ms_embedding = DATEDIFF(microsecond, @t0, @t1) / 1000.0,
       ms_ricerca   = DATEDIFF(microsecond, @t1, SYSDATETIME()) / 1000.0;`;
