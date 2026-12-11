-- Milk Delivery Management: schema + RLS. Run in Supabase SQL Editor. UNTESTED against a live database.
create extension if not exists pgcrypto;

create table businesses (
  id uuid primary key default gen_random_uuid(), name text not null, phone text, address text,
  timezone text not null default 'Asia/Kolkata', language text not null default 'en' check (language in ('en','hi','mr')),
  wa_templates jsonb not null default '{}', created_by uuid references auth.users(id), created_at timestamptz not null default now());

create table business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  full_name text not null, role text not null check (role in ('owner','admin','worker')),
  active boolean not null default true, created_at timestamptz not null default now(),
  unique (business_id, user_id));
create index on business_members(user_id);

create table customers (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id) on delete restrict,
  name text not null, phone text not null, whatsapp text not null, alt_phone text, address text not null,
  area text, landmark text, language text not null default 'en' check (language in ('en','hi','mr')),
  instructions text, notes text, billing_cycle text not null check (billing_cycle in ('daily','monthly')),
  billing_method text not null default 'actual' check (billing_method in ('actual','fixed')),
  fixed_fee_paise integer check (fixed_fee_paise >= 0), assigned_worker uuid references auth.users(id),
  paused_from date, active boolean not null default true,
  created_by uuid references auth.users(id), updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index on customers(business_id, active); create index on customers(business_id, area);

create table products (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id) on delete restrict,
  name text not null, category text, unit text not null check (unit in ('ml','packet')),
  packet_ml integer check (packet_ml > 0), price_paise integer not null check (price_paise >= 0), -- per litre (ml) or per packet
  active boolean not null default true, created_at timestamptz not null default now(),
  unique (business_id, name));

create table customer_product_plans (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id) on delete restrict,
  customer_id uuid not null references customers(id) on delete restrict, product_id uuid not null references products(id) on delete restrict,
  daily_qty integer not null check (daily_qty > 0), price_paise integer not null check (price_paise >= 0),
  start_date date not null, end_date date, active boolean not null default true, created_at timestamptz not null default now());
create index on customer_product_plans(business_id, customer_id);

create table stock_entries (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id) on delete restrict,
  entry_date date not null, product_id uuid not null references products(id) on delete restrict, worker_id uuid references auth.users(id),
  opening_qty integer not null default 0 check (opening_qty >= 0), loaded_qty integer not null default 0 check (loaded_qty >= 0),
  wastage_qty integer not null default 0 check (wastage_qty >= 0), approved_negative boolean not null default false,
  notes text, created_by uuid references auth.users(id), created_at timestamptz not null default now(),
  unique (business_id, entry_date, product_id, worker_id));

create table delivery_records (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id) on delete restrict,
  customer_id uuid not null references customers(id) on delete restrict, delivery_date date not null,
  status text not null default 'PENDING' check (status in ('PENDING','DELIVERED','ABSENT','CUSTOMER_SKIP','PAUSED','NOT_VISITED')),
  worker_id uuid references auth.users(id), delivered_at timestamptz, marked_by uuid references auth.users(id), note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (business_id, customer_id, delivery_date));           -- one delivery per customer per day
create index on delivery_records(business_id, delivery_date);

create table delivery_items (   -- price/qty snapshot per line; stock = sum(actual_qty) where status DELIVERED
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id) on delete restrict,
  delivery_id uuid not null references delivery_records(id) on delete restrict, product_id uuid not null references products(id) on delete restrict,
  planned_qty integer not null default 0 check (planned_qty >= 0), actual_qty integer not null default 0 check (actual_qty >= 0),
  rate_paise integer not null check (rate_paise >= 0), unit text not null check (unit in ('ml','packet')),
  unique (delivery_id, product_id));

create table whatsapp_logs (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id) on delete restrict,
  delivery_id uuid not null references delivery_records(id) on delete restrict, customer_id uuid not null references customers(id) on delete restrict,
  language text not null, message text not null,
  status text not null default 'PENDING' check (status in ('PENDING','OPENED','SENT')),
  opened_at timestamptz, sent_at timestamptz, sent_by uuid references auth.users(id), created_at timestamptz not null default now(),
  unique (delivery_id));
create index on whatsapp_logs(business_id, status);

create table monthly_bills (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id) on delete restrict,
  customer_id uuid not null references customers(id) on delete restrict, bill_month date not null check (extract(day from bill_month)=1),
  method text not null check (method in ('actual','fixed')), total_paise integer not null check (total_paise >= 0),
  generated_by uuid references auth.users(id), created_at timestamptz not null default now(),
  unique (business_id, customer_id, bill_month));
