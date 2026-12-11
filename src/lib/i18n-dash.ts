import type { Lang3, ResourceRegistry } from './i18n-types.ts';
// Pure data + an explicit registration function. Nothing here runs at import time.
const en = { title: 'Dashboard', day: 'Day', activeCustomers: 'Active customers', monthly: 'Monthly customers', daily: 'Daily customers', loaded: 'Milk loaded', delivered: 'Milk delivered', remaining: 'Remaining milk', wastage: 'Milk wastage',
  completed: 'Completed deliveries', pending: 'Pending deliveries', absent: 'Absent customers', skipped: 'Skipped deliveries', waPending: 'Pending WhatsApp messages', collections: 'Collections', outstanding: 'Outstanding balances', revenue: 'Revenue this month',
  quick: 'Quick actions', addCustomer: 'Add customer', addProduct: 'Add product', loadStock: "Load today's stock", generate: 'Generate delivery list', viewWa: 'View pending WhatsApp', recordPayment: 'Record payment',
  progress: 'Delivery progress', scheduled: 'Scheduled', today: 'Today', last7: 'Last 7 days', last30: 'Last 30 days', thisMonth: 'This month', custom: 'Custom', from: 'From', to: 'To', noData: 'No data for this period',
  cLoaded: 'Milk loaded vs delivered (litres)', cPackets: 'Packets loaded vs delivered (count)', cCompletion: 'Delivery completion', cRevenue: 'Daily sales (₹)', cProducts: 'Product-wise sales (₹)', cColl: 'Collections vs outstanding (₹)',
  loadedS: 'Loaded', deliveredS: 'Delivered', remainingS: 'Remaining', demoTitle: 'Demo data', demoText: 'Fills this business with sample customers, products and 7 days of history. Demo records are labelled DEMO and can be removed without touching your real data.',
  demoLoad: 'Load demo data', demoRemove: 'Remove demo data', demoConfirm: 'Remove demo data? Only records created by the demo loader will be deleted. Your real customers, products and records are kept.', demoOk: 'Demo data loaded', demoGone: 'Demo data removed', demoOn: 'Demo data is loaded',
  amount: 'Amount (₹)', customer: 'Customer', cash: 'Cash', upi: 'UPI', other: 'Other', paySaved: 'Payment recorded', loading: 'Loading…' };
const hi = { title: 'डैशबोर्ड', day: 'दिन', activeCustomers: 'सक्रिय ग्राहक', monthly: 'मासिक ग्राहक', daily: 'दैनिक ग्राहक', loaded: 'लोड किया दूध', delivered: 'डिलीवर किया दूध', remaining: 'बचा हुआ दूध', wastage: 'दूध की बर्बादी',
  completed: 'पूरी डिलीवरी', pending: 'लंबित डिलीवरी', absent: 'अनुपस्थित ग्राहक', skipped: 'छोड़ी गई डिलीवरी', waPending: 'लंबित व्हाट्सऐप संदेश', collections: 'वसूली', outstanding: 'बकाया राशि', revenue: 'इस माह की आय',
  quick: 'त्वरित कार्य', addCustomer: 'ग्राहक जोड़ें', addProduct: 'उत्पाद जोड़ें', loadStock: 'आज का स्टॉक भरें', generate: 'डिलीवरी सूची बनाएं', viewWa: 'लंबित व्हाट्सऐप देखें', recordPayment: 'भुगतान दर्ज करें',
  progress: 'डिलीवरी प्रगति', scheduled: 'निर्धारित', today: 'आज', last7: 'पिछले 7 दिन', last30: 'पिछले 30 दिन', thisMonth: 'इस माह', custom: 'कस्टम', from: 'से', to: 'तक', noData: 'इस अवधि का कोई डेटा नहीं',
  cLoaded: 'दूध लोड बनाम डिलीवर (लीटर)', cPackets: 'पैकेट लोड बनाम डिलीवर (संख्या)', cCompletion: 'डिलीवरी पूर्णता', cRevenue: 'दैनिक बिक्री (₹)', cProducts: 'उत्पाद अनुसार बिक्री (₹)', cColl: 'वसूली बनाम बकाया (₹)',
  loadedS: 'लोड', deliveredS: 'डिलीवर', remainingS: 'शेष', demoTitle: 'डेमो डेटा', demoText: 'इस व्यवसाय में नमूना ग्राहक, उत्पाद और 7 दिन का इतिहास भरता है। डेमो रिकॉर्ड पर DEMO लिखा होता है और असली डेटा को छुए बिना हटाए जा सकते हैं।',
  demoLoad: 'डेमो डेटा लोड करें', demoRemove: 'डेमो डेटा हटाएं', demoConfirm: 'डेमो डेटा हटाएं? केवल डेमो लोडर से बने रिकॉर्ड हटाए जाएंगे। आपके असली ग्राहक, उत्पाद और रिकॉर्ड सुरक्षित रहेंगे।', demoOk: 'डेमो डेटा लोड हो गया', demoGone: 'डेमो डेटा हटा दिया गया', demoOn: 'डेमो डेटा लोड है',
  amount: 'राशि (₹)', customer: 'ग्राहक', cash: 'नकद', upi: 'यूपीआई', other: 'अन्य', paySaved: 'भुगतान दर्ज हो गया', loading: 'लोड हो रहा है…' };
