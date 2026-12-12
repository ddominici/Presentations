"use client";
/** SERIE 2 - Il Grinch sbaglia a scrivere: trigrammi e fuzzy search. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, Bit, Chips, Errore, fmt, Go, Met, Neve, Row, SqlProvider, useAzione, useScorciatoie, useShowSql } from "./shared";

const TABS = [
  { id: "ana", label: "Anatomia di un trigramma" },
  { id: "sku", label: "LIKE '%…%' su 200.000 SKU" },
  { id: "fuz", label: "Errori di battitura" },
  { id: "cor", label: "Forse cercavi…" },
  { id: "man", label: "Manutenzione e costi" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const BIT: Record<TabId, [string, string]> = {
  ana: ["bit-indica", "“trekking” e “treking” hanno <b>7 trigrammi su 10</b> in comune. Per la LIKE sono due parole diverse, per i trigrammi quasi gemelle."],
  sku: ["bit-furbo", "Con <b>LIKE '%…%'</b> il database deve leggere tutti gli SKU. Con i trigrammi parte dai <b>3 più rari</b> e legge solo quelli."],
  fuz: ["bit-stupito", "Ho scritto <b>“panetone cioccolatto”</b> apposta. La LIKE e la ricerca lessicale non trovano niente… i trigrammi sì!"],
  cor: ["bit-indica", "Prima correggo le parole con <b>EDIT_DISTANCE</b> sul vocabolario del catalogo, poi cerco. Così anche la ricerca lessicale torna utile."],
  man: ["bit-furbo", "L’indice a trigrammi <b>pesa</b> e va mantenuto: un trigger lo aggiorna a ogni INSERT, UPDATE e DELETE."],
};

const Tg = ({ items, cls }: { items: { t: string; cls?: string }[]; cls?: string }) => (
  <div className={`tg ${cls ?? ""}`}>
    {items.map((x, i) => (
      <i key={i} className={x.cls}>
        {x.t}
      </i>
    ))}
  </div>
);
const vis = (t: string) => t.replace(/ /g, "␣");

// ------------------------------------------------------------------ 1. ANATOMIA
function TabAna() {
  const show = useShowSql();
  const { occupato, errore, esegui } = useAzione();
  const [coppie, setCoppie] = useState([
    ["trekking", "treking"],
    ["panettone", "panetone"],
    ["ciaspole", "ciaspolle"],
    ["caffè", "caffe"],
    ["FROM", "FORM"],
  ]);
  const [res, setRes] = useState<any>(null);
  const confronta = () =>
    esegui(async () => {
      const j = await api("/api/tri/anatomia", { coppie: coppie.filter((c) => c[0].trim() && c[1].trim()) });
      setRes(j);
      show(j.sql, j.ms);
    });
  const tg: Record<number, { A: string[]; B: string[] }> = {};
  (res?.trigrammi ?? []).forEach((t: Row) => ((tg[t.Id] ||= { A: [], B: [] })[t.Lato as "A" | "B"].push(t.Trigramma)));
  const chips = (mine: string[], other: string[]) => mine.map((t) => ({ t: vis(t), cls: other.includes(t) ? "in" : "" }));
  return (
    <>
      <h2>
        Tre lettere alla volta: <code>dbo.TrigrammiParole()</code>
      </h2>
      <p className="hint">
        Ogni parola diventa <code>&quot;␣␣parola␣&quot;</code> e viene tagliata a gruppi di 3. Due testi sono simili se condividono molti trigrammi.
      </p>
      <div className="coppie">
        {coppie.map((c, i) => (
          <div className="coppia" key={i}>
            <input value={c[0]} onChange={(e) => setCoppie(coppie.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} />
            <span>↔</span>
            <input value={c[1]} onChange={(e) => setCoppie(coppie.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} />
          </div>
        ))}
      </div>
      <div className="cerca">
        <Go occupato={occupato} onClick={confronta}>Confronta</Go>
      </div>
      {errore ? <Errore e={errore} /> : null}
      {(res?.confronti ?? []).map((c: Row) => {
        const t = tg[c.Id] ?? { A: [], B: [] };
        return (
          <div className="confronto" key={c.Id}>
            <div>
              <h4>
                “{c.A}” ↔ “{c.B}”
              </h4>
              <div className="tg">
                <span className="lab">A</span>
                {chips(t.A, t.B).map((x, i) => <i key={i} className={x.cls}>{x.t}</i>)}
              </div>
              <div className="tg">
                <span className="lab">B</span>
                {chips(t.B, t.A).map((x, i) => <i key={i} className={x.cls}>{x.t}</i>)}
              </div>
            </div>
            <div className="punti">
              <div>Jaccard trigrammi<b>{fmt(c.Jaccard, 2)}</b>{c.Comuni}/{c.Unione}</div>
              <div>EDIT_DISTANCE<b>{c.EditDistance}</b>modifiche</div>
              <div>EDIT_DISTANCE_SIMILARITY<b>{c.EditSimilarity}</b>su 100</div>
              <div>JARO_WINKLER_SIMILARITY<b>{fmt(c.JaroWinkler, 0)}</b>su 100</div>
            </div>
          </div>
        );
      })}
    </>
  );
}

// ------------------------------------------------------------------ 2. SKU
function Lato({ titolo, sub, d, max, vince }: { titolo: string; sub: string; d: any; max: number; vince?: boolean }) {
  const io = d.io.letture_logiche;
  const pct = max ? Math.max(2, (100 * io) / max) : 0;
  const perTab = Object.entries(d.io.per_tabella as Record<string, number>);
  return (
    <div className={`lato ${vince ? "vince" : ""}`}>
      <h3>
        {titolo}
        <small>{sub}</small>
      </h3>
      <div className="grande">
        {fmt(io, 0)} <small>letture logiche (pagine da 8 KB)</small>
      </div>
      <div className="barra-io">
        <i style={{ width: `${pct}%` }} />
      </div>
      <div className="mini">{perTab.length ? perTab.map(([k, v]) => `${k}: ${fmt(v, 0)}`).join(" · ") : "STATISTICS IO non disponibile"}</div>
      <div className="mini">
        CPU {fmt(d.io.cpu_ms, 0)} ms · elapsed {fmt(d.io.elapsed_ms, 0)} ms · app {fmt(d.ms, 1)} ms · {d.righe.length} righe
      </div>
      <ol className="lista-sku">
        {d.righe.slice(0, 12).map((r: Row) => (
          <li key={r.ArticoloId}>
            <code>{r.Sku}</code> {r.Nome}
          </li>
        ))}
      </ol>
    </div>
  );
}

function TabSku({ cercaEsterna }: { cercaEsterna: { q: string; n: number } | null }) {
  const show = useShowSql();
  const { occupato, errore, esegui } = useAzione();
  const [q, setQ] = useState("015-NER-XL");
  const [res, setRes] = useState<any>(null);
  const cerca = useCallback(
    (t: string) =>
      esegui(async () => {
        const j = await api("/api/tri/sku", { cerca: t.trim() });
        setRes(j);
        show(j.tri.sql + "\n\n" + j.sql_selettivita + "\n\n/* confronto */\n" + j.like.sql, j.tri.ms);
      }),
    [esegui, show],
  );
  useEffect(() => {
    if (cercaEsterna) {
      setQ(cercaEsterna.q);
      cerca(cercaEsterna.q);
    }
  }, [cercaEsterna, cerca]);
  const max = res ? Math.max(res.like.io.letture_logiche, res.tri.io.letture_logiche, 1) : 1;
  return (
    <>
      <h2>
        Il cliente detta un pezzo di codice: <code>LIKE &apos;%…%&apos;</code>
      </h2>
      <div className="cerca">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && cerca(q)} />
        <Go occupato={occupato} onClick={() => cerca(q)}>Cerca</Go>
      </div>
      <Chips
        items={["015-NER-XL", "XL-0017", "CAF04", "GRI-M-002", "BLU-S-0030", "GRINCH"]}
        onPick={(t) => {
          setQ(t);
          cerca(t);
        }}
      />
      {errore ? <Errore e={errore} /> : null}
      {res && (
        <>
          <p className="hint">Trigrammi della stringa cercata, dal più raro al più comune (in rosso i 3 usati):</p>
          <Tg items={res.selettivita.map((t: Row, i: number) => ({ t: `${t.Trigramma} · ${fmt(t.Righe, 0)}`, cls: i < 3 ? "sel" : "" }))} />
          <div className="metriche">
            <Met items={[["SKU in tabella", fmt(res.articoli, 0)]]} />
          </div>
          <div className="duello">
            <Lato titolo="LIKE '%…%'" sub="scan" d={res.like} max={max} />
            <Lato titolo="Indice a trigrammi" sub="seek + verifica" d={res.tri} max={max} vince />
          </div>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ 3. FUZZY
function Col({ titolo, sub, righe, extra, vince }: { titolo: string; sub: string; righe: Row[]; extra: (r: Row) => string; vince?: boolean }) {
  return (
    <div className={`col ${vince ? "vince" : ""}`}>
      <h3>
        {titolo}
        <small>{sub}</small>
      </h3>
      <ol>
        {righe.length ? (
          righe.map((r) => (
            <li key={r.ProdottoId}>
              {r.Nome} <span className="r">{extra(r)}</span>
            </li>
          ))
        ) : (
          <li>nessun risultato</li>
        )}
      </ol>
    </div>
  );
}

function TabFuz() {
  const show = useShowSql();
  const { occupato, errore, esegui } = useAzione();
  const [q, setQ] = useState("panetone cioccolatto");
  const [res, setRes] = useState<any>(null);
  const cerca = (t = q) =>
    esegui(async () => {
      const j = await api("/api/tri/fuzzy", { testo: t });
      setRes(j);
      show(j.tri.sql, j.tri.ms);
    });
  return (
    <>
      <h2>Il Grinch sbaglia a scrivere</h2>
      <div className="cerca">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && cerca()} />
        <Go occupato={occupato} onClick={() => cerca()}>Cerca</Go>
      </div>
      <Chips
        items={["panetone cioccolatto", "ciaspolle", "lumen x20o", "cufie aurora", "zaino ventlato", "cafe espreso"]}
        onPick={(t) => {
          setQ(t);
          cerca(t);
        }}
      />
      {errore ? <Errore e={errore} /> : null}
      {res && (
        <div className="tre">
          <Col titolo="LIKE" sub="'%…%'" righe={res.like.righe} extra={() => ""} />
          <Col titolo="Lessicale" sub={res.ft.motore} righe={res.ft.righe} extra={(r) => `rank ${r.Rank}`} />
          <Col titolo="Trigrammi + Jaro-Winkler" sub="candidati + ranking" righe={res.tri.righe} extra={(r) => `cop. ${fmt(r.Copertura * 100, 0)}% · JW ${fmt(r.JaroWinkler, 0)}`} vince />
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ 4. FORSE CERCAVI
function TabCor() {
  const show = useShowSql();
  const { occupato, errore, esegui } = useAzione();
  const [q, setQ] = useState("zaino ventlato per escursoni estive");
  const [res, setRes] = useState<any>(null);
  const cerca = (t = q) =>
    esegui(async () => {
      const j = await api("/api/tri/correggi", { testo: t });
      setRes(j);
      show(j.sql, j.ms);
    });
  const lista = (rr: Row[]) => (
    <ol>
      {rr.length ? (
        rr.map((r, i) => (
          <li key={i}>
            {r.Nome} <span className="r">rank {r.Rank}</span>
          </li>
        ))
      ) : (
        <li>nessun risultato</li>
      )}
    </ol>
  );
  return (
    <>
      <h2>“Forse cercavi…”: correggere prima di cercare</h2>
      <div className="cerca">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && cerca()} />
        <Go occupato={occupato} onClick={() => cerca()}>Correggi e cerca</Go>
      </div>
      <Chips
        items={["zaino ventlato per escursoni estive", "regalo per chi ama il treking ma odia il fredo", "cufie per lavorare in open spase", "macchina espreso per il colega"]}
        onPick={(t) => {
          setQ(t);
          cerca(t);
        }}
      />
      {errore ? <Errore e={errore} /> : null}
      {res && (
        <>
          <div className="parole">
            {res.parole.map((p: Row) =>
              p.Parola !== p.Correzione ? (
                <span key={p.Pos} className="fix">
                  <s>{p.Parola}</s>
                  <b>{p.Correzione}</b>
                </span>
              ) : (
                <span key={p.Pos}>{p.Parola}</span>
              ),
            )}
          </div>
          <div className="corretta">
            Forse cercavi: <b>{res.corretta}</b>
          </div>
          <div className="duello">
            <div className="lato">
              <h3>{res.motore} sul testo originale</h3>
              {lista(res.prima)}
            </div>
            <div className="lato vince">
              <h3>{res.motore} sul testo corretto</h3>
              {lista(res.dopo)}
            </div>
          </div>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ 5. MANUTENZIONE
function TabMan({ attivo, cercaSku }: { attivo: boolean; cercaSku: (q: string) => void }) {
  const show = useShowSql();
  const { errore, esegui } = useAzione();
  const [res, setRes] = useState<any>(null);
  const [eventi, setEventi] = useState<[string, string, string?][]>([]);
  const aggiorna = useCallback(
    () =>
      esegui(async () => {
        const j = await api("/api/tri/manutenzione");
        setRes(j);
        show(j.sql, j.ms);
      }),
    [esegui, show],
  );
  useEffect(() => {
    if (attivo) aggiorna();
  }, [attivo, aggiorna]);
  const max = Math.max(...(res?.spazio ?? []).map((s: Row) => Number(s.MB)), 1);
  const base = res?.spazio.find((s: Row) => s.Oggetto === "Articoli");
  const idx = res?.spazio.find((s: Row) => s.Oggetto === "ArticoliTrigrammi");
  return (
    <>
      <h2>Nessun pasto è gratis: spazio e manutenzione</h2>
      <div className="cerca">
        <button
          className="sec"
          onClick={() =>
            esegui(async () => {
              const j = await api("/api/tri/manutenzione/inserisci", {});
              show(j.sql, j.ms);
              setEventi((e) => [["inserito", `${j.sku} → ${j.trigrammi} trigrammi`, "rosso"], ...e]);
            })
          }
        >
          + Inserisci uno SKU “GRINCH”
        </button>
        <button className="sec" onClick={() => cercaSku("GRINCH")}>Cercalo con i trigrammi</button>
        <button
          className="sec"
          onClick={() =>
            esegui(async () => {
              const j = await api("/api/tri/manutenzione/pulisci", {});
              show(j.sql, j.ms);
              setEventi((e) => [["rimossi", String(j.rimossi)], ...e]);
              await aggiorna();
            })
          }
        >
          Rimuovi gli SKU “GRINCH”
        </button>
        <button className="sec" onClick={aggiorna}>Aggiorna</button>
      </div>
      {errore ? <Errore e={errore} /> : null}
      <div className="metriche">
        <Met
          items={[
            ...eventi.slice(0, 3),
            base ? ["Articoli", `${fmt(base.Righe, 0)} righe · ${fmt(base.MB, 1)} MB`] : null,
            idx ? ["ArticoliTrigrammi", `${fmt(idx.Righe, 0)} righe · ${fmt(idx.MB, 1)} MB`, "rosso"] : null,
            base && idx ? ["righe per SKU", fmt(idx.Righe / Math.max(base.Righe, 1), 1)] : null,
          ]}
        />
      </div>
      {res && (
        <div className="griglia2">
          <div className="box">
            <h3>Spazio occupato</h3>
            <table className="tab-modelli spazio">
              <tbody>
                <tr>
                  <th>Oggetto</th>
                  <th>Righe</th>
                  <th>MB</th>
                  <th style={{ width: "35%" }} />
                </tr>
                {res.spazio.map((s: Row) => (
                  <tr key={s.Oggetto}>
                    <td>{s.Oggetto}</td>
                    <td>{fmt(s.Righe, 0)}</td>
                    <td className="mb">{fmt(s.MB, 1)}</td>
                    <td>
                      <div className="bar" style={{ width: `${(100 * Number(s.MB)) / max}%` }} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="box">
            <h3>Selettività dei trigrammi</h3>
            <p className="hint">Più comuni (inutili da soli)</p>
            <Tg items={res.comuni.map((t: Row) => ({ t: `${t.Trigramma} · ${fmt(t.Righe, 0)}` }))} />
            <p className="hint">Più rari (ottimi punti di partenza)</p>
            <Tg items={res.rari.map((t: Row) => ({ t: `${t.Trigramma} · ${fmt(t.Righe, 0)}`, cls: "in" }))} />
          </div>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ pagina
export default function Trigrammi() {
  const [tab, setTab] = useState<TabId>("ana");
  const [cercaSku, setCercaSku] = useState<{ q: string; n: number } | null>(null);
  useScorciatoie(TABS.length, useCallback((i: number) => setTab(TABS[i].id), []));
  const [img, testo] = BIT[tab];
  return (
    <SqlProvider>
      {(pannelloSql) => (
        <>
          <Neve />
          <header className="top">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/img/bit-stupito.svg" alt="" className="top-bit" />
            <div className="top-title">
              <h1>
                GrinchShop <span>· serie 2: trigrammi e fuzzy search</span>
              </h1>
              <p>LIKE &apos;%…%&apos; veloci, errori di battitura, “forse cercavi…” · tutto in T-SQL</p>
            </div>
            <div className="top-ctrl">
              <Link className="serie" href="/">
                ← Serie 1: ricerca vettoriale
              </Link>
            </div>
          </header>
          <nav className="tabs">
            {TABS.map((t, i) => (
              <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>
                <b>{i + 1}</b> {t.label}
              </button>
            ))}
          </nav>
          <main>
            <Bit img={img} testo={testo} />
            <section className="stage">
              <div className={`tab ${tab === "ana" ? "on" : ""}`}><TabAna /></div>
              <div className={`tab ${tab === "sku" ? "on" : ""}`}><TabSku cercaEsterna={cercaSku} /></div>
              <div className={`tab ${tab === "fuz" ? "on" : ""}`}><TabFuz /></div>
              <div className={`tab ${tab === "cor" ? "on" : ""}`}><TabCor /></div>
              <div className={`tab ${tab === "man" ? "on" : ""}`}>
                <TabMan
                  attivo={tab === "man"}
                  cercaSku={(q) => {
                    setTab("sku");
                    setCercaSku({ q, n: Date.now() });
                  }}
                />
              </div>
              {pannelloSql}
            </section>
          </main>
        </>
      )}
    </SqlProvider>
  );
}
