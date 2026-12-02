begin;

-- Existing media administrators were explicitly enrolled as trusted site administrators.
update auth.users as account
set raw_app_meta_data = coalesce(account.raw_app_meta_data, '{}'::jsonb)
  || '{"pocket_fuzz_site_admin": true}'::jsonb
from public.media_members as membership
where membership.user_id = account.id and membership.role = 'admin';

create function public.is_pocket_fuzz_site_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users
    where id = auth.uid()
      and raw_app_meta_data -> 'pocket_fuzz_site_admin' = 'true'::jsonb
  )
$$;

revoke all on function public.is_pocket_fuzz_site_admin() from public, anon, authenticated;
grant execute on function public.is_pocket_fuzz_site_admin() to authenticated;

-- Preserve public checkout/catalog policies and the existing conditions on
-- authenticated staff policies. This list reflects the production policy snapshot.
do $$
declare
  policy record;
  admin_test constant text := '(select public.is_pocket_fuzz_site_admin())';
  clauses text;
begin
  for policy in
    select schemaname, tablename, policyname, cmd, qual, with_check
    from pg_policies
    where roles = array['authenticated']::name[]
      and (
        (schemaname = 'public' and tablename in (
          'band_ledger_category_changes', 'band_ledger_entries', 'band_members',
          'booking_activities', 'booking_leads', 'expenses', 'inventory',
          'merch_products', 'merch_sales', 'show_ledger_entries', 'show_payments',
          'shows', 'ticket_orders', 'ticket_sales', 'venmo_order_items',
          'venmo_orders', 'venue_ticket_defaults', 'venues'
        ))
        or (schemaname = 'storage' and tablename = 'objects' and policyname in (
          'Authenticated deletes show flyers', 'Authenticated updates show flyers',
          'Authenticated uploads show flyers'
        ))
      )
  loop
    clauses := '';
    if policy.cmd in ('ALL', 'SELECT', 'UPDATE', 'DELETE') then
      clauses := format(' using (%s and (%s))', admin_test, coalesce(policy.qual, 'true'));
    end if;
    if policy.cmd in ('ALL', 'INSERT', 'UPDATE') then
      clauses := clauses || format(' with check (%s and (%s))',
        admin_test, coalesce(policy.with_check, policy.qual, 'true'));
    end if;
    execute format('alter policy %I on %I.%I%s', policy.policyname, policy.schemaname, policy.tablename, clauses);
  end loop;
end;
$$;

-- Security-definer RPCs bypass RLS, so their callers need a separate role check.
create function public.site_admin_approve_venmo_order(p_order_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_pocket_fuzz_site_admin() then
    raise exception 'Site administrator access required' using errcode = '42501';
  end if;
  perform public.approve_venmo_order(p_order_id);
end;
$$;

create function public.site_admin_delete_show_cascade(p_show_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_pocket_fuzz_site_admin() then
    raise exception 'Site administrator access required' using errcode = '42501';
  end if;
  perform public.delete_show_cascade(p_show_id);
end;
$$;

revoke execute on function public.approve_venmo_order(uuid), public.delete_show_cascade(uuid)
  from public, anon, authenticated;
revoke all on function public.site_admin_approve_venmo_order(uuid), public.site_admin_delete_show_cascade(uuid)
  from public, anon, authenticated;
grant execute on function public.site_admin_approve_venmo_order(uuid), public.site_admin_delete_show_cascade(uuid)
  to authenticated;

-- Admin pages use the server-side service client after checking site-admin access.
revoke all on public.show_financial_summary from public, anon, authenticated;
grant select on public.show_financial_summary to service_role;

commit;
