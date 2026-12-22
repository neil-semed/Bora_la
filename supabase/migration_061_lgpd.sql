-- 061: adequação à LGPD.
--   * Aviso de privacidade: contato do encarregado e versão do aviso (app_settings),
--     leitura pública só do que vai no aviso, e ciência registrada por usuário.
--   * E-mail e telefone de usuários: só Admin e Co_Admin; demais perfis veem nomes.
--   * Prazo de guarda: nomes e documentos de passageiros e da lista PCD são apagados
--     após o prazo (padrão 180 dias após a viagem); arquivos de listagem vão para a
--     fila da lixeira do Drive; registros de e-mail perdem o corpo; registros de
--     segurança saem após 6 meses. Roda toda noite (pg_cron) e pode ser rodado pelo Admin.
-- Rode no projeto do Bora Lá (rjuzhscynuleypaewgak), depois da 060.

begin;

-- 1. Configurações ---------------------------------------------------------------
insert into public.app_settings (key, value) values
  ('lgpd_encarregado_nome', 'Setor de Transporte/Excursão - SEMED Nova Lima'),
  ('lgpd_encarregado_email', 'excursao.semed@pnl.mg.gov.br'),
  ('lgpd_encarregado_telefone', ''),
  ('lgpd_prazo_dias', '180'),
  ('lgpd_aviso_versao', '1'),
  ('lgpd_aviso_vigente_desde', to_char(current_date, 'DD/MM/YYYY'))
on conflict (key) do nothing;

-- Dados que o aviso público (sem login) precisa mostrar.
create or replace function public.aviso_privacidade_publico()
returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
  from public.app_settings
  where key in ('lgpd_encarregado_nome', 'lgpd_encarregado_email', 'lgpd_encarregado_telefone',
                'lgpd_prazo_dias', 'lgpd_aviso_versao', 'lgpd_aviso_vigente_desde')
$$;

-- 2. Ciência do aviso por usuário -----------------------------------------------
alter table public.profiles add column if not exists privacidade_ciencia_versao integer;
alter table public.profiles add column if not exists privacidade_ciencia_em timestamptz;

create or replace function public.registrar_ciencia_privacidade()
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v integer;
begin
  if public.current_role_name() is null then raise exception 'Sessão inválida.'; end if;
  select coalesce(nullif(value, '')::integer, 1) into v from public.app_settings where key = 'lgpd_aviso_versao';
  update public.profiles set privacidade_ciencia_versao = coalesce(v, 1), privacidade_ciencia_em = now()
   where id = auth.uid();
  return jsonb_build_object('versao', coalesce(v, 1), 'em', now());
end; $$;

-- Admin publica nova versão do aviso: todos precisam dar ciência de novo.
create or replace function public.publicar_nova_versao_aviso()
returns integer
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v integer;
begin
  if public.current_role_name() is distinct from 'admin' then raise exception 'Somente o Admin.'; end if;
  select coalesce(nullif(value, '')::integer, 1) + 1 into v from public.app_settings where key = 'lgpd_aviso_versao';
  insert into public.app_settings (key, value) values ('lgpd_aviso_versao', v::text)
    on conflict (key) do update set value = excluded.value;
  insert into public.app_settings (key, value) values ('lgpd_aviso_vigente_desde', to_char(current_date, 'DD/MM/YYYY'))
    on conflict (key) do update set value = excluded.value;
  return v;
end; $$;

-- 3. Contatos de usuários só para Admin e Co_Admin --------------------------------
drop policy if exists "profiles_select_by_role" on public.profiles;
create policy "profiles_select_by_role" on public.profiles for select using (
  id = auth.uid()
  or (select public.current_role_name()) in ('admin', 'operacional')
);

-- Nomes (sem e-mail e telefone) para os demais perfis.
create or replace function public.perfis_nomes()
returns table (id uuid, full_name text, role text, school_id uuid, driver_id uuid, cooperativa_id uuid,
               access_profile_id uuid, active boolean)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select p.id, p.full_name, p.role, p.school_id, p.driver_id, p.cooperativa_id, p.access_profile_id, p.active
  from public.profiles p
  where public.current_role_name() is not null
    and public.current_role_name() <> 'agente_externo'
$$;

-- E-mail do validador (Pedagogia) da viagem, para o aviso automático da Escola.
create or replace function public.email_validador(p_profile_id uuid)
returns text
language sql stable security definer
set search_path = public, pg_temp
as $$
  select p.email from public.profiles p
  where p.id = p_profile_id and p.role = 'pedagogia' and p.active
    and public.current_role_name() in ('admin', 'operacional', 'escola', 'pedagogia')
$$;

-- 4. Prazo de guarda --------------------------------------------------------------
alter table public.excursions add column if not exists lgpd_expurgado_em timestamptz;

-- Fila de arquivos de listagem que o Apps Script deve pôr na lixeira do Drive.
create table if not exists public.lgpd_drive_lixeira (
  drive_file_id text primary key,
  excursion_id uuid,
  pedido_em timestamptz not null default now(),
  feito_em timestamptz
);
alter table public.lgpd_drive_lixeira enable row level security;
drop policy if exists "lgpd_drive_lixeira_admin" on public.lgpd_drive_lixeira;
create policy "lgpd_drive_lixeira_admin" on public.lgpd_drive_lixeira for select using (public.current_role_name() = 'admin');

