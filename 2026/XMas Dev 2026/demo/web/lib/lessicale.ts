/**
 * Motore di ricerca lessicale: Full-Text Search se c'è, altrimenti BM25 in T-SQL.
 * Il container Azure SQL Database (public preview) offre il Full-Text solo su x64:
 * su un Mac Apple Silicon la demo usa dbo.CercaLessicale (sql/05), che restituisce
 * le stesse colonne [KEY] e [RANK] di FREETEXTTABLE.
 * .env  ->  LESSICALE=auto | fulltext | bm25
 */
import { run } from "./db";
import { env } from "./env";

type Motore = "fulltext" | "bm25";
const cache: { v: Motore | null; t: number } = { v: null, t: 0 };

export async function motore(): Promise<Motore> {
  const scelta = env("LESSICALE", "auto").toLowerCase();
  if (scelta === "fulltext" || scelta === "bm25") return scelta;
  if (!cache.v || Date.now() - cache.t > 30_000) {
    try {
      const r = await run("SELECT n = COUNT(*) FROM sys.fulltext_indexes WHERE object_id = OBJECT_ID('dbo.Prodotti');");
      cache.v = r.sets[0]?.[0]?.n ? "fulltext" : "bm25";
    } catch {
      cache.v = "bm25";
    }
    cache.t = Date.now();
  }
  return cache.v;
}

/** Tabella con colonne [KEY] e [RANK] per il testo `espressione` (es. '?' o '@testo'). */
export async function sorgente(espressione: string, colonne = "(Nome, Descrizione, Tag)"): Promise<string> {
  return (await motore()) === "fulltext"
    ? `FREETEXTTABLE(dbo.Prodotti, ${colonne}, ${espressione}, LANGUAGE 1040)`
    : `dbo.CercaLessicale(${espressione})`;
}

export async function etichetta(): Promise<string> {
  return (await motore()) === "fulltext" ? "Full-Text (FREETEXTTABLE)" : "BM25 in T-SQL";
}
