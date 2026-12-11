import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { extraTranslations, registerExtraTranslations } from '../src/lib/i18n-extra.ts'; import { dashTranslations, registerDashTranslations } from '../src/lib/i18n-dash.ts';
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const keys = (o: unknown, pre = ''): string[] => typeof o === 'object' && o !== null ? Object.entries(o).flatMap(([k, v]) => keys(v, pre + k + '.')) : [pre.slice(0, -1)];

// ---- i18n registration (behavioural, with a fake registry that behaves like i18next before init) ----
function fakeI18n() { const calls: unknown[][] = []; let initialised = false;
  return { calls, init() { initialised = true; }, addResourceBundle(...a: unknown[]) { if (!initialised) throw new Error('addResourceBundle called before init'); calls.push(a); } }; }
test('importing the translation modules registers nothing (no addResourceBundle at import time)', () => assert.ok(extraTranslations.en && dashTranslations.en)); // import above succeeded with no registry present
test('registration before init is an error; after init it registers en, hi and mr deeply', () => {
  const f = fakeI18n(); assert.throws(() => registerExtraTranslations(f), /before init/);
  f.init(); registerExtraTranslations(f); registerDashTranslations(f);
  assert.deepEqual(f.calls.map(c => c[0]), ['en', 'hi', 'mr', 'en', 'hi', 'mr']); assert.ok(f.calls.every(c => c[1] === 'translation' && c[3] === true && c[4] === true));
});
test('en, hi and mr have identical translation keys (nothing lost in the refactor)', () => {
  for (const set of [extraTranslations, dashTranslations]) { const en = keys(set.en).sort(); assert.deepEqual(keys(set.hi).sort(), en); assert.deepEqual(keys(set.mr).sort(), en); }
  assert.ok(keys(dashTranslations.en).length === 59 && keys(extraTranslations.en).length === 16);
});
test('i18n.ts order: init, then extra, then dashboard, then export; no hoisted bare imports', () => {
  const s = read('src/lib/i18n.ts'); const at = (x: string) => s.indexOf(x);
  assert.ok(at('.init(') > 0 && at('.init(') < at('registerExtraTranslations(i18n);') && at('registerExtraTranslations(i18n);') < at('registerDashTranslations(i18n);') && at('registerDashTranslations(i18n);') < at('export default i18n'));
  assert.ok(!/^import ['"]\.\/i18n-(extra|dash)/m.test(s));
  for (const f of ['i18n-extra', 'i18n-dash']) { const t = read(`src/lib/${f}.ts`); assert.ok(!/from 'i18next'/.test(t)); assert.ok(t.split('\n').filter(l => l.includes('addResourceBundle(')).every(l => /^\s+/.test(l))); }
});

// ---- SQL: STATIC checks of the migration text (the function has NOT been executed) ----
const sql = read('supabase/migrations/002_demo_batches.sql');
const rm = sql.slice(sql.indexOf('function public.remove_demo_data'), sql.indexOf('revoke all on function load_demo_data')).split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
test('remove_demo_data checks every required non-demo reference before any delete', () => {
  for (const frag of ['delivery_items i join delivery_records d', 'whatsapp_logs w join delivery_records d', 'whatsapp_logs w join customers c', 'monthly_bill_items bi join monthly_bills m',
    'monthly_bill_items bi join products p', 'payments p join customers c', 'payments p join monthly_bills m', 'payments p join delivery_records d', 'delivery_records d join customers c',
    'delivery_items i join products p', 'customer_product_plans l join customers c', 'customer_product_plans l join products p', 'stock_entries s join products p', 'monthly_bills m join customers c'])
    assert.ok(rm.includes(frag), frag);
  assert.ok(rm.indexOf('raise exception \'Cannot remove') > 0 && rm.indexOf("raise exception 'Cannot remove") < rm.indexOf('delete from'));
});
test('remove_demo_data deletes only batch-tagged rows, children first, never truncates', () => {
  const dels = rm.split('\n').filter(l => /^\s*delete from/.test(l)); assert.equal(dels.length, 10);
  assert.ok(dels.every(l => l.includes('demo_batch_id = b') && l.includes('business_id = p_business')));
  assert.deepEqual(dels.map(l => l.match(/delete from (\w+)/)![1]), ['whatsapp_logs','payments','monthly_bill_items','monthly_bills','delivery_items','delivery_records','stock_entries','customer_product_plans','customers','products']);
  assert.ok(!/truncate/i.test(rm)); assert.ok(!/delete from whatsapp_logs[^;]*\bin \(select/i.test(rm));
});
