import test from 'node:test'; import assert from 'node:assert/strict';
import * as L from '../src/lib/logic.ts';
const d = (date:string,status:L.Status,q:number,rate=6000,unit:'ml'|'packet'='ml'):L.Delivery =>
  ({date,status,plannedQty:1000,actualQty:q,ratePaise:rate,unit});
const stock = (ds:any[]) => L.computeStock({opening:0,loaded:100000,wastage:0}, ds);

test('1 load 100L deliver 70L -> 30L', () => assert.equal(stock([d('1','DELIVERED',70000)]).remaining, 30000));
test('2 absent does not reduce stock', () => assert.equal(stock([d('1','ABSENT',0)]).remaining, 100000));
test('3 customer skip does not reduce stock', () => assert.equal(stock([d('1','CUSTOMER_SKIP',0)]).remaining, 100000));
test('4 delivering 2L updates stock', () => assert.equal(stock([d('1','DELIVERED',2000)]).remaining, 98000));
test('5 editing a delivery does not double-deduct', () => {
  const rec = d('1','DELIVERED',1000); assert.equal(stock([rec]).remaining, 99000);
  rec.actualQty = 1500; assert.equal(stock([rec]).remaining, 98500);
});
test('5b negative stock blocked unless owner approved', () => {
  assert.throws(() => L.computeStock({opening:0,loaded:1000,wastage:0},[d('1','DELIVERED',2000)]));
  assert.equal(L.computeStock({opening:0,loaded:1000,wastage:0},[d('1','DELIVERED',2000)],true).remaining, -1000);
});
test('6 actual-consumption billing', () => {
  const ds = [...Array(25)].map((_,i)=>d(`2026-12-${i+1}`,'DELIVERED',1000)); ds.push(d('x','ABSENT',0));
  assert.equal(L.actualConsumptionBill(ds), 25*6000);
  assert.equal(L.lineAmount(500,6000,'ml'), 3000);
  assert.equal(L.lineAmount(3,2800,'packet'), 8400);
});
test('7 fixed subscription independent of deliveries', () => assert.equal(L.fixedSubscriptionBill(150000), 150000));
test('8 partial payments balance', () => {
  assert.deepEqual(L.balance(150000,[60000,40000]), {paid:100000, balance:50000});
  assert.throws(() => L.balance(1000,[2000]));
});
test('9 calendar counts only actual deliveries, ignores future pending', () => {
  const ds = [d('2026-12-01','DELIVERED',1000), d('2026-12-02','ABSENT',0), d('2026-12-03','CUSTOMER_SKIP',0),
              d('2026-12-04','PAUSED',0), d('2026-12-09','PENDING',0), d('2026-12-10','DELIVERED',1000)];
  const s = L.monthSummary(ds,'2026-12-08');
  assert.deepEqual([s.delivered,s.absent,s.skips,s.paused,s.pending,s.deliveredQty],[1,1,1,1,1,1000]);
});
const rec = {customerName:'Rahul', deliveredAt:'2026-12-07T20:00:00Z', milkName:'Buffalo', qty:1000, unit:'ml' as const};
test('10 message date comes from record, in Asia/Kolkata', () => {
  assert.match(L.buildMessage(rec,'en'), /08 December 2026/); // 20:00Z = 01:30 IST next day
});
test('11 en/hi/mr templates', () => {
  assert.match(L.buildMessage(rec,'en'), /Namaste Rahul ji[\s\S]*1 Litre/);
  assert.match(L.buildMessage(rec,'hi'), /नमस्ते Rahul जी[\s\S]*1 लीटर/);
  assert.match(L.buildMessage(rec,'mr'), /नमस्कार Rahul जी[\s\S]*1 लिटर/);
});
test('12 opening WhatsApp never marks Sent', () => {
  assert.equal(L.onWhatsAppOpened('PENDING'),'OPENED'); assert.equal(L.onWhatsAppOpened('OPENED'),'OPENED');
  assert.equal(L.onMarkedSent('OPENED'),'SENT');
});
test('wa.me link format and phone validation', () => {
  assert.match(L.waLink('+91 98765 43210','hi there'), /^https:\/\/wa\.me\/919876543210\?text=hi%20there$/);
  assert.equal(L.normalizePhone('12345'), null);
  assert.equal(L.normalizePhone('+14155550123'), '14155550123');
  assert.throws(() => L.waLink('abc','x'));
});
test('invalid status rejected', () => assert.throws(() => L.assertStatus('DONE')));

test('S3 aggregateStock sums entries; absent/skip/pending excluded', () => {
  const r = L.aggregateStock([{opening:0,loaded:50000,wastage:500},{opening:0,loaded:10000,wastage:0}],
    [{status:'DELIVERED',actualQty:20000},{status:'ABSENT',actualQty:0},{status:'CUSTOMER_SKIP',actualQty:5000},{status:'PENDING',actualQty:5000}]);
  assert.deepEqual([r.available,r.delivered,r.wastage,r.remaining,r.error],[60000,20000,500,39500,null]);
});
test('S3 aggregateStock flags overdraw instead of hiding it', () => {
  const r = L.aggregateStock([{opening:0,loaded:1000,wastage:0}],[{status:'DELIVERED',actualQty:3000}]);
  assert.equal(r.remaining,-2000); assert.ok(r.error);
  assert.equal(L.aggregateStock([{opening:0,loaded:1000,wastage:0,approvedNegative:true}],[{status:'DELIVERED',actualQty:3000}]).error ?? null, null);
});
test('S3 quantity/price conversion', () => {
  assert.equal(L.toStoredQty(1.5,'ml'),1500); assert.equal(L.toStoredQty(2,'packet'),2);
  assert.throws(() => L.toStoredQty(1.5,'packet')); assert.throws(() => L.toStoredQty(-1,'ml'));
  assert.equal(L.rupeesToPaise(60.5),6050);
});
