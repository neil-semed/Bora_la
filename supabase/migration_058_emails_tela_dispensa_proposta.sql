-- ============================================================
-- BORA LÁ - migration_058: tela E-mails (estilo caixa de correio) e
-- direito "Dispensar proposta pedagógica" do Co_Admin.
-- 1) Catálogo dos perfis administrativos: "emails" (tela) e
--    "dispensarproposta" (direito, não é tela).
-- 2) email_envios: leitura/gravação pela nova tela; a Escola lê apenas os
--    e-mails enviados à própria unidade (registro).
-- 3) email_rascunhos: rascunhos e modelos da tela E-mails.
-- Seguro rodar mais de uma vez.
-- ============================================================

alter table public.access_profile_permissions drop constraint if exists access_profile_permissions_screen_key_check;
alter table public.access_profile_permissions add constraint access_profile_permissions_screen_key_check
  check (screen_key in ('dashboard', 'pendencias', 'agenda', 'solicitacao', 'relatorios', 'validacoes', 'km', 'veiculos', 'motoristas', 'cooperativas', 'unidades', 'validadores', 'carrosolicitacoes', 'carronova', 'ajuda', 'avisos', 'usuarios', 'emails', 'dispensarproposta'));

-- E-mails enviados: Admin, Co_Admin (E-mails ou Avisos) e a Escola (só os da própria unidade).
drop policy if exists email_envios_select on public.email_envios;
drop policy if exists email_envios_insert on public.email_envios;
drop policy if exists email_envios_update on public.email_envios;
create policy email_envios_select on public.email_envios for select
  using (
    public.current_role_name() = 'admin'
    or public.has_access_permission('emails', false)
    or public.has_access_permission('avisos', false)
    or (public.current_role_name() = 'escola' and public.current_school_id() is not null
        and destinatarios @> jsonb_build_array(jsonb_build_object('id', public.current_school_id()::text)))
  );
create policy email_envios_insert on public.email_envios for insert
  with check (public.current_role_name() = 'admin' or public.has_access_permission('emails', true) or public.has_access_permission('avisos', true));
create policy email_envios_update on public.email_envios for update
  using (public.current_role_name() = 'admin' or public.has_access_permission('emails', true) or public.has_access_permission('avisos', true))
  with check (public.current_role_name() = 'admin' or public.has_access_permission('emails', true) or public.has_access_permission('avisos', true));

-- Rascunhos e modelos.
create table if not exists public.email_rascunhos (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  criado_por uuid,
  tipo text not null default 'rascunho' check (tipo in ('rascunho', 'modelo')),
  nome text,
  assunto text not null default '',
  mensagem text not null default '',
  modalidade text not null default 'varios' check (modalidade in ('um', 'varios', 'todas')),
  destinatarios jsonb not null default '[]'::jsonb
);
create index if not exists email_rascunhos_tipo_idx on public.email_rascunhos(tipo, updated_at desc);

alter table public.email_rascunhos enable row level security;
drop policy if exists email_rascunhos_all on public.email_rascunhos;
create policy email_rascunhos_all on public.email_rascunhos for all
  using (public.current_role_name() = 'admin' or public.has_access_permission('emails', true))
  with check (public.current_role_name() = 'admin' or public.has_access_permission('emails', true));

notify pgrst, 'reload schema';
