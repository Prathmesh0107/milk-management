-- Behavioural tests for migrations 001-004. Every check raises an exception on failure; the script stops at the first failure.
\o /dev/null
create schema t;
create table t.log(n serial, label text);
grant usage on schema t to authenticated, anon; grant all on t.log to authenticated; grant usage on sequence t.log_n_seq to authenticated;
create function t.ok(c boolean, label text) returns void language plpgsql as $$ begin
  if c is not true then raise exception 'FAIL: %', label; end if; insert into t.log(label) values (label); end $$;
create function t.fails(q text, pat text, label text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then
    if sqlerrm ~* pat then insert into t.log(label) values (label); return; end if;
    raise exception 'FAIL: % (wrong error: %)', label, sqlerrm; end;
  raise exception 'FAIL: % (expected an error, none raised)', label; end $$;
create function t.as_admin() returns void language plpgsql as $$ begin reset role; end $$;
create function t.as_user(u uuid) returns void language plpgsql as $$ begin reset role; set role authenticated; perform set_config('request.jwt.claim.sub', u::text, false); end $$;

insert into auth.users(id,email) values ('11111111-1111-1111-1111-111111111111','owner'),('22222222-2222-2222-2222-222222222222','worker'),('33333333-3333-3333-3333-333333333333','owner2');
select t.as_user('11111111-1111-1111-1111-111111111111');
select create_business('Dairy','Owner') as biz \gset
select t.as_admin();
insert into business_members(business_id,user_id,full_name,role) values (:'biz','22222222-2222-2222-2222-222222222222','Worker','worker');

-- products / customers / deliveries (as the owner, through RLS)
select t.as_user('11111111-1111-1111-1111-111111111111');
insert into products(business_id,name,unit,price_paise) values (:'biz','Cow','ml',6000),(:'biz','Buffalo','ml',8000);
select id as cow from products where name='Cow' \gset
select id as buf from products where name='Buffalo' \gset
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle,billing_method,language) values
  (:'biz','Rahul Sharma','+919999900001','+919999900001','Plot 1','monthly','actual','hi'),
  (:'biz','Daily Dev','+919999900003','+919999900003','Plot 3','daily','actual','en');
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle,billing_method,fixed_fee_paise,language) values (:'biz','Fixed Fan','+919999900002','+919999900002','Plot 2','monthly','fixed',150000,'mr');
select id as c1 from customers where name='Rahul Sharma' \gset
select id as c2 from customers where name='Fixed Fan' \gset
select id as c3 from customers where name='Daily Dev' \gset
select t.ok((select count(*) from customer_subscriptions where customer_id=:'c2')=1, 'a new fixed-fee customer gets one history row');

select t.as_admin();
select to_char(date_trunc('month', ist_today() - interval '1 month'),'YYYY-MM-DD')::date as pm \gset
select extract(year from :'pm'::date)::int as py, extract(month from :'pm'::date)::int as pmn \gset
-- c1: previous month. Cow 1 L on days 1-20 (rate 60/L), buffalo 500 ml on days 1-25 (rate 80/L), 26-27 ABSENT, 28 PENDING, rest CUSTOMER_SKIP
insert into delivery_records(business_id,customer_id,delivery_date,status,delivered_at)
select :'biz', :'c1', (:'pm'::date + (g-1)), case when g<=25 then 'DELIVERED' when g in (26,27) then 'ABSENT' when g=28 then 'PENDING' else 'CUSTOMER_SKIP' end,
       case when g<=25 then now() end
from generate_series(1, extract(day from (:'pm'::date + interval '1 month' - interval '1 day'))::int) g;
insert into delivery_items(business_id,delivery_id,product_id,planned_qty,actual_qty,rate_paise,unit)
select :'biz', r.id, :'cow', 1000, case when r.status='DELIVERED' and extract(day from r.delivery_date)<=20 then 1000 else 0 end, 6000, 'ml' from delivery_records r where r.customer_id=:'c1';
insert into delivery_items(business_id,delivery_id,product_id,planned_qty,actual_qty,rate_paise,unit)
select :'biz', r.id, :'buf', 500, case when r.status='DELIVERED' then 500 else 0 end, 8000, 'ml' from delivery_records r where r.customer_id=:'c1';
-- c2 (fixed fee 1500): 10 delivered, 5 absent
insert into delivery_records(business_id,customer_id,delivery_date,status) select :'biz', :'c2', (:'pm'::date + (g-1)), case when g<=10 then 'DELIVERED' else 'ABSENT' end from generate_series(1,15) g;
insert into delivery_items(business_id,delivery_id,product_id,planned_qty,actual_qty,rate_paise,unit)
select :'biz', r.id, :'cow', 1000, case when r.status='DELIVERED' then 1000 else 0 end, 6000, 'ml' from delivery_records r where r.customer_id=:'c2';