-- Histórico das exclusões (Admin vê na aba Privacidade).
create table if not exists public.lgpd_expurgos (
  id bigint generated always as identity primary key,
  executado_em timestamptz not null default now(),
  origem text not null default 'automatico',
  viagens integer not null default 0,
  passageiros integer not null default 0,
  pcd integer not null default 0,
  arquivos integer not null default 0,
  emails integer not null default 0,
  eventos integer not null default 0
);
alter table public.lgpd_expurgos enable row level security;
drop policy if exists "lgpd_expurgos_admin" on public.lgpd_expurgos;
create policy "lgpd_expurgos_admin" on public.lgpd_expurgos for select using (public.current_role_name() = 'admin');

-- Chave que o Apps Script usa para buscar a fila da lixeira (fica só no banco e no script).
create table if not exists public.lgpd_chaves (
  nome text primary key,
  valor text not null
);
alter table public.lgpd_chaves enable row level security;
insert into public.lgpd_chaves (nome, valor)
  values ('drive', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
  on conflict (nome) do nothing;

create or replace function public.lgpd_prazo_dias()
returns integer
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce((select nullif(trim(value), '')::integer from public.app_settings where key = 'lgpd_prazo_dias'), 180)
$$;

-- Exclusão em si. p_origem: 'automatico' (pg_cron) ou 'manual' (Admin).
create or replace function public.lgpd_expurgar(p_origem text default 'automatico')
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  prazo integer := public.lgpd_prazo_dias();
  ids uuid[];
  n_viagens integer := 0; n_pass integer := 0; n_pcd integer := 0; n_arq integer := 0; n_mail integer := 0; n_ev integer := 0; n_tmp integer := 0;
begin
  -- Pelo pg_cron não há usuário; pela API, só o Admin.
  if auth.uid() is not null and public.current_role_name() is distinct from 'admin' then
    raise exception 'Somente o Admin.';
  end if;
  if prazo is null or prazo <= 0 then return jsonb_build_object('desligado', true); end if;

  select coalesce(array_agg(e.id), '{}') into ids
    from public.excursions e
   where e.trip_date < current_date - prazo
     and e.lgpd_expurgado_em is null;
  n_viagens := coalesce(array_length(ids, 1), 0);

  if n_viagens > 0 then
    delete from public.excursion_passengers where excursion_id = any(ids);
    get diagnostics n_pass = row_count;

    update public.excursion_pcd_students
       set nome_aluno = 'Removido (LGPD)', documento_aluno = null,
           nome_apoio = case when nome_apoio is null then null else 'Removido (LGPD)' end,
           documento_apoio = null
     where excursion_id = any(ids) and nome_aluno <> 'Removido (LGPD)';
    get diagnostics n_pcd = row_count;

    insert into public.lgpd_drive_lixeira (drive_file_id, excursion_id)
      select coalesce(nullif(f.drive_file_id, ''), substring(f.drive_url from '/d/([^/?#]+)')), f.excursion_id
        from public.excursion_listagem_files f
       where f.excursion_id = any(ids)
         and coalesce(nullif(f.drive_file_id, ''), substring(f.drive_url from '/d/([^/?#]+)')) is not null
      on conflict (drive_file_id) do nothing;
    delete from public.excursion_listagem_files where excursion_id = any(ids);
    get diagnostics n_arq = row_count;

    -- Escrita do sistema (a trava de viagens bloqueia quem não tem perfil, como o pg_cron).
    perform set_config('app.bora_la_system_write', 'true', true);
    update public.excursions
       set lgpd_expurgado_em = now(), passenger_access_token = null
     where id = any(ids);
  end if;

  -- Registros de e-mail: fica assunto, data e destinatários; sai o corpo.
  update public.email_envios set mensagem = '[conteúdo removido após o prazo de guarda - LGPD]'
   where created_at < now() - make_interval(days => prazo)
     and mensagem <> '[conteúdo removido após o prazo de guarda - LGPD]';
  get diagnostics n_mail = row_count;
  delete from public.email_rascunhos where tipo = 'rascunho' and updated_at < now() - make_interval(days => prazo);
  get diagnostics n_tmp = row_count;
  n_mail := n_mail + n_tmp;

  -- Registros de segurança: 6 meses.
  delete from public.security_events where criado_em < now() - interval '6 months';
  get diagnostics n_ev = row_count;
  delete from public.password_reset_log where created_at < now() - interval '6 months';
  get diagnostics n_tmp = row_count;
  n_ev := n_ev + n_tmp;

  if n_viagens + n_pass + n_pcd + n_arq + n_mail + n_ev > 0 or p_origem = 'manual' then
    insert into public.lgpd_expurgos (origem, viagens, passageiros, pcd, arquivos, emails, eventos)
      values (coalesce(p_origem, 'automatico'), n_viagens, n_pass, n_pcd, n_arq, n_mail, n_ev);
  end if;
  return jsonb_build_object('viagens', n_viagens, 'passageiros', n_pass, 'pcd', n_pcd,
                            'arquivos', n_arq, 'emails', n_mail, 'eventos', n_ev);
end; $$;

-- O que sai na próxima execução (para a aba Privacidade).
create or replace function public.lgpd_previa()
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare prazo integer := public.lgpd_prazo_dias(); ids uuid[];
begin
  if public.current_role_name() is distinct from 'admin' then raise exception 'Somente o Admin.'; end if;
  if prazo is null or prazo <= 0 then return jsonb_build_object('desligado', true); end if;
  select coalesce(array_agg(id), '{}') into ids from public.excursions
   where trip_date < current_date - prazo and lgpd_expurgado_em is null;
  return jsonb_build_object(
    'viagens', coalesce(array_length(ids, 1), 0),
    'passageiros', (select count(*) from public.excursion_passengers where excursion_id = any(ids)),
    'pcd', (select count(*) from public.excursion_pcd_students where excursion_id = any(ids) and nome_aluno <> 'Removido (LGPD)'),
    'arquivos', (select count(*) from public.excursion_listagem_files where excursion_id = any(ids)),
    'lixeira_pendente', (select count(*) from public.lgpd_drive_lixeira where feito_em is null));
end; $$;

-- Chave do Apps Script (só o Admin lê, para colar nas Propriedades do script).
create or replace function public.lgpd_chave_drive()
returns text
language sql stable security definer
set search_path = public, pg_temp
as $$
  select valor from public.lgpd_chaves where nome = 'drive' and public.current_role_name() = 'admin'
$$;

-- Usadas pelo Apps Script (sem login, com a chave).
create or replace function public.lgpd_drive_pendentes(p_chave text)
returns setof text
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.lgpd_chaves where nome = 'drive' and valor = p_chave) then
    raise exception 'Chave inválida.';
  end if;
  return query select drive_file_id from public.lgpd_drive_lixeira where feito_em is null order by pedido_em limit 200;
