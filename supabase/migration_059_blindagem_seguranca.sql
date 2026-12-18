-- ============================================================
-- BORA LÁ - migration_059: blindagem de segurança
-- 1) Conta bloqueada (profiles.active = false) perde acesso também pela API
--    (antes o bloqueio valia só na tela).
-- 2) Primeiro login de uma conta sem perfil cria o perfil BLOQUEADO
--    (antes nascia como "escola" ativa: qualquer cadastro aberto no Auth
--    ganhava acesso a dados internos).
-- 3) Funções de contexto com search_path fixo (evita sequestro de esquema).
-- 4) O papel anônimo (anon) deixa de executar funções e de acessar tabelas,
--    exceto as 3 funções do portal de passageiros (link com token).
-- 5) Limite de requisições (rate limiting) para as Edge Functions.
-- 6) Registro de eventos de segurança (sem senhas, tokens ou segredos).
-- Seguro rodar mais de uma vez.
-- ============================================================

-- 1) e 3) Funções de contexto: só valem para perfil ATIVO.
create or replace function public.current_role_name()
returns text language sql security definer stable set search_path = public, pg_temp as $$
  select role from public.profiles where id = auth.uid() and active;
$$;

create or replace function public.current_school_id()
returns uuid language sql security definer stable set search_path = public, pg_temp as $$
  select school_id from public.profiles where id = auth.uid() and active;
$$;

create or replace function public.current_driver_id()
returns uuid language sql security definer stable set search_path = public, pg_temp as $$
  select driver_id from public.profiles where id = auth.uid() and active;
$$;

create or replace function public.current_cooperativa_id()
returns uuid language sql security definer stable set search_path = public, pg_temp as $$
  select cooperativa_id from public.profiles where id = auth.uid() and active;
$$;

create or replace function public.has_access_permission(p_screen_key text, p_requires_edit boolean default false)
returns boolean language sql security definer stable set search_path = public, pg_temp as $$
  select exists (
    select 1
    from public.profiles u
    join public.access_profiles ap on ap.id = u.access_profile_id and ap.active
    join public.access_profile_permissions pp on pp.access_profile_id = ap.id
    where u.id = auth.uid()
      and u.active
      and u.role = 'operacional'
      and pp.screen_key = p_screen_key
      and pp.can_view
      and (not p_requires_edit or pp.can_edit)
  );
$$;

-- 2) Primeiro login sem perfil: cria o perfil BLOQUEADO; o Admin libera na tela Usuários.
create or replace function public.ensure_own_profile()
returns public.profiles
language plpgsql security definer set search_path = public, pg_temp as $$
declare result public.profiles;
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  insert into public.profiles (id, email, full_name, role, active)
  values (
    auth.uid(),
    coalesce(auth.jwt() ->> 'email', auth.uid()::text),
    left(coalesce(auth.jwt() -> 'user_metadata' ->> 'full_name', split_part(coalesce(auth.jwt() ->> 'email', ''), '@', 1)), 120),
    'escola',
    false
  ) on conflict (id) do nothing;
  select * into result from public.profiles where id = auth.uid();
  return result;
end;
$$;
revoke all on function public.ensure_own_profile() from public, anon;
grant execute on function public.ensure_own_profile() to authenticated;

-- 4) Papel anônimo: sem funções e sem tabelas (o RLS já negava; agora nem chega lá).
revoke execute on all functions in schema public from anon;
revoke execute on all functions in schema public from public;
grant execute on all functions in schema public to authenticated, service_role;
grant execute on function public.get_passenger_portal(text) to anon;
grant execute on function public.get_passenger_portal_rows(text) to anon;
grant execute on function public.save_passenger_portal(text, jsonb) to anon;
alter default privileges in schema public revoke execute on functions from anon;
alter default privileges in schema public revoke execute on functions from public;

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;

-- 5) Limite de requisições (usado pelas Edge Functions com a chave de serviço).
create table if not exists public.api_rate_limits (
  chave text not null,
  janela_inicio timestamptz not null,
  total integer not null default 0,
  primary key (chave, janela_inicio)
);
alter table public.api_rate_limits enable row level security;
-- sem políticas: só a chave de serviço (Edge Functions) lê/escreve.

