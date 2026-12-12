"use client";
/** SERIE 1 - GrinchShop: vector search, ricerca lessicale e hybrid search. */
import Link from "next/link";
import { ReactNode, useCallback, useEffect, useState } from "react";
import { api, Bit, Chips, Errore, euro, fmt, Go, Met, Neve, Row, SqlProvider, useAzione, useScorciatoie, useShowSql } from "./shared";

const TABS = [
  { id: "like", n: "1", label: "La LIKE del Grinch" },
  { id: "emb", n: "2", label: "Embeddings" },
  { id: "sem", n: "3", label: "Ricerca semantica" },
  { id: "ft", n: "4", label: "Full-text / BM25" },
  { id: "ibr", n: "5", label: "Hybrid search" },
  { id: "cmp", n: "6", label: "Modelli a confronto" },
  { id: "let", n: "7", label: "Letterina" },
  { id: "cofano", n: "⚙", label: "Sotto il cofano" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const BIT: Record<TabId, [string, string]> = {
  like: ["bit-furbo", "Cerca pure con la <b>LIKE</b>… io intanto mi porto via i regali giusti. Chi odia il freddo si ritroverà sotto l'albero un piumino da -20 ❄"],
  emb: ["bit-indica", "Un <b>embedding</b> è una lista di numeri. Testi simili = vettori vicini. Anche in lingue diverse, accidenti!"],
  sem: ["bit-stupito", "Ehi! Ha capito che <b>“odia il freddo”</b> vuol dire sole, Canarie e sandali… senza la parola giusta!"],
  ft: ["bit-indica", "La ricerca <b>lessicale</b> (Full-Text, o BM25 in T-SQL dove il Full-Text non c'è) è imbattibile su codici e nomi esatti: Lumen X200, Ventoux 28…"],
  ibr: ["bit-stupito", "<b>Hybrid search</b>: parole esatte + significato, fusi con RRF. Non mi resta niente da rubare."],
  cmp: ["bit-indica", "Cloud o portatile? <b>OpenAI</b> contro <b>Qwen3</b> e <b>EmbeddingGemma</b> in locale su un M3."],
  let: ["bit-felice", "La letterina viene spezzata con <b>AI_GENERATE_CHUNKS</b> e ogni desiderio trova il suo regalo. Va bene, mi arrendo: buon Natale!"],
  cofano: ["bit-furbo", "Qui si vede tutto: <b>EXTERNAL MODEL</b>, tabelle di embedding, indici <b>DiskANN</b>. Nessun dato esce dal database."],
};

// ------------------------------------------------------------------ caldo / freddo (solo spettacolo)
const FREDDO = /(freddo|neve|inverno|invernal|ghiacci|lapponia|sci |scialp|polar|artico|gelid|-20|sottozero)/i;
const CALDO = /(caldo|sole|estat|mite|canarie|deserto|mediterraneo|tramonto|mare)/i;
export function clima(r: Row): string {
  const t = `${r.Nome} ${r.Descrizione ?? ""} ${r.Tag ?? ""}`;
  if (/outdoor|viaggi|sport/i.test(r.Categoria || "") || /trekking|escursion|cammin|hiking|sentier/i.test(t)) {
    if (FREDDO.test(t)) return "freddo";
    if (CALDO.test(t)) return "caldo";
  }
  return "";
}

function Card({ r, i, extra }: { r: Row; i: number; extra?: ReactNode }) {
  return (
    <div className={`card ${clima(r)}`} style={{ animationDelay: `${i * 35}ms` }}>
      <div className="pos">{i + 1}</div>
      <div className="cat">{r.Categoria}</div>
      <h4>{r.Nome}</h4>
      <div className="prezzo">{euro(r.Prezzo)}</div>
      <p>{r.Descrizione}</p>
      <div className="score">{extra}</div>
    </div>
  );
}

function Lista({ titolo, sub, righe, extra, vince }: { titolo: string; sub: string; righe: Row[]; extra: (r: Row) => string; vince?: boolean }) {
  return (
    <div className={`col ${vince ? "vince" : ""}`}>
      <h3>
        {titolo}
        <small>{sub}</small>
      </h3>
      <ol>
        {righe.length ? (
          righe.map((r) => (
            <li key={r.ProdottoId} className={clima(r)}>
              {r.Nome} <span className="r">{extra(r)}</span>
            </li>
          ))
        ) : (
          <li>—</li>
        )}
      </ol>
    </div>
  );
}

// ------------------------------------------------------------------ 1. LIKE
function TabLike() {
  const show = useShowSql();
  const { occupato, errore, esegui } = useAzione();
  const [q, setQ] = useState("trekking");
  const [mod, setMod] = useState("frase");
  const [res, setRes] = useState<{ righe: Row[]; ms: number } | null>(null);
  const cerca = (t = q, m = mod) =>
    esegui(async () => {
      const j = await api("/api/cerca/like", { testo: t, modalita: m });
      setRes({ righe: j.sets[0] ?? [], ms: j.ms_totali });
      show(j.sql, j.ms_totali);
    });
  const fredde = res?.righe.filter((r) => clima(r) === "freddo").length ?? 0;
  return (
    <>
      <h2>
        Il catalogo e la classica <code>LIKE &apos;%…%&apos;</code>
      </h2>
      <div className="cerca">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && cerca()} />
        <select value={mod} onChange={(e) => setMod(e.target.value)}>
          <option value="frase">LIKE sulla frase intera</option>
          <option value="parole">LIKE parola per parola (OR)</option>
        </select>
        <Go occupato={occupato} onClick={() => cerca()}>Cerca</Go>
      </div>
      <Chips
        items={["trekking", "regalo per chi ama il trekking ma odia il freddo", "caffè", "nonno tecnologia"]}
        onPick={(t) => {
          setQ(t);
          cerca(t);
        }}
      />
      {errore ? <Errore e={errore} /> : null}
      {res && (
        <>
          <div className="metriche">
            <Met items={[["risultati", res.righe.length, res.righe.length ? "" : "rosso"], ["tempo", fmt(res.ms) + " ms"], fredde ? ["❄ prodotti invernali", fredde, "rosso"] : null]} />
          </div>
          <div className="risultati">
            {res.righe.length ? (
              res.righe.map((r, i) => <Card key={r.ProdottoId} r={r} i={i} extra={r.Corrispondenze != null ? <span>parole trovate: {r.Corrispondenze}</span> : null} />)
            ) : (
              <div className="vuoto">0 risultati. Natale rubato. 🎁❌</div>
            )}
          </div>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ 2. EMBEDDINGS
function Barre({ csv }: { csv: string }) {
  const v = (csv || "").split(",").map(Number);
  const max = Math.max(...v.map(Math.abs)) || 1;
  return (
    <div className="barre">
      {v.map((x, i) => {
        const a = Math.abs(x) / max;
        const c = x >= 0 ? `rgba(214,41,58,${0.25 + 0.75 * a})` : `rgba(27,90,69,${0.25 + 0.75 * a})`;
        return <i key={i} title={String(x)} style={{ height: 8 + 38 * a, background: c }} />;
      })}
    </div>
  );
}

function TabEmb({ modello }: { modello: string }) {
  const show = useShowSql();
  const { occupato, errore, esegui } = useAzione();
  const [testi, setTesti] = useState(["scarpe da montagna", "scarponi da escursione", "hiking boots", "panettone al cioccolato"]);
  const [comeQuery, setComeQuery] = useState(true);
  const [res, setRes] = useState<any>(null);
  const genera = () =>
    esegui(async () => {
      const j = await api("/api/playground", { testi: testi.filter(Boolean), modello, come_query: comeQuery });
      setRes(j);
      show(j.sql, j.ms_totali);
    });
  let matrice = null;
  if (res) {
    const ids: number[] = res.vettori.map((v: Row) => v.Id);
    const nome = (id: number) => res.vettori.find((v: Row) => v.Id === id)?.Testo ?? id;
    const d: Record<string, number> = {};
    res.distanze.forEach((x: Row) => (d[`${x.IdA}-${x.IdB}`] = x.Distanza));
    const all = res.distanze.filter((x: Row) => x.IdA !== x.IdB).map((x: Row) => x.Distanza);
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    const cell = (v: number) => {
      const t = hi > lo ? (v - lo) / (hi - lo) : 0;
      return { background: `rgba(${Math.round(27 + 187 * t)},${Math.round(90 - 49 * t)},${Math.round(69 - 11 * t)},${t > 0.5 ? 0.85 : 0.55})`, color: "#fff" };
    };
    matrice = (
      <table className="matrice">
        <tbody>
          <tr>
            <th>distanza coseno</th>
            {ids.map((i) => <th key={i}>{nome(i)}</th>)}
          </tr>
          {ids.map((a) => (
            <tr key={a}>
              <th>{nome(a)}</th>
              {ids.map((b) => (a === b ? <td key={b}>–</td> : <td key={b} style={cell(d[`${a}-${b}`])}>{fmt(d[`${a}-${b}`], 3)}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return (
    <>
      <h2>Che cos&apos;è un embedding? Chiediamolo al database</h2>
      <p className="hint">
        Ogni riga diventa un vettore generato da <code>AI_GENERATE_EMBEDDINGS</code>. Poi confrontiamo tutto con <code>VECTOR_DISTANCE</code>.
      </p>
      <div className="testi">
        {testi.map((t, i) => (
          <input key={i} value={t} placeholder="altro testo" onChange={(e) => setTesti(testi.map((x, j) => (j === i ? e.target.value : x)))} />
        ))}
      </div>
      <div className="cerca">
        <label className="chk">
          <input type="checkbox" checked={comeQuery} onChange={(e) => setComeQuery(e.target.checked)} /> applica il prefisso &quot;query&quot; del modello
        </label>
        <button className="sec" onClick={() => testi.length < 6 && setTesti([...testi, ""])}>+ testo</button>
        <Go occupato={occupato} onClick={genera}>Genera embeddings</Go>
      </div>
      {errore ? <Errore e={errore} /> : null}
      {res && (
        <>
          <div className="metriche">
            <Met items={[["modello", res.modello], ["dimensioni", res.vettori[0]?.Dimensioni], ["embedding", fmt(res.tempi.ms_embedding) + " ms"]]} />
          </div>
          <div className="vettori">
            {res.vettori.map((v: Row) => (
              <div className="v" key={v.Id}>
                <h4>“{v.Testo}”</h4>
                <div className="meta">
                  vector({v.Dimensioni}) · norma {fmt(v.Norma, 4)} · primi 48 valori: [{String(v.Anteprima).split(",").slice(0, 6).join(",")}, …]
                </div>
                <Barre csv={v.Anteprima} />
              </div>
            ))}
          </div>
          {matrice}
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ 3. SEMANTICA
function TabSem({ modello, categorie }: { modello: string; categorie: string[] }) {
  const show = useShowSql();
  const { occupato, errore, esegui } = useAzione();
  const [q, setQ] = useState("un regalo per chi ama il trekking ma odia il freddo");
  const [k, setK] = useState(10);
  const [prezzo, setPrezzo] = useState("");
  const [cat, setCat] = useState("");
  const [ann, setAnn] = useState(false);
  const [res, setRes] = useState<any>(null);
  const cerca = (t = q) =>
    esegui(async () => {
      const j = await api("/api/cerca/semantica", { testo: t, modello, k, prezzo_max: Number(prezzo) || null, categoria: cat || null, ann });
      setRes({ ...j, ann });
      show(j.sql, j.ms_totali);
    });
  const fredde = res?.righe.filter((r: Row) => clima(r) === "freddo").length ?? 0;
  return (
    <>
      <h2>
        Ricerca semantica: si cerca il <em>significato</em>
      </h2>
      <div className="cerca">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && cerca()} />
        <Go occupato={occupato} onClick={() => cerca()}>Cerca</Go>
      </div>
      <div className="filtri">
        <label>
          Top <input type="number" value={k} min={1} max={50} onChange={(e) => setK(Number(e.target.value) || 10)} />
        </label>
        <label>
          Prezzo max € <input type="number" value={prezzo} placeholder="nessuno" onChange={(e) => setPrezzo(e.target.value)} />
        </label>
        <label>
          Categoria{" "}
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">tutte</option>
            {categorie.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="switch">
          <input type="checkbox" checked={ann} onChange={(e) => setAnn(e.target.checked)} />{" "}
          <span>
            ANN con indice DiskANN <small>(VECTOR_SEARCH)</small>
          </span>
        </label>
      </div>
      <Chips
        items={[
          "un regalo per chi ama il trekking ma odia il freddo",
          "qualcosa per un nonno che vuole provare la tecnologia senza impazzire",
          "regalo per il collega che beve troppi caffè",
          "per chi ha già tutto",
          "gift for someone who loves hiking in warm places",
        ]}
        onPick={(t) => {
          setQ(t);
          cerca(t);
        }}
      />
      {errore ? <Errore e={errore} /> : null}
      {res && (
        <>
          <div className="metriche">
            <Met
              items={[
                ["modello", res.modello],
                ["embedding domanda", fmt(res.tempi.ms_embedding) + " ms"],
                ["ricerca " + (res.ann ? "ANN" : "esatta"), fmt(res.tempi.ms_ricerca) + " ms"],
                ["❄ invernali", fredde, fredde ? "rosso" : ""],
              ]}
            />
            {res.nota && <span className="nota">{res.nota}</span>}
          </div>
          <div className="risultati">
            {res.righe.length ? (
              res.righe.map((r: Row, i: number) => (
                <Card key={r.ProdottoId} r={r} i={i} extra={<><span>distanza {fmt(r.Distanza, 4)}</span><span>similarità {fmt(1 - r.Distanza, 3)}</span></>} />
              ))
            ) : (
              <div className="vuoto">Nessun risultato (filtri troppo stretti?)</div>
            )}
          </div>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ 4. LESSICALE
function TabFt() {
  const show = useShowSql();
  const { occupato, errore, esegui } = useAzione();
  const [q, setQ] = useState("Lumen X200 per escursioni notturne");
  const [modo, setModo] = useState("freetext");
  const [res, setRes] = useState<any>(null);
  const cerca = (t = q, m = modo) =>
    esegui(async () => {
      const j = await api("/api/cerca/fulltext", { testo: t, modo: m });
      setRes({ righe: j.sets[0] ?? [], ms: j.ms_totali, motore: j.motore });
      show(j.sql, j.ms_totali);
    });
  return (
    <>
      <h2>Ricerca lessicale: Full-Text Search, oppure BM25 scritto in T-SQL</h2>
      <div className="cerca">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && cerca()} />
        <select value={modo} onChange={(e) => setModo(e.target.value)}>
          <option value="freetext">FREETEXTTABLE / BM25</option>
          <option value="contains">CONTAINSTABLE (solo Full-Text)</option>
        </select>
        <Go occupato={occupato} onClick={() => cerca()}>Cerca</Go>
      </div>
      <Chips
        items={[
          "Lumen X200 per escursioni notturne",
          "Ventoux 28",
          "Aurora ANC 700",
          "regalo per chi ama il trekking ma odia il freddo",
          { t: "trekking AND NOT (neve OR freddo OR inverno)", mod: "contains" },
        ]}
        onPick={(t, m) => {
          setQ(t);
          const mm = m ?? "freetext";
          setModo(mm);
          cerca(t, mm);
        }}
      />
      {errore ? <Errore e={errore} /> : null}
      {res && (
        <>
          <div className="metriche">
            <Met items={[["motore", res.motore], ["risultati", res.righe.length, res.righe.length ? "" : "rosso"], ["tempo", fmt(res.ms) + " ms"]]} />
          </div>
          <div className="risultati">
            {res.righe.length ? (
              res.righe.map((r: Row, i: number) => <Card key={r.ProdottoId} r={r} i={i} extra={<span>RANK {r.Rank}</span>} />)
            ) : (
              <div className="vuoto">Nessuna parola in comune: la ricerca lessicale non indovina il significato.</div>
            )}
          </div>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ 5. IBRIDA
function TabIbr({ modello }: { modello: string }) {
  const show = useShowSql();
  const { occupato, errore, esegui } = useAzione();
  const [q, setQ] = useState("Lumen X200 per escursioni notturne");
  const [wFt, setWFt] = useState(1);
  const [wVec, setWVec] = useState(1);
  const [rrfK, setRrfK] = useState(60);
  const [res, setRes] = useState<any>(null);
  const cerca = (t = q) =>
    esegui(async () => {
      const [ft, vec, ib] = await Promise.all([
        api("/api/cerca/fulltext", { testo: t, modo: "freetext" }),
        api("/api/cerca/semantica", { testo: t, modello, k: 10 }),
        api("/api/cerca/ibrida", { testo: t, modello, k: 10, w_ft: wFt, w_vec: wVec, rrf_k: rrfK }),
      ]);
      setRes({ ft, vec, ib });
      show(ib.sql, ib.ms_totali);
    });
  return (
    <>
      <h2>Hybrid search: lessicale + vettori, fusi con RRF</h2>
      <div className="cerca">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && cerca()} />
        <Go occupato={occupato} onClick={() => cerca()}>Cerca</Go>
      </div>
      <div className="filtri">
        <label>
          Peso lessicale <input type="range" min={0} max={3} step={0.25} value={wFt} onChange={(e) => setWFt(Number(e.target.value))} />
          <output>{wFt}</output>
        </label>
        <label>
          Peso vettoriale <input type="range" min={0} max={3} step={0.25} value={wVec} onChange={(e) => setWVec(Number(e.target.value))} />
          <output>{wVec}</output>
        </label>
        <label>
          k di RRF <input type="number" value={rrfK} min={1} max={500} onChange={(e) => setRrfK(Number(e.target.value) || 60)} />
        </label>
      </div>
      <Chips
        items={["Lumen X200 per escursioni notturne", "zaino Ventoux 28 per l'estate", "regalo per chi ama il trekking ma odia il freddo", "cuffie Aurora per lavorare in open space"]}
        onPick={(t) => {
          setQ(t);
          cerca(t);
        }}
      />
      {errore ? <Errore e={errore} /> : null}
      {res && (
        <>
          <div className="metriche">
            <Met items={[["modello", res.ib.modello], ["lessicale", res.ib.motore], ["embedding", fmt(res.ib.tempi.ms_embedding) + " ms"], ["lessicale + vettori + RRF", fmt(res.ib.tempi.ms_ricerca) + " ms"]]} />
          </div>
          <div className="tre">
            <Lista titolo="Lessicale" sub={res.ft.motore} righe={(res.ft.sets[0] ?? []).slice(0, 10)} extra={(r) => `rank ${r.Rank}`} />
            <Lista titolo="Vettoriale" sub="VECTOR_DISTANCE" righe={res.vec.righe} extra={(r) => `d ${fmt(r.Distanza, 3)}`} />
            <Lista
              titolo="Ibrida (RRF)"
              sub="una sola query"
              righe={res.ib.righe}
              extra={(r) => `lex#${r.RankFullText ?? "–"} · vec#${r.RankVettoriale ?? "–"} · ${fmt(r.PunteggioRRF * 1000, 2)}‰`}
              vince
            />
          </div>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ 6. CONFRONTO
function TabCmp() {
  const show = useShowSql();
  const { occupato, errore, esegui } = useAzione();
  const [q, setQ] = useState("un regalo per chi ama il trekking ma odia il freddo");
  const [res, setRes] = useState<Row[] | null>(null);
  const cerca = (t = q) =>
    esegui(async () => {
      setRes(null);
      const j: Row[] = await api("/api/cerca/confronta", { testo: t, k: 8 });
      setRes(j);
      const last = j.find((m) => m.sql);
      if (last) show(last.sql);
    });
  return (
    <>
      <h2>Stessa domanda, tre modelli: cloud vs locale</h2>
      <div className="cerca">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && cerca()} />
        <Go occupato={occupato} onClick={() => cerca()}>Confronta</Go>
      </div>
      <Chips
        items={["un regalo per chi ama il trekking ma odia il freddo", "qualcosa di caldo per chi soffre il freddo in casa", "regalo per il collega che beve troppi caffè", "gift for a coffee addict"]}
        onPick={(t) => {
          setQ(t);
          cerca(t);
        }}
      />
      {errore ? <Errore e={errore} /> : null}
      {occupato && !res && <div className="vuoto">I tre modelli stanno pensando…</div>}
      {res && (
        <div className="tre">
          {res.map((m) =>
            m.errore ? (
              <div className="col" key={m.chiave}>
                <h3>{m.modello}</h3>
                <div className="errore">{m.errore}</div>
              </div>
            ) : (
              <Lista key={m.chiave} titolo={m.modello} sub={`${fmt(m.tempi.ms_embedding)} + ${fmt(m.tempi.ms_ricerca)} ms`} righe={m.righe} extra={(r) => `d ${fmt(r.Distanza, 3)}`} />
            ),
          )}
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ 7. LETTERINA
const LETTERINA =
  "Caro Babbo Natale, quest'anno papà dice che vuole camminare di più, ma solo dove c'è il sole perché il freddo proprio non lo sopporta. La mamma beve sei caffè al giorno e poi la notte non dorme. Il nonno vorrebbe vedere le foto dei nipoti ma con il telefono si arrabbia sempre. Io vorrei imparare a programmare un robot. Grazie, Sofia.";

function TabLet({ modello }: { modello: string }) {
  const show = useShowSql();
  const { occupato, errore, esegui } = useAzione();
  const [testo, setTesto] = useState(LETTERINA);
  const [size, setSize] = useState(120);
  const [ov, setOv] = useState(10);
  const [res, setRes] = useState<any>(null);
  const leggi = () =>
    esegui(async () => {
      const j = await api("/api/letterina", { testo, modello, chunk_size: size, overlap: ov });
      setRes(j);
      show(j.sql, j.ms_totali);
    });
  const gruppi: Record<string, { chunk: string; regali: Row[] }> = {};
  (res?.righe ?? []).forEach((r: Row) => ((gruppi[r.chunk_order] ||= { chunk: r.chunk, regali: [] }).regali.push(r)));
  return (
    <>
      <h2>
        La letterina a Babbo Natale: <code>AI_GENERATE_CHUNKS</code>
      </h2>
      <textarea rows={5} value={testo} onChange={(e) => setTesto(e.target.value)} />
      <div className="filtri">
        <label>
          Chunk (caratteri) <input type="number" value={size} min={30} max={2000} onChange={(e) => setSize(Number(e.target.value) || 120)} />
        </label>
        <label>
          Overlap % <input type="number" value={ov} min={0} max={50} onChange={(e) => setOv(Number(e.target.value) || 0)} />
        </label>
        <Go occupato={occupato} onClick={leggi}>Leggi la letterina</Go>
      </div>
      {errore ? <Errore e={errore} /> : null}
      {res && (
        <>
          <div className="metriche">
            <Met items={[["chunk", Object.keys(gruppi).length], ["chunk + embeddings", fmt(res.tempi.ms_embedding) + " ms"], ["ricerca", fmt(res.tempi.ms_ricerca) + " ms"]]} />
          </div>
          {Object.entries(gruppi).map(([n, c]) => (
            <div className="chunk" key={n}>
              <blockquote>
                #{n} · “{c.chunk}”
              </blockquote>
              <ul>
                {c.regali.map((r) => (
                  <li key={r.ProdottoId}>
                    <b>{r.Nome}</b> · {euro(r.Prezzo)} <span className="r">d {fmt(r.Distanza, 3)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ COFANO
function TabCofano({ stato, ricarica }: { stato: any; ricarica: () => Promise<void> }) {
  const show = useShowSql();
  const [log, setLog] = useState("");
  const scrivi = (s: string) => setLog((l) => l + s + "\n");
  const prova = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e: any) {
      scrivi("✘ " + e.message + (e.dettaglio ? "\n" + e.dettaglio : ""));
    }
    await ricarica();
  };
  const genera = (chiave: string) =>
    prova(async () => {
      scrivi(`▶ genero embeddings per ${chiave} (prima rimuovo il vector index)…`);
      let primo = true;
      let r: any;
      do {
        r = await api("/api/embeddings/genera", { modello: chiave, batch: 20, primo });
        primo = false;
        scrivi(`  +${r.Generati} · mancanti ${r.Mancanti}/${r.Totale} · ${fmt(r.ms)} ms`);
        show(r.sql, r.ms);
        await ricarica();
      } while (r.Mancanti > 0 && r.Generati > 0);
      scrivi("▶ ricreo il vector index DiskANN…");
      const i = await api("/api/indice/ricostruisci", { modello: chiave });
      scrivi(`  ✔ indice creato in ${fmt(i.ms)} ms`);
      show(i.sql, i.ms);
    });
  const indice = (chiave: string) =>
    prova(async () => {
      const i = await api("/api/indice/ricostruisci", { modello: chiave });
      scrivi(`✔ indice ${chiave} ricreato in ${fmt(i.ms)} ms`);
      show(i.sql, i.ms);
    });
  const sv = stato?.server ?? {};
  return (
    <>
      <h2>Sotto il cofano</h2>
      <div className="griglia2">
        <div className="box">
          <h3>Server</h3>
          <dl>
            {Object.entries(sv).map(([k, v]) => (
              <div key={k} style={{ display: "contents" }}>
                <dt>{k}</dt>
                <dd>{String(v)}</dd>
              </div>
            ))}
            <dt>OpenAI key</dt>
            <dd>{stato?.openai_key ? "presente" : "assente"}</dd>
          </dl>
          <button
            className="sec"
            onClick={() =>
              prova(async () => {
                const j = await api("/api/config/applica", {});
                show(j.sql);
                scrivi("✔ EXTERNAL MODEL ricreati da .env");
              })
            }
          >
            Applica configurazione da .env (EXTERNAL MODEL)
          </button>
          <button className="sec" onClick={() => prova(async () => scrivi(JSON.stringify(await api("/api/diagnostica"), null, 2)))}>
            Diagnostica Ollama / proxy HTTPS / OpenAI
          </button>
        </div>
        <div className="box">
          <h3>Modelli registrati</h3>
          <table className="tab-modelli">
            <tbody>
              <tr>
                <th>Modello</th>
                <th>EXTERNAL MODEL</th>
                <th>Embeddings</th>
                <th>Vector index</th>
                <th />
              </tr>
              {(stato?.modelli ?? []).map((m: Row) => (
                <tr key={m.Chiave}>
                  <td>
                    <b>{m.Etichetta}</b>
                    <br />
                    <small>{m.Note}</small>
                  </td>
                  <td className={m.ExternalModelPresente ? "ok" : "no"}>{m.ModelloEsterno}</td>
                  <td>
                    {m.Embeddings} / {sv.Prodotti}
                    <progress max={sv.Prodotti} value={m.Embeddings} />
                  </td>
                  <td className={m.IndiceVettoriale ? "ok" : "no"}>{m.IndiceVettoriale ? "DiskANN ✔" : "assente"}</td>
                  <td>
                    <button className="sec" onClick={() => genera(m.Chiave)}>(ri)genera</button>
                    <button className="sec" onClick={() => indice(m.Chiave)}>indice</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {log && <pre className="log">{log}</pre>}
    </>
  );
}

// ------------------------------------------------------------------ pagina
export default function GrinchShop() {
  const [tab, setTab] = useState<TabId>("like");
  const [stato, setStato] = useState<any>(null);
  const [erroreStato, setErroreStato] = useState<string | null>(null);
  const [modello, setModello] = useState("");
  const [categorie, setCategorie] = useState<string[]>([]);

  const ricarica = useCallback(async () => {
    try {
      const s = await api("/api/stato");
      setStato(s);
      setErroreStato(null);
      setModello((cur) => {
        const pronti = s.modelli.filter((m: Row) => m.Embeddings);
        const voluto = cur || s.default;
        return pronti.some((m: Row) => m.Chiave === voluto) ? voluto : pronti[0]?.Chiave ?? voluto;
      });
    } catch (e: any) {
      setErroreStato(e.message);
    }
  }, []);

  useEffect(() => {
    ricarica();
    api<string[]>("/api/categorie").then(setCategorie).catch(() => {});
  }, [ricarica]);
  useScorciatoie(TABS.length, useCallback((i: number) => setTab(TABS[i].id), []));
  useEffect(() => {
    if (tab === "cofano") ricarica();
  }, [tab, ricarica]);

  const sv = stato?.server;
  const [img, testo] = BIT[tab];
  return (
    <SqlProvider>
      {(pannelloSql) => (
        <>
          <Neve />
          <header className="top">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/img/bit-furbo.svg" alt="" className="top-bit" />
            <div className="top-title">
              <h1>
                GrinchShop <span>· catalogo regali</span>
              </h1>
              <p>Vector search &amp; hybrid search, tutto dentro il database · SQL Server 2025 / Azure SQL Database</p>
            </div>
            <div className="top-ctrl">
              <label>
                Modello di embedding
                <select id="modello" value={modello} onChange={(e) => setModello(e.target.value)}>
                  {(stato?.modelli ?? []).map((m: Row) => (
                    <option key={m.Chiave} value={m.Chiave} disabled={!m.Embeddings}>
                      {m.Etichetta}
                      {m.Embeddings ? "" : " — da generare"}
                    </option>
                  ))}
                </select>
              </label>
              <span className={`pill ${erroreStato ? "ko" : sv ? "ok" : ""}`}>
                {erroreStato ? "database non raggiungibile" : sv ? `${sv.Motore} ${sv.Versione} · lessicale: ${sv.Lessicale}` : "connessione…"}
              </span>
              <Link className="serie" href="/trigrammi">
                Serie 2: trigrammi →
              </Link>
            </div>
          </header>
          <nav className="tabs">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>
                <b>{t.n}</b> {t.label}
              </button>
            ))}
          </nav>
          <main>
            <Bit img={img} testo={testo} />
            <section className="stage">
              {erroreStato && <div className="errore">✘ {erroreStato}{"\n\n"}Il database è avviato? Esegui ./scripts/check.sh</div>}
              {/* i tab restano montati: lo stato di ogni demo si conserva cambiando tab */}
              <div className={`tab ${tab === "like" ? "on" : ""}`}><TabLike /></div>
              <div className={`tab ${tab === "emb" ? "on" : ""}`}><TabEmb modello={modello} /></div>
              <div className={`tab ${tab === "sem" ? "on" : ""}`}><TabSem modello={modello} categorie={categorie} /></div>
              <div className={`tab ${tab === "ft" ? "on" : ""}`}><TabFt /></div>
              <div className={`tab ${tab === "ibr" ? "on" : ""}`}><TabIbr modello={modello} /></div>
              <div className={`tab ${tab === "cmp" ? "on" : ""}`}><TabCmp /></div>
              <div className={`tab ${tab === "let" ? "on" : ""}`}><TabLet modello={modello} /></div>
              <div className={`tab ${tab === "cofano" ? "on" : ""}`}><TabCofano stato={stato} ricarica={ricarica} /></div>
              {pannelloSql}
            </section>
          </main>
        </>
      )}
    </SqlProvider>
  );
}