select t.as_user('11111111-1111-1111-1111-111111111111');
-- ===== billing period rules
select t.fails(format('select generate_monthly_bill(%L, extract(year from ist_today())::int, extract(month from ist_today())::int)', :'c1'), 'not finished yet', 'current month cannot be generated');
select t.ok((select (preview_monthly_bill(:'c1', extract(year from ist_today())::int, extract(month from ist_today())::int)->>'is_estimate')::boolean), 'current month preview is labelled an estimate');
select t.fails(format('select preview_monthly_bill(%L, extract(year from ist_today())::int, extract(month from ist_today())::int+1)', :'c1'), 'invalid month|future month', 'future month refused');
select t.ok(not (preview_monthly_bill(:'c1', :py, :pmn)->>'is_estimate')::boolean, 'closed month preview is not an estimate');
select t.ok((preview_monthly_bill(:'c1', :py, :pmn)->>'total_paise')::int = 220000, 'preview: 20 L x 60 + 12.5 L x 80 = Rs 2,200');
select t.ok((preview_monthly_bill(:'c1', :py, :pmn)->>'delivered_days')::int = 25, 'multi-product days count once: 25 delivered days');
select t.fails(format('select generate_monthly_bill(%L, %s, %s)', :'c1', :py, :pmn), 'still Pending', 'pending days block generation');
select t.fails(format('select generate_monthly_bill(%L, extract(year from ist_today())::int, 1)', :'c3'), 'only for monthly|not finished|Nothing', 'daily customers get no monthly bill');
select t.as_admin(); update delivery_records set status='ABSENT' where customer_id=:'c1' and status='PENDING'; select t.as_user('11111111-1111-1111-1111-111111111111');

-- ===== generation, duplicate prevention, freezing
select generate_monthly_bill(:'c1', :py, :pmn)->>'bill_id' as bill1 \gset
select t.ok((select total_paise from monthly_bills where id=:'bill1')=220000, 'bill generated: Rs 2,200');
select t.ok((select customer_name from monthly_bills where id=:'bill1')='Rahul Sharma', 'customer name frozen on bill');
select t.ok((select count(*) from monthly_bill_items where bill_id=:'bill1')=2, 'two product lines');
select t.ok((generate_monthly_bill(:'c1', :py, :pmn)->>'already_exists')::boolean, 'second generate returns already_exists');
select t.ok((select count(*) from monthly_bills where customer_id=:'c1' and bill_month=:'pm')=1, 'exactly one bill per customer-month');
select t.fails(format($$insert into monthly_bills(business_id,customer_id,bill_month,method,total_paise) values (%L,%L,%L,'actual',5)$$, :'biz', :'c1', :'pm'), 'row-level security|duplicate key', 'direct bill insert refused (RLS / unique)');
update monthly_bills set total_paise=1 where id=:'bill1';
select t.ok((select total_paise from monthly_bills where id=:'bill1')=220000, 'manager UPDATE on a bill changes nothing (no update policy)');
select t.as_admin();
select t.fails(format('update monthly_bills set total_paise=1 where id=%L', :'bill1'), 'frozen', 'bill frozen even for superuser path');
select t.fails(format('delete from monthly_bills where id=%L', :'bill1'), 'cannot be deleted', 'bill delete refused');
select t.fails(format('update monthly_bill_items set rate_paise=1 where bill_id=%L', :'bill1'), 'frozen', 'bill lines frozen');
-- historical price snapshot: change today's product price and a delivery rate; bill unchanged
update products set price_paise=9999 where id=:'cow'; update products set name='Cow (renamed)' where id=:'cow';
select t.ok((select total_paise from monthly_bills where id=:'bill1')=220000 and (select count(*) from monthly_bill_items where bill_id=:'bill1' and product_name='Cow')=1, 'price/name change does not alter the bill');
select t.as_user('11111111-1111-1111-1111-111111111111');