end; $$;

create or replace function public.lgpd_drive_confirmar(p_chave text, p_ids text[])
returns integer
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare n integer;
begin
  if not exists (select 1 from public.lgpd_chaves where nome = 'drive' and valor = p_chave) then
    raise exception 'Chave inválida.';
  end if;
  update public.lgpd_drive_lixeira set feito_em = now() where drive_file_id = any(p_ids) and feito_em is null;
  get diagnostics n = row_count;
  return n;
end; $$;

-- 5. Permissões -------------------------------------------------------------------
revoke all on function public.aviso_privacidade_publico() from public;
revoke all on function public.registrar_ciencia_privacidade() from public, anon;
revoke all on function public.publicar_nova_versao_aviso() from public, anon;
revoke all on function public.perfis_nomes() from public, anon;
revoke all on function public.email_validador(uuid) from public, anon;
revoke all on function public.lgpd_prazo_dias() from public, anon;
revoke all on function public.lgpd_expurgar(text) from public, anon;
revoke all on function public.lgpd_previa() from public, anon;
revoke all on function public.lgpd_chave_drive() from public, anon;
revoke all on function public.lgpd_drive_pendentes(text) from public;
revoke all on function public.lgpd_drive_confirmar(text, text[]) from public;
revoke all on public.lgpd_chaves from anon, authenticated;
revoke all on public.lgpd_drive_lixeira from anon;
revoke all on public.lgpd_expurgos from anon;

grant execute on function public.aviso_privacidade_publico() to anon, authenticated, service_role;
grant execute on function public.registrar_ciencia_privacidade() to authenticated, service_role;
grant execute on function public.publicar_nova_versao_aviso() to authenticated, service_role;
grant execute on function public.perfis_nomes() to authenticated, service_role;
grant execute on function public.email_validador(uuid) to authenticated, service_role;
grant execute on function public.lgpd_prazo_dias() to authenticated, service_role;
grant execute on function public.lgpd_expurgar(text) to authenticated, service_role;
grant execute on function public.lgpd_previa() to authenticated, service_role;
grant execute on function public.lgpd_chave_drive() to authenticated, service_role;
grant execute on function public.lgpd_drive_pendentes(text) to anon, authenticated, service_role;
grant execute on function public.lgpd_drive_confirmar(text, text[]) to anon, authenticated, service_role;
grant select on public.lgpd_drive_lixeira, public.lgpd_expurgos to authenticated;

commit;

-- 6. Agendamento noturno (03:15, horário de Brasília = 06:15 UTC) ---------------------
-- Precisa da extensão pg_cron (Database > Extensions > pg_cron). Se ela não estiver
-- ligada, este bloco só avisa; a exclusão pode ser rodada pelo Admin na aba Privacidade.
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron indisponível: ligue a extensão e rode este bloco de novo.';
    return;
  end;
  perform cron.unschedule(jobid) from cron.job where jobname = 'bora-la-lgpd-expurgo';
  perform cron.schedule('bora-la-lgpd-expurgo', '15 6 * * *', $cron$select public.lgpd_expurgar('automatico')$cron$);
end $$;
