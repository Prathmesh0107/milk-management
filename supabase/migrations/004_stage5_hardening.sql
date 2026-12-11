-- Stage 5 hardening. Run AFTER 001, 002 and 003. Forward-only: nothing from 003 is edited, everything is `create or replace` / `alter`.
-- Executed against PostgreSQL 16 with a Supabase-compatible shim (see supabase/tests/run.sh). NOT yet run on a live Supabase project.
--
-- Fixes found by running 003 on a real database:
--   1. remove_demo_data failed with a foreign-key error once any demo payment had been reversed (reversals / subscriptions had no demo tag).
--   2. append_only() read old.demo_batch_id on tables that have no such column.
--   3. generate_monthly_bill() froze the CURRENT month. A bill may only be generated after the month has ended; before that it is an estimate.
--   4. Bill payments could only be blocked "by accident" (the guard's row lock ran under RLS). Now explicit: bill payments go through record_payment().
--   5. Changing a customer's fixed fee on the customer record overwrote the old fee. Every change is now appended to customer_subscriptions.

-- ---------- 1. demo tagging for the new Stage 5 tables ----------
alter table payment_reversals     add column demo_batch_id uuid references demo_batches(id) on delete restrict;
alter table customer_subscriptions add column demo_batch_id uuid references demo_batches(id) on delete restrict;
create index on payment_reversals(demo_batch_id)      where demo_batch_id is not null;
create index on customer_subscriptions(demo_batch_id) where demo_batch_id is not null;

-- A row that belongs to a demo parent is tagged with the parent's batch automatically, so remove_demo_data can delete it.
create or replace function public.inherit_demo_batch() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.demo_batch_id is null then
    if tg_table_name = 'payment_reversals' then select p.demo_batch_id into new.demo_batch_id from payments p where p.id = new.payment_id;
    elsif tg_table_name = 'customer_subscriptions' then select c.demo_batch_id into new.demo_batch_id from customers c where c.id = new.customer_id;
    elsif tg_table_name = 'whatsapp_logs' and new.bill_id is not null then select b.demo_batch_id into new.demo_batch_id from monthly_bills b where b.id = new.bill_id;
    end if;
  end if;
  return new; end $$;
create trigger t_aa_demo_pr before insert on payment_reversals      for each row execute function inherit_demo_batch();
create trigger t_aa_demo_cs before insert on customer_subscriptions for each row execute function inherit_demo_batch();
create trigger t_aa_demo_wl before insert on whatsapp_logs          for each row execute function inherit_demo_batch();

-- ---------- 2. append_only(): safe on every table (jsonb lookup instead of a column reference) ----------
create or replace function public.append_only() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' and (to_jsonb(old) ->> 'demo_batch_id') is not null then return old; end if;   -- remove_demo_data only
  raise exception '% is append-only. Use a reversal or adjustment instead.', tg_table_name;
end $$;

-- ---------- 3. payments: explicit rules ----------
-- Direct client inserts are allowed ONLY for customer-level / delivery-level payments (daily customers, Home "record payment").
-- A payment against a monthly bill must go through record_payment(), which checks the role, the balance and the idempotency key.
drop policy if exists pay_i on payments;
create policy pay_i on payments for insert to authenticated with check (is_member(business_id) and bill_id is null);

-- The guard locks the bill row. It must not run under the caller's RLS (the lock found no row for anyone), so it is SECURITY DEFINER.
create or replace function public.payment_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare b monthly_bills;
begin
  if (to_jsonb(new) ->> 'demo_batch_id') is not null then return new; end if;
  if new.paid_on > ist_today() then raise exception 'Payment date cannot be in the future'; end if;
  if new.bill_id is null then return new; end if;                         -- daily-customer / customer-level payments keep working
  select * into b from monthly_bills where id = new.bill_id for update;
  if b.id is null or b.business_id <> new.business_id or b.customer_id <> new.customer_id then raise exception 'Payment does not match the bill'; end if;
  if b.status <> 'ACTIVE' then raise exception 'This bill is void'; end if;
  if bill_paid_paise(b.id) + new.amount_paise > b.total_paise then raise exception 'Payment is more than the outstanding balance'; end if;
  return new; end $$;

-- 003's freeze trigger could never allow a void: stored generated columns (bill_year, bill_month_no) are NULL in NEW inside a BEFORE UPDATE trigger,
-- so the old/new comparison always differed. They are now ignored in the comparison (they are derived from bill_month, which stays frozen).
create or replace function public.bill_freeze() returns trigger language plpgsql set search_path = public as $$
declare skip text[] := array['status','voided_at','voided_by','void_reason','bill_year','bill_month_no'];
begin
  if tg_op = 'DELETE' then
    if old.demo_batch_id is not null then return old; end if;            -- demo rows only (remove_demo_data)
    raise exception 'A generated bill cannot be deleted. Void it instead.';
  end if;
  if old.demo_batch_id is not null then return new; end if;              -- load_demo_data fills totals after inserting items
  if old.status = 'ACTIVE' and new.status = 'VOID' and (to_jsonb(new) - skip) = (to_jsonb(old) - skip) then return new; end if;
  raise exception 'A generated bill is frozen and cannot be changed';
end $$;

-- ---------- 4. fixed-fee history: customer-record edits can no longer overwrite an old fee ----------
create or replace function public.customers_fee_history() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.fixed_fee_paise is null or new.fixed_fee_paise <= 0 then return new; end if;
  if tg_op = 'UPDATE' and new.fixed_fee_paise is not distinct from old.fixed_fee_paise then return new; end if;
  -- first ever change of a legacy fee: keep the old amount as the fee for every earlier month
  if tg_op = 'UPDATE' and coalesce(old.fixed_fee_paise, 0) > 0 and not exists (select 1 from customer_subscriptions s where s.customer_id = new.id) then
    insert into customer_subscriptions(business_id, customer_id, amount_paise, effective_from, notes, created_by)
    values (new.business_id, new.id, old.fixed_fee_paise, date '2000-01-01', 'Earlier fee (kept automatically)', auth.uid());
  end if;
  -- a new customer's first fee applies from the beginning; a later change applies from today (whole current month onward)
  insert into customer_subscriptions(business_id, customer_id, amount_paise, effective_from, notes, created_by)
  values (new.business_id, new.id, new.fixed_fee_paise, case when tg_op = 'INSERT' then date '2000-01-01' else ist_today() end, 'Fee set on the customer record', auth.uid());
  return new; end $$;
create trigger t_cust_fee after insert or update of fixed_fee_paise on customers for each row execute function customers_fee_history();

-- ---------- 5. preview = estimate until the month ends; generate = closed months only ----------
create or replace function public.preview_monthly_bill(p_customer uuid, p_year integer, p_month integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b uuid; m date; res jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select business_id into b from customers where id = p_customer;
  if b is null or not is_manager(b) then raise exception 'Not allowed'; end if;
  if p_year not between 2000 and 2100 or p_month not between 1 and 12 then raise exception 'Invalid month'; end if;
  m := make_date(p_year, p_month, 1);
  if m > date_trunc('month', ist_today())::date then raise exception 'You cannot bill a future month'; end if;
  res := _compute_bill(p_customer, m);
  return res || jsonb_build_object('is_estimate', not (res->>'period_closed')::boolean);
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

  perform 1 from customers where id = p_customer for update;      -- serialises double-clicks / parallel requests / retries for this customer
  select id into v_existing from monthly_bills where business_id = c.business_id and customer_id = p_customer and bill_month = m and status = 'ACTIVE';
  if v_existing is not null then return jsonb_build_object('created', false, 'already_exists', true, 'bill_id', v_existing); end if;

  if (m + interval '1 month' - interval '1 day')::date >= ist_today() then
    raise exception 'This month is not finished yet. A bill can be generated only after the month ends; until then it is only an estimate.'; end if;

  res := _compute_bill(p_customer, m);
  if (res->>'pending_days')::integer > 0 then
    raise exception '% delivery day(s) are still Pending in this month. Mark them first, then generate the bill.', res->>'pending_days'; end if;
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

-- ---------- 6. remove_demo_data: also handles payment reversals, subscription history and bill WhatsApp logs ----------
create or replace function public.remove_demo_data(p_business uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
-- One function call = one transaction: any exception rolls everything back, so a refusal (or error) deletes nothing.
declare b uuid; r record; blockers text[] := '{}';
begin
  if auth.uid() is null or not is_owner(p_business) then raise exception 'Only the business owner can remove demo data'; end if;
  select id into b from demo_batches where business_id = p_business and removed_at is null for update;
  if b is null then return jsonb_build_object('removed', false, 'reason', 'No demo data is loaded'); end if;

  for r in
    select 'delivery item(s) on demo deliveries' as label, count(*) as n from delivery_items i join delivery_records d on d.id = i.delivery_id where d.demo_batch_id = b and i.demo_batch_id is distinct from b
    union all select 'WhatsApp log(s) on demo deliveries', count(*) from whatsapp_logs w join delivery_records d on d.id = w.delivery_id where d.demo_batch_id = b and w.demo_batch_id is distinct from b
    union all select 'WhatsApp log(s) on demo bills', count(*) from whatsapp_logs w join monthly_bills m on m.id = w.bill_id where m.demo_batch_id = b and w.demo_batch_id is distinct from b
    union all select 'WhatsApp log(s) for demo customers', count(*) from whatsapp_logs w join customers c on c.id = w.customer_id where c.demo_batch_id = b and w.demo_batch_id is distinct from b
    union all select 'bill item(s) on demo bills', count(*) from monthly_bill_items bi join monthly_bills m on m.id = bi.bill_id where m.demo_batch_id = b and bi.demo_batch_id is distinct from b
    union all select 'bill item(s) for demo products', count(*) from monthly_bill_items bi join products p on p.id = bi.product_id where p.demo_batch_id = b and bi.demo_batch_id is distinct from b
    union all select 'bill(s) for demo customers', count(*) from monthly_bills m join customers c on c.id = m.customer_id where c.demo_batch_id = b and m.demo_batch_id is distinct from b
    union all select 'payment(s) for demo customers', count(*) from payments p join customers c on c.id = p.customer_id where c.demo_batch_id = b and p.demo_batch_id is distinct from b
    union all select 'payment(s) on demo bills', count(*) from payments p join monthly_bills m on m.id = p.bill_id where m.demo_batch_id = b and p.demo_batch_id is distinct from b
    union all select 'payment(s) on demo deliveries', count(*) from payments p join delivery_records d on d.id = p.delivery_id where d.demo_batch_id = b and p.demo_batch_id is distinct from b
    union all select 'reversal(s) of demo payments', count(*) from payment_reversals x join payments p on p.id = x.payment_id where p.demo_batch_id = b and x.demo_batch_id is distinct from b
    union all select 'subscription row(s) for demo customers', count(*) from customer_subscriptions s join customers c on c.id = s.customer_id where c.demo_batch_id = b and s.demo_batch_id is distinct from b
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

  -- children before parents; only rows tagged with THIS batch and THIS business. No truncate.
  delete from whatsapp_logs          where demo_batch_id = b and business_id = p_business;
  delete from payment_reversals      where demo_batch_id = b and business_id = p_business;
  delete from payments               where demo_batch_id = b and business_id = p_business;
  delete from monthly_bill_items     where demo_batch_id = b and business_id = p_business;
  delete from monthly_bills          where demo_batch_id = b and business_id = p_business;
  delete from delivery_items         where demo_batch_id = b and business_id = p_business;
  delete from delivery_records       where demo_batch_id = b and business_id = p_business;
  delete from stock_entries          where demo_batch_id = b and business_id = p_business;
  delete from customer_product_plans where demo_batch_id = b and business_id = p_business;
  delete from customer_subscriptions where demo_batch_id = b and business_id = p_business;
  delete from customers              where demo_batch_id = b and business_id = p_business;
  delete from products               where demo_batch_id = b and business_id = p_business;
  update demo_batches set removed_at = now() where id = b;
  return jsonb_build_object('removed', true, 'batch_id', b);
end $$;

revoke all on function preview_monthly_bill(uuid, integer, integer), generate_monthly_bill(uuid, integer, integer), remove_demo_data(uuid) from public, anon;
grant execute on function preview_monthly_bill(uuid, integer, integer), generate_monthly_bill(uuid, integer, integer), remove_demo_data(uuid) to authenticated;
revoke all on function inherit_demo_batch(), customers_fee_history(), payment_guard() from public, anon, authenticated;
