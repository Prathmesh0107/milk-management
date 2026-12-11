-- Stage 4: demo-data batches. Run AFTER 001. UNTESTED against a live database.
-- Every demo row carries demo_batch_id, so demo and real records can never be confused.
-- load_demo_data / remove_demo_data are owner-only, business-scoped SECURITY DEFINER functions (no service-role key in the browser).
create table demo_batches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete restrict,
  created_by uuid references auth.users(id), created_at timestamptz not null default now(), removed_at timestamptz);
create unique index demo_one_active_batch on demo_batches(business_id) where removed_at is null;  -- duplicate-run protection
alter table demo_batches enable row level security;
create policy demo_batches_r on demo_batches for select to authenticated using (is_member(business_id));  -- writes only via the RPCs

do $$ declare t text; begin
  foreach t in array array['customers','products','customer_product_plans','stock_entries','delivery_records','delivery_items',
                           'whatsapp_logs','monthly_bills','monthly_bill_items','payments'] loop
    execute format('alter table %I add column demo_batch_id uuid references demo_batches(id) on delete restrict', t);
    execute format('create index on %I(demo_batch_id) where demo_batch_id is not null', t);
  end loop; end $$;

create or replace function public.load_demo_data(p_business uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); b uuid; d0 date := (now() at time zone 'Asia/Kolkata')::date; m0 date := date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date;
  members uuid[]; nm int; cid uuid; i int; ph text; pid uuid;
  p_cow_l uuid; p_buf_l uuid; p_cow_p uuid; p_buf_p uuid; p_cust uuid;
  names text[] := array['Rahul Sharma','Amit Patil','Sneha Kulkarni','Vikram Deshmukh','Priya Jadhav','Suresh Pawar','Anita More','Rajesh Gaikwad','Kavita Shinde','Manoj Kale','Pooja Chavan','Sanjay Bhosale','Meera Joshi','Ganesh Salunkhe','Sunita Mane','Deepak Thorat','Rekha Kadam','Nitin Jagtap','Lata Wagh','Ashok Pawar','Swati Nikam','Yogesh Raut','Shital Sawant','Prakash Bansode','Asha Waghmare'];
  areas text[] := array['Shivaji Nagar','Gandhi Chowk','Ausa Road','Market Yard','Station Road'];
