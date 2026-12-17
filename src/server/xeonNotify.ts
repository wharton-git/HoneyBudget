import type { Pool } from 'pg';

export async function notifyXeon(
  xeonSub: string,
  title: string,
  body: string,
  targetUrl = 'https://budgets.wharton-aldrick.com/reports'
): Promise<void> {
  const apiKey = process.env.XEON_APP_API_KEY || '';
  if (!apiKey || !xeonSub) return;
  const baseUrl = (process.env.XEON_INTERNAL_URL || process.env.XEON_BASE_URL || 'https://xeon.wharton-aldrick.com').replace(/\/+$/, '');
  try {
    await fetch(`${baseUrl}/api/v1/apps/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-App-Key': apiKey,
      },
      body: JSON.stringify({
        user_id: xeonSub,
        title,
        body,
        target_url: targetUrl,
      }),
      signal: AbortSignal.timeout(4000),
    });
  } catch (err) {
    console.warn('[HoneyBudget] Failed to notify Xeon:', err);
  }
}

function getPeriodBounds(period: string, startDate?: string | null, endDate?: string | null): { start: string; end: string; key: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  if (period === 'custom' && startDate && endDate) {
    return { start: startDate, end: endDate, key: `${startDate}:${endDate}` };
  }
  if (period === 'yearly') {
    return { start: `${y}-01-01`, end: `${y}-12-31`, key: `${y}` };
  }
  if (period === 'weekly') {
    const day = now.getDay() || 7;
    const monday = new Date(now);
    monday.setDate(now.getDate() - (day - 1));
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    return { start: fmt(monday), end: fmt(sunday), key: `w-${fmt(monday)}` };
  }
  const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
  return {
    start: `${y}-${m}-01`,
    end: `${y}-${m}-${String(lastDay).padStart(2, '0')}`,
    key: `${y}-${m}`,
  };
}

export async function checkAndNotifyBudgets(pool: Pool, userId: string, xeonSub: string | null): Promise<void> {
  if (!xeonSub || !process.env.XEON_APP_API_KEY) return;
  try {
    const budgetsRes = await pool.query<{
      client_id: number;
      name: string;
      amount: number;
      period: string;
      start_date: string | null;
      end_date: string | null;
      category_ids: number[];
    }>(
      `SELECT client_id, name, amount, period, start_date, end_date, category_ids
       FROM budgets
       WHERE user_id = $1 AND deleted_at IS NULL AND amount > 0`,
      [userId]
    );

    if (budgetsRes.rows.length === 0) return;

    const txRes = await pool.query<{ category_id: number; amount: number; date: string }>(
      `SELECT category_id, amount, date
       FROM transactions
       WHERE user_id = $1 AND deleted_at IS NULL AND type = 'expense'`,
      [userId]
    );

    for (const b of budgetsRes.rows) {
      const catIds = Array.isArray(b.category_ids) ? b.category_ids.map(Number) : [];
      const bounds = getPeriodBounds(b.period, b.start_date, b.end_date);
      let spent = 0;
      for (const tx of txRes.rows) {
        const d = String(tx.date || '').slice(0, 10);
        if (d < bounds.start || d > bounds.end) continue;
        if (catIds.length === 0 || catIds.includes(Number(tx.category_id))) {
          spent += Number(tx.amount || 0);
        }
      }
      const ratio = spent / Number(b.amount);
      const threshold = ratio >= 1 ? 100 : ratio >= 0.8 ? 80 : 0;
      if (threshold === 0) continue;

      const ins = await pool.query(
        `INSERT INTO budget_alert_log (user_id, budget_client_id, period_key, threshold)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [userId, b.client_id, bounds.key, threshold]
      );
      if ((ins.rowCount ?? 0) === 0) continue;

      const pct = Math.round(ratio * 100);
      const title = threshold === 100 ? `Budget dépassé : ${b.name}` : `Budget proche du seuil : ${b.name}`;
      const body = `Vous avez consommé ${pct}% du budget « ${b.name} » (${Math.round(spent).toLocaleString('fr-FR')} / ${Math.round(b.amount).toLocaleString('fr-FR')}).`;
      await notifyXeon(xeonSub, title, body, 'https://budgets.wharton-aldrick.com/reports');
    }
  } catch (err) {
    console.warn('[HoneyBudget] Budget alert check failed:', err);
  }
}
