import test from 'node:test'; import assert from 'node:assert/strict';
import * as D from '../src/lib/dashboard.ts'; import { demoWaStatus, daysBetween, isDemoPhone } from '../src/lib/demoLogic.ts'; import { normalizePhone } from '../src/lib/logic.ts';
const P: D.ProductRow[] = [{id:'cow',name:'Cow',unit:'ml'},{id:'pk',name:'Packet',unit:'packet'}];
const it = (o: Partial<D.ItemRow>): D.ItemRow => ({product_id:'cow',customer_id:'c1',delivery_date:'2026-12-09',status:'DELIVERED',planned_qty:1000,actual_qty:1000,rate_paise:6000,unit:'ml',...o});
const st = (o: Partial<D.StockRow>): D.StockRow => ({entry_date:'2026-12-09',product_id:'cow',opening_qty:0,loaded_qty:50000,wastage_qty:0,approved_negative:false,...o});

test('customer totals count only active customers', () => assert.deepEqual(
  D.customerTotals([{id:'1',billing_cycle:'monthly',active:true},{id:'2',billing_cycle:'daily',active:true},{id:'3',billing_cycle:'monthly',active:false}]), {active:2,monthly:1,daily:1}));
test('delivery stats: absent/skipped/pending are not delivered; paused not scheduled', () => {
  const s = D.deliveryStats([{status:'DELIVERED'},{status:'ABSENT'},{status:'CUSTOMER_SKIP'},{status:'PENDING'},{status:'PAUSED'},{status:'NOT_VISITED'}]);
  assert.deepEqual([s.total,s.scheduled,s.delivered,s.absent,s.skipped,s.pending,s.paused,s.completionPct],[6,5,1,1,1,1,1,20]);
});
test('stock summary keeps litres and packets separate; absent/skip/pending never deducted', () => {
  const s = D.stockSummary(P, [st({}), st({product_id:'pk',loaded_qty:40})], [it({actual_qty:20000}), it({status:'ABSENT',actual_qty:0}), it({status:'CUSTOMER_SKIP',actual_qty:5000}), it({status:'PENDING',actual_qty:5000}),
    it({product_id:'pk',unit:'packet',actual_qty:10,rate_paise:3000})]);
  assert.deepEqual([s.ml.loaded,s.ml.delivered,s.ml.remaining],[50000,20000,30000]);
  assert.deepEqual([s.packet.loaded,s.packet.delivered,s.packet.remaining],[40,10,30]);   // 30 packets never merged into 30000 ml
});
test('stock summary flags overdraw', () => assert.equal(D.stockSummary(P,[st({loaded_qty:1000})],[it({actual_qty:3000})]).ml.warnings, 1));
test('product-wise sales: delivered only, per unit', () => {
  const r = D.productSales([it({actual_qty:1500}), it({status:'ABSENT',actual_qty:0}), it({product_id:'pk',unit:'packet',actual_qty:3,rate_paise:3000})], P);
  assert.deepEqual(r.map(x => [x.name,x.unit,x.qty,x.amount_paise]), [['Cow','ml',1500,9000],['Packet','packet',3,9000]]);
});
test('monthly revenue groups by delivery date month', () => assert.deepEqual(
  D.revenueByMonth([it({delivery_date:'2026-11-30'}), it({delivery_date:'2026-12-01'}), it({delivery_date:'2026-12-02',status:'ABSENT'})]), {'2026-11':6000,'2026-12':6000}));
test('outstanding: bills + daily delivered value - payments, never negative', () => {
  const customers: D.CustomerRow[] = [{id:'m',billing_cycle:'monthly',active:true},{id:'d',billing_cycle:'daily',active:true},{id:'x',billing_cycle:'monthly',active:true}];
  const r = D.outstandingBalances({customers, bills:[{customer_id:'m',total_paise:150000},{customer_id:'x',total_paise:1000}],
    payments:[{customer_id:'m',amount_paise:100000,paid_on:'a'},{customer_id:'x',amount_paise:5000,paid_on:'a'}],
    items:[it({customer_id:'d'}), it({customer_id:'m'})]});   // monthly customer's unbilled delivery is not outstanding yet
  assert.deepEqual(r.perCustomer, {m:50000,d:6000,x:0}); assert.equal(r.total, 56000);
});
test('collections for a date', () => assert.equal(D.collections([{customer_id:'a',amount_paise:500,paid_on:'2026-12-09'},{customer_id:'a',amount_paise:300,paid_on:'2026-12-08'}],'2026-12-09'),500));
test('pending WhatsApp counts pending and opened, not sent', () => assert.equal(D.pendingWhatsApp([{status:'PENDING'},{status:'OPENED'},{status:'SENT'}]),2));
test('date ranges', () => {
  assert.deepEqual(D.dateRange('7d','2026-12-09'),{from:'2026-12-03',to:'2026-12-09'});
  assert.deepEqual(D.dateRange('30d','2026-12-09'),{from:'2026-11-10',to:'2026-12-09'});
  assert.deepEqual(D.dateRange('month','2026-12-09'),{from:'2026-12-01',to:'2026-12-09'});
  assert.deepEqual(D.dateRange('today','2026-12-09'),{from:'2026-12-09',to:'2026-12-09'});
  assert.throws(() => D.dateRange('custom','2026-12-09',{from:'2026-12-10',to:'2026-12-01'}));
  assert.throws(() => D.dateRange('custom','2026-12-09'));
  assert.equal(D.eachDate('2026-02-27','2026-03-02').length, 4);
  assert.ok(D.inRange('2026-12-05', {from:'2026-12-03',to:'2026-12-09'}) && !D.inRange('2026-12-02',{from:'2026-12-03',to:'2026-12-09'}));
});
test('daily series uses each day\'s own records only', () => {
  const recs: D.RecordRow[] = [{id:'1',customer_id:'c',delivery_date:'2026-12-08',status:'DELIVERED'},{id:'2',customer_id:'c',delivery_date:'2026-12-09',status:'ABSENT'}];
  const s = D.dailySeries(['2026-12-08','2026-12-09'], recs, [it({delivery_date:'2026-12-08',actual_qty:2000}), it({delivery_date:'2026-12-09',status:'ABSENT',actual_qty:0})],
    [st({entry_date:'2026-12-08'}), st({entry_date:'2026-12-09'})], P);
  assert.deepEqual(s.map(x => [x.deliveredMl,x.delivered,x.absent,x.revenuePaise]), [[2000,1,0,12000],[0,0,1,0]]);
});
test('demo WhatsApp states: never all sent today; opened is not sent', () => {
  assert.deepEqual([demoWaStatus(0,0),demoWaStatus(0,1),demoWaStatus(1,0),demoWaStatus(1,1),demoWaStatus(5,3)],['PENDING','OPENED','PENDING','SENT','SENT']);
  assert.equal(daysBetween('2026-12-03','2026-12-09'), 6);
});
test('demo phones are fictional but valid for WhatsApp links', () => {
  const p = '+919999900007'; assert.ok(isDemoPhone(p)); assert.equal(normalizePhone(p), '919999900007'); assert.ok(!isDemoPhone('+919876543210'));
});
