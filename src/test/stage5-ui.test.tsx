import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'; import { render, screen, cleanup, waitFor, within, fireEvent } from '@testing-library/react'; import { MemoryRouter, Routes, Route } from 'react-router-dom';
import '../lib/i18n';
import { mapRecords, type RawRecord } from '../lib/acctMap';

vi.mock('../lib/supabase', () => ({ supabase: {}, todayIST: () => '2026-12-10' }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ businessId: 'b1', session: { user: { id: 'u1' } }, role: 'owner', name: 'Owner' }) }));
vi.mock('../lib/balances', () => ({ loadOutstanding: vi.fn(async () => ({ total: 0, perCustomer: { daily1: 4500 } })) }));
vi.mock('../lib/whatsapp', () => ({ markSent: vi.fn(async () => {}), markOpened: vi.fn(async () => {}) }));
vi.mock('../lib/acctData', async () => ({ ...(await vi.importActual<object>('../lib/acctMap')), loadAccount: vi.fn(), previewBill: vi.fn(), generateBill: vi.fn(), recordPayment: vi.fn(), reversePayment: vi.fn(), createBillLog: vi.fn(), loadReportMonth: vi.fn() }));
import * as data from '../lib/acctData'; import * as wa from '../lib/whatsapp'; import Reports from '../pages/Reports'; import CustomerAccount from '../pages/CustomerAccount';
const A = vi.mocked(data); const W = vi.mocked(wa);

const item = (p: string, n: string, q: number, rate: number) => ({ product_id: p, planned_qty: q, actual_qty: q, rate_paise: rate, unit: 'ml' as const, products: { name: n, packet_ml: null } });
const rec = (day: number, status: RawRecord['status'], items: RawRecord['delivery_items'] = []): RawRecord => ({ id: `d${day}`, customer_id: 'c1', delivery_date: `2026-11-${String(day).padStart(2, '0')}`, status, delivered_at: null, note: null, worker_id: null, delivery_items: items });
const raw: RawRecord[] = [rec(1, 'DELIVERED', [item('cow', 'Cow milk', 1000, 6000), item('buf', 'Buffalo milk', 500, 8000)]), rec(2, 'DELIVERED', [item('cow', 'Cow milk', 1000, 6000)]), rec(3, 'DELIVERED', [item('cow', 'Cow milk', 1000, 6000)]), rec(4, 'ABSENT', [item('cow', 'Cow milk', 0, 6000)]), rec(5, 'CUSTOMER_SKIP')];
const customer = { id: 'c1', name: 'Rahul Sharma', phone: '+919999900001', whatsapp: '+919999900001', language: 'en' as const, billing_cycle: 'monthly' as const, billing_method: 'actual' as const, fixed_fee_paise: null, active: true, paused_from: null, demo_batch_id: null,
  customer_product_plans: [{ product_id: 'cow', daily_qty: 1000, start_date: '2026-01-01', end_date: null, active: true, products: { name: 'Cow milk', unit: 'ml' as const } }] };
const billItems = [{ id: 'i1', product_id: 'cow', product_name: 'Cow milk', qty: 20000, unit: 'ml' as const, rate_paise: 6000, amount_paise: 120000, billed: true, packet_ml: null }, { id: 'i2', product_id: 'buf', product_name: 'Buffalo milk', qty: 12500, unit: 'ml' as const, rate_paise: 8000, amount_paise: 100000, billed: true, packet_ml: null }];
const bill = (month: string, id = 'bill1', total = 220000) => ({ id, bill_month: month, method: 'actual' as const, total_paise: total, status: 'ACTIVE' as const, customer_name: 'Rahul Sharma', subscription_paise: null, delivered_days: 25, absent_days: 2, skip_days: 1, created_at: '2026-12-01T00:00:00Z', monthly_bill_items: billItems });
const pay = (id: string, amount: number, extra: Partial<data.PaymentRow> = {}): data.PaymentRow => ({ id, bill_id: 'bill1', amount_paise: amount, method: 'cash', paid_on: '2026-12-02', reference: null, notes: null, created_at: `2026-12-02T0${id.length}:00:00Z`, reversed: false, reason: null, ...extra });
const acct = (o: Partial<Awaited<ReturnType<typeof data.loadAccount>>> = {}) => ({ customer, ...mapRecords(raw), bills: [], payments: [], logs: [], ...o }) as Awaited<ReturnType<typeof data.loadAccount>>;
const preview = (o: Partial<data.BillPreview> = {}): data.BillPreview => ({ customer_name: 'Rahul Sharma', billing_method: 'actual', bill_month: '2026-11-01', delivered_days: 3, absent_days: 1, skip_days: 1, pending_days: 0, subscription_paise: null,
  lines: [{ product_id: 'cow', product_name: 'Cow milk', unit: 'ml', packet_ml: null, qty: 20000, rate_paise: 6000, amount_paise: 120000 }, { product_id: 'buf', product_name: 'Buffalo milk', unit: 'ml', packet_ml: null, qty: 12500, rate_paise: 8000, amount_paise: 100000 }],
  total_paise: 220000, period_closed: true, is_estimate: false, existing_bill_id: null, ...o });
