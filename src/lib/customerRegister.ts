/** Pure helpers for the month-wise customer register (digital khata). */
export type RegisterStatus = 'PENDING' | 'DELIVERED' | 'ABSENT' | 'CUSTOMER_SKIP' | 'PAUSED' | 'NOT_VISITED' | string;

export interface RegisterProductLine {
  product_id: string;
  product_name: string;
  unit: 'ml' | 'packet';
  planned_qty: number;
  actual_qty: number;
  rate_paise: number;
}

export interface RegisterDelivery {
  id: string;
  delivery_date: string;
  status: RegisterStatus;
  items: RegisterProductLine[];
}

export interface ProductConsumption {
  product_id: string;
  product_name: string;
  unit: 'ml' | 'packet';
  actual_qty: number;
  amount_paise: number;
}

export interface CustomerMonthSummary {
  deliveredDays: number;
  absentDays: number;
  skippedDays: number;
  pendingDays: number;
  recordedDays: number;
  products: ProductConsumption[];
}

/**
 * Summarizes only records supplied for the selected month.
 * Actual quantities and value count only for DELIVERED records.
 * Each date counts once even when it contains multiple products.
 * Loose-milk rates are per litre while stored quantities are millilitres.
 */
export function summarizeCustomerMonth(records: RegisterDelivery[]): CustomerMonthSummary {
  const delivered = new Set<string>();
  const absent = new Set<string>();
  const skipped = new Set<string>();
  const pending = new Set<string>();
  const products = new Map<string, ProductConsumption>();
  const recorded = new Set<string>();

  for (const record of records) {
    recorded.add(record.delivery_date);
    if (record.status === 'DELIVERED') delivered.add(record.delivery_date);
    else if (record.status === 'ABSENT') absent.add(record.delivery_date);
    else if (record.status === 'CUSTOMER_SKIP') skipped.add(record.delivery_date);
    else if (record.status === 'PENDING' || record.status === 'NOT_VISITED') pending.add(record.delivery_date);

    if (record.status !== 'DELIVERED') continue;
    for (const line of record.items) {
      if (line.actual_qty <= 0) continue;
      const current = products.get(line.product_id) ?? {
        product_id: line.product_id,
        product_name: line.product_name,
        unit: line.unit,
        actual_qty: 0,
        amount_paise: 0,
      };
      current.actual_qty += line.actual_qty;
      // rate_paise is per litre for loose milk; per packet for packet products.
      const lineAmount = line.unit === 'ml'
        ? Math.floor((line.actual_qty * line.rate_paise + 500) / 1000)
        : line.actual_qty * line.rate_paise;
      current.amount_paise += lineAmount;
      products.set(line.product_id, current);
    }
  }

  return {
    deliveredDays: delivered.size,
    absentDays: absent.size,
    skippedDays: skipped.size,
    pendingDays: pending.size,
    recordedDays: recorded.size,
    products: [...products.values()].sort((a, b) => a.product_name.localeCompare(b.product_name)),
  };
}

export function monthBounds(month: string): { start: string; end: string } {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) throw new Error('Month must be in YYYY-MM format');
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return {
    start: `${match[1]}-${match[2]}-01`,
    end: `${match[1]}-${match[2]}-${String(lastDay).padStart(2, '0')}`,
  };
}
