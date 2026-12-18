// ============================================================
// BORA LÁ - EXCURSÕES | Edge Function: agenda-veiculos
//
// Bridge de LEITURA (só isso) pro MarkCarro conseguir montar uma agenda
// combinada mostrando quais placas já estão ocupadas nos dois sistemas no
// mesmo dia - MarkCarro é outro projeto Supabase (login/tabelas
// separados), então não tem como ele ler "excursions" direto por RLS.
//
// Só devolve o que é preciso pra evitar bater 2 vans no mesmo horário e pra
// identificar quem está escalado: data, turno, horários, destino, a(s)
// PLACA(s) e o NOME do motorista - nada de aluno, escola, documento,
// telefone etc. Não recebe nem devolve nenhum dado sensível, então não
// exige login: qualquer chamada com a anon key do projeto (que já é
// pública, fica no código do site) e dentro do período pedido funciona.
// Usa a chave de serviço (service_role) só INTERNAMENTE, pra enxergar
// todas as excursões (bypassando RLS), mas nunca devolve mais do que os
// campos listados abaixo.
//
// Considera "ocupando a van" o mesmo critério que o próprio app já usa em
// viagemConfirmadaParaMotorista() (app.js): status IN ('approved',
// 'in_transit','completed') E situacao NÃO IN ('cancelada','reprovada') -
// uma excursão pode continuar com status "approved" mesmo depois de
// cancelada/reprovada na "situação" (o campo mais detalhado), então
// checar só o status sozinho mostraria van ocupada por engano.
//
// Parâmetros (GET, querystring, ou POST com body JSON): desde, ate (datas
// YYYY-MM-DD, obrigatórias, intervalo de no máximo 90 dias por chamada).
//
// COMO PUBLICAR:
//   1. supabase login
//   2. supabase link --project-ref rjuzhscynuleypaewgak
//   3. supabase functions deploy agenda-veiculos --no-verify-jwt
//      (--no-verify-jwt: MarkCarro chama isso sem sessão/login neste
//      projeto - só com a anon key no header apikey, que o Supabase já
//      exige por padrão em toda function)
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

// SEGURANÇA (revisão 2026-12): sem login, a função devolve só o necessário para
// saber se a van está ocupada (data, horários, placa, motorista, destino, status).
// Nome/telefone do solicitante e endereços só saem para quem envia um token de
// sessão válido do MarkCarro ou do próprio Bora Lá (Authorization: Bearer <token>).
// O modo "debug" (que devolvia linhas completas de motoristas e veículos) foi removido.
const MARKCARRO_SUPABASE_URL = 'https://gvtgtdhfciqegnjqcqlf.supabase.co';
const MARKCARRO_ANON_KEY = Deno.env.get('MARKCARRO_ANON_KEY') || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd2dGd0ZGhmY2lxZWduanFjcWxmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg1NTMyNDcsImV4cCI6MjEwNDEyOTI0N30.9E3-rFSagbTmz5cUcCBER0RMvlwi0oLSy6LwxWazWcs';
let CORS_HEADERS: Record<string, string> = {};

async function sessaoValida(req: Request): Promise<boolean> {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token.split('.').length !== 3) return false;
  const tentativas = [
    { url: MARKCARRO_SUPABASE_URL, key: MARKCARRO_ANON_KEY },
    { url: Deno.env.get('SUPABASE_URL')!, key: Deno.env.get('SUPABASE_ANON_KEY')! },
  ];
  for (const t of tentativas) {
    if (token === t.key) continue; // a chave pública (anon) não é sessão
    const r = await fetch(`${t.url}/auth/v1/user`, { headers: { apikey: t.key, Authorization: `Bearer ${token}` } }).catch(() => null);
    if (r?.ok) return true;
  }
  return false;
}

const STATUS_OCUPA = ['approved', 'in_transit', 'completed'];
const SITUACAO_NAO_OCUPA = ['cancelada', 'reprovada'];
const LIMITE_DIAS = 90;

// PEDIDO DO USUÁRIO ("mostrar o status da viagem, texto e demais
// informações... vide print"): mesmos rótulos/mesma conta que o próprio
// app.js do Bora Lá usa no card do motorista (SITUACAO_LABELS, ATF_LABELS,
// numeroViagensIndicadas) - repetidos aqui porque o MarkCarro não tem
// acesso a essas tabelas/lógica, só ao que esta function devolve.
const SITUACAO_LABELS: Record<string, string> = {
  sem_validacao: 'Sem Validação',
  aguarda_motorista: 'Aguarda motorista',
  aguarda_atf: 'Aguarda ATF',
  aprovada: 'Aprovada',
  confirmada: 'Confirmada',
  envio_coop: 'Envio Coop',
  reprovada: 'Reprovada',
  cancelada: 'Cancelada',
  sem_listagem: 'Sem Listagem',
};
const ATF_LABELS: Record<string, string> = {
  nao_precisa: 'Não Precisa',
  em_analise: 'Em análise',
  nao_emitida: 'Não Emitida',
  aguardando: 'Aguardando',
  emitida: 'Emitida',
};