const open = (q = 'y=2026&m=11') => render(<MemoryRouter initialEntries={[`/reports/c1?${q}`]}><Routes><Route path="/reports/:customerId" element={<CustomerAccount />} /></Routes></MemoryRouter>);
beforeEach(() => { vi.clearAllMocks(); }); afterEach(cleanup);

describe('Customer monthly account: calendar and ledger', () => {
  it('shows every date of the month, the day counts, and opens a day on tap', async () => {
    A.loadAccount.mockResolvedValue(acct()); A.previewBill.mockResolvedValue(preview()); open();
    await screen.findByText('Rahul Sharma'); expect(screen.getAllByRole('button', { name: /^\d+: / })).toHaveLength(30);           // November has 30 dates
    expect(screen.getByText('3', { selector: 'p.text-green-700' })).toBeTruthy();                                                   // delivered days (3 records, one with two products)
    fireEvent.click(screen.getByRole('button', { name: '4: Customer Absent' })); const d = screen.getByLabelText('Day details');
    expect(within(d).getByText('Customer Absent')).toBeTruthy(); expect(within(d).queryByText(/Actual/)).toBeNull();                 // absent day has no actual quantity
    fireEvent.click(screen.getByRole('button', { name: '1: Delivered' })); expect(within(screen.getByLabelText('Day details')).getByText('Cow milk 1 L · Buffalo milk 500 ml', { selector: 'strong' })).toBeTruthy();
  });
  it('a date with no saved record is shown from the plan, never as a fake delivery', async () => {
    A.loadAccount.mockResolvedValue(acct()); A.previewBill.mockResolvedValue(preview()); open(); await screen.findByText('Rahul Sharma');
    expect(screen.getByRole('button', { name: '10: No record' })).toBeTruthy(); expect(screen.queryByRole('button', { name: '10: Delivered' })).toBeNull();
  });
});

