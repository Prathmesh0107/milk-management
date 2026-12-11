import type { ReactNode } from 'react'; import { useTranslation } from 'react-i18next';
const TONE: Record<string, string> = { PENDING: 'bg-neutral-100 text-neutral-700', DELIVERED: 'bg-green-100 text-green-800', ABSENT: 'bg-amber-100 text-amber-800',
  CUSTOMER_SKIP: 'bg-blue-100 text-blue-800', PAUSED: 'bg-neutral-100 text-neutral-600', NOT_VISITED: 'bg-red-100 text-red-800' };
export function StatusBadge({ status }: { status: string }) {
  const { t } = useTranslation(); return <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium ${TONE[status] ?? TONE.PENDING}`}>{t(`status.${status}`)}</span>;
}
export const ErrorBox = ({ children }: { children: ReactNode }) => <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{children}</p>;
export const InfoBox = ({ children }: { children: ReactNode }) => <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{children}</p>;
export const Field = ({ label, children }: { label: string; children: ReactNode }) =>
  <label className="block"><span className="mb-1 block text-sm font-medium text-neutral-700">{label}</span>{children}</label>;
export const Section = ({ title, children }: { title: string; children: ReactNode }) =>
  <section className="space-y-3"><h3 className="border-b border-neutral-200 pb-1 text-base font-semibold text-neutral-800">{title}</h3>{children}</section>;
/** Full-screen form sheet: easy on a phone, header Close always reachable, primary action pinned at the bottom. */
export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const { t } = useTranslation();
  return (<div className="fixed inset-0 z-40 flex flex-col bg-neutral-50" role="dialog" aria-modal="true" aria-label={title}>
    <header className="flex items-center justify-between gap-2 border-b border-neutral-200 bg-white px-4 py-3 pt-safe"><h2 className="min-w-0 truncate text-xl font-semibold">{title}</h2>
      <button className="btn-ghost shrink-0" onClick={onClose}>{t('ui.close')}</button></header>
    <div className="flex-1 space-y-5 overflow-y-auto p-4">{children}</div>
    {footer && <footer className="border-t border-neutral-200 bg-white p-4 pb-safe">{footer}</footer>}</div>);
}
