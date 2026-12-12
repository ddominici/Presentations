"use client";
/** Componenti e utilità condivise dalle due pagine (React, nessuna libreria UI). */
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";

export type Row = Record<string, any>;

// ------------------------------------------------------------------ formattazione
export const fmt = (n: unknown, d = 1) =>
  n === null || n === undefined || Number.isNaN(Number(n))
    ? "–"
    : Number(n).toLocaleString("it-IT", { maximumFractionDigits: d, minimumFractionDigits: d });
export const euro = (n: unknown) => Number(n).toLocaleString("it-IT", { style: "currency", currency: "EUR" });

// ------------------------------------------------------------------ API
export class ApiError extends Error {
  sql?: string;
  dettaglio?: string;
}

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ errore: `HTTP ${r.status}` }));
  if (!r.ok) {
    const e = new ApiError(j.errore || `HTTP ${r.status}`);
    e.sql = j.sql;
    e.dettaglio = j.dettaglio;
    throw e;
  }
  return j as T;
}

// ------------------------------------------------------------------ pannello T-SQL
const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c]);
const KW = /\b(SELECT|FROM|WHERE|JOIN|LEFT JOIN|ON|AND|OR|NOT|ORDER BY|GROUP BY|TOP|WITH|AS|DECLARE|SET|INSERT|INTO|VALUES|UPDATE|DELETE|CREATE|TABLE|EXTERNAL MODEL|EXEC|CROSS APPLY|OUTER APPLY|CROSS JOIN|FULL OUTER JOIN|INTERSECT|UNION|APPROXIMATE|CASE|WHEN|THEN|ELSE|END|USE MODEL|DROP|IF|EXISTS|PRIMARY KEY|NULL|LIKE|OVER|ROW_NUMBER|DESC|ASC|COLLATE|IDENTITY)\b/g;
const FN = /\b(AI_GENERATE_EMBEDDINGS|AI_GENERATE_CHUNKS|VECTOR_DISTANCE|VECTOR_SEARCH|VECTOR_NORM|FREETEXTTABLE|CONTAINSTABLE|EDIT_DISTANCE_SIMILARITY|EDIT_DISTANCE|JARO_WINKLER_SIMILARITY|JARO_WINKLER_DISTANCE|STRING_SPLIT|STRING_AGG|GENERATE_SERIES|OPENJSON|CAST|ISNULL|COALESCE|NULLIF|DATEDIFF|SYSDATETIME|COUNT_BIG|COUNT|AVG|MAX|LEN)\b|\bdbo\.(CercaLessicale|Trigrammi|TrigrammiParole|Normalizza|usp_\w+)\b/g;

function highlight(sql: string): string {
  return esc(sql)
    .split("\n")
    .map((line) => {
      const i = line.indexOf("--");
      let code = i >= 0 ? line.slice(0, i) : line;
      const com = i >= 0 ? line.slice(i) : "";
      code = code
        .replace(/(N?'[^']*')/g, '<span class="s">$1</span>')
        .replace(/\b(vector\(\d+\))/gi, '<span class="n">$1</span>')
        .replace(KW, '<span class="k">$1</span>')
        .replace(FN, '<span class="f">$&</span>');
      return code + (com ? `<span class="c">${com}</span>` : "");
    })
    .join("\n");
}

type SqlState = { text: string; ms?: number };
const SqlCtx = createContext<(text: string, ms?: number) => void>(() => {});
export const useShowSql = () => useContext(SqlCtx);

export function SqlProvider({ children }: { children: (panel: ReactNode) => ReactNode }) {
  const [sql, setSql] = useState<SqlState>({ text: "-- esegui una ricerca" });
  const show = useCallback((text: string, ms?: number) => setSql({ text: text || "", ms }), []);
  const panel = (
    <details className="sql" open>
      <summary>
        T-SQL eseguito <span id="sql-ms">{sql.ms != null ? `${fmt(sql.ms)} ms lato app` : ""}</span>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            navigator.clipboard?.writeText(sql.text);
          }}
        >
          copia
        </button>
      </summary>
      <pre>
        <code dangerouslySetInnerHTML={{ __html: highlight(sql.text) }} />
      </pre>
    </details>
  );
  return <SqlCtx.Provider value={show}>{children(panel)}</SqlCtx.Provider>;
}

// ------------------------------------------------------------------ piccoli componenti
export function Met({ items }: { items: (readonly [string, ReactNode, string?] | null | false | undefined)[] }) {
  return (
    <>
      {items.filter(Boolean).map((it, i) => {
        const [k, v, cls] = it as readonly [string, ReactNode, string?];
        return (
          <span key={i} className={`met ${cls ?? ""}`}>
            {k} <b>{v}</b>
          </span>
        );
      })}
    </>
  );
}

export function Errore({ e }: { e: unknown }) {
  const err = e as ApiError;
  return (
    <div className="errore">
      ✘ {err?.message ?? String(e)}
      {err?.dettaglio ? "\n\n" + err.dettaglio : ""}
    </div>
  );
}

export function Chips({ items, onPick }: { items: (string | { t: string; mod?: string })[]; onPick: (t: string, mod?: string) => void }) {
  return (
    <div className="chips">
      {items.map((it) => {
        const t = typeof it === "string" ? it : it.t;
        const mod = typeof it === "string" ? undefined : it.mod;
        return (
          <span key={t} onClick={() => onPick(t, mod)}>
            {t}
          </span>
        );
      })}
    </div>
  );
}

export function Neve() {
  return <div id="neve" aria-hidden="true" />;
}

/** Bit, il procione: immagine + fumetto per il tab attivo */
export function Bit({ img, testo }: { img: string; testo: string }) {
  const [salta, setSalta] = useState(false);
  useEffect(() => {
    setSalta(true);
    const t = setTimeout(() => setSalta(false), 350);
    return () => clearTimeout(t);
  }, [img, testo]);
  return (
    <aside className="bit">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/img/${img}.svg`} alt="Bit, il procione ladro di query" className={salta ? "salta" : ""} />
      <div className="fumetto" dangerouslySetInnerHTML={{ __html: testo }} />
    </aside>
  );
}

/** Pulsante che esegue un'azione asincrona e gestisce lo stato "occupato" */
export function useAzione() {
  const [occupato, setOccupato] = useState(false);
  const [errore, setErrore] = useState<unknown>(null);
  const showSql = useShowSql();
  const esegui = useCallback(
    async (fn: () => Promise<void>) => {
      setOccupato(true);
      setErrore(null);
      try {
        await fn();
      } catch (e) {
        setErrore(e);
        if ((e as ApiError).sql) showSql((e as ApiError).sql!);
      } finally {
        setOccupato(false);
      }
    },
    [showSql],
  );
  return { occupato, errore, esegui };
}

export function Go({ occupato, onClick, children }: { occupato: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button className="go" disabled={occupato} onClick={onClick}>
      {occupato ? "…" : children}
    </button>
  );
}

/** Tab da tastiera: Alt+1..9 */
export function useScorciatoie(n: number, set: (i: number) => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const m = /^Digit([1-9])$/.exec(e.code);
      if (e.altKey && m && +m[1] <= n) {
        e.preventDefault();
        set(+m[1] - 1);
      }
    };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, [n, set]);
}
