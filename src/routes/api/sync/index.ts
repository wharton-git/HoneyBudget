import type { RequestHandler } from '@builder.io/qwik-city';
import type { PoolClient } from 'pg';
import { ensureSchema } from '../../../server/db';
import { getSessionUser } from '../../../server/auth';
import { checkAndNotifyBudgets } from '../../../server/xeonNotify';

const ALLOWED_TABLES = new Set(['accounts', 'categories', 'budgets', 'transactions']);

const resolveClientId = async (
  client: PoolClient,
  table: 'accounts' | 'categories' | 'budgets' | 'transactions',
  userId: string,
  incomingClientId: number,
  syncId: string | null
): Promise<number> => {
  if (syncId) {
    const bySync = await client.query<{ client_id: number }>(
      `SELECT client_id FROM ${table} WHERE user_id = $1 AND sync_id = $2`,
      [userId, syncId]
    );
    if (bySync.rows.length > 0) {
      return Number(bySync.rows[0].client_id);
    }

    const atClientId = await client.query<{ sync_id: string | null }>(
      `SELECT sync_id FROM ${table} WHERE user_id = $1 AND client_id = $2`,
      [userId, incomingClientId]
    );
    if (atClientId.rows.length > 0 && atClientId.rows[0].sync_id && atClientId.rows[0].sync_id !== syncId) {
      const maxRes = await client.query<{ next_id: number }>(
        `SELECT COALESCE(MAX(client_id), 0) + 1 AS next_id FROM ${table} WHERE user_id = $1`,
        [userId]
      );
      return Number(maxRes.rows[0]?.next_id ?? incomingClientId + 1);
    }
  }
  return incomingClientId;
};

export const onGet: RequestHandler = async ({ cookie, url, json }) => {
  const user = await getSessionUser(cookie);
  if (!user) {
    json(401, { error: 'Non authentifié.' });
    return;
  }

  const pool = await ensureSchema();
  if (url.searchParams.get('summary') === '1') {
    const [acc, cat, tx] = await Promise.all([
      pool.query<{ count: string }>(
        'SELECT COUNT(*) AS count FROM accounts WHERE user_id = $1 AND deleted_at IS NULL',
        [user.id]
      ),
      pool.query<{ count: string }>(
        'SELECT COUNT(*) AS count FROM categories WHERE user_id = $1 AND deleted_at IS NULL',
        [user.id]
      ),
      pool.query<{ count: string }>(
        'SELECT COUNT(*) AS count FROM transactions WHERE user_id = $1 AND deleted_at IS NULL',
        [user.id]
      ),
    ]);
    json(200, {
      counts: {
        accounts: Number(acc.rows[0]?.count ?? 0),
        categories: Number(cat.rows[0]?.count ?? 0),
        transactions: Number(tx.rows[0]?.count ?? 0),
      },
    });
    return;
  }

  const [accountsRes, categoriesRes, budgetsRes, transactionsRes, settingsRes] = await Promise.all([
    pool.query(
      'SELECT client_id, sync_id, updated_at, name, type, types, currency_code, balance, color, icon_svg FROM accounts WHERE user_id = $1 AND deleted_at IS NULL ORDER BY client_id ASC',
      [user.id]
    ),
    pool.query(
      'SELECT client_id, sync_id, updated_at, name_key, type, budget_limit, color, icon_svg FROM categories WHERE user_id = $1 AND deleted_at IS NULL ORDER BY client_id ASC',
      [user.id]
    ),
    pool.query(
      'SELECT client_id, sync_id, updated_at, name, amount, period, start_date, end_date, category_ids, color, icon_svg FROM budgets WHERE user_id = $1 AND deleted_at IS NULL ORDER BY client_id ASC',
      [user.id]
    ),
    pool.query(
      'SELECT client_id, sync_id, updated_at, account_id, category_id, amount, fee, date, label, notes, type, target_account_id, is_group, items FROM transactions WHERE user_id = $1 AND deleted_at IS NULL ORDER BY client_id ASC',
      [user.id]
    ),
    pool.query(
      'SELECT base_currency, language, theme, rates, last_rates_update FROM app_settings WHERE user_id = $1',
      [user.id]
    ),
  ]);

  json(200, {
    accounts: accountsRes.rows,
    categories: categoriesRes.rows,
    budgets: budgetsRes.rows,
    transactions: transactionsRes.rows,
    settings: settingsRes.rows[0] ?? null,
  });
};

