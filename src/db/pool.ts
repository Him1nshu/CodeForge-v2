import pg from "pg";
import type { Pool as PgPool, PoolClient } from "pg";

const { Pool } = pg;

export function createPool(connectionString = process.env.DATABASE_URL ?? "postgres://codeforge:codeforge@localhost:5432/codeforge"): PgPool {
  return new Pool({ connectionString, max: Number(process.env.DB_POOL_MAX ?? 10) });
}

export async function inTransaction<T>(pool: PgPool, action: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await action(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
