/** Errori "di dominio" per le API: diventano risposte JSON con lo status indicato. */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const str = (v: unknown, nome: string, max = 4000): string => {
  const s = typeof v === "string" ? v : "";
  if (!s.trim()) throw new HttpError(400, `Campo "${nome}" obbligatorio`);
  if (s.length > max) throw new HttpError(400, `Campo "${nome}" troppo lungo (max ${max})`);
  return s;
};

export const int = (v: unknown, def: number, min: number, max: number): number => {
  const n = v === undefined || v === null || v === "" ? def : Math.trunc(Number(v));
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `Valore fuori intervallo (${min}-${max})`);
  return n;
};

export const num = (v: unknown, def: number, min: number, max: number): number => {
  const n = v === undefined || v === null || v === "" ? def : Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `Valore fuori intervallo (${min}-${max})`);
  return n;
};