create or replace function public.consumir_limite(p_chave text, p_limite integer, p_janela_segundos integer)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_inicio timestamptz; v_total integer;
begin
  if p_chave is null or length(p_chave) > 200 or p_limite < 1 or p_janela_segundos < 1 then return false; end if;
  v_inicio := to_timestamp(floor(extract(epoch from now()) / p_janela_segundos) * p_janela_segundos);
  insert into public.api_rate_limits (chave, janela_inicio, total) values (p_chave, v_inicio, 1)
  on conflict (chave, janela_inicio) do update set total = public.api_rate_limits.total + 1
  returning total into v_total;
  -- limpeza ocasional das janelas antigas
  if random() < 0.02 then delete from public.api_rate_limits where janela_inicio < now() - interval '1 day'; end if;
  return v_total <= p_limite;
end;
$$;
revoke all on function public.consumir_limite(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consumir_limite(text, integer, integer) to service_role;

-- 6) Eventos de segurança (falhas de autenticação, acessos negados, limites excedidos).
create table if not exists public.security_events (
  id bigint generated always as identity primary key,
  criado_em timestamptz not null default now(),
  origem text not null,          -- nome da função/tela
  evento text not null,          -- nao_autenticado | acesso_negado | limite_excedido | entrada_invalida | arquivo_recusado
  user_id uuid,
  ip text,
  detalhe jsonb not null default '{}'::jsonb
);
create index if not exists security_events_criado_idx on public.security_events(criado_em desc);
alter table public.security_events enable row level security;
drop policy if exists security_events_select_admin on public.security_events;
create policy security_events_select_admin on public.security_events for select
  using (public.current_role_name() = 'admin');
-- gravação só pela chave de serviço (Edge Functions); sem política de insert para usuários.

-- 6b) Leitura de cadastros de apoio: exige perfil ATIVO (antes bastava estar logado,
--     inclusive com conta bloqueada ou recém-criada sem liberação).
drop policy if exists "schools_select_all" on public.schools;
create policy "schools_select_all" on public.schools for select using (public.current_role_name() is not null);
drop policy if exists "app_settings_select_all" on public.app_settings;
create policy "app_settings_select_all" on public.app_settings for select using (public.current_role_name() is not null);
drop policy if exists "access_profiles_select_authenticated" on public.access_profiles;
create policy "access_profiles_select_authenticated" on public.access_profiles for select using (public.current_role_name() is not null);
drop policy if exists "access_profile_permissions_select_authenticated" on public.access_profile_permissions;
create policy "access_profile_permissions_select_authenticated" on public.access_profile_permissions for select using (public.current_role_name() is not null);
drop policy if exists "role_screen_permissions_select_authenticated" on public.role_screen_permissions;
create policy "role_screen_permissions_select_authenticated" on public.role_screen_permissions for select using (public.current_role_name() is not null);
drop policy if exists "vehicles_select_by_role" on public.vehicles;
create policy "vehicles_select_by_role" on public.vehicles for select using (
  (select public.current_role_name()) is not null
  and ((select public.current_role_name()) <> 'agente_externo' or id in (select public.veiculos_da_cooperativa_atual()))
);
drop policy if exists "validation_sectors_select" on public.validation_sectors;
create policy "validation_sectors_select" on public.validation_sectors for select using (public.current_role_name() is not null);
drop policy if exists "validation_targets_select" on public.validation_targets;
create policy "validation_targets_select" on public.validation_targets for select using (public.current_role_name() is not null);
drop policy if exists "validator_sector_assignments_select" on public.validator_sector_assignments;
create policy "validator_sector_assignments_select" on public.validator_sector_assignments for select using (public.current_role_name() is not null);
drop policy if exists "ajuda_faq_select" on public.ajuda_faq;
create policy "ajuda_faq_select" on public.ajuda_faq for select using (public.current_role_name() is not null);
drop policy if exists "ajuda_dicas_select" on public.ajuda_dicas;
create policy "ajuda_dicas_select" on public.ajuda_dicas for select using (public.current_role_name() is not null);

-- 7) Portal público de passageiros: tamanho máximo dos campos (vale para gravações novas).
alter table public.excursion_passengers drop constraint if exists excursion_passengers_tamanho_check;
alter table public.excursion_passengers add constraint excursion_passengers_tamanho_check
  check (char_length(coalesce(nome, '')) <= 200 and char_length(coalesce(documento, '')) <= 40) not valid;

notify pgrst, 'reload schema';
