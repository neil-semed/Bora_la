// Solicita ao Supabase o e-mail de recuperação sem revelar ou definir senhas.
// Admin: qualquer usuário. Co_Admin (permissão "usuarios"): todos, exceto Admin.
// Cada envio fica registrado em password_reset_log (migration_057).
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
const ORIGEM = 'admin-send-password-reset';
// Endereço da página de nova senha (pode ser trocado pela variável RESET_REDIRECT_URL).
const REDIRECT_PADRAO = 'https://neil-semed.github.io/Bora_la/redefinir-senha.html';

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  const reply = (body: unknown, status = 200) => resposta(cors, body, status);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Método não suportado.' }, 405);
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const auth = req.headers.get('Authorization') || '';
    const caller = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const { data: { user } } = await caller.auth.getUser();
    if (!user) { await registrarEvento(ORIGEM, 'nao_autenticado', req); return reply({ error: 'Não autenticado.' }, 401); }
    const admin = createClient(url, service, { auth: { persistSession: false } });

    const { data: me } = await admin.from('profiles').select('id, role, full_name, email, active').eq('id', user.id).maybeSingle();
    if (!me || me.active === false) { await registrarEvento(ORIGEM, 'acesso_negado', req, user.id); return reply({ error: 'Usuário sem acesso.' }, 403); }
    let ehAdmin = me.role === 'admin';
    if (!ehAdmin) {
      const { data: permitido } = await caller.rpc('has_access_permission', { p_screen_key: 'usuarios' });
      if (me.role !== 'operacional' || !permitido) { await registrarEvento(ORIGEM, 'acesso_negado', req, user.id); return reply({ error: 'Sem permissão para redefinir senhas.' }, 403); }
    }
    if (!(await dentroDoLimite(`${ORIGEM}:${user.id}`, 15, 600))) {
      await registrarEvento(ORIGEM, 'limite_excedido', req, user.id);
      return reply({ error: 'Muitas solicitações. Aguarde alguns minutos.' }, 429);
    }

    const { email, user_id } = await req.json().catch(() => ({}));
    if (!email && !user_id) return reply({ error: 'Informe o usuário.' }, 400);
    if (user_id && !UUID_RE.test(String(user_id))) return reply({ error: 'Usuário inválido.' }, 400);
    if (!user_id && !EMAIL_RE.test(String(email).trim())) return reply({ error: 'E-mail inválido.' }, 400);
    let q = admin.from('profiles').select('id, role, email, full_name, access_profile_id');
    // eq (e não ilike): sem curingas % e _ vindos de fora.
    q = user_id ? q.eq('id', user_id) : q.eq('email', String(email).trim().toLowerCase());
    const { data: alvo } = await q.maybeSingle();
    if (!alvo?.email) return reply({ error: 'Usuário não encontrado.' }, 404);

    if (!ehAdmin && alvo.role === 'admin') return reply({ error: 'A senha do Admin só pode ser redefinida pelo Admin.' }, 403);

    // O link de recuperação é gerado pelo Supabase e enviado pelo Brevo (mesmo remetente dos
    // demais e-mails do Bora Lá): o envio padrão do Supabase só entrega à equipe do projeto.
    const brevoKey = Deno.env.get('BREVO_API_KEY');
    const fromEmail = Deno.env.get('BREVO_FROM_EMAIL');
    const fromName = Deno.env.get('BREVO_FROM_NAME') || 'Bora Lá - Excursões / Semed Nova Lima';
    if (!brevoKey || !fromEmail) return reply({ error: 'Envio de e-mail (Brevo) não configurado nesta função.' }, 500);

    const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
      type: 'recovery', email: alvo.email, options: { redirectTo: Deno.env.get('RESET_REDIRECT_URL') || REDIRECT_PADRAO },
    });
    const actionLink = link?.properties?.action_link;
    if (linkErr || !actionLink) return reply({ error: 'Não foi possível gerar o link de redefinição.' }, 400);

    const nome = String(alvo.full_name || '').replace(/[<>&"]/g, '');
    const html = `<div style="font-family:Arial,sans-serif;max-width:620px;color:#0f172a;line-height:1.5">
      <div style="font-size:18px;font-weight:bold">Bora Lá | Redefinição de senha</div><div style="font-size:12px;color:#475569">SEMED Nova Lima</div>
      <div style="height:3px;background:#16a34a;margin:8px 0 14px"></div>
      <p>Olá${nome ? ', ' + nome : ''},</p>
      <p>Foi solicitada a redefinição da sua senha de acesso ao Bora Lá. Clique no botão abaixo para criar uma nova senha:</p>
      <p style="text-align:center;margin:22px 0"><a href="${actionLink.replace(/"/g, '&quot;')}" style="display:inline-block;background:#16a34a;color:#fff;text-decoration:none;font-weight:bold;padding:12px 26px;border-radius:8px">Criar nova senha</a></p>
      <p style="font-size:12px;color:#475569">O link vale por tempo limitado e só pode ser usado uma vez. Se você não pediu a redefinição, ignore este e-mail: sua senha atual continua valendo.</p>
      <p>Bora Lá - Excursões / Semed Nova Lima</p>
      <div style="margin-top:12px;padding:7px 10px;background:#f1f5f9;border-radius:6px;font-size:11px;font-weight:bold;color:#334155">Esta mensagem é automática. Não responda a este e-mail.</div></div>`;
    const envio = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevoKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender: { email: fromEmail, name: fromName }, to: [{ email: alvo.email, name: alvo.full_name || alvo.email }], subject: 'Bora Lá - redefinição de senha', htmlContent: html }),
    });
    if (!envio.ok) {
      const r = await envio.json().catch(() => ({}));
      return reply({ error: r.message || `O Brevo recusou o envio (HTTP ${envio.status}).` }, 502);
    }

    const { error: logErr } = await admin.from('password_reset_log').insert({
      target_profile_id: alvo.id, target_email: alvo.email, target_name: alvo.full_name || null,
      requested_by: me.id, requested_by_name: me.full_name || me.email || null, channel: 'email',
    });
    return reply({ ok: true, aviso: logErr ? 'E-mail enviado, mas o histórico não foi gravado.' : null });
  } catch (err) {
    console.error(ORIGEM, err);
    return reply({ error: 'Erro interno. Tente novamente.' }, 500);
  }
});