begin
  if uid is null or not is_owner(p_business) then raise exception 'Only the business owner can load demo data'; end if;
  insert into demo_batches(business_id, created_by) values (p_business, uid)
    on conflict (business_id) where removed_at is null do nothing returning id into b;
  if b is null then   -- idempotent: already loaded
    select id into b from demo_batches where business_id = p_business and removed_at is null;
    return jsonb_build_object('created', false, 'batch_id', b);
  end if;
  -- only real, active members of THIS business are used as workers (no invented users)
  select coalesce(array_agg(user_id order by created_at, id), '{}') into members from business_members where business_id = p_business and active;
  nm := cardinality(members); if nm = 0 then raise exception 'No active staff in this business'; end if;

  insert into products(business_id,name,category,unit,packet_ml,price_paise,demo_batch_id) values
    (p_business,'Demo: Cow milk (loose)','Cow','ml',null,6000,b), (p_business,'Demo: Buffalo milk (loose)','Buffalo','ml',null,8000,b),
    (p_business,'Demo: Cow milk 500 ml packet','Cow','packet',500,3000,b), (p_business,'Demo: Buffalo milk 500 ml packet','Buffalo','packet',500,4000,b),
    (p_business,'Demo: A2 desi cow milk (loose)','Custom','ml',null,11000,b);
  select id into p_cow_l from products where business_id=p_business and name='Demo: Cow milk (loose)';
  select id into p_buf_l from products where business_id=p_business and name='Demo: Buffalo milk (loose)';
  select id into p_cow_p from products where business_id=p_business and name='Demo: Cow milk 500 ml packet';
  select id into p_buf_p from products where business_id=p_business and name='Demo: Buffalo milk 500 ml packet';
  select id into p_cust  from products where business_id=p_business and name='Demo: A2 desi cow milk (loose)';

  for i in 1..25 loop   -- 15 monthly (5 fixed-fee), 10 daily; fictional test numbers +91 99999000NN
    ph := '+9199999000' || lpad(i::text, 2, '0');
    insert into customers(business_id,name,phone,whatsapp,address,area,landmark,language,billing_cycle,billing_method,fixed_fee_paise,assigned_worker,paused_from,created_by,demo_batch_id)
    values (p_business, names[i], ph, ph, 'Plot '||(10+i)||', '||areas[1+i%5]||', Latur', areas[1+i%5], 'Near temple', (array['mr','hi','en'])[1+i%3],
      case when i <= 15 then 'monthly' else 'daily' end, case when i between 11 and 15 then 'fixed' else 'actual' end,
      case when i between 11 and 15 then 150000 end, members[1+i%nm], case when i = 14 then d0 - 3 end, uid, b) returning id into cid;
    pid := case i%4 when 0 then p_cow_l when 1 then p_buf_l when 2 then p_cow_p else p_buf_p end;
    insert into customer_product_plans(business_id,customer_id,product_id,daily_qty,price_paise,start_date,demo_batch_id)
      select p_business, cid, id, case when unit='ml' then 500*(1+i%3) else 1+i%3 end, price_paise, d0-30, b from products where id = pid;
    if i%3 = 0 then insert into customer_product_plans(business_id,customer_id,product_id,daily_qty,price_paise,start_date,demo_batch_id) select p_business,cid,id,500,price_paise,d0-30,b from products where id=p_cust; end if;
    if i%5 = 0 and pid <> p_cow_l then insert into customer_product_plans(business_id,customer_id,product_id,daily_qty,price_paise,start_date,demo_batch_id) select p_business,cid,id,500,price_paise,d0-30,b from products where id=p_cow_l; end if;
  end loop;

  -- 7 days: DELIVERED / ABSENT / CUSTOMER_SKIP / NOT_VISITED / PAUSED; today mostly PENDING
  insert into delivery_records(business_id,customer_id,delivery_date,status,worker_id,delivered_at,marked_by,demo_batch_id)
  select p_business, x.id, x.d, x.st, x.assigned_worker,
         case when x.st = 'DELIVERED' then (x.d + time '06:30' + (x.n||' minutes')::interval) at time zone 'Asia/Kolkata' end,
         case when x.st <> 'PENDING' then uid end, b
  from (select c.id, c.assigned_worker, right(c.phone,2)::int n, d::date d,
          case when c.paused_from is not null and d::date >= c.paused_from then 'PAUSED'
               when d::date = d0 then case when right(c.phone,2)::int <= 6 then 'DELIVERED' else 'PENDING' end
               else case (right(c.phone,2)::int*7 + (d0 - d::date)*3) % 20 when 14 then 'ABSENT' when 15 then 'ABSENT' when 16 then 'ABSENT'
                    when 17 then 'CUSTOMER_SKIP' when 18 then 'CUSTOMER_SKIP' when 19 then 'NOT_VISITED' else 'DELIVERED' end end st
        from customers c, generate_series(d0-6, d0, interval '1 day') d where c.demo_batch_id = b) x;

  insert into delivery_items(business_id,delivery_id,product_id,planned_qty,actual_qty,rate_paise,unit,demo_batch_id)
  select p_business, r.id, pl.product_id, pl.daily_qty,
    case when r.status='DELIVERED' then pl.daily_qty + case when (right(c.phone,2)::int + (d0 - r.delivery_date)) % 9 = 0 then (case when pr.unit='ml' then 500 else 1 end) else 0 end else 0 end,
    pl.price_paise, pr.unit, b
  from delivery_records r join customers c on c.id = r.customer_id join customer_product_plans pl on pl.customer_id = c.id join products pr on pr.id = pl.product_id
  where r.demo_batch_id = b;

  -- stock: loaded covers everything planned (incl. today's pending) + wastage, rounded up; so remaining = loaded - delivered - wastage >= 0
  insert into stock_entries(business_id,entry_date,product_id,worker_id,opening_qty,loaded_qty,wastage_qty,notes,created_by,demo_batch_id)
  select p_business, x.d, x.product_id, members[1], 0, (ceil((x.need + x.w)::numeric / x.step) * x.step)::int, x.w, 'Demo stock', uid, b
  from (select r.delivery_date d, i.product_id,
          coalesce(sum(greatest(i.planned_qty, i.actual_qty)) filter (where r.status <> 'PAUSED'), 0)::int need,
          case when i.unit='ml' then 500*((d0 - r.delivery_date)%3) else (d0 - r.delivery_date)%2 end w,
          case when i.unit='ml' then 5000 else 5 end step
        from delivery_records r join delivery_items i on i.delivery_id = r.id where r.demo_batch_id = b group by r.delivery_date, i.product_id, i.unit) x
  where x.need > 0;

  -- monthly bills for the current month (frozen item rates). Line amounts rounded per delivery line, matching logic.ts.
  insert into monthly_bills(business_id,customer_id,bill_month,method,total_paise,generated_by,demo_batch_id)
  select p_business, c.id, m0, c.billing_method, case when c.billing_method='fixed' then c.fixed_fee_paise else 0 end, uid, b
  from customers c where c.demo_batch_id = b and c.billing_cycle = 'monthly';
  insert into monthly_bill_items(business_id,bill_id,product_id,qty,rate_paise,unit,amount_paise,demo_batch_id)
  select p_business, mb.id, i.product_id, sum(i.actual_qty)::int, i.rate_paise, i.unit,
         sum(case when i.unit='ml' then round(i.actual_qty * i.rate_paise / 1000.0) else i.actual_qty * i.rate_paise end)::int, b
  from monthly_bills mb join delivery_records r on r.customer_id = mb.customer_id and r.status = 'DELIVERED' and r.delivery_date >= mb.bill_month and r.delivery_date <= d0
  join delivery_items i on i.delivery_id = r.id where mb.demo_batch_id = b and mb.method = 'actual'
  group by mb.id, i.product_id, i.rate_paise, i.unit having sum(i.actual_qty) > 0;
  update monthly_bills mb set total_paise = coalesce((select sum(amount_paise) from monthly_bill_items bi where bi.bill_id = mb.id), 0) where mb.demo_batch_id = b and mb.method = 'actual';

  -- payments: monthly bills fully / half / not paid; daily customers pay on alternate days
  insert into payments(business_id,customer_id,bill_id,amount_paise,method,paid_on,idempotency_key,recorded_by,demo_batch_id)
  select p_business, y.customer_id, y.id, y.amt, case when y.n%2=0 then 'upi' else 'cash' end, d0-1, 'demo:'||b||':bill:'||y.id, uid, b
  from (select mb.id, mb.customer_id, right(c.phone,2)::int n,
          case right(c.phone,2)::int % 3 when 0 then mb.total_paise when 1 then mb.total_paise/2 else 0 end amt
        from monthly_bills mb join customers c on c.id = mb.customer_id where mb.demo_batch_id = b) y where y.amt > 0;
  insert into payments(business_id,customer_id,delivery_id,amount_paise,method,paid_on,idempotency_key,recorded_by,demo_batch_id)
  select p_business, r.customer_id, r.id, sum(case when i.unit='ml' then round(i.actual_qty*i.rate_paise/1000.0) else i.actual_qty*i.rate_paise end)::int,
         'cash', r.delivery_date, 'demo:'||b||':del:'||r.id, uid, b
  from delivery_records r join customers c on c.id = r.customer_id join delivery_items i on i.delivery_id = r.id
  where r.demo_batch_id = b and r.status = 'DELIVERED' and c.billing_cycle = 'daily' and (d0 - r.delivery_date) % 2 = 1
  group by r.id, r.customer_id, r.delivery_date having sum(i.actual_qty*i.rate_paise) > 0;

  return jsonb_build_object('created', true, 'batch_id', b);   -- WhatsApp rows are added by the app with the shared message templates
end $$;

create or replace function public.remove_demo_data(p_business uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
-- One function call = one transaction: any exception rolls everything back, so a refusal (or error) deletes nothing.
declare b uuid; r record; blockers text[] := '{}';
begin
  if auth.uid() is null or not is_owner(p_business) then raise exception 'Only the business owner can remove demo data'; end if;
  select id into b from demo_batches where business_id = p_business and removed_at is null for update;  -- serialises concurrent removals
  if b is null then return jsonb_build_object('removed', false, 'reason', 'No demo data is loaded'); end if;

  -- Step 1: refuse if ANY non-demo row references a demo row. Nothing has been deleted yet.
  for r in
    select 'delivery item(s) on demo deliveries' as label, count(*) as n from delivery_items i join delivery_records d on d.id = i.delivery_id where d.demo_batch_id = b and i.demo_batch_id is distinct from b
    union all select 'WhatsApp log(s) on demo deliveries', count(*) from whatsapp_logs w join delivery_records d on d.id = w.delivery_id where d.demo_batch_id = b and w.demo_batch_id is distinct from b
    union all select 'WhatsApp log(s) for demo customers', count(*) from whatsapp_logs w join customers c on c.id = w.customer_id where c.demo_batch_id = b and w.demo_batch_id is distinct from b
    union all select 'bill item(s) on demo bills', count(*) from monthly_bill_items bi join monthly_bills m on m.id = bi.bill_id where m.demo_batch_id = b and bi.demo_batch_id is distinct from b
    union all select 'bill item(s) for demo products', count(*) from monthly_bill_items bi join products p on p.id = bi.product_id where p.demo_batch_id = b and bi.demo_batch_id is distinct from b
    union all select 'bill(s) for demo customers', count(*) from monthly_bills m join customers c on c.id = m.customer_id where c.demo_batch_id = b and m.demo_batch_id is distinct from b
    union all select 'payment(s) for demo customers', count(*) from payments p join customers c on c.id = p.customer_id where c.demo_batch_id = b and p.demo_batch_id is distinct from b
    union all select 'payment(s) on demo bills', count(*) from payments p join monthly_bills m on m.id = p.bill_id where m.demo_batch_id = b and p.demo_batch_id is distinct from b
    union all select 'payment(s) on demo deliveries', count(*) from payments p join delivery_records d on d.id = p.delivery_id where d.demo_batch_id = b and p.demo_batch_id is distinct from b
    union all select 'delivery record(s) for demo customers', count(*) from delivery_records d join customers c on c.id = d.customer_id where c.demo_batch_id = b and d.demo_batch_id is distinct from b
    union all select 'delivery item(s) for demo products', count(*) from delivery_items i join products p on p.id = i.product_id where p.demo_batch_id = b and i.demo_batch_id is distinct from b
    union all select 'product plan(s) for demo customers', count(*) from customer_product_plans l join customers c on c.id = l.customer_id where c.demo_batch_id = b and l.demo_batch_id is distinct from b
    union all select 'product plan(s) for demo products', count(*) from customer_product_plans l join products p on p.id = l.product_id where p.demo_batch_id = b and l.demo_batch_id is distinct from b
    union all select 'stock entr(ies) for demo products', count(*) from stock_entries s join products p on p.id = s.product_id where p.demo_batch_id = b and s.demo_batch_id is distinct from b
  loop
    if r.n > 0 then blockers := blockers || (r.n::text || ' ' || r.label); end if;
  end loop;
  if cardinality(blockers) > 0 then
    raise exception 'Cannot remove demo data. Nothing was deleted. Real records are linked to demo records: %', array_to_string(blockers, '; ');
  end if;

  -- Step 2: delete only rows tagged with THIS batch (and this business), children before parents. No truncate.
  delete from whatsapp_logs        where demo_batch_id = b and business_id = p_business;
  delete from payments             where demo_batch_id = b and business_id = p_business;
  delete from monthly_bill_items   where demo_batch_id = b and business_id = p_business;
  delete from monthly_bills        where demo_batch_id = b and business_id = p_business;
  delete from delivery_items       where demo_batch_id = b and business_id = p_business;
  delete from delivery_records     where demo_batch_id = b and business_id = p_business;
  delete from stock_entries        where demo_batch_id = b and business_id = p_business;
  delete from customer_product_plans where demo_batch_id = b and business_id = p_business;
  delete from customers            where demo_batch_id = b and business_id = p_business;
  delete from products             where demo_batch_id = b and business_id = p_business;
  update demo_batches set removed_at = now() where id = b;
  return jsonb_build_object('removed', true, 'batch_id', b);
end $$;

revoke all on function load_demo_data(uuid), remove_demo_data(uuid) from public, anon;
grant execute on function load_demo_data(uuid), remove_demo_data(uuid) to authenticated;
