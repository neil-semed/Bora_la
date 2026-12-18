// ============================================================
// BORA LÁ - EXCURSÕES | Edge Function: admin-create-user
//
// Cria um login novo (e-mail + senha) direto pela tela "Usuários" do sistema,
// sem precisar entrar no painel do Supabase toda vez. Só quem já é Admin no
// app consegue chamar essa função (ela confere isso sozinha, olhando o token
// de quem está chamando).
//
// COMO PUBLICAR (uma vez só, veja o passo a passo completo no README):
//   1. Instale a Supabase CLI e faça login (supabase login)
//   2. supabase link --project-ref <ref-do-seu-projeto>
//   3. supabase functions deploy admin-create-user
// Pronto - a função já fica disponível em:
//   https://<seu-projeto>.supabase.co/functions/v1/admin-create-user
// (não precisa configurar nenhuma variável de ambiente: SUPABASE_URL,
// SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY já ficam disponíveis
// automaticamente pra toda Edge Function do seu projeto)
// ============================================================

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

// ---- utilidades de segurança (cópia de _shared/seguranca.ts, para publicar pelo painel) ----
// ============================================================
// BORA LÁ - Edge Functions | utilidades de segurança compartilhadas
// - CORS restrito às origens permitidas (variável ALLOWED_ORIGINS).
// - Respostas de erro sem detalhes internos (stack/mensagens do banco).
// - Limite de requisições por usuário/IP (tabela api_rate_limits, migration_059).
// - Registro de eventos de segurança (tabela security_events, migration_059),
//   sem senhas, tokens ou conteúdo de e-mail.
// ============================================================

// Origens do site. Configure em: Supabase > Edge Functions > Secrets > ALLOWED_ORIGINS
// (lista separada por vírgula). Padrão: o GitHub Pages do Bora Lá.
const ORIGENS_PADRAO = 'https://neil-semed.github.io';

function origensPermitidas(variavel = 'ALLOWED_ORIGINS'): string[] {
  return String(Deno.env.get(variavel) || ORIGENS_PADRAO)
    .split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
}

