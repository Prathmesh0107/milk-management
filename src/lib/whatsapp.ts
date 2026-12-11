import { supabase } from './supabase'; import { waLink, onWhatsAppOpened, onMarkedSent, type WaStatus } from './logic';
export interface WaLog { id: string; status: WaStatus; message: string }
/** Opens WhatsApp with the prefilled message. Status becomes OPENED (never SENT) - the user must confirm separately. */
export async function openWhatsApp(log: WaLog, number: string): Promise<void> {
  const url = waLink(number, log.message);                       // throws if the number is invalid
  window.open(url, '_blank', 'noopener');                         // open first, in the tap's own event, so phone browsers do not block it
  const { error } = await supabase.from('whatsapp_logs').update({ status: onWhatsAppOpened(log.status), opened_at: new Date().toISOString() }).eq('id', log.id);
  if (error) throw new Error(error.message);
}
export async function markSent(log: WaLog, userId: string): Promise<void> {
  const { error } = await supabase.from('whatsapp_logs').update({ status: onMarkedSent(log.status), sent_at: new Date().toISOString(), sent_by: userId }).eq('id', log.id);
  if (error) throw new Error(error.message);
}
/** Records that WhatsApp was opened (OPENED, never SENT). The window is opened by the caller inside the tap, before any network wait. */
export async function markOpened(log: WaLog): Promise<void> {
  const { error } = await supabase.from('whatsapp_logs').update({ status: onWhatsAppOpened(log.status), opened_at: new Date().toISOString() }).eq('id', log.id);
  if (error) throw new Error(error.message);
}
