-- 060: dados dos motoristas (CNH, vencimento, telefone, e-mail) só para Admin e Co_Admin.
-- Demais perfis veem apenas o nome. Exceções mantidas:
--   * Cooperativa: dados completos só dos motoristas da própria cooperativa;
--   * Motorista: os próprios dados e os dos colegas das mesmas viagens (app sem mudança).
-- Rode no projeto do Bora Lá (rjuzhscynuleypaewgak), depois da 059.

begin;

-- Colegas de viagem do motorista logado (inclui ele mesmo).
create or replace function public.motoristas_colegas_atual()
returns setof uuid
language sql stable security definer
set search_path = public, pg_temp
as $$
  select distinct ed2.driver_id
  from public.excursion_drivers ed1
  join public.excursion_drivers ed2 on ed2.excursion_id = ed1.excursion_id
  where public.current_role_name() = 'motorista'
    and ed1.driver_id = public.current_driver_id()
    and ed2.driver_id is not null
$$;

-- Tabela de motoristas: linha completa só para quem pode ver.
drop policy if exists "drivers_select_by_role" on public.drivers;
create policy "drivers_select_by_role" on public.drivers for select using (
  (select public.current_role_name()) in ('admin', 'operacional')
  or ((select public.current_role_name()) = 'agente_externo'
      and id in (select public.motoristas_da_cooperativa_atual()))
  or ((select public.current_role_name()) = 'motorista'
      and (id = (select public.current_driver_id())
           or id in (select public.motoristas_colegas_atual())))
);

-- Lista só com nomes (sem CNH, vencimento e telefone) para os demais perfis.
create or replace function public.motoristas_nomes()
returns table (id uuid, name text, cooperativa_id uuid, cooperative text, vehicle_id uuid, active boolean)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select d.id, d.name, d.cooperativa_id, d.cooperative, d.vehicle_id, d.active
  from public.drivers d
  where public.current_role_name() is not null
    and (public.current_role_name() <> 'agente_externo'
         or d.id in (select public.motoristas_da_cooperativa_atual()))
  order by d.name
$$;

-- Perfis de usuário: e-mail e telefone de motoristas só para Admin e Co_Admin.
drop policy if exists "profiles_select_by_role" on public.profiles;
create policy "profiles_select_by_role" on public.profiles for select using (
  id = auth.uid()
  or (select public.current_role_name()) in ('admin', 'operacional')
  or ((select public.current_role_name()) <> 'agente_externo' and role <> 'motorista')
);

-- Nomes dos perfis de motorista (para "feito por" e listas) sem e-mail e telefone.
create or replace function public.perfis_motoristas_nomes()
returns table (id uuid, full_name text, role text, driver_id uuid, active boolean)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select p.id, p.full_name, p.role, p.driver_id, p.active
  from public.profiles p
  where p.role = 'motorista'
    and public.current_role_name() is not null
    and public.current_role_name() <> 'agente_externo'
$$;

revoke all on function public.motoristas_colegas_atual() from public, anon;
revoke all on function public.motoristas_nomes() from public, anon;
revoke all on function public.perfis_motoristas_nomes() from public, anon;
grant execute on function public.motoristas_colegas_atual() to authenticated, service_role;
grant execute on function public.motoristas_nomes() to authenticated, service_role;
grant execute on function public.perfis_motoristas_nomes() to authenticated, service_role;

commit;
