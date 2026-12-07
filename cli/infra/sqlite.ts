import { Database } from "bun:sqlite";
import { errorMessage } from "../../domain/errors/index.ts";
import { tryDbError } from "../../domain/errors/tries.ts";

export const sqlite = { query };

function query(file: string, sql: string): unknown[] {
  const db = openReadOnly(file);
  try {
    return db.query(sql).all();
  } catch (e) {
    throw tryDbError(errorMessage(e));
  } finally {
    db.close();
  }
}

function openReadOnly(file: string): Database {
  try {
    return new Database(file, { readonly: true });
  } catch (e) {
    throw tryDbError(errorMessage(e));
  }
}
