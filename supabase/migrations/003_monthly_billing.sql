-- Stage 5: monthly billing, payments, subscriptions, bill WhatsApp logs. Run AFTER 001 and 002.
-- UNTESTED against a live database (no Postgres available when this was written). Run in the Supabase SQL Editor, then run the checks at the bottom.
-- Design rules:
--   * Money is integer paise; quantities are integer ml (loose) or integer packets. No floating point anywhere.
--   * Bills are created ONLY by generate_monthly_bill() and are frozen afterwards (only ACTIVE -> VOID is possible).
--   * Payments are append-only. Corrections use payment_reversals (auditable), never UPDATE/DELETE.
--   * Rows tagged with demo_batch_id (migration 002) stay exempt from the freeze/append-only triggers so load_demo_data / remove_demo_data keep working.
--   * Every new column is nullable or defaulted, so load_demo_data from 002 still inserts valid rows.

create or replace function public.ist_today() returns date language sql stable as
$$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- ---------- 1. monthly_bills: frozen snapshot columns, status, duplicate protection ----------
alter table monthly_bills
  add column status text not null default 'ACTIVE' check (status in ('ACTIVE','VOID')),
  add column customer_name text, add column customer_whatsapp text,
  add column customer_language text check (customer_language in ('en','hi','mr')),
  add column delivered_days integer check (delivered_days >= 0),
  add column absent_days integer check (absent_days >= 0),
  add column skip_days integer check (skip_days >= 0),
  add column subscription_paise integer check (subscription_paise >= 0),   -- frozen fee for method = 'fixed'
  add column notes text,
  add column voided_at timestamptz, add column voided_by uuid references auth.users(id), add column void_reason text,
  add column bill_year integer generated always as (extract(year from bill_month)::integer) stored,
  add column bill_month_no integer generated always as (extract(month from bill_month)::integer) stored;
-- bill_month (always the 1st) + bill_year + bill_month_no = billing period; created_at = generation date; generated_by = responsible user.

-- 001 had UNIQUE (business_id, customer_id, bill_month). Replace it with "one ACTIVE bill per customer per month" so a wrongly generated bill can be voided and re-issued.
do $$ declare c text; begin
  select conname into c from pg_constraint
   where conrelid = 'public.monthly_bills'::regclass and contype = 'u'
     and (select array_agg(attname::text order by attname::text) from pg_attribute where attrelid = conrelid and attnum = any(conkey)) = array['bill_month','business_id','customer_id'];
  if c is not null then execute format('alter table monthly_bills drop constraint %I', c); end if;
end $$;
create unique index monthly_bills_one_active on monthly_bills(business_id, customer_id, bill_month) where status = 'ACTIVE';
create index monthly_bills_period on monthly_bills(business_id, bill_month);

alter table monthly_bill_items
  add column product_name text,                 -- frozen: renaming a product never changes an old bill
  add column packet_ml integer check (packet_ml > 0),   -- frozen packet volume (kept separate from qty)
  add column billed boolean not null default true;      -- false = informational quantity line on a fixed-subscription bill
create index monthly_bill_items_bill on monthly_bill_items(bill_id);

-- Bills are written only by the RPC below (SECURITY DEFINER). Remove direct client insert/update.
drop policy if exists monthly_bills_i on monthly_bills;
drop policy if exists monthly_bills_u on monthly_bills;
drop policy if exists monthly_bill_items_i on monthly_bill_items;
drop policy if exists monthly_bill_items_u on monthly_bill_items;

-- ---------- 2. payments: reference + notes, reversals, append-only ----------
alter table payments add column reference text, add column notes text;
create index payments_bill on payments(bill_id) where bill_id is not null;

create table payment_reversals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete restrict,
  payment_id uuid not null unique references payments(id) on delete restrict,   -- a payment can be reversed once
  reason text not null check (length(btrim(reason)) > 0),
  reversed_by uuid references auth.users(id), reversed_at timestamptz not null default now());