create table monthly_bill_items (   -- frozen rates/quantities
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id) on delete restrict,
  bill_id uuid not null references monthly_bills(id) on delete restrict, product_id uuid not null references products(id) on delete restrict,
  qty integer not null check (qty >= 0), rate_paise integer not null, unit text not null, amount_paise integer not null check (amount_paise >= 0));

create table payments (   -- append-only
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id) on delete restrict,
  customer_id uuid not null references customers(id) on delete restrict, bill_id uuid references monthly_bills(id) on delete restrict,
  delivery_id uuid references delivery_records(id) on delete restrict,
  amount_paise integer not null check (amount_paise > 0), method text not null check (method in ('cash','upi','other')),
  paid_on date not null default current_date, idempotency_key text, recorded_by uuid references auth.users(id), created_at timestamptz not null default now(),
  unique (business_id, idempotency_key));

-- ---------- RLS helpers (security definer avoids recursive policies) ----------
create or replace function public.is_member(b uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from business_members where business_id=b and user_id=auth.uid() and active) $$;
create or replace function public.is_manager(b uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from business_members where business_id=b and user_id=auth.uid() and active and role in ('owner','admin')) $$;
create or replace function public.is_owner(b uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from business_members where business_id=b and user_id=auth.uid() and active and role='owner') $$;
revoke all on function is_member(uuid), is_manager(uuid), is_owner(uuid) from public, anon;
grant execute on function is_member(uuid), is_manager(uuid), is_owner(uuid) to authenticated;

-- Onboarding: creates business + owner membership atomically.
create or replace function public.create_business(p_name text, p_owner_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare b uuid; begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  insert into businesses(name, created_by) values (p_name, auth.uid()) returning id into b;
  insert into business_members(business_id, user_id, full_name, role) values (b, auth.uid(), p_owner_name, 'owner');
  return b; end $$;
revoke all on function create_business(text,text) from public, anon; grant execute on function create_business(text,text) to authenticated;

-- ---------- RLS policies ----------
alter table businesses enable row level security;
create policy biz_read on businesses for select to authenticated using (is_member(id));
create policy biz_update on businesses for update to authenticated using (is_owner(id)) with check (is_owner(id));

alter table business_members enable row level security;
create policy mem_read on business_members for select to authenticated using (is_member(business_id));
create policy mem_write on business_members for all to authenticated using (is_owner(business_id)) with check (is_owner(business_id));

do $$ declare t text; begin
  -- managers write, every member reads
  foreach t in array array['customers','products','customer_product_plans','stock_entries','monthly_bills','monthly_bill_items'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select to authenticated using (is_member(business_id))', t||'_r', t);
    execute format('create policy %I on %I for insert to authenticated with check (is_manager(business_id))', t||'_i', t);
    execute format('create policy %I on %I for update to authenticated using (is_manager(business_id)) with check (is_manager(business_id))', t||'_u', t);
  end loop;
  -- operational tables: any active member may read/insert/update (workers deliver and confirm WhatsApp)
  foreach t in array array['delivery_records','delivery_items','whatsapp_logs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select to authenticated using (is_member(business_id))', t||'_r', t);
    execute format('create policy %I on %I for insert to authenticated with check (is_member(business_id))', t||'_i', t);
    execute format('create policy %I on %I for update to authenticated using (is_member(business_id)) with check (is_member(business_id))', t||'_u', t);
  end loop;
end $$;
-- payments: append-only (no update/delete policies); any member may record
alter table payments enable row level security;
create policy pay_r on payments for select to authenticated using (is_member(business_id));
create policy pay_i on payments for insert to authenticated with check (is_member(business_id));
-- No DELETE policies anywhere: history is preserved; deactivate via active=false.

-- Cross-tenant integrity: child rows must reference parents of the same business.
create or replace function public.check_same_business() returns trigger language plpgsql set search_path = public as $$
declare pb uuid; begin
  if tg_argv[0] = 'customer_id' then select business_id into pb from customers where id = (to_jsonb(new)->>'customer_id')::uuid;
  elsif tg_argv[0] = 'delivery_id' then select business_id into pb from delivery_records where id = (to_jsonb(new)->>'delivery_id')::uuid; end if;
  if pb is distinct from new.business_id then raise exception 'Cross-business reference blocked'; end if; return new; end $$;
create trigger t_dr_c before insert or update on delivery_records for each row execute function check_same_business('customer_id');
create trigger t_di_d before insert or update on delivery_items for each row execute function check_same_business('delivery_id');
create trigger t_wl_d before insert or update on whatsapp_logs for each row execute function check_same_business('delivery_id');
create trigger t_py_c before insert or update on payments for each row execute function check_same_business('customer_id');
create trigger t_cp_c before insert or update on customer_product_plans for each row execute function check_same_business('customer_id');
