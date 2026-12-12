/**
 * Un solo route handler per tutte le API: /api/<percorso> -> funzione in lib/api.
 * Gli errori del database tornano come { errore, dettaglio, sql } così la UI
 * mostra anche il T-SQL che ha fallito.
 */
import { NextRequest } from "next/server";
import { DbError } from "@/lib/db";
import { HttpError } from "@/lib/http";
import * as tri from "@/lib/api/trigrammi";
import * as vet from "@/lib/api/vettori";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Handler = (body: Record<string, any>) => Promise<unknown>;

const ROUTES: Record<string, Handler> = {
  // serie 1 - vettori
  "GET stato": () => vet.stato(),
  "GET categorie": () => vet.categorie(),
  "GET diagnostica": () => vet.diagnostica(),
  "POST config/applica": () => vet.applicaConfigurazione(),
  "POST embeddings/genera": vet.genera,
  "POST indice/ricostruisci": vet.ricostruisci,
  "POST cerca/like": vet.cercaLike,
  "POST cerca/semantica": vet.cercaSemantica,
  "POST cerca/confronta": vet.confronta,
  "POST cerca/fulltext": vet.cercaFulltext,
  "POST cerca/ibrida": vet.cercaIbrida,
  "POST playground": vet.playground,
  "POST letterina": vet.letterina,
  // serie 2 - trigrammi
  "POST tri/anatomia": tri.anatomia,
  "POST tri/sku": tri.sku,
  "POST tri/fuzzy": tri.fuzzy,
  "POST tri/correggi": tri.correggi,
  "GET tri/manutenzione": () => tri.manutenzione(),
  "POST tri/manutenzione/inserisci": () => tri.inserisci(),
  "POST tri/manutenzione/pulisci": () => tri.pulisci(),
};

async function handle(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }, method: "GET" | "POST") {
  const { path } = await ctx.params;
  const key = `${method} ${path.join("/")}`;
  const handler = ROUTES[key];
  if (!handler) return Response.json({ errore: `API sconosciuta: ${key}` }, { status: 404 });
  const body =
    method === "POST"
      ? await req.json().catch(() => ({}))
      : Object.fromEntries(req.nextUrl.searchParams.entries());
  try {
    return Response.json(await handler(body ?? {}));
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ errore: e.message }, { status: e.status });
    if (e instanceof DbError)
      return Response.json({ errore: e.short, dettaglio: e.message, sql: e.displaySql }, { status: 500 });
    const msg = e instanceof Error ? e.message : String(e);
    return Response.json({ errore: msg, dettaglio: "Il database è raggiungibile? Controlla .env e ./scripts/check.sh" }, { status: 500 });
  }
}

export const GET = (req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) => handle(req, ctx, "GET");
export const POST = (req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) => handle(req, ctx, "POST");
