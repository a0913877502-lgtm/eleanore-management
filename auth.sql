-- 艾琳諾整合管理系統：正式登入驗證 + 資料權限
-- 在 Supabase「SQL Editor」貼上整段後按 Run

-- 帳號對應：登入帳號 admin → Supabase 帳號 admin@eleanore.local
create or replace function public.app_username() returns text
language sql stable as $$
  select split_part(coalesce(auth.jwt()->>'email', ''), '@', 1)
$$;

-- 目前登入者在「用戶管理」裡的資料（停用的帳號回傳 null）
create or replace function public.app_user() returns jsonb
language sql stable security definer set search_path = public as $$
  select data from public.records
  where collection = 'users' and id = public.app_username()
    and coalesce((data->>'disabled')::boolean, false) = false
$$;

create or replace function public.app_is_admin() returns boolean
language sql stable as $$ select coalesce(public.app_user()->>'role' = 'admin', false) $$;

create or replace function public.app_has_perm(p text) returns boolean
language sql stable as $$
  select public.app_is_admin() or coalesce((public.app_user()->'perms'->>p)::boolean, false)
$$;

-- 讀取權限：必須是用戶管理裡的有效帳號；收支、薪資另需財務權限
create or replace function public.app_can_read(col text) returns boolean
language sql stable as $$
  select public.app_user() is not null and case col
    when 'ledger'   then public.app_has_perm('finance_ledger') or public.app_has_perm('finance_overview')
    when 'salaries' then public.app_has_perm('finance_salary') or public.app_has_perm('finance_overview')
    else true end
$$;

-- 寫入權限：用戶管理只有管理者能改；收支、薪資需要對應權限
create or replace function public.app_can_write(col text) returns boolean
language sql stable as $$
  select public.app_user() is not null and case col
    when 'users'    then public.app_is_admin()
    when 'ledger'   then public.app_has_perm('finance_ledger')
    when 'salaries' then public.app_has_perm('finance_salary')
    else true end
$$;

-- 關閉未登入（anon）存取，改成登入後依權限存取
drop policy if exists "app full access" on public.records;
revoke all on public.records from anon;
grant select, insert, update, delete on public.records to authenticated;

drop policy if exists "read"   on public.records;
drop policy if exists "insert" on public.records;
drop policy if exists "update" on public.records;
drop policy if exists "delete" on public.records;
create policy "read"   on public.records for select to authenticated using (public.app_can_read(collection));
create policy "insert" on public.records for insert to authenticated with check (public.app_can_write(collection));
create policy "update" on public.records for update to authenticated using (public.app_can_write(collection)) with check (public.app_can_write(collection));
create policy "delete" on public.records for delete to authenticated using (public.app_can_write(collection));

-- 管理者重設他人密碼
create or replace function public.admin_set_password(target text, new_password text) returns void
language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  if not public.app_is_admin() then raise exception '只有管理者可以重設密碼'; end if;
  if length(new_password) < 6 then raise exception '密碼至少 6 碼'; end if;
  update auth.users
     set encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf')), updated_at = now()
   where email = lower(target) || '@eleanore.local';
  if not found then raise exception '找不到這個帳號的登入資料'; end if;
end $$;

revoke all on function public.admin_set_password(text, text) from public, anon;
grant execute on function public.admin_set_password(text, text) to authenticated;