// aberto = true só para as pontes chamadas por outro sistema quando a variável
// específica não foi configurada (mantém o funcionamento atual do MarkCarro).
function corsHeaders(req: Request, opcoes: { variavel?: string; aberto?: boolean; metodos?: string } = {}) {
  const variavel = opcoes.variavel || 'ALLOWED_ORIGINS';
  const configurada = !!Deno.env.get(variavel);
  const origem = (req.headers.get('Origin') || '').replace(/\/$/, '');
  const lista = origensPermitidas(variavel);
  const permitir = (!configurada && opcoes.aberto) ? '*' : (lista.includes(origem) ? origem : lista[0]);
  return {
    'Access-Control-Allow-Origin': permitir,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': opcoes.metodos || 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
}

function resposta(cors: Record<string, string>, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
}

function ipDe(req: Request) {
  return (req.headers.get('x-forwarded-for') || req.headers.get('cf-connecting-ip') || '').split(',')[0].trim().slice(0, 64) || null;
}

function clienteServico(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
}

// Registra um evento de segurança. Nunca lança erro (o registro é complementar).
async function registrarEvento(origem: string, evento: string, req: Request, userId: string | null = null, detalhe: Record<string, unknown> = {}) {
  try {
    await clienteServico().from('security_events').insert({ origem, evento, user_id: userId, ip: ipDe(req), detalhe });
  } catch (_) { /* sem registro: segue */ }
}

// true = dentro do limite. Se a migration_059 ainda não foi aplicada, não bloqueia.
async function dentroDoLimite(chave: string, limite: number, janelaSegundos: number) {
  try {
    const { data, error } = await clienteServico().rpc('consumir_limite', { p_chave: chave, p_limite: limite, p_janela_segundos: janelaSegundos });
    if (error) return true;
    return data !== false;
  } catch (_) { return true; }
}

// Confere o token de quem chamou e devolve o usuário e o perfil ATIVO (ou null).
async function usuarioAtivo(req: Request) {
  const url = Deno.env.get('SUPABASE_URL')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const authHeader = req.headers.get('Authorization') || '';
  if (!/^Bearer\s+\S+/i.test(authHeader)) return null;
  const caller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: { user }, error } = await caller.auth.getUser();
  if (error || !user) return null;
  const { data: perfil } = await clienteServico().from('profiles')
    .select('id, role, active, full_name, email, access_profile_id').eq('id', user.id).maybeSingle();
  if (!perfil || perfil.active === false) return { user, perfil: null, caller };
  return { user, perfil, caller };
}

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
function textoLimitado(v: unknown, max: number) {
  return String(v ?? '').slice(0, max);
}
// ---- fim das utilidades ----

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORIGEM = 'admin-create-user';

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  const json = (body: unknown, status = 200) => resposta(cors, body, status);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método não suportado.' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    // 1) Quem chama precisa ser Admin ATIVO (conferido no servidor, pelo token).
    const quem = await usuarioAtivo(req);
    if (!quem) { await registrarEvento(ORIGEM, 'nao_autenticado', req); return json({ error: 'Não autenticado.' }, 401); }
    if (!quem.perfil || quem.perfil.role !== 'admin') {
      await registrarEvento(ORIGEM, 'acesso_negado', req, quem.user.id);
      return json({ error: 'Só administradores podem criar usuários.' }, 403);
    }
    if (!(await dentroDoLimite(`${ORIGEM}:${quem.user.id}`, 30, 600))) {
      await registrarEvento(ORIGEM, 'limite_excedido', req, quem.user.id);
      return json({ error: 'Muitas solicitações. Aguarde alguns minutos.' }, 429);
    }

    // 2) Lê e valida os dados do novo usuário.
    const body = await req.json().catch(() => ({}));
    const email = textoLimitado(body?.email, 254).trim().toLowerCase();
    const password = typeof body?.password === 'string' ? body.password : '';
    const full_name = textoLimitado(body?.full_name, 120).trim();
    const phone = textoLimitado(body?.phone, 40).trim();
    const { role, school_id, driver_id, setor_pedagogico, access_profile_id, cooperativa_id } = body || {};
    if (!email || !password || !role) return json({ error: 'Preencha e-mail, senha e perfil.' }, 400);
    if (!EMAIL_RE.test(email)) return json({ error: 'E-mail inválido.' }, 400);
    if (password.length < 8 || password.length > 72) return json({ error: 'A senha deve ter entre 8 e 72 caracteres.' }, 400);
    if (!['admin', 'escola', 'pedagogia', 'motorista', 'operacional', 'agente_externo'].includes(role)) {
      return json({ error: 'Perfil inválido.' }, 400);
    }
    for (const v of [school_id, driver_id, access_profile_id, cooperativa_id]) {
      if (v && !UUID_RE.test(String(v))) return json({ error: 'Vínculo inválido.' }, 400);
    }
    if (role === 'operacional' && !access_profile_id) {
      return json({ error: 'Selecione o perfil administrativo.' }, 400);
    }
    if (role === 'agente_externo' && !cooperativa_id) {
      return json({ error: 'Selecione a cooperativa do agente externo.' }, 400);
    }

    // 3) Cria o login (Auth) e o perfil (profiles), usando a chave de serviço
    //    (só disponível aqui no servidor - nunca no navegador)
    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (createErr) return json({ error: /already|registered|exists/i.test(createErr.message) ? 'Já existe um login com este e-mail.' : 'Não foi possível criar o login.' }, 400);

    const { error: profileErr } = await admin.from('profiles').upsert({
      id: created.user.id,
      email,
      full_name: full_name || null,
      // Motorista usa o telefone do cadastro de motorista; nos demais perfis o
      // contato é o telefone que acompanha a solicitação e aparece na agenda.
      phone: role === 'motorista' ? null : (phone || null),
      role,
      active: true,
      school_id: role === 'escola' ? school_id || null : null,
      driver_id: role === 'motorista' ? driver_id || null : null,
      setor_pedagogico: role === 'pedagogia' ? textoLimitado(setor_pedagogico, 60) || null : null,
      access_profile_id: role === 'operacional' ? access_profile_id : null,
      cooperativa_id: role === 'agente_externo' ? cooperativa_id : null,
    });
    if (profileErr) {
      await admin.auth.admin.deleteUser(created.user.id).catch(() => {});
      return json({ error: 'Não foi possível gravar o perfil.' }, 400);
    }

    return json({ ok: true, id: created.user.id });
  } catch (err) {
    console.error(ORIGEM, err);
    return json({ error: 'Erro interno. Tente novamente.' }, 500);
  }
});
