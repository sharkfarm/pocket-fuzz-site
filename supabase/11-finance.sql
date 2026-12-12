-- Apply after 10-site-admin-access.sql. Grant finance access via Auth app_metadata.
begin;
create function public.is_finance_admin() returns boolean language sql stable
security invoker set search_path = '' as $$
  select public.is_pocket_fuzz_site_admin()
     and coalesce(auth.jwt()->'app_metadata'->'pocket_fuzz_finance' = 'true'::jsonb,false)
$$;
create table public.finance_rules (
  pattern text primary key check (length(trim(pattern)) between 2 and 100),
  vendor text not null check (length(trim(vendor)) between 1 and 150)
);
insert into public.finance_rules select lower(v),v from unnest(array[
'SRS Denver','FH Studio Rehearsal','Band Cave','Sticker Mule','Meta','Facebook','Ableton','Ableset',
'Drum Workshop','Pintech','Guitar Center','Sweetwater','Reverb','Amazon','Betopper','Vercel','Supabase','Cloudflare']) v;
create table public.finance_transactions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  entry_date date not null, vendor text not null check(length(trim(vendor)) between 1 and 150),
  description text not null default '' check(length(description)<=1000),
  signed_cents bigint not null check(abs(signed_cents) between 1 and 9999999999),
  allocated_cents bigint not null check(allocated_cents between 1 and abs(signed_cents)),
  classification text not null check(classification in ('Needs review','Shared band expense','Individual expense','Band income')),
  category text not null check(length(trim(category)) between 1 and 100),
  kind text not null check(kind in ('Operating','Refund','Reimbursement','Asset')),
  paid_by uuid references public.band_members,
  recurrence integer not null default 0 check(recurrence in (0,1,4,12,52)),
  ledger_id uuid unique references public.band_ledger_entries,
  approved_by uuid references auth.users, approved_at timestamptz,
  unique(owner_id,fingerprint)
);
create unique index finance_shared_source on public.finance_transactions(fingerprint) where classification in ('Shared band expense','Band income');
alter table public.finance_rules enable row level security;
alter table public.finance_transactions enable row level security;
revoke all on public.finance_rules,public.finance_transactions from public, anon, authenticated;
grant select,insert,update,delete on public.finance_rules to authenticated;
create policy finance_rules_staff on public.finance_rules to authenticated using(public.is_finance_admin()) with check(public.is_finance_admin());
grant select,delete on public.finance_transactions to authenticated;
grant insert(fingerprint,entry_date,vendor,description,signed_cents,allocated_cents,classification,category,kind,paid_by,recurrence),
 update(vendor,description,allocated_cents,classification,category,kind,paid_by,recurrence) on public.finance_transactions to authenticated;
create policy finance_read on public.finance_transactions for select to authenticated using(public.is_finance_admin() and
 (owner_id=auth.uid() or classification in ('Shared band expense','Band income')));
create policy finance_insert on public.finance_transactions for insert to authenticated with check(public.is_finance_admin() and owner_id=auth.uid() and ledger_id is null);
create policy finance_edit on public.finance_transactions for update to authenticated using(public.is_finance_admin() and owner_id=auth.uid() and ledger_id is null)
 with check(public.is_finance_admin() and owner_id=auth.uid() and ledger_id is null);
create policy finance_remove on public.finance_transactions for delete to authenticated using(public.is_finance_admin() and owner_id=auth.uid() and ledger_id is null);

create function public.approve_finance_post(p_id uuid, p_snapshot jsonb, p_existing uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t public.finance_transactions; e public.band_ledger_entries; result uuid; amt numeric;
begin
 if auth.uid() is null or not public.is_finance_admin() then raise exception 'Finance access required'; end if;
 select * into strict t from public.finance_transactions where id=p_id and owner_id=auth.uid() for update;
 if t.ledger_id is not null then return t.ledger_id; end if;
 if (to_jsonb(t) - array['id','owner_id','ledger_id','approved_by','approved_at']) is distinct from p_snapshot then
  raise exception 'Review changed. Reload and approve the current values.'; end if;
 if t.classification not in ('Shared band expense','Band income') or (t.paid_by is not null and t.kind <> 'Reimbursement') then
  raise exception 'Only confirmed band cash movements may be posted'; end if;
 amt:=t.allocated_cents/100.0;
 lock table public.band_ledger_entries in share row exclusive mode;
 if p_existing is not null then
  select * into strict e from public.band_ledger_entries where id=p_existing and voided_at is null;
  if e.deposit-e.payment <> sign(t.signed_cents)*amt then raise exception 'Ledger amount differs'; end if;
  result:=e.id;
 else
  if exists(select from public.band_ledger_entries where voided_at is null and entry_date between t.entry_date-3 and t.entry_date+3 and deposit-payment=sign(t.signed_cents)*amt) then
   raise exception 'Possible existing ledger entry. Review and link the matching entry first.'; end if;
  insert into public.band_ledger_entries(entry_date,payee,category,memo,payment,deposit,created_by)
   values(t.entry_date,t.vendor,case when t.kind='Refund' then 'refund' when t.signed_cents>0 then 'deposit' else 'expense' end,
   t.description,case when t.signed_cents<0 then amt else 0 end,case when t.signed_cents>0 then amt else 0 end,auth.uid()) returning id into result;
 end if;
 update public.finance_transactions set ledger_id=result,approved_by=auth.uid(),approved_at=now() where id=t.id;
 return result;
end $$;
revoke all on function public.approve_finance_post(uuid,jsonb,uuid) from public,anon;
grant execute on function public.approve_finance_post(uuid,jsonb,uuid) to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('finance-receipts','finance-receipts',false,5242880,array['application/pdf','image/jpeg','image/png']);
create policy finance_receipt_read on storage.objects for select to authenticated using(bucket_id='finance-receipts' and public.is_finance_admin()
 and exists(select from public.finance_transactions t where t.id::text=(storage.foldername(name))[1] and t.owner_id=auth.uid()));
create policy finance_receipt_add on storage.objects for insert to authenticated with check(bucket_id='finance-receipts' and public.is_finance_admin()
 and exists(select from public.finance_transactions t where t.id::text=(storage.foldername(name))[1] and t.owner_id=auth.uid()));
create policy finance_receipt_remove on storage.objects for delete to authenticated using(bucket_id='finance-receipts' and public.is_finance_admin()
 and exists(select from public.finance_transactions t where t.id::text=(storage.foldername(name))[1] and t.owner_id=auth.uid() and t.ledger_id is null));
commit;
