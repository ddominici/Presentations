/**
 * Accesso al database (solo lato server).
 * - Driver `mssql` (tedious): JavaScript puro, niente ODBC da installare, nativo su ARM64.
 * - I template T-SQL usano `?` come segnaposto: qui diventano @p1, @p2... (sp_executesql),
 *   mentre il T-SQL "da mostrare" ha i valori in chiaro, pronto da incollare in SSMS.
 * - Raccoglie tutti i result set e i messaggi (PRINT, SET STATISTICS IO/TIME).
 */
import sql from "mssql";
import { env } from "./env";

export type Row = Record<string, any>;

export interface Result {
  sets: Row[][];
  ms: number;
  displaySql: string;
  messages: string[];
}

export class DbError extends Error {
  short: string;
  displaySql: string;
  constructor(message: string, displaySql: string) {
    super(message);
    this.short = message.slice(0, 400);
    this.displaySql = displaySql;
  }
}

function config(): sql.config {
  return {
    server: env("SQL_SERVER", "localhost"),
    port: Number(env("SQL_PORT", "1433")),
    user: env("SQL_USER", "sa"),
    password: env("SA_PASSWORD", "Grinch!2025rubaNatale"),
    database: env("SQL_DATABASE", "GrinchShop"),
    options: { encrypt: true, trustServerCertificate: true },
    connectionTimeout: 15_000,
    requestTimeout: 600_000, // la vettorizzazione del catalogo può durare minuti
    pool: { max: 10, min: 0, idleTimeoutMillis: 30_000 },
  };
}

// un solo pool per processo, anche con l'hot reload di `next dev`
const g = globalThis as unknown as { __grinchPool?: Promise<sql.ConnectionPool> };

async function pool(): Promise<sql.ConnectionPool> {
  if (!g.__grinchPool) g.__grinchPool = new sql.ConnectionPool(config()).connect();
  try {
    return await g.__grinchPool;
  } catch (e) {
    g.__grinchPool = undefined;
    throw e;
  }
}

/** Valore come letterale T-SQL, solo per la visualizzazione. */
export function literal(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") return String(v);
  return "N'" + String(v).replace(/'/g, "''") + "'";
}

/**
 * Scorre il T-SQL saltando stringhe e commenti `--` e passa ogni `?` a `fn`.
 * Così un apostrofo in un commento o un "?" dentro una stringa non confondono la sostituzione.
 */
function mapPlaceholders(text: string, fn: (i: number) => string): string {
  let out = "";
  let inStr = false;
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (!inStr && text.startsWith("--", i)) {
      const j = text.indexOf("\n", i);
      const end = j < 0 ? text.length : j;
      out += text.slice(i, end);
      i = end - 1;
      continue;
    }
    if (ch === "'") inStr = !inStr;
    if (ch === "?" && !inStr) out += fn(n++);
    else out += ch;
  }
  return out;
}

export function render(text: string, params: unknown[] = []): string {
  if (!params.length) return text;
  return mapPlaceholders(text, (i) => (i < params.length ? literal(params[i]) : "?"));
}

/* Le stringhe fino a 4000 caratteri vanno come nvarchar(4000), come fa ODBC:
   FREETEXTTABLE/CONTAINSTABLE rifiutano nvarchar(max) come testo di ricerca. */
function addInput(req: sql.Request, name: string, v: unknown) {
  if (v === null || v === undefined) req.input(name, sql.NVarChar(4000), null);
  else if (typeof v === "boolean") req.input(name, sql.Bit, v);
  else if (typeof v === "number") {
    if (Number.isInteger(v) && Math.abs(v) < 2 ** 31) req.input(name, sql.Int, v);
    else req.input(name, sql.Float, v);
  } else {
    const t = String(v);
    req.input(name, t.length <= 4000 ? sql.NVarChar(4000) : sql.NVarChar(sql.MAX), t);
  }
}

export async function run(text: string, params: unknown[] = [], display?: string): Promise<Result> {
  const shown = display ?? render(text, params);
  const named = mapPlaceholders(text, (i) => `@p${i + 1}`);
  const t0 = performance.now();
  const messages: string[] = [];
  try {
    const p = await pool();
    const req = p.request();
    req.on("info", (info: { message?: string }) => {
      if (info?.message) messages.push(info.message);
    });
    params.forEach((v, i) => addInput(req, `p${i + 1}`, v));
    const r = await req.query("SET NOCOUNT ON;\n" + named);
    const recordsets = (r.recordsets ?? []) as unknown as Row[][];
    const sets = recordsets.map((rs) => Array.from(rs).map((row) => ({ ...row })));
    return { sets, ms: Math.round((performance.now() - t0) * 10) / 10, displaySql: shown, messages };
  } catch (e: any) {
    const msg = e?.originalError?.info?.message || e?.message || String(e);
    throw new DbError(msg, shown);
  }
}

/** Prima riga del primo result set, o {} */
export const first = (r: Result, set = 0): Row => r.sets[set]?.[0] ?? {};
