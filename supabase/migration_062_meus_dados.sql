-- 062: "Meus dados" (direitos do titular, LGPD art. 18) para Escola, Pedagogia,
-- Financeiro e Cooperativa. Pedidos de correção, outros pedidos e exclusão vão ao
-- Admin, que responde na tela Privacidade (LGPD). Prazo de resposta: 15 dias (art. 19, II).
-- Rode no projeto do Bora Lá (rjuzhscynuleypaewgak), depois da 061.

begin;

create table if not exists public.lgpd_pedidos (
  id uuid primary key default gen_random_uuid(),
  criado_em timestamptz not null default now(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  tipo text not null check (tipo in ('correcao', 'outro', 'exclusao')),
  assunto text,
  valor text,
  descricao text,
  status text not null default 'aberto' check (status in ('aberto', 'em_analise', 'concluido', 'recusado')),
  resposta text,
  respondido_por uuid,
  respondido_em timestamptz,
  constraint lgpd_pedidos_tamanhos check (
    coalesce(length(assunto), 0) <= 80 and coalesce(length(valor), 0) <= 200
    and coalesce(length(descricao), 0) <= 2000 and coalesce(length(resposta), 0) <= 2000)
);
create index if not exists lgpd_pedidos_user_idx on public.lgpd_pedidos(user_id, criado_em desc);
create index if not exists lgpd_pedidos_status_idx on public.lgpd_pedidos(status, criado_em);

alter table public.lgpd_pedidos enable row level security;
drop policy if exists "lgpd_pedidos_select" on public.lgpd_pedidos;
create policy "lgpd_pedidos_select" on public.lgpd_pedidos for select using (
  user_id = auth.uid() or public.current_role_name() = 'admin'
);
-- Escrita só pelas funções abaixo.
revoke all on public.lgpd_pedidos from anon;
grant select on public.lgpd_pedidos to authenticated;

-- Novo pedido do próprio usuário (avisa os Admins no sino).
create or replace function public.criar_pedido_lgpd(p_tipo text, p_assunto text, p_valor text, p_descricao text)
returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare novo uuid; nome text; rotulo text;
begin
  if coalesce(public.current_role_name(), '') not in ('escola', 'pedagogia', 'financeiro', 'agente_externo') then
    raise exception 'Seu perfil não usa esta tela.';
  end if;
  if p_tipo not in ('correcao', 'outro', 'exclusao') then raise exception 'Tipo de pedido inválido.'; end if;
  if p_tipo = 'correcao' and nullif(trim(p_valor), '') is null then raise exception 'Informe o valor correto.'; end if;
  if p_tipo = 'outro' and nullif(trim(p_descricao), '') is null then raise exception 'Descreva o pedido.'; end if;
  if (select count(*) from public.lgpd_pedidos where user_id = auth.uid() and status in ('aberto', 'em_analise')) >= 5 then
    raise exception 'Você já tem 5 pedidos em aberto. Aguarde a resposta do Admin.';
  end if;
  if p_tipo = 'exclusao' and exists (select 1 from public.lgpd_pedidos where user_id = auth.uid() and tipo = 'exclusao' and status in ('aberto', 'em_analise')) then
    raise exception 'Já existe um pedido de exclusão em aberto.';
  end if;
  insert into public.lgpd_pedidos (user_id, tipo, assunto, valor, descricao)
    values (auth.uid(), p_tipo, left(nullif(trim(p_assunto), ''), 80), left(nullif(trim(p_valor), ''), 200), left(nullif(trim(p_descricao), ''), 2000))
    returning id into novo;
  select coalesce(full_name, email) into nome from public.profiles where id = auth.uid();
  rotulo := case p_tipo when 'correcao' then 'correção de dado' when 'exclusao' then 'exclusão da conta' else 'pedido sobre dados' end;
  insert into public.notifications (user_id, title, message)
    select p.id, 'Pedido LGPD: ' || rotulo,
           coalesce(nome, 'Um usuário') || ' fez um pedido de ' || rotulo || '. Responda em Privacidade (LGPD) em até 15 dias.'
      from public.profiles p where p.role = 'admin' and p.active;
  return novo;
end; $$;

-- Resposta do Admin (avisa quem pediu no sino; o e-mail sai pelo app).
create or replace function public.responder_pedido_lgpd(p_id uuid, p_status text, p_resposta text)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare r public.lgpd_pedidos%rowtype;
begin
  if public.current_role_name() is distinct from 'admin' then raise exception 'Somente o Admin.'; end if;
  if p_status not in ('em_analise', 'concluido', 'recusado') then raise exception 'Situação inválida.'; end if;
  if p_status in ('concluido', 'recusado') and nullif(trim(p_resposta), '') is null then raise exception 'Escreva a resposta.'; end if;
  update public.lgpd_pedidos
     set status = p_status, resposta = left(nullif(trim(p_resposta), ''), 2000), respondido_por = auth.uid(), respondido_em = now()
   where id = p_id
  returning * into r;
  if not found then raise exception 'Pedido não encontrado.'; end if;
  insert into public.notifications (user_id, title, message)
    values (r.user_id,
            case p_status when 'concluido' then 'Seu pedido sobre dados foi concluído'
                          when 'recusado' then 'Seu pedido sobre dados foi respondido'
                          else 'Seu pedido sobre dados está em análise' end,
            coalesce(left(nullif(trim(p_resposta), ''), 500), 'O Admin está analisando o seu pedido.') || ' (veja em Meus dados)');
end; $$;

-- Anonimiza e bloqueia a conta de um pedido de exclusão. Viagens e pareceres ficam,
-- sem identificar a pessoa (registros oficiais, art. 16).
create or replace function public.anonimizar_conta_lgpd(p_pedido uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare r public.lgpd_pedidos%rowtype; antigo text; novo_email text;
begin
  if public.current_role_name() is distinct from 'admin' then raise exception 'Somente o Admin.'; end if;
  select * into r from public.lgpd_pedidos where id = p_pedido and tipo = 'exclusao';
  if not found then raise exception 'Pedido de exclusão não encontrado.'; end if;
  if r.user_id = auth.uid() then raise exception 'O Admin não pode anonimizar a própria conta.'; end if;
  select email into antigo from public.profiles where id = r.user_id;
  novo_email := 'removido+' || replace(r.user_id::text, '-', '') || '@bora-la.invalid';

  update public.profiles set full_name = 'Usuário removido', email = novo_email, phone = null, active = false
   where id = r.user_id;
  if antigo is not null then
    perform set_config('app.bora_la_system_write', 'true', true);
    update public.excursions
       set requester_name = 'Usuário removido', requester_contact = null, requester_email = null
     where lower(requester_email) = lower(antigo);
  end if;

  -- Login: troca o e-mail, apaga os metadados e bloqueia (colunas variam por versão do Auth).
  update auth.users set email = novo_email, raw_user_meta_data = '{}'::jsonb where id = r.user_id;
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'banned_until') then
    execute 'update auth.users set banned_until = ''infinity'' where id = $1' using r.user_id;
  end if;
  if exists (select 1 from information_schema.tables where table_schema = 'auth' and table_name = 'identities') then
    execute 'delete from auth.identities where user_id = $1' using r.user_id;
  end if;
  if exists (select 1 from information_schema.tables where table_schema = 'auth' and table_name = 'sessions') then
    execute 'delete from auth.sessions where user_id = $1' using r.user_id;
  end if;

  update public.lgpd_pedidos
     set status = 'concluido', respondido_por = auth.uid(), respondido_em = now(),
         resposta = coalesce(resposta, 'Conta anonimizada e bloqueada.')
   where id = p_pedido;
end; $$;

-- E-mails que a própria pessoa enviou pelo sistema (para "Baixar meus dados").
create or replace function public.meus_emails_enviados()
returns table (criado_em timestamptz, assunto text, status text)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select e.created_at, e.assunto, e.status from public.email_envios e
   where e.sent_by = auth.uid() and public.current_role_name() is not null
   order by e.created_at desc limit 2000
$$;

revoke all on function public.criar_pedido_lgpd(text, text, text, text) from public, anon;
revoke all on function public.responder_pedido_lgpd(uuid, text, text) from public, anon;
revoke all on function public.anonimizar_conta_lgpd(uuid) from public, anon;
revoke all on function public.meus_emails_enviados() from public, anon;
grant execute on function public.criar_pedido_lgpd(text, text, text, text) to authenticated;
grant execute on function public.responder_pedido_lgpd(uuid, text, text) to authenticated;
grant execute on function public.anonimizar_conta_lgpd(uuid) to authenticated;
grant execute on function public.meus_emails_enviados() to authenticated;

commit;