-- ===== fixed subscription
select t.ok((preview_monthly_bill(:'c2', :py, :pmn)->>'total_paise')::int = 150000, 'fixed fee billed, absent days do not reduce it');
update customers set fixed_fee_paise=180000 where id=:'c2';
select t.ok((select count(*) from customer_subscriptions where customer_id=:'c2')=2, 'fee change appends history');
select t.ok((preview_monthly_bill(:'c2', :py, :pmn)->>'total_paise')::int = 150000, 'past month still uses the OLD fee after a change');
select t.ok((preview_monthly_bill(:'c2', extract(year from ist_today())::int, extract(month from ist_today())::int)->>'total_paise')::int = 180000, 'current month uses the NEW fee');
select generate_monthly_bill(:'c2', :py, :pmn)->>'bill_id' as bill2 \gset
select t.ok((select subscription_paise from monthly_bills where id=:'bill2')=150000, 'fixed bill stores frozen subscription');
update customers set fixed_fee_paise=250000 where id=:'c2';
select t.ok((select total_paise from monthly_bills where id=:'bill2')=150000, 'later fee change never alters a generated bill');
update customer_subscriptions set amount_paise=1 where customer_id=:'c2';
select t.ok((select count(*) from customer_subscriptions where customer_id=:'c2' and amount_paise=1)=0, 'manager UPDATE on subscription history changes nothing');
select t.as_admin();
select t.fails(format('update customer_subscriptions set amount_paise=1 where customer_id=%L', :'c2'), 'append-only', 'subscription history append-only (trigger)');
select t.as_user('11111111-1111-1111-1111-111111111111');

-- ===== payments: partial, full, excess, idempotency, roles
select record_payment(:'bill1', 100000, 'cash', ist_today(), null, null, 'k1')->>'balance_paise' as b1 \gset
select t.ok(:b1::int=120000, 'payment 1 (Rs 1,000): balance Rs 1,200');
select t.ok((record_payment(:'bill1', 100000, 'cash', ist_today(), null, null, 'k1')->>'duplicate')::boolean, 'same key = duplicate, returned not repeated');
select t.ok((select count(*) from payments where bill_id=:'bill1')=1, 'duplicate request created no second payment');
select record_payment(:'bill1', 70000, 'upi', ist_today(), 'UPI123', null, 'k2');
select t.fails(format($$select record_payment(%L, 60000, 'cash', ist_today(), null, null, 'k3')$$, :'bill1'), 'more than the outstanding', 'excess payment refused');
select t.fails(format($$select record_payment(%L, 0, 'cash', ist_today(), null, null, 'k4')$$, :'bill1'), 'more than zero', 'zero payment refused');
select t.fails(format($$select record_payment(%L, 100, 'cash', ist_today()+1, null, null, 'k5')$$, :'bill1'), 'future', 'future-dated payment refused');
select t.fails(format($$select record_payment(%L, 100, 'card', ist_today(), null, null, 'k6')$$, :'bill1'), 'Invalid payment method', 'unknown method refused');
select record_payment(:'bill1', 50000, 'other', ist_today(), null, null, 'k7');
select t.ok((select balance_paise from monthly_bill_balances where bill_id=:'bill1')=0 and (select payment_status from monthly_bill_balances where bill_id=:'bill1')='PAID', '3 partial payments (1000+700+500) = PAID, outstanding 0');
select t.fails(format($$select record_payment(%L, 1, 'cash', ist_today(), null, null, 'k8')$$, :'bill1'), 'more than the outstanding', 'nothing can be paid on a fully paid bill');
select t.fails(format($$select record_payment(%L, 1, 'cash', ist_today(), null, null, 'k2')$$, :'bill2'), 'different payment', 'idempotency key cannot be reused for another bill');
-- bypass attempts
select t.fails(format($$insert into payments(business_id,customer_id,bill_id,amount_paise,method,idempotency_key) values (%L,%L,%L,1,'cash','x1')$$, :'biz', :'c2', :'bill2'), 'row-level security', 'manager cannot insert a bill payment directly');
update payments set amount_paise=1 where bill_id=:'bill1';
select t.ok((select count(*) from payments where bill_id=:'bill1' and amount_paise=1)=0, 'manager UPDATE on payments changes nothing');
select t.as_user('22222222-2222-2222-2222-222222222222');
select t.fails(format($$select record_payment(%L, 100, 'cash', ist_today(), null, null, 'w1')$$, :'bill2'), 'Not allowed', 'worker cannot record bill payment through RPC');
select t.fails(format($$insert into payments(business_id,customer_id,bill_id,amount_paise,method,idempotency_key) values (%L,%L,%L,1,'cash','w2')$$, :'biz', :'c2', :'bill2'), 'row-level security', 'worker cannot insert a bill payment directly');
select t.fails(format($$select generate_monthly_bill(%L, %s, %s)$$, :'c1', :py, :pmn), 'Not allowed', 'worker cannot generate bills');
-- existing daily-customer payment paths keep working
select t.as_user('11111111-1111-1111-1111-111111111111');
insert into payments(business_id,customer_id,amount_paise,method,paid_on,idempotency_key) values (:'biz', :'c3', 5000, 'cash', ist_today(), 'daily-1');
select t.ok((select count(*) from payments where customer_id=:'c3')=1, 'daily customer: customer-level payment still works (owner)');
select t.as_user('22222222-2222-2222-2222-222222222222');
insert into payments(business_id,customer_id,amount_paise,method,paid_on,idempotency_key) values (:'biz', :'c3', 2500, 'upi', ist_today(), 'daily-2');
select t.ok((select count(*) from payments where customer_id=:'c3')=2, 'daily customer: worker can still collect a payment');
select t.fails(format($$insert into payments(business_id,customer_id,amount_paise,method,paid_on,idempotency_key) values (%L,%L,100,'cash',ist_today(),'daily-1')$$, :'biz', :'c3'), 'duplicate key', 'duplicate daily payment key refused');
select t.as_user('11111111-1111-1111-1111-111111111111');

