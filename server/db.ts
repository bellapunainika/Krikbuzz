import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

const url = process.env.DATABASE_URL;
const client = url ? new pg.Pool({ connectionString: url }) : new PGlite(process.env.DATA_DIR ?? './data');

export async function query<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await (client as PGlite).query(sql, params as any[])).rows as T[];
}
export async function migrate() {
  await query(`CREATE TABLE IF NOT EXISTS users(id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL, hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'fan')`);
  await query(`CREATE TABLE IF NOT EXISTS balls(match_id TEXT NOT NULL, seq INT NOT NULL,
    game INT NOT NULL, data JSONB NOT NULL, PRIMARY KEY(match_id, seq))`);
  await query('ALTER TABLE balls ADD COLUMN IF NOT EXISTS commentary TEXT');
  await query(`CREATE TABLE IF NOT EXISTS predictions(user_id INT NOT NULL REFERENCES users(id), game INT, innings INT,
    "over" INT, bucket INT NOT NULL, points INT, PRIMARY KEY(user_id, game, innings, "over"))`);
  await query('CREATE TABLE IF NOT EXISTS chat(id SERIAL PRIMARY KEY, name TEXT NOT NULL, text TEXT NOT NULL)');
  await query('CREATE TABLE IF NOT EXISTS pushes(endpoint TEXT PRIMARY KEY, data JSONB NOT NULL)');
  await query(`CREATE TABLE IF NOT EXISTS reset_tokens(token_hash TEXT PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL, used BOOLEAN NOT NULL DEFAULT FALSE)`);
}
