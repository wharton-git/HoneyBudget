import { Pool } from 'pg';
import { randomUUID, scryptSync, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

let pool: Pool | null = null;
let schemaReadyPromise: Promise<void> | null = null;

export const getPool = (): Pool => {
  if (!pool) {
    const connectionString =
      process.env.DATABASE_URL ||
      'postgresql://honeybudget:honeybudget@localhost:5432/honeybudget';
    pool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30000,
    });
  }
  return pool;
};

const hashPasswordInternal = (password: string): string => {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
};

const seedInitialUserIfNeeded = async (dbPool: Pool): Promise<void> => {
  const seedEmail = process.env.SEED_USER_EMAIL?.trim().toLowerCase();
  const seedPassword = process.env.SEED_USER_PASSWORD;
  if (!seedEmail || !seedPassword) return;

  const seedDir = path.resolve(process.cwd(), 'seed-data');
  if (!fs.existsSync(seedDir)) return;

  const existing = await dbPool.query<{ id: string }>(
    'SELECT id FROM users WHERE email = $1',
    [seedEmail]
  );

  let userId: string;
  if (existing.rows.length > 0) {
    userId = existing.rows[0].id;
    const txCount = await dbPool.query<{ count: string }>(
      'SELECT COUNT(*) AS count FROM transactions WHERE user_id = $1 AND deleted_at IS NULL',
      [userId]
    );
    if (Number(txCount.rows[0]?.count ?? 0) > 0) {
      return;
    }
  } else {
    userId = randomUUID();
    const pwHash = hashPasswordInternal(seedPassword);
    await dbPool.query(
      'INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)',
      [userId, seedEmail, pwHash]
    );
  }

  const readJson = <T>(file: string, fallback: T): T => {
    const filePath = path.join(seedDir, file);
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  };

  const accounts = readJson<any[]>('accounts.json', []);
  const categories = readJson<any[]>('categories.json', []);
  const transactions = readJson<any[]>('transactions.json', []);
  const settingsArr = readJson<any[]>('app_settings.json', []);

  const client = await dbPool.connect();
  try {
    await client.query('BEGIN');

    for (const acc of accounts) {
      await client.query(
        `INSERT INTO accounts (user_id, client_id, name, type, types, currency_code, balance, color, icon_svg, updated_at, deleted_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, NOW(), $10)
         ON CONFLICT (user_id, client_id) DO NOTHING`,
        [
          userId,
          Number(acc.client_id),
          acc.name,
          acc.type,
          JSON.stringify(Array.isArray(acc.types) ? acc.types : [acc.type]),
          acc.currency_code || 'MGA',
          Number(acc.balance || 0),
          acc.color || '#F59E0B',
          acc.icon_svg || 'wallet',
          acc.deleted_at || null,
        ]
      );
    }

    for (const cat of categories) {
      await client.query(
        `INSERT INTO categories (user_id, client_id, name_key, type, budget_limit, color, icon_svg, updated_at, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8)
         ON CONFLICT (user_id, client_id) DO NOTHING`,
        [
          userId,
          Number(cat.client_id),
          cat.name_key,
          cat.type,
          Number(cat.budget_limit || 0),
          cat.color || '#F59E0B',
          cat.icon_svg || 'tag',
          cat.deleted_at || null,
        ]
      );
    }

    for (const tx of transactions) {
      await client.query(
        `INSERT INTO transactions (user_id, client_id, account_id, category_id, amount, fee, date, label, notes, type, target_account_id, is_group, items, updated_at, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, NOW(), $14)
         ON CONFLICT (user_id, client_id) DO NOTHING`,
        [
          userId,
          Number(tx.client_id),
          Number(tx.account_id),
          Number(tx.category_id),
          Number(tx.amount),
          Number(tx.fee || 0),
          tx.date,
          tx.label,
          tx.notes || null,
          tx.type,
          tx.target_account_id ? Number(tx.target_account_id) : null,
          Boolean(tx.is_group),
          JSON.stringify(Array.isArray(tx.items) ? tx.items : []),
          tx.deleted_at || null,
        ]
      );
    }

    if (settingsArr.length > 0) {
      const s = settingsArr[0];
      await client.query(
        `INSERT INTO app_settings (user_id, base_currency, language, theme, rates, last_rates_update, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW())
         ON CONFLICT (user_id) DO NOTHING`,
        [
          userId,
          s.base_currency || 'MGA',
          s.language || 'fr',
          s.theme || 'honey-mga-real',
          JSON.stringify(s.rates || {}),
          s.last_rates_update || null,
        ]
      );
    }

    await client.query('COMMIT');
    console.log(`[HoneyBudget] Seeded initial data for ${seedEmail} (${transactions.length} transactions)`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[HoneyBudget] Seed failed:', err);
  } finally {
    client.release();
  }
};

export const ensureSchema = async (): Promise<Pool> => {
  const dbPool = getPool();
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await dbPool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id UUID PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT,
          xeon_sub TEXT UNIQUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        ALTER TABLE users ADD COLUMN IF NOT EXISTS xeon_sub TEXT UNIQUE;
        ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

        CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS accounts (
          id SERIAL PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          client_id INTEGER NOT NULL,
          name TEXT NOT NULL,
          type TEXT NOT NULL,
          types JSONB NOT NULL DEFAULT '[]'::jsonb,
          currency_code TEXT NOT NULL,
          balance DOUBLE PRECISION NOT NULL DEFAULT 0,
          color TEXT NOT NULL,
          icon_svg TEXT NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          deleted_at TIMESTAMPTZ,
          UNIQUE(user_id, client_id)
        );

        CREATE TABLE IF NOT EXISTS categories (
          id SERIAL PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          client_id INTEGER NOT NULL,
          name_key TEXT NOT NULL,
          type TEXT NOT NULL,
          budget_limit DOUBLE PRECISION NOT NULL DEFAULT 0,
          color TEXT NOT NULL,
          icon_svg TEXT NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          deleted_at TIMESTAMPTZ,
          UNIQUE(user_id, client_id)
        );

        CREATE TABLE IF NOT EXISTS budgets (
          id SERIAL PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          client_id INTEGER NOT NULL,
          name TEXT NOT NULL,
          amount DOUBLE PRECISION NOT NULL DEFAULT 0,
          period TEXT NOT NULL DEFAULT 'monthly',
          start_date TEXT,
          end_date TEXT,
          category_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
          color TEXT NOT NULL DEFAULT '#F59E0B',
          icon_svg TEXT NOT NULL DEFAULT 'pie-chart',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          deleted_at TIMESTAMPTZ,
          UNIQUE(user_id, client_id)
        );

        CREATE TABLE IF NOT EXISTS transactions (
          id SERIAL PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          client_id INTEGER NOT NULL,
          account_id INTEGER NOT NULL,
          category_id INTEGER NOT NULL,
          amount DOUBLE PRECISION NOT NULL,
          fee DOUBLE PRECISION NOT NULL DEFAULT 0,
          date TEXT NOT NULL,
          label TEXT NOT NULL,
          notes TEXT,
          type TEXT NOT NULL,
          target_account_id INTEGER,
          is_group BOOLEAN NOT NULL DEFAULT FALSE,
          items JSONB NOT NULL DEFAULT '[]'::jsonb,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          deleted_at TIMESTAMPTZ,
          UNIQUE(user_id, client_id)
        );

        CREATE TABLE IF NOT EXISTS app_settings (
          user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          base_currency TEXT NOT NULL DEFAULT 'MGA',
          language TEXT NOT NULL DEFAULT 'fr',
          theme TEXT NOT NULL DEFAULT 'honey-mga-real',
          rates JSONB NOT NULL DEFAULT '{}'::jsonb,
          last_rates_update TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, date);

        CREATE TABLE IF NOT EXISTS budget_alert_log (
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          budget_client_id INTEGER NOT NULL,
          period_key TEXT NOT NULL,
          threshold INTEGER NOT NULL,
          notified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, budget_client_id, period_key, threshold)
        );

        ALTER TABLE accounts ADD COLUMN IF NOT EXISTS sync_id TEXT;
        ALTER TABLE categories ADD COLUMN IF NOT EXISTS sync_id TEXT;
        ALTER TABLE budgets ADD COLUMN IF NOT EXISTS sync_id TEXT;
        ALTER TABLE transactions ADD COLUMN IF NOT EXISTS sync_id TEXT;

        CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_user_sync ON accounts(user_id, sync_id) WHERE sync_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_user_sync ON categories(user_id, sync_id) WHERE sync_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_budgets_user_sync ON budgets(user_id, sync_id) WHERE sync_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_user_sync ON transactions(user_id, sync_id) WHERE sync_id IS NOT NULL;
      `);

      await seedInitialUserIfNeeded(dbPool);
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
  return dbPool;
};