export const onPost: RequestHandler = async ({ cookie, request, json }) => {
  const user = await getSessionUser(cookie);
  if (!user) {
    json(401, { error: 'Non authentifié.' });
    return;
  }

  const body = (await request.json()) as {
    accounts?: any[];
    categories?: any[];
    budgets?: any[];
    transactions?: any[];
    deletions?: Array<{ table: string; client_id?: number; sync_id?: string | null }>;
    settings?: any;
    replace?: boolean;
  };

  const accounts = Array.isArray(body.accounts) ? body.accounts : [];
  const categories = Array.isArray(body.categories) ? body.categories : [];
  const budgets = Array.isArray(body.budgets) ? body.budgets : [];
  const transactions = Array.isArray(body.transactions) ? body.transactions : [];
  const deletions = Array.isArray(body.deletions) ? body.deletions : [];
  const settings = body.settings || null;
  const replace = Boolean(body.replace);

  const pool = await ensureSchema();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    if (replace) {
      await client.query('DELETE FROM transactions WHERE user_id = $1', [user.id]);
      await client.query('DELETE FROM budgets WHERE user_id = $1', [user.id]);
      await client.query('DELETE FROM categories WHERE user_id = $1', [user.id]);
      await client.query('DELETE FROM accounts WHERE user_id = $1', [user.id]);
    } else if (deletions.length > 0) {
      for (const del of deletions) {
        if (!ALLOWED_TABLES.has(del.table)) continue;
        if (del.sync_id) {
          await client.query(
            `UPDATE ${del.table} SET deleted_at = NOW(), updated_at = NOW() WHERE user_id = $1 AND sync_id = $2`,
            [user.id, del.sync_id]
          );
        } else if (del.client_id !== undefined && del.client_id !== null) {
          await client.query(
            `UPDATE ${del.table} SET deleted_at = NOW(), updated_at = NOW() WHERE user_id = $1 AND client_id = $2`,
            [user.id, Number(del.client_id)]
          );
        }
      }
    }

    const accountIdMap = new Map<number, number>();
    for (const acc of accounts) {
      const origId = Number(acc.client_id);
      const syncId = acc.sync_id ? String(acc.sync_id) : null;
      const targetId = await resolveClientId(client, 'accounts', user.id, origId, syncId);
      accountIdMap.set(origId, targetId);
      const updatedAt = acc.updated_at || new Date().toISOString();

      await client.query(
        `INSERT INTO accounts (user_id, client_id, sync_id, name, type, types, currency_code, balance, color, icon_svg, updated_at, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11::timestamptz, NULL)
         ON CONFLICT (user_id, client_id) DO UPDATE SET
           sync_id = COALESCE(EXCLUDED.sync_id, accounts.sync_id),
           name = EXCLUDED.name,
           type = EXCLUDED.type,
           types = EXCLUDED.types,
           currency_code = EXCLUDED.currency_code,
           balance = EXCLUDED.balance,
           color = EXCLUDED.color,
           icon_svg = EXCLUDED.icon_svg,
           updated_at = EXCLUDED.updated_at,
           deleted_at = NULL
         WHERE accounts.updated_at <= EXCLUDED.updated_at OR accounts.deleted_at IS NOT NULL`,
        [
          user.id,
          targetId,
          syncId,
          acc.name,
          acc.type,
          JSON.stringify(Array.isArray(acc.types) ? acc.types : [acc.type]),
          acc.currency_code || 'MGA',
          Number(acc.balance || 0),
          acc.color || '#F59E0B',
          acc.icon_svg || 'wallet',
          updatedAt,
        ]
      );
    }

    const categoryIdMap = new Map<number, number>();
    for (const cat of categories) {
      const origId = Number(cat.client_id);
      const syncId = cat.sync_id ? String(cat.sync_id) : null;
      const targetId = await resolveClientId(client, 'categories', user.id, origId, syncId);
      categoryIdMap.set(origId, targetId);
      const updatedAt = cat.updated_at || new Date().toISOString();

      await client.query(
        `INSERT INTO categories (user_id, client_id, sync_id, name_key, type, budget_limit, color, icon_svg, updated_at, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, NULL)
         ON CONFLICT (user_id, client_id) DO UPDATE SET
           sync_id = COALESCE(EXCLUDED.sync_id, categories.sync_id),
           name_key = EXCLUDED.name_key,
           type = EXCLUDED.type,
           budget_limit = EXCLUDED.budget_limit,
           color = EXCLUDED.color,
           icon_svg = EXCLUDED.icon_svg,
           updated_at = EXCLUDED.updated_at,
           deleted_at = NULL
         WHERE categories.updated_at <= EXCLUDED.updated_at OR categories.deleted_at IS NOT NULL`,
        [
          user.id,
          targetId,
          syncId,
          cat.name_key,
          cat.type,
          Number(cat.budget_limit || 0),
          cat.color || '#F59E0B',
          cat.icon_svg || 'tag',
          updatedAt,
        ]
      );
    }

    for (const b of budgets) {
      const origId = Number(b.client_id);
      const syncId = b.sync_id ? String(b.sync_id) : null;
      const targetId = await resolveClientId(client, 'budgets', user.id, origId, syncId);
      const updatedAt = b.updated_at || new Date().toISOString();
      const mappedCatIds = Array.isArray(b.category_ids)
        ? b.category_ids.map((cid: any) => categoryIdMap.get(Number(cid)) ?? Number(cid))
        : [];

      await client.query(
        `INSERT INTO budgets (user_id, client_id, sync_id, name, amount, period, start_date, end_date, category_ids, color, icon_svg, updated_at, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12::timestamptz, NULL)
         ON CONFLICT (user_id, client_id) DO UPDATE SET
           sync_id = COALESCE(EXCLUDED.sync_id, budgets.sync_id),
           name = EXCLUDED.name,
           amount = EXCLUDED.amount,
           period = EXCLUDED.period,
           start_date = EXCLUDED.start_date,
           end_date = EXCLUDED.end_date,
           category_ids = EXCLUDED.category_ids,
           color = EXCLUDED.color,
           icon_svg = EXCLUDED.icon_svg,
           updated_at = EXCLUDED.updated_at,
           deleted_at = NULL
         WHERE budgets.updated_at <= EXCLUDED.updated_at OR budgets.deleted_at IS NOT NULL`,
        [
          user.id,
          targetId,
          syncId,
          b.name,
          Number(b.amount || 0),
          b.period || 'monthly',
          b.start_date || null,
          b.end_date || null,
          JSON.stringify(mappedCatIds),
          b.color || '#F59E0B',
          b.icon_svg || 'pie-chart',
          updatedAt,
        ]
      );
    }

    for (const tx of transactions) {
      const origId = Number(tx.client_id);
      const syncId = tx.sync_id ? String(tx.sync_id) : null;
      const targetId = await resolveClientId(client, 'transactions', user.id, origId, syncId);
      const updatedAt = tx.updated_at || new Date().toISOString();
      const mappedAccId = accountIdMap.get(Number(tx.account_id)) ?? Number(tx.account_id);
      const mappedCatId = categoryIdMap.get(Number(tx.category_id)) ?? Number(tx.category_id);
      const mappedTargetAccId = tx.target_account_id
        ? accountIdMap.get(Number(tx.target_account_id)) ?? Number(tx.target_account_id)
        : null;

      await client.query(
        `INSERT INTO transactions (user_id, client_id, sync_id, account_id, category_id, amount, fee, date, label, notes, type, target_account_id, is_group, items, updated_at, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::timestamptz, NULL)
         ON CONFLICT (user_id, client_id) DO UPDATE SET
           sync_id = COALESCE(EXCLUDED.sync_id, transactions.sync_id),
           account_id = EXCLUDED.account_id,
           category_id = EXCLUDED.category_id,
           amount = EXCLUDED.amount,
           fee = EXCLUDED.fee,
           date = EXCLUDED.date,
           label = EXCLUDED.label,
           notes = EXCLUDED.notes,
           type = EXCLUDED.type,
           target_account_id = EXCLUDED.target_account_id,
           is_group = EXCLUDED.is_group,
           items = EXCLUDED.items,
           updated_at = EXCLUDED.updated_at,
           deleted_at = NULL
         WHERE transactions.updated_at <= EXCLUDED.updated_at OR transactions.deleted_at IS NOT NULL`,
        [
          user.id,
          targetId,
          syncId,
          mappedAccId,
          mappedCatId,
          Number(tx.amount),
          Number(tx.fee || 0),
          tx.date,
          tx.label,
          tx.notes || null,
          tx.type,
          mappedTargetAccId,
          Boolean(tx.is_group),
          JSON.stringify(Array.isArray(tx.items) ? tx.items : []),
          updatedAt,
        ]
      );
    }

    if (settings) {
      await client.query(
        `INSERT INTO app_settings (user_id, base_currency, language, theme, rates, last_rates_update, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW())
         ON CONFLICT (user_id) DO UPDATE SET
           base_currency = EXCLUDED.base_currency,
           language = EXCLUDED.language,
           theme = EXCLUDED.theme,
           rates = EXCLUDED.rates,
           last_rates_update = EXCLUDED.last_rates_update,
           updated_at = NOW()`,
        [
          user.id,
          settings.base_currency || 'MGA',
          settings.language || 'fr',
          settings.theme || 'honey-mga-real',
          JSON.stringify(settings.rates || {}),
          settings.last_rates_update || null,
        ]
      );
    }

    await client.query('COMMIT');
    if (transactions.length > 0 || budgets.length > 0) {
      void checkAndNotifyBudgets(pool, user.id, user.xeon_sub);
    }
    json(200, {
      ok: true,
      uploaded: {
        accounts: accounts.length,
        categories: categories.length,
        budgets: budgets.length,
        transactions: transactions.length,
        deletions: deletions.length,
      },
    });
  } catch (err: any) {
    await client.query('ROLLBACK');
    json(500, { error: err?.message || 'Erreur lors de la synchronisation.' });
  } finally {
    client.release();
  }
};