alter table payment_reversals enable row level security;
create policy payment_reversals_r on payment_reversals for select to authenticated using (is_member(business_id));   -- writes only via reverse_payment()

-- ---------- 3. fixed-subscription history (append-only, effective-dated) ----------
create table customer_subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete restrict,
  customer_id uuid not null references customers(id) on delete restrict,
  amount_paise integer not null check (amount_paise > 0),
  effective_from date not null,
  active boolean not null default true,        -- a newer row with active = false ends the subscription
  notes text, created_by uuid references auth.users(id), created_at timestamptz not null default now());
create index on customer_subscriptions(customer_id, effective_from desc);
alter table customer_subscriptions enable row level security;
create policy customer_subscriptions_r on customer_subscriptions for select to authenticated using (is_member(business_id));
create policy customer_subscriptions_i on customer_subscriptions for insert to authenticated with check (is_manager(business_id));   -- no update/delete: history is kept

-- ---------- 4. WhatsApp logs can belong to a bill instead of a delivery ----------
alter table whatsapp_logs alter column delivery_id drop not null;          -- UNIQUE(delivery_id) stays; NULLs are allowed many times
alter table whatsapp_logs add column bill_id uuid references monthly_bills(id) on delete restrict;
alter table whatsapp_logs add constraint whatsapp_logs_one_target check ((delivery_id is not null) <> (bill_id is not null));
create index on whatsapp_logs(business_id, bill_id) where bill_id is not null;

-- check_same_business (001) learns about bill_id and ignores NULL references (behaviour for existing columns is unchanged).
create or replace function public.check_same_business() returns trigger language plpgsql set search_path = public as $$
declare pb uuid; ref uuid := (to_jsonb(new)->>tg_argv[0])::uuid;
begin
  if ref is null then return new; end if;
  if tg_argv[0] = 'customer_id' then select business_id into pb from customers where id = ref;
  elsif tg_argv[0] = 'delivery_id' then select business_id into pb from delivery_records where id = ref;
  elsif tg_argv[0] = 'bill_id' then select business_id into pb from monthly_bills where id = ref; end if;
  if pb is distinct from new.business_id then raise exception 'Cross-business reference blocked'; end if; return new; end $$;
create trigger t_mb_c  before insert or update on monthly_bills         for each row execute function check_same_business('customer_id');
create trigger t_cs_c  before insert or update on customer_subscriptions for each row execute function check_same_business('customer_id');
create trigger t_py_b  before insert or update on payments               for each row execute function check_same_business('bill_id');
create trigger t_wl_b  before insert or update on whatsapp_logs          for each row execute function check_same_business('bill_id');

create or replace function public.wa_bill_customer() returns trigger language plpgsql set search_path = public as $$
begin
  if new.bill_id is not null and not exists (select 1 from monthly_bills b where b.id = new.bill_id and b.customer_id = new.customer_id) then
    raise exception 'WhatsApp message customer does not match the bill'; end if;
  return new; end $$;
create trigger t_wl_bc before insert or update on whatsapp_logs for each row execute function wa_bill_customer();

-- ---------- 5. snapshot fill, freeze and append-only triggers ----------
create or replace function public.bill_fill_snapshot() returns trigger language plpgsql set search_path = public as $$
begin
  if new.customer_name is null then
    select c.name, c.whatsapp, c.language into new.customer_name, new.customer_whatsapp, new.customer_language from customers c where c.id = new.customer_id; end if;
  return new; end $$;
create trigger t_mb_snapshot before insert on monthly_bills for each row execute function bill_fill_snapshot();

create or replace function public.bill_item_fill_snapshot() returns trigger language plpgsql set search_path = public as $$
begin
  if new.product_name is null then select p.name, p.packet_ml into new.product_name, new.packet_ml from products p where p.id = new.product_id; end if;
  return new; end $$;
