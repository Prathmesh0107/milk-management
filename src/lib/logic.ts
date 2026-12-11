// Pure business logic. Quantities: integer ml (loose) or integer packets. Money: integer paise.
export type Status = 'PENDING'|'DELIVERED'|'ABSENT'|'CUSTOMER_SKIP'|'PAUSED'|'NOT_VISITED';
export const STATUSES: Status[] = ['PENDING','DELIVERED','ABSENT','CUSTOMER_SKIP','PAUSED','NOT_VISITED'];
export interface Delivery { date: string; status: Status; plannedQty: number; actualQty: number; ratePaise: number; unit: 'ml'|'packet'; }

const assertInt = (n: number, what: string) => {
  if (!Number.isInteger(n) || n < 0) throw new Error(`${what} must be a non-negative integer`);
};
export function assertStatus(s: string): asserts s is Status {
  if (!STATUSES.includes(s as Status)) throw new Error(`Invalid delivery status: ${s}`);
}

/** Stock is always derived from delivery records, so edits can never double-deduct. */
export function computeStock(o: {opening:number; loaded:number; wastage:number}, ds: Pick<Delivery,'status'|'actualQty'>[], ownerApproved=false) {
  assertInt(o.opening,'opening'); assertInt(o.loaded,'loaded'); assertInt(o.wastage,'wastage');
  const available = o.opening + o.loaded;
  const delivered = ds.filter(d => d.status === 'DELIVERED').reduce((s,d) => (assertInt(d.actualQty,'quantity'), s + d.actualQty), 0);
  const remaining = available - delivered - o.wastage;
  if (remaining < 0 && !ownerApproved) throw new Error('Not enough stock for this delivery');
  return { available, delivered, wastage: o.wastage, remaining };
}

/** Line amount in paise. Loose milk: price is per litre, qty in ml. Packets: price per packet. */
export function lineAmount(qty: number, ratePaise: number, unit: 'ml'|'packet'): number {
  assertInt(qty,'quantity'); assertInt(ratePaise,'rate');
  return unit === 'ml' ? Math.round(qty * ratePaise / 1000) : qty * ratePaise;
}
export const actualConsumptionBill = (ds: Delivery[]) =>
  ds.filter(d => d.status === 'DELIVERED').reduce((s,d) => s + lineAmount(d.actualQty, d.ratePaise, d.unit), 0);
export const fixedSubscriptionBill = (feePaise: number) => (assertInt(feePaise,'fee'), feePaise); // never prorated

export function balance(billPaise: number, payments: number[]) {
  payments.forEach(p => { if (!Number.isInteger(p) || p <= 0) throw new Error('Payment must be a positive amount'); });
  const paid = payments.reduce((a,b) => a+b, 0);
  if (paid > billPaise) throw new Error('Payments exceed the bill');
  return { paid, balance: billPaise - paid };
}

/** Month summary. Future/pending days are never counted as completed. */
export function monthSummary(ds: Delivery[], today: string) {
  const past = ds.filter(d => d.date <= today);
  const count = (s: Status) => past.filter(d => d.status === s).length;
  return {
    scheduled: ds.filter(d => d.status !== 'PAUSED').length,
    delivered: count('DELIVERED'), absent: count('ABSENT'), skips: count('CUSTOMER_SKIP'), paused: count('PAUSED'),
    pending: ds.filter(d => d.status === 'PENDING').length,
    deliveredQty: past.filter(d => d.status === 'DELIVERED').reduce((s,d) => s + d.actualQty, 0),
  };
}

