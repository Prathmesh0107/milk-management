import { useTranslation } from 'react-i18next';
export default function LanguageSelect({ className = '' }: { className?: string }) {
  const { t, i18n } = useTranslation();
  return (<select aria-label={t('ui.language')} className={`input w-auto min-w-0 py-2 ${className}`} value={i18n.language}
    onChange={e => { void i18n.changeLanguage(e.target.value); localStorage.setItem('lang', e.target.value); }}>
    <option value="en">English</option><option value="hi">हिन्दी</option><option value="mr">मराठी</option></select>);
}