create trigger t_mbi_snapshot before insert on monthly_bill_items for each row execute function bill_item_fill_snapshot();

create or replace function public.bill_freeze() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.demo_batch_id is not null then return old; end if;            -- demo rows only (remove_demo_data)
    raise exception 'A generated bill cannot be deleted. Void it instead.';
  end if;
  if old.demo_batch_id is not null then return new; end if;              -- load_demo_data fills totals after inserting items
  if old.status = 'ACTIVE' and new.status = 'VOID'
     and (to_jsonb(new) - 'status' - 'voided_at' - 'voided_by' - 'void_reason') = (to_jsonb(old) - 'status' - 'voided_at' - 'voided_by' - 'void_reason') then
    return new; end if;
  raise exception 'A generated bill is frozen and cannot be changed';
end $$;
create trigger t_mb_freeze before update or delete on monthly_bills for each row execute function bill_freeze();

create or replace function public.bill_item_freeze() returns trigger language plpgsql set search_path = public as $$
begin
  if old.demo_batch_id is not null then return case when tg_op = 'DELETE' then old else new end; end if;
  raise exception 'Bill lines are frozen and cannot be changed';
end $$;
create trigger t_mbi_freeze before update or delete on monthly_bill_items for each row execute function bill_item_freeze();

create or replace function public.append_only() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' and old.demo_batch_id is not null then return old; end if;   -- remove_demo_data
  raise exception '% is append-only. Use a reversal or adjustment instead.', tg_table_name;
end $$;
create trigger t_py_append  before update or delete on payments         for each row execute function append_only();
create trigger t_pr_append  before update or delete on payment_reversals for each row execute function append_only();
create trigger t_cs_append  before update or delete on customer_subscriptions for each row execute function append_only();

-- Paid so far = payments on the bill that have not been reversed.
create or replace function public.bill_paid_paise(p_bill uuid) returns integer language sql stable as $$
  select coalesce(sum(p.amount_paise), 0)::integer from payments p
   where p.bill_id = p_bill and not exists (select 1 from payment_reversals r where r.payment_id = p.id) $$;

-- Database-level guard: even a direct INSERT cannot overpay a bill. Locks the bill row so two simultaneous payments are serialised.
create or replace function public.payment_guard() returns trigger language plpgsql set search_path = public as $$
declare b monthly_bills;
begin
  if new.demo_batch_id is not null then return new; end if;
  if new.paid_on > ist_today() then raise exception 'Payment date cannot be in the future'; end if;
  if new.bill_id is null then return new; end if;                         -- daily-customer / customer-level payments keep working
  select * into b from monthly_bills where id = new.bill_id for update;
  if b.id is null or b.business_id <> new.business_id or b.customer_id <> new.customer_id then raise exception 'Payment does not match the bill'; end if;
  if b.status <> 'ACTIVE' then raise exception 'This bill is void'; end if;
  if bill_paid_paise(b.id) + new.amount_paise > b.total_paise then raise exception 'Payment is more than the outstanding balance'; end if;
  return new; end $$;
create trigger t_py_guard before insert on payments for each row execute function payment_guard();

-- ---------- 6. balances view (RLS applies: security_invoker) ----------
create view monthly_bill_balances with (security_invoker = true) as
select b.id as bill_id, b.business_id, b.customer_id, b.bill_month, b.status, b.total_paise,
       coalesce(p.paid, 0)::integer as paid_paise,
       (b.total_paise - coalesce(p.paid, 0))::integer as balance_paise,
       case when b.status = 'VOID' then 'VOID' when coalesce(p.paid, 0) <= 0 then 'UNPAID' when coalesce(p.paid, 0) >= b.total_paise then 'PAID' else 'PARTIAL' end as payment_status
from monthly_bills b
left join lateral (select sum(py.amount_paise) as paid from payments py
                    where py.bill_id = b.id and not exists (select 1 from payment_reversals r where r.payment_id = py.id)) p on true;

