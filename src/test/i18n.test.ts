import { describe, it, expect } from 'vitest';
import i18n from '../lib/i18n';   // the real, initialised instance (base + extra + dashboard bundles registered)

const expected: Record<string, Record<string, string>> = {
  en: { login: 'Log in', 'nav.customers': 'Customers', 'stock.remaining': 'Remaining', 'dash.title': 'Dashboard', 'status.DELIVERED': 'Delivered', 'ui.nav.more': 'More', 'ui.home.remaining': 'Remaining' },
  hi: { login: 'लॉग इन', 'nav.customers': 'ग्राहक', 'stock.remaining': 'शेष', 'dash.title': 'डैशबोर्ड', 'status.DELIVERED': 'डिलीवर हुआ', 'ui.nav.more': 'और', 'ui.home.remaining': 'शेष' },
  mr: { login: 'लॉग इन', 'nav.customers': 'ग्राहक', 'stock.remaining': 'शिल्लक', 'dash.title': 'डॅशबोर्ड', 'status.DELIVERED': 'डिलिव्हर झाले', 'ui.nav.more': 'आणखी', 'ui.home.remaining': 'शिल्लक' },
};
describe('real i18next instance', () => {
  it('is initialised', () => expect(i18n.isInitialized).toBe(true));
  for (const lng of ['en', 'hi', 'mr']) {
    it(`has base, extra and dashboard resources for ${lng}`, () => {
      expect(i18n.hasResourceBundle(lng, 'translation')).toBe(true);
      for (const [key, text] of Object.entries(expected[lng])) {
        expect(i18n.getResource(lng, 'translation', key)).toBe(text);   // stored resource
        expect(i18n.t(key, { lng })).toBe(text);                        // resolved through t()
      }
    });
  }
  it('switches language', async () => { await i18n.changeLanguage('mr'); expect(i18n.t('dash.title')).toBe('डॅशबोर्ड'); await i18n.changeLanguage('en'); });
});
