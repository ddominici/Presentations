/** Variabili d'ambiente: legge il .env alla radice del kit (lo stesso di docker compose). */
import path from "node:path";
import dotenv from "dotenv";

let caricato = false;

function carica() {
  if (caricato) return;
  caricato = true;
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local"), quiet: true });
  dotenv.config({ path: path.resolve(process.cwd(), "../.env"), quiet: true });
}

export function env(key: string, fallback = ""): string {
  carica();
  const v = process.env[key];
  return v === undefined || v === "" ? fallback : v;
}

/** Cartella radice del kit (contiene certs/, sql/, .env) */
export const kitRoot = () => path.resolve(process.cwd(), "..");
