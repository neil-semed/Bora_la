// BORA LÁ - EXCURSÕES | envio transacional pelo Brevo.
//
// Secrets obrigatórios no Supabase:
// - BREVO_API_KEY: chave criada em Brevo > SMTP & API > API Keys.
// - BREVO_FROM_EMAIL: remetente já verificado no Brevo.
// - BREVO_FROM_NAME: opcional; padrão "Bora Lá - Excursões / Semed Nova Lima".
//
// A função preserva a autorização: administradores autenticados podem disparar
// e-mails; a cooperativa (agente_externo) só pode avisar o e-mail do setor. O destinatário e a cópia são recebidos do próprio sistema.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, resposta, dentroDoLimite, registrarEvento, clienteServico } from '../_shared/seguranca.ts';

const ORIGEM = 'send-cooperativa-email';
const MAX_DESTINATARIOS = 60;      // para + cópia + cópia oculta, por chamada
const MAX_ASSUNTO = 300;
const MAX_CORPO = 200_000;         // caracteres (texto ou HTML)

function emails(value: unknown) {
  return String(value || '')
    .split(/[;,\n]+/)
    .map((email) => email.trim())
    .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
}

Deno.serve(async (req) => {
  const CORS_HEADERS = corsHeaders(req);
  const json = (body: unknown, status = 200) => resposta(CORS_HEADERS, body, status);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Método não suportado.' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const brevoKey = Deno.env.get('BREVO_API_KEY');
    const fromEmail = Deno.env.get('BREVO_FROM_EMAIL');
    const fromName = Deno.env.get('BREVO_FROM_NAME') || 'Bora Lá - Excursões / Semed Nova Lima';

    const authHeader = req.headers.get('Authorization') || '';
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !user) { await registrarEvento(ORIGEM, 'nao_autenticado', req); return json({ error: 'Não autenticado.' }, 401); }

    const { data: perfilLido } = await callerClient
      .from('profiles').select('role, active').eq('id', user.id).single();
    // Conta bloqueada não envia nada.
    const callerProfile = perfilLido && perfilLido.active !== false ? perfilLido : null;
    const ehAdmin = callerProfile?.role === 'admin';
    // Cooperativa (agente_externo): só pode avisar o e-mail do setor (aceite de ATF/PCD).
    // Cooperativa e Escola: só podem avisar o e-mail do setor (aceite ATF/PCD; nova solicitação).
    // Pedagogia: também só o e-mail do setor (aviso de nova solicitação registrada por ela).
    const ehCooperativa = callerProfile?.role === 'agente_externo' || callerProfile?.role === 'escola' || callerProfile?.role === 'pedagogia';
    // Perfil administrativo (ex.: Co_Admin) com Agenda Mestra · editar envia como o Admin.
    let ehOperacionalAgenda = false;
    if (callerProfile?.role === 'operacional') {
      const { data: pode } = await callerClient.rpc('has_access_permission', { p_screen_key: 'agenda', p_requires_edit: true });
      const { data: podeRel } = await callerClient.rpc('has_access_permission', { p_screen_key: 'relatorios', p_requires_edit: true });
      ehOperacionalAgenda = pode === true || podeRel === true;
    }
    if (!ehAdmin && !ehCooperativa && !ehOperacionalAgenda) {
      await registrarEvento(ORIGEM, 'acesso_negado', req, user.id);
      return json({ error: 'Somente administradores podem enviar e-mails automáticos.' }, 403);
    }
    // Limite de envios: administração 300/10 min; demais perfis 40/10 min.
    if (!(await dentroDoLimite(`${ORIGEM}:${user.id}`, (ehAdmin || ehOperacionalAgenda) ? 300 : 40, 600))) {
      await registrarEvento(ORIGEM, 'limite_excedido', req, user.id);
      return json({ error: 'Muitos envios em pouco tempo. Aguarde alguns minutos.' }, 429);
    }

    if (!brevoKey || !fromEmail) {
      return json({ error: 'Brevo não configurado. Cadastre BREVO_API_KEY e BREVO_FROM_EMAIL nos secrets do Supabase.' }, 500);
    }

    const body = await req.json().catch(() => ({}));
    const to = emails(body?.to);
    const cc = emails(body?.cc);
    // Cópia oculta (1 para N): só Admin e perfil administrativo.
    const bcc = (ehAdmin || ehOperacionalAgenda) ? emails(body?.bcc) : [];
    const subject = String(body?.subject || '').replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_ASSUNTO);
    if (to.length + cc.length + bcc.length > MAX_DESTINATARIOS) {
      await registrarEvento(ORIGEM, 'entrada_invalida', req, user.id, { motivo: 'destinatarios_demais', total: to.length + cc.length + bcc.length });
      return json({ error: `No máximo ${MAX_DESTINATARIOS} destinatários por envio.` }, 400);
    }
    if (String(body?.text || '').length > MAX_CORPO || String(body?.html || '').length > MAX_CORPO) {
      return json({ error: 'Mensagem grande demais.' }, 400);
    }
    // Aviso de "não responda" no fim de todo e-mail automático. Exceção: e-mails às
    // cooperativas (ATF/PCD), que podem responder; só Admin/administrativo pede essa exceção.
    const permitirResposta = body?.permitirResposta === true && (ehAdmin || ehOperacionalAgenda);
    const AVISO = 'Esta mensagem é automática. Não responda a este e-mail.';
    const textoBase = String(body?.text || '').trim();
    const htmlBase = String(body?.html || '').trim();
    // Frase no fim do corpo (após a assinatura), com fundo cinza-claro e negrito.
    const text = textoBase && !permitirResposta ? `${textoBase}\n\n${AVISO}` : textoBase;
    const html = htmlBase && !permitirResposta
      ? `${htmlBase}<p style="margin:16px 0 0;padding:8px 12px;background:#f1f5f9;border-radius:6px;font-family:Arial,sans-serif;font-size:12px;font-weight:bold;color:#334155">${AVISO}</p>`
      : htmlBase;
    if (!to.length || !subject || (!text && !html)) {
      return json({ error: 'Faltam destinatário, assunto e conteúdo do e-mail.' }, 400);
    }
    if (ehCooperativa) {
      const { data: settings } = await callerClient.from('app_settings').select('key,value').in('key', ['email_copia_setor', 'remetente_email']);
      const setor = new Set((settings || []).flatMap((r: { value: string }) => emails(r.value)).map((e) => e.toLowerCase()));
      // Escola e Pedagogia também avisam os setores pedagógicos (e-mail do setor) e os validadores.
      if (callerProfile?.role !== 'agente_externo') {
        const { data: setoresPed } = await callerClient.from('validation_sectors').select('email');
        (setoresPed || []).flatMap((r: { email: string | null }) => emails(r.email)).forEach((e) => setor.add(e.toLowerCase()));
        const { data: validadores } = await clienteServico().from('profiles').select('email').eq('role', 'pedagogia').eq('active', true);
        (validadores || []).flatMap((r: { email: string | null }) => emails(r.email)).forEach((e) => setor.add(e.toLowerCase()));
      }
      if (cc.length || !to.every((e) => setor.has(e.toLowerCase()))) {
        await registrarEvento(ORIGEM, 'acesso_negado', req, user.id, { motivo: 'destinatario_fora_do_setor' });
        return json({ error: 'Este perfil só pode enviar avisos para o e-mail do setor de transporte ou dos setores pedagógicos.' }, 403);
      }
    }

    const payload: Record<string, unknown> = {
      sender: { email: fromEmail, name: fromName },
      to: to.map((email) => ({ email })),
      subject,
      ...(text ? { textContent: text } : {}),
      ...(html ? { htmlContent: html } : {}),
      ...(cc.length ? { cc: cc.map((email) => ({ email })) } : {}),
      ...(bcc.length ? { bcc: bcc.map((email) => ({ email })) } : {}),
    };
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevoKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    const result = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      console.error(ORIGEM, 'Brevo', resp.status, result?.code);
      return json({ error: `O Brevo recusou o envio (HTTP ${resp.status}).` }, 502);
    }
    return json({ ok: true, id: result.messageId || result.message_id || null });
  } catch (err) {
    console.error(ORIGEM, err);
    return json({ error: 'Erro interno ao enviar o e-mail.' }, 500);
  }
});