-- ===== reversals and voiding
select t.fails(format($$select void_monthly_bill(%L,'oops')$$, :'bill1'), 'Reverse the payments', 'cannot void a bill that has payments');
select id as pay2 from payments where idempotency_key='k2' \gset
select reverse_payment(:'pay2','entered twice');
select t.ok((select balance_paise from monthly_bill_balances where bill_id=:'bill1')=70000, 'reversed payment returns to the balance (history kept)');
select t.fails(format($$select reverse_payment(%L,'again')$$, :'pay2'), 'already reversed', 'a payment can be reversed once');
select t.ok((select count(*) from payments where bill_id=:'bill1')=3, 'reversal never deletes the payment row');
delete from payment_reversals where payment_id=:'pay2';
select t.ok((select count(*) from payment_reversals where payment_id=:'pay2')=1, 'manager DELETE on reversals changes nothing');
select t.as_admin();
select t.fails(format('delete from payment_reversals where payment_id=%L', :'pay2'), 'append-only', 'reversal append-only trigger works on a table without demo_batch_id data');
select t.as_user('11111111-1111-1111-1111-111111111111');
select void_monthly_bill(:'bill2','wrong customer');
select generate_monthly_bill(:'c2', :py, :pmn)->>'bill_id' as bill2b \gset
select t.ok(:'bill2b' <> :'bill2', 'voided bill can be re-issued as a new bill');

-- ===== tenant isolation
select t.as_user('33333333-3333-3333-3333-333333333333');
select create_business('Other Dairy','Owner2') as biz2 \gset
select t.ok((select count(*) from monthly_bills)=0 and (select count(*) from payments)=0 and (select count(*) from customers)=0, 'other business sees none of these bills, payments or customers');
select t.fails(format($$select record_payment(%L, 1, 'cash', ist_today(), null, null, 'zz')$$, :'bill1'), 'Not allowed', 'other business cannot pay this bill');
select t.fails(format('select generate_monthly_bill(%L, %s, %s)', :'c1', :py, :pmn), 'Not allowed', 'other business cannot bill this customer');

-- ===== demo data: load, reverse a demo payment, change a demo fixed fee, WhatsApp bill log, then remove everything
select load_demo_data(:'biz2');
select id as dpay from payments where bill_id is not null limit 1 \gset
select reverse_payment(:'dpay','demo reversal');
select id as dcust from customers where billing_method='fixed' limit 1 \gset
update customers set fixed_fee_paise=170000 where id=:'dcust';
select t.ok((select count(*) from customer_subscriptions where demo_batch_id is not null)>=5, 'demo subscription rows are tagged with the demo batch');
select id as dbill, customer_id as dbc from monthly_bills limit 1 \gset
insert into whatsapp_logs(business_id,bill_id,customer_id,language,message) values (:'biz2', :'dbill', :'dbc', 'en', 'bill msg');
select t.ok((select demo_batch_id is not null from whatsapp_logs where bill_id=:'dbill'), 'bill WhatsApp log inherits the demo batch');
select (remove_demo_data(:'biz2')->>'removed')::boolean as removed \gset
select t.ok(:'removed', 'remove_demo_data succeeds after a payment reversal, a fee change and a bill WhatsApp log');
select t.ok((select count(*) from customers)=0 and (select count(*) from payments)=0 and (select count(*) from payment_reversals)=0 and (select count(*) from customer_subscriptions)=0 and (select count(*) from whatsapp_logs)=0, 'all demo rows (incl. reversals, subscriptions) are gone');
select t.as_user('11111111-1111-1111-1111-111111111111');
select t.ok((select count(*) from monthly_bills where business_id=:'biz')=3, 'the real business data was untouched by demo removal');

select t.as_admin();
\o
\pset tuples_only on
select 'SQL CHECKS PASSED: ' || count(*) from t.log;