-- ---------- 7. billing calculation (internal) ----------
-- Fee for a billing month: latest ACTIVE subscription row effective on or before the month's last day.
-- A customer with no subscription rows at all falls back to customers.fixed_fee_paise (older data / demo data).
create or replace function public._compute_bill(p_customer uuid, p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c customers; m_end date := (p_month + interval '1 month' - interval '1 day')::date; lines jsonb; fee integer; has_hist boolean; total integer := 0;
        dd integer; ab integer; sk integer; pend integer; existing uuid;
begin
  select * into c from customers where id = p_customer;
  if c.id is null then raise exception 'Customer not found'; end if;
  if c.billing_cycle <> 'monthly' then raise exception 'Monthly bills are only for monthly customers'; end if;

  -- Only DELIVERED records with actual quantity count. Grouped by product + frozen delivery rate, rounded once per group (half-up, integer arithmetic).
  select coalesce(jsonb_agg(jsonb_build_object('product_id', x.product_id, 'product_name', x.name, 'unit', x.unit, 'packet_ml', x.packet_ml,
           'qty', x.qty, 'rate_paise', x.rate_paise, 'amount_paise', x.amount) order by x.name, x.rate_paise), '[]'::jsonb) into lines
  from (select i.product_id, p.name, i.unit, p.packet_ml, i.rate_paise, sum(i.actual_qty)::integer as qty,
               case when i.unit = 'ml' then ((sum(i.actual_qty)::bigint * i.rate_paise + 500) / 1000)::integer else (sum(i.actual_qty)::bigint * i.rate_paise)::integer end as amount
        from delivery_records r join delivery_items i on i.delivery_id = r.id join products p on p.id = i.product_id
        where r.business_id = c.business_id and r.customer_id = p_customer and r.status = 'DELIVERED'
          and r.delivery_date between p_month and m_end and i.actual_qty > 0
        group by i.product_id, p.name, i.unit, p.packet_ml, i.rate_paise) x;

  select count(*) filter (where status = 'DELIVERED'), count(*) filter (where status = 'ABSENT'), count(*) filter (where status = 'CUSTOMER_SKIP'),
         count(*) filter (where status = 'PENDING' and delivery_date <= ist_today())
    into dd, ab, sk, pend from delivery_records where business_id = c.business_id and customer_id = p_customer and delivery_date between p_month and m_end;

  if c.billing_method = 'actual' then
    select coalesce(sum((l->>'amount_paise')::integer), 0) into total from jsonb_array_elements(lines) l;
  else
    select exists (select 1 from customer_subscriptions where customer_id = p_customer) into has_hist;
    if has_hist then
      select case when s.active then s.amount_paise end into fee from customer_subscriptions s
       where s.customer_id = p_customer and s.effective_from <= m_end order by s.effective_from desc, s.created_at desc limit 1;
    else fee := c.fixed_fee_paise; end if;
    if fee is null or fee <= 0 then raise exception 'No monthly subscription amount is set for this month'; end if;
    total := fee;
  end if;

  select id into existing from monthly_bills where business_id = c.business_id and customer_id = p_customer and bill_month = p_month and status = 'ACTIVE';
  return jsonb_build_object('customer_id', p_customer, 'business_id', c.business_id, 'customer_name', c.name, 'billing_method', c.billing_method, 'bill_month', p_month,
    'delivered_days', dd, 'absent_days', ab, 'skip_days', sk, 'pending_days', pend, 'subscription_paise', case when c.billing_method = 'fixed' then fee end,
    'lines', lines, 'total_paise', total, 'period_closed', m_end < ist_today(), 'existing_bill_id', existing);
end $$;

-- ---------- 8. public RPCs ----------
create or replace function public.preview_monthly_bill(p_customer uuid, p_year integer, p_month integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b uuid; m date;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select business_id into b from customers where id = p_customer;
  if b is null or not is_manager(b) then raise exception 'Not allowed'; end if;
  if p_year not between 2000 and 2100 or p_month not between 1 and 12 then raise exception 'Invalid month'; end if;
  m := make_date(p_year, p_month, 1);
  if m > date_trunc('month', ist_today())::date then raise exception 'You cannot bill a future month'; end if;
  return _compute_bill(p_customer, m);
end $$;

create or replace function public.generate_monthly_bill(p_customer uuid, p_year integer, p_month integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c customers; m date; res jsonb; v_bill uuid; v_existing uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into c from customers where id = p_customer;
  if c.id is null or not is_manager(c.business_id) then raise exception 'Not allowed'; end if;
  if p_year not between 2000 and 2100 or p_month not between 1 and 12 then raise exception 'Invalid month'; end if;
  m := make_date(p_year, p_month, 1);
  if m > date_trunc('month', ist_today())::date then raise exception 'You cannot bill a future month'; end if;

  perform 1 from customers where id = p_customer for update;      -- serialises double-clicks / parallel requests / retries for this customer
  select id into v_existing from monthly_bills where business_id = c.business_id and customer_id = p_customer and bill_month = m and status = 'ACTIVE';
  if v_existing is not null then return jsonb_build_object('created', false, 'already_exists', true, 'bill_id', v_existing); end if;

  res := _compute_bill(p_customer, m);
  if (res->>'total_paise')::integer <= 0 then raise exception 'Nothing to bill for this month'; end if;
  begin
    insert into monthly_bills(business_id, customer_id, bill_month, method, total_paise, generated_by, delivered_days, absent_days, skip_days, subscription_paise)
    values (c.business_id, p_customer, m, c.billing_method, (res->>'total_paise')::integer, auth.uid(),
            (res->>'delivered_days')::integer, (res->>'absent_days')::integer, (res->>'skip_days')::integer, (res->>'subscription_paise')::integer)
    returning id into v_bill;
  exception when unique_violation then      -- backstop: monthly_bills_one_active
    select id into v_existing from monthly_bills where business_id = c.business_id and customer_id = p_customer and bill_month = m and status = 'ACTIVE';
    return jsonb_build_object('created', false, 'already_exists', true, 'bill_id', v_existing);
  end;
  insert into monthly_bill_items(business_id, bill_id, product_id, product_name, qty, rate_paise, unit, packet_ml, amount_paise, billed)
  select c.business_id, v_bill, l.product_id, l.product_name, l.qty, l.rate_paise, l.unit, l.packet_ml,
         case when c.billing_method = 'actual' then l.amount_paise else 0 end, c.billing_method = 'actual'
  from jsonb_to_recordset(res->'lines') as l(product_id uuid, product_name text, qty integer, rate_paise integer, unit text, packet_ml integer, amount_paise integer);
  return jsonb_build_object('created', true, 'already_exists', false, 'bill_id', v_bill, 'total_paise', (res->>'total_paise')::integer);
end $$;

create or replace function public.record_payment(p_bill uuid, p_amount_paise integer, p_method text, p_paid_on date, p_reference text, p_notes text, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b monthly_bills; v_pay uuid; v_old payments; paid integer;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into b from monthly_bills where id = p_bill for update;           -- serialises payments for this bill
  if b.id is null or not is_manager(b.business_id) then raise exception 'Not allowed'; end if;
  if p_key is null or length(btrim(p_key)) = 0 then raise exception 'A request key is required'; end if;

  select * into v_old from payments where business_id = b.business_id and idempotency_key = p_key;     -- retry / double-click: return the first result
  if v_old.id is not null then
    if v_old.bill_id is distinct from p_bill then raise exception 'This request key was used for a different payment'; end if;
    paid := bill_paid_paise(p_bill);
    return jsonb_build_object('payment_id', v_old.id, 'duplicate', true, 'paid_paise', paid, 'balance_paise', b.total_paise - paid);
  end if;

  if b.status <> 'ACTIVE' then raise exception 'This bill is void'; end if;
  if p_amount_paise is null or p_amount_paise <= 0 then raise exception 'Payment must be more than zero'; end if;
  if p_method not in ('cash','upi','other') then raise exception 'Invalid payment method'; end if;
  if coalesce(p_paid_on, ist_today()) > ist_today() then raise exception 'Payment date cannot be in the future'; end if;
  paid := bill_paid_paise(p_bill);
  if paid + p_amount_paise > b.total_paise then raise exception 'Payment is more than the outstanding balance of % paise', b.total_paise - paid; end if;

  insert into payments(business_id, customer_id, bill_id, amount_paise, method, paid_on, idempotency_key, recorded_by, reference, notes)
  values (b.business_id, b.customer_id, p_bill, p_amount_paise, p_method, coalesce(p_paid_on, ist_today()), p_key, auth.uid(), nullif(btrim(p_reference), ''), nullif(btrim(p_notes), ''))
  returning id into v_pay;
  paid := paid + p_amount_paise;
  return jsonb_build_object('payment_id', v_pay, 'duplicate', false, 'paid_paise', paid, 'balance_paise', b.total_paise - paid);
end $$;

create or replace function public.reverse_payment(p_payment uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p payments; v_rev uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into p from payments where id = p_payment for update;
  if p.id is null or not is_manager(p.business_id) then raise exception 'Not allowed'; end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then raise exception 'A reason is required'; end if;
  if exists (select 1 from payment_reversals where payment_id = p_payment) then raise exception 'This payment was already reversed'; end if;
  insert into payment_reversals(business_id, payment_id, reason, reversed_by) values (p.business_id, p_payment, btrim(p_reason), auth.uid()) returning id into v_rev;
  return jsonb_build_object('reversal_id', v_rev);
end $$;

create or replace function public.void_monthly_bill(p_bill uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b monthly_bills;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into b from monthly_bills where id = p_bill for update;
  if b.id is null or not is_manager(b.business_id) then raise exception 'Not allowed'; end if;
  if b.status = 'VOID' then raise exception 'This bill is already void'; end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then raise exception 'A reason is required'; end if;
  if bill_paid_paise(p_bill) > 0 then raise exception 'Reverse the payments on this bill before voiding it'; end if;
  update monthly_bills set status = 'VOID', voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason) where id = p_bill;
  return jsonb_build_object('voided', true, 'bill_id', p_bill);
end $$;

-- ---------- 9. privileges ----------
revoke all on function _compute_bill(uuid, date) from public, anon, authenticated;     -- internal only
revoke all on function preview_monthly_bill(uuid, integer, integer), generate_monthly_bill(uuid, integer, integer),
  record_payment(uuid, integer, text, date, text, text, text), reverse_payment(uuid, text), void_monthly_bill(uuid, text) from public, anon;
grant execute on function preview_monthly_bill(uuid, integer, integer), generate_monthly_bill(uuid, integer, integer),
  record_payment(uuid, integer, text, date, text, text, text), reverse_payment(uuid, text), void_monthly_bill(uuid, text) to authenticated;
revoke all on payment_reversals, customer_subscriptions, monthly_bill_balances from anon;
grant select on monthly_bill_balances to authenticated;

-- ---------- Post-run checks (run manually; each should return the stated result) ----------
-- select count(*) from pg_indexes where indexname = 'monthly_bills_one_active';                         -- 1
-- select relrowsecurity from pg_class where relname in ('payment_reversals','customer_subscriptions');  -- true, true
-- select policyname from pg_policies where tablename = 'monthly_bills';                                  -- monthly_bills_r only
-- Then in the app: generate a bill twice (second call returns already_exists), record a payment larger than the balance (must fail), repeat a payment with the same key (duplicate = true).