const mr = { title: 'डॅशबोर्ड', day: 'दिवस', activeCustomers: 'सक्रिय ग्राहक', monthly: 'मासिक ग्राहक', daily: 'दैनिक ग्राहक', loaded: 'भरलेले दूध', delivered: 'डिलिव्हर केलेले दूध', remaining: 'शिल्लक दूध', wastage: 'दुधाची नासाडी',
  completed: 'पूर्ण डिलिव्हरी', pending: 'प्रलंबित डिलिव्हरी', absent: 'गैरहजर ग्राहक', skipped: 'वगळलेल्या डिलिव्हरी', waPending: 'प्रलंबित व्हॉट्सअ‍ॅप संदेश', collections: 'वसुली', outstanding: 'थकबाकी', revenue: 'या महिन्याचे उत्पन्न',
  quick: 'झटपट कृती', addCustomer: 'ग्राहक जोडा', addProduct: 'उत्पादन जोडा', loadStock: 'आजचा साठा भरा', generate: 'डिलिव्हरी यादी तयार करा', viewWa: 'प्रलंबित व्हॉट्सअ‍ॅप पहा', recordPayment: 'पेमेंट नोंदवा',
  progress: 'डिलिव्हरी प्रगती', scheduled: 'नियोजित', today: 'आज', last7: 'मागील 7 दिवस', last30: 'मागील 30 दिवस', thisMonth: 'हा महिना', custom: 'सानुकूल', from: 'पासून', to: 'पर्यंत', noData: 'या कालावधीसाठी डेटा नाही',
  cLoaded: 'दूध भरलेले विरुद्ध डिलिव्हर (लिटर)', cPackets: 'पॅकेट भरलेले विरुद्ध डिलिव्हर (संख्या)', cCompletion: 'डिलिव्हरी पूर्तता', cRevenue: 'दैनिक विक्री (₹)', cProducts: 'उत्पादननिहाय विक्री (₹)', cColl: 'वसुली विरुद्ध थकबाकी (₹)',
  loadedS: 'भरले', deliveredS: 'डिलिव्हर', remainingS: 'शिल्लक', demoTitle: 'डेमो डेटा', demoText: 'या व्यवसायात नमुना ग्राहक, उत्पादने आणि 7 दिवसांचा इतिहास भरतो. डेमो नोंदींवर DEMO लिहिलेले असते आणि खऱ्या डेटाला हात न लावता काढता येतात.',
  demoLoad: 'डेमो डेटा लोड करा', demoRemove: 'डेमो डेटा काढा', demoConfirm: 'डेमो डेटा काढायचा? फक्त डेमो लोडरने तयार केलेल्या नोंदी हटवल्या जातील. तुमचे खरे ग्राहक, उत्पादने आणि नोंदी सुरक्षित राहतील.', demoOk: 'डेमो डेटा लोड झाला', demoGone: 'डेमो डेटा काढला', demoOn: 'डेमो डेटा लोड आहे',
  amount: 'रक्कम (₹)', customer: 'ग्राहक', cash: 'रोख', upi: 'यूपीआय', other: 'इतर', paySaved: 'पेमेंट नोंदवले', loading: 'लोड होत आहे…' };
export const dashTranslations: Record<Lang3, Record<string, unknown>> = {
  en: { dash: en, nav: { dashboard: 'Dashboard' } }, hi: { dash: hi, nav: { dashboard: 'डैशबोर्ड' } }, mr: { dash: mr, nav: { dashboard: 'डॅशबोर्ड' } } };
export function registerDashTranslations(i18n: ResourceRegistry): void {
  (Object.keys(dashTranslations) as Lang3[]).forEach(l => i18n.addResourceBundle(l, 'translation', dashTranslations[l], true, true));
}
