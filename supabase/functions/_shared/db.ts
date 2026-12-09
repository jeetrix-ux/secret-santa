// Minimal DB interface so the API logic runs on postgres.js in the Edge
// Function and on PGlite in tests and in the browser's local mode.

export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  tx<R>(fn: (t: Db) => Promise<R>): Promise<R>;
}
