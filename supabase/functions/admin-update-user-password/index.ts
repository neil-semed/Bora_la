// Admin define diretamente a senha de um usuário (uso excepcional; o fluxo normal é o
// e-mail de redefinição). Só Admin ATIVO; senha de 8 a 72 caracteres; com limite de uso.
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
const ORIGEM = 'admin-update-user-password';

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  const json = (body: unknown, status = 200) => resposta(cors, body, status);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método não suportado.' }, 405);
  try {
    const quem = await usuarioAtivo(req);
    if (!quem) { await registrarEvento(ORIGEM, 'nao_autenticado', req); return json({ error: 'Não autenticado.' }, 401); }
    if (quem.perfil?.role !== 'admin') {
      await registrarEvento(ORIGEM, 'acesso_negado', req, quem.user.id);
      return json({ error: 'Somente administradores podem alterar senhas.' }, 403);
    }
    if (!(await dentroDoLimite(`${ORIGEM}:${quem.user.id}`, 10, 600))) {
      await registrarEvento(ORIGEM, 'limite_excedido', req, quem.user.id);
      return json({ error: 'Muitas solicitações. Aguarde alguns minutos.' }, 429);
    }

    const { user_id, password } = await req.json().catch(() => ({}));
    if (!user_id || !UUID_RE.test(String(user_id)) || typeof password !== 'string' || password.length < 8 || password.length > 72) {
      return json({ error: 'Informe usuário e uma senha com 8 a 72 caracteres.' }, 400);
    }
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { error } = await admin.auth.admin.updateUserById(String(user_id), { password });
    if (error) return json({ error: 'Não foi possível alterar a senha.' }, 400);
    await registrarEvento(ORIGEM, 'senha_alterada_pelo_admin', req, quem.user.id, { alvo: String(user_id) });
    return json({ ok: true });
  } catch (error) {
    console.error(ORIGEM, error);
    return json({ error: 'Erro interno. Tente novamente.' }, 500);
  }
});