// Em trajetos inteiramente dentro de Nova Lima, um único veículo pode fazer
// mais de uma volta - mesma regra de numeroViagensIndicadas()/
// viagemInteiraEmNovaLima() do app.js: só conta mais de 1 viagem quando tem
// EXATAMENTE 1 motorista/van escalado (senão o transporte já está dividido
// entre vans) e nem o destino nem a origem são fora de Nova Lima.
function cidadeEhForaDeNovaLima(cidade: string | null | undefined) {
  const c = String(cidade || '').trim().toLowerCase();
  return !!c && c !== 'nova lima';
}

// Marca de versão - some no JSON de resposta (campo "versao") só pra
// conseguirmos confirmar, olhando a própria resposta, se o deploy pegou o
// código mais recente ou se ainda está rodando uma versão antiga em cache
// - depois de resolvido o problema do nome do motorista, pode remover.
const VERSAO_FUNCAO = 'v5-seguranca-2026-12-18';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function diffDias(a: string, b: string) {
  return Math.abs((new Date(b).getTime() - new Date(a).getTime()) / 86400000);
}

Deno.serve(async (req) => {
  CORS_HEADERS = corsHeaders(req, { variavel: 'BRIDGE_ALLOWED_ORIGINS', aberto: true, metodos: 'GET, POST, OPTIONS' });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });

  try {
    if (!(await dentroDoLimite(`agenda-veiculos:${ipDe(req) || 'sem-ip'}`, 120, 600))) {
      await registrarEvento('agenda-veiculos', 'limite_excedido', req);
      return json({ error: 'Muitas solicitações. Aguarde alguns minutos.' }, 429);
    }
    let desde: string | null = null;
    let ate: string | null = null;

    if (req.method === 'GET') {
      const url = new URL(req.url);
      desde = url.searchParams.get('desde');
      ate = url.searchParams.get('ate');
    } else if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      desde = body?.desde || null;
      ate = body?.ate || null;
    } else {
      return json({ error: 'Método não suportado.' }, 405);
    }

    if (!desde || !ate || !/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(ate)) {
      return json({ error: 'Informe "desde" e "ate" no formato YYYY-MM-DD.' }, 400);
    }
    if (isNaN(new Date(desde).getTime()) || isNaN(new Date(ate).getTime()) || diffDias(desde, ate) > LIMITE_DIAS) {
      return json({ error: `Período máximo de ${LIMITE_DIAS} dias por chamada.` }, 400);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin = createClient(supabaseUrl, serviceKey);

    const { data: excursions, error } = await admin
      .from('excursions')
      .select('id, school_id, trip_date, departure_time, return_time, turno, destination, destination_address, city, origin_name, origin_address, origin_city, students_count, companions_count, requester_name, requester_contact, solicitation_type, status, situacao, atf_status')
      .gte('trip_date', desde)
      .lte('trip_date', ate)
      .in('status', STATUS_OCUPA)
      .not('situacao', 'in', `(${SITUACAO_NAO_OCUPA.join(',')})`);

    if (error) { console.error('agenda-veiculos', error); return json({ error: 'Não foi possível consultar a agenda.' }, 400); }
    const completo = await sessaoValida(req);

    // PEDIDO DO USUÁRIO ("use a mesma configuração do card do bora lá, com
    // informações do solicitante e setor"): origem/solicitante têm a MESMA
    // regra de resolução que o próprio app.js já usa (originName/
    // requesterContact) - excursão normal usa a unidade (schools), agendamento/
    // externa usa origin_name/requester_name direto. Só busca "schools" (nome/
    // endereço/telefone) - nenhuma tabela de aluno/documento.
    const schoolIds = [...new Set((excursions || []).map((e: any) => e.school_id).filter(Boolean))];
    let schoolsData: any[] = [];
    if (schoolIds.length) {
      const r = await admin.from('schools').select('id, name, address, phone, city').in('id', schoolIds);
      schoolsData = r.data || [];
    }
    const schoolById: Record<string, any> = {};
    schoolsData.forEach((s) => { schoolById[s.id] = s; });

    // Motorista(s)/placa(s) de cada excursão: busca em 3 passos separados
    // (excursion_drivers -> drivers -> vehicles) e junta tudo aqui, em vez de
    // um único select com embed aninhado (excursions -> excursion_drivers ->
    // drivers -> vehicles) - o próprio app.js do Bora Lá já faz exatamente
    // assim (função loadExcursionDriversInto), então é o jeito comprovado de
    // funcionar aqui, sem depender de o PostgREST resolver um embed de 3
    // níveis através de uma tabela de junção.
    const ids = (excursions || []).map((e: any) => e.id);
    let erroExcursionDrivers: string | null = null;
    let erroDrivers: string | null = null;
    let erroVehicles: string | null = null;

    let excursionDrivers: any[] = [];
    if (ids.length) {
      const r = await admin.from('excursion_drivers').select('excursion_id, driver_id').in('excursion_id', ids);
      if (r.error) erroExcursionDrivers = r.error.message;
      excursionDrivers = r.data || [];
    }

    const driverIds = [...new Set(excursionDrivers.map((ed) => ed.driver_id))];
    let driversData: any[] = [];
    if (driverIds.length) {
      const r = await admin.from('drivers').select('id, name, vehicle_id').in('id', driverIds);
      if (r.error) erroDrivers = r.error.message;
      driversData = r.data || [];
    }
    const driverById: Record<string, any> = {};
    driversData.forEach((d) => { driverById[d.id] = d; });

    const vehicleIds = [...new Set(driversData.map((d) => d.vehicle_id).filter(Boolean))];
    let vehiclesData: any[] = [];
    if (vehicleIds.length) {
      const r = await admin.from('vehicles').select('id, plate, capacity').in('id', vehicleIds);
      if (r.error) erroVehicles = r.error.message;
      vehiclesData = r.data || [];
    }
    const plateById: Record<string, string> = {};
    const capacityById: Record<string, number> = {};
    vehiclesData.forEach((v) => { plateById[v.id] = v.plate; capacityById[v.id] = v.capacity || 0; });

    const driversByExcursion: Record<string, string[]> = {};
    excursionDrivers.forEach((ed) => {
      (driversByExcursion[ed.excursion_id] = driversByExcursion[ed.excursion_id] || []).push(ed.driver_id);
    });

    // Achata: 1 linha por motorista/veículo escalado (uma excursão pode ter
    // mais de um) - só os campos não-sensíveis. O nome do motorista é
    // incluído (pedido do usuário, mesmo espírito do relatório "Escala" que
    // o próprio Bora Lá já expõe com nome de motorista) - não é um dado
    // sensível, é só quem está de plantão naquele horário.
    const linhas: any[] = [];
    for (const ex of excursions || []) {
      const escalados = (driversByExcursion[ex.id] || [])
        .map((driverId) => {
          const d = driverById[driverId];
          return { motorista: d?.name || null, placa: (d?.vehicle_id && plateById[d.vehicle_id]) || null };
        })
        .filter((e) => e.motorista || e.placa);
      const linhasBase = escalados.length ? escalados : [{ motorista: null, placa: null }];
      const escola = ex.school_id ? schoolById[ex.school_id] : null;
      const origem = ex.solicitation_type === 'agendamento'
        ? (ex.origin_name || 'Entidade / Outro')
        : (escola?.name || ex.origin_name || 'Entidade / Outro');
      const enderecoOrigem = ex.origin_address || escola?.address || null;
      const nomeSolicitante = ex.requester_name || escola?.name || null;
      const telefoneSolicitante = ex.requester_contact || escola?.phone || null;
      const qtdPessoas = (ex.students_count || 0) + (ex.companions_count || 0);

      // "Número de viagens" (numeroViagensIndicadas() do app.js): só faz
      // sentido quando tem EXATAMENTE 1 motorista/van escalado (senão o
      // transporte já está dividido) e o trajeto é inteiro dentro de Nova
      // Lima (nem destino nem origem fora) - aí sim 1 van pode precisar
      // fazer mais de 1 volta pra levar todo mundo.
      const cidadeDestino = ex.city || null;
      const cidadeOrigem = ex.origin_city || escola?.city || null;
      const foraDeNovaLima = cidadeEhForaDeNovaLima(cidadeDestino) || cidadeEhForaDeNovaLima(cidadeOrigem);
      const driverIdsEscalados = driversByExcursion[ex.id] || [];
      let numeroViagens = 1;
      if (!foraDeNovaLima && driverIdsEscalados.length === 1) {
        const d = driverById[driverIdsEscalados[0]];
        const capacidade = (d?.vehicle_id && capacityById[d.vehicle_id]) || 0;
        if (capacidade > 0) numeroViagens = Math.max(1, Math.ceil(qtdPessoas / capacidade));
      }

      for (const { motorista, placa } of linhasBase) {
        linhas.push({
          sistema: 'bora_la',
          placa,
          motorista,
          data_viagem: ex.trip_date,
          turno: ex.turno,
          hora_saida: ex.departure_time,
          hora_retorno: ex.return_time,
          detalhe: `${origem || ''} → ${ex.destination || ''}`,
          status: ex.status,
          situacao: ex.situacao,
          situacao_label: SITUACAO_LABELS[ex.situacao] || ex.situacao,
          atf_status: ex.atf_status,
          atf_label: ATF_LABELS[ex.atf_status] || ex.atf_status,
          numero_viagens: numeroViagens,
          origem,
          destino: ex.destination,
          qtd_pessoas: qtdPessoas,
          // Dados de contato/endereço: só com sessão válida.
          endereco_origem: completo ? enderecoOrigem : null,
          endereco_destino: completo ? (ex.destination_address || null) : null,
          nome_solicitante: completo ? nomeSolicitante : null,
          telefone_solicitante: completo ? telefoneSolicitante : null,
        });
      }
    }

    const resposta: any = { versao: VERSAO_FUNCAO, data: linhas };
    if (erroExcursionDrivers || erroDrivers || erroVehicles) console.error('agenda-veiculos', erroExcursionDrivers, erroDrivers, erroVehicles);
    return json(resposta);
  } catch (err) {
    console.error('agenda-veiculos', err);
    return json({ error: 'Erro interno. Tente novamente.' }, 500);
  }
});