describe('Bill preview and generation', () => {
  it('current month is only an ESTIMATE and cannot be generated', async () => {
    A.loadAccount.mockResolvedValue(acct()); A.previewBill.mockResolvedValue(preview({ is_estimate: true, period_closed: false, bill_month: '2026-12-01' })); open('y=2026&m=12');
    await screen.findByText(/only an estimate/i); expect((screen.getByRole('button', { name: 'Generate bill' }) as HTMLButtonElement).disabled).toBe(true); expect(A.generateBill).not.toHaveBeenCalled();
  });
  it('shows product-wise quantities, rates, amounts and the total before generating', async () => {
    A.loadAccount.mockResolvedValue(acct()); A.previewBill.mockResolvedValue(preview()); open(); await screen.findByText('Cow milk', { selector: 'p.font-medium' });
    expect(screen.getByText('₹1,200')).toBeTruthy(); expect(screen.getByText('₹1,000')).toBeTruthy(); expect(screen.getByText('₹2,200')).toBeTruthy(); expect(screen.getByText(/20 L × ₹60\/L/)).toBeTruthy(); expect(screen.getByText(/12.5 L × ₹80\/L/)).toBeTruthy();
  });
  it('pending days block generation with a clear message', async () => {
    A.loadAccount.mockResolvedValue(acct()); A.previewBill.mockResolvedValue(preview({ pending_days: 2 })); open();
    await screen.findByText(/2 delivery day\(s\) are still Pending/); expect((screen.getByRole('button', { name: 'Generate bill' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('Generate bill calls the database function once and then shows the frozen bill', async () => {
    A.loadAccount.mockResolvedValueOnce(acct()).mockResolvedValue(acct({ bills: [bill('2026-11-01')] })); A.previewBill.mockResolvedValue(preview()); A.generateBill.mockResolvedValue({ created: true, already_exists: false, bill_id: 'bill1' });
    open(); fireEvent.click(await screen.findByRole('button', { name: 'Generate bill' }));
    await screen.findByText('This bill is saved and will not change.'); expect(A.generateBill).toHaveBeenCalledTimes(1); expect(A.generateBill.mock.calls[0][0]).toBe('c1'); expect(A.generateBill.mock.calls[0][1]).toMatchObject({ year: 2026, month: 11 });
  });
  it('daily customers get no monthly bill', async () => {
    A.loadAccount.mockResolvedValue(acct({ customer: { ...customer, billing_cycle: 'daily' } })); open(); await screen.findByText(/Daily customers pay as they go/); expect(A.previewBill).not.toHaveBeenCalled(); expect(screen.queryByRole('button', { name: 'Generate bill' })).toBeNull();
  });
  it('a missing monthly fee shows a friendly message', async () => {
    A.loadAccount.mockResolvedValue(acct()); A.previewBill.mockRejectedValue(new Error('No monthly subscription amount is set for this month')); open(); await screen.findByText(/No monthly fee is set/);
  });
});

describe('Khata: payments, history and outstanding', () => {
  const withBill = (payments: data.PaymentRow[], extraBills: ReturnType<typeof bill>[] = []) => A.loadAccount.mockResolvedValue(acct({ bills: [...extraBills, bill('2026-11-01')], payments }));
  it('partial payments: total billed, paid, outstanding and status', async () => {
    withBill([pay('p1', 100000)]); open(); await screen.findByText('Total paid'); const k = screen.getByLabelText('Khata (payments)');
    expect(within(k).getByText('₹2,200', { selector: 'p.text-xl' })).toBeTruthy(); expect(within(k).getByText('₹1,000', { selector: 'p.text-green-700' })).toBeTruthy(); expect(within(k).getByText('₹1,200', { selector: 'p.text-red-700' })).toBeTruthy(); expect(screen.getByTestId('pay-status').textContent).toBe('Part paid');
  });
  it('payment history lists amount, date, method and reference; a reversed payment is kept but not counted', async () => {
    withBill([pay('p1', 100000, { method: 'upi', reference: 'UPI123' }), pay('p22', 70000, { reversed: true, reason: 'entered twice' })]); open(); await screen.findByText(/UPI123/);
    expect(screen.getByText(/Reversed: entered twice/)).toBeTruthy(); expect(screen.getByText('₹700')).toBeTruthy(); expect(screen.getByText('₹1,200', { selector: 'p.text-red-700' })).toBeTruthy();
  });
  it('fully paid bill: outstanding 0, no payment form', async () => {
    withBill([pay('p1', 100000), pay('p22', 70000), pay('p333', 50000)]); open(); await screen.findByText('Total paid');
    expect(screen.getByTestId('pay-status').textContent).toBe('Paid'); expect(screen.queryByRole('button', { name: 'Save payment' })).toBeNull(); expect(screen.getByText('₹0', { selector: 'p.text-green-700' })).toBeTruthy();
  });
  it('earlier unpaid balance is shown separately', async () => {
    withBill([], [{ ...bill('2026-10-01', 'oldbill', 50000) }]); open(); await screen.findByText(/Earlier unpaid balance/); expect(screen.getByText('₹500', { selector: 'strong' })).toBeTruthy();
  });
  it('records a partial payment through the database function with a request key and integer paise', async () => {
    withBill([pay('p1', 100000)]); A.recordPayment.mockResolvedValue({ payment_id: 'x', duplicate: false, paid_paise: 170000, balance_paise: 50000 }); open();
    fireEvent.change(await screen.findByLabelText('Amount (₹)'), { target: { value: '700' } }); fireEvent.click(screen.getByRole('button', { name: 'UPI' })); fireEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    await screen.findByText('Payment saved.'); const a = A.recordPayment.mock.calls[0][0]; expect(a).toMatchObject({ billId: 'bill1', amountPaise: 70000, method: 'upi' }); expect(a.key.length).toBeGreaterThan(8);
  });
  it('refuses an excess, zero or malformed amount before calling the database', async () => {
    withBill([pay('p1', 100000)]); open(); const f = await screen.findByLabelText('Amount (₹)');
    for (const bad of ['5000', '0', '12.345', 'abc']) { fireEvent.change(f, { target: { value: bad } }); fireEvent.click(screen.getByRole('button', { name: 'Save payment' })); await screen.findByText(/at most the balance of ₹1,200/); }
    expect(A.recordPayment).not.toHaveBeenCalled();
  });
  it('a repeated request is reported as already saved (idempotent), not added twice', async () => {
    withBill([pay('p1', 100000)]); A.recordPayment.mockResolvedValue({ payment_id: 'p1', duplicate: true, paid_paise: 100000, balance_paise: 120000 }); open();
    fireEvent.change(await screen.findByLabelText('Amount (₹)'), { target: { value: '100' } }); fireEvent.click(screen.getByRole('button', { name: 'Save payment' })); await screen.findByText(/already saved/);
  });
  it('reversing a payment needs a reason', async () => {
    withBill([pay('p1', 100000)]); A.reversePayment.mockResolvedValue({ reversal_id: 'r' }); open(); fireEvent.click(await screen.findByRole('button', { name: 'Reverse' }));
    const go = screen.getAllByRole('button', { name: 'Reverse' }).find(b => b.classList.contains('btn-primary')) as HTMLButtonElement; expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason for reversing this payment'), { target: { value: 'wrong customer' } }); expect(go.disabled).toBe(false); fireEvent.click(go); await waitFor(() => expect(A.reversePayment).toHaveBeenCalledWith('p1', 'wrong customer'));
  });
});

describe('Monthly bill on WhatsApp', () => {
  it('opens WhatsApp with the saved bill figures, logs it as OPENED and never marks it Sent by itself', async () => {
    A.loadAccount.mockResolvedValue(acct({ bills: [bill('2026-11-01')], payments: [pay('p1', 100000)] })); A.createBillLog.mockResolvedValue({ id: 'log1', bill_id: 'bill1', status: 'PENDING', message: 'm', created_at: '' });
    const op = vi.spyOn(window, 'open').mockReturnValue(null); open(); fireEvent.click(await screen.findByRole('button', { name: /Send bill on WhatsApp/ }));
    await waitFor(() => expect(W.markOpened).toHaveBeenCalled()); const url = decodeURIComponent(String(op.mock.calls[0][0]));
    for (const s of ['Total Bill: ₹2,200.', 'Amount Paid: ₹1,000.', 'Remaining Balance: ₹1,200.', 'Cow milk: 20 Litres.']) expect(url).toContain(s);
    expect(A.createBillLog.mock.calls[0][0]).toMatchObject({ billId: 'bill1', language: 'en', businessId: 'b1' }); expect(W.markSent).not.toHaveBeenCalled(); op.mockRestore();
  });
  it('"Mark as sent" is a separate, explicit action', async () => {
    const msgFor = 'x'; A.loadAccount.mockResolvedValue(acct({ bills: [bill('2026-11-01')], payments: [pay('p1', 100000)] })); A.createBillLog.mockResolvedValue({ id: 'log1', bill_id: 'bill1', status: 'PENDING', message: msgFor, created_at: '' });
    const op = vi.spyOn(window, 'open').mockReturnValue(null); open(); fireEvent.click(await screen.findByRole('button', { name: /Send bill on WhatsApp/ })); await waitFor(() => expect(W.markOpened).toHaveBeenCalled());
    const msg = decodeURIComponent(String(op.mock.calls[0][0])).split('text=')[1];
    A.loadAccount.mockResolvedValue(acct({ bills: [bill('2026-11-01')], payments: [pay('p1', 100000)], logs: [{ id: 'log1', bill_id: 'bill1', status: 'OPENED', message: msg, created_at: '' }] }));
    fireEvent.click(screen.getByRole('button', { name: /Send bill on WhatsApp/ })); await waitFor(() => expect(W.markOpened).toHaveBeenCalledTimes(2)); expect(W.markSent).not.toHaveBeenCalled(); op.mockRestore();
  });
});

describe('Monthly Reports page', () => {
  const customers = [{ id: 'rahul', name: 'Rahul Sharma', cycle: 'monthly' as const, method: 'actual' as const, active: true, plans: [{ productId: 'cow', productName: 'Cow milk', unit: 'ml' as const, dailyQty: 1000, startDate: '2026-01-01', endDate: null, active: true }] },
    { id: 'daily1', name: 'Daily Dev', cycle: 'daily' as const, method: 'actual' as const, active: true, plans: [{ productId: 'cow', productName: 'Cow milk', unit: 'ml' as const, dailyQty: 500, startDate: '2026-01-01', endDate: null, active: true }] },
    { id: 'zero', name: 'Zero Zoya', cycle: 'monthly' as const, method: 'actual' as const, active: true, plans: [{ productId: 'cow', productName: 'Cow milk', unit: 'ml' as const, dailyQty: 1000, startDate: '2026-01-01', endDate: null, active: true }] }];
  const r = (id: string, c: string, day: number, status: 'DELIVERED' | 'ABSENT', qty = 0) => ({ id, customerId: c, date: `2026-12-${String(day).padStart(2, '0')}`, status });
  const items = [{ deliveryId: 'r1', productId: 'cow', productName: 'Cow milk', unit: 'ml' as const, plannedQty: 1000, actualQty: 1000, ratePaise: 6000 }, { deliveryId: 'r2', productId: 'cow', productName: 'Cow milk', unit: 'ml' as const, plannedQty: 1000, actualQty: 1000, ratePaise: 6000 }, { deliveryId: 'd1', productId: 'cow', productName: 'Cow milk', unit: 'ml' as const, plannedQty: 500, actualQty: 500, ratePaise: 6000 }];
  const load = () => A.loadReportMonth.mockResolvedValue({ customers, recs: [r('r1', 'rahul', 1, 'DELIVERED'), r('r2', 'rahul', 2, 'DELIVERED'), r('r3', 'rahul', 3, 'ABSENT'), r('d1', 'daily1', 1, 'DELIVERED')], items, bills: [{ customerId: 'rahul', id: 'b', totalPaise: 12000, paidPaise: 5000, status: 'ACTIVE' as const }] });
  const mount = () => render(<MemoryRouter><Reports /></MemoryRouter>);
  it('lists customers with zero consumption too, totals milk, and shows bill / paid / balance when a bill exists', async () => {
    load(); mount(); await screen.findByText('Zero Zoya'); expect(screen.getByText('Rahul Sharma')).toBeTruthy(); expect(screen.getByText('Daily Dev')).toBeTruthy(); expect(screen.getByText('No milk delivered', { selector: 'span' })).toBeTruthy();
    expect(screen.getAllByText('2.5 L').length).toBeGreaterThan(0); expect(screen.getByText('₹120')).toBeTruthy(); expect(screen.getByText(/Balance: ₹70/)).toBeTruthy(); expect(screen.getByText('Bill not generated')).toBeTruthy(); expect(screen.getByText(/Balance: ₹45/)).toBeTruthy();   // daily customer overall balance
  });
  it('filters Monthly / Daily and searches by name; each row opens the customer account', async () => {
    load(); mount(); await screen.findByText('Zero Zoya'); fireEvent.click(screen.getByRole('button', { name: 'Daily' })); expect(screen.queryByText('Rahul Sharma')).toBeNull(); expect(screen.getByText('Daily Dev')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Monthly' })); fireEvent.change(screen.getByPlaceholderText('Search customer name'), { target: { value: 'zoy' } }); expect(screen.queryByText('Rahul Sharma')).toBeNull();
    expect(screen.getByRole('link', { name: /Zero Zoya/ }).getAttribute('href')).toMatch(/^\/reports\/zero\?y=\d{4}&m=\d+$/);
  });
  it('changing the month reloads the report for that month', async () => {
    load(); mount(); await screen.findByText('Zero Zoya'); const before = A.loadReportMonth.mock.calls.length; fireEvent.click(screen.getByRole('button', { name: 'Previous month' })); await waitFor(() => expect(A.loadReportMonth.mock.calls.length).toBe(before + 1));
  });
});
