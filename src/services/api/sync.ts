import {
  db,
  type Account,
  type AccountType,
  type Budget,
  type Category,
  type Transaction,
  type AppSettingsRecord,
  getAccountTypes,
} from '../../db';

export interface SyncResult {
  success: boolean;
  uploadedAccounts: number;
  uploadedCategories: number;
  uploadedTransactions: number;
  downloadedAccounts: number;
  downloadedCategories: number;
  downloadedTransactions: number;
  timestamp: string;
}

const LAST_SYNC_KEY = 'honeybudget_last_sync';
const PENDING_SYNC_KEY = 'honeybudget_pending_sync';
const DELETIONS_KEY = 'honeybudget_deletions';

export const markPendingSync = () => {
  if (typeof window === 'undefined') return;
  localStorage.setItem(PENDING_SYNC_KEY, '1');
  window.dispatchEvent(new CustomEvent('honey_sync_status_changed'));
};

export const hasPendingSync = (): boolean => {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(PENDING_SYNC_KEY) === '1';
};

export const clearPendingSync = () => {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(PENDING_SYNC_KEY);
  localStorage.removeItem(DELETIONS_KEY);
  window.dispatchEvent(new CustomEvent('honey_sync_status_changed'));
};

export const getLastSyncTime = (): string | null => {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(LAST_SYNC_KEY);
};

const getQueuedDeletions = (): Array<{ table: string; client_id?: number; sync_id?: string | null }> => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(DELETIONS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

export const pushLocalToServer = async (replace = false): Promise<{
  accounts: number;
  categories: number;
  transactions: number;
}> => {
  const [localAccounts, localCategories, localBudgets, localTransactions, localSettings] =
    await Promise.all([
      db.accounts.toArray(),
      db.categories.toArray(),
      db.budgets.toArray(),
      db.transactions.toArray(),
      db.settings.get('current'),
    ]);

  const deletions = replace ? [] : getQueuedDeletions();

  const payload = {
    replace,
    deletions,
    accounts: localAccounts.map((acc) => ({
      client_id: acc.id!,
      sync_id: acc.syncId || null,
      updated_at: acc.updatedAt || null,
      name: acc.name,
      type: acc.type,
      types: getAccountTypes(acc),
      currency_code: acc.currencyCode,
      balance: acc.balance,
      color: acc.color,
      icon_svg: acc.iconSvg,
    })),
    categories: localCategories.map((cat) => ({
      client_id: cat.id!,
      sync_id: cat.syncId || null,
      updated_at: cat.updatedAt || null,
      name_key: cat.nameKey,
      type: cat.type,
      budget_limit: cat.budgetLimit,
      color: cat.color,
      icon_svg: cat.iconSvg,
    })),
    budgets: localBudgets.map((b) => ({
      client_id: b.id!,
      sync_id: b.syncId || null,
      updated_at: b.updatedAt || null,
      name: b.name,
      amount: b.amount,
      period: b.period,
      start_date: b.startDate || null,
      end_date: b.endDate || null,
      category_ids: b.categoryIds || [],
      color: b.color,
      icon_svg: b.iconSvg,
    })),
    transactions: localTransactions.map((tx) => ({
      client_id: tx.id!,
      sync_id: tx.syncId || null,
      updated_at: tx.updatedAt || null,
      account_id: tx.accountId,
      category_id: tx.categoryId,
      amount: tx.amount,
      fee: tx.fee || 0,
      date: tx.date,
      label: tx.label,
      notes: tx.notes || null,
      type: tx.type,
      target_account_id: tx.targetAccountId || null,
      is_group: tx.isGroup || false,
      items: tx.items || [],
    })),
    settings: localSettings
      ? {
          base_currency: localSettings.baseCurrency,
          language: localSettings.language,
          theme: localSettings.theme,
          rates: localSettings.rates,
          last_rates_update: localSettings.lastRatesUpdate || null,
        }
      : null,
  };

  const res = await fetch('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Échec de l’envoi vers le serveur.');
  }

  clearPendingSync();
  return {
    accounts: localAccounts.length,
    categories: localCategories.length,
    transactions: localTransactions.length,
  };
};

