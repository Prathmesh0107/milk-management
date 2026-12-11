import i18n from 'i18next'; import { initReactI18next } from 'react-i18next';
import { registerExtraTranslations } from './i18n-extra.ts'; import { registerDashTranslations } from './i18n-dash.ts'; import { registerUiTranslations } from './i18n-ui.ts';
const r = (en: any, hi: any, mr: any) => ({ en: { translation: en }, hi: { translation: hi }, mr: { translation: mr } });
const s = (a:string[]) => ({ PENDING:a[0], DELIVERED:a[1], ABSENT:a[2], CUSTOMER_SKIP:a[3], PAUSED:a[4], NOT_VISITED:a[5] });
// 1) initialise with base resources (initAsync:false keeps this synchronous (i18next 26) so the store exists immediately)
void i18n.use(initReactI18next).init({ initImmediate: false, lng: localStorage.getItem('lang') ?? 'en', fallbackLng: 'en', interpolation: { escapeValue: false },
  resources: r(
   { nav:{deliveries:'Today\'s Deliveries', whatsapp:'WhatsApp', logout:'Log out'}, generate:'Generate Today\'s Delivery List', delivered:'Delivered', absent:'Absent', skip:'Skip',
     sendWa:'Send on WhatsApp', markSent:'Mark as Sent', pendingMsgs:'You have {{n}} WhatsApp delivery messages pending.', status: s(['Pending','Delivered','Customer Absent','Customer Requested Skip','Delivery Paused','Not Visited']),
     login:'Log in', email:'Email', password:'Password', register:'Create account', noWa:'No valid WhatsApp number' },
   { nav:{deliveries:'आज की डिलीवरी', whatsapp:'व्हाट्सऐप', logout:'लॉग आउट'}, generate:'आज की डिलीवरी सूची बनाएं', delivered:'डिलीवर हुआ', absent:'अनुपस्थित', skip:'छोड़ें',
     sendWa:'व्हाट्सऐप पर भेजें', markSent:'भेजा हुआ चिह्नित करें', pendingMsgs:'{{n}} व्हाट्सऐप डिलीवरी संदेश बाकी हैं।', status: s(['लंबित','डिलीवर हुआ','ग्राहक अनुपस्थित','ग्राहक ने छोड़ा','डिलीवरी रुकी','नहीं गए']),
     login:'लॉग इन', email:'ईमेल', password:'पासवर्ड', register:'खाता बनाएं', noWa:'वैध व्हाट्सऐप नंबर नहीं' },
   { nav:{deliveries:'आजची डिलिव्हरी', whatsapp:'व्हॉट्सअ‍ॅप', logout:'लॉग आउट'}, generate:'आजची डिलिव्हरी यादी तयार करा', delivered:'डिलिव्हर झाले', absent:'गैरहजर', skip:'वगळा',
     sendWa:'व्हॉट्सअ‍ॅपवर पाठवा', markSent:'पाठवले म्हणून चिन्हांकित करा', pendingMsgs:'{{n}} व्हॉट्सअ‍ॅप डिलिव्हरी संदेश प्रलंबित आहेत.', status: s(['प्रलंबित','डिलिव्हर झाले','ग्राहक गैरहजर','ग्राहकाने वगळले','डिलिव्हरी थांबली','भेट दिली नाही']),
     login:'लॉग इन', email:'ईमेल', password:'पासवर्ड', register:'खाते तयार करा', noWa:'वैध व्हॉट्सअ‍ॅप क्रमांक नाही' }) });
// 2) then register the extra bundles, 3) then the dashboard bundles, 4) then export the initialised instance
registerExtraTranslations(i18n);
registerDashTranslations(i18n);
registerUiTranslations(i18n);
export default i18n;
