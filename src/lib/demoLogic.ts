export type WaStatus = 'PENDING' | 'OPENED' | 'SENT';
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
/** Deterministic spread of demo WhatsApp states: today pending/opened, yesterday mostly sent, older all sent. */
export function demoWaStatus(daysAgo: number, index: number): WaStatus {
  if (daysAgo <= 0) return index % 2 === 0 ? 'PENDING' : 'OPENED';
  if (daysAgo === 1) return index % 3 === 0 ? 'PENDING' : 'SENT';
  return 'SENT';
}
export const isDemoPhone = (p: string) => /^\+9199999000\d{2}$/.test(p);
