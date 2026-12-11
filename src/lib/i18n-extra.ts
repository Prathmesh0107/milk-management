import type { Lang3, ResourceRegistry } from './i18n-types.ts';
// Pure data + an explicit registration function. Nothing here runs at import time.
export const extraTranslations: Record<Lang3, Record<string, unknown>> = {
  en: { nav: { customers: 'Customers', products: 'Products', stock: 'Stock' }, save: 'Save', add: 'Add', cancel: 'Cancel', edit: 'Edit', activate: 'Activate', deactivate: 'Deactivate',
    form: { name: 'Name', monthly: 'Monthly', daily: 'Daily' }, stock: { available: 'Available', delivered: 'Delivered', wastage: 'Wastage', remaining: 'Remaining' } },
  hi: { nav: { customers: 'ग्राहक', products: 'उत्पाद', stock: 'स्टॉक' }, save: 'सहेजें', add: 'जोड़ें', cancel: 'रद्द करें', edit: 'बदलें', activate: 'सक्रिय करें', deactivate: 'निष्क्रिय करें',
    form: { name: 'नाम', monthly: 'मासिक', daily: 'दैनिक' }, stock: { available: 'उपलब्ध', delivered: 'डिलीवर', wastage: 'बर्बादी', remaining: 'शेष' } },
  mr: { nav: { customers: 'ग्राहक', products: 'उत्पादने', stock: 'साठा' }, save: 'जतन करा', add: 'जोडा', cancel: 'रद्द करा', edit: 'बदला', activate: 'सक्रिय करा', deactivate: 'निष्क्रिय करा',
    form: { name: 'नाव', monthly: 'मासिक', daily: 'दैनिक' }, stock: { available: 'उपलब्ध', delivered: 'डिलिव्हर', wastage: 'नासाडी', remaining: 'शिल्लक' } },
};
export function registerExtraTranslations(i18n: ResourceRegistry): void {
  (Object.keys(extraTranslations) as Lang3[]).forEach(l => i18n.addResourceBundle(l, 'translation', extraTranslations[l], true, true));
}