// ---------- WhatsApp ----------
export function normalizePhone(raw: string, defaultCc = '91'): string | null {
  let d = raw.replace(/[\s\-()]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (/^[6-9]\d{9}$/.test(d)) d = defaultCc + d;
  else if (/^0[6-9]\d{9}$/.test(d)) d = defaultCc + d.slice(1);
  if (!/^\d{8,15}$/.test(d)) return null;
  if (d.startsWith('91') && !/^91[6-9]\d{9}$/.test(d)) return null;
  return d;
}
export type Lang = 'en'|'hi'|'mr';
const T: Record<Lang,(n:string,date:string,milk:string,qty:string)=>string> = {
  en: (n,d,m,q) => `Namaste ${n} ji! 🙏\n\nYour milk delivery has been completed.\n\nDate: ${d}\nMilk: ${m}\nQuantity: ${q}\n\nThank you!`,
  hi: (n,d,m,q) => `नमस्ते ${n} जी! 🙏\n\nआपकी दूध की डिलीवरी पूरी हो गई है।\n\nतारीख: ${d}\nदूध: ${m}\nमात्रा: ${q}\n\nधन्यवाद!`,
  mr: (n,d,m,q) => `नमस्कार ${n} जी! 🙏\n\nतुमची दुधाची डिलिव्हरी पूर्ण झाली आहे.\n\nदिनांक: ${d}\nदूध: ${m}\nप्रमाण: ${q}\n\nधन्यवाद!`,
};
export const formatQty = (qty: number, unit: 'ml'|'packet', lang: Lang='en') => {
  if (unit === 'packet') return `${qty} ${lang==='en'?'packet(s)':lang==='hi'?'पैकेट':'पॅकेट'}`;
  const l = qty / 1000, lit = lang==='en'?'Litre':lang==='hi'?'लीटर':'लिटर';
  return `${Number.isInteger(l) ? l : l.toFixed(2).replace(/0+$/,'')} ${lit}`;
};
/** Date comes from the saved delivery timestamp (UTC ISO), shown in Asia/Kolkata. */
export const formatDeliveryDate = (iso: string, lang: Lang='en') =>
  new Intl.DateTimeFormat(lang==='en'?'en-IN':lang==='hi'?'hi-IN':'mr-IN', {timeZone:'Asia/Kolkata', day:'2-digit', month:'long', year:'numeric'}).format(new Date(iso));
export function buildMessage(d: {customerName:string; deliveredAt:string; milkName:string; qty:number; unit:'ml'|'packet'}, lang: Lang) {
  return T[lang](d.customerName, formatDeliveryDate(d.deliveredAt, lang), d.milkName, formatQty(d.qty, d.unit, lang));
}
export const waLink = (phone: string, message: string) => {
  const p = normalizePhone(phone); if (!p) throw new Error('Invalid WhatsApp number');
  return `https://wa.me/${p}?text=${encodeURIComponent(message)}`;
};
export type WaStatus = 'PENDING'|'OPENED'|'SENT';
export const onWhatsAppOpened = (s: WaStatus): WaStatus => (s === 'SENT' ? 'SENT' : 'OPENED'); // never SENT
export const onMarkedSent = (_s: WaStatus): WaStatus => 'SENT';                                  // explicit user action only

// ---- Stage 2 extension: multi-product WhatsApp message (existing exports unchanged) ----
export function buildMessageItems(d: {customerName:string; deliveredAt:string; items:{name:string; qty:number; unit:'ml'|'packet'}[]}, lang: Lang) {
  const items = d.items.filter(i => i.qty > 0);
  const milk = items.map(i => i.name).join(', ');
  const qty = items.map(i => formatQty(i.qty, i.unit, lang)).join(' + ');
  return T[lang](d.customerName, formatDeliveryDate(d.deliveredAt, lang), milk, qty);
}

// ---- Stage 3: per-product daily stock, built on computeStock (no second calculation system) ----
export interface StockEntryIn { opening: number; loaded: number; wastage: number; approvedNegative?: boolean }
export function aggregateStock(entries: StockEntryIn[], items: { status: Status; actualQty: number }[]) {
  const sum = (k: 'opening'|'loaded'|'wastage') => entries.reduce((s, e) => s + e[k], 0);
  const approved = entries.some(e => e.approvedNegative);
  try { return { ...computeStock({ opening: sum('opening'), loaded: sum('loaded'), wastage: sum('wastage') }, items, approved), error: null as string|null }; }
  catch (e: any) {
    const o = computeStock({ opening: sum('opening'), loaded: sum('loaded'), wastage: sum('wastage') }, items, true);
    return { ...o, error: e.message as string };   // shows true numbers plus a warning
  }
}
/** Form input -> stored integer: litres (decimal) -> ml, packets -> integer count. */
export function toStoredQty(input: number, unit: 'ml'|'packet'): number {
  if (!Number.isFinite(input) || input < 0) throw new Error('Quantity must be zero or more');
  if (unit === 'packet') { if (!Number.isInteger(input)) throw new Error('Packets must be a whole number'); return input; }
  return Math.round(input * 1000);
}
export const rupeesToPaise = (r: number) => { if (!Number.isFinite(r) || r < 0) throw new Error('Price must be zero or more'); return Math.round(r * 100); };
