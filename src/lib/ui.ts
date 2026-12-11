// Small pure helpers for the simplified UI (all testable without React).
export type UiLang = 'en' | 'hi' | 'mr';
export const greetingKey = (hour: number): 'morning' | 'afternoon' | 'evening' => (hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening');
/** Hour (0-23) on the Asia/Kolkata clock. */
export const istHour = (d: Date = new Date()): number => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(d)) % 24;
export const uiLang = (l: string): UiLang => (l === 'hi' || l === 'mr' ? l : 'en');
/** 12-digit +91 numbers are shown as the 10-digit mobile number; anything else is shown as digits. */
export function formatMobile(phone: string): string { const d = phone.replace(/\D/g, ''); return d.length === 12 && d.startsWith('91') ? d.slice(2) : d; }
/** Short quantity for cards: 1 L, 500 ml, 1.5 L, 2 packets. Loose milk and packets are never combined. */
export function formatQtyShort(qty: number, unit: 'ml' | 'packet', lang: UiLang = 'en'): string {
  if (unit === 'packet') return `${qty} ${lang === 'en' ? (qty === 1 ? 'packet' : 'packets') : lang === 'hi' ? 'पैकेट' : 'पॅकेट'}`;
  if (qty >= 1000) return `${parseFloat((qty / 1000).toFixed(2))} L`;
  return `${qty} ml`;
}
/** Stored integer -> text for a quantity input (litres for loose milk, count for packets). */
export const qtyToInput = (qty: number, unit: 'ml' | 'packet'): string => (unit === 'ml' ? String(parseFloat((qty / 1000).toFixed(3))) : String(qty));
export function longDate(date: string, lang: UiLang = 'en'): string {
  const loc = lang === 'en' ? 'en-IN' : `${lang}-IN`;
  return new Intl.DateTimeFormat(loc, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${date}T00:00:00Z`));
}