export const pullRemoteFromServer = async (): Promise<{
  accounts: number;
  categories: number;
  transactions: number;
}> => {
  const res = await fetch('/api/sync', { credentials: 'same-origin' });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Échec de la récupération depuis le serveur.');
  }

  const mappedAccounts: Account[] = (data.accounts || []).map((row: any) => ({
    id: Number(row.client_id),
    syncId: row.sync_id || undefined,
    updatedAt: row.updated_at || undefined,
    name: row.name,
    type: row.type as AccountType,
    types:
      Array.isArray(row.types) && row.types.length > 0
        ? (row.types as AccountType[])
        : [row.type as AccountType],
    currencyCode: row.currency_code,
    balance: Number(row.balance),
    color: row.color,
    iconSvg: row.icon_svg,
  }));

  const mappedCategories: Category[] = (data.categories || []).map((row: any) => ({
    id: Number(row.client_id),
    syncId: row.sync_id || undefined,
    updatedAt: row.updated_at || undefined,
    nameKey: row.name_key,
    type: row.type as 'expense' | 'income',
    budgetLimit: Number(row.budget_limit),
    color: row.color,
    iconSvg: row.icon_svg,
  }));

  const mappedBudgets: Budget[] = (data.budgets || []).map((row: any) => ({
    id: Number(row.client_id),
    syncId: row.sync_id || undefined,
    updatedAt: row.updated_at || undefined,
    name: row.name,
    amount: Number(row.amount),
    period: (row.period as 'monthly' | 'custom') || 'monthly',
    startDate: row.start_date || undefined,
    endDate: row.end_date || undefined,
    categoryIds: Array.isArray(row.category_ids) ? row.category_ids.map(Number) : [],
    color: row.color || '#F59E0B',
    iconSvg: row.icon_svg || 'pie-chart',
  }));

  const mappedTransactions: Transaction[] = (data.transactions || []).map((row: any) => ({
    id: Number(row.client_id),
    syncId: row.sync_id || undefined,
    updatedAt: row.updated_at || undefined,
    accountId: Number(row.account_id),
    categoryId: Number(row.category_id),
    amount: Number(row.amount),
    fee: row.fee ? Number(row.fee) : 0,
    date: row.date,
    label: row.label,
    notes: row.notes || undefined,
    type: row.type as 'expense' | 'income' | 'transfer',
    targetAccountId: row.target_account_id ? Number(row.target_account_id) : undefined,
    isGroup: Boolean(row.is_group),
    items: row.items || undefined,
  }));

  if (typeof window !== 'undefined') {
    (window as any).__hbPulling = true;
  }
  try {
    await db.transaction(
      'rw',
      [db.accounts, db.categories, db.budgets, db.transactions, db.settings],
      async () => {
        if (mappedAccounts.length > 0) {
          await db.accounts.clear();
          await db.accounts.bulkAdd(mappedAccounts);
        }
        if (mappedCategories.length > 0) {
          await db.categories.clear();
          await db.categories.bulkAdd(mappedCategories);
        }
        if (Array.isArray(data.budgets)) {
          await db.budgets.clear();
          if (mappedBudgets.length > 0) {
            await db.budgets.bulkAdd(mappedBudgets);
          }
        }
        if (mappedTransactions.length > 0) {
          await db.transactions.clear();
          await db.transactions.bulkAdd(mappedTransactions);
        }
        if (data.settings) {
          const current = await db.settings.get('current');
          const updated: AppSettingsRecord = {
            id: 'current',
            baseCurrency: data.settings.base_currency,
            language: data.settings.language,
            theme: data.settings.theme,
            rates: data.settings.rates || current?.rates || {},
            lastRatesUpdate: data.settings.last_rates_update || current?.lastRatesUpdate,
            seedVersion: 7,
          };
          await db.settings.put(updated);
        }
      }
    );
  } finally {
    if (typeof window !== 'undefined') {
      (window as any).__hbPulling = false;
    }
  }

  clearPendingSync();
  return {
    accounts: mappedAccounts.length,
    categories: mappedCategories.length,
    transactions: mappedTransactions.length,
  };
};

export const syncWithServer = async (): Promise<SyncResult> => {
  const summaryRes = await fetch('/api/sync?summary=1', { credentials: 'same-origin' });
  const summary = await summaryRes.json();
  if (!summaryRes.ok) {
    throw new Error(summary.error || 'Impossible de vérifier l’état de synchronisation.');
  }

  const remoteTxCount = Number(summary.counts?.transactions ?? 0);
  const localTxCount = await db.transactions.count();

  let uploaded = { accounts: 0, categories: 0, transactions: 0 };
  let downloaded = { accounts: 0, categories: 0, transactions: 0 };

  if (remoteTxCount === 0 && localTxCount > 0) {
    uploaded = await pushLocalToServer(false);
  } else if (remoteTxCount > 0 && localTxCount === 0) {
    downloaded = await pullRemoteFromServer();
  } else {
    uploaded = await pushLocalToServer(false);
    downloaded = await pullRemoteFromServer();
  }

  const timestamp = new Date().toISOString();
  if (typeof window !== 'undefined') {
    localStorage.setItem(LAST_SYNC_KEY, timestamp);
    window.dispatchEvent(new CustomEvent('honey_sync_status_changed'));
  }

  return {
    success: true,
    uploadedAccounts: uploaded.accounts,
    uploadedCategories: uploaded.categories,
    uploadedTransactions: uploaded.transactions,
    downloadedAccounts: downloaded.accounts,
    downloadedCategories: downloaded.categories,
    downloadedTransactions: downloaded.transactions,
    timestamp,
  };
};
