// ============================================================
// BORA LÁ - EXCURSÕES | Lógica principal com Supabase
// ============================================================

// Credenciais públicas do projeto Supabase do Bora Lá (a chave "anon" é feita para ser
// pública - o que protege os dados de verdade são as regras de RLS no banco, não esta chave).
// Se algum dia precisar trocar de projeto sem mexer no código, ainda dá pra sobrescrever
// pela tela "⚙️ Configurar Supabase" (o que for salvo lá tem prioridade sobre isto aqui).
const DEFAULT_SUPABASE_URL = 'https://rjuzhscynuleypaewgak.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJqdXpoc2N5bnVsZXlwYWV3Z2FrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg2NTQwNDAsImV4cCI6MjEwNDIzMDA0MH0.enT2gJB4dy2xz_Z91tPY4ysoJ-GEEn2dpo_RHiy5jAs';

// Agenda combinada (só LEITURA) com o MarkCarro - outro projeto Supabase, usado pro
// transporte administrativo (não-excursão). As mesmas vans atendem os 2 sistemas, então
// esta chamada busca lá quais placas já estão ocupadas, via uma função (RPC) pública e
// só-leitura de lá (agenda_publica_veiculos - não expõe nada além de data/hora/placa/
// destino/status, mesmo espírito da nossa própria agenda-veiculos que o MarkCarro chama).
const MARKCARRO_SUPABASE_URL = 'https://gvtgtdhfciqegnjqcqlf.supabase.co';
// Solicitações de carro (MarkCarro): o Bora Lá não grava nada na própria base - lê e cria
// as solicitações direto no MarkCarro pela Edge Function "bora-la-solicitacoes" (projeto
// MarkCarro), que confere o login e a permissão do usuário aqui no Bora Lá.
const MARKCARRO_SOLICITACOES_URL = 'https://gvtgtdhfciqegnjqcqlf.supabase.co/functions/v1/bora-la-solicitacoes';
const MARKCARRO_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd2dGd0ZGhmY2lxZWduanFjcWxmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg1NTMyNDcsImV4cCI6MjEwNDEyOTI0N30.9E3-rFSagbTmz5cUcCBER0RMvlwi0oLSy6LwxWazWcs';

let sb = null;
let currentUser = null;
let wizardStep = 1;
let wizardMinStep = 1; // escola pula o passo 1 (unidade já é fixa) - ver resetWizard()
let wizardPcdList = []; // [{ nome_aluno, cadeirante, nome_apoio }] - alunos PCD da solicitação em andamento
let pcdCorrectionTargetId = null;
let pcdCorrectionRows = [];

let schools = [];
let vehicles = [];
let drivers = [];
let agenda = [];
// Estado da aba "Hoje" do motorista. Se ele não tiver escala na data corrente,
// exibimos a próxima escala para que a tela não pareça vazia por engano.
let motoristaHojeDataExibida = null;
let motoristaHojeUsaProximaData = false;
let cooperativas = [];
let appSettings = { remetente_nome: '', remetente_email: '', escala_emails: '' };
let appSettingsMapa = {};
let notificacaoViagensOrigensSelecionadas = new Set();
let ultimoErroEnvioAutomatico = '';
let notifications = [];
let unreadNotificationsSeen = null;
let notificationRealtimeChannel = null;
// Evita que o mesmo aviso administrativo volte a abrir a cada atualização da tela.
// Ele continua no sino até o usuário marcá-lo como lido.
const administrativeAlertsSeenThisSession = new Set();
let avisoOverlayAbertoId = null;
let avisoRecipientIds = new Set();
let allProfiles = []; // só carregada/usada de fato pelo admin, na tela "Usuários"
let demoProfiles = []; // equivalente à tabela "profiles" em modo demonstração
let validationSectors = [];
let validationTargets = [];
let validatorSectorAssignments = [];
let accessProfiles = [];
let accessProfilePermissions = [];
let editAccessProfileId = null;
let roleScreenPermissions = [];
let editNativeRole = null;
let financeRequests = [];

// Catálogo fechado inicialmente às telas administrativas solicitadas. Assim, um
// perfil configurável não ganha por acidente acesso à gestão de usuários, frota ou
// aos fluxos pedagógicos específicos.
const ACCESS_SCREEN_CATALOG = [
  { key: 'dashboard', label: 'Dashboard', editable: false },
  { key: 'pendencias', label: 'Pendências', editable: true },
  { key: 'agenda', label: 'Agenda Mestra', editable: true },
  { key: 'solicitacao', label: 'Nova Solicitação', editable: true },
  { key: 'relatorios', label: 'Relatórios', editable: true },
  { key: 'validacoes', label: 'Validações pedagógicas', editable: true },
  { key: 'km', label: 'KM dos motoristas', editable: true },
  { key: 'veiculos', label: 'Veículos', editable: true },
  { key: 'motoristas', label: 'Motoristas', editable: true },
  { key: 'cooperativas', label: 'Cooperativas', editable: true },
  { key: 'carrosolicitacoes', label: 'Solicitações Carro (MarkCarro)', editable: true },
  { key: 'carronova', label: 'Nova Solicitação Carro (MarkCarro)', editable: false },
  { key: 'unidades', label: 'Unidades', editable: true, coAdminOnly: true },
  { key: 'validadores', label: 'Validadores', editable: true, coAdminOnly: true },
  { key: 'ajuda', label: 'Ajuda (FAQ, dicas e dúvidas)', editable: true, coAdminOnly: true },
  { key: 'avisos', label: 'Avisos administrativos', editable: true, coAdminOnly: true },
  { key: 'usuarios', label: 'Usuários · redefinir senha (exceto Admin)', editable: false, coAdminOnly: true },
  { key: 'emails', label: 'E-mails', editable: true, coAdminOnly: true },
  // Direito (não é tela): validar solicitação dispensando a proposta pedagógica.
  { key: 'dispensarproposta', label: 'Dispensar proposta pedagógica (direito)', editable: false, coAdminOnly: true, direito: true },
];
const CO_ADMIN_NAME = 'Co_Admin';
// Agenda Mestra com "editar" (Admin ou perfil administrativo): mesmas edições do Admin.
// Nova solicitação sem trava de antecedência (cadastro retroativo): Admin e perfil
// administrativo (Co_Admin) com Nova Solicitação · editar.
function solicitacaoSemTravaAdmin() {
  return currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('solicitacao'));
}
function ehAgendaAdmin() {
  return currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('agenda'));
}
// Telas abertas ao perfil administrativo só para consulta: esconde botões de ação.
function aplicarSomenteConsulta(sectionId, screenKey) {
  if (currentUser?.role !== 'operacional' || canEditScreen(screenKey)) return;
  document.querySelectorAll(`#${sectionId} button, #${sectionId} input, #${sectionId} select, #${sectionId} textarea`).forEach((el) => {
    if (el.tagName === 'BUTTON') el.classList.add('hidden'); else el.disabled = true;
  });
}

// Relatórios por perfil: lista fixa do que faz sentido para cada perfil; o Admin
// escolhe, entre esses, quais ficam liberados (role_screen_permissions, chave "rel:<tipo>").
const RELATORIOS_POR_PERFIL = {
  escola: ['solicitacoes', 'validacoes', 'atf', 'cancelamentos'],
  escola_pedagogo: ['solicitacoes', 'validacoes', 'atf', 'cancelamentos'],
  pedagogia: ['escala', 'solicitacoes', 'validacoes', 'cancelamentos'],
  motorista: ['escala', 'km'],
  agente_externo: ['escala', 'atf', 'km', 'veiculos'],
};
const RELATORIO_LABELS = { escala: 'Escala de transporte', solicitacoes: 'Solicitações de viagem', validacoes: 'Validações pedagógicas', atf: 'ATF e listagens', financeiro: 'Aportes financeiros', cancelamentos: 'Cancelamentos', km: 'Quilometragem registrada', veiculos: 'Veículos' };
// Função na unidade (perfil Escola): "direcao" ou "pedagogo". O Pedagogo(a) tem menus próprios
// em Perfis de acesso (chave "escola_pedagogo"); sem configuração, segue os da Escola.
const FUNCAO_UNIDADE_LABELS = { direcao: 'Direção', pedagogo: 'Pedagogo(a)' };
function menuRoleKey(u = currentUser) { return u?.role === 'escola' && u?.funcaoUnidade === 'pedagogo' ? 'escola_pedagogo' : u?.role; }
function rolePermRow(role, key) {
  return roleScreenPermissions.find((p) => p.role === role && p.screen_key === key)
    || (role === 'escola_pedagogo' ? roleScreenPermissions.find((p) => p.role === 'escola' && p.screen_key === key) : undefined);
}
function relatoriosPermitidos(role = menuRoleKey()) {
  if (role === 'admin' || role === 'operacional') return Object.keys(RELATORIO_LABELS);
  const lista = RELATORIOS_POR_PERFIL[role] || [];
  return lista.filter((tipo) => { const row = rolePermRow(role, `rel:${tipo}`); return row ? !!row.can_view : true; });
}

let assignTargetId = null;
let assignTargetTotalPax = 0; // total de passageiros da viagem sendo atribuída (pra checar lugares suficientes)
let rejectTargetId = null;
let cancelTargetId = null;
let passengerModalExcursionId = null;
let passengerModalReviewMode = false;
let passengerRows = []; // [{ nome, documento }] - listagem em edição no modal
let emailTargetId = null;
let emailDriverFiltro = null; // envio à cooperativa restrito a um veículo (aprovação por veículo)
let emailHtmlBody = '';
let editUserId = null;

// permissão de tela por perfil (espelha data-roles do index.html)
const SCREEN_ROLES = {
  dashboard: ['admin', 'escola', 'pedagogia', 'motorista'],
  pendencias: ['admin', 'escola', 'pedagogia'],
  agenda: ['admin', 'escola', 'pedagogia', 'motorista'],
  agendadata: ['motorista'],
  agendageral: ['motorista'],
  solicitacao: ['admin', 'escola', 'pedagogia'],
  validacoes: ['escola', 'pedagogia'],
  km: ['admin', 'motorista', 'agente_externo'],
  unidades: ['admin'],
  veiculos: ['admin'],
  motoristas: ['admin'],
  cooperativas: ['admin'],
  privacidade: ['admin'],
  meusdados: ['escola', 'pedagogia', 'financeiro', 'agente_externo'],
  usuarios: ['admin'],
  avisos: ['admin'],
  emails: ['admin'],
  perfisacesso: ['admin'],
  validadores: ['admin'],
  ajuda: ['admin'],
  relatorios: ['admin', 'pedagogia', 'agente_externo'],
  pendenciascoop: ['agente_externo'],
  solicitacoescoop: ['agente_externo'],
  atfpcdcoop: ['agente_externo'],
  financeiro: ['financeiro', 'admin'],
  // Agenda Combinada (Bora Lá + MarkCarro) - só Admin, mesmo escopo da tela
  // equivalente já entregue no MarkCarro (ver renderAgendaCombinadaAdmin()).
  agendacombinada: ['admin'],
  // Solicitações de carro (MarkCarro): Admin sempre; demais perfis só se liberado em Perfis de acesso.
  carrosolicitacoes: ['admin'],
  carronova: ['admin'],
};

const ROLE_DEFAULT_SCREEN = {
  admin: 'dashboard',
  pedagogia: 'dashboard',
  escola: 'dashboard',
  motorista: 'agenda',
  agente_externo: 'pendenciascoop',
  financeiro: 'financeiro',
};

const ROLE_LABELS = { admin: 'Admin', escola: 'Escola', pedagogia: 'Pedagogia', motorista: 'Motorista', operacional: 'Administrativo', agente_externo: 'Agente Externo', financeiro: 'Financeiro' };
const NATIVE_ROLE_MENU_DEFAULTS = {
  escola: ['dashboard', 'pendencias', 'agenda', 'solicitacao', 'validacoes', 'relatorios', 'carrosolicitacoes', 'carronova', 'emails'],
  pedagogia: ['dashboard', 'pendencias', 'agenda', 'solicitacao', 'validacoes', 'relatorios', 'carrosolicitacoes', 'carronova'],
  // Usuário Escola com função "Pedagogo(a)": menus próprios, começa igual à Escola.
  escola_pedagogo: ['dashboard', 'pendencias', 'agenda', 'solicitacao', 'validacoes', 'relatorios', 'carrosolicitacoes', 'carronova', 'emails'],
  motorista: ['dashboard', 'agenda', 'agendadata', 'agendageral', 'km', 'relatorios'],
  agente_externo: ['dashboard', 'pendenciascoop', 'solicitacoescoop', 'atfpcdcoop', 'km', 'relatorios', 'carrosolicitacoes', 'carronova'],
  financeiro: ['financeiro'],
};

// "Situação" é o status principal que admin/pedagogia/escola acompanham (coluna com
// dropdown editável, igual à planilha usada hoje). O campo interno "status" continua
// controlando por baixo os botões de ação (aprovar/recusar/atribuir/iniciar/concluir).
const SITUACAO_LABELS = {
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
const SITUACAO_COLORS = {
  sem_validacao: 'background:#e5e7eb;color:#374151',
  aguarda_motorista: 'background:#fef3c7;color:#92400e',
  aguarda_atf: 'background:#fde68a;color:#92400e',
  aprovada: 'background:#bbf7d0;color:#166534',
  confirmada: 'background:#bfdbfe;color:#1e3a8a',
  envio_coop: 'background:#d6d3a1;color:#4d4600',
  reprovada: 'background:#fecaca;color:#7f1d1d',
  cancelada: 'background:#fee2e2;color:#991b1b',
  sem_listagem: 'background:#cbd5e1;color:#334155',
};
const ATF_LABELS = { nao_precisa: 'Não Precisa', em_analise: 'Em análise', nao_emitida: 'Não Emitida', aguardando: 'Aguardando', emitida: 'Emitida' };
const ATF_COLORS = {
  nao_precisa: 'background:#dbeafe;color:#1d4ed8',
  em_analise: 'background:#e5e7eb;color:#374151',
  nao_emitida: 'background:#fee2e2;color:#991b1b',
  aguardando: 'background:#fef3c7;color:#92400e',
  emitida: 'background:#bbf7d0;color:#166534',
};

// Perfis de outros usuários (pra resolver "validador (primeiro nome)" etc).
let profilesById = {};

// ============ DADOS DE DEMONSTRAÇÃO (usados quando o Supabase não está configurado) ============
const DEMO_SCHOOLS = [
  { id: 's1', name: 'EMEF Prof. João Silva', address: 'Rua das Flores, 100 - Centro', city: 'Nova Lima', contact: '(31) 3581-0000', tipo: 'escola', active: true },
  { id: 's2', name: 'EMEF Maria Aparecida', address: 'Av. Brasil, 500 - Cristina', city: 'Nova Lima', contact: '(31) 3581-0001', tipo: 'escola', active: true },
  { id: 's3', name: 'EE Prof. Carlos Drumond', address: 'Rua Minas Gerais, 200 - Vila Operária', city: 'Nova Lima', contact: '(31) 3581-0002', tipo: 'escola', active: true },
  { id: 's4', name: 'Associação Comunitária Vila Rita', address: 'Rua Piauí, 80 - Vila Rita', city: 'Nova Lima', contact: '(31) 3581-0010', tipo: 'entidade', active: true },
];

const DEMO_VEHICLES = [
  { id: 'v1', plate: 'ABC-1234', type: 'micro-onibus', capacity: 32, cooperative: 'CoopTrans', active: true },
  { id: 'v2', plate: 'DEF-5678', type: 'van', capacity: 15, cooperative: 'CoopTrans', active: true },
  { id: 'v3', plate: 'GHI-9012', type: 'micro-onibus', capacity: 32, cooperative: 'TransNova', active: true },
];

const DEMO_COOPERATIVAS = [
  { id: 'c1', name: 'CoopTrans', email: 'coopertrans@exemplo.com.br', phone: '(31) 99999-0000', active: true },
  { id: 'c2', name: 'TransNova', email: 'transnova@exemplo.com.br', phone: '(31) 99999-0001', active: true },
];

// Cada motorista é dono do próprio veículo (vehicle_id) — dirige sempre o mesmo.
const DEMO_DRIVERS = [
  { id: 'd1', name: 'João Silva', cnh: '01234567890', phone: '(31) 99999-1111', cooperative: 'CoopTrans', cooperativa_id: 'c1', active: true, vehicle_id: 'v1' },
  { id: 'd2', name: 'Pedro Santos', cnh: '09876543210', phone: '(31) 99999-2222', cooperative: 'CoopTrans', cooperativa_id: 'c1', active: true, vehicle_id: 'v2' },
];

const DEMO_APP_SETTINGS = { remetente_nome: 'Bora Lá - Excursões / Semed Nova Lima', remetente_email: 'excursao.semed@pnl.mg.gov.br', email_copia_setor: 'excursao.semed@pnl.mg.gov.br', drive_upload_url: '', escala_emails: '' };

// Perfis de exemplo pra tela "Usuários" funcionar em modo demonstração (no Supabase de
// verdade, essas linhas vêm da tabela profiles - uma por login que já acessou o sistema).
const DEMO_PROFILES = [
  { id: 'demo-admin', email: 'admin@teste.com', full_name: 'Admin Teste', role: 'admin', school_id: null, driver_id: null, setor_pedagogico: null, active: true },
  { id: 'demo-escola', email: 'escola@teste.com', full_name: 'Escola Teste', role: 'escola', school_id: 's1', driver_id: null, setor_pedagogico: null, active: true },
  { id: 'demo-pedagogia', email: 'pedagogia@teste.com', full_name: 'Pedagogia Teste', role: 'pedagogia', school_id: null, driver_id: null, setor_pedagogico: 'ensino_fundamental', active: true },
  { id: 'demo-motorista', email: 'motorista@teste.com', full_name: 'Motorista Teste', role: 'motorista', school_id: null, driver_id: 'd1', setor_pedagogico: null, active: true },
  { id: 'demo-coop', email: 'coop@teste.com', full_name: 'Cooperativa Teste', role: 'agente_externo', school_id: null, driver_id: null, cooperativa_id: 'c1', setor_pedagogico: null, active: true },
];

// Formata pelo calendário local. toISOString() usa UTC e, no Brasil à noite,
// transformava "hoje" em amanhã, escondendo viagens da tela do motorista.
function fmtDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
// Segurança: só endereços https (bloqueia javascript:, data: etc. vindos de dados gravados).
function urlSegura(u) {
  const t = String(u || '').trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(t) ? t : '';
}
// Pré-visualização embutida: só Google Drive/Docs.
function urlDriveSegura(u) {
  const t = urlSegura(u);
  return /^https:\/\/(drive|docs)\.google\.com\//i.test(t) ? t : '';
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}

// Todo e-mail automático usa exclusivamente o horário de Brasília, mesmo quando
// o computador que disparou a mensagem estiver configurado em outro fuso.
function saudacaoEmailBrasilia() {
  const hora = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  const texto = hora >= 5 && hora < 12 ? 'Bom dia' : hora >= 12 && hora < 18 ? 'Boa tarde' : 'Boa noite';
  return `${texto},`;
}

// Turno é sempre calculado a partir do horário de saída (não é mais escolhido à mão),
// pra nunca ficar desalinhado do horário de verdade da viagem.
function turnoFromHora(hhmm) {
  if (!hhmm) return null;
  const h = parseInt(hhmm.split(':')[0], 10);
  if (isNaN(h)) return null;
  if (h < 12) return 'manha';
  if (h < 18) return 'tarde';
  return 'noite';
}
const TURNO_LABELS = { manha: 'Manhã', tarde: 'Tarde', noite: 'Noite' };

// O Postgres devolve colunas "time" como "08:00:00" (com segundos) - a tela e os
// e-mails/relatórios devem sempre mostrar só "08:00".
function hhmm(t) { return t ? String(t).slice(0, 5) : '-'; }
function horaComH(t) { const hora = hhmm(t); return hora === '-' ? hora : `${hora}h`; }

// ============ VALIDAÇÃO PEDAGÓGICA (público-alvo, 6 setores, documento) ============
const PUBLICO_ALVO_LABELS = {
  educacao_infantil: 'Educação Infantil',
  fundamental_iniciais: 'Ens. Fundamental - Anos Iniciais',
  fundamental_finais: 'Ens. Fundamental - Anos Finais',
  ensino_medio: 'Ensino Médio',
  eja_adulto: 'EJA - Adulto',
};
const SETOR_PEDAGOGICO_LABELS = {
  educacao_infantil: 'Educação Infantil',
  ensino_fundamental: 'Ensino Fundamental',
  etnico_racial: 'Étnico-Racial',
  educacao_inclusiva: 'Educação Inclusiva',
  tempo_integral: 'Tempo Integral',
  administracao: 'Administração',
};
// Mapeia o público-alvo (escolhido pela escola no pedido) pro setor pedagógico que
// recebe a solicitação por padrão. Étnico-Racial/Educação Inclusiva/Tempo Integral não
// têm faixa etária própria - só entram por encaminhamento manual de quem analisar primeiro.
function setorPadraoPara(publicoAlvo) {
  const mapa = {
    educacao_infantil: 'educacao_infantil',
    fundamental_iniciais: 'ensino_fundamental',
    fundamental_finais: 'ensino_fundamental',
    ensino_medio: 'administracao',
    eja_adulto: 'administracao',
  };
  return mapa[publicoAlvo] || 'administracao';
}
const DOC_STATUS_LABELS = {
  nao_enviado: 'Aguardando envio',
  solicitada: 'Proposta solicitada',
  em_analise: 'Em análise',
  correcoes: 'Correções solicitadas',
  aceito: 'Aprovado',
  rejeitado: 'Rejeitado',
};
const DOC_STATUS_COLORS = {
  nao_enviado: 'background:#f1f5f9;color:#475569',
  solicitada: 'background:#fef3c7;color:#92400e',
  em_analise: 'background:#dbeafe;color:#1e40af',
  correcoes: 'background:#fef3c7;color:#92400e',
  aceito: 'background:#d1fae5;color:#065f46',
  rejeitado: 'background:#fee2e2;color:#991b1b',
};

// ============ LISTAGEM DE PASSAGEIROS POR VEÍCULO (mesmo padrão do doc_status acima) ============
const LISTAGEM_STATUS_LABELS = {
  nao_enviada: 'Aguardando envio pela escola',
  enviada: 'Enviada - aguardando conferência',
  aceita: 'Aceita - encaminhada à(s) cooperativa(s)',
  rejeitada: 'Rejeitada - aguardando reenvio',
};
const LISTAGEM_STATUS_COLORS = {
  nao_enviada: 'background:#f1f5f9;color:#475569',
  enviada: 'background:#dbeafe;color:#1e40af',
  aceita: 'background:#d1fae5;color:#065f46',
  rejeitada: 'background:#fee2e2;color:#991b1b',
};

// ============ KM (ODÔMETRO) DOS MOTORISTAS ============
const DEMO_KM_LOGS = []; // [{ id, driver_id, log_date, odometer_start, odometer_start_at, odometer_end, odometer_end_at, km_rodado, observacoes }]
let kmLogs = [];

// Gera as datas de ocorrência de um evento "Continuado" (semanal/quinzenal/mensal),
// nos dias da semana marcados, entre a data inicial (inclusive) e a data final (inclusive).
function computeRecurrenceDates(startDateStr, endDateStr, recurrence, weekdays) {
  const start = new Date(startDateStr + 'T00:00');
  const end = new Date(endDateStr + 'T00:00');
  if (isNaN(start) || isNaN(end) || end < start || !weekdays.length) return [];
  const stepDays = recurrence === 'semanal' ? 7 : recurrence === 'quinzenal' ? 14 : 28;
  const weekStart = new Date(start);
  weekStart.setDate(weekStart.getDate() - weekStart.getDay());
  const dates = [];
  let cursor = new Date(weekStart);
  while (cursor <= end) {
    weekdays.forEach((wd) => {
      const occ = new Date(cursor);
      occ.setDate(occ.getDate() + wd);
      if (occ >= start && occ <= end) dates.push(fmtDate(occ));
    });
    cursor.setDate(cursor.getDate() + stepDays);
  }
  return [...new Set(dates)].sort();
}

function buildDemoAgenda() {
  const today = new Date();
  const addDays = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return fmtDate(d); };
  const base = [
    { id: 'e1', school_id: 's1', destination: 'Museu de Ciências e Técnica', city: 'Belo Horizonte', trip_date: addDays(3), departure_time: '08:00', return_time: '17:00', students_count: 30, companions_count: 3, recurrence: 'unico', status: 'pending', situacao: 'sem_validacao', notes: '', created_by: null, publico_alvo: 'fundamental_iniciais', doc_status: 'em_analise', doc_filename: `${addDays(-1)}_emef-prof-joao-silva.pdf`, doc_uploaded_at: new Date().toISOString() },
    { id: 'e2', school_id: 's1', destination: 'Parque Ecológico', city: 'Nova Lima', trip_date: addDays(5), departure_time: '13:00', return_time: '17:30', students_count: 25, companions_count: 2, recurrence: 'unico', status: 'pedagogy_approved', situacao: 'aprovada', pedagogy_approved_at: new Date().toISOString(), notes: '', created_by: null },
    { id: 'e3', school_id: 's2', destination: 'Teatro Municipal', city: 'Belo Horizonte', trip_date: addDays(1), departure_time: '09:00', return_time: '12:00', students_count: 40, companions_count: 4, recurrence: 'unico', status: 'approved', situacao: 'confirmada', assigned_vehicle_id: 'v1', assigned_driver_id: 'd1', notes: '', created_by: null },
    { id: 'e4', school_id: 's2', destination: 'Cachoeira do Cardoso', city: 'Nova Lima', trip_date: addDays(0), departure_time: '07:30', return_time: '11:30', students_count: 15, companions_count: 2, recurrence: 'unico', status: 'in_transit', situacao: 'confirmada', assigned_vehicle_id: 'v2', assigned_driver_id: 'd2', notes: '', created_by: null },
    { id: 'e5', school_id: 's3', destination: 'Biblioteca Pública', city: 'Nova Lima', trip_date: addDays(-2), departure_time: '08:30', return_time: '11:00', students_count: 20, companions_count: 2, recurrence: 'unico', status: 'completed', situacao: 'confirmada', assigned_vehicle_id: 'v3', assigned_driver_id: 'd1', notes: '', created_by: null },
    { id: 'e6', school_id: 's3', destination: 'Parque Aquático', city: 'Contagem', trip_date: addDays(7), departure_time: '08:00', return_time: '18:00', students_count: 35, companions_count: 4, recurrence: 'unico', status: 'rejected', situacao: 'reprovada', rejection_reason: 'Fora do calendário letivo aprovado.', notes: '', created_by: null },
  ];
  // completa os campos novos (turno, ATF, motorista(s), etc.) em cima da base acima
  return base.map((a) => ({
    turno: 'manha',
    destination_address: null,
    pca_count: 0,
    apoio_count: 0,
    atf_status: a.city && !a.city.toLowerCase().includes('nova lima') ? 'nao_emitida' : 'nao_precisa',
    envio_coop_data: null,
    lista_escola: false,
    requester_name: (DEMO_SCHOOLS.find((s) => s.id === a.school_id) || {}).name || null,
    requester_address: null,
    requester_contact: null,
    requester_email: null,
    recurrence_group_id: null,
    cancel_reason: null,
    pcd_students: [],
    passengers: [],
    driver_ids: a.assigned_driver_id ? [a.assigned_driver_id] : [],
    created_at: new Date().toISOString(),
    publico_alvo: null,
    setor_pedagogico_atual: null,
    doc_status: 'nao_enviado',
    doc_drive_file_id: null,
    doc_drive_url: null,
    doc_filename: null,
    doc_uploaded_at: null,
    doc_parecer_comentario: null,
    doc_parecer_por: null,
    doc_parecer_em: null,
    listagem_status: 'nao_enviada',
    listagem_enviada_em: null,
    listagem_parecer_por: null,
    listagem_parecer_em: null,
    listagem_parecer_comentario: null,
    listagem_files: [],
    ...a,
  })).map((a) => ({ ...a, setor_pedagogico_atual: a.setor_pedagogico_atual || setorPadraoPara(a.publico_alvo) }));
}

// Modo demonstração agora precisa sobreviver à troca de página (login.html -> app.html
// -> volta pro login em outro perfil), então guardamos escolas/veículos/motoristas/agenda
// em sessionStorage em vez de só em memória. sessionStorage some quando a aba fecha, o que
// combina com a natureza "só para teste" do modo demonstração.
function loadDemoData() {
  const raw = sessionStorage.getItem('demoData');
  if (raw) {
    try {
      const d = JSON.parse(raw);
      schools = d.schools || DEMO_SCHOOLS;
      vehicles = d.vehicles || DEMO_VEHICLES;
      drivers = d.drivers || DEMO_DRIVERS;
      agenda = d.agenda || buildDemoAgenda();
      cooperativas = d.cooperativas || DEMO_COOPERATIVAS;
      appSettings = d.appSettings || { ...DEMO_APP_SETTINGS };
      demoProfiles = d.demoProfiles || DEMO_PROFILES.map((p) => ({ ...p }));
      kmLogs = d.kmLogs || buildDemoKmLogs();
      backfillDemoData();
      return;
    } catch (e) {
      console.warn('Não foi possível ler os dados de demonstração salvos, recomeçando:', e);
    }
  }
  schools = DEMO_SCHOOLS;
  vehicles = DEMO_VEHICLES;
  drivers = DEMO_DRIVERS;
  agenda = buildDemoAgenda();
  cooperativas = DEMO_COOPERATIVAS;
  appSettings = { ...DEMO_APP_SETTINGS };
  demoProfiles = DEMO_PROFILES.map((p) => ({ ...p }));
  kmLogs = buildDemoKmLogs();
  saveDemoData();
}

function saveDemoData() {
  sessionStorage.setItem('demoData', JSON.stringify({ schools, vehicles, drivers, agenda, cooperativas, appSettings, demoProfiles, kmLogs }));
}

// Gera um histórico de exemplo (últimos ~20 dias úteis) pro motorista d1, só pra o
// dashboard/gráfico de KM não nascer vazio em modo demonstração.
function buildDemoKmLogs() {
  const logs = [];
  const today = new Date();
  let odometer = 48000;
  for (let i = 20; i >= 1; i--) {
    const d = new Date(today); d.setDate(d.getDate() - i);
    if (d.getDay() === 0) continue; // pula domingo
    const rodado = 40 + Math.round(Math.random() * 60);
    const start = odometer;
    const end = odometer + rodado;
    odometer = end;
    logs.push({
      id: 'km_demo_' + i,
      driver_id: 'd1',
      log_date: fmtDate(d),
      odometer_start: start,
      odometer_start_at: new Date(d.setHours(6, 50)).toISOString(),
      odometer_end: end,
      odometer_end_at: new Date(d.setHours(18, 10)).toISOString(),
      km_rodado: rodado,
      observacoes: null,
    });
  }
  return logs;
}

// Preenche campos novos (Situação/ATF/turno/motorista(s)/tipo/veículo do motorista etc.)
// em dados de demonstração que ficaram salvos em sessionStorage de uma versão anterior
// do app, pra não quebrar uma sessão de teste já aberta.
function backfillDemoData() {
  schools.forEach((s) => { if (s.tipo === undefined) s.tipo = 'escola'; if (s.active === undefined) s.active = true; });
  drivers.forEach((d) => { if (d.vehicle_id === undefined) d.vehicle_id = null; if (d.cooperativa_id === undefined) d.cooperativa_id = null; });
  if (!cooperativas) cooperativas = DEMO_COOPERATIVAS;
  cooperativas.forEach((c) => { if (c.active === undefined) c.active = true; });
  if (!appSettings) appSettings = { ...DEMO_APP_SETTINGS };
  if (!demoProfiles || !demoProfiles.length) demoProfiles = DEMO_PROFILES.map((p) => ({ ...p }));
  DEMO_PROFILES.forEach((p) => { if (!demoProfiles.some((x) => x.id === p.id)) demoProfiles.push({ ...p }); });
  demoProfiles.forEach((p) => { if (p.active === undefined) p.active = true; });
  if (!kmLogs) kmLogs = buildDemoKmLogs();
  agenda.forEach((a) => {
    if (a.driver_ids === undefined) a.driver_ids = a.assigned_driver_id ? [a.assigned_driver_id] : [];
    if (a.situacao === undefined) a.situacao = 'sem_validacao';
    if (a.atf_status === undefined) a.atf_status = 'nao_precisa';
    if (a.turno === undefined) a.turno = 'manha';
    if (a.lista_escola === undefined) a.lista_escola = false;
    if (a.pca_count === undefined) a.pca_count = 0;
    if (a.apoio_count === undefined) a.apoio_count = 0;
    if (a.pcd_students === undefined) a.pcd_students = [];
    if (a.passengers === undefined) a.passengers = [];
    if (a.recurrence_group_id === undefined) a.recurrence_group_id = null;
    if (a.publico_alvo === undefined) a.publico_alvo = null;
    if (a.setor_pedagogico_atual === undefined) a.setor_pedagogico_atual = setorPadraoPara(a.publico_alvo);
    if (a.doc_status === undefined) a.doc_status = 'nao_enviado';
    if (a.doc_drive_file_id === undefined) a.doc_drive_file_id = null;
    if (a.doc_drive_url === undefined) a.doc_drive_url = null;
    if (a.doc_filename === undefined) a.doc_filename = null;
    if (a.doc_uploaded_at === undefined) a.doc_uploaded_at = null;
    if (a.doc_parecer_comentario === undefined) a.doc_parecer_comentario = null;
    if (a.doc_parecer_por === undefined) a.doc_parecer_por = null;
    if (a.doc_parecer_em === undefined) a.doc_parecer_em = null;
    if (a.listagem_status === undefined) a.listagem_status = 'nao_enviada';
    if (a.listagem_enviada_em === undefined) a.listagem_enviada_em = null;
    if (a.listagem_parecer_por === undefined) a.listagem_parecer_por = null;
    if (a.listagem_parecer_em === undefined) a.listagem_parecer_em = null;
    if (a.listagem_parecer_comentario === undefined) a.listagem_parecer_comentario = null;
    if (a.listagem_files === undefined) a.listagem_files = [];
  });
}

// ============ ÍCONES (tolera falha de rede ao carregar a lib externa) ============
function decorateActionButtons() {
  document.querySelectorAll('button').forEach((button) => {
    if (button.dataset.iconified || button.querySelector('i, svg') || button.closest('.lado-nav')) return;
    const label = (button.textContent || '').trim().toLowerCase();
    const icon = /cancelar|voltar|fechar/.test(label) ? ['circle-x', 'text-slate-500']
      : /excluir|bloquear|recusa|rejeitar/.test(label) ? ['trash-2', 'text-rose-500']
      : /salvar|confirmar|aceitar|reativar/.test(label) ? ['circle-check', 'text-emerald-300']
      : /adicionar|novo|criar/.test(label) ? ['circle-plus', 'text-emerald-200']
      : /editar/.test(label) ? ['pencil', 'text-sky-500']
      : /atualizar/.test(label) ? ['refresh-cw', 'text-sky-500']
      : /limpar/.test(label) ? ['filter-x', 'text-slate-400']
      : /pdf|excel|exportar/.test(label) ? ['file-down', 'text-indigo-300']
      : /sair/.test(label) ? ['log-out', 'text-emerald-300'] : null;
    if (!icon) return;
    button.dataset.iconified = '1';
    button.classList.add('inline-flex', 'items-center', 'gap-1.5');
    button.insertAdjacentHTML('afterbegin', `<i data-lucide="${icon[0]}" class="w-4 h-4 shrink-0 ${icon[1]}"></i>`);
  });
}

function safeIcons() {
  try {
    decorateActionButtons();
    if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
  } catch (e) {
    console.warn('⚠️ Ícones (lucide) não carregaram:', e);
  }
}

// ============ INICIALIZAÇÃO ============
// Agora são duas páginas de verdade: index.html (login) e app.html (sistema).
// O <body data-page="login"|"app"> diz pra este mesmo app.js (compartilhado pelas
// duas páginas) qual das duas inicializações rodar.
document.addEventListener('DOMContentLoaded', () => {
  safeIcons();
  initSupabase();
  maybeRegisterMotoristaPwa();

  const page = document.body.dataset.page;
  if (page === 'login') {
    initLoginPage();
  } else if (page === 'app') {
    initAppPage();
  }
});

// ============ APP INSTALÁVEL DO MOTORISTA (PWA/atalho, ver motorista.html) ============
// Só a página motorista.html (data-pwa="motorista") registra este Service Worker -
// index.html/app.html continuam sem nenhum (ver bloco no fim deste arquivo, que
// desregistra qualquer Service Worker antigo - e propositalmente poupa este aqui).
function maybeRegisterMotoristaPwa() {
  if (document.body.dataset.pwa !== 'motorista') return;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw-motorista.js').catch((e) => {
    console.warn('⚠️ Não foi possível registrar o Service Worker do app do Motorista:', e);
  });
}

async function initLoginPage() {
  document.getElementById('loginForm').addEventListener('submit', handleLogin);
  document.getElementById('forgotPasswordBtn')?.addEventListener('click', requestOwnPasswordReset);

  if (new URLSearchParams(window.location.search).get('bloqueado') === '1') {
    toast('❌ Sua conta foi bloqueada pelo administrador. Procure o administrador do sistema.', true);
    history.replaceState(null, '', 'index.html');
  }

  // "Manter conectado" (app do Motorista e login do navegador): mesma regra nas duas telas.
  const ehAppMotorista = !!document.getElementById('manterConectado');
  const prefixoLogin = loginStoragePrefix();
  let manterMotorista = true;
  if (ehAppMotorista) {
    try {
      manterMotorista = localStorage.getItem(prefixoLogin + 'manter') !== '0';
      const chk = document.getElementById('manterConectado');
      if (chk) chk.checked = manterMotorista;
      const salvo = localStorage.getItem(prefixoLogin + 'email');
      if (salvo && manterMotorista) document.getElementById('loginEmail').value = salvo;
    } catch (err) { /* armazenamento indisponível: segue o login normal */ }
  }

  if (!sb) {
    if (!emModoTreino()) document.getElementById('demoNotice').classList.remove('hidden');
    // Se já existia uma sessão demo ativa (ex: usuário voltou pro index.html sem sair),
    // pula direto pra página do sistema em vez de pedir login de novo.
    if (sessionStorage.getItem('demoUser')) {
      window.location.href = 'app.html';
    }
    return;
  }

  // Supabase configurado: se já existe uma sessão válida (usuário não saiu),
  // vai direto pra página do sistema em vez de mostrar o login de novo.
  try {
    // Motorista que desmarcou "Manter conectado": a sessão termina quando o app é fechado.
    let sessaoDoApp = true;
    try { sessaoDoApp = sessionStorage.getItem('bora_login_sessao') === '1'; } catch (err) { sessaoDoApp = false; }
    if (ehAppMotorista && !manterMotorista && !sessaoDoApp) {
      await sb.auth.signOut({ scope: 'local' });
      return;
    }
    const { data: { session } } = await sb.auth.getSession();
    if (session) window.location.href = 'app.html';
  } catch (err) {
    console.warn('Erro ao checar sessão existente:', err);
  }
}

function loginStoragePrefix() { return document.body.dataset.pwa === 'motorista' ? 'bora_motorista_' : 'bora_web_'; }
function salvarPreferenciaLoginMotorista(email) {
  const chk = document.getElementById('manterConectado');
  if (!chk) return;
  const prefixo = loginStoragePrefix();
  try {
    if (chk.checked) { localStorage.setItem(prefixo + 'email', String(email || '').trim()); localStorage.setItem(prefixo + 'manter', '1'); }
    else { localStorage.removeItem(prefixo + 'email'); localStorage.setItem(prefixo + 'manter', '0'); }
    // Vale também para a página do sistema (app.html), aberta direto por favorito.
    localStorage.setItem('bora_login_manter', chk.checked ? '1' : '0');
    sessionStorage.setItem('bora_login_sessao', '1');
  } catch (err) { /* armazenamento indisponível */ }
}

async function initAppPage() {
  if (!sb) {
    const saved = sessionStorage.getItem('demoUser');
    if (!saved) {
      window.location.href = 'index.html';
      return;
    }
    currentUser = JSON.parse(saved);
    loadDemoData();
    // Se a conta foi bloqueada por um admin depois que esta sessão demo já tinha sido
    // aberta (ex: em outra aba), derruba a sessão local também, não só o login novo.
    const profile = demoProfiles.find((p) => p.id === currentUser.id);
    if (profile && profile.active === false) {
      sessionStorage.removeItem('demoUser');
      window.location.href = 'index.html?bloqueado=1';
      return;
    }
    await enterApp();
    return;
  }

  try {
    // "Manter conectado" desmarcado: a sessão termina quando o navegador/app é fechado.
    let encerrarSessao = false;
    try { encerrarSessao = localStorage.getItem('bora_login_manter') === '0' && sessionStorage.getItem('bora_login_sessao') !== '1'; } catch (err) { encerrarSessao = false; }
    if (encerrarSessao) { await sb.auth.signOut({ scope: 'local' }); window.location.href = 'index.html'; return; }
    const { data: { session } } = await sb.auth.getSession();
    if (!session) {
      window.location.href = 'index.html';
      return;
    }
    currentUser = session.user;
    await loadUserProfile();
    await enterApp();
  } catch (err) {
    console.error('Erro ao carregar sessão/perfil na página do sistema:', err);
    window.location.href = err && err.blocked ? 'index.html?bloqueado=1' : 'index.html';
  }
}

// ============ SUPABASE ============
// Modo treinamento: dados fictícios só nesta aba do navegador; nada é gravado na base.
function emModoTreino() {
  try {
    if (new URLSearchParams(window.location.search).get('treino') === '1') sessionStorage.setItem('bora_treino', '1');
    return sessionStorage.getItem('bora_treino') === '1';
  } catch (err) { return false; }
}
function entrarTreino(perfil) {
  try { sessionStorage.setItem('bora_treino', '1'); sessionStorage.removeItem('demoUser'); sessionStorage.removeItem('demoData'); } catch (err) { /* segue */ }
  sb = null;
  const emails = { escola: 'escola@teste.com', pedagogia: 'pedagogia@teste.com', cooperativa: 'coop@teste.com' };
  document.getElementById('loginEmail').value = emails[perfil] || emails.escola;
  document.getElementById('loginPassword').value = 'treino';
  handleLogin({ preventDefault() {} });
}
function sairTreino() {
  try { ['bora_treino', 'demoUser', 'demoData'].forEach((k) => sessionStorage.removeItem(k)); } catch (err) { /* segue */ }
  window.location.href = 'index.html';
}

function initSupabase() {
  if (emModoTreino()) { sb = null; console.log('🎓 Modo treinamento - dados fictícios, nada é gravado'); return; }
  const url = localStorage.getItem('sb_url') || DEFAULT_SUPABASE_URL;
  const key = localStorage.getItem('sb_key') || DEFAULT_SUPABASE_ANON_KEY;

  if (url && key) {
    try {
      sb = window.supabase.createClient(url, key);
      console.log('✅ Supabase conectado');
      const contatoLgpd = document.getElementById('lgpdLoginContato');
      if (contatoLgpd) sb.rpc('aviso_privacidade_publico').then(({ data }) => { if (data?.lgpd_encarregado_email) contatoLgpd.textContent = data.lgpd_encarregado_email; }, () => {});
    } catch (e) {
      console.warn('⚠️ Erro ao conectar Supabase:', e);
    }
  } else {
    console.log('ℹ️ Supabase não configurado - usando modo demo');
  }
}

function togglePasswordVisibility() {
  const input = document.getElementById('loginPassword');
  const icon = document.getElementById('togglePasswordIcon');
  const btn = document.getElementById('togglePasswordBtn');
  const showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  if (icon) icon.textContent = showing ? '👁️' : '🙈';
  if (btn) btn.setAttribute('aria-label', showing ? 'Mostrar senha' : 'Ocultar senha');
}

// ============ AUTENTICAÇÃO ============
async function loadUserProfile() {
  if (!sb || !currentUser) return;

  let { data } = await sb.from('profiles').select('*').eq('id', currentUser.id).single();

  if (!data) {
    // Criação controlada no banco: o navegador não pode escolher papel, unidade ou motorista.
    const { data: created } = await sb
      .rpc('ensure_own_profile')
      .single();
    data = created;
  }

  if (data && data.active === false) {
    // Conta bloqueada pelo admin na tela Usuários - encerra a sessão do Supabase também,
    // não só o estado local, senão a pessoa continuaria "logada de verdade" só sem UI.
    await sb.auth.signOut();
    const err = new Error('Sua conta está bloqueada ou aguardando liberação do administrador. Procure o administrador do sistema.');
    err.blocked = true;
    throw err;
  }

  if (data) {
    currentUser.role = data.role || 'escola';
    currentUser.schoolId = data.school_id || null;
    currentUser.funcaoUnidade = data.funcao_unidade || null;
    currentUser.podeRegistrarSolicitacao = !!data.pode_registrar_solicitacao;
    currentUser.driverId = data.driver_id || null;
    currentUser.privacidadeVersao = Number(data.privacidade_ciencia_versao) || 0;
    currentUser.privacidadeEm = data.privacidade_ciencia_em || null;
    currentUser.setorPedagogico = data.setor_pedagogico || null;
    currentUser.accessProfileId = data.access_profile_id || null;
    currentUser.cooperativaId = data.cooperativa_id || null;
    currentUser.user_metadata = { full_name: data.full_name };
  } else {
    currentUser.role = 'escola';
  }
}

// ============ LOGIN ============
async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value;
  const password = document.getElementById('loginPassword').value;
  salvarPreferenciaLoginMotorista(email);

  const btn = document.getElementById('loginSubmitBtn');
  const btnTextoOriginal = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Entrando...'; }

  try {
    if (sb) {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) {
        toast('❌ ' + error.message, true);
        return;
      }
      currentUser = data.user;
      if (btn) btn.textContent = 'Carregando perfil...';
      await loadUserProfile();
    } else {
      // Modo demo: carrega os dados salvos (inclusive perfis que um admin já tenha
      // editado pela tela "Usuários") antes de decidir o perfil de quem está logando.
      loadDemoData();
      const emailLower = email.toLowerCase();
      let profile = demoProfiles.find((p) => p.email.toLowerCase() === emailLower);
      if (!profile) {
        // "primeiro login" simulado: cria o perfil com papel padrão detectado pelo
        // e-mail (igual ao Supabase real, que sempre cria com papel "escola").
        const role = detectRole(email);
        profile = {
          id: 'demo-' + Date.now(),
          email,
          full_name: email.split('@')[0],
          role,
          school_id: role === 'escola' ? DEMO_SCHOOLS[0].id : null,
          driver_id: role === 'motorista' ? DEMO_DRIVERS[0].id : null,
          setor_pedagogico: null,
          active: true,
        };
        demoProfiles.push(profile);
        saveDemoData();
      }
      if (profile.active === false) {
        toast('❌ Sua conta foi bloqueada pelo administrador. Procure o administrador do sistema.', true);
        return;
      }
      currentUser = {
        id: profile.id,
        email: profile.email,
        role: profile.role,
        schoolId: profile.school_id || null,
        funcaoUnidade: profile.funcao_unidade || null,
        podeRegistrarSolicitacao: !!profile.pode_registrar_solicitacao,
        driverId: profile.driver_id || null,
        setorPedagogico: profile.setor_pedagogico || null,
        accessProfileId: profile.access_profile_id || null,
        cooperativaId: profile.cooperativa_id || null,
        user_metadata: { full_name: profile.full_name },
      };
      // Como o modo demo não usa sessão real do Supabase, guardamos o usuário aqui
      // pra sobreviver à troca de página (login.html -> app.html).
      sessionStorage.setItem('demoUser', JSON.stringify(currentUser));
    }

    // Login e carregamento do perfil confirmados: agora sim navega pra página
    // separada do sistema. É uma troca de página de verdade (nova URL), não
    // só uma div escondida/mostrada.
    try { localStorage.setItem('bora_perfil_entrada', currentUser.role || ''); } catch (err) { /* sem armazenamento */ }
    window.location.href = 'app.html';
  } catch (err) {
    console.error('Erro no login:', err);
    if (err && err.blocked) {
      toast('❌ ' + err.message, true);
    } else {
      toast('❌ Não foi possível entrar: ' + (err && err.message ? err.message : err), true);
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = btnTextoOriginal || 'Entrar no Sistema'; }
  }
}

function detectRole(email) {
  const lower = email.toLowerCase();
  if (lower.includes('admin')) return 'admin';
  if (lower.includes('pedagogia')) return 'pedagogia';
  if (lower.includes('motorista')) return 'motorista';
  if (lower.includes('escola')) return 'escola';
  if (lower.includes('coop')) return 'agente_externo';
  return 'admin';
}

async function enterApp() {
  try { localStorage.setItem('bora_perfil_entrada', currentUser?.role || ''); } catch (err) { /* sem armazenamento */ }
  if (currentUser?.role !== 'motorista') { document.body.classList.add('app-carregando'); setTimeout(() => document.body.classList.remove('app-carregando'), 20000); }
  // Tudo o que não depende de outra busca vem ao mesmo tempo (entrada mais rápida).
  await Promise.all([loadAccessProfiles(), loadRoleScreenPermissions(), loadSchools(), loadVehicles(), loadDrivers(), loadProfiles(), loadCooperativas(), loadAppSettings(), loadValidationConfig(), carregarAjuda().catch(() => {}), loadAgenda(), loadKmLogs()]);
  const perfilAdministrativo = currentUser?.accessProfileId ? accessProfiles.find((p) => p.id === currentUser.accessProfileId) : null;
  document.getElementById('userRole').textContent = perfilAdministrativo?.name || ROLE_LABELS[currentUser.role] || currentUser.role;
  const nomeUsuario = currentUser?.user_metadata?.full_name || currentUser?.full_name || (currentUser?.email ? currentUser.email.split('@')[0] : 'Usuário');
  document.getElementById('userInfo').textContent = nomeUsuario;
  const topUserName = document.getElementById('topUserName');
  if (topUserName) topUserName.textContent = nomeUsuario;
  const topUserRole = document.getElementById('topUserRole');
  if (topUserRole) topUserRole.textContent = perfilAdministrativo?.name || ROLE_LABELS[currentUser.role] || currentUser.role;
  const firstName = String(nomeUsuario).trim().split(/\s+/)[0] || 'Motorista';
  const hour = new Date().getHours();
  const saudacao = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  const greeting = document.getElementById('pageGreeting');
  if (greeting) greeting.textContent = `${saudacao}, ${firstName}!`;
  const driverHeaderName = document.getElementById('driverHeaderName');
  if (driverHeaderName) driverHeaderName.textContent = `Motorista: ${nomeUsuario}`;

  applyRoleUI(currentUser.role);
  document.getElementById('faixaTreino')?.classList.toggle('hidden', !emModoTreino());

  await loadNotifications();
  subscribeNotificationsRealtime();
  if (sb) window.setInterval(loadNotifications, 60000);
  // C9: Pendências da cooperativa se atualizam sozinhas enquanto a tela estiver aberta.
  if (sb && currentUser?.role === 'agente_externo') window.setInterval(async () => {
    if (!document.getElementById('screen-pendenciascoop')?.classList.contains('active-screen') || respostaCoopEmAndamento.size) return;
    if (document.querySelector('[id^="pcdVeiculo-"]:focus, [id^="pcdMotorista-"]:focus')) return;
    await loadAgenda(); renderPendenciasCoop();
  }, 60000);

  showScreen(defaultScreenForCurrentUser());
  aplicarTextosLgpd();
  document.getElementById('menuMeusDados')?.classList.toggle('hidden', !canViewScreen('meusdados'));
  verificarCienciaPrivacidade();
  iniciarVerificacaoAtualizacoes();
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('app-carregando')));
}

// ===== Atualizações de outras pessoas (sem mexer no Supabase) =====
// A cada 60 s, só para a tela aberta: busca as viagens de novo e compara. A tela não muda
// sozinha; aparece a faixa "Há atualizações" e a pessoa decide quando atualizar.
const TELAS_COM_ATUALIZACAO = ['dashboard', 'agenda', 'pendencias', 'validacoes', 'solicitacoescoop', 'atfpcdcoop'];
let agendaPendente = null;
let atualizacoesInfo = null;
let verificandoAtualizacoes = false;
function telaAtivaNome() { return document.querySelector('section.active-screen')?.id?.replace('screen-', '') || ''; }
function digitandoAgora() {
  const el = document.activeElement;
  return !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable) && el.type !== 'checkbox' && el.type !== 'radio';
}
function assinaturaViagem(a) { return JSON.stringify(Object.keys(a).sort().map((k) => [k, a[k]])); }
// Retrato das viagens como vieram da base (antes de qualquer tela mexer nos objetos).
let assinaturasAgenda = new Map();
let assinaturasPendentes = null;
function registrarAssinaturasAgenda(lista) { assinaturasAgenda = new Map((lista || []).map((a) => [a.id, assinaturaViagem(a)])); }
function iniciarVerificacaoAtualizacoes() {
  if (!sb || currentUser?.role === 'motorista') return;
  window.setInterval(verificarAtualizacoes, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') verificarAtualizacoes(); });
}
async function verificarAtualizacoes() {
  if (verificandoAtualizacoes || document.visibilityState !== 'visible') return;
  const tela = telaAtivaNome();
  if (!TELAS_COM_ATUALIZACAO.includes(tela) || digitandoAgora()) return;
  // Pendências da cooperativa já se atualiza sozinha (rotina própria).
  if (tela === 'pendenciascoop') return;
  verificandoAtualizacoes = true;
  const atual = agenda;
  try {
    const nova = await buscarAgenda();
    const assinaturasNovas = new Map(nova.map((a) => [a.id, assinaturaViagem(a)]));
    if (agenda !== atual) return; // a agenda foi recarregada no meio do caminho: confere na próxima rodada
    const idsAntes = new Set(getVisibleAgenda().map((a) => a.id));
    let visiveisDepois; try { agenda = nova; visiveisDepois = getVisibleAgenda(); } finally { agenda = atual; }
    const mudadas = visiveisDepois.filter((a) => !idsAntes.has(a.id) || assinaturasAgenda.get(a.id) !== assinaturasNovas.get(a.id));
    const removidas = [...idsAntes].filter((id) => !visiveisDepois.some((a) => a.id === id)).length;
    if (!mudadas.length && !removidas) { if (!agendaPendente) esconderFaixaAtualizacoes(); return; }
    agendaPendente = nova; assinaturasPendentes = assinaturasNovas;
    atualizacoesInfo = { qtd: mudadas.length + removidas, novas: mudadas.filter((a) => !idsAntes.has(a.id)).length, mudadas };
    mostrarFaixaAtualizacoes();
  } catch (err) {
    console.warn('Não foi possível verificar atualizações:', err);
  } finally {
    verificandoAtualizacoes = false;
  }
}
// Viagens que, com os filtros atuais da Agenda, não aparecem na lista (datas mostradas na faixa).
function datasForaDoFiltro(lista) {
  if (telaAtivaNome() !== 'agenda' || !agendaPendente || !lista.length) return [];
  const atual = agenda;
  try {
    agenda = agendaPendente;
    const ids = new Set(filterAgenda().map((a) => a.id));
    return [...new Set(lista.filter((a) => !ids.has(a.id)).map((a) => a.trip_date).filter(Boolean))].sort();
  } catch (err) { return []; } finally { agenda = atual; }
}
function mostrarFaixaAtualizacoes() {
  const faixa = document.getElementById('faixaAtualizacoes'); const texto = document.getElementById('faixaAtualizacoesTexto');
  if (!faixa || !texto || !atualizacoesInfo) return;
  const n = atualizacoesInfo.qtd;
  let msg = `<b>Há atualizações</b> · ${n} ${n === 1 ? 'viagem nova ou alterada' : 'viagens novas ou alteradas'} desde que você abriu esta tela.`;
  const fora = datasForaDoFiltro(atualizacoesInfo.mudadas);
  if (fora.length) {
    const qtdFora = atualizacoesInfo.mudadas.filter((a) => fora.includes(a.trip_date)).length;
    msg += ` ${qtdFora} fora do filtro atual (${fora.map((d) => new Date(d + 'T00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })).join(', ')}).`;
  }
  texto.innerHTML = msg;
  faixa.classList.remove('hidden');
}
function esconderFaixaAtualizacoes() { document.getElementById('faixaAtualizacoes')?.classList.add('hidden'); }
function renderTelaAtual() {
  const tela = telaAtivaNome();
  if (tela === 'dashboard') renderDashboard();
  else if (tela === 'agenda') renderAgenda();
  else if (tela === 'pendencias') renderPendencias();
  else if (tela === 'validacoes') { if (currentUser?.role === 'escola') renderValidacoesEscola(); else renderValidacoesPedagogia(); }
  else if (tela === 'solicitacoescoop') renderSolicitacoesCoop();
  else if (tela === 'atfpcdcoop') renderAtfPcdCoop();
}
function aplicarAtualizacoesPendentes() {
  if (!agendaPendente) { esconderFaixaAtualizacoes(); return; }
  const info = atualizacoesInfo;
  const rolagens = [...document.querySelectorAll('.lista-travada, .agenda-table-wrap, .overflow-x-auto')].map((el) => [el, el.scrollTop, el.scrollLeft]);
  const janela = window.scrollY;
  agenda = agendaPendente; assinaturasAgenda = assinaturasPendentes || new Map(); agendaPendente = null; atualizacoesInfo = null;
  esconderFaixaAtualizacoes();
  renderTelaAtual();
  rolagens.forEach(([el, t, l]) => { if (el.isConnected) { el.scrollTop = t; el.scrollLeft = l; } });
  window.scrollTo(0, janela);
  const novas = info?.novas || 0;
  avisoAtualizado(novas ? `Atualizado agora · ${novas} ${novas === 1 ? 'viagem nova' : 'viagens novas'}` : 'Atualizado agora');
}
let avisoAtualizadoTimer = null;
function avisoAtualizado(texto) {
  const el = document.getElementById('avisoAtualizado'); if (!el) return;
  el.textContent = texto; el.classList.remove('hidden', 'saindo');
  clearTimeout(avisoAtualizadoTimer);
  avisoAtualizadoTimer = setTimeout(() => { el.classList.add('saindo'); avisoAtualizadoTimer = setTimeout(() => el.classList.add('hidden'), 450); }, 4000);
}

function permissionForScreen(screen) {
  if (currentUser?.role !== 'operacional') return null;
  return accessProfilePermissions.find((p) => p.access_profile_id === currentUser.accessProfileId && p.screen_key === screen) || null;
}
// Pedagogia › Nova solicitação: liberado para o perfil todo (Perfis de acesso) OU para a pessoa (Validadores).
function pedagogiaSolicitacaoGeral() { return !!roleScreenPermissions.find((p) => p.role === 'pedagogia' && p.screen_key === 'solicitacao' && p.can_view); }
function canViewScreen(screen) {
  if (!currentUser) return false;
  if (currentUser.role === 'pedagogia' && screen === 'solicitacao') return pedagogiaSolicitacaoGeral() || !!currentUser.podeRegistrarSolicitacao;
  if (currentUser.role === 'operacional') return !!permissionForScreen(screen)?.can_view;
  if (currentUser.role !== 'admin') {
    const override = rolePermRow(menuRoleKey(), screen);
    if (override) return !!override.can_view;
  }
  return (SCREEN_ROLES[screen] || []).includes(currentUser.role);
}
function canEditScreen(screen) {
  if (!currentUser) return false;
  if (currentUser.role === 'operacional') return !!permissionForScreen(screen)?.can_edit;
  return currentUser.role === 'admin';
}
function defaultScreenForCurrentUser() {
  if (currentUser?.role !== 'operacional') return ROLE_DEFAULT_SCREEN[currentUser?.role] || 'dashboard';
  return ACCESS_SCREEN_CATALOG.find((screen) => !screen.direito && canViewScreen(screen.key))?.key || 'dashboard';
}

async function loadAccessProfiles() {
  if (!sb) { accessProfiles = []; accessProfilePermissions = []; return; }
  const [profilesResult, permissionsResult] = await Promise.all([
    sb.from('access_profiles').select('*').order('name'),
    sb.from('access_profile_permissions').select('*'),
  ]);
  accessProfiles = profilesResult.data || [];
  accessProfilePermissions = permissionsResult.data || [];
}

async function loadRoleScreenPermissions() {
  if (!sb) { roleScreenPermissions = []; return; }
  const { data, error } = await sb.from('role_screen_permissions').select('*');
  if (error) { roleScreenPermissions = []; return; } // migration ainda não executada
  roleScreenPermissions = data || [];
}

// ===== Redesenho: menu agrupado e navegação de Cadastros (Admin e perfil administrativo) =====
const MENU_GRUPOS = [
  { id: 'operacao', label: 'Operação', depoisDe: 'solicitacao', telas: ['financeiro', 'km', 'agendacombinada'] },
  { id: 'cadastros', label: 'Cadastros', telas: ['unidades', 'veiculos', 'motoristas', 'cooperativas', 'privacidade', 'usuarios', 'perfisacesso', 'validadores'] },
  { id: 'comunicacao', label: 'Comunicação', telas: ['avisos', 'emails', 'ajuda'] },
  { id: 'markcarro', label: 'MarkCarro', depoisDe: 'relatorios', telas: ['carrosolicitacoes', 'carronova'] },
];
function menuAgrupadoAtivo() { return ['admin', 'operacional'].includes(currentUser?.role); }
function montarMenuAgrupado() {
  const nav = document.getElementById('topNav'); if (!nav) return;
  if (!menuAgrupadoAtivo()) return;
  if (!nav.dataset.agrupado) {
    nav.dataset.agrupado = '1';
    let ancora = nav.querySelector('.top-nav-link[data-screen="solicitacao"]');
    MENU_GRUPOS.forEach((g) => {
      const wrap = document.createElement('span'); wrap.className = 'menu-grupo'; wrap.dataset.grupo = g.id;
      wrap.innerHTML = `<button type="button" class="top-nav-grupo" onclick="abrirGrupoMenu('${g.id}', this)">${g.label}</button><div class="menu-grupo-lista" data-lista="${g.id}"></div>`;
      const lista = wrap.querySelector('.menu-grupo-lista');
      g.telas.forEach((t) => { const a = nav.querySelector(`.top-nav-link[data-screen="${t}"]`); if (a) lista.appendChild(a); });
      const ref = g.depoisDe ? nav.querySelector(`.top-nav-link[data-screen="${g.depoisDe}"]`) : ancora;
      if (ref && ref.parentElement === nav) ref.after(wrap); else nav.appendChild(wrap);
      ancora = wrap;
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('.menu-grupo')) fecharGruposMenu(); });
    window.addEventListener('scroll', fecharGruposMenu, { passive: true });
  }
  nav.querySelectorAll('.menu-grupo').forEach((w) => { w.hidden = ![...w.querySelectorAll('.top-nav-link')].some((a) => !a.hidden); });
  atualizarGruposMenu();
}
function fecharGruposMenu() { document.querySelectorAll('.menu-grupo-lista.aberto').forEach((l) => l.classList.remove('aberto')); }
function abrirGrupoMenu(id, btn) {
  const lista = document.querySelector(`.menu-grupo-lista[data-lista="${id}"]`); if (!lista) return;
  const abrir = !lista.classList.contains('aberto');
  fecharGruposMenu();
  if (!abrir) return;
  const r = btn.getBoundingClientRect();
  lista.style.top = `${r.bottom + 4}px`; lista.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 250))}px`;
  lista.classList.add('aberto');
}
function atualizarGruposMenu() {
  document.querySelectorAll('.menu-grupo').forEach((w) => w.classList.toggle('ativo', !!w.querySelector('.top-nav-link.active')));
}
// Cadastros: menu do grupo à esquerda (mesmas telas e permissões do menu de cima).
function navCadastros(tela) {
  const grupo = MENU_GRUPOS.find((g) => g.id === 'cadastros');
  if (!menuAgrupadoAtivo() || !grupo.telas.includes(tela)) return;
  const sec = document.getElementById('screen-' + tela); if (!sec) return;
  let nav = sec.querySelector(':scope > .pend-layout > .cad-nav');
  if (!nav) {
    const grid = document.createElement('div'); grid.className = 'pend-layout';
    nav = document.createElement('nav'); nav.className = 'lado-nav cad-nav'; nav.setAttribute('aria-label', 'Cadastros');
    const dir = document.createElement('div'); dir.className = 'pend-direita';
    while (sec.firstChild) dir.appendChild(sec.firstChild);
    grid.appendChild(nav); grid.appendChild(dir); sec.appendChild(grid);
  }
  const rotulo = (t) => document.querySelector(`#topNav .top-nav-link[data-screen="${t}"]`)?.textContent.trim() || t;
  nav.innerHTML = grupo.telas.filter((t) => canViewScreen(t)).map((t) => `<button type="button" class="${t === tela ? 'on' : ''}" onclick="showScreen('${t}')">${escapeHtml(rotulo(t))}</button>`).join('');
}

function applyRoleUI(role) {
  document.body.classList.toggle('pedagogia-compact', role === 'pedagogia');
  document.body.classList.toggle('driver-mobile', role === 'motorista');
  document.getElementById('driverHeaderName')?.classList.toggle('hidden', role !== 'motorista');
  document.getElementById('pageGreeting')?.classList.toggle('hidden', role !== 'motorista');
  document.querySelectorAll('.sidebar-link, .top-nav-link').forEach((a) => {
    a.hidden = !canViewScreen(a.dataset.screen);
  });
  montarMenuAgrupado();
  // Atalho de odômetro na lateral (não é um item de navegação de tela, por isso não usa
  // a classe .sidebar-link - evita ser tratado como uma tela navegável em outro lugar).
  const btnKmSidebar = document.getElementById('btnRegistrarOdometroSidebar');
  if (btnKmSidebar) btnKmSidebar.hidden = !['admin','motorista'].includes(role);
  // PEDIDO DO USUÁRIO ("coloque botão de pane mecânica - usar a mesma
  // definição da ferramenta que usa o markcarro"): mesmo botão único no
  // topo, só pro Condutor/Motorista (ver reportarPaneMecanicaBoraLa()).
  document.getElementById('btnPaneMecanicaBoraLa')?.classList.toggle('hidden', role !== 'motorista');
  document.getElementById('btnAjuda')?.classList.toggle('hidden', !['escola', 'pedagogia', 'agente_externo', 'financeiro', 'admin', 'operacional'].includes(role));
  document.getElementById('navAgendaLabel').textContent = role === 'motorista' ? 'Minhas Viagens' : 'Agenda';
  const navAgendaTopLabel = document.getElementById('navAgendaTopLabel');
  if (navAgendaTopLabel) navAgendaTopLabel.textContent = role === 'motorista' ? 'Hoje' : 'Agenda';
  const nomeTopo = document.getElementById('topUserName');
  if (nomeTopo) {
    nomeTopo.classList.toggle('text-xs', role === 'motorista');
    nomeTopo.classList.toggle('text-sm', role !== 'motorista');
  }
  const perfilNoTitulo = document.getElementById('pageRoleName');
  if (perfilNoTitulo) {
    const exibir = role === 'admin' || role === 'pedagogia';
    perfilNoTitulo.classList.toggle('hidden', !exibir);
    perfilNoTitulo.textContent = exibir ? (ROLE_LABELS[role] || role) : '';
  }
  updateAdministrativeActionButtons();
}

function updateAdministrativeActionButtons() {
  const kmAdmin = currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canViewScreen('km'));
  const vehicleEdit = currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('veiculos'));
  const driverEdit = currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('motoristas'));
  document.getElementById('btnNovoVeiculo')?.classList.toggle('hidden', !vehicleEdit);
  document.getElementById('btnNovoMotorista')?.classList.toggle('hidden', !driverEdit);
  document.getElementById('btnNovoKmAdmin')?.classList.toggle('hidden', !(kmAdmin && canEditScreen('km')));
}

async function logout() {
  // Arquivos em inputs não devem sobreviver à troca de usuário nem ao logout.
  pendingWizardProposalFile = null;
  zerarCampoArquivo('wPropostaDocument'); zerarCampoArquivo('wFinanceDocument'); zerarCampoArquivo('docFileInput');
  arquivoEscolhidoWizard.proposta = false; arquivoEscolhidoWizard.financeiro = false;
  unsubscribeNotificationsRealtime();
  try {
    if (sb) await sb.auth.signOut();
  } catch (err) {
    console.warn('Erro ao encerrar sessão no Supabase (seguindo com o logout local):', err);
  }
  currentUser = null;
  sessionStorage.removeItem('demoUser');
  if (emModoTreino()) { sairTreino(); return; }
  // Volta pra página de login separada (URL diferente, não é só trocar de div).
  window.location.href = 'index.html';
}

// ============ VISIBILIDADE POR PERFIL (espelha as políticas RLS) ============
function getVisibleAgenda() {
  if (!currentUser) return [];
  if (currentUser.role === 'admin' || currentUser.role === 'pedagogia') return agenda;
  if (currentUser.role === 'escola') return agenda.filter((a) => a.school_id === currentUser.schoolId);
  // A escala pode ser preparada antes da decisão administrativa, mas só é
  // publicada ao motorista depois da aprovação do Admin.
  if (currentUser.role === 'motorista') return agenda.filter((a) => a.admin_decision === 'aprovada' && (a.driver_ids || []).includes(currentUser.driverId));
  if (currentUser.role === 'agente_externo') return agenda.filter((a) => tripBelongsToCurrentCoop(a));
  if (currentUser.role === 'operacional') return canViewScreen('agenda') || canViewScreen('dashboard') || canViewScreen('relatorios') || canViewScreen('validacoes') ? agenda : [];
  return [];
}

// ============ PERFIS (pra mostrar "validador (primeiro nome)" etc.) ============
async function loadProfiles() {
  if (sb) {
    const { data } = await sb.from('profiles').select('id, full_name, email, phone, role, school_id, driver_id, cooperativa_id, access_profile_id, active');
    profilesById = {};
    allProfiles = data || [];
    if (!['admin', 'operacional', 'agente_externo'].includes(currentUser?.role)) {
      // LGPD: e-mail e telefone de usuários só para Admin/Co_Admin; os demais recebem só os nomes.
      let { data: mots, error: errMots } = await sb.rpc('perfis_nomes');
      if (errMots) ({ data: mots, error: errMots } = await sb.rpc('perfis_motoristas_nomes'));
      if (!errMots && Array.isArray(mots)) {
        const ja = new Set(allProfiles.map((p) => p.id));
        allProfiles = allProfiles.concat(mots.filter((m) => !ja.has(m.id)));
      }
    }
    allProfiles.forEach((p) => { profilesById[p.id] = p; });
  } else if (currentUser) {
    // Modo demo não tem outros perfis "reais" pra consultar - registra pelo menos
    // o usuário atual, então se ele mesmo validar algo o nome aparece certinho.
    profilesById[currentUser.id] = { id: currentUser.id, full_name: currentUser.user_metadata?.full_name, email: currentUser.email, phone: null };
  }
}

// ============ USUÁRIOS (só admin - editar perfil/unidade/motorista de cada login) ============
// Obs: esta tela só EDITA logins que já existem em "profiles" (ou seja, que já acessaram
// o sistema pelo menos uma vez - a linha é criada sozinha no primeiro login, com papel
// "escola" por padrão). Criar um login novo do zero (e-mail + senha) ainda depende do
// painel do Supabase (Authentication > Add user) ou de uma automação futura.
async function loadAllProfiles() {
  if (sb) {
    const { data, error } = await sb.from('profiles').select('*').order('email');
    if (error) { toast('❌ ' + error.message, true); return; }
    allProfiles = data || [];
  } else {
    allProfiles = demoProfiles;
  }
}

function openUsuariosScreen() {
  loadAllProfiles().then(renderUsuarios);
}

// ============ AVISOS ADMINISTRATIVOS ============
// Admin e Co_Admin (permissão "avisos"). Cada aviso vira uma notificação por destinatário
// (notification_type 'aviso_admin', mesmo aviso_id), enviada pela RPC enviar_aviso (migration_049).
function podeEnviarAvisos() {
  return currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('avisos'));
}
function profileCooperativaId(profile) {
  return profile.cooperativa_id || drivers.find((d) => d.id === profile.driver_id)?.cooperativa_id || '';
}
function tipoUnidadeDoPerfil(p) {
  const s = schools.find((x) => x.id === p.school_id);
  return s ? (s.tipo === 'entidade' ? 'entidade' : 'escola') : '';
}
function perfilAvisoVinculo(p) {
  if (p.role === 'escola') return schoolName(p.school_id) || 'Unidade não definida';
  if (p.role === 'motorista') {
    const d = drivers.find((x) => x.id === p.driver_id);
    const coop = cooperativaById(profileCooperativaId(p))?.name;
    return [d?.name || 'Motorista não vinculado', coop].filter(Boolean).join(' · ');
  }
  if (p.role === 'agente_externo') return cooperativaById(profileCooperativaId(p))?.name || 'Cooperativa não definida';
  if (p.role === 'operacional') return accessProfiles.find((ap) => ap.id === p.access_profile_id)?.name || 'Administrativo';
  if (p.role === 'pedagogia') {
    const setores = validatorSectorAssignments.filter((v) => v.profile_id === p.id).map((v) => validationSectors.find((x) => x.id === v.sector_id)?.name).filter(Boolean);
    return setores.length ? setores.join(', ') : (SETOR_PEDAGOGICO_LABELS[p.setor_pedagogico] || 'Pedagogia');
  }
  return ROLE_LABELS[p.role] || p.role || 'Usuário';
}
function perfilAvisoRotulo(p) {
  if (!p) return '-';
  if (p.role === 'operacional') return accessProfiles.find((ap) => ap.id === p.access_profile_id)?.name || 'Administrativo';
  if (p.role === 'agente_externo') return 'Cooperativa';
  return ROLE_LABELS[p.role] || p.role || '-';
}

function populateAvisoFilters() {
  const coop = document.getElementById('avisoCooperativa');
  const school = document.getElementById('avisoUnidade');
  if (!coop || !school) return;
  const tipo = document.getElementById('avisoTipoUnidade')?.value || '';
  const coopValue = coop.value;
  const schoolValue = school.value;
  coop.innerHTML = '<option value="">Todas</option>' + cooperativas.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  const unidades = schools.filter((s) => s.active !== false && (!tipo || (tipo === 'entidade' ? s.tipo === 'entidade' : s.tipo !== 'entidade')));
  school.innerHTML = '<option value="">Todas</option>' + unidades.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
  coop.value = [...coop.options].some((o) => o.value === coopValue) ? coopValue : '';
  const setor = document.getElementById('avisoSetor');
  if (setor) {
    const v = setor.value;
    setor.innerHTML = '<option value="">Todos</option>' + validationSectors.filter((x) => x.active !== false).map((x) => `<option value="${x.id}">${escapeHtml(x.name)}</option>`).join('');
    setor.value = [...setor.options].some((o) => o.value === v) ? v : '';
    const grupo = document.getElementById('avisoGrupo')?.value || '';
    document.getElementById('avisoSetorWrap')?.classList.toggle('hidden', !!grupo && grupo !== 'pedagogia');
    if (grupo && grupo !== 'pedagogia') setor.value = '';
  }
  school.value = [...school.options].some((o) => o.value === schoolValue) ? schoolValue : '';
}

function filteredAvisoRecipients() {
  const group = document.getElementById('avisoGrupo')?.value || '';
  const tipo = document.getElementById('avisoTipoUnidade')?.value || '';
  const cooperativaId = document.getElementById('avisoCooperativa')?.value || '';
  const schoolId = document.getElementById('avisoUnidade')?.value || '';
  const query = (document.getElementById('avisoPesquisa')?.value || '').trim().toLocaleLowerCase('pt-BR');
  const setorId = document.getElementById('avisoSetor')?.value || '';
  const noSetor = setorId ? new Set(validatorSectorAssignments.filter((v) => v.sector_id === setorId).map((v) => v.profile_id)) : null;
  return allProfiles.filter((p) => p.active !== false && p.id !== currentUser?.id && (!group || p.role === group))
    .filter((p) => !noSetor || (p.role === 'pedagogia' && noSetor.has(p.id)))
    .filter((p) => !tipo || (p.role === 'escola' && tipoUnidadeDoPerfil(p) === tipo))
    .filter((p) => !schoolId || (p.role === 'escola' && p.school_id === schoolId))
    .filter((p) => !cooperativaId || (['motorista', 'agente_externo'].includes(p.role) && profileCooperativaId(p) === cooperativaId))
    .filter((p) => !query || `${p.full_name || ''} ${p.email || ''}`.toLocaleLowerCase('pt-BR').includes(query))
    .sort((a, b) => (a.full_name || a.email || '').localeCompare(b.full_name || b.email || '', 'pt-BR'));
}

function onAvisoFiltroChange() { populateAvisoFilters(); renderAvisoRecipients(); }

function renderAvisoRecipients() {
  const box = document.getElementById('avisoRecipients');
  const count = document.getElementById('avisoRecipientCount');
  if (!box || !count) return;
  const rows = filteredAvisoRecipients();
  count.textContent = `${avisoRecipientIds.size} selecionado(s)`;
  box.innerHTML = rows.length ? rows.map((p) => `<label class="flex cursor-pointer items-start gap-3 border-b border-slate-100 px-3 py-2 last:border-0 hover:bg-slate-50"><input type="checkbox" class="mt-1 h-4 w-4 accent-emerald-600" ${avisoRecipientIds.has(p.id) ? 'checked' : ''} onchange="toggleAvisoRecipient('${p.id}', this.checked)"><span class="min-w-0 flex-1"><strong class="block truncate text-sm text-slate-800">${escapeHtml(p.full_name || p.email || 'Usuário')}</strong><span class="block truncate text-xs text-slate-500">${escapeHtml(perfilAvisoRotulo(p))} · ${escapeHtml(perfilAvisoVinculo(p))}</span></span></label>`).join('') : '<p class="p-5 text-center text-sm text-slate-500">Nenhum usuário encontrado para estes filtros.</p>';
}

function toggleAvisoRecipient(id, checked) {
  if (checked) avisoRecipientIds.add(id); else avisoRecipientIds.delete(id);
  document.getElementById('avisoRecipientCount').textContent = `${avisoRecipientIds.size} selecionado(s)`;
}

function selectAllAvisoRecipients() {
  filteredAvisoRecipients().forEach((p) => avisoRecipientIds.add(p.id));
  renderAvisoRecipients();
}

function clearAvisoRecipients() {
  avisoRecipientIds.clear();
  ['avisoGrupo', 'avisoTipoUnidade', 'avisoUnidade', 'avisoCooperativa', 'avisoSetor', 'avisoPesquisa'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
  populateAvisoFilters();
  renderAvisoRecipients();
}

// Atalhos: ajustam os filtros e marcam todos os usuários encontrados.
function atalhoAvisoDestinatarios(tipo) {
  ['avisoGrupo', 'avisoTipoUnidade', 'avisoUnidade', 'avisoCooperativa', 'avisoSetor', 'avisoPesquisa'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
  const cfg = { motoristas: ['motorista', ''], escolas: ['escola', 'escola'], entidades: ['escola', 'entidade'], cooperativas: ['agente_externo', ''], pedagogia: ['pedagogia', ''] }[tipo];
  if (!cfg) return;
  document.getElementById('avisoGrupo').value = cfg[0];
  document.getElementById('avisoTipoUnidade').value = cfg[1];
  populateAvisoFilters();
  selectAllAvisoRecipients();
}

async function openAvisosScreen() {
  if (!(currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canViewScreen('avisos')))) return;
  await Promise.all([loadAllProfiles(), loadSchools(), loadDrivers(), loadCooperativas(), loadValidationConfig()]);
  document.getElementById('avisoFormWrap')?.classList.toggle('hidden', !podeEnviarAvisos());
  populateAvisoFilters();
  renderAvisoRecipients();
  carregarAvisosEnviados();
  trocarAbaAvisos('sistema');
}

// Envia o aviso (sino + janela) e, se marcado, o e-mail no padrão visual.
async function enviarAvisoPara(userIds, { titulo, mensagem, prioridade, sobreTela, comEmail, excursionId = null, emailsExtras = [], emailUserIds = null }) {
  if (!sb) return { ok: true, demo: true, emails: 0 };
  const { error } = await sb.rpc('enviar_aviso', { p_user_ids: userIds, p_titulo: titulo, p_mensagem: mensagem, p_prioridade: prioridade, p_sobre_tela: sobreTela, p_excursion_id: excursionId });
  if (error) {
    const hint = /enviar_aviso|function|column/i.test(error.message || '') ? ' Execute a migration 049 no Supabase.' : '';
    return { ok: false, erro: error.message + hint };
  }
  let emails = 0;
  if (comEmail) {
    const lista = [...new Set([...emailsExtras, ...(emailUserIds || userIds).map((id) => allProfiles.find((p) => p.id === id)?.email)].map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
    const imp = prioridade === 'importante';
    const html = emailPadraoHtml(imp ? 'Aviso importante' : 'Aviso administrativo',
      `<p style="margin:0 0 8px;font-size:16px;font-weight:700">${escapeHtml(titulo)}</p>`
      + `<p style="margin:0 0 12px;white-space:pre-wrap">${escapeHtml(mensagem)}</p>`
      + '<p style="margin:0 0 12px;font-size:12px;color:#475569">O aviso também está disponível no sino de notificações do Bora Lá.</p>');
    const texto = `${saudacaoEmailBrasilia()}\n\n${titulo}\n\n${mensagem}\n\nO aviso também está disponível no sino de notificações do Bora Lá.\n\nBora Lá - Excursões / Semed Nova Lima`;
    for (const email of lista) if (await tentarEnviarEmailAutomatico(email, `Bora Lá - ${imp ? 'Aviso importante' : 'Aviso'}: ${titulo}`, texto, '', html)) emails++;
    return { ok: true, emails, totalEmails: lista.length };
  }
  return { ok: true, emails: 0 };
}

async function sendAdministrativeAlert() {
  if (!podeEnviarAvisos()) return;
  const titulo = document.getElementById('avisoTitulo')?.value.trim();
  const mensagem = document.getElementById('avisoMensagem')?.value.trim();
  const prioridade = document.getElementById('avisoPrioridade')?.value === 'importante' ? 'importante' : 'normal';
  const sobreTela = !!document.getElementById('avisoSobreTela')?.checked;
  const comEmail = !!document.getElementById('avisoComEmail')?.checked;
  if (!titulo || !mensagem) { toast('⚠️ Informe o título e a mensagem.', true); return; }
  if (!avisoRecipientIds.size) { toast('⚠️ Selecione ao menos um destinatário.', true); return; }
  if (!window.confirm(`Enviar este aviso para ${avisoRecipientIds.size} usuário(s)?`)) return;
  const btn = document.getElementById('btnEnviarAviso');
  if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }
  const ids = [...avisoRecipientIds];
  const r = await enviarAvisoPara(ids, { titulo, mensagem, prioridade, sobreTela, comEmail });
  if (btn) { btn.disabled = false; btn.textContent = 'Enviar aviso'; }
  if (!r.ok) { toast(`❌ Não foi possível enviar: ${r.erro}`, true); return; }
  document.getElementById('avisoTitulo').value = '';
  document.getElementById('avisoMensagem').value = '';
  document.getElementById('avisoPrioridade').value = 'normal';
  document.getElementById('avisoSobreTela').checked = true;
  document.getElementById('avisoComEmail').checked = false;
  avisoRecipientIds.clear();
  renderAvisoRecipients();
  carregarAvisosEnviados();
  toast(`✅ Aviso enviado para ${ids.length} usuário(s)${comEmail ? ` · e-mails: ${r.emails}/${r.totalEmails}` : ''}${r.demo ? ' (modo demo)' : ''}.`);
}

// ---- Avisos enviados (uma linha por destinatário, como no MarkCarro) ----
let avisosEnviadosCache = [];
function avisoAnoMes(iso) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? ['', ''] : [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0')];
}
async function carregarAvisosEnviados() {
  const tb = document.getElementById('avisosEnviadosTabela');
  if (!tb) return;
  if (!sb) { avisosEnviadosCache = []; preencherFiltrosAvisosEnviados(); renderAvisosEnviados(); return; }
  const { data, error } = await sb.from('notifications')
    .select('id,aviso_id,user_id,title,priority,created_at,read_at,sent_by')
    .eq('notification_type', 'aviso_admin').order('created_at', { ascending: false }).limit(5000);
  if (error) { tb.innerHTML = `<tr><td colspan="8" class="px-3 py-6 text-center text-sm text-red-600">Erro ao carregar avisos enviados. ${escapeHtml(error.message)}</td></tr>`; return; }
  avisosEnviadosCache = data || [];
  preencherFiltrosAvisosEnviados();
  renderAvisosEnviados();
}
function preencherFiltrosAvisosEnviados() {
  const selAno = document.getElementById('avenvAno');
  if (selAno) {
    const atual = selAno.value;
    const anos = [...new Set(avisosEnviadosCache.map((r) => avisoAnoMes(r.created_at)[0]).filter(Boolean))].sort().reverse();
    selAno.innerHTML = '<option value="">Todos</option>' + anos.map((a) => `<option value="${a}">${a}</option>`).join('');
    if (anos.includes(atual)) selAno.value = atual;
  }
  const selDest = document.getElementById('avenvDest');
  if (selDest) {
    const atual = selDest.value;
    const ids = [...new Set(avisosEnviadosCache.map((r) => r.user_id))];
    const lista = ids.map((id) => { const p = allProfiles.find((x) => x.id === id); return [id, p ? (p.full_name || p.email) : 'Usuário']; }).sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'pt-BR'));
    selDest.innerHTML = '<option value="">Todos os destinatários</option>' + lista.map(([id, nome]) => `<option value="${id}">${escapeHtml(nome)}</option>`).join('');
    if (ids.includes(atual)) selDest.value = atual;
  }
}
function renderAvisosEnviados() {
  const tb = document.getElementById('avisosEnviadosTabela');
  if (!tb) return;
  const mes = document.getElementById('avenvMes')?.value || '';
  const ano = document.getElementById('avenvAno')?.value || '';
  const perfil = document.getElementById('avenvPerfil')?.value || '';
  const dest = document.getElementById('avenvDest')?.value || '';
  const anoEf = ano || (mes ? String(new Date().getFullYear()) : '');
  const rows = avisosEnviadosCache.filter((r) => {
    const [ra, rm] = avisoAnoMes(r.created_at);
    if (anoEf && ra !== anoEf) return false;
    if (mes && rm !== mes) return false;
    if (dest && r.user_id !== dest) return false;
    if (perfil) { const p = allProfiles.find((x) => x.id === r.user_id); if (!p || p.role !== perfil) return false; }
    return true;
  });
  if (!rows.length) { tb.innerHTML = `<tr><td colspan="8" class="px-3 py-6 text-center text-sm text-slate-500">${avisosEnviadosCache.length ? 'Nenhum aviso encontrado com esses filtros.' : 'Nenhum aviso enviado.'}</td></tr>`; return; }
  tb.innerHTML = rows.map((r) => {
    const p = allProfiles.find((x) => x.id === r.user_id);
    const por = allProfiles.find((x) => x.id === r.sent_by);
    const imp = r.priority === 'importante';
    return `<tr class="border-b border-slate-100"><td class="px-3 py-2 whitespace-nowrap">${r.created_at ? new Date(r.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '-'}</td><td class="px-3 py-2">${escapeHtml(r.title || '-')}</td><td class="px-3 py-2"><span class="rounded-full px-2 py-0.5 text-[10px] font-extrabold ${imp ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'}">${imp ? 'IMPORTANTE' : 'NORMAL'}</span></td><td class="px-3 py-2">${escapeHtml(p ? (p.full_name || p.email) : '-')}</td><td class="px-3 py-2">${escapeHtml(p ? perfilAvisoVinculo(p) : '-')}</td><td class="px-3 py-2">${escapeHtml(perfilAvisoRotulo(p))}</td><td class="px-3 py-2">${escapeHtml(por ? (por.full_name || por.email) : '-')}</td><td class="px-3 py-2 whitespace-nowrap">${r.read_at ? '✅ Lido' : 'Não lido'}</td></tr>`;
  }).join('');
}
function limparFiltrosAvisosEnviados() {
  ['avenvMes', 'avenvAno', 'avenvPerfil', 'avenvDest'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
  renderAvisosEnviados();
}

// ---- Avisos › aba E-mails: 1 e-mail por envio (1 para 1, 1 para N, 1 para todas) ----
// 1 para 1: "Para" = destinatário, cópia ao setor. 1 para N / todas: "Para" = setor e os
// destinatários em cópia oculta (lotes de até 50). Cada envio fica em email_envios (migration_050).
let emailMassaModo = 'varios';
let emailMassaTipo = '';
let emailMassaSel = new Set();
let emailsEnviadosCache = [];
const EMAIL_MASSA_MODO_LABEL = { um: '1 para 1', varios: '1 para N', todas: '1 para todas', automatico: 'Automático' };
function trocarAbaAvisos(aba) {
  document.getElementById('avisosAbaSistema')?.classList.toggle('hidden', aba !== 'sistema');
  document.querySelectorAll('[data-avisos-aba]').forEach((b) => {
    const on = b.dataset.avisosAba === aba;
    b.classList.toggle('border-emerald-600', on); b.classList.toggle('text-emerald-800', on);
    b.classList.toggle('border-transparent', !on); b.classList.toggle('text-slate-500', !on);
  });
}
function emailMassaCandidatos() {
  const un = schools.filter((s) => s.active !== false).map((s) => ({ tipo: s.tipo === 'entidade' ? 'entidade' : 'escola', id: s.id, nome: s.name, email: String(s.email || '').trim() }));
  const co = cooperativas.filter((c) => c.active !== false).map((c) => ({ tipo: 'cooperativa', id: c.id, nome: c.name, email: String(c.email || '').trim() }));
  return [...un, ...co].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}
const EMAIL_TIPO_LABEL = { escola: 'Escola', entidade: 'Entidade', cooperativa: 'Cooperativa' };
const emailMassaChave = (d) => `${d.tipo}:${d.id}`;
function emailMassaFiltrados() {
  const q = (document.getElementById('emailMassaBusca')?.value || '').trim().toLocaleLowerCase('pt-BR');
  return emailMassaCandidatos().filter((d) => (emailMassaModo === 'todas' || !emailMassaTipo || d.tipo === emailMassaTipo)
    && (!q || `${d.nome} ${d.email}`.toLocaleLowerCase('pt-BR').includes(q)));
}
function emailMassaDestinatarios() {
  const todos = emailMassaCandidatos().filter((d) => d.email);
  return emailMassaModo === 'todas' ? todos : todos.filter((d) => emailMassaSel.has(emailMassaChave(d)));
}
function setModoEmailMassa(m) { emailMassaModo = m; if (m === 'um' && emailMassaSel.size > 1) emailMassaSel = new Set([...emailMassaSel].slice(0, 1)); renderEmailMassa(); }
function setTipoEmailMassa(t) { emailMassaTipo = t; renderEmailMassa(); }
function toggleEmailMassa(chave, on) {
  if (emailMassaModo === 'um') emailMassaSel = new Set(on ? [chave] : []);
  else if (on) emailMassaSel.add(chave); else emailMassaSel.delete(chave);
  renderEmailMassa();
}
function marcarTodasEmailMassa() { emailMassaFiltrados().filter((d) => d.email).forEach((d) => emailMassaSel.add(emailMassaChave(d))); renderEmailMassa(); }
function limparEmailMassa() { emailMassaSel.clear(); const b = document.getElementById('emailMassaBusca'); if (b) b.value = ''; renderEmailMassa(); }
function renderEmailMassa() {
  document.querySelectorAll('[data-email-modo]').forEach((b) => { const on = b.dataset.emailModo === emailMassaModo; b.classList.toggle('bg-emerald-50', on); b.classList.toggle('border-emerald-400', on); });
  document.querySelectorAll('[data-email-tipo]').forEach((b) => { const on = b.dataset.emailTipo === emailMassaTipo; b.classList.toggle('bg-emerald-50', on); b.classList.toggle('border-emerald-400', on); b.classList.toggle('text-emerald-800', on); b.disabled = emailMassaModo === 'todas'; b.classList.toggle('opacity-50', emailMassaModo === 'todas'); });
  document.getElementById('emailMassaMarcarTodas')?.classList.toggle('hidden', emailMassaModo !== 'varios');
  document.getElementById('emailMassaDica').textContent = emailMassaModo === 'um' ? 'Escolha uma unidade ou cooperativa.'
    : emailMassaModo === 'todas' ? 'Todas as unidades e cooperativas com e-mail cadastrado recebem o e-mail.' : 'Marque as unidades e/ou cooperativas que vão receber.';
  renderEmailMassaLista();
}
function renderEmailMassaLista() {
  const box = document.getElementById('emailMassaLista');
  if (!box) return;
  const lista = emailMassaFiltrados();
  const tipoInput = emailMassaModo === 'um' ? 'radio' : 'checkbox';
  box.innerHTML = lista.length ? lista.map((d) => {
    const k = emailMassaChave(d);
    const marcado = emailMassaModo === 'todas' ? !!d.email : emailMassaSel.has(k);
    return `<label class="flex items-center gap-3 border-b border-slate-100 px-3 py-2 last:border-0 ${d.email ? 'cursor-pointer hover:bg-slate-50' : 'opacity-70'}"><input type="${tipoInput}" name="emailMassaUm" class="h-4 w-4 accent-emerald-600" ${marcado ? 'checked' : ''} ${!d.email || emailMassaModo === 'todas' ? 'disabled' : ''} onchange="toggleEmailMassa('${k}', this.checked)"><span class="min-w-0 flex-1"><strong class="block truncate text-sm text-slate-800">${escapeHtml(d.nome)}</strong><span class="block truncate text-xs ${d.email ? 'text-slate-500' : 'text-red-600'}">${EMAIL_TIPO_LABEL[d.tipo]} · ${d.email ? escapeHtml(d.email) : 'sem e-mail cadastrado'}</span></span></label>`;
  }).join('') : '<p class="p-5 text-center text-sm text-slate-500">Nenhuma unidade ou cooperativa encontrada.</p>';
  const dest = emailMassaDestinatarios();
  const semEmail = (emailMassaModo === 'todas' ? emailMassaCandidatos() : lista).filter((d) => !d.email).length;
  document.getElementById('emailMassaContagem').textContent = `${dest.length} destinatário(s)${semEmail ? ` · ${semEmail} sem e-mail (fica de fora)` : ''}`;
  renderEmailMassaPreview();
}
function emailMassaSetor() { return String(appSettings.email_copia_setor || appSettings.remetente_email || '').trim(); }
function buildEmailMassa(mensagem) {
  const corpo = mensagem ? mensagem.split(/\n{2,}/).map((b) => `<p style="margin:0 0 12px">${escapeHtml(b).replace(/\n/g, '<br>')}</p>`).join('') : '<p style="margin:0 0 12px;color:#94a3b8">(escreva a mensagem)</p>';
  return { html: emailPadraoHtml('Mensagem do setor', corpo), texto: `${saudacaoEmailBrasilia()}\n\n${mensagem}\n\nBora Lá - Excursões / Semed Nova Lima` };
}
function renderEmailMassaPreview() {
  const dest = emailMassaDestinatarios();
  const setor = emailMassaSetor();
  const env = document.getElementById('emailMassaEnvio');
  if (env) env.innerHTML = !dest.length ? 'Nenhum destinatário escolhido.'
    : emailMassaModo === 'um' ? `<b>Para:</b> ${escapeHtml(dest[0].email)}${setor ? `<br><b>Cópia:</b> ${escapeHtml(setor)}` : ''}`
    : `<b>Para:</b> ${escapeHtml(setor || '(e-mail do setor não configurado)')}<br><b>Cópia oculta (Cco):</b> ${dest.length} destinatário(s). Um não vê o e-mail do outro.`;
  const prev = document.getElementById('emailMassaPreview');
  if (prev) prev.innerHTML = buildEmailMassa((document.getElementById('emailMassaMensagem')?.value || '').trim()).html + '<p style="margin:16px 0 0;padding:8px 12px;background:#f1f5f9;border-radius:6px;font-family:Arial,sans-serif;font-size:12px;font-weight:bold;color:#334155">Esta mensagem é automática. Não responda a este e-mail.</p>';
  const btn = document.getElementById('btnEnviarEmailMassa');
  if (btn) { btn.textContent = dest.length ? `Enviar 1 e-mail para ${dest.length} destinatário(s)` : 'Enviar e-mail'; btn.disabled = !dest.length; }
}
// Dispara o envio; devolve '' se deu certo ou a mensagem de erro.
async function dispararEmailMassa(modalidade, dest, assunto, mensagem) {
  const { html, texto } = buildEmailMassa(mensagem);
  const setor = emailMassaSetor();
  if (modalidade === 'um') return (await tentarEnviarEmailAutomatico(dest[0].email, assunto, texto, setor && setor.toLowerCase() !== dest[0].email.toLowerCase() ? setor : '', html)) ? '' : (ultimoErroEnvioAutomatico || 'Falha no envio.');
  if (!setor) return 'Configure o e-mail do setor (Configurações) para envios em cópia oculta.';
  const emails = [...new Set(dest.map((d) => d.email.toLowerCase()))];
  for (let i = 0; i < emails.length; i += 50) {
    if (!(await tentarEnviarEmailAutomatico(setor, assunto, texto, '', html, { bcc: emails.slice(i, i + 50).join(',') }))) return `${ultimoErroEnvioAutomatico || 'Falha no envio.'}${i ? ` (${i} de ${emails.length} já enviados)` : ''}`;
  }
  return '';
}
// ---- Tela E-mails (caixa de correio): Admin nativo; Co_Admin e Escola por permissão ----
// Envio continua pela função atual (Brevo). A Escola só lê o que foi enviado à unidade.
let emailPasta = 'enviados';
let emailFiltroTipo = '';
let emailSelId = '';
let emailRascunhosCache = [];
let emailRascunhoEditandoId = '';
const EMAIL_PASTAS = [
  ['enviados', '📤 Enviados'], ['automaticos', '⚙️ Automáticos'], ['falhas', '⚠️ Falhas'], ['rascunhos', '📝 Rascunhos'], ['modelos', '📋 Modelos'],
];
const EMAIL_FILTRO_TIPOS = [['', 'Todos'], ['escola', '🏫 Escolas'], ['entidade', '🏛️ Entidades'], ['cooperativa', '🚐 Cooperativas'], ['setor', '🧭 Setores']];
function emailsSomenteLeitura() { return currentUser?.role === 'escola'; }
function podeEnviarEmails() { return currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('emails')); }
function emailTipoGrupo(d) { return ['escola', 'entidade', 'cooperativa'].includes(d?.tipo) ? d.tipo : 'setor'; }
function emailDaMinhaUnidade(r) { return (r.destinatarios || []).some((d) => d.id && String(d.id) === String(currentUser?.schoolId || '')); }

async function openEmailsScreen() {
  if (!canViewScreen('emails')) return;
  if (!emailAtalhoAtual && !document.getElementById('emailDe')?.value && !document.getElementById('emailAte')?.value) emailAtalhoData('mes', false);
  iniciarDivisoresEmail();
  if (emailsSomenteLeitura()) emailPasta = 'recebidos';
  else if (emailPasta === 'recebidos') emailPasta = 'enviados';
  document.getElementById('btnNovoEmail')?.classList.toggle('hidden', !podeEnviarEmails());
  document.getElementById('emailFiltroDestWrap')?.classList.toggle('hidden', emailsSomenteLeitura());
  if (!emailsSomenteLeitura()) await Promise.all([loadAllProfiles(), loadSchools(), loadCooperativas()]);
  await Promise.all([carregarEmailsEnviados(), carregarRascunhosEmail()]);
}
async function carregarEmailsEnviados() {
  if (sb) {
    const { data, error } = await sb.from('email_envios').select('*').order('created_at', { ascending: false }).limit(1000);
    if (error) { const box = document.getElementById('emailLista'); if (box) box.innerHTML = `<p class="p-5 text-center text-sm text-red-600">Erro ao carregar. ${escapeHtml(error.message)}</p>`; return; }
    emailsEnviadosCache = data || [];
  }
  renderCaixaEmails();
}
async function carregarRascunhosEmail() {
  if (emailsSomenteLeitura() || !podeEnviarEmails()) { emailRascunhosCache = []; return; }
  if (sb) {
    const { data, error } = await sb.from('email_rascunhos').select('*').order('updated_at', { ascending: false });
    if (error) { emailRascunhosCache = []; return; }
    emailRascunhosCache = data || [];
  }
  preencherModelosEmail();
  renderCaixaEmails();
}
function emailLinhasDaPasta(pasta) {
  if (pasta === 'rascunhos' || pasta === 'modelos') return emailRascunhosCache.filter((r) => r.tipo === (pasta === 'modelos' ? 'modelo' : 'rascunho'));
  return emailsEnviadosCache.filter((r) => {
    if (pasta === 'recebidos') return r.status === 'enviado' && emailDaMinhaUnidade(r);
    if (pasta === 'automaticos') return r.modalidade === 'automatico';
    if (pasta === 'falhas') return r.status === 'falhou';
    return r.modalidade !== 'automatico' && r.status === 'enviado';
  });
}
function escolherPastaEmail(p) { emailPasta = p; emailSelId = ''; renderCaixaEmails(); }
function escolherFiltroTipoEmail(t) { emailFiltroTipo = t; emailSelId = ''; renderCaixaEmails(); }
function emailLinhasFiltradas() {
  const q = (document.getElementById('emailBusca')?.value || '').trim().toLocaleLowerCase('pt-BR');
  const de = document.getElementById('emailDe')?.value || '', ate = document.getElementById('emailAte')?.value || '';
  const rascunho = ['rascunhos', 'modelos'].includes(emailPasta);
  return emailLinhasDaPasta(emailPasta).filter((r) => {
    const iso = rascunho ? r.updated_at : r.created_at;
    const dia = iso ? fmtDate(new Date(iso)) : '';
    const ds = r.destinatarios || [];
    const texto = `${r.assunto || ''} ${r.nome || ''} ${emailsSomenteLeitura() ? '' : ds.map((d) => `${d.nome || ''} ${d.email || ''}`).join(' ')}`.toLocaleLowerCase('pt-BR');
    return (!de || dia >= de) && (!ate || dia <= ate) && (!q || texto.includes(q))
      && (emailsSomenteLeitura() || !emailFiltroTipo || ds.some((d) => emailTipoGrupo(d) === emailFiltroTipo));
  });
}
// ---- Filtro de data (De / Até + atalhos) ----
let emailAtalhoAtual = '';
function emailAtalhoData(atalho, render = true) {
  const hoje = new Date();
  const menos = (n) => { const d = new Date(hoje); d.setDate(d.getDate() - n); return fmtDate(d); };
  const [de, ate] = atalho === 'hoje' ? [fmtDate(hoje), fmtDate(hoje)]
    : atalho === '7' ? [menos(6), fmtDate(hoje)]
    : atalho === '30' ? [menos(29), fmtDate(hoje)]
    : atalho === 'mes' ? [fmtDate(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), fmtDate(hoje)]
    : ['', ''];
  const elDe = document.getElementById('emailDe'), elAte = document.getElementById('emailAte');
  if (elDe) elDe.value = de; if (elAte) elAte.value = ate;
  emailAtalhoAtual = atalho; marcarAtalhoEmail();
  emailSelId = '';
  if (render) renderCaixaEmails();
}
function emailPeriodoManual() { emailAtalhoAtual = 'manual'; marcarAtalhoEmail(); emailSelId = ''; renderCaixaEmails(); }
function marcarAtalhoEmail() { document.querySelectorAll('[data-email-atalho]').forEach((b) => b.classList.toggle('on', b.dataset.emailAtalho === emailAtalhoAtual)); }

// ---- Colunas ajustáveis (arrastar a barra; duplo clique volta ao padrão). Largura salva neste navegador. ----
const MAIL_COL_PADRAO = { 1: 220, 2: 380 };
const MAIL_COL_MIN = { 1: 160, 2: 260 };
const MAIL_LEITURA_MIN = 320;
function aplicarLarguraEmail(col, px) {
  const caixa = document.querySelector('#screen-emails .mail-caixa'); if (!caixa) return;
  caixa.style.setProperty(`--mail-c${col}`, `${Math.round(px)}px`);
}
function iniciarDivisoresEmail() {
  const caixa = document.querySelector('#screen-emails .mail-caixa'); if (!caixa) return;
  try { const salvo = JSON.parse(localStorage.getItem('bora_email_colunas') || '{}'); [1, 2].forEach((c) => { if (salvo[c]) aplicarLarguraEmail(c, salvo[c]); }); } catch (_) { /* sem armazenamento: usa o padrão */ }
  if (caixa.dataset.divisores) return;
  caixa.dataset.divisores = '1';
  const salvar = () => { try { const cs = getComputedStyle(caixa); localStorage.setItem('bora_email_colunas', JSON.stringify({ 1: parseInt(cs.getPropertyValue('--mail-c1'), 10) || MAIL_COL_PADRAO[1], 2: parseInt(cs.getPropertyValue('--mail-c2'), 10) || MAIL_COL_PADRAO[2] })); } catch (_) { /* ignora */ } };
  caixa.querySelectorAll('.mail-divisor').forEach((div) => {
    const col = Number(div.dataset.mailCol);
    const alvo = () => caixa.querySelector(col === 1 ? '.mail-pastas' : '.mail-lista');
    div.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      div.setPointerCapture(e.pointerId); div.classList.add('ativo');
      const x0 = e.clientX, w0 = alvo().getBoundingClientRect().width;
      const outra = caixa.querySelector(col === 1 ? '.mail-lista' : '.mail-pastas').getBoundingClientRect().width;
      const max = caixa.getBoundingClientRect().width - outra - MAIL_LEITURA_MIN - 20;
      const mover = (ev) => aplicarLarguraEmail(col, Math.max(MAIL_COL_MIN[col], Math.min(w0 + ev.clientX - x0, max)));
      const soltar = () => { div.classList.remove('ativo'); div.removeEventListener('pointermove', mover); div.removeEventListener('pointerup', soltar); div.removeEventListener('pointercancel', soltar); salvar(); };
      div.addEventListener('pointermove', mover); div.addEventListener('pointerup', soltar); div.addEventListener('pointercancel', soltar);
    });
    div.addEventListener('dblclick', () => { aplicarLarguraEmail(col, MAIL_COL_PADRAO[col]); salvar(); });
  });
}
function emailParaResumo(r) {
  if (emailsSomenteLeitura()) return 'Secretaria · Bora Lá';
  const ds = r.destinatarios || [];
  if (!ds.length) return r.tipo === 'modelo' ? (r.nome || 'Modelo') : '(sem destinatários)';
  if (r.modalidade === 'todas') return `Todas as unidades e cooperativas (${ds.length})`;
  return ds.length === 1 ? (ds[0].nome || ds[0].email) : `${ds.slice(0, 2).map((d) => d.nome || d.email).join(' · ')}${ds.length > 2 ? ` +${ds.length - 2}` : ''}`;
}
function emailDataCurta(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
function emailSituacaoTag(r) {
  if (r.tipo) return '';
  if (r.status === 'falhou') return '<span class="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-extrabold text-red-700">Falhou</span>';
  if (r.modalidade === 'automatico') return '<span class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-extrabold text-slate-600">Automático</span>';
  return emailsSomenteLeitura() ? '' : '<span class="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">Enviado</span>';
}
function renderCaixaEmails() {
  const pastasBox = document.getElementById('emailPastas'); if (!pastasBox) return;
  const pastas = emailsSomenteLeitura() ? [['recebidos', '📥 Recebidos']] : EMAIL_PASTAS.filter(([p]) => podeEnviarEmails() || !['rascunhos', 'modelos'].includes(p));
  pastasBox.innerHTML = pastas.map(([p, label]) => `<button type="button" class="${p === emailPasta ? 'on' : ''}" onclick="escolherPastaEmail('${p}')"><span>${label}</span><small>${emailLinhasDaPasta(p).length}</small></button>`).join('');
  const filtroBox = document.getElementById('emailFiltroDest');
  if (filtroBox) filtroBox.innerHTML = EMAIL_FILTRO_TIPOS.map(([t, label]) => `<button type="button" class="${t === emailFiltroTipo ? 'on' : ''}" onclick="escolherFiltroTipoEmail('${t}')"><span>${label}</span></button>`).join('');
  const linhas = emailLinhasFiltradas();
  if (!linhas.some((r) => r.id === emailSelId)) emailSelId = linhas[0]?.id || '';
  const lista = document.getElementById('emailLista');
  if (lista) lista.innerHTML = linhas.length ? linhas.map((r) => {
    const rasc = !!r.tipo;
    const preview = String(r.mensagem || '').replace(/\s+/g, ' ').slice(0, 110);
    return `<button type="button" class="mail-item ${r.id === emailSelId ? 'on' : ''}" onclick="abrirEmailNaLeitura('${r.id}')">
      <span class="flex items-baseline justify-between gap-2"><strong class="truncate text-sm text-slate-800">${escapeHtml(rasc && r.tipo === 'modelo' ? (r.nome || r.assunto || 'Modelo') : emailParaResumo(r))}</strong><span class="shrink-0 text-xs text-slate-500">${emailDataCurta(rasc ? r.updated_at : r.created_at)}</span></span>
      <span class="mt-0.5 flex items-center gap-1.5 text-sm text-slate-700"><span class="truncate">${escapeHtml(r.assunto || '(sem assunto)')}</span>${emailSituacaoTag(r)}</span>
      <span class="block truncate text-xs text-slate-500">${escapeHtml(preview)}</span></button>`;
  }).join('') : `<p class="p-6 text-center text-sm text-slate-500">${emailLinhasDaPasta(emailPasta).length ? 'Nenhum e-mail com esses filtros.' : 'Nenhum e-mail nesta pasta.'}</p>`;
  renderLeituraEmail();
}
function abrirEmailNaLeitura(id) {
  emailSelId = id;
  document.querySelectorAll('#emailLista .mail-item').forEach((b) => b.classList.toggle('on', b.getAttribute('onclick')?.includes(`'${id}'`)));
  renderLeituraEmail();
}
function renderLeituraEmail() {
  const box = document.getElementById('emailLeitura'); if (!box) return;
  const r = [...emailsEnviadosCache, ...emailRascunhosCache].find((x) => x.id === emailSelId);
  if (!r) { box.innerHTML = '<p class="py-16 text-center text-sm text-slate-400">Selecione um e-mail para ler.</p>'; return; }
  const rasc = !!r.tipo;
  const ds = r.destinatarios || [];
  const por = allProfiles.find((x) => x.id === (r.sent_by || r.criado_por));
  const btn = (txt, fn, cls = 'border text-slate-700 hover:bg-slate-50') => `<button type="button" onclick="${fn}" class="rounded-lg px-3 py-2 text-sm font-semibold ${cls}">${txt}</button>`;
  let acoes = '';
  if (podeEnviarEmails() && !emailsSomenteLeitura()) {
    if (rasc) acoes = (r.tipo === 'modelo' ? btn('✉️ Usar modelo', `usarModeloEmail('${r.id}')`, 'bg-emerald-600 text-white hover:bg-emerald-700') : btn('✏️ Continuar', `abrirRascunhoEmail('${r.id}')`, 'bg-emerald-600 text-white hover:bg-emerald-700')) + btn('🗑️ Excluir', `excluirRascunhoEmail('${r.id}')`, 'border border-red-200 text-red-700 hover:bg-red-50');
    else acoes = (r.modalidade !== 'automatico' ? btn('↻ Reenviar', `reenviarEmailMassa('${r.id}')`) + btn('⧉ Duplicar', `duplicarEmail('${r.id}')`) : '') + btn('📋 Salvar como modelo', `salvarEmailComoModelo('${r.id}')`);
  }
  let meta;
  if (emailsSomenteLeitura()) {
    const meu = ds.find((d) => String(d.id) === String(currentUser?.schoolId || ''));
    meta = `De: Secretaria · Bora Lá · ${new Date(r.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}${meu?.email ? `<br>Também enviado para: ${escapeHtml(meu.email)} (e-mail cadastrado)` : ''}`;
  } else if (rasc) {
    meta = `${r.tipo === 'modelo' ? 'Modelo' : 'Rascunho'}${r.nome ? ` · ${escapeHtml(r.nome)}` : ''} · atualizado em ${new Date(r.updated_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}${por ? ` · por ${escapeHtml(por.full_name || por.email)}` : ''}${ds.length ? `<br>Destinatários: ${ds.length} · ${EMAIL_MASSA_MODO_LABEL[r.modalidade] || ''}` : ''}`;
  } else {
    const sit = r.status === 'enviado' ? `<span class="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-extrabold text-emerald-700">Enviado · ${r.tentativas || 1} tentativa(s)</span>` : `<span class="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-extrabold text-red-700">Falhou</span> <span class="text-xs text-red-600">${escapeHtml(r.erro || '')}</span>`;
    const lista = ds.map((d) => `<span class="mr-1 mb-1 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">${escapeHtml(d.nome || d.email)}</span>`).join('');
    meta = `Por: ${escapeHtml(por ? (por.full_name || por.email) : (r.modalidade === 'automatico' ? 'Sistema' : '-'))} · ${new Date(r.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · ${EMAIL_MASSA_MODO_LABEL[r.modalidade] || r.modalidade} · ${sit}${r.tentativas > 1 ? `<br>Último envio: ${new Date(r.ultimo_envio_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
      <details class="mt-1" ${ds.length <= 6 ? 'open' : ''}><summary class="cursor-pointer font-semibold text-emerald-700">Para (${ds.length})</summary><div class="mt-1">${lista}</div></details>`;
  }
  const corpo = String(r.mensagem || '').split(/\n{2,}/).map((b) => `<p class="mb-3">${escapeHtml(b).replace(/\n/g, '<br>')}</p>`).join('');
  box.innerHTML = `<div class="flex flex-wrap items-start justify-between gap-2"><h3 class="text-lg font-bold text-slate-800">${escapeHtml(r.assunto || '(sem assunto)')}</h3><div class="flex flex-wrap gap-2">${acoes}</div></div>
    <div class="mt-2 text-sm leading-relaxed text-slate-500">${meta}</div>
    <div class="mt-3 border-t pt-4 text-sm leading-relaxed text-slate-800">${corpo || '<p class="text-slate-400">(sem mensagem)</p>'}</div>`;
}

// ---- Compor (mesmo formulário de antes, agora em janela) ----
function abrirComporEmail(dados = null, rascunhoId = '') {
  if (!podeEnviarEmails()) return;
  emailRascunhoEditandoId = rascunhoId;
  emailMassaModo = dados?.modalidade || 'varios';
  emailMassaSel = new Set((dados?.destinatarios || []).map((d) => emailMassaChave(d)));
  const as = document.getElementById('emailMassaAssunto'); if (as) as.value = dados?.assunto || '';
  const ms = document.getElementById('emailMassaMensagem'); if (ms) ms.value = dados?.mensagem || '';
  const bu = document.getElementById('emailMassaBusca'); if (bu) bu.value = '';
  const sel = document.getElementById('emailModeloUsar'); if (sel) sel.value = '';
  document.getElementById('emailComporTitulo').textContent = rascunhoId ? 'Rascunho' : 'Novo e-mail';
  preencherModelosEmail();
  renderEmailMassa();
  document.getElementById('emailComporModal')?.classList.remove('hidden');
}
function fecharComporEmail() { document.getElementById('emailComporModal')?.classList.add('hidden'); emailRascunhoEditandoId = ''; }
function duplicarEmail(id) {
  const r = emailsEnviadosCache.find((x) => x.id === id); if (!r) return;
  abrirComporEmail({ modalidade: r.modalidade === 'automatico' ? 'varios' : r.modalidade, destinatarios: r.modalidade === 'todas' ? [] : (r.destinatarios || []), assunto: r.assunto, mensagem: r.mensagem });
}
function abrirRascunhoEmail(id) {
  const r = emailRascunhosCache.find((x) => x.id === id); if (!r) return;
  abrirComporEmail(r, id);
}
function preencherModelosEmail() {
  const sel = document.getElementById('emailModeloUsar'); if (!sel) return;
  const modelos = emailRascunhosCache.filter((r) => r.tipo === 'modelo');
  sel.innerHTML = '<option value="">— usar modelo —</option>' + modelos.map((m) => `<option value="${m.id}">${escapeHtml(m.nome || m.assunto || 'Modelo')}</option>`).join('');
}
function usarModeloEmail(id) {
  const m = emailRascunhosCache.find((x) => x.id === id && x.tipo === 'modelo'); if (!m) return;
  const aberto = !document.getElementById('emailComporModal')?.classList.contains('hidden');
  if (!aberto) { abrirComporEmail({ modalidade: m.modalidade, destinatarios: m.destinatarios, assunto: m.assunto, mensagem: m.mensagem }); return; }
  const as = document.getElementById('emailMassaAssunto'); if (as) as.value = m.assunto || '';
  const ms = document.getElementById('emailMassaMensagem'); if (ms) ms.value = m.mensagem || '';
  if ((m.destinatarios || []).length) { emailMassaModo = m.modalidade || 'varios'; emailMassaSel = new Set(m.destinatarios.map((d) => emailMassaChave(d))); }
  renderEmailMassa();
}
async function gravarRascunhoEmail(reg, id = '') {
  if (!sb) {
    const agora = new Date().toISOString();
    if (id) Object.assign(emailRascunhosCache.find((x) => x.id === id) || {}, reg, { updated_at: agora });
    else emailRascunhosCache.unshift({ ...reg, id: 'demo-r-' + Date.now(), created_at: agora, updated_at: agora });
    return true;
  }
  const q = id ? sb.from('email_rascunhos').update({ ...reg, updated_at: new Date().toISOString() }).eq('id', id) : sb.from('email_rascunhos').insert([reg]);
  const { error } = await q;
  if (error) { toast('❌ Não foi possível salvar: ' + error.message + ' (execute a migration 058).', true); return false; }
  return true;
}
async function salvarRascunhoEmail(tipo) {
  if (!podeEnviarEmails()) return;
  const assunto = (document.getElementById('emailMassaAssunto')?.value || '').trim();
  const mensagem = (document.getElementById('emailMassaMensagem')?.value || '').trim();
  if (!assunto && !mensagem) { toast('⚠️ Escreva o assunto ou a mensagem.', true); return; }
  let nome = null;
  if (tipo === 'modelo') { nome = (window.prompt('Nome do modelo:', assunto) || '').trim(); if (!nome) return; }
  const dest = emailMassaModo === 'todas' ? [] : emailMassaDestinatarios();
  const reg = { tipo, nome, assunto, mensagem, modalidade: emailMassaModo, destinatarios: tipo === 'modelo' ? [] : dest, criado_por: currentUser.id };
  const ok = await gravarRascunhoEmail(reg, tipo === 'rascunho' ? emailRascunhoEditandoId : '');
  if (!ok) return;
  toast(tipo === 'modelo' ? '📋 Modelo salvo.' : '📝 Rascunho salvo.');
  if (tipo === 'rascunho') fecharComporEmail();
  await carregarRascunhosEmail();
}
async function salvarEmailComoModelo(id) {
  const r = emailsEnviadosCache.find((x) => x.id === id); if (!r || !podeEnviarEmails()) return;
  const nome = (window.prompt('Nome do modelo:', r.assunto || '') || '').trim(); if (!nome) return;
  if (await gravarRascunhoEmail({ tipo: 'modelo', nome, assunto: r.assunto, mensagem: r.mensagem, modalidade: ['um', 'varios', 'todas'].includes(r.modalidade) ? r.modalidade : 'varios', destinatarios: [], criado_por: currentUser.id })) {
    toast('📋 Modelo salvo.'); await carregarRascunhosEmail();
  }
}
async function excluirRascunhoEmail(id) {
  const r = emailRascunhosCache.find((x) => x.id === id); if (!r || !podeEnviarEmails()) return;
  if (!window.confirm(`Excluir ${r.tipo === 'modelo' ? 'o modelo' : 'o rascunho'} "${r.nome || r.assunto || ''}"?`)) return;
  if (sb) { const { error } = await sb.from('email_rascunhos').delete().eq('id', id); if (error) { toast('❌ ' + error.message, true); return; } }
  else emailRascunhosCache = emailRascunhosCache.filter((x) => x.id !== id);
  emailSelId = '';
  await carregarRascunhosEmail(); renderCaixaEmails();
}
async function enviarEmailMassa() {
  if (!podeEnviarEmails()) return;
  const assunto = (document.getElementById('emailMassaAssunto')?.value || '').trim();
  const mensagem = (document.getElementById('emailMassaMensagem')?.value || '').trim();
  const dest = emailMassaDestinatarios();
  if (!dest.length) { toast('⚠️ Escolha ao menos um destinatário com e-mail.', true); return; }
  if (!assunto || !mensagem) { toast('⚠️ Informe o assunto e a mensagem.', true); return; }
  if (!window.confirm(`Enviar 1 e-mail (${EMAIL_MASSA_MODO_LABEL[emailMassaModo]}) para ${dest.length} destinatário(s)?`)) return;
  const btn = document.getElementById('btnEnviarEmailMassa'); if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }
  const erro = sb ? await dispararEmailMassa(emailMassaModo, dest, assunto, mensagem) : '';
  const reg = { sent_by: currentUser.id, assunto, mensagem, modalidade: emailMassaModo, destinatarios: dest, status: erro ? 'falhou' : 'enviado', erro: erro || null };
  if (sb) { const { error } = await sb.from('email_envios').insert([reg]); if (error) toast('⚠️ E-mail processado, mas o histórico não foi gravado: ' + error.message + ' (execute a migration 058).', true); }
  else emailsEnviadosCache.unshift({ ...reg, id: 'demo-' + Date.now(), created_at: new Date().toISOString(), ultimo_envio_em: new Date().toISOString(), tentativas: 1 });
  renderEmailMassaPreview();
  if (erro) { toast('❌ Não foi possível enviar: ' + erro, true); }
  else {
    toast(`✉️ E-mail enviado para ${dest.length} destinatário(s)${sb ? '' : ' (modo demo)'}.`);
    const rascunhoUsado = emailRascunhoEditandoId;
    fecharComporEmail();
    if (rascunhoUsado) { if (sb) await sb.from('email_rascunhos').delete().eq('id', rascunhoUsado); else emailRascunhosCache = emailRascunhosCache.filter((x) => x.id !== rascunhoUsado); await carregarRascunhosEmail(); }
    emailMassaSel.clear(); emailPasta = 'enviados'; emailSelId = '';
  }
  carregarEmailsEnviados();
}
async function reenviarEmailMassa(id) {
  if (!podeEnviarEmails()) return;
  const r = emailsEnviadosCache.find((x) => x.id === id);
  if (!r || r.modalidade === 'automatico') return;
  if (!window.confirm(`Reenviar "${r.assunto}" para ${(r.destinatarios || []).length} destinatário(s)?`)) return;
  toast('↻ Reenviando…');
  const erro = sb ? await dispararEmailMassa(r.modalidade, r.destinatarios || [], r.assunto, r.mensagem) : '';
  const patch = { status: erro ? 'falhou' : 'enviado', erro: erro || null, tentativas: (r.tentativas || 1) + 1, ultimo_envio_em: new Date().toISOString() };
  if (sb) await sb.from('email_envios').update(patch).eq('id', id); else Object.assign(r, patch);
  toast(erro ? '❌ Ainda não foi possível enviar: ' + erro : '✉️ E-mail reenviado.', !!erro);
  carregarEmailsEnviados();
}
// E-mails automáticos enviados à unidade: ficam no histórico para a Escola ler na tela E-mails.
function registrarEmailUnidade(schoolId, assunto, texto, email, ok) {
  if (!schoolId || !email) return;
  const s = schools.find((x) => x.id === schoolId);
  registrarEmailAutomatico(assunto, texto, [{ tipo: s?.tipo === 'entidade' ? 'entidade' : 'escola', id: schoolId, nome: s?.name || schoolName(schoolId) || 'Unidade', email }], ok);
}

// ---- Agenda: aviso da viagem selecionada (unidade solicitante e/ou motoristas) ----
function avisoViagemDestinatarios(t) {
  const unidade = allProfiles.filter((p) => p.role === 'escola' && p.active !== false && t.school_id && p.school_id === t.school_id);
  const motoristas = allProfiles.filter((p) => p.role === 'motorista' && p.active !== false && (t.driver_ids || []).includes(p.driver_id));
  // Pedagogia: validadores do setor responsável pela viagem.
  const noSetor = t.validation_sector_id
    ? new Set(validatorSectorAssignments.filter((v) => v.sector_id === t.validation_sector_id).map((v) => v.profile_id))
    : null;
  const pedagogia = allProfiles.filter((p) => p.role === 'pedagogia' && p.active !== false
    && (noSetor ? noSetor.has(p.id) : (!!t.setor_pedagogico_atual && p.setor_pedagogico === t.setor_pedagogico_atual)));
  const setorNome = validationSectors.find((x) => x.id === t.validation_sector_id)?.name || SETOR_PEDAGOGICO_LABELS[t.setor_pedagogico_atual] || '';
  return { unidade, motoristas, pedagogia, setorNome };
}
async function openAvisoViagemModal() {
  if (!podeEnviarAvisos()) return;
  const t = agenda.find((a) => a.id === agendaLinhaSelecionada);
  if (!t) { toast('⚠️ Clique em uma viagem da agenda para escolher a unidade.', true); return; }
  if (!allProfiles.length) await loadAllProfiles();
  if (!validatorSectorAssignments.length) await loadValidationConfig();
  const { data } = emailUnidadeViagemTexto(t);
  const { unidade, motoristas, pedagogia, setorNome } = avisoViagemDestinatarios(t);
  const ped = document.getElementById('avisoViagemPedagogia');
  ped.checked = false; ped.disabled = !pedagogia.length;
  document.getElementById('avisoViagemPedagogiaInfo').textContent = pedagogia.length
    ? `${setorNome || 'Setor responsável'}: ${pedagogia.length} validador(es) do setor`
    : (setorNome ? `${setorNome}: nenhum validador ativo no setor.` : 'Viagem sem setor pedagógico responsável.');
  document.getElementById('avisoViagemInfo').textContent = `${originName(t) || '-'} · ${data} · ${hhmm(t.departure_time)}h → ${t.destination || '-'}${t.city ? ' (' + t.city + ')' : ''}`;
  const uni = document.getElementById('avisoViagemUnidade');
  uni.checked = unidade.length > 0; uni.disabled = !unidade.length;
  document.getElementById('avisoViagemUnidadeInfo').textContent = unidade.length
    ? `${originName(t)}: ${unidade.length} usuário(s) do perfil Escola da unidade`
    : 'A unidade solicitante não possui usuário no sistema (use o Enviar e-mail).';
  const mot = document.getElementById('avisoViagemMotoristas');
  mot.innerHTML = motoristas.length
    // Um item por motorista da viagem: o aviso vai para todas as contas ligadas a ele.
    ? [...new Set(motoristas.map((p) => p.driver_id))].map((did) => {
      const contas = motoristas.filter((p) => p.driver_id === did);
      return `<label class="mr-3 inline-flex items-center gap-1.5 text-sm"><input type="checkbox" class="aviso-viagem-mot h-4 w-4 accent-emerald-600" value="${contas.map((p) => p.id).join(',')}">${escapeHtml(drivers.find((d) => d.id === did)?.name || contas[0].full_name || contas[0].email)}${contas.length > 1 ? ` <span class="text-xs text-slate-400">(${contas.length} contas)</span>` : ''}</label>`;
    }).join('')
    : '<span class="text-xs text-slate-500">Nenhum motorista com acesso ao sistema nesta viagem.</span>';
  document.getElementById('avisoViagemTitulo').value = `Viagem de ${data} - ${t.destination || ''}`.trim();
  document.getElementById('avisoViagemPrioridade').value = 'normal';
  document.getElementById('avisoViagemMensagem').value = '';
  document.getElementById('avisoViagemSobreTela').checked = true;
  document.getElementById('avisoViagemComEmail').checked = false;
  atualizarContagemAvisoViagem();
  document.getElementById('avisoViagemModal').classList.remove('hidden');
}
function closeAvisoViagemModal() { document.getElementById('avisoViagemModal')?.classList.add('hidden'); }
function idsAvisoViagem() {
  const t = agenda.find((a) => a.id === agendaLinhaSelecionada);
  if (!t) return [];
  const ids = [];
  if (document.getElementById('avisoViagemUnidade')?.checked) ids.push(...avisoViagemDestinatarios(t).unidade.map((p) => p.id));
  document.querySelectorAll('.aviso-viagem-mot:checked').forEach((el) => ids.push(...el.value.split(',').filter(Boolean)));
  if (document.getElementById('avisoViagemPedagogia')?.checked) ids.push(...avisoViagemDestinatarios(t).pedagogia.map((p) => p.id));
  return [...new Set(ids)];
}
function atualizarContagemAvisoViagem() {
  const btn = document.getElementById('btnEnviarAvisoViagem');
  if (btn) btn.textContent = `Enviar aviso (${idsAvisoViagem().length} destinatário(s))`;
}
async function sendAvisoViagem() {
  if (!podeEnviarAvisos()) return;
  const t = agenda.find((a) => a.id === agendaLinhaSelecionada);
  const ids = idsAvisoViagem();
  const titulo = document.getElementById('avisoViagemTitulo').value.trim();
  const mensagem = document.getElementById('avisoViagemMensagem').value.trim();
  if (!t) return;
  if (!ids.length) { toast('⚠️ Marque a unidade, a Pedagogia e/ou ao menos um motorista.', true); return; }
  if (!titulo || !mensagem) { toast('⚠️ Informe o título e a mensagem.', true); return; }
  const comEmail = document.getElementById('avisoViagemComEmail').checked;
  const extras = comEmail && document.getElementById('avisoViagemUnidade').checked ? [emailUnidadeDaViagem(t)].filter(Boolean) : [];
  const btn = document.getElementById('btnEnviarAvisoViagem'); if (btn) btn.disabled = true;
  // Unidade: e-mail cadastrado da unidade (como no Enviar e-mail); motoristas: e-mail do usuário.
  const r = await enviarAvisoPara(ids, {
    titulo, mensagem, excursionId: t.id, comEmail,
    prioridade: document.getElementById('avisoViagemPrioridade').value === 'importante' ? 'importante' : 'normal',
    sobreTela: document.getElementById('avisoViagemSobreTela').checked,
    emailsExtras: extras,
    emailUserIds: [...document.querySelectorAll('.aviso-viagem-mot:checked')].flatMap((el) => el.value.split(',').filter(Boolean))
      .concat(document.getElementById('avisoViagemPedagogia').checked ? avisoViagemDestinatarios(t).pedagogia.map((p) => p.id) : []),
  });
  if (btn) btn.disabled = false;
  if (!r.ok) { toast(`❌ Não foi possível enviar: ${r.erro}`, true); return; }
  closeAvisoViagemModal();
  toast(`✅ Aviso enviado para ${ids.length} destinatário(s)${comEmail ? ` · e-mails: ${r.emails}/${r.totalEmails}` : ''}${r.demo ? ' (modo demo)' : ''}.`);
}

// Co_Admin (permissão "usuarios"): vê a lista e só redefine senha por e-mail; o Admin fica fora.
function perfilProtegidoSenha(p) {
  return !p || p.role === 'admin';
}
function usuariosSomenteSenha() { return currentUser?.role === 'operacional'; }
function podeRedefinirSenhaDe(p) {
  if (currentUser?.role === 'admin') return true;
  return currentUser?.role === 'operacional' && canViewScreen('usuarios') && !perfilProtegidoSenha(p);
}
async function renderHistoricoSenhas() {
  const box = document.getElementById('usuariosHistoricoSenhas');
  if (!box) return;
  if (!sb) { box.innerHTML = '<p class="text-sm text-slate-500">Disponível com o Supabase configurado.</p>'; return; }
  const { data, error } = await sb.from('password_reset_log').select('*').order('created_at', { ascending: false }).limit(50);
  if (error) { box.innerHTML = `<p class="text-sm text-amber-700">Histórico indisponível (${escapeHtml(error.message)}).</p>`; return; }
  box.innerHTML = (data || []).length
    ? `<table class="w-full text-left text-sm"><thead><tr class="border-b text-xs uppercase text-slate-500"><th class="px-3 py-2">Data</th><th class="px-3 py-2">Usuário</th><th class="px-3 py-2">Solicitado por</th><th class="px-3 py-2">Meio</th></tr></thead><tbody class="divide-y divide-slate-100">${data.map((r) => `<tr><td class="px-3 py-2 whitespace-nowrap">${new Date(r.created_at).toLocaleString('pt-BR')}</td><td class="px-3 py-2">${escapeHtml(r.target_name || '-')}<div class="text-xs text-slate-500">${escapeHtml(r.target_email || '')}</div></td><td class="px-3 py-2">${escapeHtml(r.requested_by_name || '-')}</td><td class="px-3 py-2">E-mail de recuperação</td></tr>`).join('')}</tbody></table>`
    : '<p class="text-sm text-slate-500">Nenhuma redefinição registrada.</p>';
}
function renderUsuarios() {
  const tbody = document.getElementById('usuariosTable');
  if (!tbody) return;
  const somenteSenha = usuariosSomenteSenha();
  document.getElementById('usuariosBtnNovo')?.classList.toggle('hidden', somenteSenha);
  const desc = document.getElementById('usuariosDescricao');
  if (desc) desc.textContent = somenteSenha
    ? 'Envie o e-mail de recuperação de senha aos usuários. Contas Admin não aparecem nesta lista.'
    : 'Crie o login (e-mail + senha) e defina o perfil (admin/escola/pedagogia/motorista) e, conforme o perfil, a unidade escolar, o motorista ou o setor pedagógico vinculado.';
  if (somenteSenha) document.getElementById('createUserUnavailableNotice')?.classList.add('hidden');
  renderHistoricoSenhas();
  const filtroEl = document.getElementById('usuariosFiltroPerfil');
  if (filtroEl) fillRoleSelect('usuariosFiltroPerfil', filtroEl.value, { filtro: true });
  const perfilFiltro = filtroEl?.value || '';
  const unidadeSelect = document.getElementById('usuariosFiltroUnidade');
  if (unidadeSelect) {
    const atual = unidadeSelect.value;
    unidadeSelect.innerHTML = '<option value="">Todas as unidades</option>' + schools.filter((s) => s.tipo !== 'entidade').map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
    unidadeSelect.value = [...unidadeSelect.options].some((o) => o.value === atual) ? atual : '';
  }
  const unidadeFiltro = unidadeSelect?.value || '';
  if (allProfiles.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="text-center py-8 text-slate-500 text-sm">Nenhum usuário encontrado</td></tr>';
    return;
  }
  tbody.innerHTML = allProfiles
    .slice()
    .filter((p) => !somenteSenha || !perfilProtegidoSenha(p))
    .filter((p) => (!perfilFiltro || (perfilFiltro.startsWith('ap:') ? (p.role === 'operacional' && p.access_profile_id === perfilAcessoDoSelect(perfilFiltro)) : p.role === perfilFiltro)) && (!unidadeFiltro || p.school_id === unidadeFiltro))
    .sort((a, b) => (a.email || '').localeCompare(b.email || ''))
    .map((p) => {
      let vinculo = '—';
      if (p.role === 'escola') vinculo = (schoolName(p.school_id) ? escapeHtml(schoolName(p.school_id)) : '<span class="text-amber-600">sem unidade definida</span>') + (p.funcao_unidade ? ` <span class="ml-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${p.funcao_unidade === 'pedagogo' ? 'bg-violet-100 text-violet-800' : 'bg-blue-100 text-blue-800'}">${FUNCAO_UNIDADE_LABELS[p.funcao_unidade] || ''}</span>` : '');
      else if (p.role === 'motorista') {
        const d = drivers.find((x) => x.id === p.driver_id);
        vinculo = d ? escapeHtml(d.name) : '<span class="text-amber-600">sem motorista vinculado</span>';
      } else if (p.role === 'pedagogia') {
        vinculo = SETOR_PEDAGOGICO_LABELS[p.setor_pedagogico] || '<span class="text-amber-600">sem setor definido</span>';
      } else if (p.role === 'operacional') {
        vinculo = escapeHtml(accessProfiles.find((x) => x.id === p.access_profile_id)?.name || '') || '<span class="text-amber-600">sem perfil definido</span>';
      } else if (p.role === 'agente_externo') {
        vinculo = escapeHtml(cooperativaById(p.cooperativa_id)?.name || '') || '<span class="text-amber-600">sem cooperativa definida</span>';
      }
      const statusBadge = p.active === false
        ? '<span class="bg-slate-100 text-slate-500 px-2 py-1 rounded text-xs font-medium">Bloqueado</span>'
        : '<span class="bg-emerald-100 text-emerald-800 px-2 py-1 rounded text-xs font-medium">Ativo</span>';
      const toggleBtn = p.active === false
        ? `<button onclick="toggleUserActive('${p.id}')" class="ml-2 text-xs text-emerald-600 hover:text-emerald-800">Desbloquear</button>`
        : `<button onclick="toggleUserActive('${p.id}')" class="ml-2 text-xs text-red-600 hover:text-red-800">Bloquear</button>`;
      return `
    <tr class="hover:bg-slate-50">
      <td class="px-4 py-3 text-sm font-medium">${escapeHtml(p.full_name || '-')}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(p.email)}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(p.role === 'motorista' ? '—' : (p.phone || '—'))}</td>
      <td class="px-4 py-3 text-sm">${p.role === 'operacional' ? escapeHtml(accessProfiles.find((x) => x.id === p.access_profile_id)?.name || 'Administrativo') : (ROLE_LABELS[p.role] || p.role)}</td>
      <td class="px-4 py-3 text-sm">${vinculo}</td>
      <td class="px-4 py-3 text-sm whitespace-nowrap">${somenteSenha ? `${statusBadge}<button onclick="sendPasswordResetForUser('${p.id}')" class="ml-2 text-xs font-semibold text-blue-600 hover:text-blue-800">🔑 Redefinir senha</button>` : `${statusBadge}<button onclick="openUserModal('${p.id}')" class="ml-2 text-xs text-emerald-600 hover:text-emerald-800">Editar</button><button onclick="sendPasswordResetForUser('${p.id}')" class="ml-2 text-xs text-blue-600 hover:text-blue-800">Redefinir senha</button>${toggleBtn}`}</td>
    </tr>`;
    }).join('');
}

// Bloquear = a conta continua existindo (e-mail/senha, histórico de solicitações etc.)
// mas a pessoa não consegue mais entrar no sistema - é revertível (Desbloquear), ao
// contrário de excluir de verdade (que a Supabase recusaria de qualquer forma: nada
// menos que 10 colunas em excursions/histórico apontam pra profiles sem "on delete
// cascade", então excluir um perfil quebraria o histórico de viagens que ele
// aprovou/criou/comentou - por isso este app usa bloqueio em vez de exclusão aqui).
async function toggleUserActive(id) {
  if (id === currentUser.id) { toast('⚠️ Você não pode bloquear a própria conta.', true); return; }
  const p = allProfiles.find((x) => x.id === id);
  if (!p) return;
  const novoActive = p.active === false; // true = vai desbloquear; false = vai bloquear
  const patch = { active: novoActive };
  if (sb) {
    const { error } = await sb.from('profiles').update(patch).eq('id', id);
    if (error) { toast('❌ ' + error.message, true); return; }
  } else {
    const dp = demoProfiles.find((x) => x.id === id);
    if (dp) Object.assign(dp, patch);
    saveDemoData();
  }
  await loadAllProfiles();
  renderUsuarios();
  toast(novoActive ? '✅ Usuário desbloqueado - já pode entrar no sistema de novo.' : '🚫 Usuário bloqueado - não vai mais conseguir entrar no sistema.');
}

function openUserModal(id) {
  editUserId = id;
  const p = allProfiles.find((x) => x.id === id);
  if (!p) return;
  document.getElementById('userModalEmail').textContent = p.email;
  document.getElementById('newUserNome').value = p.full_name || '';
  document.getElementById('newUserTelefone').value = p.phone || '';
  fillRoleSelect('newUserRole', p.role === 'operacional' && p.access_profile_id ? `ap:${p.access_profile_id}` : (p.role || 'escola'));
  fillAccessProfileSelect('newUserAccessProfileId', p.access_profile_id || '');

  const schoolSel = document.getElementById('newUserSchoolId');
  schoolSel.innerHTML = '<option value="">— selecione —</option>' + schools.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
  schoolSel.value = p.school_id || '';
  document.getElementById('newUserFuncao').value = p.funcao_unidade || 'direcao';

  const driverSel = document.getElementById('newUserDriverId');
  driverSel.innerHTML = '<option value="">— selecione —</option>' + drivers.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('');
  driverSel.value = p.driver_id || '';

  const setorSel = document.getElementById('newUserSetorPedagogico');
  setorSel.value = p.setor_pedagogico || '';
  populateCooperativaSelect('newUserCooperativaId', p.cooperativa_id || '');

  onUserRoleChange();
  document.getElementById('userModal').classList.remove('hidden');
}

function onUserRoleChange() {
  const role = roleDoSelect(document.getElementById('newUserRole').value);
  document.getElementById('userTelefoneWrap').classList.toggle('hidden', role === 'motorista');
  document.getElementById('userEscolaWrap').classList.toggle('hidden', role !== 'escola');
  document.getElementById('userMotoristaWrap').classList.toggle('hidden', role !== 'motorista');
  document.getElementById('userSetorWrap').classList.toggle('hidden', role !== 'pedagogia');
  document.getElementById('userAccessProfileWrap').classList.add('hidden');
  document.getElementById('userCooperativaWrap').classList.toggle('hidden', role !== 'agente_externo');
  document.getElementById('userVinculoTitulo')?.classList.toggle('hidden', !['escola', 'motorista', 'pedagogia', 'agente_externo'].includes(role));
}

function closeUserModal() { document.getElementById('userModal').classList.add('hidden'); editUserId = null; }

async function confirmSaveUser() {
  if (!editUserId) return;
  const roleSel = document.getElementById('newUserRole').value;
  const role = roleDoSelect(roleSel);
  const patch = {
    full_name: document.getElementById('newUserNome').value.trim() || null,
    phone: role === 'motorista' ? null : (document.getElementById('newUserTelefone').value.trim() || null),
    role,
    school_id: role === 'escola' ? (document.getElementById('newUserSchoolId').value || null) : null,
    funcao_unidade: role === 'escola' ? (document.getElementById('newUserFuncao').value || 'direcao') : null,
    driver_id: role === 'motorista' ? (document.getElementById('newUserDriverId').value || null) : null,
    setor_pedagogico: role === 'pedagogia' ? (document.getElementById('newUserSetorPedagogico').value || null) : null,
    access_profile_id: role === 'operacional' ? perfilAcessoDoSelect(roleSel) : null,
    cooperativa_id: role === 'agente_externo' ? (document.getElementById('newUserCooperativaId').value || null) : null,
  };
  if (role === 'escola' && !patch.school_id) { toast('⚠️ Selecione a unidade escolar deste usuário.', true); return; }
  if (role === 'motorista' && !patch.driver_id) { toast('⚠️ Selecione o motorista vinculado a este usuário.', true); return; }
  if (role === 'pedagogia' && !patch.setor_pedagogico) { toast('⚠️ Selecione o setor pedagógico deste usuário.', true); return; }
  if (role === 'operacional' && !patch.access_profile_id) { toast('⚠️ Selecione o perfil administrativo deste usuário.', true); return; }
  if (role === 'agente_externo' && !patch.cooperativa_id) { toast('⚠️ Selecione a cooperativa deste agente.', true); return; }

  if (sb) {
    const { error } = await sb.from('profiles').update(patch).eq('id', editUserId);
    if (error) { toast('❌ ' + error.message, true); return; }
  } else {
    const p = demoProfiles.find((x) => x.id === editUserId);
    if (p) Object.assign(p, patch);
    saveDemoData();
  }
  toast('✅ Usuário atualizado.');
  closeUserModal();
  await loadAllProfiles();
  renderUsuarios();
}

// ---- Criar usuário novo (login + perfil de uma vez, via Edge Function) ----
function openCreateUserModal() {
  document.getElementById('createUserNome').value = '';
  document.getElementById('createUserEmail').value = '';
  document.getElementById('createUserSenha').value = '';
  document.getElementById('createUserTelefone').value = '';
  fillRoleSelect('createUserRole', 'escola');

  const schoolSel = document.getElementById('createUserSchoolId');
  schoolSel.innerHTML = '<option value="">— selecione —</option>' + schools.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
  const driverSel = document.getElementById('createUserDriverId');
  driverSel.innerHTML = '<option value="">— selecione —</option>' + drivers.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('');
  document.getElementById('createUserSetorPedagogico').value = '';
  document.getElementById('createUserFuncao').value = 'direcao';
  fillAccessProfileSelect('createUserAccessProfileId');
  populateCooperativaSelect('createUserCooperativaId');

  document.getElementById('createUserUnavailableNotice').classList.toggle('hidden', !!sb);
  onCreateUserRoleChange();
  document.getElementById('createUserModal').classList.remove('hidden');
}
function closeCreateUserModal() { document.getElementById('createUserModal').classList.add('hidden'); }

function onCreateUserRoleChange() {
  const role = roleDoSelect(document.getElementById('createUserRole').value);
  document.getElementById('createUserTelefoneWrap').classList.toggle('hidden', role === 'motorista');
  document.getElementById('createUserEscolaWrap').classList.toggle('hidden', role !== 'escola');
  document.getElementById('createUserMotoristaWrap').classList.toggle('hidden', role !== 'motorista');
  document.getElementById('createUserSetorWrap').classList.toggle('hidden', role !== 'pedagogia');
  document.getElementById('createUserAccessProfileWrap').classList.add('hidden');
  document.getElementById('createUserCooperativaWrap').classList.toggle('hidden', role !== 'agente_externo');
  document.getElementById('createUserVinculoTitulo')?.classList.toggle('hidden', !['escola', 'motorista', 'pedagogia', 'agente_externo'].includes(role));
}

async function confirmCreateUser() {
  if (!sb) {
    toast('⚠️ Criar usuário novo só funciona com o Supabase configurado (o modo demonstração não tem autenticação de verdade).', true);
    return;
  }
  const full_name = document.getElementById('createUserNome').value.trim();
  const email = document.getElementById('createUserEmail').value.trim();
  const password = document.getElementById('createUserSenha').value;
  const roleSel = document.getElementById('createUserRole').value;
  const role = roleDoSelect(roleSel);
  const phone = role === 'motorista' ? null : (document.getElementById('createUserTelefone').value.trim() || null);
  const school_id = role === 'escola' ? (document.getElementById('createUserSchoolId').value || null) : null;
  const driver_id = role === 'motorista' ? (document.getElementById('createUserDriverId').value || null) : null;
  const setor_pedagogico = role === 'pedagogia' ? (document.getElementById('createUserSetorPedagogico').value || null) : null;
  const access_profile_id = role === 'operacional' ? perfilAcessoDoSelect(roleSel) : null;
  const cooperativa_id = role === 'agente_externo' ? (document.getElementById('createUserCooperativaId').value || null) : null;

  if (!email || !password) { toast('⚠️ Informe e-mail e senha.', true); return; }
  if (password.length < 8) { toast('⚠️ A senha precisa ter pelo menos 8 caracteres.', true); return; }
  if (role === 'escola' && !school_id) { toast('⚠️ Selecione a unidade escolar deste usuário.', true); return; }
  if (role === 'motorista' && !driver_id) { toast('⚠️ Selecione o motorista vinculado a este usuário.', true); return; }
  if (role === 'pedagogia' && !setor_pedagogico) { toast('⚠️ Selecione o setor pedagógico deste usuário.', true); return; }
  if (role === 'operacional' && !access_profile_id) { toast('⚠️ Selecione o perfil administrativo deste usuário.', true); return; }
  if (role === 'agente_externo' && !cooperativa_id) { toast('⚠️ Selecione a cooperativa deste agente.', true); return; }

  try {
    const { data: { session } } = await sb.auth.getSession();
    const url = localStorage.getItem('sb_url') || DEFAULT_SUPABASE_URL;
    const anonKey = localStorage.getItem('sb_key') || DEFAULT_SUPABASE_ANON_KEY;
    const resp = await fetch(`${url}/functions/v1/admin-create-user`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session ? session.access_token : anonKey}`,
        apikey: anonKey,
      },
      body: JSON.stringify({ email, password, full_name: full_name || null, phone, role, school_id, driver_id, setor_pedagogico, access_profile_id, cooperativa_id }),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || json.error) {
      toast('❌ ' + (json.error || `Erro ao criar usuário (HTTP ${resp.status}). A Edge Function "admin-create-user" está publicada no seu projeto?`), true);
      return;
    }
    // Função na unidade (Escola): gravada no perfil recém-criado.
    if (role === 'escola' && json.id) {
      const { error: funcErr } = await sb.from('profiles').update({ funcao_unidade: document.getElementById('createUserFuncao').value || 'direcao' }).eq('id', json.id);
      if (funcErr) toast('⚠️ Usuário criado, mas a função na unidade não foi gravada: ' + funcErr.message + ' (execute a migration 054).', true);
    }
    toast('✅ Usuário criado! Avise a pessoa da senha temporária por fora do sistema.');
    closeCreateUserModal();
    await loadAllProfiles();
    renderUsuarios();
  } catch (err) {
    toast('❌ Não foi possível chamar a função de criação de usuário: ' + (err && err.message ? err.message : err), true);
  }
}

// Menu de perfil dinâmico: perfis nativos + cada perfil administrativo criado
// (valor "ap:<id>" = perfil Administrativo vinculado àquele perfil de acesso).
const ROLES_NATIVOS_MENU = [['admin', 'Admin'], ['escola', 'Escola'], ['pedagogia', 'Pedagogia'], ['motorista', 'Motorista'], ['agente_externo', 'Agente externo (cooperativa)'], ['financeiro', 'Financeiro']];
function fillRoleSelect(id, valor = '', { filtro = false } = {}) {
  const el = document.getElementById(id); if (!el) return;
  const ativos = accessProfiles.filter((p) => p.active !== false).slice().sort((a, b) => (b.name === CO_ADMIN_NAME) - (a.name === CO_ADMIN_NAME) || a.name.localeCompare(b.name, 'pt-BR'));
  el.innerHTML = (filtro ? '<option value="">Todos os perfis</option>' : '')
    + `<optgroup label="Perfis nativos">${ROLES_NATIVOS_MENU.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</optgroup>`
    + (ativos.length ? `<optgroup label="Perfis administrativos">${ativos.map((p) => `<option value="ap:${p.id}">${escapeHtml(p.name)}</option>`).join('')}</optgroup>` : '');
  el.value = [...el.options].some((o) => o.value === valor) ? valor : (filtro ? '' : 'escola');
}
function roleDoSelect(valor) { return String(valor || '').startsWith('ap:') ? 'operacional' : valor; }
function perfilAcessoDoSelect(valor) { return String(valor || '').startsWith('ap:') ? String(valor).slice(3) : null; }

function fillAccessProfileSelect(id, selected = '') {
  const el = document.getElementById(id);
  if (!el) return;
  el.innerHTML = '<option value="">— selecione —</option>' + accessProfiles.filter((p) => p.active !== false).map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  el.value = selected;
}

function renderAccessProfiles() {
  const wrap = document.getElementById('accessProfilesList');
  if (!wrap) return;
  const ordenados = accessProfiles.slice().sort((a, b) => (b.name === CO_ADMIN_NAME) - (a.name === CO_ADMIN_NAME));
  wrap.innerHTML = ordenados.length ? ordenados.map((profile) => {
    const ehCo = profile.name === CO_ADMIN_NAME;
    const perms = accessProfilePermissions.filter((p) => p.access_profile_id === profile.id && p.can_view);
    const labels = perms.map((p) => `${ACCESS_SCREEN_CATALOG.find((s) => s.key === p.screen_key)?.label || p.screen_key}${p.can_edit ? ' · editar' : ' · consultar'}`);
    return `<div class="border rounded-xl p-4 flex items-start justify-between gap-3 ${ehCo ? 'border-emerald-200 bg-emerald-50' : ''}"><div><strong>${escapeHtml(profile.name)}</strong>${ehCo ? '<span class="ml-2 rounded-full bg-emerald-700 px-2 py-0.5 text-[10px] font-bold text-white">FIXO</span>' : ''}<p class="text-xs text-slate-500 mt-1">${labels.length ? labels.map(escapeHtml).join(' &nbsp;•&nbsp; ') : 'Sem telas liberadas'}</p></div><button onclick="openAccessProfileModal('${profile.id}')" class="text-sm text-emerald-700 font-medium">${ehCo ? 'Escolher menus' : 'Editar'}</button></div>`;
  }).join('') : '<p class="text-sm text-slate-500 py-5 text-center">Nenhum perfil administrativo criado.</p>';
  renderNativeRoleProfiles();
}

function nativeRoleMenus(role) {
  return (NATIVE_ROLE_MENU_DEFAULTS[role] || []).map((key) => ({ key, label: ACCESS_SCREEN_CATALOG.find((s) => s.key === key)?.label || ({ agendadata: 'Próximas viagens', agendageral: 'Agenda geral', pendenciascoop: 'Pendências da cooperativa', solicitacoescoop: 'Solicitações da cooperativa', atfpcdcoop: 'ATF e PCD' }[key] || key) }));
}
function nativeRoleMenuEnabled(role, key) {
  const row = rolePermRow(role, key);
  if (row) return !!row.can_view;
  // Relatórios só aparece para Escola/Motorista quando o Admin liberar; as abas do MarkCarro também.
  if (['carrosolicitacoes', 'carronova', 'emails'].includes(key)) return false;
  // Dashboard da Cooperativa só aparece quando o Admin liberar.
  if (role === 'agente_externo' && key === 'dashboard') return false;
  if (role === 'pedagogia' && key === 'solicitacao') return false;
  return !(key === 'relatorios' && ['escola', 'escola_pedagogo', 'motorista'].includes(role));
}
function renderNativeRoleProfiles() {
  const box = document.getElementById('nativeRoleProfilesList'); if (!box) return;
  box.innerHTML = Object.keys(NATIVE_ROLE_MENU_DEFAULTS).map((role) => {
    const enabled = nativeRoleMenus(role).filter((item) => nativeRoleMenuEnabled(role, item.key)).map((item) => item.label);
    return `<article class="rounded-xl border p-4"><div class="flex items-start justify-between gap-3"><div><strong>${role === 'escola_pedagogo' ? 'Escola · Pedagogo(a)' : ROLE_LABELS[role]}</strong><p class="mt-1 text-xs text-slate-500">${enabled.length ? enabled.map(escapeHtml).join(' · ') : 'Nenhuma tela visível'}</p></div><button onclick="openRoleProfileModal('${role}')" class="text-sm font-semibold text-emerald-700">Editar menus</button></div></article>`;
  }).join('');
}
function openRoleProfileModal(role) {
  editNativeRole = role;
  document.getElementById('roleProfileModalTitle').textContent = `Menus do perfil ${role === 'escola_pedagogo' ? 'Escola · Pedagogo(a)' : ROLE_LABELS[role]}`;
  const relSub = (RELATORIOS_POR_PERFIL[role] || []).map((tipo) => {
    const row = rolePermRow(role, `rel:${tipo}`);
    return `<label class="flex items-center gap-2 text-xs"><input type="checkbox" data-native-role-rel="${tipo}" ${row ? (row.can_view ? 'checked' : '') : 'checked'}> ${RELATORIO_LABELS[tipo]}</label>`;
  }).join('');
  const relBox = relSub ? `<div class="perm-sub"><b>Relatórios liberados</b> (somente dados do próprio perfil):<div class="perm-grade">${relSub}</div></div>` : '';
  document.getElementById('roleProfilePermissionsEditor').innerHTML = `<div class="perm-grade">${nativeRoleMenus(role).map((item) => `<label class="perm-item ${nativeRoleMenuEnabled(role, item.key) ? 'on' : ''}"><input type="checkbox" data-native-role-menu="${item.key}" ${nativeRoleMenuEnabled(role, item.key) ? 'checked' : ''} onchange="atualizarItensPermissao('roleProfilePermissionsEditor')"> <span class="nm">${item.label}</span></label>`).join('')}${relBox}</div>`;
  document.getElementById('roleProfileModal').classList.remove('hidden');
}
// "Marcar todas" liga só a visualização; "Limpar" desliga visualização e edição.
function marcarPermissoesModal(editorId, ligar) {
  const box = document.getElementById(editorId); if (!box) return;
  box.querySelectorAll('[data-access-view], [data-native-role-menu]').forEach((i) => {
    if (ligar && ACCESS_SCREEN_CATALOG.find((x) => x.key === i.dataset.accessView)?.direito) return; // direitos não entram no "Marcar todas"
    i.checked = ligar;
  });
  if (!ligar) box.querySelectorAll('[data-access-edit]').forEach((i) => { i.checked = false; });
  atualizarItensPermissao(editorId);
}
function atualizarItensPermissao(editorId) {
  const box = document.getElementById(editorId); if (!box) return;
  const vistas = [...box.querySelectorAll('[data-access-view], [data-native-role-menu]')];
  vistas.forEach((i) => i.closest('.perm-item')?.classList.toggle('on', i.checked));
  const cont = document.getElementById('accessPermissionsContagem');
  if (cont && editorId === 'accessPermissionsEditor') { const n = vistas.filter((i) => i.checked && !ACCESS_SCREEN_CATALOG.find((x) => x.key === i.dataset.accessView)?.direito).length; cont.textContent = `${n} tela(s) liberada(s)`; }
}
function closeRoleProfileModal() { document.getElementById('roleProfileModal').classList.add('hidden'); editNativeRole = null; }
async function saveRoleProfilePermissions() {
  if (!editNativeRole || !sb) { toast('⚠️ Esta configuração precisa do Supabase.', true); return; }
  const rows = nativeRoleMenus(editNativeRole).map((item) => ({ role: editNativeRole, screen_key: item.key, can_view: !!document.querySelector(`[data-native-role-menu="${item.key}"]`)?.checked }));
  if (!rows.some((row) => row.can_view)) { toast('⚠️ Mantenha ao menos uma tela visível para este perfil.', true); return; }
  (RELATORIOS_POR_PERFIL[editNativeRole] || []).forEach((tipo) => rows.push({ role: editNativeRole, screen_key: `rel:${tipo}`, can_view: !!document.querySelector(`[data-native-role-rel="${tipo}"]`)?.checked }));
  if (!rows.some((row) => row.can_view)) { toast('⚠️ Mantenha ao menos uma tela visível para este perfil.', true); return; }
  const { error: deleteError } = await sb.from('role_screen_permissions').delete().eq('role', editNativeRole);
  if (deleteError) { toast('❌ ' + deleteError.message, true); return; }
  const { error } = await sb.from('role_screen_permissions').insert(rows);
  if (error) { toast('❌ ' + error.message, true); return; }
  await loadRoleScreenPermissions(); renderNativeRoleProfiles(); closeRoleProfileModal(); toast('✅ Menus do perfil atualizados.');
}

function openAccessProfileModal(id = null) {
  editAccessProfileId = id;
  const profile = accessProfiles.find((p) => p.id === id);
  document.getElementById('accessProfileModalTitle').textContent = profile ? 'Editar perfil administrativo' : 'Novo perfil administrativo';
  document.getElementById('accessProfileName').value = profile?.name || '';
  const ehCoModal = profile?.name === CO_ADMIN_NAME;
  document.getElementById('accessProfileName').readOnly = ehCoModal;
  const existing = accessProfilePermissions.filter((p) => p.access_profile_id === id);
  // Telas agrupadas como no menu (2 colunas) + bloco "Direitos".
  const telas = ACCESS_SCREEN_CATALOG.filter((screen) => !screen.coAdminOnly || ehCoModal);
  const grupoDe = (screen) => (screen.direito ? 'Direitos' : MENU_GRUPOS.find((g) => g.telas.includes(screen.key))?.label || 'Principal');
  const grupos = ['Principal', ...MENU_GRUPOS.map((g) => g.label), 'Direitos'];
  document.getElementById('accessPermissionsEditor').innerHTML = grupos.map((g) => {
    const itens = telas.filter((screen) => grupoDe(screen) === g);
    if (!itens.length) return '';
    return `<div class="perm-grupo"><h4>${escapeHtml(g)}</h4><div class="perm-grade">${itens.map((screen) => {
      const permission = existing.find((p) => p.screen_key === screen.key);
      const lado = screen.direito ? '<span class="cons">Direito</span>'
        : screen.editable ? `<label class="ed"><input type="checkbox" data-access-edit="${screen.key}" ${permission?.can_edit ? 'checked' : ''}> editar</label>` : '<span class="cons">Consulta</span>';
      return `<div class="perm-item ${permission?.can_view ? 'on' : ''} ${screen.direito ? 'direito' : ''}"><label class="flex min-w-0 flex-1 items-center gap-2"><input type="checkbox" data-access-view="${screen.key}" ${permission?.can_view ? 'checked' : ''} onchange="atualizarItensPermissao('accessPermissionsEditor')"><span class="nm">${escapeHtml(screen.label.replace(/ \(direito\)$/, ''))}</span></label>${lado}</div>`;
    }).join('')}</div></div>`;
  }).join('');
  atualizarItensPermissao('accessPermissionsEditor');
  document.getElementById('accessProfileModal').classList.remove('hidden');
}
function closeAccessProfileModal() { document.getElementById('accessProfileModal').classList.add('hidden'); editAccessProfileId = null; }

async function saveAccessProfile() {
  const name = document.getElementById('accessProfileName').value.trim();
  if (!name) { toast('⚠️ Informe o nome do perfil.', true); return; }
  const ehCoSave = accessProfiles.find((p) => p.id === editAccessProfileId)?.name === CO_ADMIN_NAME;
  if (!ehCoSave && name === CO_ADMIN_NAME) { toast('⚠️ O nome Co_Admin é reservado ao perfil fixo.', true); return; }
  const permissions = ACCESS_SCREEN_CATALOG.filter((screen) => !screen.coAdminOnly || ehCoSave).map((screen) => {
    const can_view = !!document.querySelector(`[data-access-view="${screen.key}"]`)?.checked;
    return { screen_key: screen.key, can_view, can_edit: can_view && !!document.querySelector(`[data-access-edit="${screen.key}"]`)?.checked };
  });
  if (!permissions.some((p) => p.can_view)) { toast('⚠️ Libere ao menos uma tela.', true); return; }
  if (!sb) { toast('⚠️ Esta configuração precisa do Supabase.', true); return; }
  let profileId = editAccessProfileId;
  // Um perfil com o mesmo nome já existe (ex.: salvamento anterior interrompido): atualiza esse perfil.
  if (!profileId) {
    const { data: existente } = await sb.from('access_profiles').select('id').eq('name', name).maybeSingle();
    if (existente?.id) profileId = existente.id;
  }
  const profileResult = profileId
    ? await sb.from('access_profiles').update({ name }).eq('id', profileId).select().single()
    : await sb.from('access_profiles').insert({ name }).select().single();
  if (profileResult.error) { toast('❌ ' + profileResult.error.message, true); return; }
  profileId = profileResult.data.id;
  const deleteResult = await sb.from('access_profile_permissions').delete().eq('access_profile_id', profileId);
  if (deleteResult.error) { toast('❌ ' + deleteResult.error.message, true); return; }
  const insertResult = await sb.from('access_profile_permissions').insert(permissions.map((p) => ({ ...p, access_profile_id: profileId })));
  if (insertResult.error) { toast('❌ ' + insertResult.error.message, true); return; }
  await loadAccessProfiles(); renderAccessProfiles(); closeAccessProfileModal(); toast('✅ Perfil administrativo salvo.');
}

function firstNameOf(text) {
  if (!text) return '';
  return text.trim().split(' ')[0];
}

function validatorFirstName(id) {
  if (!id) return '—';
  const p = profilesById[id];
  if (!p) return '—';
  return firstNameOf(p.full_name || p.email) || '—';
}

// Nome completo de quem validou/deu parecer - usado em toda tela que mostra uma
// aprovação/parecer pedagógico (Agenda, Validações), pra deixar claro e sem ambiguidade
// QUEM deu o deferimento (antes só aparecia o primeiro nome).
function validatorFullName(id) {
  if (!id) return '—';
  const p = profilesById[id];
  if (!p) return '—';
  return p.full_name || p.email || '—';
}

// ============ NAVEGAÇÃO ============
// Lateral no celular: gaveta que abre por cima do conteúdo (fechada por padrão) via a
// classe .sidebar-open (CSS escrito à mão em app.html, não Tailwind - veja o comentário
// lá) - a partir do tablet/desktop essas regras de CSS ignoram a classe e a lateral fica
// sempre visível do lado, exatamente como era antes dessa mudança.
function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('sidebar-open');
  document.getElementById('sidebarOverlay').classList.toggle('sidebar-open');
}
function closeSidebar() {
  document.getElementById('sidebar').classList.remove('sidebar-open');
  document.getElementById('sidebarOverlay').classList.remove('sidebar-open');
}


// ============ NOTIFICAÇÕES ============
async function loadNotifications() {
  if (!currentUser || !sb) { notifications = []; renderNotificationBell(); return; }
  const { data, error } = await sb.from('notifications')
    .select('*').eq('user_id', currentUser.id)
    .order('created_at', { ascending: false }).limit(30);
  notifications = error ? [] : (data || []);
  const unread = notifications.filter((n) => !n.read_at).length;
  const abriuAvisoAdministrativo = maybeShowAdministrativeAlert();
  if (!abriuAvisoAdministrativo && unreadNotificationsSeen !== null && unread > unreadNotificationsSeen) playNotificationSound();
  unreadNotificationsSeen = unread;
  renderNotificationBell();
}

function subscribeNotificationsRealtime() {
  if (!sb || !currentUser?.id || notificationRealtimeChannel) return;
  notificationRealtimeChannel = sb.channel(`bora-la-notifications-${currentUser.id}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${currentUser.id}` }, () => loadNotifications())
    .subscribe();
}

function unsubscribeNotificationsRealtime() {
  if (sb && notificationRealtimeChannel) sb.removeChannel(notificationRealtimeChannel);
  notificationRealtimeChannel = null;
}

function maybeShowAdministrativeAlert() {
  if (avisoOverlayAbertoId) return true;
  const notice = notifications.slice().reverse().find((n) => n.notification_type === 'aviso_admin' && n.show_overlay && !n.read_at && !administrativeAlertsSeenThisSession.has(n.id));
  if (!notice) return false;
  const overlay = document.getElementById('adminAlertOverlay');
  if (!overlay) return false;
  administrativeAlertsSeenThisSession.add(notice.id);
  avisoOverlayAbertoId = notice.id;
  const imp = notice.priority === 'importante';
  const badge = document.getElementById('adminAlertOverlayPriority');
  badge.textContent = imp ? 'AVISO IMPORTANTE' : 'AVISO ADMINISTRATIVO';
  badge.className = `inline-flex rounded-full px-3 py-1 text-[11px] font-extrabold tracking-wide ${imp ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'}`;
  document.getElementById('adminAlertOverlayTitle').textContent = notice.title || 'Aviso administrativo';
  document.getElementById('adminAlertOverlayMessage').textContent = notice.message || '';
  const quando = notice.created_at ? new Date(notice.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
  document.getElementById('adminAlertOverlayMeta').textContent = `Enviado por SEMED - Setor de Transporte${quando ? ' · ' + quando : ''}.`;
  overlay.classList.remove('hidden');
  playNotificationSound();
  return true;
}

// "Entendi": marca o aviso como lido e mostra o próximo, se houver.
async function closeAdministrativeAlert() {
  const id = avisoOverlayAbertoId;
  avisoOverlayAbertoId = null;
  document.getElementById('adminAlertOverlay')?.classList.add('hidden');
  if (id) await markNotificationRead(id);
  maybeShowAdministrativeAlert();
}

async function loadValidationConfig() {
  if (!sb) return;
  const [setores, publicos, vinculos] = await Promise.all([
    sb.from('validation_sectors').select('*').order('name'),
    sb.from('validation_targets').select('*').order('name'),
    sb.from('validator_sector_assignments').select('*'),
  ]);
  if (!setores.error) validationSectors = setores.data || [];
  if (!publicos.error) validationTargets = publicos.data || [];
  if (!vinculos.error) validatorSectorAssignments = vinculos.data || [];
}

async function openValidadoresScreen() {
  if (!(currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canViewScreen('validadores')))) return;
  await Promise.all([loadValidationConfig(), loadAllProfiles()]);
  renderValidadores();
}

function renderValidadores() {
  const setorSelect = document.getElementById('novoPublicoSetor');
  if (!setorSelect) return;
  setorSelect.innerHTML = '<option value="">— setor responsável —</option>' + validationSectors.filter((s) => s.active !== false).map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
  document.getElementById('listaSetoresValidacao').innerHTML = validationSectors.length ? validationSectors.map((s) => `<div class="rounded-lg bg-slate-50 px-3 py-2 text-sm"><div class="flex items-center justify-between"><span class="font-semibold">${escapeHtml(s.name)}</span><span class="flex gap-2"><button onclick="editarSetorValidacao('${s.id}')" class="text-xs text-blue-600">Editar</button><button onclick="arquivarSetorValidacao('${s.id}')" class="text-xs text-red-600">Remover</button></span></div><div class="mt-1.5 flex gap-2"><input id="emailSetor-${s.id}" type="text" value="${escapeHtml(s.email || '')}" placeholder="E-mail do setor (vírgula para mais de um)" class="min-w-0 flex-1 rounded border bg-white px-2 py-1 text-xs"><button onclick="salvarEmailSetorValidacao('${s.id}')" class="rounded bg-emerald-600 px-2 py-1 text-xs font-bold text-white">Salvar</button></div>${s.email ? '' : '<div class="mt-1 text-[11px] text-amber-700">Sem e-mail: o setor recebe só o aviso no sino.</div>'}</div>`).join('') : '<p class="text-sm text-slate-500">Execute a migration 017 para cadastrar setores.</p>';
  document.getElementById('listaPublicosValidacao').innerHTML = validationTargets.length ? validationTargets.map((t) => { const setor = validationSectors.find((s) => s.id === t.default_sector_id); return `<div class="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2 text-sm"><div><strong>${escapeHtml(t.name)}</strong><div class="text-xs text-slate-500">Validação inicial: ${escapeHtml(setor?.name || 'não definida')}</div></div><button onclick="editarPublicoValidacao('${t.id}')" class="text-xs text-blue-600">Editar</button></div>`; }).join('') : '<p class="text-sm text-slate-500">Nenhum público-alvo cadastrado.</p>';
  const validadores = allProfiles.filter((p) => p.role === 'pedagogia' && p.active !== false);
  document.getElementById('listaValidadores').innerHTML = validadores.length ? validadores.map((p) => {
    const permitidos = new Set(validatorSectorAssignments.filter((v) => v.profile_id === p.id).map((v) => v.sector_id));
    const podeReg = !!p.pode_registrar_solicitacao;
    return `<div class="border rounded-xl p-4"><strong>${escapeHtml(p.full_name || p.email)}</strong><div class="mt-2 space-y-1">${validationSectors.filter((s) => s.active !== false).map((s) => `<label class="flex gap-2 text-sm"><input type="checkbox" ${permitidos.has(s.id) ? 'checked' : ''} onchange="alterarSetoresValidador('${p.id}')" value="${s.id}" data-validator="${p.id}"> ${escapeHtml(s.name)}</label>`).join('')}</div><label class="mt-3 flex items-start gap-2 border-t border-dashed pt-3 text-sm"><input type="checkbox" ${podeReg ? 'checked' : ''} onchange="alterarPermissaoSolicitacao('${p.id}', this.checked)" class="mt-0.5 h-4 w-4 accent-emerald-600"><span><b class="${podeReg ? 'text-emerald-700' : 'text-slate-600'}">Pode registrar solicitações</b><small class="block text-xs text-slate-500">${podeReg ? 'Vê o menu "Nova solicitação" e registra para qualquer unidade.' : 'Só analisa propostas; o menu "Nova solicitação" não aparece.'}${pedagogiaSolicitacaoGeral() ? ' · Hoje liberado para toda a Pedagogia em Perfis de acesso.' : ''}</small></span></label></div>`;
  }).join('') : '<p class="text-sm text-slate-500">Crie um usuário com perfil Pedagogia para vinculá-lo como validador.</p>';
}

async function salvarEmailSetorValidacao(id) {
  const valor = (document.getElementById(`emailSetor-${id}`)?.value || '').trim();
  const lista = valor.split(/[;,\n]+/).map((e) => e.trim()).filter(Boolean);
  if (lista.some((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) { toast('⚠️ Confira os e-mails (separe por vírgula).', true); return; }
  if (!sb) { const s0 = validationSectors.find((x) => x.id === id); if (s0) s0.email = lista.join(', ') || null; renderValidadores(); toast('✅ E-mail do setor salvo (modo demo).'); return; }
  const { error } = await sb.from('validation_sectors').update({ email: lista.join(', ') || null }).eq('id', id);
  if (error) { toast('❌ ' + error.message + (/email/i.test(error.message) ? ' (execute a migration 055)' : ''), true); return; }
  await loadValidationConfig(); renderValidadores(); toast('✅ E-mail do setor salvo.');
}
async function alterarPermissaoSolicitacao(profileId, valor) {
  if (!sb) { const p0 = allProfiles.find((x) => x.id === profileId); if (p0) p0.pode_registrar_solicitacao = !!valor; renderValidadores(); return; }
  const { error } = await sb.rpc('definir_permissao_solicitacao', { p_profile: profileId, p_valor: !!valor });
  if (error) { toast('❌ ' + error.message + (/function|definir_permissao/i.test(error.message) ? ' (execute a migration 055)' : ''), true); await loadAllProfiles(); renderValidadores(); return; }
  await loadAllProfiles(); renderValidadores();
  toast(valor ? '✅ Validador liberado para registrar solicitações.' : '✅ Permissão de registro retirada.');
}
async function criarSetorValidacao() {
  const input = document.getElementById('novoSetorValidacao'); const name = input.value.trim();
  if (!name) { toast('⚠️ Informe o nome do setor.', true); return; }
  const { error } = await sb.from('validation_sectors').insert({ name });
  if (error) { toast('❌ ' + error.message, true); return; }
  input.value = ''; await loadValidationConfig(); renderValidadores();
}
async function arquivarSetorValidacao(id) {
  if (!window.confirm('Remover este setor do cadastro? Os históricos não serão apagados.')) return;
  const { error } = await sb.from('validation_sectors').update({ active:false }).eq('id', id);
  if (error) { toast('❌ ' + error.message, true); return; }
  await loadValidationConfig(); renderValidadores();
}
async function editarSetorValidacao(id) {
  const setor = validationSectors.find((s) => s.id === id); if (!setor) return;
  const name = window.prompt('Nome do setor pedagógico:', setor.name); if (name === null) return;
  if (!name.trim()) { toast('⚠️ Informe um nome.', true); return; }
  const { error } = await sb.from('validation_sectors').update({ name: name.trim() }).eq('id', id);
  if (error) { toast('❌ ' + error.message, true); return; }
  await loadValidationConfig(); renderValidadores(); toast('✅ Setor atualizado.');
}
async function criarPublicoValidacao() {
  const name = document.getElementById('novoPublicoValidacao').value.trim(); const default_sector_id = document.getElementById('novoPublicoSetor').value;
  if (!name || !default_sector_id) { toast('⚠️ Informe o público e o setor responsável.', true); return; }
  const { error } = await sb.from('validation_targets').insert({ name, default_sector_id });
  if (error) { toast('❌ ' + error.message, true); return; }
  document.getElementById('novoPublicoValidacao').value = ''; await loadValidationConfig(); renderValidadores();
}
async function editarPublicoValidacao(id) {
  const target = validationTargets.find((t) => t.id === id); if (!target) return;
  const name = window.prompt('Nome do público-alvo:', target.name); if (name === null) return;
  if (!name.trim()) { toast('⚠️ Informe um nome.', true); return; }
  const setores = validationSectors.filter((s) => s.active !== false).map((s) => `${s.id}: ${s.name}`).join('\n');
  const sectorId = window.prompt(`Informe o ID do setor responsável:\n${setores}`, target.default_sector_id || ''); if (sectorId === null) return;
  if (!validationSectors.some((s) => s.id === sectorId)) { toast('⚠️ Setor inválido.', true); return; }
  const { error } = await sb.from('validation_targets').update({ name: name.trim(), default_sector_id: sectorId }).eq('id', id);
  if (error) { toast('❌ ' + error.message, true); return; }
  await loadValidationConfig(); renderValidadores(); toast('✅ Público-alvo atualizado.');
}
async function alterarSetoresValidador(profileId) {
  const ids = Array.from(document.querySelectorAll(`[data-validator="${profileId}"]:checked`)).map((x) => x.value);
  const { error: delError } = await sb.from('validator_sector_assignments').delete().eq('profile_id', profileId);
  if (delError) { toast('❌ ' + delError.message, true); return; }
  if (ids.length) { const { error } = await sb.from('validator_sector_assignments').insert(ids.map((sector_id) => ({ profile_id:profileId, sector_id }))); if (error) { toast('❌ ' + error.message, true); return; } }
  await loadValidationConfig(); renderValidadores(); toast('✅ Prerrogativas do validador atualizadas.');
}
function playNotificationSound() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const now = context.currentTime;
    [[784, 0], [1046, .2]].forEach(([frequency, offset]) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine'; oscillator.frequency.setValueAtTime(frequency, now + offset);
      gain.gain.setValueAtTime(.001, now + offset);
      gain.gain.exponentialRampToValueAtTime(.13, now + offset + .018);
      gain.gain.exponentialRampToValueAtTime(.001, now + offset + .17);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(now + offset); oscillator.stop(now + offset + .19);
    });
    window.setTimeout(() => context.close().catch(() => {}), 700);
  } catch (_) { /* áudio pode ser bloqueado até a primeira interação do usuário */ }
}
function renderNotificationBell() {
  const btn = document.getElementById('notificationBell');
  const panel = document.getElementById('notificationPanel');
  const badge = document.getElementById('notificationCount');
  const list = document.getElementById('notificationList');
  if (!btn || !badge || !list) return;
  const unread = notifications.filter(n => !n.read_at).length;
  badge.textContent = unread > 99 ? '99+' : String(unread);
  badge.classList.toggle('hidden', unread === 0);
  const driverBottomBadge = document.getElementById('driverBottomNotificationCount');
  if (driverBottomBadge) {
    driverBottomBadge.textContent = unread > 99 ? '99+' : String(unread);
    driverBottomBadge.classList.toggle('hidden', unread === 0);
  }
  list.innerHTML = notifications.length ? notifications.map(n => {
    const trip = n.excursion_id ? agenda.find((a) => a.id === n.excursion_id) : null;
    const viagemInfo = trip
      ? `<div class="mt-2 rounded-md bg-blue-50 px-2 py-1.5 text-xs font-semibold text-blue-800">🚌 Viagem: ${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : 'data não informada'} · ${hhmm(trip.departure_time) || '--:--'} às ${hhmm(trip.return_time) || '--:--'}</div>`
      : '';
    return `
    <button onclick="markNotificationRead('${n.id}')" class="w-full text-left px-3 py-3 border-b hover:bg-slate-50 ${n.read_at ? 'opacity-60' : 'bg-emerald-50/40'}">
      <div class="text-sm font-medium text-slate-800">${escapeHtml(n.title || 'Notificação')}</div>
      <div class="text-xs text-slate-600 mt-1">${escapeHtml(n.message || '')}</div>
      ${viagemInfo}
      <div class="text-[11px] text-slate-400 mt-1">${n.created_at ? new Date(n.created_at).toLocaleString('pt-BR') : ''}</div>
    </button>`;
  }).join('') : '<div class="p-5 text-sm text-slate-500 text-center">Nenhuma notificação.</div>';
}
function toggleNotificationPanel() {
  const panel = document.getElementById('notificationPanel');
  if (!panel) return;
  panel.classList.toggle('hidden');
  if (!panel.classList.contains('hidden')) renderNotificationBell();
}
async function markNotificationRead(id) {
  if (sb && currentUser) await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id).eq('user_id', currentUser.id);
  const n = notifications.find(x => x.id === id);
  if (n) n.read_at = new Date().toISOString();
  renderNotificationBell();
}
async function markAllNotificationsRead() {
  if (sb && currentUser) await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', currentUser.id).is('read_at', null);
  notifications.forEach(n => { if (!n.read_at) n.read_at = new Date().toISOString(); });
  renderNotificationBell();
}
async function createNotification(userId, title, message, excursionId = null) {
  if (!sb || !userId) return false;
  const { error } = await sb.from('notifications').insert([{ user_id: userId, title, message, excursion_id: excursionId }]);
  return !error;
}
// Avisos entre perfis: a função notificar_grupo (migration_044) define os destinatários
// no banco, pois Escola/Pedagogia/Cooperativa não podem gravar avisos para terceiros.
// Sem a migration, cai no caminho antigo (que funciona para o Admin).
async function notificarGrupo(grupo, excursionId, title, message, alvoId = null) {
  if (!sb) return false;
  const { error } = await sb.rpc('notificar_grupo', { p_grupo: grupo, p_excursion_id: excursionId || null, p_titulo: title, p_mensagem: message, p_alvo: alvoId });
  if (error) { console.warn('Aviso não enviado (' + grupo + '):', error.message); return false; }
  return true;
}
async function notifyAdmins(title, message, excursionId = null) {
  if (!sb) return;
  if (await notificarGrupo('admins', excursionId, title, message)) return;
  const data = await idsDePerfisAtivos('admin');
  // Avisos em paralelo (antes era um por vez, o que atrasava o fim do envio).
  await Promise.all((data || []).map((p) => createNotification(p.id, title, message, excursionId)));
}

// PEDIDO DO USUÁRIO ("coloque botão de pane mecânica - usar a mesma
// definição da ferramenta que usa o markcarro"): mesma regra de disparo do
// reportarPaneMecanicaGeral() do MarkCarro (pages/painel-dia.js) - ao
// clicar agora, avisa os solicitantes das viagens de HOJE deste motorista
// cuja ida OU volta seja a partir de agora + 1 minuto, e manda 1 aviso
// consolidado pra gestão (admins). Uma única notificação por viagem
// afetada (não uma por ida e outra por volta).
async function reportarPaneMecanicaBoraLa() {
  if (currentUser?.role !== 'motorista') return;
  if (!confirm('Confirma o registro de pane mecânica? A gestão e os solicitantes das viagens de hoje ainda não realizadas serão avisados agora.')) return;

  const nomeMotorista = currentUser?.user_metadata?.full_name || currentUser?.full_name || currentUser?.email || 'Motorista';
  const agora = new Date();
  const limiar = new Date(agora.getTime() + 60000); // T + 1 minuto
  const hojeStr = fmtDate(new Date());

  try {
    const hojeViagens = getVisibleAgenda().filter((a) => a.trip_date === hojeStr && viagemConfirmadaParaMotorista(a));
    const afetadas = hojeViagens.filter((a) => {
      const saida = a.departure_time ? new Date(`${hojeStr}T${a.departure_time.substring(0, 5)}:00`) : null;
      const volta = a.return_time ? new Date(`${hojeStr}T${a.return_time.substring(0, 5)}:00`) : null;
      return (saida && saida >= limiar) || (volta && volta >= limiar);
    });

    await Promise.all(afetadas.map((a) => {
      const uid = requesterUserId(a);
      if (!uid) return Promise.resolve();
      return createNotification(
        uid,
        'Pane mecânica',
        `Sua viagem das ${horaComH(a.departure_time)} pode atrasar: pane mecânica reportada pelo motorista.`,
        a.id
      ).catch((e) => console.warn('Erro ao notificar solicitante afetado:', e));
    }));

    await notifyAdmins(
      'Pane mecânica reportada',
      `Pane mecânica reportada por ${nomeMotorista}.` + (afetadas.length ? ` ${afetadas.length} viagem(ns) de hoje a partir de agora foram avisadas.` : ' Nenhuma viagem a partir de agora pra avisar hoje.')
    );
    toast('✅ Pane registrada. Solicitante(s) e gestão foram avisados.');
  } catch (e) {
    console.error('Erro ao reportar pane mecânica:', e);
    toast('⚠️ Não foi possível registrar a pane agora. Tente de novo.', true);
  }
}
function requesterUserId(trip) {
  if (trip?.school_id) {
    const p = allProfiles.find(x => x.role === 'escola' && x.school_id === trip.school_id && x.active !== false);
    if (p) return p.id;
  }
  return null;
}
async function notifyRequester(trip, title, message) {
  // Aviso para o solicitante da viagem (quem criou a solicitação).
  if (trip?.id && await notificarGrupo('solicitante', trip.id, title, message)) return;
  const criador = allProfiles.find((x) => x.id === trip?.created_by && x.role === 'escola' && x.active !== false);
  const uid = criador ? criador.id : requesterUserId(trip);
  if (uid) await createNotification(uid, title, message, trip.id);
}
async function notifyValidadoresSetor(trip, title, message, setorId = null) {
  if (!trip?.id) return;
  if (await notificarGrupo('validadores', trip.id, title, message, setorId)) return;
  await notifyPedagogia(title, message, trip.id);
}
async function notifyRequesterEmail(trip, subject, text, html = '') {
  const to = (trip?.requester_email || '').trim();
  if (!to) return false;
  const ok = await tentarEnviarEmailAutomatico(to, subject, text, appSettings.email_copia_setor || appSettings.remetente_email || '', html);
  registrarEmailUnidade(trip.school_id, subject, text, to, ok);
  return ok;
}
function buildRequesterPassengerEmail(trip, link = '') {
  const data = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const origem = `${originName(trip) || '-'}${originAddress(trip) ? ' - ' + originAddress(trip) : ''}${originCity(trip) ? ' - ' + originCity(trip) : ''}`;
  const destino = `${trip.destination || '-'}${trip.destination_address ? ' - ' + trip.destination_address : ''}${trip.city ? ' - ' + trip.city : ''}`;
  return `${saudacaoEmailBrasilia()}

A viagem abaixo está aprovada e já possui motorista/veículo atribuído.

Origem: ${origem}
Destino: ${destino}
Data: ${data}
Saída: ${hhmm(trip.departure_time)} - Retorno: ${hhmm(trip.return_time)}

Agora é necessário informar os passageiros desta viagem, com nome completo e número do documento.

${link ? 'Acesse o cadastro de passageiros pelo link abaixo:\n' + link + '\n' : 'Para isso, entre no sistema Bora Lá e acesse o menu Validações ou Agenda.'}

Após o envio, nossa equipe fará a conferência. Mas não demore: o prazo é de 48 horas antes do horário de saída da viagem.

Bora Lá - Excursões / Semed Nova Lima`;
}
// Versão HTML (com cabeçalho e logo) do mesmo e-mail de preenchimento de passageiros.
function buildRequesterPassengerEmailHtml(trip, link = '') {
  const data = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const origem = `${originName(trip) || '-'}${originAddress(trip) ? ' - ' + originAddress(trip) : ''}${originCity(trip) ? ' - ' + originCity(trip) : ''}`;
  const destino = `${trip.destination || '-'}${trip.destination_address ? ' - ' + trip.destination_address : ''}${trip.city ? ' - ' + trip.city : ''}`;
  const p = (t) => `<p style="margin:0 0 12px">${t}</p>`;
  const acesso = link
    ? p(`Acesse o cadastro de passageiros pelo link abaixo:<br><a href="${escapeHtml(link)}">${escapeHtml(link)}</a>`)
    : p('Para isso, entre no sistema Bora Lá e acesse o menu Validações ou Agenda.');
  return `<div style="max-width:720px;font-family:Arial,sans-serif;color:#0f172a;line-height:1.5;font-size:14px"><table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse"><tr><td style="width:46px;padding:0 10px 8px 0;vertical-align:middle"><img src="${escapeHtml(notificacaoViagensFaviconUrl())}" width="42" height="42" alt="Bora Lá" style="display:block;width:42px;height:42px;border:0"></td><td style="padding:0 0 8px;vertical-align:middle"><div style="font-size:18px;font-weight:700">Bora Lá | Listagem de passageiros</div><div style="font-size:11px;color:#475569">SEMED Nova Lima</div></td></tr></table><div style="height:3px;background:#16a34a;margin:3px 0 16px"></div>`
    + p(saudacaoEmailBrasilia())
    + p('A viagem abaixo está aprovada e já possui motorista/veículo atribuído.')
    + p(`<strong>Origem:</strong> ${escapeHtml(origem)}<br><strong>Destino:</strong> ${escapeHtml(destino)}<br><strong>Data:</strong> ${escapeHtml(data)}<br><strong>Saída:</strong> ${escapeHtml(hhmm(trip.departure_time))} - <strong>Retorno:</strong> ${escapeHtml(hhmm(trip.return_time))}`)
    + p('Agora é necessário informar os passageiros desta viagem, com nome completo e número do documento.')
    + acesso
    + p('Após o envio, nossa equipe fará a conferência. Mas não demore: o prazo é de 48 horas antes do horário de saída da viagem.')
    + '<p style="margin:18px 0 0">Bora Lá - Excursões / Semed Nova Lima</p></div>';
}
function buildRequesterRejectedEmail(trip) {
  const motivo = trip.listagem_parecer_comentario || 'Verifique a listagem e corrija os dados solicitados.';
  return `${saudacaoEmailBrasilia()}

A listagem de passageiros da viagem de ${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'} para ${trip.destination || '-'} foi devolvida para correção.

Motivo:
${motivo}

Corrija a listagem e envie novamente pelo menu Validações.

${appSettings.remetente_nome || 'Bora Lá - Excursões'}`;
}
function buildRequesterRejectedEmailHtml(trip) {
  const data = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const motivo = escapeHtml(trip.listagem_parecer_comentario || 'Verifique a listagem e corrija os dados solicitados.');
  return `<div style="max-width:720px;font-family:Arial,sans-serif;color:#0f172a;line-height:1.5;font-size:14px"><table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse"><tr><td style="width:46px;padding:0 10px 8px 0;vertical-align:middle"><img src="${escapeHtml(notificacaoViagensFaviconUrl())}" width="42" height="42" alt="Bora Lá" style="display:block;width:42px;height:42px;border:0"></td><td style="padding:0 0 8px;vertical-align:middle"><div style="font-size:18px;font-weight:700">Bora Lá | Correção de listagem</div><div style="font-size:11px;color:#475569">SEMED Nova Lima</div></td></tr></table><div style="height:2px;background:#16a34a;margin:3px 0 16px"></div><p>${saudacaoEmailBrasilia()}</p><p>A listagem de passageiros da viagem de <strong>${escapeHtml(data)}</strong> para <strong>${escapeHtml(trip.destination || '-')}</strong> foi devolvida para correção.</p><p style="border-left:4px solid #f59e0b;background:#fffbeb;color:#78350f;margin:16px 0;padding:11px 13px"><strong>Motivo:</strong><br>${escapeHtml(motivo)}</p><p>Corrija a listagem e envie novamente pelo menu Validações.</p><p style="margin-top:18px">Bora Lá - Excursões / Semed Nova Lima</p></div>`;
}

function showScreen(name, el) {
  closeSidebar(); // no celular, navegar pra uma tela nova fecha a gaveta (sem efeito no desktop)
  if (currentUser && !canViewScreen(name)) {
    name = defaultScreenForCurrentUser();
  }
  // O navegador mantém inputs de arquivo em memória. Ao abandonar o wizard,
  // remove a seleção para que ela nunca seja reaproveitada em outra solicitação.
  const leavingSolicitacao = document.getElementById('screen-solicitacao')?.classList.contains('active-screen') && name !== 'solicitacao';
  if (leavingSolicitacao) clearWizardProposalInput();

  document.querySelectorAll('[id^="screen-"]').forEach((sec) => {
    sec.classList.add('hidden-screen');
    sec.classList.remove('active-screen');
  });
  const target = document.getElementById('screen-' + name);
  if (target) {
    target.classList.remove('hidden-screen');
    target.classList.add('active-screen');
  }

  document.querySelectorAll('.sidebar-link, .top-nav-link').forEach((l) => l.classList.remove('active'));
  const link = el || document.querySelector('.sidebar-link[data-screen="' + name + '"]');
  if (link) link.classList.add('active');
  document.querySelectorAll('.top-nav-link[data-screen="' + name + '"]').forEach((l) => l.classList.add('active'));
  document.querySelectorAll('.driver-bottom-link[data-driver-screen]').forEach((l) => {
    l.classList.toggle('active', l.dataset.driverScreen === name);
  });

  const isMotoristaAgenda = name === 'agenda' && currentUser && currentUser.role === 'motorista';
  const titles = {
    dashboard: ['Dashboard', 'Visão geral do sistema'],
    pendencias: ['Pendências', 'Solicitações que aguardam acompanhamento'],
    agenda: isMotoristaAgenda
      ? ['Agendas de Hoje', `Suas viagens de hoje, por horário de saída`]
      : ['Agenda Mestra', 'Todas as viagens ordenadas por data/hora'],
    agendadata: ['Próximas viagens', 'Sua semana inteira ou os próximos dias, agrupados por dia'],
    agendageral: ['Agenda Geral', 'Viagens confirmadas e escaladas, de todos os motoristas'],
    solicitacao: ['Nova Solicitação', 'Wizard de cadastro de excursão'],
    validacoes: ['Validações', 'Projeto pedagógico e parecer da Pedagogia'],
    km: ['KM Rodado', 'Registre o odômetro do início e do fim do dia'],
    unidades: ['Unidades', 'Escolas e entidades cadastradas'],
    veiculos: ['Veículos', 'Frota disponível'],
    motoristas: ['Motoristas', 'Cadastro de motoristas e cooperativas'],
    cooperativas: ['Cooperativas', 'E-mail de cada cooperativa e assinatura do setor'],
    meusdados: ['Meus dados', 'Seu cadastro, sua ciência do aviso e seus pedidos sobre dados pessoais'],
    privacidade: ['Privacidade (LGPD)', 'Encarregado, prazos de guarda, exclusões e ciência dos usuários'],
    usuarios: ['Usuários', 'Perfil, unidade e motorista vinculado de cada login'],
    avisos: ['Avisos administrativos', 'Envie comunicados para usuários e perfis do sistema'],
    emails: ['E-mails', 'Registro dos e-mails enviados pelo sistema'],
    perfisacesso: ['Perfis de acesso', 'Telas e permissões dos perfis administrativos'],
    validadores: ['Validadores', 'Público-alvo, setor responsável e prerrogativas pedagógicas'],
    ajuda: ['Ajuda', 'Perguntas do FAQ, dicas ⓘ e dúvidas dos operadores'],
    relatorios: ['Escala', 'Viagens confirmadas e com motorista atribuído'],
    pendenciascoop: ['Pendências da cooperativa', 'ATF e transporte PCD aguardando confirmação'],
    solicitacoescoop: ['Solicitações da cooperativa', 'Viagens confirmadas atribuídas à cooperativa'],
    atfpcdcoop: ['Gestão de ATF e transporte PCD', 'Pedidos de ATF e PCD da cooperativa: pendentes, emitidos e recusados'],
    financeiro: ['Pendências financeiras', 'Solicitações de aporte vinculadas às excursões'],
    agendacombinada: ['Agenda Combinada', 'Bora Lá + MarkCarro - vans já ocupadas nos dois sistemas'],
    carrosolicitacoes: ['Solicitações - carros/ Semed', ''],
    carronova: ['Nova Solicitação - carros/ Semed', ''],
  };
  const titulo = name === 'km' && (currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canViewScreen('km')))
    ? ['KM dos Motoristas', 'Registros, filtros e relatórios por motorista e cooperativa']
    : titles[name];
  document.getElementById('pageTitle').textContent = titulo?.[0] || '';
  document.getElementById('pageSubtitle').textContent = titulo?.[1] || '';
  document.body.classList.toggle('titulo-inline', ['admin', 'escola', 'pedagogia', 'operacional', 'agente_externo'].includes(currentUser?.role));
  // Favicon no topo, junto ao título (exceto Motorista): do MarkCarro nas abas do MarkCarro, do Bora Lá nas demais.
  const telaMarkCarro = ['carrosolicitacoes', 'carronova'].includes(name);
  const comFavicon = !!currentUser && currentUser.role !== 'motorista';
  // Redesenho: todas as telas (exceto Motorista) com o ícone do app do motorista.
  document.getElementById('escolaPageFavicon')?.classList.toggle('hidden', !comFavicon);
  document.getElementById('markcarroPageFavicon')?.classList.add('hidden');
  void telaMarkCarro;

  // Ao trocar de tela, sempre atualiza os dados vindos do Supabase antes de redesenhar.
  // O desenho imediato evita tela vazia; o redesenho após o carregamento garante dados atuais.
  refreshDadosDaTela(name);

  if (name === 'dashboard') renderDashboard();
  if (name === 'pendencias') renderPendencias();
  if (name === 'agenda') renderAgenda();
  if (name === 'agendadata') renderAgendaPorData();
  if (name === 'agendageral') renderAgendaGeralMotorista();
  if (name === 'solicitacao') openSolicitacaoScreen();
  if (name === 'validacoes') openValidacoesScreen();
  if (name === 'km') openKmScreen();
  if (name === 'unidades') { renderUnidades(); aplicarSomenteConsulta('screen-unidades', 'unidades'); }
  if (name === 'veiculos') renderVeiculos();
  if (name === 'motoristas') renderMotoristas();
  if (name === 'cooperativas') { renderCooperativas(); fillSettingsForm(); }
  if (name === 'privacidade') openPrivacidadeScreen();
  if (name === 'meusdados') openMeusDadosScreen();
  if (name === 'usuarios') openUsuariosScreen();
  if (name === 'avisos') openAvisosScreen();
  if (name === 'emails') openEmailsScreen();
  if (name === 'perfisacesso') { Promise.all([loadAccessProfiles(), loadRoleScreenPermissions()]).then(renderAccessProfiles); }
  if (name === 'validadores') openValidadoresScreen().then(() => aplicarSomenteConsulta('screen-validadores', 'validadores'));
  if (name === 'ajuda') openAjudaAdmin();
  if (name === 'relatorios') populateRelatorioFilters();
  if (name === 'relatorios') { document.getElementById('btnNotificarViagens')?.classList.toggle('hidden', ['agente_externo', 'escola', 'motorista', 'pedagogia'].includes(currentUser?.role)); renderRelatorioPreview(); }
  if (name === 'pendenciascoop') renderPendenciasCoop();
  if (name === 'solicitacoescoop') renderSolicitacoesCoop();
  if (name === 'atfpcdcoop') renderAtfPcdCoop();
  if (name === 'financeiro') renderFinanceRequests();
  if (name === 'agendacombinada') renderAgendaCombinadaAdmin();
  if (name === 'carrosolicitacoes') openCarroSolicitacoes();
  if (name === 'carronova') openCarroNova();
  safeIcons();
  agendarAjusteListasTravadas();
  fecharGruposMenu();
  atualizarGruposMenu();
  navCadastros(name);
}

// Telas com listagem (desktop): título, menu e filtros parados; só a lista rola.
// No celular e no perfil Motorista, nada muda (lá só a barra de menus fica no topo).
function ajustarListasTravadas() {
  const desktop = window.innerWidth >= 768 && !document.body.classList.contains('driver-mobile');
  document.querySelectorAll('.lista-travada').forEach((el) => {
    if (!desktop || !el.offsetParent) { el.style.maxHeight = ''; return; }
    const topoNaPagina = el.getBoundingClientRect().top + window.scrollY;
    el.style.maxHeight = Math.max(260, window.innerHeight - topoNaPagina - 20) + 'px';
  });
}
function agendarAjusteListasTravadas() {
  [0, 400, 1200].forEach((ms) => setTimeout(ajustarListasTravadas, ms));
}
window.addEventListener('resize', ajustarListasTravadas);
async function notifyPedagogia(title, message, excursionId = null) {
  if (!sb) return;
  const data = await idsDePerfisAtivos('pedagogia');
  for (const p of (data || [])) await createNotification(p.id, title, message, excursionId);
}

async function refreshDadosDaTela(name) {
  if (!sb || !currentUser) return;
  try {
    await Promise.all([
      loadSchools(), loadAgenda(), loadProfiles(), loadVehicles(), loadDrivers(), loadKmLogs(), loadCooperativas(), loadNotifications()
    ]);
    if (name === 'usuarios' || name === 'avisos') await loadAllProfiles();
    if (name === 'perfisacesso') await loadRoleScreenPermissions();
    if (name === 'validacoes') {
      if (currentUser.role === 'escola') { await loadValidationConfig(); populateValidacaoDestinoEscolaFilter(); populatePublicoAlvoFilter('validacaoFiltroPublicoEscola', 'Todos os públicos'); renderValidacoesEscola(); }
      else { await loadValidationConfig(); populateValidacaoOrigemFilter(); populatePublicoAlvoFilter('validacaoFiltroPublico', 'Todos os públicos'); renderValidacoesPedagogia(); }
    }
    if (name === 'agenda') { populateAgendaUnidadeFilter(); renderAgenda(); }
    if (name === 'dashboard') renderDashboard();
    if (name === 'pendencias') { await loadValidationConfig(); renderPendencias(); }
    if (name === 'agendadata') renderAgendaPorData();
    if (name === 'agendageral') renderAgendaGeralMotorista();
    if (name === 'solicitacao') openSolicitacaoScreen();
    if (name === 'km') openKmScreen();
    if (name === 'unidades') { renderUnidades(); aplicarSomenteConsulta('screen-unidades', 'unidades'); }
    if (name === 'veiculos') renderVeiculos();
    if (name === 'motoristas') renderMotoristas();
    if (name === 'cooperativas') { renderCooperativas(); fillSettingsForm(); }
    if (name === 'usuarios') openUsuariosScreen();
    if (name === 'avisos') openAvisosScreen();
    if (name === 'emails') openEmailsScreen();
    if (name === 'validadores') openValidadoresScreen().then(() => aplicarSomenteConsulta('screen-validadores', 'validadores'));
    if (name === 'ajuda') openAjudaAdmin();
    if (name === 'relatorios') populateRelatorioFilters();
    if (name === 'relatorios') { document.getElementById('btnNotificarViagens')?.classList.toggle('hidden', ['agente_externo', 'escola', 'motorista', 'pedagogia'].includes(currentUser?.role)); renderRelatorioPreview(); }
    if (name === 'pendenciascoop') renderPendenciasCoop();
    if (name === 'solicitacoescoop') renderSolicitacoesCoop();
    if (name === 'atfpcdcoop') renderAtfPcdCoop();
    if (name === 'financeiro') renderFinanceRequests();
  if (name === 'agendacombinada') renderAgendaCombinadaAdmin();
  } catch (err) { console.warn('Atualização ao trocar de tela falhou:', err); }
}

// ============ CARGA DE DADOS ============
async function loadSchools() {
  if (sb) {
    const { data } = await sb.from('schools').select('*').order('name');
    schools = data || [];
  }
}

async function loadVehicles() {
  if (sb) {
    const { data } = await sb.from('vehicles').select('*').order('plate');
    vehicles = data || [];
  }
}

async function loadDrivers() {
  if (sb) {
    // CNH, vencimento e telefone só chegam para Admin/Co_Admin (e, pela RLS, para a
    // cooperativa dos próprios motoristas e o motorista/colegas). Os demais recebem só o nome.
    const completo = ['admin', 'operacional'].includes(currentUser?.role);
    const [{ data }, nomes] = await Promise.all([
      sb.from('drivers').select('*').order('name'),
      completo ? Promise.resolve(null) : sb.rpc('motoristas_nomes')
    ]);
    if (completo || !nomes || nomes.error || !Array.isArray(nomes.data)) { drivers = data || []; return; }
    const porId = new Map((data || []).map((d) => [d.id, d]));
    drivers = nomes.data.map((n) => porId.get(n.id) || n);
  }
}

async function loadCooperativas() {
  if (sb) {
    const { data } = await sb.from('cooperativas').select('*').order('name');
    cooperativas = data || [];
  }
}

async function loadAppSettings() {
  if (sb) {
    const { data } = await sb.from('app_settings').select('*');
    const map = {};
    (data || []).forEach((r) => { map[r.key] = r.value; });
    appSettingsMapa = map;
    appSettings = { remetente_nome: map.remetente_nome || 'Bora Lá - Excursões / Semed Nova Lima', remetente_email: map.remetente_email || '', email_copia_setor: map.email_copia_setor || map.remetente_email || '', drive_upload_url: map.drive_upload_url || '', escala_emails: map.escala_emails || '' };
  }
}

function getDriveUploadUrl() { return (appSettings.drive_upload_url || '').trim(); }

// C12: o Supabase devolve no máximo 1000 linhas por consulta; lê em páginas.
async function selecionarTodos(montarConsulta, tamanho = 1000) {
  let todos = [];
  for (let de = 0; ; de += tamanho) {
    const { data, error } = await montarConsulta().range(de, de + tamanho - 1);
    if (error) return { data: todos.length ? todos : null, error };
    todos = todos.concat(data || []);
    if (!data || data.length < tamanho) break;
  }
  return { data: todos, error: null };
}

async function buscarAgenda() {
  const { data, error } = await selecionarTodos(() => sb.from('excursions').select('*').order('trip_date', { ascending: true }).order('id', { ascending: true }));
  if (error) throw error;
  const lista = data || [];
  await loadExcursionDriversInto(lista);
  return lista;
}
async function loadAgenda() {
  if (sb) {
    const { data } = await selecionarTodos(() => sb.from('excursions').select('*').order('trip_date', { ascending: true }).order('id', { ascending: true }));
    agenda = data || [];
    await loadExcursionDriversInto(agenda);
    registrarAssinaturasAgenda(agenda);
    // Recarga normal (ação da própria pessoa ou botão Atualizar): descarta o que estava pendente.
    if (typeof agendaPendente !== 'undefined' && agendaPendente) { agendaPendente = null; atualizacoesInfo = null; esconderFaixaAtualizacoes(); }
  }
}

// Junta a tabela excursion_drivers (motorista(s) de cada viagem) dentro do array de
// viagens, como agenda[i].driver_ids = ['uuid-motorista-1', 'uuid-motorista-2', ...].
async function loadExcursionDriversInto(list) {
  if (!sb || list.length === 0) return;
  const { data } = await selecionarTodos(() => sb.from('excursion_drivers').select('excursion_id, driver_id').order('excursion_id').order('driver_id'));
  const map = {};
  (data || []).forEach((row) => {
    (map[row.excursion_id] = map[row.excursion_id] || []).push(row.driver_id);
  });
  list.forEach((a) => { a.driver_ids = map[a.id] || []; });
}

async function loadKmLogs() {
  if (sb) {
    const { data, error } = await selecionarTodos(() => sb.from('driver_km_logs').select('*').order('log_date', { ascending: false }).order('id', { ascending: true }));
    if (error) { console.warn('Erro ao carregar registros de KM:', error.message); kmLogs = []; return; }
    kmLogs = data || [];
  }
  // modo demo: kmLogs já vem carregado por loadDemoData()/backfillDemoData()
}

// ---- MOTORISTA: registrar/ver o próprio KM + dashboard ----
function myDriverKmLogs() {
  if (!currentUser || !currentUser.driverId) return [];
  return kmLogs.filter((k) => k.driver_id === currentUser.driverId);
}

function todayKmLog(driverId) {
  const hoje = fmtDate(new Date());
  return kmLogs.find((k) => k.driver_id === driverId && k.log_date === hoje);
}

function openKmScreen() {
  const admin = currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canViewScreen('km'));
  const agente = currentUser?.role === 'agente_externo';
  document.getElementById('kmDriverContent')?.classList.toggle('hidden', admin || agente);
  document.getElementById('kmAdminContent')?.classList.toggle('hidden', !(admin || agente));
  if (admin || agente) { openKmAdminScreen(); return; }
  renderKmResumo();
  renderKmChart();
  renderKmTable();
}

let finFila = 'aguardando';
let finDecisao = null;
const FIN_STATUS = { solicitado: 'Solicitado', em_analise: 'Em análise', deferido: 'Deferido', indeferido: 'Indeferido' };
const finBRL = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const finViagem = (f) => agenda.find((a) => a.finance_request_id === f.id) || agenda.find((a) => a.id === f.root_excursion_id);
const finFilaDe = (f) => (['deferido', 'indeferido'].includes(f.status) ? f.status : 'aguardando');

async function renderFinanceRequests() {
  const box = document.getElementById('financeRequestsList');
  if (!box || !['financeiro', 'admin'].includes(currentUser?.role)) return;
  const { data, error } = await sb.from('finance_requests').select('*').order('created_at', { ascending: true });
  if (error) { box.innerHTML = `<p class="text-sm text-red-600">Não foi possível carregar os aportes: ${escapeHtml(error.message)}</p>`; return; }
  financeRequests = data || [];
  const sel = document.getElementById('finFiltroUnidade');
  if (sel) {
    const atual = sel.value;
    const ids = [...new Set(financeRequests.map((f) => finViagem(f)?.school_id).filter(Boolean))];
    sel.innerHTML = '<option value="">Todas</option>' + ids.map((id) => ({ id, nome: schoolName(id) })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.nome)}</option>`).join('');
    sel.value = ids.includes(atual) ? atual : '';
  }
  renderFinanceLista();
}

function limparFiltrosFinance() {
  ['finFiltroPedido', 'finFiltroViagem', 'finFiltroUnidade'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
  renderFinanceLista();
}

function escolherFilaFinance(fila) { finFila = fila; renderFinanceLista(); }

function renderFinanceLista() {
  const box = document.getElementById('financeRequestsList'); if (!box) return;
  const ped = document.getElementById('finFiltroPedido')?.value || '';
  const via = document.getElementById('finFiltroViagem')?.value || '';
  const uni = document.getElementById('finFiltroUnidade')?.value || '';
  const filtrados = financeRequests.filter((f) => {
    const trip = finViagem(f);
    if (ped && (f.created_at ? fmtDate(new Date(f.created_at)) : '') !== ped) return false;
    if (via && trip?.trip_date !== via) return false;
    if (uni && trip?.school_id !== uni) return false;
    return true;
  });
  const mes = new Date().toISOString().slice(0, 7);
  const aguard = financeRequests.filter((f) => finFilaDe(f) === 'aguardando');
  const defMes = financeRequests.filter((f) => f.status === 'deferido' && String(f.decided_at || '').slice(0, 7) === mes);
  const kp = document.getElementById('finKpis');
  if (kp) kp.innerHTML = [['Aguardando parecer', aguard.length, '#b45309'], ['Valor aguardando', finBRL(aguard.reduce((s, f) => s + Number(f.requested_total || 0), 0)), '#0f2e3a'], ['Deferidos no mês', defMes.length, '#047857'], ['Valor deferido no mês', finBRL(defMes.reduce((s, f) => s + Number(f.approved_total ?? f.requested_total ?? 0), 0)), '#047857']].map(([r, v, c]) => `<div><p>${r}</p><b style="color:${c}">${v}</b></div>`).join('');
  const filas = [['aguardando', 'Aguardando parecer'], ['deferido', 'Deferidos'], ['indeferido', 'Indeferidos'], ['todos', 'Todos']];
  const nav = document.getElementById('finNav');
  if (nav) nav.innerHTML = filas.map(([k, r]) => `<button type="button" class="${finFila === k ? 'on' : ''}" onclick="escolherFilaFinance('${k}')"><span>${r}</span><span class="qtd">${k === 'todos' ? filtrados.length : filtrados.filter((f) => finFilaDe(f) === k).length}</span></button>`).join('');
  const lista = filtrados.filter((f) => finFila === 'todos' || finFilaDe(f) === finFila);
  if (!financeRequests.length) { box.innerHTML = '<p class="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-500">Nenhuma solicitação de aporte pendente.</p>'; return; }
  if (!lista.length) { box.innerHTML = '<p class="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-500">Nenhum aporte nesta fila.</p>'; return; }
  box.innerHTML = lista.map((f) => {
    const trip = finViagem(f);
    const cls = f.status === 'deferido' ? 'def' : f.status === 'indeferido' ? 'ind' : '';
    const cor = f.status === 'deferido' ? 'text-emerald-700' : f.status === 'indeferido' ? 'text-red-700' : 'text-orange-700';
    const desde = f.decided_at ? `em ${relData(f.decided_at)}` : (f.created_at ? `desde ${relData(f.created_at)}` : '');
    const dados = [];
    if (trip?.trip_date) dados.push(['Viagem', `${relData(trip.trip_date)}`]);
    if (trip?.departure_time) dados.push(['Saída', String(trip.departure_time).slice(0, 5)]);
    if (trip?.return_time) dados.push(['Retorno', String(trip.return_time).slice(0, 5)]);
    if (trip) dados.push(['Passageiros', totalPassengers(trip)]);
    if (trip?.requester_name) dados.push(['Solicitante', trip.requester_name]);
    const linhas = (f.items || []).map((i) => `<tr><td>${escapeHtml(i.description || 'Item')}</td><td class="n">${escapeHtml(String(i.quantity ?? ''))}</td><td class="n">${finBRL(i.value)}</td></tr>`).join('');
    const doc = urlSegura(f.document_drive_url) ? `<a href="${escapeHtml(urlSegura(f.document_drive_url))}" target="_blank" rel="noopener" class="inline-block rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700">📎 Abrir ${escapeHtml(f.document_filename || 'documento')}</a>` : f.document_filename ? `<p class="text-xs text-slate-500">📎 ${escapeHtml(f.document_filename)}</p>` : '';
    const decidido = ['deferido', 'indeferido'].includes(f.status);
    const acoes = currentUser?.role === 'financeiro'
      ? `<div class="flex gap-2"><button onclick="decideFinanceRequest('${f.id}','deferido')" class="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white">Deferir</button><button onclick="decideFinanceRequest('${f.id}','indeferido')" class="flex-1 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-bold text-red-700">Indeferir</button></div>`
      : '<span class="text-xs font-semibold text-slate-500">Consulta administrativa</span>';
    const parecer = decidido ? `<p class="text-xs text-slate-600">${f.decided_by ? `Decidido por ${escapeHtml(relAgente(f.decided_by, false))}` : ''}${f.decision_comment ? `<br>"${escapeHtml(f.decision_comment)}"` : ''}</p>` : '';
    return `<article class="fin-ap ${cls}"><div><div class="flex flex-wrap items-baseline justify-between gap-2"><span class="text-sm font-semibold ${cor}">● ${escapeHtml(FIN_STATUS[f.status] || f.status || 'Solicitado')} <span class="ml-1 text-xs font-normal text-slate-500">${desde}</span></span><span class="text-xs text-slate-500">${f.created_at ? 'pedido em ' + relData(f.created_at) : ''}</span></div>
      <h3 class="mt-2 mb-1 font-semibold text-slate-900">${escapeHtml(originName(trip || {}))} → ${escapeHtml(trip?.destination || 'Excursão')}</h3>
      <div class="fin-via">${dados.map(([r, v]) => `<span>${r} <b>${escapeHtml(String(v))}</b></span>`).join('')}</div>
      <table><thead><tr><th>Item</th><th class="n">Qtd</th><th class="n">Valor</th></tr></thead><tbody>${linhas}</tbody><tfoot><tr><td>Total solicitado</td><td></td><td class="n">${finBRL(f.requested_total)}</td></tr></tfoot></table></div>
      <div class="fin-lado"><div><p class="text-xs text-slate-500">Valor solicitado</p><div class="fin-valor">${finBRL(f.requested_total)}</div></div>${doc}${parecer}${acoes}</div></article>`;
  }).join('');
}

function decideFinanceRequest(id, status) {
  const request = financeRequests.find((item) => item.id === id); if (!request) return;
  finDecisao = { id, status };
  const trip = finViagem(request);
  const ind = status === 'indeferido';
  document.getElementById('finParecerTitulo').textContent = ind ? 'Indeferir aporte' : 'Deferir aporte';
  document.getElementById('finParecerViagem').textContent = `${originName(trip || {})} → ${trip?.destination || 'Excursão'}${trip?.trip_date ? ', ' + relData(trip.trip_date) : ''}`;
  document.getElementById('finParecerValor').textContent = finBRL(request.requested_total);
  document.getElementById('finParecerRotulo').textContent = ind ? 'Motivo do indeferimento (opcional)' : 'Parecer financeiro (opcional)';
  document.getElementById('finParecerTexto').value = request.decision_comment || '';
  const btn = document.getElementById('finParecerConfirmar');
  btn.textContent = ind ? 'Indeferir aporte' : 'Deferir aporte';
  btn.className = `rounded-lg px-4 py-2 text-sm font-bold text-white ${ind ? 'bg-red-700' : 'bg-emerald-600'}`;
  document.getElementById('finParecerModal').classList.remove('hidden');
  document.getElementById('finParecerTexto').focus();
}

function fecharParecerFinance() { document.getElementById('finParecerModal')?.classList.add('hidden'); finDecisao = null; }

async function confirmarParecerFinance() {
  if (!finDecisao) return;
  const { id, status } = finDecisao;
  const request = financeRequests.find((item) => item.id === id); if (!request) return;
  const comment = document.getElementById('finParecerTexto').value.trim();
  const approved = status === 'deferido' ? request.requested_total : null;
  const { error } = await sb.from('finance_requests').update({ status, approved_total: approved, decision_comment: comment || null, decided_by: currentUser.id, decided_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id);
  if (error) { toast('❌ ' + error.message, true); return; }
  fecharParecerFinance();
  toast(status === 'deferido' ? '✅ Aporte deferido.' : 'ℹ️ Aporte indeferido. A excursão permanece inalterada.'); renderFinanceRequests();
}

function renderKmResumo() {
  const box = document.getElementById('kmHojeResumo');
  if (box) {
    const log = todayKmLog(currentUser.driverId);
    if (!log || (log.odometer_start == null && log.odometer_end == null)) {
      box.innerHTML = '<p class="text-slate-400 mb-1">Nenhum registro ainda hoje.</p><button onclick="openKmModal()" class="text-xs text-emerald-600 hover:text-emerald-800">Registrar início do dia</button>';
    } else if (log.odometer_start != null && log.odometer_end == null) {
      box.innerHTML = `<p>Início: <strong>${log.odometer_start} km</strong></p><button onclick="openKmModal('${log.id}')" class="mt-1 text-xs text-emerald-600 hover:text-emerald-800">Registrar fim do dia</button>`;
    } else {
      box.innerHTML = `<p>Início: <strong>${log.odometer_start ?? '—'}</strong> • Fim: <strong>${log.odometer_end ?? '—'}</strong></p><p class="text-emerald-700 font-semibold mt-1">${log.km_rodado ?? '—'} km rodados</p><button onclick="openKmModal('${log.id}')" class="mt-1 text-xs text-slate-500 hover:text-slate-700">Editar</button>`;
    }
  }

  const mine = myDriverKmLogs();
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const weekStart = new Date(hoje); weekStart.setDate(hoje.getDate() - hoje.getDay());
  const weekStartStr = fmtDate(weekStart);
  const monthStartStr = fmtDate(new Date(hoje.getFullYear(), hoje.getMonth(), 1));
  const semanaKm = mine.filter((k) => k.log_date >= weekStartStr).reduce((s, k) => s + (k.km_rodado || 0), 0);
  const mesKm = mine.filter((k) => k.log_date >= monthStartStr).reduce((s, k) => s + (k.km_rodado || 0), 0);
  const elS = document.getElementById('kmStatSemana'); if (elS) elS.textContent = semanaKm.toFixed(0);
  const elM = document.getElementById('kmStatMes'); if (elM) elM.textContent = mesKm.toFixed(0);
}

function renderKmTable() {
  const tbody = document.getElementById('kmTable');
  if (!tbody) return;
  const mine = myDriverKmLogs().slice().sort((a, b) => (b.log_date || '').localeCompare(a.log_date || '')).slice(0, 30);
  if (!mine.length) { tbody.innerHTML = '<tr><td colspan="5" class="text-center py-8 text-slate-500 text-sm">Nenhum registro ainda</td></tr>'; return; }
  tbody.innerHTML = mine.map((k) => `
    <tr class="hover:bg-slate-50">
      <td class="px-4 py-3 text-sm">${new Date(k.log_date + 'T00:00').toLocaleDateString('pt-BR')}</td>
      <td class="px-4 py-3 text-sm">${k.odometer_start ?? '—'}</td>
      <td class="px-4 py-3 text-sm">${k.odometer_end ?? '—'}</td>
      <td class="px-4 py-3 text-sm font-medium">${k.km_rodado != null ? k.km_rodado + ' km' : '—'}</td>
      <td class="px-4 py-3 text-sm"><button onclick="openKmModal('${k.id}')" class="text-xs text-emerald-600 hover:text-emerald-800">Editar</button></td>
    </tr>`).join('');
}

let chartKmInstance = null;
function renderKmChart() {
  if (!window.Chart) return;
  const periodoSel = document.getElementById('kmChartPeriodo');
  const periodo = periodoSel ? periodoSel.value : 'semana';
  const mine = myDriverKmLogs();
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  let labels = [], data = [];

  if (periodo === 'ano') {
    const map = {};
    mine.forEach((k) => { const mk = monthKey(k.log_date); map[mk] = (map[mk] || 0) + (k.km_rodado || 0); });
    const meses = [];
    for (let i = 11; i >= 0; i--) { const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1); meses.push(fmtDate(d).slice(0, 7)); }
    labels = meses.map(monthLabel);
    data = meses.map((mk) => map[mk] || 0);
  } else {
    const dias = periodo === 'mes' ? 30 : 7;
    const map = {};
    mine.forEach((k) => { map[k.log_date] = (map[k.log_date] || 0) + (k.km_rodado || 0); });
    const datas = [];
    for (let i = dias - 1; i >= 0; i--) { const d = new Date(hoje); d.setDate(hoje.getDate() - i); datas.push(fmtDate(d)); }
    labels = datas.map((d) => new Date(d + 'T00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }));
    data = datas.map((d) => map[d] || 0);
  }

  const ctx = document.getElementById('chartKm');
  if (!ctx) return;
  if (chartKmInstance) chartKmInstance.destroy();
  chartKmInstance = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets: [{ label: 'Km rodado', data, backgroundColor: '#059669' }] },
    options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
  });
}

// ---- modal de registro/edição (usado pelo motorista pra ele mesmo, e pelo admin pra qualquer motorista) ----
let kmEditTargetId = null;
let kmModalIsAdmin = false;

function openKmModal(id) {
  if (currentUser?.role === 'operacional' && !canEditScreen('km')) { toast('⚠️ Seu perfil permite apenas consultar os registros de KM.', true); return; }
  kmEditTargetId = id || null;
  kmModalIsAdmin = currentUser.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('km'));
  const log = id ? kmLogs.find((k) => k.id === id) : null;

  document.getElementById('kmModalTitle').textContent = log ? '📟 Editar registro de KM' : '📟 Registrar odômetro';
  const motoristaWrap = document.getElementById('kmModalMotoristaWrap');
  motoristaWrap.classList.toggle('hidden', !kmModalIsAdmin);
  if (kmModalIsAdmin) {
    const sel = document.getElementById('kmMotoristaId');
    sel.innerHTML = drivers.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('');
    sel.value = log ? log.driver_id : (drivers[0] ? drivers[0].id : '');
    document.getElementById('kmModalInfo').textContent = '';
  } else {
    const d = drivers.find((x) => x.id === currentUser.driverId);
    document.getElementById('kmModalInfo').textContent = d ? 'Motorista: ' + d.name : '';
  }
  document.getElementById('kmData').value = log ? log.log_date : fmtDate(new Date());
  document.getElementById('kmOdometroInicio').value = log && log.odometer_start != null ? log.odometer_start : '';
  document.getElementById('kmOdometroFim').value = log && log.odometer_end != null ? log.odometer_end : '';
  document.getElementById('kmObservacoes').value = log ? (log.observacoes || '') : '';
  updateKmRodadoPreview();
  document.getElementById('kmModal').classList.remove('hidden');
}
function closeKmModal() { document.getElementById('kmModal').classList.add('hidden'); kmEditTargetId = null; }

function updateKmRodadoPreview() {
  const el = document.getElementById('kmRodadoPreview');
  if (!el) return;
  const ini = parseFloat(document.getElementById('kmOdometroInicio').value);
  const fim = parseFloat(document.getElementById('kmOdometroFim').value);
  if (!isNaN(ini) && !isNaN(fim)) {
    el.innerHTML = fim < ini
      ? '<span class="text-red-600">⚠️ Odômetro final não pode ser menor que o inicial.</span>'
      : `<span class="text-emerald-700 font-medium">${(fim - ini).toFixed(1)} km rodados</span>`;
  } else {
    el.textContent = '';
  }
}

async function confirmSaveKm() {
  const driverId = kmModalIsAdmin ? document.getElementById('kmMotoristaId').value : currentUser.driverId;
  if (!driverId) { toast('⚠️ Motorista não identificado (peça pro admin vincular seu usuário a um motorista, na tela Usuários).', true); return; }
  const logDate = document.getElementById('kmData').value;
  if (!logDate) { toast('⚠️ Informe a data.', true); return; }
  const iniRaw = document.getElementById('kmOdometroInicio').value;
  const fimRaw = document.getElementById('kmOdometroFim').value;
  const odometer_start = iniRaw === '' ? null : parseFloat(iniRaw);
  const odometer_end = fimRaw === '' ? null : parseFloat(fimRaw);
  if (odometer_start != null && odometer_end != null && odometer_end < odometer_start) {
    toast('⚠️ Odômetro final não pode ser menor que o inicial.', true); return;
  }
  const observacoes = document.getElementById('kmObservacoes').value.trim() || null;
  const now = new Date().toISOString();

  // O banco só aceita 1 registro por motorista/dia (constraint) - se já existir um pra
  // esse motorista+data (e não for o que já estamos editando), atualiza ele em vez de
  // tentar inserir duplicado.
  const existing = kmLogs.find((k) => k.driver_id === driverId && k.log_date === logDate && k.id !== kmEditTargetId);
  const targetId = kmEditTargetId || (existing ? existing.id : null);

  const patch = { driver_id: driverId, log_date: logDate, odometer_start, odometer_end, observacoes };
  if (odometer_start != null) patch.odometer_start_at = now;
  if (odometer_end != null) patch.odometer_end_at = now;

  if (sb) {
    if (targetId) {
      const { error } = await sb.from('driver_km_logs').update(patch).eq('id', targetId);
      if (error) { toast('❌ ' + error.message, true); return; }
    } else {
      const { error } = await sb.from('driver_km_logs').insert([{ ...patch, created_by: currentUser.id }]);
      if (error) { toast('❌ ' + error.message, true); return; }
    }
  } else {
    if (targetId) {
      const row = kmLogs.find((k) => k.id === targetId);
      if (row) {
        Object.assign(row, patch);
        row.km_rodado = (row.odometer_start != null && row.odometer_end != null) ? +(row.odometer_end - row.odometer_start).toFixed(1) : null;
      }
    } else {
      kmLogs.push({
        id: 'km' + Date.now(), ...patch,
        km_rodado: (odometer_start != null && odometer_end != null) ? +(odometer_end - odometer_start).toFixed(1) : null,
      });
    }
    saveDemoData();
  }
  await loadKmLogs();
  closeKmModal();
  toast('✅ Registro de KM salvo!');
  if (currentUser.role === 'admin' || (currentUser?.role === 'operacional' && canViewScreen('km'))) renderKmAdmin();
  else { renderKmResumo(); renderKmChart(); renderKmTable(); }
}

// C12: o registro de KM guarda a cooperativa do momento do lançamento (migration_044);
// registros sem essa informação seguem a regra atual do motorista.
function kmDaCooperativa(k, coopId) {
  if (!coopId) return false;
  return k.cooperativa_id ? k.cooperativa_id === coopId : driverBelongsToCooperativa(k.driver_id, coopId);
}

// ---- ADMIN: editar qualquer registro + relatório por motorista/cooperativa/período ----
function openKmAdminScreen() {
  const motoristaSel = document.getElementById('kmAdminFiltroMotorista');
  const agentesDaCoop = currentUser?.role === 'agente_externo';
  const meusMotoristas = agentesDaCoop ? drivers.filter((d) => driverBelongsToCooperativa(d, currentUser.cooperativaId)) : drivers;
  if (motoristaSel) motoristaSel.innerHTML = '<option value="">Todos</option>' + meusMotoristas.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('');
  const coopSel = document.getElementById('kmAdminFiltroCooperativa');
  if (coopSel) { coopSel.innerHTML = '<option value="">Todas</option>' + (agentesDaCoop ? cooperativas.filter((c) => c.id === currentUser.cooperativaId) : cooperativas).map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join(''); if (agentesDaCoop) coopSel.value = currentUser.cooperativaId || ''; coopSel.disabled = agentesDaCoop; }
  document.getElementById('btnNovoKmAdmin')?.classList.toggle('hidden', agentesDaCoop);
  renderKmAdmin();
}

// Ano/Mês (listas conforme registros) sobrepõem De/Até.
function kmAnoMesFiltro() {
  return { ano: document.getElementById('kmAdminFiltroAno')?.value || '', mes: document.getElementById('kmAdminFiltroMes')?.value || '' };
}
function kmPassaAnoMes(dataStr) {
  const { ano, mes } = kmAnoMesFiltro();
  const d = dataStr || '';
  if (ano && d.slice(0, 4) !== ano) return false;
  if (mes && d.slice(5, 7) !== mes) return false;
  return true;
}
function limparKmAnoMes() {
  const a = document.getElementById('kmAdminFiltroAno'); if (a) a.value = '';
  const m = document.getElementById('kmAdminFiltroMes'); if (m) m.value = '';
}
function onKmAnoMesChange() {
  const { ano, mes } = kmAnoMesFiltro();
  if (ano || mes) {
    const i = document.getElementById('kmAdminFiltroInicio'); if (i) i.value = '';
    const f = document.getElementById('kmAdminFiltroFim'); if (f) f.value = '';
  }
  renderKmAdmin();
}
function populateKmAnoMes() {
  const selAno = document.getElementById('kmAdminFiltroAno');
  const selMes = document.getElementById('kmAdminFiltroMes');
  if (!selAno || !selMes) return;
  const base = kmLogs.filter((k) => currentUser?.role !== 'agente_externo' || kmDaCooperativa(k, currentUser.cooperativaId));
  const anoAtual = selAno.value;
  const anos = [...new Set(base.map((k) => (k.log_date || '').slice(0, 4)).filter(Boolean))].sort().reverse();
  selAno.innerHTML = '<option value="">Todos</option>' + anos.map((a) => `<option value="${a}">${a}</option>`).join('');
  selAno.value = anos.includes(anoAtual) ? anoAtual : '';
  const mesAtual = selMes.value;
  const meses = [...new Set(base.filter((k) => !selAno.value || (k.log_date || '').slice(0, 4) === selAno.value).map((k) => (k.log_date || '').slice(5, 7)).filter(Boolean))].sort();
  selMes.innerHTML = '<option value="">Todos</option>' + meses.map((m) => `<option value="${m}">${MESES_COMPLETOS[Number(m) - 1] || m}</option>`).join('');
  selMes.value = meses.includes(mesAtual) ? mesAtual : '';
  const ativo = !!(selAno.value || selMes.value);
  ['kmAdminFiltroInicio', 'kmAdminFiltroFim'].forEach((id) => { const el = document.getElementById(id); if (el) el.disabled = ativo; });
  ['kmAdminFiltroInicioWrap', 'kmAdminFiltroFimWrap'].forEach((id) => document.getElementById(id)?.classList.toggle('opacity-50', ativo));
}

function filterKmAdmin() {
  const motoristaId = document.getElementById('kmAdminFiltroMotorista').value;
  const coopId = document.getElementById('kmAdminFiltroCooperativa').value;
  const { ano, mes } = kmAnoMesFiltro();
  const usaAnoMes = !!(ano || mes);
  const inicio = usaAnoMes ? '' : document.getElementById('kmAdminFiltroInicio').value;
  const fim = usaAnoMes ? '' : document.getElementById('kmAdminFiltroFim').value;
  return kmLogs.filter((k) => {
    if (usaAnoMes && !kmPassaAnoMes(k.log_date)) return false;
    if (currentUser?.role === 'agente_externo' && !kmDaCooperativa(k, currentUser.cooperativaId)) return false;
    if (motoristaId && k.driver_id !== motoristaId) return false;
    const tipoKm = currentUser?.role === 'agente_externo' ? (document.getElementById('kmAdminFiltroTipo')?.value || '') : '';
    if (tipoKm && (driverVehicle(k.driver_id)?.type || '') !== tipoKm) return false;
    if (coopId && !kmDaCooperativa(k, coopId)) return false;
    if (inicio && k.log_date < inicio) return false;
    if (fim && k.log_date > fim) return false;
    return true;
  });
}

function setKmAdminHoje() {
  const hoje = fmtDate(new Date());
  const inicio = document.getElementById('kmAdminFiltroInicio');
  const fim = document.getElementById('kmAdminFiltroFim');
  limparKmAnoMes();
  if (inicio) inicio.value = hoje;
  if (fim) fim.value = hoje;
  renderKmAdmin();
}

function setKmAdminMesAtual() {
  const agora = new Date();
  const inicio = document.getElementById('kmAdminFiltroInicio');
  const fim = document.getElementById('kmAdminFiltroFim');
  limparKmAnoMes();
  if (inicio) inicio.value = fmtDate(new Date(agora.getFullYear(), agora.getMonth(), 1));
  if (fim) fim.value = fmtDate(new Date(agora.getFullYear(), agora.getMonth() + 1, 0));
  renderKmAdmin();
}

function renderKmAdmin() {
  const ehCoopKm = currentUser?.role === 'agente_externo';
  // Cooperativa: filtro de Tipo de veículo (só nesse perfil).
  document.getElementById('kmAdminFiltroTipoWrap')?.classList.toggle('hidden', !ehCoopKm);
  const tipoSel = document.getElementById('kmAdminFiltroTipo');
  if (ehCoopKm && tipoSel) {
    const atual = tipoSel.value;
    const tipos = [...new Set(drivers.filter((d) => driverBelongsToCooperativa(d.id, currentUser.cooperativaId)).map((d) => driverVehicle(d.id)?.type).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    tipoSel.innerHTML = '<option value="">Todos</option>' + tipos.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
    tipoSel.value = tipos.includes(atual) ? atual : '';
  }
  populateKmAnoMes();
  const rows = filterKmAdmin().slice().sort((a, b) => (b.log_date || '').localeCompare(a.log_date || ''));
  const thead = document.getElementById('kmAdminThead');
  if (thead) thead.innerHTML = ehCoopKm
    ? '<th class="px-4 py-2">Data</th><th class="px-4 py-2">Motorista</th><th class="px-4 py-2">Tipo</th><th class="px-4 py-2">Capacidade</th><th class="px-4 py-2">Cooperativa</th><th class="px-4 py-2">Odômetro início</th><th class="px-4 py-2">Odômetro fim</th><th class="px-4 py-2">Km rodado</th>'
    : '<th class="px-4 py-2">Data</th><th class="px-4 py-2">Motorista</th><th class="px-4 py-2">Cooperativa</th><th class="px-4 py-2">Odômetro início</th><th class="px-4 py-2">Odômetro fim</th><th class="px-4 py-2">Km rodado</th><th class="px-4 py-2"></th>';
  const tbody = document.getElementById('kmAdminTable');
  if (tbody && ehCoopKm) {
    tbody.innerHTML = rows.length ? rows.map((k) => {
      const d = drivers.find((x) => x.id === k.driver_id);
      const v = driverVehicle(k.driver_id);
      return `<tr class="hover:bg-slate-50"><td class="px-4 py-3 text-sm">${new Date(k.log_date + 'T00:00').toLocaleDateString('pt-BR')}</td><td class="px-4 py-3 text-sm">${d ? escapeHtml(d.name) : '—'}</td><td class="px-4 py-3 text-sm">${escapeHtml(v?.type || '—')}</td><td class="px-4 py-3 text-sm">${v?.capacity ? escapeHtml(v.capacity) + ' lugares' : '—'}</td><td class="px-4 py-3 text-sm">${d ? cooperativaName(d) : '—'}</td><td class="px-4 py-3 text-sm">${k.odometer_start ?? '—'}</td><td class="px-4 py-3 text-sm">${k.odometer_end ?? '—'}</td><td class="px-4 py-3 text-sm font-medium">${k.km_rodado != null ? k.km_rodado + ' km' : '—'}</td></tr>`;
    }).join('') : '<tr><td colspan="8" class="text-center py-8 text-slate-500 text-sm">Nenhum registro encontrado</td></tr>';
  } else if (tbody) {
    tbody.innerHTML = rows.length ? rows.map((k) => {
      const d = drivers.find((x) => x.id === k.driver_id);
      return `
      <tr class="hover:bg-slate-50">
        <td class="px-4 py-3 text-sm">${new Date(k.log_date + 'T00:00').toLocaleDateString('pt-BR')}</td>
        <td class="px-4 py-3 text-sm">${escapeHtml(d ? d.name : '—')}</td>
        <td class="px-4 py-3 text-sm">${d ? cooperativaName(d) : '—'}</td>
        <td class="px-4 py-3 text-sm">${k.odometer_start ?? '—'}</td>
        <td class="px-4 py-3 text-sm">${k.odometer_end ?? '—'}</td>
        <td class="px-4 py-3 text-sm font-medium">${k.km_rodado != null ? k.km_rodado + ' km' : '—'}</td>
        <td class="px-4 py-3 text-sm">${currentUser?.role === 'agente_externo' ? '<span class="text-slate-400">Consulta</span>' : `<button onclick="openKmModal('${k.id}')" class="text-xs text-emerald-600 hover:text-emerald-800">Editar</button>`}</td>
      </tr>`;
    }).join('') : '<tr><td colspan="7" class="text-center py-8 text-slate-500 text-sm">Nenhum registro encontrado</td></tr>';
  }
  const total = rows.reduce((s, k) => s + (k.km_rodado || 0), 0);
  const resumo = document.getElementById('kmAdminResumo');
  if (resumo) {
    const motoristas = new Set(rows.map((k) => k.driver_id).filter(Boolean)).size;
    const dias = new Set(rows.map((k) => k.log_date).filter(Boolean)).size;
    if (ehCoopKm) {
      // Somatórias de ATF/PCD das viagens da cooperativa, pelos mesmos filtros (motorista, tipo, período).
      const fMot = document.getElementById('kmAdminFiltroMotorista')?.value || '';
      const fTipo = document.getElementById('kmAdminFiltroTipo')?.value || '';
      const kmAM = kmAnoMesFiltro(); const usaAM = !!(kmAM.ano || kmAM.mes);
      const fIni = usaAM ? '' : (document.getElementById('kmAdminFiltroInicio')?.value || '');
      const fFim = usaAM ? '' : (document.getElementById('kmAdminFiltroFim')?.value || '');
      const viagensCoop = getVisibleAgenda().filter((a) => {
        if (usaAM && !kmPassaAnoMes(a.trip_date)) return false;
        if (fIni && (a.trip_date || '') < fIni) return false;
        if (fFim && (a.trip_date || '') > fFim) return false;
        const mots = (a.driver_ids || []).filter((id) => driverBelongsToCooperativa(id, currentUser.cooperativaId));
        if (fMot && !mots.includes(fMot)) return false;
        if (fTipo && !mots.some((id) => (driverVehicle(id)?.type || '') === fTipo)) return false;
        return true;
      });
      const contCoop = contadoresCoop(viagensCoop);
      const card = (label, valor, cls) => `<div class="rounded-lg border px-2 py-1.5 ${cls}"><div class="text-[10px] font-semibold">${label}</div><div class="text-base font-bold">${valor}</div></div>`;
      resumo.innerHTML = `<div class="grid gap-1.5" style="grid-template-columns:repeat(auto-fit,minmax(105px,1fr))">${[
        card('Registros', rows.length, 'border-slate-200 bg-slate-50 text-slate-800'),
        card('KM rodados', total.toLocaleString('pt-BR', { maximumFractionDigits: 1 }), 'border-blue-200 bg-blue-50 text-blue-900'),
        card('Motoristas', motoristas, 'border-emerald-200 bg-emerald-50 text-emerald-900'),
        card('Dias com registro', dias, 'border-violet-200 bg-violet-50 text-violet-900'),
        card('ATF emitidas', contCoop.atfEmit, 'border-emerald-200 bg-emerald-50 text-emerald-900'),
        card('ATF negadas', contCoop.atfNeg, 'border-red-200 bg-red-50 text-red-900'),
        card('PCD realizados', contCoop.pcdConf, 'border-emerald-200 bg-emerald-50 text-emerald-900'),
        card('PCD negados', contCoop.pcdNeg, 'border-red-200 bg-red-50 text-red-900'),
      ].join('')}</div>`;
      return;
    }
    resumo.innerHTML = `<div class="grid grid-cols-2 gap-3 md:grid-cols-4">
      <div class="rounded-xl border border-slate-200 bg-slate-50 p-3"><div class="text-xs font-semibold text-slate-600">Registros</div><div class="mt-1 text-2xl font-bold text-slate-800">${rows.length}</div></div>
      <div class="rounded-xl border border-blue-200 bg-blue-50 p-3"><div class="text-xs font-semibold text-blue-700">KM rodados</div><div class="mt-1 text-2xl font-bold text-blue-900">${total.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</div></div>
      <div class="rounded-xl border border-emerald-200 bg-emerald-50 p-3"><div class="text-xs font-semibold text-emerald-700">Motoristas</div><div class="mt-1 text-2xl font-bold text-emerald-900">${motoristas}</div></div>
      <div class="rounded-xl border border-violet-200 bg-violet-50 p-3"><div class="text-xs font-semibold text-violet-700">Dias com registro</div><div class="mt-1 text-2xl font-bold text-violet-900">${dias}</div></div>
    </div>`;
  }
}

async function exportKmPDF() {
  if (!window.jspdf) { toast('⚠️ Não foi possível carregar o gerador de PDF (verifique sua internet) e tente novamente.', true); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const rows = filterKmAdmin().slice().sort((a, b) => (a.log_date || '').localeCompare(b.log_date || ''));

  const startY = await addBoraLaPdfHeader(doc, 'Relatório de KM', 'SEMED Nova Lima · KM dos motoristas');
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('KM Rodado por Motorista', 14, startY + 7);
  doc.autoTable({
    startY: startY + 12,
    head: [['Data', 'Motorista', 'Cooperativa', 'Odômetro início', 'Odômetro fim', 'Km rodado']],
    body: rows.map((k) => {
      const d = drivers.find((x) => x.id === k.driver_id);
      return [
        new Date(k.log_date + 'T00:00').toLocaleDateString('pt-BR'),
        d ? d.name : '-', d ? cooperativaName(d) : '-',
        k.odometer_start ?? '-', k.odometer_end ?? '-', k.km_rodado != null ? k.km_rodado : '-',
      ];
    }),
    styles: { fontSize: 9 },
    headStyles: { fillColor: [229, 231, 235], textColor: [17, 24, 39] },
  });

  const total = rows.reduce((s, k) => s + (k.km_rodado || 0), 0);
  const finalY = (doc.lastAutoTable && doc.lastAutoTable.finalY) ? doc.lastAutoTable.finalY + 8 : 60;
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text(`Total: ${total.toFixed(0)} km`, 14, finalY);

  const pages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(`Gerado em ${new Date().toLocaleString('pt-BR')} - Página ${i} de ${pages}`, 14, 290);
  }
  doc.save(`bora-la-km-${Date.now()}.pdf`);
  toast('📄 PDF gerado com sucesso!');
}

function exportKmExcel() {
  if (!window.XLSX) { toast('⚠️ Não foi possível carregar o gerador de Excel (verifique sua internet) e tente novamente.', true); return; }
  const rows = filterKmAdmin().slice().sort((a, b) => (a.log_date || '').localeCompare(b.log_date || ''));
  const data = rows.map((k) => {
    const d = drivers.find((x) => x.id === k.driver_id);
    return {
      Data: new Date(k.log_date + 'T00:00').toLocaleDateString('pt-BR'),
      Motorista: d ? d.name : '-',
      Cooperativa: d ? cooperativaName(d) : '-',
      'Odômetro início': k.odometer_start ?? '',
      'Odômetro fim': k.odometer_end ?? '',
      'Km rodado': k.km_rodado ?? '',
    };
  });
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'KM');
  XLSX.writeFile(wb, `bora-la-km-${Date.now()}.xlsx`);
  toast('📊 Excel gerado com sucesso!');
}

function schoolName(id) { return schools.find((s) => s.id === id)?.name || '—'; }
function schoolAddress(id) { return schools.find((s) => s.id === id)?.address || null; }

// Origem real do transporte. Nunca usa o nome do solicitante como Origem:
// - excursão normal: unidade municipal cadastrada (school_id)
// - agendamento recebido: origin_name/origin_address
// - solicitação externa: origin_name/origin_address
function originName(trip) {
  if (trip?.solicitation_type === 'agendamento') return trip.origin_name || 'Entidade / Outro';
  if (trip?.school_id) return schoolName(trip.school_id);
  return trip?.origin_name || 'Entidade / Outro';
}

function originAddress(trip) {
  if (trip?.origin_address) return trip.origin_address;
  if (trip?.school_id) return schoolAddress(trip.school_id) || '';
  return '';
}

function originCity(trip) {
  if (trip?.origin_city) return trip.origin_city;
  if (trip?.school_id) return schools.find((x) => x.id === trip.school_id)?.city || '';
  return '';
}



// Nome/endereço de quem solicitou a viagem - unidade cadastrada (schools) ou "Outra
// unidade" (não cadastrada, dados digitados na hora pelo admin no Passo 1 da wizard).
function requesterName(trip) {
  return trip.school_id ? schoolName(trip.school_id) : (trip.requester_name || '—');
}
function requesterAddress(trip) {
  return (trip.school_id ? schoolAddress(trip.school_id) : trip.requester_address) || '';
}
// O telefone permanece gravado na viagem; para viagens antigas, procuramos o
// perfil de quem solicitou e, por último, o telefone da unidade.
function requesterContact(trip) {
  if (trip?.requester_contact) return trip.requester_contact;
  const perfil = trip?.created_by ? (profilesById[trip.created_by] || allProfiles.find((p) => p.id === trip.created_by)) : null;
  if (perfil?.phone) return perfil.phone;
  return trip?.school_id ? (schools.find((s) => s.id === trip.school_id)?.phone || '') : '';
}
function currentRequesterContact(schoolId) {
  const perfil = currentUser ? (profilesById[currentUser.id] || allProfiles.find((p) => p.id === currentUser.id)) : null;
  return perfil?.phone || (schoolId ? (schools.find((s) => s.id === schoolId)?.phone || null) : null);
}
function vehiclePlate(id) { return vehicles.find((v) => v.id === id)?.plate || null; }
function driverName(id) { return drivers.find((d) => d.id === id)?.name || null; }

// Cada motorista dirige sempre o próprio veículo (vehicle_id) - a capacidade exibida
// numa viagem vem sempre do veículo do motorista atribuído, nunca de uma escolha solta.
function driverVehicle(driverId) {
  const d = drivers.find((x) => x.id === driverId);
  if (!d || !d.vehicle_id) return null;
  return vehicles.find((v) => v.id === d.vehicle_id) || null;
}

// A cooperativa é definida no veículo. O campo antigo do motorista é mantido
// apenas como compatibilidade para cadastros realizados antes desse vínculo.
function driverCooperativaId(driverOrId) {
  const driver = typeof driverOrId === 'string' ? drivers.find((d) => d.id === driverOrId) : driverOrId;
  if (!driver) return null;
  const vehicle = driverVehicle(driver.id);
  const vinculo = vehicle?.cooperativa_id || vehicle?.cooperative || driver.cooperativa_id || null;
  if (!vinculo) return null;
  if (cooperativas.some((c) => c.id === vinculo)) return vinculo;
  // Compatibilidade com veículos antigos, que guardavam o nome da cooperativa.
  return cooperativas.find((c) => String(c.name).trim().toLowerCase() === String(vinculo).trim().toLowerCase())?.id || vinculo;
}

function driverBelongsToCooperativa(driverOrId, cooperativaId) {
  return Boolean(cooperativaId) && driverCooperativaId(driverOrId) === cooperativaId;
}

function cooperativaById(id) {
  return id ? (cooperativas.find((c) => c.id === id) || null) : null;
}
// Nome da cooperativa de um motorista - usa o vínculo novo (cooperativa_id) e cai pro
// texto livre antigo (m.cooperative) se o motorista ainda não tiver sido religado.
function cooperativaName(m) {
  const c = cooperativaById(driverCooperativaId(m));
  return (c && c.name) || m.cooperative || '-';
}
// Preenche um <select> com as cooperativas cadastradas, marcando a opção selecionada.
function populateCooperativaSelect(selectId, selectedId) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const visiveis = cooperativas.filter((c) => c.active !== false || c.id === selectedId);
  sel.innerHTML = '<option value="">— nenhuma —</option>'
    + visiveis.map((c) => `<option value="${c.id}" ${selectedId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}${c.active === false ? ' (bloqueada)' : ''}${c.email ? '' : ' (sem e-mail)'}</option>`).join('');
}

function driverLabel(driverId) {
  const d = drivers.find((x) => x.id === driverId);
  if (!d) return '—';
  const v = driverVehicle(driverId);
  return d.name + (v ? ` - ${v.capacity}` : '');
}

function driversLabelHtml(ids) {
  if (!ids || ids.length === 0) return '<span class="text-slate-400">—</span>';
  return ids.map((id) => `<div>${escapeHtml(driverLabel(id))}</div>`).join('');
}

function totalCapacity(ids) {
  return (ids || []).reduce((sum, id) => { const v = driverVehicle(id); return sum + (v ? v.capacity : 0); }, 0);
}

function totalPassengers(trip) {
  // Cadeirante e apoio usam veículo adaptado da cooperativa; são informados,
  // mas não consomem capacidade do veículo da Secretaria.
  return (trip.students_count || 0) + (trip.companions_count || 0);
}

// Em trajetos inteiramente dentro de Nova Lima, um único veículo pode fazer mais de
// uma volta. Não criamos novas agendas: este número é apenas a orientação operacional
// exibida ao motorista. PCD e apoio já ficam fora de totalPassengers().
function viagemInteiraEmNovaLima(trip) {
  return !!trip && !viagemForaDeNovaLima(trip) && !origemExternaForaDeNovaLima(trip);
}

function numeroViagensIndicadas(trip, ids = trip?.driver_ids || []) {
  if (!viagemInteiraEmNovaLima(trip) || ids.length !== 1) return 1;
  const capacidade = totalCapacity(ids);
  return capacidade > 0 ? Math.max(1, Math.ceil(totalPassengers(trip) / capacidade)) : 1;
}
async function notifyAssignedDrivers(trip, title, message) {
  if (trip?.id && await notificarGrupo('motoristas', trip.id, title, message)) return;
  for (const p of allProfiles.filter((x) => x.role === 'motorista' && (trip.driver_ids || []).includes(x.driver_id) && x.active !== false)) await createNotification(p.id, title, message, trip.id);
}

async function requestOwnPasswordReset() {
  if (!sb) { toast('⚠️ A recuperação de senha exige a conexão com o Supabase.', true); return; }
  const email = window.prompt('Informe seu e-mail para receber o link de recuperação:');
  if (!email) return;
  const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: 'https://neil-semed.github.io/Bora_la/redefinir-senha.html' });
  // A mensagem é propositalmente genérica, para não revelar se o e-mail existe.
  toast(error ? '✅ Se o e-mail estiver cadastrado, você receberá instruções de recuperação.' : '✅ Se o e-mail estiver cadastrado, você receberá instruções de recuperação.');
}

function openChangePasswordModal() {
  if (!sb || !currentUser?.email) { toast('⚠️ A troca de senha exige uma sessão conectada.', true); return; }
  ['currentPassword', 'newOwnPassword', 'confirmOwnPassword'].forEach((id) => { const field = document.getElementById(id); if (field) field.value = ''; });
  document.getElementById('changePasswordModal').classList.remove('hidden');
  document.getElementById('currentPassword')?.focus();
}

function closeChangePasswordModal() { document.getElementById('changePasswordModal')?.classList.add('hidden'); }

async function saveOwnPassword() {
  if (!sb || !currentUser?.email) return;
  const current = document.getElementById('currentPassword').value;
  const next = document.getElementById('newOwnPassword').value;
  const confirmation = document.getElementById('confirmOwnPassword').value;
  if (!current || !next || !confirmation) { toast('⚠️ Preencha todos os campos.', true); return; }
  if (next.length < 8) { toast('⚠️ A nova senha deve ter ao menos 8 caracteres.', true); return; }
  if (next !== confirmation) { toast('⚠️ A confirmação não confere.', true); return; }
  try {
    // Reautenticação antes da alteração: uma sessão esquecida em computador público não
    // pode ser usada para trocar a credencial sem conhecer a senha atual.
    const { error: authError } = await sb.auth.signInWithPassword({ email: currentUser.email, password: current });
    if (authError) { toast('❌ A senha atual não confere.', true); return; }
    const { error } = await sb.auth.updateUser({ password: next });
    if (error) throw error;
    closeChangePasswordModal();
    toast('✅ Senha alterada com segurança.');
  } catch (err) { toast('❌ Não foi possível trocar a senha: ' + (err?.message || err), true); }
}

async function sendPasswordResetForUser(id) {
  const profile = allProfiles.find((p) => p.id === id); if (!profile?.email) return;
  if (!sb || !podeRedefinirSenhaDe(profile)) { toast('⚠️ Você não tem permissão para redefinir a senha deste usuário.', true); return; }
  if (!window.confirm(`Enviar e-mail de recuperação de senha para ${profile.email}?`)) return;
  try {
    const { data: { session } } = await sb.auth.getSession();
    const url = localStorage.getItem('sb_url') || DEFAULT_SUPABASE_URL;
    const key = localStorage.getItem('sb_key') || DEFAULT_SUPABASE_ANON_KEY;
    const resp = await fetch(`${url}/functions/v1/admin-send-password-reset`, { method:'POST', headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${session?.access_token || key}`, apikey:key }, body:JSON.stringify({ email:profile.email, user_id:profile.id }) });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok || body.error) { toast('❌ ' + (body.error || (resp.status === 404 ? 'Função admin-send-password-reset não publicada no Supabase.' : `Não foi possível enviar o e-mail (HTTP ${resp.status}).`)), true); return; }
    toast(body.aviso ? '⚠️ ' + body.aviso : `✅ E-mail de recuperação enviado para ${profile.email}.`, !!body.aviso);
    renderHistoricoSenhas();
  } catch (err) { toast('❌ Falha ao solicitar recuperação: ' + (err?.message || err), true); }
}
function viagemConfirmadaParaMotorista(trip) {
  return ['approved', 'in_transit', 'completed'].includes(trip.status)
    && !['cancelada', 'reprovada'].includes(trip.situacao);
}

function tripBelongsToCurrentCoop(trip) {
  if (!currentUser?.cooperativaId) return false;
  return (trip.driver_ids || []).some((id) => driverBelongsToCooperativa(id, currentUser.cooperativaId));
}

function cooperativeDriversForTrip(trip) {
  return (trip.driver_ids || []).map((id) => drivers.find((d) => d.id === id)).filter((d) => d && driverBelongsToCooperativa(d, currentUser?.cooperativaId));
}

// C6: contadores de ATF/PCD da cooperativa logada, por veículo dela (sem canceladas/reprovadas).
function contadoresCoop(viagens) {
  const coopId = currentUser?.cooperativaId;
  const ativas = (viagens || []).filter((a) => !['cancelada', 'reprovada'].includes(a.situacao));
  const enviados = (a) => cooperativeDriversForTrip(a).map((d) => d.id).filter((did) => lvTemControle(a) ? lvEnvio(a, did) : !!a.atf_cooperativa_enviado_em);
  const atfReq = ativas.filter((a) => enviados(a).length);
  const atfEmit = atfReq.filter((a) => enviados(a).every((did) => lvAtf(a, did) === 'aceita'));
  const atfNeg = atfReq.filter((a) => enviados(a).some((did) => lvAtf(a, did) === 'rejeitada'));
  const pcdMeu = ativas.filter((a) => (a.pca_count || 0) > 0 && a.pcd_cooperativa_enviado_em && (a.pcd_coop_id ? a.pcd_coop_id === coopId : true));
  return {
    atfReq: atfReq.length, atfEmit: atfEmit.length, atfNeg: atfNeg.length,
    pcdReq: pcdMeu.length, pcdConf: pcdMeu.filter((a) => a.pcd_cooperativa_confirmado_em).length,
    pcdNeg: pcdMeu.filter((a) => a.pcd_cooperativa_response === 'negada' && !a.pcd_cooperativa_confirmado_em).length,
  };
}

function limparFiltrosCoop() {
  const data = document.getElementById('coopFiltroData'); if (data) data.value = '';
  const unidade = document.getElementById('coopFiltroUnidade'); if (unidade) unidade.value = '';
  renderPendenciasCoop();
}

function populateCoopFilters() { populateUnidadeFilterSelect('coopFiltroUnidade'); }

// Filtros (data, unidade, motorista) das telas da cooperativa.
function coopMotoristasDaCooperativa() {
  return drivers.filter((d) => driverBelongsToCooperativa(d, currentUser?.cooperativaId)).sort((x, y) => String(x.name || '').localeCompare(String(y.name || ''), 'pt-BR'));
}
function popularFiltrosCoop(prefixo) {
  populateUnidadeFilterSelect(prefixo + 'FiltroUnidade');
  const sel = document.getElementById(prefixo + 'FiltroMotorista');
  if (sel) { const atual = sel.value; sel.innerHTML = '<option value="">Todos</option>' + coopMotoristasDaCooperativa().map((d) => `<option value="${d.id}">${escapeHtml(d.name)}${driverVehicle(d.id)?.plate ? ' · ' + escapeHtml(driverVehicle(d.id).plate) : ''}</option>`).join(''); sel.value = atual; }
}
function filtroCoopPassa(prefixo, a) {
  const data = document.getElementById(prefixo + 'FiltroData')?.value || '';
  const periodo = document.getElementById(prefixo + 'FiltroPeriodo')?.value || '';
  const unidade = document.getElementById(prefixo + 'FiltroUnidade')?.value || '';
  const motorista = document.getElementById(prefixo + 'FiltroMotorista')?.value || '';
  let dataOk = !data || a.trip_date === data;
  if (periodo === 'semana' || periodo === 'mes') {
    const ref = data ? new Date(data + 'T00:00') : new Date();
    const t = new Date(a.trip_date + 'T00:00');
    if (periodo === 'semana') { const ini = new Date(ref); ini.setDate(ref.getDate() - ref.getDay()); ini.setHours(0, 0, 0, 0); const fim = new Date(ini); fim.setDate(ini.getDate() + 6); dataOk = t >= ini && t <= fim; }
    else dataOk = t.getFullYear() === ref.getFullYear() && t.getMonth() === ref.getMonth();
  }
  return dataOk && (!unidade || origemFiltroId(a) === unidade) && (!motorista || (a.driver_ids || []).includes(motorista));
}
function coopDataRapida(prefixo, dias, render) {
  const d = new Date(); d.setDate(d.getDate() + dias);
  const el = document.getElementById(prefixo + 'FiltroData'); if (el) el.value = fmtDate(d);
  render();
}
function limparFiltrosCoop(prefixo, render) {
  ['FiltroData', 'FiltroPeriodo', 'FiltroUnidade', 'FiltroMotorista', 'FiltroTipo', 'FiltroSituacao'].forEach((k) => { const e = document.getElementById(prefixo + k); if (e) e.value = ''; });
  const oc = document.getElementById(prefixo + 'OcultarPassadas'); if (oc) oc.checked = true;
  render();
}
const coopFmtData = (iso) => (iso ? new Date(String(iso).length <= 10 ? iso + 'T00:00' : iso).toLocaleDateString('pt-BR') : '');

// Situação do pedido de ATF desta cooperativa (por veículo, quando houver controle por veículo).
function coopAtfInfo(a) {
  const ds = cooperativeDriversForTrip(a);
  if (lvTemControle(a)) {
    const enviados = ds.filter((d) => lvEnvio(a, d.id));
    if (!enviados.length) return { pedido: false };
    const m = lvMapa(a); const st = enviados.map((d) => lvAtf(a, d.id));
    const envio = enviados.map((d) => lvEnvio(a, d.id)).sort()[0];
    if (st.every((x) => x === 'aceita')) return { pedido: true, status: 'emitida', data: enviados.map((d) => lvAtfData(a, d.id)).filter(Boolean).sort().at(-1), envio };
    if (st.some((x) => x === 'rejeitada') && !st.some((x) => !x)) { const d = enviados.find((x) => lvAtf(a, x.id) === 'rejeitada'); return { pedido: true, status: 'recusada', data: m[d.id]?.atf_em || a.atf_cooperativa_response_at, motivo: m[d.id]?.atf_obs || '', envio }; }
    return { pedido: true, status: 'pendente', envio };
  }
  const pedido = !!a.atf_cooperativa_enviado_em || ['aguardando', 'emitida'].includes(a.atf_status);
  if (!pedido) return { pedido: false };
  if (a.atf_status === 'emitida') return { pedido: true, status: 'emitida', data: a.atf_emitida_em || a.atf_cooperativa_response_at, envio: a.atf_cooperativa_enviado_em };
  const recusada = a.atf_cooperativa_response === 'rejeitada' && (!a.atf_cooperativa_enviado_em || String(a.atf_cooperativa_response_at || '') >= String(a.atf_cooperativa_enviado_em));
  if (recusada) return { pedido: true, status: 'recusada', data: a.atf_cooperativa_response_at, envio: a.atf_cooperativa_enviado_em };
  return { pedido: true, status: 'pendente', envio: a.atf_cooperativa_enviado_em };
}
// Situação do pedido de transporte PCD para esta cooperativa.
function coopPcdInfo(a) {
  const minhaCoop = cooperativaById(currentUser?.cooperativaId);
  const paraMim = a.pcd_coop_id ? a.pcd_coop_id === currentUser?.cooperativaId : minhaCoop?.opera_pcd !== false;
  if (!((a.pca_count || 0) > 0 && a.pcd_cooperativa_enviado_em && paraMim)) return { pedido: false };
  if (a.pcd_cooperativa_confirmado_em) return { pedido: true, status: 'confirmado', data: a.pcd_cooperativa_confirmado_em, envio: a.pcd_cooperativa_enviado_em };
  const recusada = a.pcd_cooperativa_response === 'negada' && String(a.pcd_cooperativa_response_at || '') >= String(a.pcd_cooperativa_enviado_em || '');
  if (recusada) return { pedido: true, status: 'recusado', data: a.pcd_cooperativa_response_at, envio: a.pcd_cooperativa_enviado_em };
  return { pedido: true, status: 'pendente', envio: a.pcd_cooperativa_enviado_em };
}
function coopAtfTexto(a) {
  const i = coopAtfInfo(a);
  if (!i.pedido) return escapeHtml(ATF_LABELS[a.atf_status] || a.atf_status || 'não informado');
  if (i.status === 'emitida') return `<span class="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">Emitida${i.data ? ' em ' + coopFmtData(i.data) : ''}</span>`;
  if (i.status === 'recusada') return `<span class="rounded-full bg-red-100 px-2 py-0.5 font-bold text-red-700">Recusada${i.data ? ' em ' + coopFmtData(i.data) : ''}</span>`;
  return '<span class="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-800">Aguardando emissão</span>';
}
function coopPcdTexto(a) {
  const i = coopPcdInfo(a);
  if (!i.pedido) return '<span class="text-slate-500">não encaminhado à cooperativa</span>';
  if (i.status === 'confirmado') return `<span class="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">Confirmado${i.data ? ' em ' + coopFmtData(i.data) : ''}</span>`;
  if (i.status === 'recusado') return `<span class="rounded-full bg-red-100 px-2 py-0.5 font-bold text-red-700">Recusado${i.data ? ' em ' + coopFmtData(i.data) : ''}</span>`;
  return '<span class="rounded-full bg-blue-100 px-2 py-0.5 font-bold text-blue-700">Aguardando confirmação</span>';
}

function renderSolicitacoesCoop() {
  const box = document.getElementById('solicitacoesCoopLista'); if (!box) return;
  popularFiltrosCoop('sc');
  // Ocultar passadas: hoje continua; com data escolhida no filtro, a viagem aparece.
  const ocultarSc = !document.getElementById('scFiltroData')?.value && document.getElementById('scOcultarPassadas')?.checked !== false;
  const hojeSc = fmtDate(new Date());
  const rows = getVisibleAgenda().filter(viagemConfirmadaParaMotorista).filter((a) => filtroCoopPassa('sc', a) && (!ocultarSc || String(a.trip_date || '') >= hojeSc)).sort((a, b) => `${a.trip_date}${a.departure_time}`.localeCompare(`${b.trip_date}${b.departure_time}`));
  box.innerHTML = rows.length ? rows.map((a) => {
    const escalados = cooperativeDriversForTrip(a).map((d) => `${escapeHtml(d.name)}${driverVehicle(d.id)?.plate ? ` · ${escapeHtml(driverVehicle(d.id).plate)}` : ''}`).join('<br>');
    const pcd = (a.pca_count || 0) > 0 ? `<p class="mt-1 text-xs text-slate-600"><b class="text-blue-700">PCD:</b> ${a.pca_count} estudante(s) + ${a.apoio_count || 0} apoio(s) · ${coopPcdTexto(a)}</p>` : '';
    return `<article class="rounded-xl border-l-4 border-emerald-500 bg-white p-4 shadow-sm"><div class="text-sm font-bold text-slate-800">${new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR')} · ${horaComH(a.departure_time)} → ${horaComH(a.return_time)}</div><h3 class="mt-2 font-bold">${escapeHtml(originName(a))} → ${escapeHtml(a.destination || '-')}</h3><p class="mt-1 text-xs text-slate-500">${escapeHtml(originAddress(a) || '-')}<br>${escapeHtml(a.destination_address || a.city || '-')}</p><p class="mt-3 text-sm"><strong>Motorista(s) da cooperativa:</strong><br>${escalados || 'A definir'}</p><p class="mt-2 text-xs text-slate-600">${totalPassengers(a)} passageiros · <b class="text-amber-800">ATF:</b> ${coopAtfTexto(a)}</p>${pcd}</article>`;
  }).join('') : '<p class="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">Nenhuma viagem confirmada atribuída à cooperativa.</p>';
}

// Tela "ATF e PCD": todos os pedidos de ATF e transporte PCD da cooperativa (pendentes,
// emitidos/confirmados e recusados), com listagens, arquivos e as mesmas ações de Pendências.
function telaAtivaCoop(nome) { return !!document.getElementById('screen-' + nome)?.classList.contains('active-screen'); }
async function renderAtfPcdCoop() {
  const box = document.getElementById('atfPcdCoopLista'); if (!box) return;
  const pend = document.getElementById('pendenciasCoopLista'); if (pend) pend.innerHTML = ''; // evita campos PCD duplicados
  if (!validationTargets.length) await loadValidationConfig();
  popularFiltrosCoop('apc');
  const tipoF = document.getElementById('apcFiltroTipo')?.value || '';
  const sitF = document.getElementById('apcFiltroSituacao')?.value || '';
  const ocultar = document.getElementById('apcOcultarPassadas')?.checked !== false;
  const hoje = fmtDate(new Date());
  const base = getVisibleAgenda().filter((a) => viagemConfirmadaParaMotorista(a) && filtroCoopPassa('apc', a) && (!ocultar || String(a.trip_date || '') >= hoje));
  const grupo = (st) => (['emitida', 'confirmado'].includes(st) ? 'ok' : ['recusada', 'recusado'].includes(st) ? 'recusada' : 'pendente');
  const itens = [];
  base.forEach((a) => {
    const atf = coopAtfInfo(a); if (atf.pedido && tipoF !== 'pcd') itens.push({ a, tipo: 'atf', info: atf });
    const pcd = coopPcdInfo(a); if (pcd.pedido && tipoF !== 'atf') itens.push({ a, tipo: 'pcd', info: pcd });
  });
  const lista = itens.filter((it) => !sitF || grupo(it.info.status) === sitF).sort((x, y) => `${x.a.trip_date}${x.a.departure_time}${x.tipo}`.localeCompare(`${y.a.trip_date}${y.a.departure_time}${y.tipo}`));
  const contagem = {}, arquivos = {};
  const ids = [...new Set(lista.filter((it) => it.tipo === 'atf').map((it) => it.a.id))];
  if (ids.length) {
    if (sb) {
      const [pass, files] = await Promise.all([
        sb.from('excursion_passengers').select('excursion_id,nome,driver_id').in('excursion_id', ids),
        sb.from('excursion_listagem_files').select('*').in('excursion_id', ids).order('created_at'),
      ]);
      const daCoop = (excId, did) => { const t = agenda.find((x) => x.id === excId); return !did || !t || cooperativeDriversForTrip(t).some((d) => d.id === did); };
      (pass.data || []).forEach((p) => { if (String(p.nome || '').trim() && daCoop(p.excursion_id, p.driver_id)) contagem[p.excursion_id] = (contagem[p.excursion_id] || 0) + 1; });
      (files.data || []).forEach((f) => { if (daCoop(f.excursion_id, f.driver_id)) (arquivos[f.excursion_id] = arquivos[f.excursion_id] || []).push(f); });
    } else {
      ids.forEach((id) => { const a = agenda.find((x) => x.id === id); contagem[id] = (a?.passengers || []).filter((p) => String(p.nome || '').trim()).length; arquivos[id] = a?.listagem_files || []; });
    }
  }
  const btn = 'rounded-lg border px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50';
  const linkDownload = (f) => { const id = f.drive_file_id || (String(f.drive_url || '').match(/\/d\/([^/]+)/)?.[1]); return id ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}` : (f.drive_url || ''); };
  const card = ({ a, tipo, info }) => {
    const pcdCard = tipo === 'pcd';
    const motoristas = cooperativeDriversForTrip(a).map((d) => { const v = driverVehicle(d.id); return `${escapeHtml(d.name)}${v?.plate ? ` · ${escapeHtml(v.plate)}` : ''}${v?.capacity ? ` · ${escapeHtml(v.capacity)} lugares` : ''}`; }).join(' / ');
    const qtd = contagem[a.id] || 0;
    const g = grupo(info.status);
    const tipoPill = pcdCard ? '<span class="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-extrabold text-blue-700">♿ PCD</span>' : '<span class="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-extrabold text-amber-800">📄 ATF</span>';
    const stPill = g === 'ok' ? `<span class="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">${pcdCard ? 'Confirmado' : 'Emitida'}${info.data ? ' em ' + coopFmtData(info.data) : ''}</span>`
      : g === 'recusada' ? `<span class="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-bold text-red-700">${pcdCard ? 'Recusado' : 'Recusada'}${info.data ? ' em ' + coopFmtData(info.data) : ''}</span>`
      : `<span class="rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-bold text-orange-800">${pcdCard ? 'Aguardando confirmação' : 'Aguardando emissão'}</span>`;
    const borda = g === 'ok' ? 'border-l-emerald-500' : g === 'recusada' ? 'border-l-red-500' : (pcdCard ? 'border-l-blue-500' : 'border-l-amber-500');
    let listaBtns = `<button onclick="verListagemCoop('${a.id}','${tipo}')" class="${btn}">👁 Ver ${pcdCard ? 'lista PCD' : 'listagem'}</button>`;
    if (pcdCard || qtd) listaBtns += `<button onclick="exportCoopList('${a.id}','${tipo}','pdf')" class="${btn}">⬇ PDF</button><button onclick="exportCoopList('${a.id}','${tipo}','excel')" class="${btn}">⬇ Excel</button>`;
    if (!pcdCard) listaBtns += (arquivos[a.id] || []).filter((f) => urlSegura(f.drive_url)).map((f) => { const placa = f.driver_id ? ` (${escapeHtml(lvPlaca(f.driver_id))})` : ''; return `<a href="${escapeHtml(urlSegura(f.drive_url))}" target="_blank" rel="noopener" class="${btn} border-blue-200 text-blue-700" title="${escapeHtml(f.filename || '')}">🔗 Abrir arquivo${placa}</a><a href="${escapeHtml(linkDownload(f))}" target="_blank" rel="noopener" class="${btn}">⬇ Baixar${placa}</a>`; }).join('');
    const acoes = g !== 'pendente' ? '' : (pcdCard
      ? `<div class="mt-3 grid gap-2 md:grid-cols-2"><input id="pcdVeiculo-${a.id}" placeholder="Veículo (opcional)" class="border rounded-lg px-3 py-2 text-sm"><input id="pcdMotorista-${a.id}" placeholder="Motorista (opcional)" class="border rounded-lg px-3 py-2 text-sm"></div><div class="mt-3 flex flex-wrap gap-2"><button onclick="confirmarPcdCoop('${a.id}')" class="rounded-lg bg-blue-600 px-3 py-2 text-sm font-bold text-white">Confirmar atendimento</button>${dicaHtml('coop_pcd')}<button onclick="rejeitarPcdCoop('${a.id}')" class="rounded-lg border border-red-200 px-3 py-2 text-sm font-bold text-red-700">Recusar</button></div>`
      : `<div class="mt-3 flex flex-wrap gap-2"><button onclick="aceitarAtfCoop('${a.id}')" class="rounded-lg bg-amber-500 px-3 py-2 text-sm font-bold text-white">Aprovar e emitir ATF</button>${dicaHtml('coop_atf')}<button onclick="rejeitarAtfCoop('${a.id}')" class="rounded-lg border border-red-200 px-3 py-2 text-sm font-bold text-red-700">Reprovar</button></div>`);
    const detalhe = pcdCard ? `${a.pca_count || 0} estudante(s) PCD + ${a.apoio_count || 0} apoio(s)` : (qtd ? `${qtd} passageiros na listagem` : 'listagem em arquivo ou ainda não digitada');
    return `<article class="coop-card rounded-xl border border-slate-200 border-l-4 ${borda} bg-white p-4 shadow-sm" style="border-left-color:${pcdCard ? '#6d28d9' : '#a16207'}"><div class="flex flex-wrap gap-2">${tipoPill}${stPill}</div>
      <div class="mt-2 text-sm font-bold text-slate-800">${a.trip_date ? new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'} · ${horaComH(a.departure_time)} → ${horaComH(a.return_time)}</div>
      <h3 class="mt-1 font-bold text-slate-800">${escapeHtml(originName(a))} <span class="text-slate-400">→</span> ${escapeHtml(a.destination || '-')}</h3>
      <div class="coop-motorista"><span>Motorista(s)</span><b>${motoristas || 'não informado'}</b></div>
      <p class="mt-1 text-xs text-slate-600">${detalhe}${info.envio ? ` · pedido em ${coopFmtData(info.envio)}` : ''}${info.motivo ? `<br><b>Motivo:</b> ${escapeHtml(info.motivo)}` : ''}</p>
      <div class="mt-3 flex flex-wrap gap-2">${listaBtns}</div>${acoes}</article>`;
  };
  box.innerHTML = lista.length ? lista.map(card).join('') : '<p class="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500 md:col-span-2 xl:col-span-3">Nenhum pedido de ATF ou PCD encontrado com esses filtros.</p>';
  safeIcons();
}

// Visualizar a listagem (ATF: passageiros dos veículos desta cooperativa · PCD: estudantes e apoios).
async function verListagemCoop(id, tipo) {
  const a = agenda.find((x) => x.id === id); if (!a) return;
  let linhas = [];
  if (tipo === 'pcd') {
    const st = await getExcursionPcdStudents(id);
    linhas = st.map((p, i) => `<tr><td class="px-2 py-1">${i + 1}</td><td class="px-2 py-1">${escapeHtml(p.nome_aluno || '-')}</td><td class="px-2 py-1">${escapeHtml(p.documento_aluno || '-')}</td><td class="px-2 py-1">${p.cadeirante ? 'Sim' : 'Não'}</td><td class="px-2 py-1">${escapeHtml(p.nome_apoio || '-')}</td><td class="px-2 py-1">${escapeHtml(p.documento_apoio || '-')}</td></tr>`);
  } else {
    const meus = new Set(cooperativeDriversForTrip(a).map((d) => d.id));
    let pass = [];
    if (sb) { const { data } = await sb.from('excursion_passengers').select('nome,documento,tipo_documento,driver_id').eq('excursion_id', id).order('created_at'); pass = data || []; }
    else pass = a.passengers || [];
    linhas = pass.filter((p) => String(p.nome || '').trim() && (!p.driver_id || meus.has(p.driver_id))).map((p, i) => `<tr><td class="px-2 py-1">${i + 1}</td><td class="px-2 py-1">${escapeHtml(p.nome)}</td><td class="px-2 py-1">${escapeHtml(p.documento || '-')}</td><td class="px-2 py-1">${escapeHtml(p.driver_id ? lvPlaca(p.driver_id) : '-')}</td></tr>`);
  }
  const cab = tipo === 'pcd' ? '<th class="px-2 py-1">Nº</th><th class="px-2 py-1">Estudante</th><th class="px-2 py-1">Documento</th><th class="px-2 py-1">Cadeirante</th><th class="px-2 py-1">Apoio</th><th class="px-2 py-1">Documento</th>' : '<th class="px-2 py-1">Nº</th><th class="px-2 py-1">Passageiro</th><th class="px-2 py-1">Documento</th><th class="px-2 py-1">Veículo</th>';
  document.getElementById('verListagemCoopModal')?.remove();
  const m = document.createElement('div'); m.id = 'verListagemCoopModal'; m.className = 'fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4';
  m.onclick = (e) => { if (e.target === m) m.remove(); };
  m.innerHTML = `<div class="w-full max-w-3xl max-h-[85vh] overflow-auto rounded-xl bg-white p-5 shadow-xl"><div class="flex items-start justify-between gap-3"><div><h3 class="font-bold text-slate-800">${tipo === 'pcd' ? '♿ Lista PCD' : '📋 Listagem de passageiros'}</h3><p class="text-xs text-slate-500">${escapeHtml(originName(a))} → ${escapeHtml(a.destination || '-')} · ${a.trip_date ? new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'} · ${horaComH(a.departure_time)}</p></div><button onclick="document.getElementById('verListagemCoopModal').remove()" class="rounded-lg border px-3 py-1 text-sm">✕</button></div>
    ${linhas.length ? `<table class="mt-4 w-full text-sm"><thead class="bg-slate-100 text-left text-xs">${cab}</thead><tbody class="divide-y">${linhas.join('')}</tbody></table>` : '<p class="mt-4 rounded-lg bg-slate-50 p-4 text-center text-sm text-slate-500">Nenhum nome digitado. Se a escola enviou arquivo, use “Abrir arquivo”.</p>'}
    <div class="mt-4 flex justify-end gap-2"><button onclick="exportCoopList('${a.id}','${tipo}','pdf')" class="rounded-lg border px-3 py-2 text-xs font-bold">⬇ PDF</button><button onclick="exportCoopList('${a.id}','${tipo}','excel')" class="rounded-lg border px-3 py-2 text-xs font-bold">⬇ Excel</button></div></div>`;
  document.body.appendChild(m);
}

let coopFila = ''; // Pendências da cooperativa: '' (todas), 'atf' ou 'pcd'
async function renderPendenciasCoop() {
  if (telaAtivaCoop('atfpcdcoop')) return renderAtfPcdCoop();
  const box = document.getElementById('pendenciasCoopLista'); if (!box) return;
  const apc = document.getElementById('atfPcdCoopLista'); if (apc) apc.innerHTML = ''; // evita campos PCD duplicados
  if (!validationTargets.length) await loadValidationConfig(); // nome do público-alvo nos cards
  populateCoopFilters();
  const data = document.getElementById('coopFiltroData')?.value || '';
  const unidade = document.getElementById('coopFiltroUnidade')?.value || '';
  const rows = getVisibleAgenda().filter((a) => (!data || a.trip_date === data) && (!unidade || origemFiltroId(a) === unidade) && viagemConfirmadaParaMotorista(a));
  // Recusa da cooperativa tira o card; um novo envio do Admin (posterior à recusa) o traz de volta.
  const recusadaAtf = (a) => a.atf_cooperativa_response === 'rejeitada' && (!a.atf_cooperativa_enviado_em || String(a.atf_cooperativa_response_at || '') >= String(a.atf_cooperativa_enviado_em));
  const recusadaPcd = (a) => a.pcd_cooperativa_response === 'negada' && (!a.pcd_cooperativa_enviado_em || String(a.pcd_cooperativa_response_at || '') >= String(a.pcd_cooperativa_enviado_em));
  // Controle por veículo: card somente quando o veículo da cooperativa foi enviado e ainda não respondido.
  const atfPendente = (a) => lvTemControle(a)
    ? a.atf_status !== 'emitida' && cooperativeDriversForTrip(a).some((d) => lvEnvio(a, d.id) && !lvAtf(a, d.id))
    : a.atf_status === 'aguardando' && !recusadaAtf(a);
  const atf = rows.filter(atfPendente);
  // C2: pedido PCD só para a cooperativa escolhida pelo Admin (e que opera PCD).
  const minhaCoop = cooperativaById(currentUser?.cooperativaId);
  const pcdParaMim = (a) => a.pcd_coop_id ? a.pcd_coop_id === currentUser?.cooperativaId : minhaCoop?.opera_pcd !== false;
  const pcd = rows.filter((a) => (a.pca_count || 0) > 0 && a.pcd_cooperativa_enviado_em && !a.pcd_cooperativa_confirmado_em && !recusadaPcd(a) && pcdParaMim(a));

  // Lista digitada (contagem) x arquivo anexado, por viagem.
  const contagem = {}, arquivos = {};
  const ids = atf.map((a) => a.id);
  if (ids.length) {
    if (sb) {
      const [pass, files] = await Promise.all([
        sb.from('excursion_passengers').select('excursion_id,nome,driver_id').in('excursion_id', ids),
        sb.from('excursion_listagem_files').select('*').in('excursion_id', ids).order('created_at'),
      ]);
      // Somente passageiros/arquivos dos veículos desta cooperativa.
      const daCoop = (excId, did) => { const t = atf.find((a) => a.id === excId); return !did || !t || cooperativeDriversForTrip(t).some((d) => d.id === did); };
      (pass.data || []).forEach((p) => { if (String(p.nome || '').trim() && daCoop(p.excursion_id, p.driver_id)) contagem[p.excursion_id] = (contagem[p.excursion_id] || 0) + 1; });
      (files.data || []).forEach((f) => { if (daCoop(f.excursion_id, f.driver_id)) (arquivos[f.excursion_id] = arquivos[f.excursion_id] || []).push(f); });
    } else {
      atf.forEach((a) => { contagem[a.id] = (a.passengers || []).filter((p) => String(p.nome || '').trim()).length; arquivos[a.id] = a.listagem_files || []; });
    }
  }

  const btn = 'rounded-lg border px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50';
  const linkDownload = (f) => {
    const id = f.drive_file_id || (String(f.drive_url || '').match(/\/d\/([^/]+)/)?.[1]);
    return id ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}` : (f.drive_url || '');
  };
  const makeCard = (a, tipo) => {
    const pcdCard = tipo === 'pcd';
    const motoristas = cooperativeDriversForTrip(a).map((d) => { const v = driverVehicle(d.id); return `${escapeHtml(d.name)}${v?.plate ? ` · ${escapeHtml(v.plate)}` : ''}${v?.capacity ? ` · ${escapeHtml(v.capacity)} lugares` : ''}`; }).join(' / ');
    const destinoEnd = [a.destination_address, a.city].filter(Boolean).join(', ');
    const qtd = contagem[a.id] || 0;
    const extra = pcdCard
      ? ` · ${a.pca_count || 0} estudante(s) PCD + ${a.apoio_count || 0} apoio(s)`
      : (qtd ? ` · ${qtd} passageiros` : '');
    // C7: lista digitada e arquivo anexado aparecem juntos (veículos com métodos diferentes).
    let listaBtns = '';
    if (pcdCard || qtd) {
      listaBtns = `<button onclick="exportCoopList('${a.id}','${tipo}','pdf')" class="${btn}">⬇ PDF</button><button onclick="exportCoopList('${a.id}','${tipo}','excel')" class="${btn}">⬇ Excel</button>`;
    }
    if (!pcdCard && (arquivos[a.id] || []).length) {
      listaBtns += (arquivos[a.id] || []).filter((f) => urlSegura(f.drive_url)).map((f) => { const placa = f.driver_id ? ` (${escapeHtml(lvPlaca(f.driver_id))})` : ''; return `<a href="${escapeHtml(urlSegura(f.drive_url))}" target="_blank" rel="noopener" class="${btn} border-blue-200 text-blue-700" title="${escapeHtml(f.filename || '')}">🔗 Abrir listagem${placa}</a><a href="${escapeHtml(linkDownload(f))}" target="_blank" rel="noopener" class="${btn} border-blue-200 text-blue-700">⬇ Baixar${placa}</a>`; }).join('');
    }
    const acoes = pcdCard
      ? `<div class="mt-3 grid gap-2 md:grid-cols-2"><input id="pcdVeiculo-${a.id}" placeholder="Veículo (opcional)" class="border rounded-lg px-3 py-2 text-sm"><input id="pcdMotorista-${a.id}" placeholder="Motorista (opcional)" class="border rounded-lg px-3 py-2 text-sm"></div><div class="mt-3 flex flex-wrap gap-2"><button onclick="confirmarPcdCoop('${a.id}')" class="rounded-lg bg-blue-600 px-3 py-2 text-sm font-bold text-white">Confirmar atendimento</button>${dicaHtml('coop_pcd')}<button onclick="rejeitarPcdCoop('${a.id}')" class="rounded-lg border border-red-200 px-3 py-2 text-sm font-bold text-red-700">Recusar</button></div>`
      : `<div class="mt-3 flex flex-wrap gap-2"><button onclick="aceitarAtfCoop('${a.id}')" class="rounded-lg bg-amber-500 px-3 py-2 text-sm font-bold text-white">Aprovar e emitir ATF</button>${dicaHtml('coop_atf')}<button onclick="rejeitarAtfCoop('${a.id}')" class="rounded-lg border border-red-200 px-3 py-2 text-sm font-bold text-red-700">Reprovar</button></div>`;
    const tone = pcdCard ? 'border-blue-200 bg-blue-50/40' : 'border-amber-200 bg-amber-50/40';
    const badge = pcdCard ? '<span class="rounded-full bg-blue-100 px-3 py-1 text-sm font-extrabold text-blue-700">♿ Transporte e lista PCD</span>' : '<span class="rounded-full bg-amber-100 px-3 py-1 text-sm font-extrabold text-amber-800">🕒 ATF aguardando emissão</span>';
    return `<article class="coop-card rounded-xl border ${tone} p-4 shadow-sm" style="border-left-color:${pcdCard ? '#6d28d9' : '#a16207'}">${badge}
      <h3 class="mt-2 font-bold text-slate-800">${escapeHtml(originName(a))} <span class="text-slate-400">→</span> ${escapeHtml(a.destination || '-')}</h3>
      <div class="mt-1 text-sm"><b>${a.trip_date ? new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'}</b> | <b>${horaComH(a.departure_time)} → ${horaComH(a.return_time)}</b>${extra}</div>
      <p class="mt-1 text-sm font-semibold text-violet-700">Público-alvo: ${escapeHtml(publicoAlvoLabel(a.validation_target_id || a.publico_alvo))}</p>
      <div class="mt-1 text-sm"><b>Origem:</b> ${escapeHtml(originName(a))}${originAddress(a) ? ` <span class="text-xs text-slate-500">→ ${escapeHtml(originAddress(a))}</span>` : ''}</div>
      <div class="text-sm"><b>Destino:</b> ${escapeHtml(a.destination || '-')}${destinoEnd ? ` <span class="text-xs text-slate-500">→ ${escapeHtml(destinoEnd)}</span>` : ''}</div>
      <div class="coop-motorista"><span>Motorista(s) escalado(s)</span><b>${motoristas || 'não informado'}</b></div>
    </article><div class="coop-card -mt-3 rounded-b-xl border border-t-0 bg-white px-4 pb-4 pt-5 shadow-sm" style="border-left-color:${pcdCard ? '#6d28d9' : '#a16207'}">${listaBtns ? `<div class="flex flex-wrap gap-2">${listaBtns}</div>` : ''}${acoes}</div>`;
  };
  const blocoAtf = pendenciaBloco('ATF para emissão', 'Solicitações que aguardam a confirmação de emissão pela cooperativa.', atf.map((a) => makeCard(a, 'atf')), '📄', 'amber');
  const blocoPcd = pendenciaBloco('Transporte e listagem PCD', 'Atendimentos adaptados encaminhados para confirmação.', pcd.map((a) => makeCard(a, 'pcd')), '♿', 'blue');
  box.innerHTML = (coopFila === 'atf' ? blocoAtf : coopFila === 'pcd' ? blocoPcd : blocoAtf + blocoPcd);
  const navCoop = document.getElementById('pendenciasCoopNav');
  if (navCoop) {
    const item = (f, label, n) => `<button type="button" class="${coopFila === f ? 'on' : ''}" onclick="coopFila='${f}';renderPendenciasCoop()">${label}<span>${n}</span></button>`;
    navCoop.innerHTML = item('', 'Todas', atf.length + pcd.length) + item('atf', 'ATF para emissão', atf.length) + item('pcd', 'Transporte e listagem PCD', pcd.length);
  }
  safeIcons();
}

// Aviso por e-mail ao setor quando a cooperativa confirma a ATF ou o transporte PCD
// (mesmo padrão do e-mail de preenchimento de listagem). Destino: e-mail do setor
// cadastrado em Admin › Cooperativas › Envio de e-mail.
async function avisarSetorRespostaCoop(id, tipo, { resultado = null, recusa = false, motivo = '' } = {}) {
  const destino = appSettings.email_copia_setor || appSettings.remetente_email || '';
  const a = agenda.find((x) => x.id === id);
  if (!a) return null;
  if (!destino) { ultimoErroEnvioAutomatico = 'e-mail do setor não cadastrado'; return false; }
  const pcd = tipo === 'pcd';
  const coop = resultado?.cooperativa || cooperativaById(currentUser?.cooperativaId)?.name || 'a cooperativa';
  const quem = currentUser?.user_metadata?.full_name || currentUser?.email || '';
  const agora = new Date();
  const data = a.trip_date ? new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const origem = `${originName(a) || '-'}${originAddress(a) ? ' - ' + originAddress(a) : ''}${originCity(a) ? ' - ' + originCity(a) : ''}`;
  const destinoViagem = `${a.destination || '-'}${a.destination_address ? ' - ' + a.destination_address : ''}${a.city ? ' - ' + a.city : ''}`;
  const motoristas = cooperativeDriversForTrip(a).map((d) => { const v = driverVehicle(d.id); return `${d.name}${v?.plate ? ' · ' + v.plate : ''}${v?.capacity ? ' · ' + v.capacity + ' lugares' : ''}`; }).join(' / ') || '-';
  // C4: mensagem por cooperativa (veículos dela e, se houver, cooperativas que ainda faltam).
  const titulo = recusa ? (pcd ? `Transporte PCD recusado (${coop})` : `ATF recusada (${coop})`) : (pcd ? `Transporte PCD confirmado (${coop})` : `ATF emitida (${coop})`);
  const assunto = `Bora Lá - ${titulo} - ${a.destination || '-'} - ${data}`;
  const pendentes = Array.isArray(resultado?.pendentes) ? resultado.pendentes : [];
  const quando = `${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  const intro = recusa
    ? (pcd ? `A cooperativa ${coop} informou, pelo sistema Bora Lá, que não atenderá o transporte em veículo adaptado da viagem abaixo.` : `A cooperativa ${coop} informou, pelo sistema Bora Lá, que não emitirá a ATF da viagem abaixo.`)
    : pcd
      ? `A cooperativa ${coop} confirmou, pelo sistema Bora Lá, o atendimento em veículo adaptado da viagem abaixo.`
      : `A cooperativa ${coop} emitiu, pelo sistema Bora Lá, a ATF ${resultado?.placas ? `dos veículos ${resultado.placas}` : 'da viagem abaixo'}.${pendentes.length ? ` Aguardando ATF de: ${pendentes.map((x) => `${x.cooperativa} (${x.veiculos} veículo${Number(x.veiculos) > 1 ? 's' : ''})`).join(', ')}.` : ''}`;
  const veicPcd = [document.getElementById(`pcdVeiculo-${id}`)?.value?.trim(), document.getElementById(`pcdMotorista-${id}`)?.value?.trim()].filter(Boolean).join(' · ');
  const linhas = [
    ['Origem', origem], ['Destino', destinoViagem], ['Data', data],
    ['Saída', `${hhmm(a.departure_time)}h - Retorno: ${hhmm(a.return_time)}h`],
    ...(pcd ? [['Estudantes PCD', `${a.pca_count || 0} + ${a.apoio_count || 0} apoio(s)`]] : [['Motorista(s)', motoristas]]),
    ...(pcd && veicPcd && !recusa ? [['Veículo / motorista informados', veicPcd]] : []),
    ...(recusa ? [['Motivo da recusa', motivo || '-']] : []),
  ];
  const declaracao = pcd
    ? 'Conforme declarado no aceite, a execução do atendimento é de inteira responsabilidade da cooperativa, e a SEMED considera este aceite como confirmação do atendimento.'
    : 'Conforme declarado no aceite, a emissão e a regularidade da ATF são de inteira responsabilidade da cooperativa, e a SEMED considera este aceite como comprovação de emissão do documento.';
  const confirmado = `${recusa ? 'Recusado' : 'Confirmado'} em ${quando}${quem ? `, por ${quem} (${coop})` : ''}.`;
  const texto = `${saudacaoEmailBrasilia()}\n\n${intro}\n\n${linhas.map(([k, v]) => k === 'Saída' ? `Saída: ${v}` : `${k}: ${v}`).join('\n')}\n\n${confirmado}${recusa ? '' : `\n\n${declaracao}`}\n\nBora Lá - Excursões / Semed Nova Lima`;
  const p = (t) => `<p style="margin:0 0 12px">${t}</p>`;
  const html = `<div style="max-width:720px;font-family:Arial,sans-serif;color:#0f172a;line-height:1.5;font-size:14px"><table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse"><tr><td style="width:46px;padding:0 10px 8px 0;vertical-align:middle"><img src="${escapeHtml(notificacaoViagensFaviconUrl())}" width="42" height="42" alt="Bora Lá" style="display:block;width:42px;height:42px;border:0"></td><td style="padding:0 0 8px;vertical-align:middle"><div style="font-size:18px;font-weight:700">Bora Lá | ${escapeHtml(titulo)}</div><div style="font-size:11px;color:#475569">SEMED Nova Lima</div></td></tr></table><div style="height:3px;background:#16a34a;margin:3px 0 16px"></div>`
    + p(saudacaoEmailBrasilia()) + p(escapeHtml(intro))
    + p(linhas.map(([k, v]) => k === 'Saída' ? `<strong>Saída:</strong> ${escapeHtml(hhmm(a.departure_time))}h - <strong>Retorno:</strong> ${escapeHtml(hhmm(a.return_time))}h` : `<strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}`).join('<br>'))
    + p(escapeHtml(confirmado))
    + (recusa ? '' : `<p style="margin:0 0 12px;font-size:12px;color:#475569;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:10px">${escapeHtml(declaracao)}</p>`)
    + '<p style="margin:18px 0 0">Bora Lá - Excursões / Semed Nova Lima</p></div>';
  return tentarEnviarEmailAutomatico(destino, assunto, texto, '', html);
}

// Janela de confirmação das respostas da cooperativa (ATF / PCD).
function confirmarRespostaCoop({ titulo, info = '', texto = '', tom = 'amber', botao = 'Confirmar', pedirMotivo = false, rotuloMotivo = 'Motivo *', placeholderMotivo = 'Ex.: veículo em manutenção na data' }) {
  return new Promise((resolve) => {
    const cores = { amber: ['#fffbeb', '#fde68a', '#f59e0b'], blue: ['#eff6ff', '#bfdbfe', '#2563eb'], red: ['#fff1f2', '#fecdd3', '#e11d48'] }[tom] || ['#fffbeb', '#fde68a', '#f59e0b'];
    const wrap = document.createElement('div');
    wrap.className = 'fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4';
    wrap.innerHTML = `<div class="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"><h4 class="text-base font-bold text-slate-900">${escapeHtml(titulo)}</h4>${info ? `<p class="mt-1 text-sm text-slate-600">${escapeHtml(info)}</p>` : ''}${texto ? `<p class="mt-3 rounded-lg p-3 text-xs leading-relaxed text-slate-700" style="background:${cores[0]};border:1px solid ${cores[1]}">${escapeHtml(texto)}</p>` : ''}${pedirMotivo ? `<label class="mt-3 block text-xs font-semibold text-slate-600">${escapeHtml(rotuloMotivo)}</label><textarea data-motivo rows="2" class="mt-1 w-full rounded-lg border px-3 py-2 text-sm" placeholder="${escapeHtml(placeholderMotivo)}"></textarea>` : ''}<div class="mt-4 flex justify-end gap-2"><button data-r="0" class="rounded-lg border px-4 py-2 text-sm font-semibold text-slate-700">Voltar</button><button data-r="1" class="rounded-lg px-4 py-2 text-sm font-bold text-white" style="background:${cores[2]}">${escapeHtml(botao)}</button></div></div>`;
    wrap.addEventListener('click', (e) => {
      const r = e.target?.dataset?.r; if (r === undefined) return;
      if (r === '1' && pedirMotivo) {
        const motivo = (wrap.querySelector('[data-motivo]')?.value || '').trim();
        if (!motivo) { toast('⚠️ Preencha o campo obrigatório.', true); return; }
        wrap.remove(); resolve({ motivo }); return;
      }
      wrap.remove(); resolve(r === '1');
    });
    document.body.appendChild(wrap);
  });
}
function infoViagemCoop(id) {
  const a = agenda.find((x) => x.id === id); if (!a) return '';
  const mot = cooperativeDriversForTrip(a).map((d) => `${d.name}${driverVehicle(d.id)?.plate ? ' · ' + driverVehicle(d.id).plate : ''}`).join(' / ');
  return `${a.destination || '-'} · ${a.trip_date ? new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'}${mot ? ' · ' + mot : ''}`;
}

// C11: trava cada viagem enquanto uma resposta da cooperativa está sendo gravada.
const respostaCoopEmAndamento = new Set();
async function comTravaCoop(id, fn) {
  if (respostaCoopEmAndamento.has(id)) return;
  respostaCoopEmAndamento.add(id);
  const botoes = [...document.querySelectorAll(`#pendenciasCoopLista button[onclick*="'${id}'"]`)];
  botoes.forEach((b) => { b.disabled = true; b.dataset.textoOriginal = b.textContent; b.classList.add('opacity-60', 'cursor-wait'); });
  try { await fn(); }
  finally {
    respostaCoopEmAndamento.delete(id);
    botoes.forEach((b) => { if (document.body.contains(b)) { b.disabled = false; b.classList.remove('opacity-60', 'cursor-wait'); } });
  }
}
function avisoEmailSetorCoop(enviado) {
  return enviado === false ? ` Resposta registrada, mas o e-mail ao setor não foi enviado${ultimoErroEnvioAutomatico ? ': ' + ultimoErroEnvioAutomatico : ''}. Avise o setor por outro meio.` : '';
}

async function aceitarAtfCoop(id) {
  if (!sb) { toast('⚠️ Este aceite precisa do Supabase.', true); return; }
  if (!await confirmarRespostaCoop({ titulo: 'Confirmar emissão da ATF?', info: infoViagemCoop(id), tom: 'amber', botao: 'Confirmar emissão',
    texto: 'Declaro, em nome desta cooperativa, que a Autorização de Tráfego (ATF) referente a esta viagem foi emitida, sendo sua emissão e regularidade de inteira responsabilidade da cooperativa. A Secretaria Municipal de Educação (SEMED) considerará este aceite como comprovação de emissão do documento.' })) return;
  await comTravaCoop(id, async () => {
    const { data, error } = await sb.rpc('agent_accept_atf', { p_excursion_id: id });
    if (error) { toast('❌ ' + error.message, true); return; }
    const resultado = data && typeof data === 'object' ? data : {};
    const enviado = await avisarSetorRespostaCoop(id, 'atf', { resultado });
    await loadAgenda(); await loadNotifications(); renderPendenciasCoop();
    const coop = resultado.cooperativa || cooperativaById(currentUser?.cooperativaId)?.name || 'cooperativa';
    toast(`✅ ATF emitida pela ${coop}${resultado.placas ? ' — veículos ' + resultado.placas : ''}.${resultado.todas === false ? ' Aguardando as demais cooperativas.' : ''}${avisoEmailSetorCoop(enviado)}`, enviado === false);
  });
}

async function confirmarPcdCoop(id) {
  if (!sb) { toast('⚠️ Esta confirmação precisa do Supabase.', true); return; }
  const tripPcd = agenda.find((x) => x.id === id);
  if (!await confirmarRespostaCoop({ titulo: 'Confirmar o transporte adaptado?', info: `${tripPcd?.destination || '-'} · ${tripPcd?.trip_date ? new Date(tripPcd.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'} · ${tripPcd?.pca_count || 0} estudante(s) PCD + ${tripPcd?.apoio_count || 0} apoio(s)`, tom: 'blue', botao: 'Confirmar atendimento',
    texto: 'Declaro, em nome desta cooperativa, que o atendimento em veículo adaptado para os estudantes relacionados está confirmado, sendo sua execução de inteira responsabilidade da cooperativa. A SEMED considerará este aceite como confirmação do atendimento.' })) return;
  await comTravaCoop(id, async () => {
    const veiculo = document.getElementById(`pcdVeiculo-${id}`)?.value.trim() || null;
    const motorista = document.getElementById(`pcdMotorista-${id}`)?.value.trim() || null;
    const { error } = await sb.rpc('agent_confirm_pcd', { p_excursion_id: id, p_vehicle: veiculo, p_driver: motorista });
    if (error) { toast('❌ ' + error.message, true); return; }
    const enviado = await avisarSetorRespostaCoop(id, 'pcd');
    await loadAgenda(); await loadNotifications(); renderPendenciasCoop();
    toast('✅ Atendimento PCD confirmado. Admin e unidade foram notificados.' + avisoEmailSetorCoop(enviado), enviado === false);
  });
}
async function rejeitarAtfCoop(id) {
  if (!sb) { toast('⚠️ Esta resposta precisa do Supabase.', true); return; }
  const resp = await confirmarRespostaCoop({ titulo: 'Recusar ATF', info: infoViagemCoop(id), tom: 'red', botao: 'Recusar', pedirMotivo: true });
  if (!resp) return;
  await comTravaCoop(id, async () => {
    const { error } = await sb.rpc('agent_reject_atf', { p_excursion_id: id, p_motivo: resp.motivo });
    if (error) { toast('❌ ' + error.message, true); return; }
    const enviado = await avisarSetorRespostaCoop(id, 'atf', { recusa: true, motivo: resp.motivo });
    await loadAgenda(); await loadNotifications(); renderPendenciasCoop();
    toast('ℹ️ Administrador notificado da recusa da ATF.' + avisoEmailSetorCoop(enviado), enviado === false);
  });
}
async function rejeitarPcdCoop(id) {
  if (!sb) { toast('⚠️ Esta resposta precisa do Supabase.', true); return; }
  const resp = await confirmarRespostaCoop({ titulo: 'Recusar o transporte adaptado', info: infoViagemCoop(id), tom: 'red', botao: 'Recusar', pedirMotivo: true });
  if (!resp) return;
  await comTravaCoop(id, async () => {
    const { error } = await sb.rpc('agent_reject_pcd', { p_excursion_id: id, p_motivo: resp.motivo });
    if (error) { toast('❌ ' + error.message, true); return; }
    const enviado = await avisarSetorRespostaCoop(id, 'pcd', { recusa: true, motivo: resp.motivo });
    await loadAgenda(); await loadNotifications(); renderPendenciasCoop();
    toast('ℹ️ Administrador notificado da recusa do transporte PCD.' + avisoEmailSetorCoop(enviado), enviado === false);
  });
}

// Deriva "precisa de contato com cooperativa" direto da viagem (destino fora de Nova
// Lima, ATF já emitida, ou tem aluno PCD) - extraída daqui pra ser reaproveitada tanto
// pela Agenda (botões) quanto pela listagem de passageiros por veículo (novo fluxo).
function precisaCooperativa(a) {
  const cidadeForaDeNL = cidadeEhForaDeNovaLima(a.city);
  const origemForaDeNL = cidadeEhForaDeNovaLima(originCity(a));
  return !!(cidadeForaDeNL || origemForaDeNL || a.atf_status === 'emitida' || (a.pca_count || 0) > 0);
}
// "Validada completamente" = já passou pela pedagogia E o admin já atribuiu motorista(s)
// (status vira "approved"/"in_transit"/"completed") - só a partir daí faz sentido cobrar
// listagem de passageiros (nem todo pedido chega a ser aceito).
function viagemValidadaCompletamente(a) {
  return ['approved', 'in_transit', 'completed'].includes(a.status);
}

// ============ DASHBOARD ============
let chartMesInstance = null;
let chartUnidadeInstance = null;
let chartPublicoAlvoInstance = null;
let chartRankingSolicitantesInstance = null;
let chartViagensCooperativaInstance = null;

function monthKey(dateStr) { return (dateStr || '').slice(0, 7); }
function monthLabel(key) {
  const [y, m] = key.split('-');
  const meses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  return `${meses[parseInt(m, 10) - 1] || m}/${(y || '').slice(2)}`;
}
const MESES_COMPLETOS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
// Nome completo do mês (pro dropdown do filtro do Dashboard) - monthLabel() acima
// continua sendo usado nos eixos dos gráficos, onde a abreviação cabe melhor.
function monthLabelFull(key) {
  const [y, m] = (key || '').split('-');
  return `${MESES_COMPLETOS[parseInt(m, 10) - 1] || m} de ${y || ''}`;
}

// Dropdown com o nome dos meses que de fato têm viagem (em vez do seletor nativo de
// mês/ano do navegador, que só mostra números) - só lista os meses que existem nos
// dados visíveis pro perfil logado, então nunca fica cheio de opções sem resultado.
function populateDashMesFilter(visible) {
  const selAno = document.getElementById('dashFiltroAno');
  const sel = document.getElementById('dashFiltroMes');
  if (!sel || !selAno) return;
  const anoAtual = selAno.value;
  const anos = [...new Set((visible || []).map((a) => (a.trip_date || '').slice(0, 4)).filter(Boolean))].sort().reverse();
  selAno.innerHTML = '<option value="">Todos</option>' + anos.map((a) => `<option value="${a}">${a}</option>`).join('');
  selAno.value = anos.includes(anoAtual) ? anoAtual : '';
  const atual = sel.value;
  const meses = [...new Set((visible || []).filter((a) => !selAno.value || (a.trip_date || '').slice(0, 4) === selAno.value).map((a) => (a.trip_date || '').slice(5, 7)).filter(Boolean))].sort();
  sel.innerHTML = '<option value="">Todos os meses</option>' + meses.map((m) => `<option value="${m}">${MESES_COMPLETOS[Number(m) - 1] || m}</option>`).join('');
  sel.value = meses.includes(atual) ? atual : '';
  const ativo = !!(selAno.value || sel.value);
  const data = document.getElementById('dashFiltroData');
  if (data) data.disabled = ativo;
  document.getElementById('dashFiltroDataWrap')?.classList.toggle('opacity-50', ativo);
}

// Ano/Mês sobrepõem Data.
function dashAnoMesFiltro() {
  return { ano: document.getElementById('dashFiltroAno')?.value || '', mes: document.getElementById('dashFiltroMes')?.value || '' };
}
function dashPassaFiltroData(dataStr) {
  const { ano, mes } = dashAnoMesFiltro();
  const d = dataStr || '';
  if (ano || mes) return (!ano || d.slice(0, 4) === ano) && (!mes || d.slice(5, 7) === mes);
  const dataFiltro = document.getElementById('dashFiltroData')?.value || '';
  return !dataFiltro || d === dataFiltro;
}
function onDashAnoMesChange() {
  const { ano, mes } = dashAnoMesFiltro();
  if (ano || mes) { const d = document.getElementById('dashFiltroData'); if (d) d.value = ''; }
  renderDashboard();
}

function populateDashUnidadeFilter() {
  const sel = document.getElementById('dashFiltroUnidade');
  if (!sel) return;
  const atual = sel.value;
  sel.innerHTML = '<option value="">Todas</option>'
    + schools.filter((s) => s.tipo !== 'entidade').map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')
    + '<option value="__OUTROS__">Entidade / Outro</option>';
  sel.value = atual;
}

function renderDashboardCharts(visible) {
  if (!window.Chart) return; // biblioteca de gráficos não carregou (ex: sem internet) - segue sem quebrar o resto do dashboard
  const unidadeEl = document.getElementById('dashFiltroUnidade');
  const unidadeWrap = document.getElementById('dashFiltroUnidadeWrap');
  // Escondido pro perfil Escola (ela já só vê as próprias solicitações - filtrar por
  // unidade não faz sentido pra quem só tem uma) - ignora o valor enquanto escondido,
  // mesmo modo escondido do filtro de Unidade na Agenda.
  const unidadeFiltro = (unidadeEl && !(unidadeWrap && unidadeWrap.classList.contains('hidden'))) ? unidadeEl.value : '';

  const dados = visible.filter((a) => {
    if (!dashPassaFiltroData(a.trip_date)) return false;
    if (unidadeFiltro && a.school_id !== unidadeFiltro) return false;
    return true;
  });

  const porMes = {};
  dados.forEach((a) => { const k = monthKey(a.trip_date); porMes[k] = (porMes[k] || 0) + 1; });
  const mesesOrdenados = Object.keys(porMes).sort();

  // Série anual: o mesmo filtro do dashboard limita os registros, mas o eixo
  // mantém os meses do ano correspondente para permitir acompanhar evolução.
  const dashAM = dashAnoMesFiltro();
  const ano = Number((dashAM.ano || (dashAM.mes ? '' : (document.getElementById('dashFiltroData')?.value || '')) || dados[0]?.trip_date || fmtDate(new Date())).slice(0, 4));
  const mesesAno = Array.from({ length: 12 }, (_, i) => `${ano}-${String(i + 1).padStart(2, '0')}`);
  const statusMes = { solicitacoes:{}, aprovadas:{}, reprovadas:{}, canceladas:{} };
  dados.forEach((a) => { const k = monthKey(a.trip_date); if (!mesesAno.includes(k)) return; statusMes.solicitacoes[k]=(statusMes.solicitacoes[k]||0)+1; if(a.admin_decision==='aprovada')statusMes.aprovadas[k]=(statusMes.aprovadas[k]||0)+1; if(a.admin_decision==='reprovada'||a.situacao==='reprovada')statusMes.reprovadas[k]=(statusMes.reprovadas[k]||0)+1; if(a.situacao==='cancelada')statusMes.canceladas[k]=(statusMes.canceladas[k]||0)+1; });

  if (currentUser?.role !== 'motorista' && window.Chart) { renderDashboardChartsV2(mesesOrdenados, porMes, mesesAno, statusMes, ano); return; }
  const ctx1 = document.getElementById('chartPorMes');
  if (ctx1) {
    if (chartMesInstance) chartMesInstance.destroy();
    chartMesInstance = new Chart(ctx1, {
      type: 'line',
      data: { labels: mesesOrdenados.map(monthLabel), datasets: [{ label: 'Viagens', data: mesesOrdenados.map((k) => porMes[k]), borderColor: '#059669', backgroundColor: 'rgba(5,150,105,.14)', fill: true, tension: .36, pointRadius: 4, pointHoverRadius: 6, pointBackgroundColor: '#fff', pointBorderWidth: 3 }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, title: { display: true, text: 'Evolução de viagens', align: 'start', color: '#1e293b', font: { size: 14, weight: '600' } } }, scales: { y: { beginAtZero: true, ticks: { precision: 0, color: '#64748b' }, grid: { color: 'rgba(148,163,184,.16)' } }, x: { ticks: { color: '#64748b' }, grid: { display: false } } } },
    });
  }
  const ctx2 = document.getElementById('chartPorUnidade');
  if (ctx2) {
    if (chartUnidadeInstance) chartUnidadeInstance.destroy();
    chartUnidadeInstance = new Chart(ctx2, { type:'bar', data:{ labels:mesesAno.map(monthLabel), datasets:[{type:'bar',label:'Solicitações',data:mesesAno.map(k=>statusMes.solicitacoes[k]||0),backgroundColor:'rgba(100,116,139,.45)',borderRadius:5,order:4},{type:'line',label:'Aprovadas',data:mesesAno.map(k=>statusMes.aprovadas[k]||0),borderColor:'#059669',tension:.35,pointRadius:3,order:1},{type:'line',label:'Reprovadas',data:mesesAno.map(k=>statusMes.reprovadas[k]||0),borderColor:'#dc2626',tension:.35,pointRadius:3,order:2},{type:'line',label:'Canceladas',data:mesesAno.map(k=>statusMes.canceladas[k]||0),borderColor:'#f59e0b',tension:.35,pointRadius:3,order:3}]}, options:{responsive:true,maintainAspectRatio:false,plugins:{title:{display:true,text:`Solicitações e resultados em ${ano}`,align:'start',color:'#1e293b',font:{size:14,weight:'600'}}},scales:{y:{beginAtZero:true,ticks:{precision:0}},x:{grid:{display:false}}}} });
  }
}

// Redesenho (todos os perfis, menos o motorista): barras com número em cima, mês atual
// em destaque e, no gráfico anual, só os meses que têm viagem.
const dashRotuloBarras = {
  id: 'dashRotuloBarras',
  afterDatasetsDraw(chart) {
    const { ctx } = chart; ctx.save(); ctx.font = '600 12px Nunito, sans-serif'; ctx.fillStyle = '#1e293b';
    chart.data.datasets.forEach((ds, di) => {
      if (ds.type === 'line' || ds.semRotulo) return;
      const meta = chart.getDatasetMeta(di); if (meta.hidden) return;
      meta.data.forEach((el, idx) => {
        const v = ds.data[idx]; if (!v) return;
        if (chart.options.indexAxis === 'y') { ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(v, el.x + 6, el.y); }
        else { ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(v, el.x, el.y - 4); }
      });
    });
    ctx.restore();
  },
};
function renderDashboardChartsV2(mesesOrdenados, porMes, mesesAno, statusMes, ano) {
  const mesAtual = monthKey(fmtDate(new Date()));
  const eixo = { ticks: { color: '#64748b' }, grid: { display: false } };
  const eixoY = { beginAtZero: true, grace: '12%', ticks: { precision: 0, color: '#64748b' }, grid: { color: 'rgba(148,163,184,.16)' } };
  const titulo = (t) => ({ display: true, text: t, align: 'start', color: '#0f2e3a', font: { size: 14, weight: '600' }, padding: { bottom: 12 } });
  const ctx1 = document.getElementById('chartPorMes');
  if (ctx1) {
    if (chartMesInstance) chartMesInstance.destroy();
    chartMesInstance = new Chart(ctx1, {
      type: 'bar',
      data: { labels: mesesOrdenados.map(monthLabel), datasets: [{ label: 'Viagens', data: mesesOrdenados.map((k) => porMes[k]), backgroundColor: mesesOrdenados.map((k) => (k === mesAtual ? '#059669' : '#bfe6d6')), borderRadius: 6, maxBarThickness: 120 }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, title: titulo('Evolução de viagens') }, scales: { y: eixoY, x: eixo } },
      plugins: [dashRotuloBarras],
    });
  }
  const comDados = mesesAno.filter((k) => statusMes.solicitacoes[k]);
  const meses = comDados.length ? mesesAno.slice(mesesAno.indexOf(comDados[0]), mesesAno.indexOf(comDados[comDados.length - 1]) + 1) : mesesAno;
  const ctx2 = document.getElementById('chartPorUnidade');
  if (ctx2) {
    if (chartUnidadeInstance) chartUnidadeInstance.destroy();
    const linha = (label, dados, cor, ordem) => ({ type: 'line', label, data: meses.map((k) => dados[k] || 0), borderColor: cor, backgroundColor: cor, borderWidth: 2.5, tension: .3, pointRadius: 4, pointBackgroundColor: '#fff', pointBorderWidth: 2, order: ordem });
    chartUnidadeInstance = new Chart(ctx2, {
      type: 'bar',
      data: { labels: meses.map(monthLabel), datasets: [
        { type: 'bar', label: 'Solicitações', data: meses.map((k) => statusMes.solicitacoes[k] || 0), backgroundColor: '#e2e8f0', borderRadius: 6, maxBarThickness: 120, order: 4, semRotulo: true },
        linha('Aprovadas', statusMes.aprovadas, '#059669', 1), linha('Reprovadas', statusMes.reprovadas, '#b91c1c', 2), linha('Canceladas', statusMes.canceladas, '#d97706', 3),
      ] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { title: titulo(`Solicitações e resultados em ${ano}`), legend: { align: 'start', labels: { boxWidth: 12, boxHeight: 3, color: '#5b6676', font: { size: 12 } } } }, scales: { y: eixoY, x: eixo } },
    });
  }
}

// ===== Dashboard da Cooperativa (só aparece quando liberado em Perfis de acesso) =====
let chartCoopMesInstance = null;
let chartCoopAtfInstance = null;
function montarDashboardCoop() {
  const box = document.getElementById('dashCoopBox'); if (!box || box.dataset.montado) return;
  box.dataset.montado = '1';
  const sel = 'class="px-3 py-2 border rounded-lg text-sm"';
  const lab = 'class="block text-xs font-medium text-slate-500 mb-1"';
  box.innerHTML = `<div id="dcKpis" class="dash-coop-kpis"></div>
    <div class="dash-corpo"><div class="dash-painel"><div class="flex flex-wrap items-end justify-between gap-3 mb-2"><h3 class="!mb-0">Viagens e ATF/PCD por mês</h3><div class="flex flex-wrap items-end gap-3">
      <div><label ${lab}>Ano</label><select id="dcAno" onchange="renderDashboardCoop()" ${sel}><option value="">Todos</option></select></div>
      <div><label ${lab}>Mês</label><select id="dcMes" onchange="renderDashboardCoop()" ${sel}><option value="">Todos os meses</option>${Array.from({ length: 12 }, (_, i) => `<option value="${String(i + 1).padStart(2, '0')}">${new Date(2026, i, 1).toLocaleDateString('pt-BR', { month: 'long' })}</option>`).join('')}</select></div>
      <div><label ${lab}>Data</label><input id="dcData" type="date" onchange="renderDashboardCoop()" ${sel}></div>
      <div><label ${lab}>Motorista (da cooperativa)</label><select id="dcMotorista" onchange="renderDashboardCoop()" ${sel}><option value="">Todos</option></select></div>
      <button type="button" onclick="['dcAno','dcMes','dcData','dcMotorista'].forEach((id)=>{const e=document.getElementById(id); if(e) e.value='';});renderDashboardCoop()" class="px-3 py-2 text-sm font-semibold text-emerald-700">Limpar</button></div></div>
      <div class="dashboard-chart" style="height:250px;padding:1rem 0"><canvas id="chartCoopMes"></canvas></div>
      <div class="dashboard-chart" style="height:250px;padding:1rem 0;border-top:1px solid #e5ebe8"><canvas id="chartCoopAtf"></canvas></div></div>
    <div class="dash-lado"><div class="dash-painel"><h3>Pendências da cooperativa</h3><div id="dcPendencias"></div></div><div class="dash-painel"><h3>Próximas viagens</h3><div id="dcProximas"></div></div></div></div>
    <div class="dash-baixo"><div class="dash-painel"><h3>Viagens realizadas por motorista</h3><div id="dcPorMotorista" class="dash-hbar"></div></div><div class="dash-painel"><h3>Unidades mais atendidas</h3><div id="dcPorUnidade" class="dash-hbar"></div></div></div>`;
}
function abrirFilaCoop(fila) { coopFila = fila; showScreen('pendenciascoop'); }
function renderDashboardCoop() {
  montarDashboardCoop();
  const v = (id) => document.getElementById(id)?.value || '';
  const motoristas = coopMotoristasDaCooperativa();
  const selM = document.getElementById('dcMotorista');
  if (selM && selM.options.length <= 1) selM.innerHTML = '<option value="">Todos</option>' + motoristas.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}${driverVehicle(d.id)?.plate ? ' · ' + escapeHtml(driverVehicle(d.id).plate) : ''}</option>`).join('');
  const motorista = v('dcMotorista');
  const base = getVisibleAgenda().filter(viagemConfirmadaParaMotorista).filter((a) => !motorista || (a.driver_ids || []).includes(motorista));
  const selA = document.getElementById('dcAno');
  if (selA) { const atual = selA.value; const anos = [...new Set(base.map((a) => String(a.trip_date || '').slice(0, 4)).filter(Boolean))].sort(); selA.innerHTML = '<option value="">Todos</option>' + anos.map((y) => `<option value="${y}">${y}</option>`).join(''); selA.value = anos.includes(atual) ? atual : ''; }
  const ano = v('dcAno'), mes = v('dcMes'), data = v('dcData');
  const filtrada = base.filter((a) => { const d = String(a.trip_date || ''); if (data) return d === data; if (ano && d.slice(0, 4) !== ano) return false; if (mes && d.slice(5, 7) !== mes) return false; return true; });
  const hoje = fmtDate(new Date()); const ref = new Date(); const ini = new Date(ref); ini.setDate(ref.getDate() - ref.getDay()); const fim = new Date(ini); fim.setDate(ini.getDate() + 6);
  const naSemana = base.filter((a) => { const t = new Date(a.trip_date + 'T00:00'); return t >= new Date(fmtDate(ini) + 'T00:00') && t <= new Date(fmtDate(fim) + 'T00:00'); }).length;
  const atfPend = base.filter((a) => { const i = coopAtfInfo(a); return i.pedido && i.status === 'pendente'; });
  const pcdPend = base.filter((a) => { const i = coopPcdInfo(a); return i.pedido && i.status === 'pendente'; });
  const idsMot = new Set(motoristas.map((d) => d.id));
  const mesAtual = hoje.slice(0, 7);
  const km = (kmLogs || []).filter((k) => idsMot.has(k.driver_id) && (!motorista || k.driver_id === motorista) && String(k.log_date || '').slice(0, 7) === mesAtual).reduce((t, k) => t + Number(k.km_rodado || 0), 0);
  const comViagem = new Set(); filtrada.forEach((a) => cooperativeDriversForTrip(a).forEach((d) => comViagem.add(d.id)));
  const kp = [['Viagens hoje', base.filter((a) => a.trip_date === hoje).length, '#047857'], ['Viagens na semana', naSemana, '#0f2e3a'], ['ATF aguardando emissão', atfPend.length, '#a16207'], ['PCD aguardando confirmação', pcdPend.length, '#6d28d9'],
    ['ATF emitidas', filtrada.filter((a) => coopAtfInfo(a).status === 'emitida').length, '#15803d'], ['ATF recusadas', filtrada.filter((a) => coopAtfInfo(a).status === 'recusada').length, '#b91c1c'],
    ['PCD realizados', filtrada.filter((a) => coopPcdInfo(a).status === 'confirmado').length, '#6d28d9'], ['KM rodados no mês', km.toLocaleString('pt-BR'), '#0f2e3a'], ['Motoristas com viagem', comViagem.size, '#0f2e3a']];
  document.getElementById('dcKpis').innerHTML = kp.map(([r, n, c]) => `<div><p>${r}</p><b style="color:${c}">${n}</b></div>`).join('');
  const maisAntiga = (lista, fn) => lista.map(fn).filter(Boolean).sort()[0];
  const linhaPend = (t, n, desde, fila) => `<div class="flex items-center justify-between gap-3 border-b border-slate-100 py-3 last:border-0"><div><p class="text-sm font-semibold text-slate-800">${t}</p><p class="text-xs text-slate-500">${desde ? 'o mais antigo enviado em ' + coopFmtData(desde) : 'nada aguardando'}</p></div><button type="button" onclick="abrirFilaCoop('${fila}')" class="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700">Abrir fila (${n})</button></div>`;
  document.getElementById('dcPendencias').innerHTML = linhaPend('ATF para emissão', atfPend.length, maisAntiga(atfPend, (a) => coopAtfInfo(a).envio), 'atf') + linhaPend('Transporte e listagem PCD', pcdPend.length, maisAntiga(pcdPend, (a) => coopPcdInfo(a).envio), 'pcd');
  const prox = base.filter((a) => a.trip_date >= hoje && !['cancelada', 'reprovada'].includes(a.situacao)).sort((a, b) => `${a.trip_date}${a.departure_time}`.localeCompare(`${b.trip_date}${b.departure_time}`)).slice(0, 5);
  document.getElementById('dcProximas').innerHTML = prox.length ? prox.map((a) => {
    const mot = cooperativeDriversForTrip(a).map((d) => `<b class="font-semibold text-slate-700">${escapeHtml(d.name)}</b>${driverVehicle(d.id)?.plate ? ' · ' + escapeHtml(driverVehicle(d.id).plate) : ''}`).join('<br>');
    return `<div class="dash-prox"><div class="d"><b>${new Date(a.trip_date + 'T00:00').getDate()}</b><span>${new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</span></div><div class="min-w-0"><h5 class="truncate">${escapeHtml(a.destination || '')}</h5><p>${escapeHtml(originName(a))}, ${hhmm(a.departure_time)}, ${a.students_count || 0} passageiros</p><p>${mot || '—'}</p></div></div>`;
  }).join('') : '<p class="py-6 text-center text-sm text-slate-500">Nenhuma viagem agendada</p>';
  const realizadas = filtrada.filter((a) => !['cancelada', 'reprovada'].includes(a.situacao) && (a.status === 'completed' || (['approved', 'in_transit'].includes(a.status) && (a.trip_date || '') < hoje)));
  const barras = (alvo, mapa, cor) => { const top = Object.entries(mapa).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], 'pt-BR')).slice(0, 10); const mx = top.length ? top[0][1] : 1; document.getElementById(alvo).innerHTML = top.length ? top.map(([n, q]) => `<div><span class="n" title="${escapeHtml(n)}">${escapeHtml(n)}</span><span class="b" style="width:${Math.max(4, Math.round(q / mx * 100))}%;background:${cor}"></span><b>${q}</b></div>`).join('') : '<p class="text-sm text-slate-400">Nenhuma viagem realizada no período.</p>'; };
  const porMot = {}; realizadas.forEach((a) => cooperativeDriversForTrip(a).forEach((d) => { const n = `${d.name}${driverVehicle(d.id)?.plate ? ' · ' + driverVehicle(d.id).plate : ''}`; porMot[n] = (porMot[n] || 0) + 1; }));
  const porUni = {}; realizadas.forEach((a) => { const n = originName(a); porUni[n] = (porUni[n] || 0) + 1; });
  barras('dcPorMotorista', porMot, '#2563eb'); barras('dcPorUnidade', porUni, '#059669');
  if (!window.Chart) return;
  const porMes = {}; filtrada.forEach((a) => { const k = monthKey(a.trip_date); porMes[k] = (porMes[k] || 0) + 1; });
  const meses = Object.keys(porMes).sort();
  const mesCor = monthKey(hoje);
  const eixo = { ticks: { color: '#64748b' }, grid: { display: false } };
  const eixoY = { beginAtZero: true, grace: '12%', ticks: { precision: 0, color: '#64748b' }, grid: { color: 'rgba(148,163,184,.16)' } };
  const titulo = (t) => ({ display: true, text: t, align: 'start', color: '#0f2e3a', font: { size: 14, weight: '600' }, padding: { bottom: 12 } });
  if (chartCoopMesInstance) chartCoopMesInstance.destroy();
  chartCoopMesInstance = new Chart(document.getElementById('chartCoopMes'), { type: 'bar', data: { labels: meses.map(monthLabel), datasets: [{ label: 'Viagens', data: meses.map((k) => porMes[k]), backgroundColor: meses.map((k) => (k === mesCor ? '#059669' : '#bfe6d6')), borderRadius: 6, maxBarThickness: 120 }] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, title: titulo('Viagens da cooperativa por mês') }, scales: { y: eixoY, x: eixo } }, plugins: [dashRotuloBarras] });
  const st = { enc: {}, ok: {}, rec: {}, ag: {} };
  filtrada.forEach((a) => { const k = monthKey(a.trip_date); [coopAtfInfo(a), coopPcdInfo(a)].forEach((i) => { if (!i.pedido) return; st.enc[k] = (st.enc[k] || 0) + 1; const g = ['emitida', 'confirmado'].includes(i.status) ? 'ok' : ['recusada', 'recusado'].includes(i.status) ? 'rec' : 'ag'; st[g][k] = (st[g][k] || 0) + 1; }); });
  const ma = Object.keys(st.enc).sort();
  const linha = (label, d, cor, o) => ({ type: 'line', label, data: ma.map((k) => d[k] || 0), borderColor: cor, backgroundColor: cor, borderWidth: 2.5, tension: .3, pointRadius: 4, pointBackgroundColor: '#fff', pointBorderWidth: 2, order: o });
  if (chartCoopAtfInstance) chartCoopAtfInstance.destroy();
  chartCoopAtfInstance = new Chart(document.getElementById('chartCoopAtf'), { type: 'bar', data: { labels: ma.map(monthLabel), datasets: [{ type: 'bar', label: 'Encaminhados', data: ma.map((k) => st.enc[k] || 0), backgroundColor: '#e2e8f0', borderRadius: 6, maxBarThickness: 120, order: 4 }, linha('Emitidos / confirmados', st.ok, '#059669', 1), linha('Recusados', st.rec, '#b91c1c', 2), linha('Aguardando', st.ag, '#d97706', 3)] }, options: { responsive: true, maintainAspectRatio: false, plugins: { title: titulo('ATF e PCD por mês'), legend: { align: 'start', labels: { boxWidth: 12, boxHeight: 3, color: '#5b6676', font: { size: 12 } } } }, scales: { y: eixoY, x: eixo } } });
}

function renderDashboardPedagogiaCharts(dados) {
  if (!window.Chart) return;
  const barH = (ctx, titulo, labels, valores, cor) => new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets: [{ label: 'Solicitações', data: valores, backgroundColor: cor, borderRadius: 5, maxBarThickness: 22 }] },
    plugins: [dashRotuloBarras],
    options: {
      indexAxis: 'y', responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, title: { display: true, text: titulo, align: 'start', color: '#1e293b', font: { size: 14, weight: '600' } } },
      scales: { x: { beginAtZero: true, grace: '12%', ticks: { precision: 0, color: '#64748b' }, grid: { color: 'rgba(148,163,184,.16)' } }, y: { ticks: { color: '#334155', autoSkip: false, callback(v) { const t = this.getLabelForValue(v); return t.length > 28 ? t.slice(0, 27) + '…' : t; } }, grid: { display: false } } },
    },
  });

  const porPublico = {};
  dados.forEach((a) => {
    const id = a.validation_target_id || a.publico_alvo;
    const label = id ? publicoAlvoLabel(id) : '-';
    const nome = (!label || label === '-') ? 'Não informado' : label;
    porPublico[nome] = (porPublico[nome] || 0) + 1;
  });
  const publicos = Object.entries(porPublico).sort((a, b) => b[1] - a[1]);
  const ctxP = document.getElementById('chartPorPublicoAlvo');
  if (ctxP) {
    if (chartPublicoAlvoInstance) chartPublicoAlvoInstance.destroy();
    chartPublicoAlvoInstance = barH(ctxP, 'Solicitações por público-alvo', publicos.map(([n]) => n), publicos.map(([, v]) => v), 'rgba(124,58,237,.7)');
  }

  const porUnidade = {};
  dados.forEach((a) => {
    const nome = a.school_id ? schoolName(a.school_id) : originName(a);
    const chave = nome || 'Não informado';
    porUnidade[chave] = (porUnidade[chave] || 0) + 1;
  });
  const ranking = Object.entries(porUnidade).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR')).slice(0, 7);
  const ctxR = document.getElementById('chartRankingSolicitantes');
  if (ctxR) {
    if (chartRankingSolicitantesInstance) chartRankingSolicitantesInstance.destroy();
    chartRankingSolicitantesInstance = barH(ctxR, 'Top 7 unidades solicitantes', ranking.map(([n], i) => `${i + 1}º ${n}`), ranking.map(([, v]) => v), 'rgba(5,150,105,.7)');
  }
}

function renderDashboard() {
  const ehCoopDash = currentUser?.role === 'agente_externo';
  document.getElementById('dashMainGrid')?.classList.toggle('hidden', ehCoopDash);
  document.getElementById('dashCoopBox')?.classList.toggle('hidden', !ehCoopDash);
  if (ehCoopDash) { renderDashboardCoop(); return; }
  const visibleBruto = getVisibleAgenda();
  const unidadeFiltro = document.getElementById('dashFiltroUnidade')?.value || '';
  const visible = visibleBruto.filter((a) => dashPassaFiltroData(a.trip_date) && (!unidadeFiltro || a.school_id === unidadeFiltro));
  const hoje = fmtDate(new Date());
  const viagensHoje = visible.filter((a) => a.trip_date === hoje).length;
  const pendentes = currentUser?.role === 'pedagogia'
    ? filaPedagogia(visible.filter(aguardaParecerPedagogico)).length
    : visible.filter((a) => a.situacao === 'sem_validacao').length;
  const aprovadas = visible.filter((a) => a.situacao === 'aprovada' || a.situacao === 'confirmada').length;
  const alunos = visible.reduce((s, a) => s + (a.students_count || 0), 0);
  const canceladas = visible.filter((a) => a.situacao === 'cancelada').length;
  const desaprovadas = visible.filter((a) => a.situacao === 'reprovada');
  const semProposta = visible.filter((a) => ['nao_enviado', 'solicitada', 'correcoes'].includes(a.doc_status || 'nao_enviado')).length;
  const listagemPendente = visible.filter((a) => precisaListagemComNomesDocumentos(a) && ['nao_enviada', 'rejeitada'].includes(a.listagem_status || 'nao_enviada') && ['approved', 'in_transit', 'completed'].includes(a.status)).length;

  document.getElementById('statHoje').textContent = viagensHoje;
  // PEDIDO DO USUÁRIO ("dashboard não está somando as corridas dos 2 apps"):
  // o card "Corridas hoje" só contava as viagens do Bora Lá - agora soma
  // também as do MarkCarro com a mesma placa, buscadas à parte (outro
  // projeto Supabase, assíncrono) e atualizadas assim que a resposta chegar,
  // sem travar o resto do dashboard.
  if (currentUser?.role === 'motorista') atualizarStatHojeComMarkCarro(viagensHoje, hoje);
  document.getElementById('statPendentes').textContent = pendentes;
  const pendentesLabel = document.getElementById('statPendentesLabel');
  if (pendentesLabel) pendentesLabel.textContent = currentUser?.role === 'pedagogia' ? 'Validações pendentes' : 'Pendentes';
  document.getElementById('statAprovadas').textContent = aprovadas;
  document.getElementById('statAlunos').textContent = alunos;
  document.getElementById('statCanceladas').textContent = canceladas;
  document.getElementById('statDesaprovadas').textContent = desaprovadas.length;
  document.getElementById('statSemProposta').textContent = semProposta;
  document.getElementById('statListagemPendente').textContent = listagemPendente;

  // PEDIDO DO USUÁRIO ("acrescente o card de acumulado de viagens - carrega
  // somente do motorista logado"): total HISTÓRICO de viagens aprovadas/
  // confirmadas visíveis a este usuário (getVisibleAgenda() já limita ao
  // próprio motorista escalado, quando o perfil é motorista) - sem aplicar
  // os filtros de mês/data/unidade do topo (que são só pros cartões e
  // gráficos "no período").
  const acumulado = visibleBruto.filter((a) => a.situacao === 'aprovada' || a.situacao === 'confirmada').length;
  const statAcumuladoEl = document.getElementById('statAcumulado');
  if (statAcumuladoEl) statAcumuladoEl.textContent = acumulado;

  const porMotivo = {};
  desaprovadas.forEach((a) => { const m = a.rejection_reason || 'Sem motivo'; porMotivo[m] = (porMotivo[m] || 0) + 1; });
  const motivosEl = document.getElementById('statDesaprovadasMotivos');
  if (motivosEl) {
    motivosEl.innerHTML = Object.entries(porMotivo).sort((a, b) => b[1] - a[1]).map(([m, n]) => `<div>${n}x ${m}</div>`).join('');
  }

  populateDashMesFilter(visibleBruto);
  populateDashUnidadeFilter();
  const dashUnidadeWrap = document.getElementById('dashFiltroUnidadeWrap');
  // Perfil Escola só vê as próprias viagens, e Motorista só vê as viagens atribuídas a ele
  // (getVisibleAgenda já filtra isso pros dois) - um filtro de "Unidade" ali não serve pra
  // nada além de confundir, então some pros dois.
  const escondeFiltroUnidadeDash = currentUser.role === 'escola' || currentUser.role === 'motorista';
  if (dashUnidadeWrap) dashUnidadeWrap.classList.toggle('hidden', escondeFiltroUnidadeDash);
  renderDashboardCharts(visible);

  // Admin: cards de ATF/PCD e ranking Top 15 de viagens realizadas (mesmos filtros do dashboard).
  const ehAdminDash = currentUser?.role === 'admin';
  document.body.classList.toggle('dash-admin', ehAdminDash);
  document.querySelectorAll('.dash-admin-card').forEach((el) => el.classList.toggle('hidden', !ehAdminDash));
  document.getElementById('dashRanking')?.classList.toggle('hidden', !ehAdminDash);
  if (!ehAdminDash) document.getElementById('dashPublicoAlvoBox')?.classList.add('hidden');
  if (ehAdminDash) {
    const setStat = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setStat('statAtfEmitidas', visible.filter((a) => a.atf_status === 'emitida').length);
    setStat('statAtfNegadas', visible.filter((a) => a.atf_cooperativa_response === 'rejeitada').length);
    setStat('statPcdRealizados', visible.filter((a) => a.pcd_cooperativa_confirmado_em).length);
    setStat('statPcdNegados', visible.filter((a) => a.pcd_cooperativa_response === 'negada').length);
    const realizadas = visible.filter((a) => !['cancelada', 'reprovada'].includes(a.situacao)
      && (a.status === 'completed' || (['approved', 'in_transit'].includes(a.status) && (a.trip_date || '') < hoje)));
    const porUnidade = {};
    realizadas.forEach((a) => { const nome = a.school_id ? schoolName(a.school_id) : originName(a); porUnidade[nome] = (porUnidade[nome] || 0) + 1; });
    const top = Object.entries(porUnidade).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], 'pt-BR')).slice(0, 15);
    // Rosca: viagens realizadas por cooperativa (área ao lado de Próximas Viagens).
    document.getElementById('dashPublicoAlvoBox')?.classList.remove('hidden');
    const porCoop = {};
    realizadas.forEach((a) => {
      const coops = [...new Set((a.driver_ids || []).map((id) => cooperativaById(driverCooperativaId(id))?.name).filter(Boolean))];
      (coops.length ? coops : ['Sem cooperativa']).forEach((c) => { porCoop[c] = (porCoop[c] || 0) + 1; });
    });
    const coopEntries = Object.entries(porCoop).sort((x, y) => y[1] - x[1]);
    const ctxCoop = document.getElementById('chartViagensCooperativa');
    if (ctxCoop && window.Chart) {
      if (chartViagensCooperativaInstance) chartViagensCooperativaInstance.destroy();
      const cores = ['#059669', '#2563eb', '#f59e0b', '#7c3aed', '#dc2626', '#0891b2', '#94a3b8'];
      chartViagensCooperativaInstance = new Chart(ctxCoop, {
        type: 'doughnut',
        data: { labels: coopEntries.map(([n]) => n), datasets: [{ data: coopEntries.map(([, v]) => v), backgroundColor: coopEntries.map((_, i) => cores[i % cores.length]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { display: false } } },
      });
      const leg = document.getElementById('dashCoopLegenda');
      if (leg) leg.innerHTML = coopEntries.length
        ? coopEntries.map(([n, v], i) => `<li><span><i style="background:${cores[i % cores.length]}"></i>${escapeHtml(n)}</span><b>${v}</b></li>`).join('')
        : '<li class="text-slate-400">Nenhuma viagem realizada no período.</li>';
    }
    const lista = document.getElementById('dashRankingLista');
    const maxTop = top.length ? top[0][1] : 1;
    if (lista) lista.innerHTML = top.length
      ? top.map(([nome, n]) => `<div><span class="n" title="${escapeHtml(nome)}">${escapeHtml(nome)}</span><span class="b" style="width:${Math.max(4, Math.round(n / maxTop * 100))}%"></span><b>${n}</b></div>`).join('')
      : '<p class="text-sm text-slate-400">Nenhuma viagem realizada no período.</p>';
  }

  // Pedagogia: "Próximas Viagens" sai e entram os gráficos de solicitações por
  // público-alvo e o ranking top 7 de unidades solicitantes (mesmos filtros do topo).
  const ehPedagogiaDash = currentUser?.role === 'pedagogia';
  document.getElementById('dashboardProximasBox')?.classList.toggle('hidden', ehPedagogiaDash);
  document.getElementById('dashboardPedagogiaCharts')?.classList.toggle('hidden', !ehPedagogiaDash);
  if (ehPedagogiaDash) { renderDashboardPedagogiaCharts(visible); return; }

  const proximas = visible
    .filter((a) => a.trip_date >= hoje && a.situacao !== 'reprovada' && a.situacao !== 'cancelada')
    .sort((a, b) => (a.trip_date + a.departure_time).localeCompare(b.trip_date + b.departure_time))
    .slice(0, 5);

  const container = document.getElementById('proximasViagens');
  if (proximas.length === 0) {
    container.innerHTML = '<p class="text-sm text-slate-500 text-center py-8">Nenhuma viagem agendada</p>';
    return;
  }

  if (currentUser?.role !== 'motorista') {
    container.innerHTML = proximas.map((a) => `<div class="dash-prox"><div class="d"><b>${new Date(a.trip_date + 'T00:00').getDate()}</b><span>${new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</span></div><div class="min-w-0"><h5 class="truncate">${escapeHtml(a.destination || '')}</h5><p>${escapeHtml(originName(a))}, ${hhmm(a.departure_time)}, ${a.students_count || 0} passageiros</p><p><span style="${SITUACAO_COLORS[a.situacao] || ''}" class="inline-block rounded px-1.5 py-0.5 font-semibold">${SITUACAO_LABELS[a.situacao] || a.situacao || ''}</span>${a.situacao_em ? ` <span>desde ${new Date(a.situacao_em).toLocaleDateString('pt-BR')}</span>` : ''}</p></div></div>`).join('');
    return;
  }
  container.innerHTML = proximas.map((a) => `
    <div class="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-slate-100 p-2.5 hover:bg-slate-50">
      <div class="flex min-w-0 items-center gap-2.5">
        <div class="h-10 w-10 rounded-lg bg-emerald-100 flex flex-col items-center justify-center shrink-0">
          <span class="text-xs text-emerald-700 font-semibold">${new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR', { month: 'short' })}</span>
          <span class="text-base font-bold text-emerald-800">${new Date(a.trip_date + 'T00:00').getDate()}</span>
        </div>
        <div class="min-w-0">
          <div class="truncate font-medium text-slate-800">${escapeHtml(a.destination)}</div>
          <div class="text-xs text-slate-500">${escapeHtml(schoolName(a.school_id))} • ${hhmm(a.departure_time)} • ${a.students_count} passageiros</div>
        </div>
      </div>
      <span style="${SITUACAO_COLORS[a.situacao] || ''}" class="shrink-0 px-2 py-1 rounded text-xs font-medium">${SITUACAO_LABELS[a.situacao] || a.situacao}</span>
    </div>
  `).join('');
}

function statusLabel(s) {
  return { pending: 'Pendente', pedagogy_approved: 'Aprov. Pedagogia', approved: 'Aprovada', in_transit: 'Em trânsito', transit: 'Em trânsito', rejected: 'Recusada', completed: 'Concluída' }[s] || s;
}

// ============ AGENDA ============
// Filtro por origem (admin/pedagogia). Agendamentos e registros sem unidade municipal
// cadastrada ficam agrupados em Entidade / Outro.
function origemFiltroEhOutro(trip) {
  if (!trip) return true;
  if (trip.solicitation_type === 'agendamento') return true;
  const escola = trip.school_id ? schools.find((s) => s.id === trip.school_id) : null;
  return !escola || escola.tipo !== 'escola';
}

function origemFiltroId(trip) {
  return origemFiltroEhOutro(trip) ? '__OUTROS__' : String(trip.school_id);
}

function populateAgendaUnidadeFilter() {
  const sel = document.getElementById('filtroUnidade');
  if (!sel) return;
  const atual = sel.value;
  sel.innerHTML = '<option value="">Todas</option>'
    + schools.filter((s) => s.tipo !== 'entidade').map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')
    + '<option value="__OUTROS__">Entidade / Outro</option>';
  sel.value = atual;
}

function filterAgenda() {
  const data = document.getElementById('filtroData').value;
  const periodo = document.getElementById('filtroPeriodo').value; // 'dia' | 'semana' | 'mes'
  const situacao = document.getElementById('filtroSituacao').value;
  const unidadeSel = document.getElementById('filtroUnidade');
  const unidade = unidadeSel && !unidadeSel.closest('#filtroUnidadeWrap').classList.contains('hidden') ? unidadeSel.value : '';

  // A aba "Hoje" é pessoal e não usa filtros administrativos. Uma escala atribuída
  // já deve aparecer para o motorista, exceto se tiver sido cancelada/reprovada.
  if (currentUser?.role === 'motorista') {
    const hoje = fmtDate(new Date());
    // Cancelamento no próprio dia ainda é informação operacional para o motorista:
    // preservamos o cartão em vermelho. Cancelamentos futuros permanecem ocultos.
    const minhasViagens = agenda.filter((a) => a.admin_decision === 'aprovada'
      && (a.driver_ids || []).includes(currentUser.driverId)
      && (!['cancelada', 'reprovada'].includes(a.situacao) || (a.situacao === 'cancelada' && a.trip_date === hoje)));
    const viagensHoje = minhasViagens.filter((a) => a.trip_date === hoje);

    motoristaHojeDataExibida = hoje;
    motoristaHojeUsaProximaData = false;
    if (viagensHoje.length) return viagensHoje;

    // Em um dia sem escala, a próxima data futura atribuída é mais útil do que
    // uma tela vazia. Nunca buscamos uma viagem passada nesta alternativa.
    const proximaData = minhasViagens
      .map((a) => a.trip_date)
      .filter((dataViagem) => dataViagem > hoje)
      .sort()[0];
    if (!proximaData) return [];

    motoristaHojeDataExibida = proximaData;
    motoristaHojeUsaProximaData = true;
    return minhasViagens.filter((a) => a.trip_date === proximaData);
  }
  const base = getVisibleAgenda();
  return base.filter((a) => {
    if (situacao && a.situacao !== situacao) return false;
    if (unidade && origemFiltroId(a) !== unidade) return false;

    if (periodo === 'semana' || periodo === 'mes') {
      const ref = data ? new Date(data + 'T00:00') : new Date();
      const t = new Date(a.trip_date + 'T00:00');
      if (periodo === 'semana') {
        const start = new Date(ref); start.setDate(ref.getDate() - ref.getDay());
        const end = new Date(start); end.setDate(start.getDate() + 6);
        if (t < start || t > end) return false;
      } else {
        if (t.getFullYear() !== ref.getFullYear() || t.getMonth() !== ref.getMonth()) return false;
      }
    } else if (data && a.trip_date !== data) {
      return false;
    }
    return true;
  });
}

async function atualizarAgendaMestra() {
  if (!sb) { renderAgenda(); toast('🔄 Agenda atualizada (modo demonstração).'); return; }
  await Promise.all([loadSchools(), loadVehicles(), loadDrivers(), loadCooperativas(), loadAgenda()]);
  renderAgenda();
  await loadNotifications();
  toast('🔄 Agenda Mestra atualizada diretamente do Supabase.');
}

function filtrarAgenda() { renderAgenda(); }

function filtrarAgendaHoje() {
  const data = document.getElementById('filtroData');
  const periodo = document.getElementById('filtroPeriodo');
  if (data) data.value = fmtDate(new Date());
  if (periodo) periodo.value = 'dia';
  renderAgenda();
}

function filtrarAgendaAmanha() {
  const data = document.getElementById('filtroData');
  const periodo = document.getElementById('filtroPeriodo');
  const amanha = new Date(); amanha.setDate(amanha.getDate() + 1);
  if (data) data.value = fmtDate(amanha);
  if (periodo) periodo.value = 'dia';
  renderAgenda();
}

// Agenda: destaca (amarelo suave) a linha clicada; a seleção sobrevive a filtros e atualizações.
let agendaLinhaSelecionada = null;
function selecionarLinhaAgenda(id) {
  agendaLinhaSelecionada = id;
  document.querySelectorAll('tr[data-agenda-id], .tl-viag[data-agenda-id]').forEach((tr) => tr.classList.toggle('agenda-linha-sel', tr.dataset.agendaId === id));
  atualizarBotaoEmailUnidade();
}
// Admin › Agenda: e-mail livre para a unidade da linha selecionada.
function atualizarBotaoEmailUnidade() {
  const btn = document.getElementById('btnEmailUnidadeAgenda');
  if (!btn) return;
  btn.classList.toggle('hidden', !ehAgendaAdmin());
  const ok = !!agenda.find((a) => a.id === agendaLinhaSelecionada);
  btn.disabled = !ok;
  btn.title = ok ? 'Enviar e-mail à unidade da viagem selecionada' : 'Clique em uma viagem da agenda para escolher a unidade';
  const av = document.getElementById('btnAvisoViagemAgenda');
  if (av) {
    av.classList.toggle('hidden', !podeEnviarAvisos());
    av.disabled = !ok;
    av.title = ok ? 'Enviar aviso à unidade solicitante e/ou aos motoristas da viagem selecionada' : 'Clique em uma viagem da agenda para escolher a unidade';
  }
}
function emailUnidadeViagemTexto(t) {
  const data = t.trip_date ? new Date(t.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  return { data, linha: `${originName(t) || '-'} → ${t.destination || '-'}` };
}
function openEmailUnidadeModal() {
  if (!ehAgendaAdmin()) return;
  const t = agenda.find((a) => a.id === agendaLinhaSelecionada);
  if (!t) { toast('⚠️ Clique em uma viagem da agenda para escolher a unidade.', true); return; }
  const { data } = emailUnidadeViagemTexto(t);
  const para = emailUnidadeDaViagem(t);
  document.getElementById('emailUnidadeViagem').textContent = `${originName(t) || '-'} · ${data} · ${hhmm(t.departure_time)}h → ${t.destination || '-'}`;
  const paraEl = document.getElementById('emailUnidadePara');
  paraEl.value = para; paraEl.readOnly = !!para; paraEl.classList.toggle('bg-slate-50', !!para);
  paraEl.placeholder = para ? '' : 'Unidade sem e-mail cadastrado - digite o e-mail';
  document.getElementById('emailUnidadeCopia').value = appSettings.email_copia_setor || appSettings.remetente_email || '';
  document.getElementById('emailUnidadeAssunto').value = `Bora Lá - ${originName(t) || 'Unidade'} - viagem de ${data}`;
  document.getElementById('emailUnidadeMensagem').value = '';
  document.getElementById('emailUnidadeIncluirViagem').checked = true;
  renderEmailUnidadePreview();
  document.getElementById('emailUnidadeModal').classList.remove('hidden');
}
function closeEmailUnidadeModal() { document.getElementById('emailUnidadeModal')?.classList.add('hidden'); }
function buildEmailUnidade() {
  const t = agenda.find((a) => a.id === agendaLinhaSelecionada);
  const msg = (document.getElementById('emailUnidadeMensagem')?.value || '').trim();
  const incluir = document.getElementById('emailUnidadeIncluirViagem')?.checked && t;
  const { data, linha } = t ? emailUnidadeViagemTexto(t) : { data: '-', linha: '-' };
  const msgHtml = msg ? msg.split(/\n{2,}/).map((b) => `<p style="margin:0 0 12px">${escapeHtml(b).replace(/\n/g, '<br>')}</p>`).join('') : '<p style="margin:0 0 12px;color:#94a3b8">(escreva a mensagem)</p>';
  const viagemHtml = incluir ? `<p style="margin:0 0 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:10px"><strong>Viagem:</strong> ${escapeHtml(linha)}<br><strong>Data:</strong> ${escapeHtml(data)} · <strong>Saída:</strong> ${escapeHtml(hhmm(t.departure_time))}h - <strong>Retorno:</strong> ${escapeHtml(hhmm(t.return_time))}h</p>` : '';
  const texto = `${saudacaoEmailBrasilia()}\n\n${msg}${incluir ? `\n\nViagem: ${linha}\nData: ${data} · Saída: ${hhmm(t.departure_time)}h - Retorno: ${hhmm(t.return_time)}h` : ''}\n\nBora Lá - Excursões / Semed Nova Lima`;
  return { msg, texto, html: emailPadraoHtml('Mensagem do setor', msgHtml + viagemHtml) };
}
function renderEmailUnidadePreview() {
  const el = document.getElementById('emailUnidadePreview');
  if (el) el.innerHTML = buildEmailUnidade().html + '<p style="margin:16px 0 0;padding:8px 12px;background:#f1f5f9;border-radius:6px;font-family:Arial,sans-serif;font-size:12px;font-weight:bold;color:#334155">Esta mensagem é automática. Não responda a este e-mail.</p>';
}
async function sendEmailUnidade() {
  if (!ehAgendaAdmin()) return;
  const para = (document.getElementById('emailUnidadePara').value || '').trim();
  const copia = (document.getElementById('emailUnidadeCopia').value || '').trim();
  const assunto = (document.getElementById('emailUnidadeAssunto').value || '').trim();
  const { msg, texto, html } = buildEmailUnidade();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) { toast('⚠️ Informe um e-mail válido da unidade.', true); return; }
  if (!assunto || !msg) { toast('⚠️ Preencha o assunto e a mensagem.', true); return; }
  if (!sb) { closeEmailUnidadeModal(); toast('✉️ E-mail enviado à unidade (modo demo).'); return; }
  const btn = document.getElementById('btnEnviarEmailUnidade'); if (btn) btn.disabled = true;
  const ok = await tentarEnviarEmailAutomatico(para, assunto, texto, copia && copia.toLowerCase() !== para.toLowerCase() ? copia : '', html);
  registrarEmailUnidade(agenda.find((a) => a.id === agendaLinhaSelecionada)?.school_id, assunto, texto, para, ok);
  if (btn) btn.disabled = false;
  if (ok) { closeEmailUnidadeModal(); toast('✉️ E-mail enviado à unidade.'); return; }
  toast(`❌ Não foi possível enviar. ${ultimoErroEnvioAutomatico || ''}`, true);
}

// Agenda (Escola e Pedagogia): oito paradas da viagem, com os dados de cada etapa embaixo.
function linhaTempoAgenda(a, c) {
  const txt = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const aprovada = a.admin_decision === 'aprovada';
  const reprovada = a.admin_decision === 'reprovada' || a.situacao === 'reprovada';
  const cancelada = a.situacao === 'cancelada';
  const exigeLista = c.precisaAtf || c.exigePcd;
  const st = [];
  // 1. Pedido
  st.push({ nome: 'Pedido', cls: 'ok', nota: c.dt(a.created_at) || '—', det: [escapeHtml(a.requester_name || ''), `${c.totalPax} passageiros`, `${a.students_count || 0} alunos, ${a.companions_count || 0} acomp.${a.pca_count ? `, ${a.pca_count} PCD e ${a.apoio_count || 0} apoio` : ''}`] });
  // 2. Proposta
  const ds = a.doc_status || 'nao_enviado';
  const docNota = { aceito: 'aprovada', rejeitado: 'rejeitada', correcoes: 'correções solicitadas', em_analise: 'em análise', solicitada: 'solicitada à unidade', nao_enviado: 'não enviada' }[ds] || (DOC_STATUS_LABELS[ds] || ds);
  st.push({ nome: 'Proposta', cls: ds === 'aceito' ? 'ok' : ds === 'rejeitado' ? 'x' : (aprovada ? 'ok' : ''), nota: docNota,
    det: [a.doc_parecer_em ? `${ds === 'aceito' ? 'Parecer' : 'Análise'} em ${c.dt(a.doc_parecer_em)}` : (a.doc_uploaded_at ? `Enviada em ${c.dt(a.doc_uploaded_at)}` : ''), escapeHtml(validatorFullName(a.doc_parecer_por) || '')] });
  // 3. Aprovação
  st.push({ nome: 'Aprovação', cls: aprovada ? 'ok' : reprovada ? 'x' : '', nota: aprovada ? (c.dt(a.admin_decision_at) || 'aprovada') : reprovada ? 'reprovada' : 'aguardando',
    det: [a.admin_decision_by && (aprovada || reprovada) ? escapeHtml(relAgente(a.admin_decision_by, false)) : ''] });
  // 4. Atribuição de motorista
  const temMot = (a.driver_ids || []).length > 0 && c.exibeMotoristas;
  st.push({ nome: 'Motorista', cls: temMot ? 'ok' : '', nota: temMot ? 'atribuído' : 'aguardando', det: [temMot ? txt(c.motoristasCell) : ''] });
  // 5. Listagem
  const ls = a.listagem_status || 'nao_enviada';
  st.push(!exigeLista ? { nome: 'Listagem', cls: 'ok', nota: 'não precisa', det: [] } : {
    nome: 'Listagem', cls: ls === 'aceita' ? 'ok' : ls === 'rejeitada' ? 'x' : '',
    nota: ls === 'aceita' ? `aceita ${c.dt(a.listagem_parecer_em || a.atf_lista_conferida_em)}`.trim() : ls === 'enviada' ? `enviada ${c.dt(a.listagem_enviada_em)}`.trim() : ls === 'rejeitada' ? 'rejeitada' : 'aguardando',
    det: [txt(c.listaEscolaCell) !== '—' ? `Envio: ${txt(c.listaEscolaCell)}` : '', txt(c.conferenciaCell) !== '—' ? `Conferência: ${txt(c.conferenciaCell)}` : ''] });
  // 6. ATF e PCD
  const atfOk = !c.precisaAtf || a.atf_status === 'emitida' || a.atf_status === 'nao_precisa';
  const pcdOk = !c.exigePcd || !!a.pcd_cooperativa_confirmado_em;
  const atfRec = a.atf_cooperativa_response === 'rejeitada' || a.pcd_cooperativa_response === 'negada';
  st.push(!exigeLista && a.atf_status === 'nao_precisa' ? { nome: 'ATF e PCD', cls: 'ok', nota: 'não precisa', det: [] } : {
    nome: 'ATF e PCD', cls: atfRec ? 'x' : (atfOk && pcdOk ? 'ok' : ''),
    nota: atfRec ? 'recusada' : (a.atf_status === 'emitida' ? `emitida ${c.dt(a.atf_emitida_em || a.atf_cooperativa_response_at)}`.trim() : (ATF_LABELS[a.atf_status] || '—').toLowerCase()),
    det: [txt(c.envioCoopCell) !== '—' ? txt(c.envioCoopCell) : ''] });
  // 7. Confirmação
  st.push({ nome: 'Confirmação', cls: a.escola_confirmada_em ? 'ok' : '', nota: a.escola_confirmada_em ? c.dt(a.escola_confirmada_em) : 'pendente', det: [] });
  // 8. Viagem
  st.push({ nome: 'Viagem', cls: a.status === 'completed' ? 'ok' : (cancelada ? 'x' : ''), nota: a.status === 'completed' ? 'concluída' : a.status === 'in_transit' ? 'em andamento' : cancelada ? 'cancelada' : '—', det: [] });
  let k = st.findIndex((e) => e.cls !== 'ok'); if (k < 0) k = st.length - 1;
  if (st[k].cls === '') st[k].cls = 'ag';
  const feito = Math.max(0, k) / 7;
  const etapas = st.map((e) => `<div class="${e.cls}"><b>${e.nome}</b>${e.nota}<span class="tl-det">${e.det.filter(Boolean).map((d) => `<span>${d}</span>`).join('') || '<span>—</span>'}</span></div>`).join('');
  const tempo = `<div class="tl-tempo"><i class="tl-feito" style="width:calc((100% - 12.5%) * ${feito})"></i>${etapas}</div>`;
  const destinoTxt = [a.destination, a.city].filter(Boolean).join(', ');
  const titulo = `<div class="tl-tit">${escapeHtml(originName(a) || '')} para ${escapeHtml(destinoTxt)}</div>`;
  const status = `<div class="tl-st">${c.situacaoStatusHtml}${a.situacao_em ? `<span class="tl-dt">desde ${c.dt(a.situacao_em)}</span>` : ''}</div>`;
  const acoes = `<div class="tl-acoes">${c.temAcoes ? c.acoes : ''}</div>`;
  const sel = agendaLinhaSelecionada === a.id ? ' agenda-linha-sel' : '';
  if (c.role === 'escola') {
    return `<article data-agenda-id="${a.id}" onclick="selecionarLinhaAgenda('${a.id}')" class="tl-viag tl-esc${sel}"><div class="tl-data"><b>${c.dataFmt}</b><span>${c.diaSemana}, ${c.turnoLabel}</span>${status}</div><div class="tl-hora">${hhmm(a.departure_time)}</div><div class="tl-hora">${hhmm(a.return_time)}</div><div class="tl-corpo">${titulo}${tempo}</div>${acoes}</article>`;
  }
  return `<article data-agenda-id="${a.id}" onclick="selecionarLinhaAgenda('${a.id}')" class="tl-viag tl-ped${sel}"><div class="tl-data"><b>${c.dataFmt}</b><span>${c.diaSemana}, ${c.turnoLabel}</span><span>Saída ${hhmm(a.departure_time)}</span><span>Retorno ${hhmm(a.return_time)}</span>${status}</div><div class="tl-corpo">${titulo}${tempo}</div>${acoes}</article>`;
}

function renderAgenda() {
  atualizarBotaoEmailUnidade();
  const roleVeUnidade = currentUser && (currentUser.role === 'admin' || currentUser.role === 'pedagogia' || (currentUser.role === 'operacional' && canViewScreen('agenda')));
  const filtroUnidadeWrap = document.getElementById('filtroUnidadeWrap');
  if (filtroUnidadeWrap) filtroUnidadeWrap.classList.toggle('hidden', !roleVeUnidade);
  if (roleVeUnidade) populateAgendaUnidadeFilter();

  // Motorista ("Minhas Viagens") não precisa desse filtro: a Situação já aparece bem
  // visível no topo de cada cartão, e a lista dele é pequena o bastante pra não precisar
  // filtrar por ela.
  const ehMotorista = currentUser && currentUser.role === 'motorista';
  // "Hoje" não é a Agenda Mestra: motorista entra direto nos cartões pessoais,
  // sem período, situação ou filtros administrativos na parte superior.
  document.getElementById('agendaFilters')?.classList.toggle('hidden', ehMotorista);
  const filtroSituacaoWrap = document.getElementById('filtroSituacaoWrap');
  if (filtroSituacaoWrap) filtroSituacaoWrap.classList.toggle('hidden', ehMotorista);
  if (ehMotorista) { const fs = document.getElementById('filtroSituacao'); if (fs) fs.value = ''; }

  // Escola: "Ocultar viagens passadas" (hoje continua; um dia escolhido no filtro aparece).
  const ehEscolaAg = currentUser?.role === 'escola';
  document.getElementById('agendaOcultarPassadasWrap')?.classList.toggle('hidden', !ehEscolaAg);
  const diaEscolhidoAg = document.getElementById('filtroPeriodo')?.value === 'dia' && !!document.getElementById('filtroData')?.value;
  const ocultarAg = ehEscolaAg && !diaEscolhidoAg && document.getElementById('agendaOcultarPassadas')?.checked !== false;
  const hojeAg = fmtDate(new Date());
  const filtered = filterAgenda().filter((a) => !ocultarAg || String(a.trip_date || '') >= hojeAg);
  const tbody = document.getElementById('agendaTable');
  const cardsWrapVazio = document.getElementById('agendaCardsList');

  if (ehMotorista) {
    const subtitulo = document.getElementById('pageSubtitle');
    if (subtitulo) {
      if (motoristaHojeUsaProximaData && motoristaHojeDataExibida) {
        const dataFormatada = new Date(`${motoristaHojeDataExibida}T00:00`).toLocaleDateString('pt-BR', {
          weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric',
        });
        subtitulo.textContent = `Próxima escala: ${dataFormatada}`;
      } else {
        subtitulo.textContent = 'Suas viagens de hoje, por horário de saída';
      }
    }
    // Van do MarkCarro (mesma placa deste motorista) - PEDIDO DO USUÁRIO
    // ("a mesma regra de apresentar no bora lá na tela hoje..."): mescla pelo
    // horário no mesmo container de cards, na MESMA data mostrada aqui (hoje,
    // ou a próxima com escala - motoristaHojeDataExibida, já calculada acima
    // por filterAgenda()). Chamado ANTES do "return" de baixo (sem viagem do
    // Bora Lá hoje) pra funcionar também quando só existe corrida do MarkCarro.
    if (cardsWrapVazio) {
      cardsWrapVazio.dataset.dia = motoristaHojeDataExibida || fmtDate(new Date());
      const data = cardsWrapVazio.dataset.dia;
      mesclarAgendaMarkCarroPorDia(cardsWrapVazio, data, data);
    }
  }

  // Redesenho: Escola e Pedagogia veem a Agenda como linha do tempo (mesmos dados e botões).
  const usaLinhaTempo = ['escola', 'pedagogia'].includes(currentUser?.role);
  document.body.classList.toggle('agenda-tl', usaLinhaTempo);
  const tlWrap = document.getElementById('agendaLinhaTempo');
  if (tlWrap) tlWrap.classList.toggle('hidden', !usaLinhaTempo);
  if (filtered.length === 0) {
    if (tlWrap && usaLinhaTempo) tlWrap.innerHTML = '<p class="text-center py-8 text-slate-500 text-sm">Nenhuma viagem encontrada</p>';
    tbody.innerHTML = `<tr><td colspan="${currentUser?.role === 'escola' ? 17 : 16}" class="text-center py-8 text-slate-500 text-sm">Nenhuma viagem encontrada</td></tr>`;
    if (cardsWrapVazio) cardsWrapVazio.innerHTML = '<div class="text-center py-8 text-slate-500 text-sm bg-white border rounded-lg" data-placeholder="1">Nenhuma viagem encontrada</div>';
    return;
  }

  const role = currentUser.role;
  // A Pedagogia não altera mais nada direto na Agenda - ela só replica o que o Admin fez
  // e mostra a validação pedagógica; o parecer de verdade agora é dado na tela "Validações".
  const podeEditarSituacao = role === 'admin' || (role === 'operacional' && canEditScreen('agenda'));
  const podeEditarOperacional = role === 'admin' || (role === 'operacional' && canEditScreen('agenda'));
  const isAgendaEditor = podeEditarOperacional;

  // Cabeçalhos: Admin (e demais perfis) com Agenda | Confirmação lado a lado e
  // "Validação / Pedagógica" em duas linhas; Escola com Agenda sobre Confirmação.
  // Escola: "Situação" vira "Agenda" e ganha a coluna "Confirmar Viagem" (só nesse perfil).
  const ehEscolaAgenda = role === 'escola';
  const thSit = document.getElementById('agendaThSituacao');
  if (thSit) thSit.classList.toggle('align-bottom', !ehEscolaAgenda);
  if (thSit) thSit.innerHTML = ehEscolaAgenda ? '<div class="text-center">Viagem</div>' : 'Situação<div id="agendaThSituacaoSub" class="mt-0.5 flex gap-3 text-[10px] font-medium normal-case text-slate-400"><span>Agenda</span><span>|</span><span>Confirmação</span></div>';
  // A coluna só existe no DOM para a Escola (no Admin a tabela fica idêntica à original).
  const thConf = document.getElementById('agendaThConfirmar');
  if (ehEscolaAgenda && !thConf && thSit) thSit.insertAdjacentHTML('afterend', '<th id="agendaThConfirmar" class="px-1 py-2">Confirmar<br>Viagem</th>');
  if (!ehEscolaAgenda && thConf) thConf.remove();
  document.querySelector('.agenda-table-wrap')?.classList.toggle('agenda-escola', ehEscolaAgenda);
  const thLista = document.getElementById('agendaThListaPdf');
  if (thLista) thLista.textContent = ehEscolaAgenda ? 'Listagem' : 'Lista PDF';
  const thValid = document.getElementById('agendaThValidacao');
  if (thValid) thValid.innerHTML = 'Validação<br>Pedagógica';

  const cardsWrap = document.getElementById('agendaCardsList');
  const linhas = filtered
    .sort((a, b) => (a.trip_date + a.departure_time).localeCompare(b.trip_date + b.departure_time))
    .map((a) => {
      const turnoLabel = TURNO_LABELS[turnoFromHora(a.departure_time) || a.turno] || '-';
      // A escola cancela até 2 h antes da saída (o Admin não tem essa trava).
      const viagemIniciada = a.status === 'in_transit' || foraPrazoCancelamento(a);
      const podeCancelar = a.situacao !== 'cancelada' && a.situacao !== 'reprovada' && a.status !== 'completed'
        && (isAgendaEditor || (role === 'escola' && a.school_id === currentUser.schoolId && !viagemIniciada));

      // Marca de "sem ações" comparada por igualdade (os selos cinza de PCD/ATF não podem apagar os botões).
      const SEM_ACOES_AGENDA = '<span class="text-slate-300 text-xs">—</span>';
      let acoes = SEM_ACOES_AGENDA;
      if (role === 'escola' && a.school_id === currentUser.schoolId && (a.status === 'in_transit' || foraPrazoCancelamento(a)) && (a.trip_date || '') >= fmtDate(new Date()) && !['cancelada', 'reprovada'].includes(a.situacao) && a.status !== 'completed') {
        acoes = '<span class="text-xs italic text-slate-400">Cancelamento permitido até 2 h antes da saída.</span>';
      }
      // A atribuição é uma etapa operacional independente da decisão. Ela fica
      // disponível em qualquer solicitação ativa e só é publicada após aprovar.
      if (isAgendaEditor && a.situacao !== 'cancelada') {
        // Destaques (Aprovar, Reprovar, Motorista(s)) como botões coloridos.
        acoes = `<div class="mb-1 flex flex-wrap gap-1"><button onclick="adminApprove('${a.id}')" class="rounded bg-emerald-600 px-2 py-1 text-xs font-semibold text-white hover:bg-emerald-700">✓ Aprovar</button><button onclick="openRejectModal('${a.id}')" class="rounded bg-rose-600 px-2 py-1 text-xs font-semibold text-white hover:bg-rose-700">Reprovar</button><button onclick="openAssignModal('${a.id}')" class="rounded bg-blue-600 px-2 py-1 text-xs font-semibold text-white hover:bg-blue-700">Motorista(s)</button></div>`;
      } else if (a.status === 'pending' && role === 'pedagogia') {
        acoes = `<span class="text-xs text-blue-600" title="O parecer agora é dado na tela Validações">📋 Ver em Validações</span>`;
      } else if (a.status === 'pedagogy_approved' && isAgendaEditor) {
        acoes = `<button onclick="adminApprove('${a.id}')" class="text-emerald-600 hover:text-emerald-800 text-xs font-medium">✓ Aprovar</button> <button onclick="openRejectModal('${a.id}')" class="text-red-600 hover:text-red-800 text-xs font-medium">Reprovar</button>`;
      } else if (a.status === 'approved' && a.situacao !== 'cancelada' && (isAgendaEditor || (role === 'motorista' && (a.driver_ids || []).includes(currentUser.driverId)))) {
        acoes = `<button onclick="startTransit('${a.id}')" class="text-blue-600 hover:text-blue-800 text-xs font-medium">Iniciar viagem</button>`;
        if (isAgendaEditor) acoes += ` <button onclick="openAssignModal('${a.id}')" class="text-slate-500 hover:text-slate-700 text-xs font-medium ml-2">Editar motorista(s)</button>`;
      } else if (a.status === 'in_transit' && a.situacao !== 'cancelada' && (isAgendaEditor || (role === 'motorista' && (a.driver_ids || []).includes(currentUser.driverId)))) {
        acoes = `<button onclick="completeTrip('${a.id}')" class="text-slate-700 hover:text-slate-900 text-xs font-medium">Concluir viagem</button>`;
      } else if (a.status === 'rejected' && a.rejection_reason) {
        acoes = `<span class="text-xs text-red-500" title="${escapeHtml(a.rejection_reason)}">Motivo ⓘ</span>`;
      } else if (a.situacao === 'cancelada' && a.cancel_reason) {
        acoes = role === 'motorista' ? '<span class="text-slate-300 text-xs">—</span>' : `<span class="text-xs text-orange-500" title="${escapeHtml(a.cancel_reason)}">Cancelada ⓘ</span>`;
      }
      if (isAgendaEditor && (a.situacao === 'cancelada' || a.admin_decision === 'reprovada' || a.status === 'rejected')) {
        const reativar = `<button onclick="reactivateExcursion('${a.id}')" class="ml-2 rounded bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-200">↻ Reativar</button>`;
        acoes = acoes === SEM_ACOES_AGENDA ? reativar : acoes + reativar;
      }
      if (podeCancelar) {
        let cancelBtn = `<button onclick="openCancelModal('${a.id}')" class="ml-2 rounded bg-orange-50 px-1.5 py-0.5 text-xs font-semibold text-orange-700 ring-1 ring-orange-300 hover:bg-orange-100">🚫 Cancelar</button>`;
        // Escola: "Confirmar" (azul) acima de "Cancelar"; só ativo após a aprovação do
        // Admin. Depois de confirmada, resta apenas cancelar. Não bloqueia o Admin.
        if (role === 'escola') {
          const podeConfirmar = !a.escola_confirmada_em && !['rejected', 'completed', 'in_transit'].includes(a.status);
          const aprovadaAdmin = a.admin_decision === 'aprovada';
          const confirmBtn = podeConfirmar
            ? (aprovadaAdmin
              ? `<button onclick="confirmarViagemEscola('${a.id}')" class="bg-transparent px-0 py-0.5 text-xs font-semibold text-blue-700 hover:text-blue-900">✅ Confirmar</button>`
              : '<button disabled title="Disponível após a aprovação do Admin" class="cursor-not-allowed bg-transparent px-0 py-0.5 text-xs font-semibold text-slate-400">✅ Confirmar</button>')
            : '';
          cancelBtn = `<div class="inline-flex flex-col items-start gap-1 align-top">${confirmBtn}<span><button onclick="openCancelModal('${a.id}')" class="bg-transparent px-0 py-0.5 text-xs font-semibold text-red-700 hover:text-red-900">🚫 Cancelar</button>${dicaHtml('cancelamento')}</span></div>`;
        }
        acoes = acoes === SEM_ACOES_AGENDA ? cancelBtn : acoes + cancelBtn;
      }

      // A listagem só é cobrada depois que a viagem passou pelas duas validações (pedagogia
      // + admin/gestor) - nem todo pedido é aceito, então não faz sentido pedir a listagem
      // antes disso. "Validada" aqui = admin já atribuiu motorista (status vira "approved").
      const validadaCompletamente = viagemValidadaCompletamente(a);
      const precisaCoop = precisaCooperativa(a);
      const precisaAtf = precisaListagemComNomesDocumentos(a);
      const podeVerListagem = validadaCompletamente
        && (role === 'admin' || (role === 'escola' && a.school_id === currentUser.schoolId));
      const ehSolicitacaoExterna = a.solicitation_type === 'agendamento' || !a.school_id;
      if (validadaCompletamente && role === 'admin' && ehSolicitacaoExterna) {
        if (a.requester_email) {
          const extLabel = a.passenger_access_status === 'aberto' ? '🔗 Reenviar link' : (a.passenger_access_status === 'enviado' ? '👥 Revisar passageiros' : '🔗 Cadastro externo');
          const extBtn = `<button onclick="prepararLinkPassageiros('${a.id}')" class="text-indigo-600 hover:text-indigo-800 text-xs font-medium ml-2" title="${a.passenger_access_notified_at ? `Último envio: ${new Date(a.passenger_access_notified_at).toLocaleString('pt-BR')}` : 'Enviar link para a entidade cadastrar passageiros'}">${extLabel}</button>`;
          acoes = acoes === SEM_ACOES_AGENDA ? extBtn : acoes + extBtn;
        }
        const verListaBtn = `<button onclick="openPassengerModal('${a.id}')" class="text-slate-600 hover:text-slate-800 text-xs font-medium ml-2" title="Visualizar cadastro de passageiros">👥 Passageiros</button>`;
        acoes = acoes === SEM_ACOES_AGENDA ? verListaBtn : acoes + verListaBtn;
      }
      // Escola: com ATF "Não Precisa" não há ação de listagem na Agenda.
      const escolaSemListagem = role === 'escola' && a.atf_status === 'nao_precisa';
      if (podeVerListagem && !ehSolicitacaoExterna && !escolaSemListagem) {
        if (precisaAtf) {
          // Viagem pra fora de Nova Lima (ou com aluno PCD) e já com motorista(s)/veículo(s)
          // atribuído(s) -> listagem por veículo, com envio pro Drive e conferência do gestor
          // antes de seguir pra cooperativa (fluxo novo).
          const statusListagem = a.listagem_status || 'nao_enviada';
          let listaLabel = '📋 Listagem';
          if (role === 'escola') {
            listaLabel = statusListagem === 'nao_enviada' ? '📋 Preencher listagem'
              : statusListagem === 'rejeitada' ? '📋 Corrigir listagem'
              : statusListagem === 'enviada' ? '📋 Listagem (enviada)'
              : '📋 Listagem (aceita)';
          } else if (role === 'admin' && statusListagem === 'enviada') {
            listaLabel = '📋 Revisar listagem 🔔';
          }
          // E8: prazo único (48h antes da saída). Expirado, a escola não envia, mas ainda vê o que já enviou.
          const prazoExpirado = prazoListagemExpirado(a);
          const listaBtn = role === 'escola' && prazoExpirado && ['nao_enviada', 'rejeitada'].includes(statusListagem)
            ? `<span class="text-xs font-medium text-red-600 ml-2" title="Prazo encerrado em ${prazoListagemTexto(a)} — contate o Admin">📋 Prazo expirado</span>`
            : `<button onclick="openListagemVeiculoModal('${a.id}')" class="text-slate-500 hover:text-slate-700 text-xs font-medium ml-2" title="Listagem de passageiros por veículo (nome + documento)">${listaLabel}</button>`;
          acoes = acoes === SEM_ACOES_AGENDA ? listaBtn : acoes + listaBtn;
        } else {
          // Dentro de Nova Lima não há ATF nem lista de passageiros comum.
          const listaInfo = `<span class="text-xs text-slate-300 ml-2">📋 Sem lista ATF</span>`;
          acoes = acoes === SEM_ACOES_AGENDA ? listaInfo : acoes + listaInfo;
        }
      }
      if (isAgendaEditor) {
        const propostaBtn = `<button onclick="openValidacaoModal('${a.id}', true)" class="text-violet-600 hover:text-violet-800 text-xs font-medium ml-2" title="Visualizar a proposta pedagógica">📄 Proposta</button>`;
        const pcdView = (a.pca_count || 0) > 0
          ? `<button onclick="conferirListaPcd('${a.id}')" class="text-emerald-600 hover:text-emerald-800 text-xs font-medium ml-2">♿ Ver PCD</button>`
          : `<span class="ml-2 text-xs text-slate-300">♿ PCD</span>`;
        const atfView = precisaListagemComNomesDocumentos(a)
          ? `<button onclick="openListagemVeiculoModal('${a.id}')" class="text-amber-600 hover:text-amber-800 text-xs font-medium ml-2">📋 Ver ATF</button>`
          : `<span class="ml-2 text-xs text-slate-300">📋 ATF</span>`;
        acoes = acoes === SEM_ACOES_AGENDA ? propostaBtn + pcdView + atfView : acoes + propostaBtn + pcdView + atfView;
      }

      if (isAgendaEditor && a.doc_status === 'nao_enviado' && a.situacao !== 'cancelada' && a.status !== 'rejected') {
        const propostaBtn = `<button onclick="solicitarPropostaPedagogica('${a.id}')" class="text-blue-600 hover:text-blue-800 text-xs font-medium ml-2" title="Tornar o envio da proposta uma pendência da unidade">📄 Solicitar proposta</button>`;
        acoes = acoes === SEM_ACOES_AGENDA ? propostaBtn : acoes + propostaBtn;
      }
      if (podeDispensarProposta() && primeiraDaSerie(a) && a.situacao !== 'cancelada' && a.status !== 'rejected') {
        const dispBtn = propostaDispensada(a)
          ? `<button onclick="desfazerDispensaProposta('${a.id}')" class="text-amber-700 hover:text-amber-900 text-xs font-medium ml-2" title="Volta a exigir a proposta pedagógica">↺ Desfazer dispensa</button>`
          : (a.doc_status !== 'aceito' ? `<button onclick="dispensarPropostaPedagogica('${a.id}')" class="text-amber-700 hover:text-amber-900 text-xs font-medium ml-2" title="Validar sem proposta pedagógica">📄 Dispensar proposta</button>` : '');
        if (dispBtn) acoes = acoes === SEM_ACOES_AGENDA ? dispBtn : acoes + dispBtn;
      }

      if (isAgendaEditor) {
        const editBtn = `<button onclick="openExcursionEditor('${a.id}')" class="text-blue-600 hover:text-blue-800 text-xs font-medium ml-2" title="Editar todos os dados da viagem">✏️ Editar</button>`;
        const delBtn = `<button onclick="openDeleteExcursionModal('${a.id}')" class="text-red-600 hover:text-red-800 text-xs font-medium ml-2" title="Excluir permanentemente (diferente de Cancelar)">🗑️ Excluir</button>`;
        acoes = acoes === SEM_ACOES_AGENDA ? editBtn + delBtn : acoes + editBtn + delBtn;
        // Admin: "Ver listagem" depois de Editar/Excluir quando a unidade já enviou a listagem.
        if (['enviada', 'aceita'].includes(a.listagem_status) || (a.listagem_status === 'rejeitada' && lvTemControle(a))) {
          acoes += `<button onclick="openListagemVeiculoModal('${a.id}')" class="text-blue-600 hover:text-blue-800 text-xs font-bold ml-2" title="Abrir a listagem enviada para verificação">👁️ Ver listagem</button>`;
        }
        // "✉️ Cooperativa" depois de "Ver listagem": viagem com motorista(s) que exige ATF/PCD.
        if ((a.driver_ids || []).length && precisaCoop) {
          acoes += a.envio_coop_data
            ? `<button onclick="openCooperativaEmailModal('${a.id}')" class="text-blue-600 hover:text-blue-800 text-xs font-medium ml-2" title="Enviado em ${new Date(a.envio_coop_data + 'T00:00').toLocaleDateString('pt-BR')} - clique para reenviar">✉️ Reenviar</button>`
            : `<button onclick="openCooperativaEmailModal('${a.id}')" class="text-blue-600 hover:text-blue-800 text-xs font-medium ml-2">✉️ Cooperativa</button>`;
        }
      }
      if (role === 'escola' && a.school_id === currentUser.schoolId && a.recurrence_group_id && a.situacao !== 'cancelada' && a.status !== 'rejected') {
        const addDateBtn = '';
        acoes = acoes === SEM_ACOES_AGENDA ? addDateBtn : acoes + addDateBtn;
      }

      // Admin: listagem ATF já enviada à cooperativa aparece como "Envio Coop" no Status.
      const situacaoStatus = isAgendaEditor && !['cancelada', 'reprovada'].includes(a.situacao)
        ? (a.atf_status === 'emitida' ? 'aprovada' : (a.atf_cooperativa_enviado_em ? 'envio_coop' : a.situacao))
        : a.situacao;
      const situacaoBase = podeEditarSituacao
        ? `<select onchange="updateSituacao('${a.id}', this.value)" style="${SITUACAO_COLORS[situacaoStatus] || ''}" class="px-2 py-1 rounded text-xs font-medium border-0">
            ${Object.entries(SITUACAO_LABELS).map(([v, l]) => `<option value="${v}" ${situacaoStatus === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>`
        : `<span style="${SITUACAO_COLORS[a.situacao] || ''}" class="px-2 py-1 rounded text-xs font-medium">${SITUACAO_LABELS[a.situacao] || a.situacao}</span>`;
      const decisaoAdministrativa = a.admin_decision === 'aprovada'
        ? '<div class="mb-1 text-xs font-bold text-emerald-700">Aprovada</div>'
        : a.admin_decision === 'reprovada'
          ? '<div class="mb-1 text-xs font-bold text-red-700">Reprovada</div>'
          : '';
      // Situação = Agenda (decisão do Admin) + Confirmação (da unidade).
      // O dropdown/selo de situação passa para a coluna Status.
      const agendaSit = a.admin_decision === 'aprovada'
        ? '<span class="text-xs font-bold text-emerald-700">Aprovada</span>'
        : a.admin_decision === 'reprovada'
          ? '<span class="text-xs font-bold text-red-700">Reprovada</span>'
          : '<span class="text-xs text-slate-400">—</span>';
      const confirmacaoSit = a.escola_confirmada_em
        ? `<span class="text-xs font-bold text-blue-600" title="Confirmada em ${new Date(a.escola_confirmada_em).toLocaleDateString('pt-BR')}">Confirmada</span>`
        : '<span class="text-xs font-bold text-black">Pendente</span>';
      // Escola: coluna "Viagem" centralizada; aprovada pelo Admin aparece como "Agendada".
      const situacaoCell = role === 'escola'
        ? `<div class="text-center">${a.admin_decision === 'aprovada' ? '<span class="text-xs font-bold text-emerald-700">Agendada</span>' : agendaSit}</div>`
        : `<div class="flex gap-3 whitespace-nowrap">${agendaSit}${confirmacaoSit}</div>`;
      // Status = exatamente o conteúdo original da coluna Situação (decisão + dropdown).
      // Escola: só o selo, pois a decisão já aparece na coluna "Agenda".
      // Mais de um veículo: andamento das ATF por cooperativa abaixo do Status.
      let notaAtfVeiculos = '';
      if (role !== 'escola' && lvTemControle(a) && (a.driver_ids || []).length > 1 && precisaAtf && a.atf_status !== 'emitida' && !['cancelada', 'reprovada'].includes(a.situacao)) {
        const ids = a.driver_ids || [];
        const recusadas = ids.filter((did) => lvAtf(a, did) === 'rejeitada');
        const aceitas = ids.filter((did) => lvAtf(a, did) === 'aceita').length;
        if (recusadas.length) notaAtfVeiculos = `<div class="mt-1 text-[10px] font-bold text-red-700">ATF recusada · ${escapeHtml([...new Set(recusadas.map(lvCoopNome))].join(', '))}</div>`;
        else if (ids.some((did) => lvEnvio(a, did))) notaAtfVeiculos = `<div class="mt-1 text-[10px] text-slate-500">${aceitas} de ${ids.length} ATF aceitas</div>`;
      }
      const statusCell = role === 'escola' ? situacaoBase : `${decisaoAdministrativa}${situacaoBase}${notaAtfVeiculos}`;
      const confirmarViagemTd = role === 'escola' ? `<td class="py-3">${a.situacao === 'reprovada' ? '' : confirmacaoSit}</td>` : '';

      const atfCell = podeEditarOperacional
        ? `<select onchange="updateAtf('${a.id}', this.value)" style="${ATF_COLORS[a.atf_status] || ''}" class="px-2 py-1 rounded text-xs font-medium border-0">
            ${Object.entries(ATF_LABELS).map(([v, l]) => `<option value="${v}" ${a.atf_status === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>`
        : `<span style="${ATF_COLORS[a.atf_status] || ''}" class="px-2 py-1 rounded text-xs font-medium">${ATF_LABELS[a.atf_status] || a.atf_status}</span>`;

      const dt = (value) => value ? new Date(value).toLocaleDateString('pt-BR') : '';
      const exigeAtf = precisaAtf;
      const exigePcd = (a.pca_count || 0) > 0;
      const listaEscolaCell = [
        exigeAtf ? `<div class="text-xs">ATF: ${a.atf_lista_enviada_em ? dt(a.atf_lista_enviada_em) : '—'}</div>` : '',
        exigePcd ? `<div class="text-xs">PCD: ${a.pcd_lista_enviada_em ? dt(a.pcd_lista_enviada_em) : '—'}</div>` : '',
      ].filter(Boolean).join('') || '—';
      // Viagem com mais de um veículo e controle por veículo: uma linha por veículo.
      const porVeiculo = exigeAtf && lvTemControle(a) && (a.driver_ids || []).length > 1;
      const conferenciaAtfVeiculos = porVeiculo ? (a.driver_ids || []).map((did) => {
        const st = lvStatus(a, did);
        return `<div class="text-xs mb-1"><div><b>${escapeHtml(lvPlaca(did))}</b> · ATF${st === 'aceita' ? ' ✅' : st === 'rejeitada' ? ' ❌' : ''}</div><div class="text-slate-500">${st === 'aceita' ? dt(lvConferida(a, did)) : st === 'rejeitada' ? 'recusada' : 'aguardando'}</div></div>`;
      }).join('') : '';
      const respostaAtfVeiculos = porVeiculo ? (a.driver_ids || []).map((did) => {
        const atf = lvAtf(a, did), env = lvEnvio(a, did), e = lvMapa(a)[did] || {};
        const linha2 = atf === 'aceita' ? dt(lvAtfData(a, did)) : atf === 'rejeitada' ? dt(e.atf_em || a.atf_cooperativa_response_at) : (env ? 'enviada ' + dt(env) : '—');
        return `<div class="text-xs mb-1"><div><b>${escapeHtml(lvCoopNome(did))}</b> · ATF${atf === 'aceita' ? ' ✅' : atf === 'rejeitada' ? ' ❌ Recusada' : ' —'}</div><div class="text-slate-500">${linha2}</div></div>`;
      }).join('') : '';
      const conferenciaCell = [
        porVeiculo ? conferenciaAtfVeiculos : exigeAtf ? (role === 'admin' ? `<div class="text-xs"><div>ATF${a.atf_lista_conferida_em ? ' ✅' : ''}</div><div class="text-slate-500">${a.atf_lista_conferida_em ? dt(a.atf_lista_conferida_em) : '—'}</div></div>` : `<div class="text-xs">ATF ${a.atf_lista_conferida_em ? '✅ ' + dt(a.atf_lista_conferida_em) : '—'}</div>`) : '',
        exigePcd ? (role === 'admin' ? `<div class="text-xs"><div>PCD${a.pcd_lista_conferida_em ? ' ✅' : ''}</div><div class="text-slate-500">${a.pcd_lista_conferida_em ? dt(a.pcd_lista_conferida_em) : '—'}</div></div>` : `<div class="text-xs">PCD ${a.pcd_lista_conferida_em ? '✅ ' + dt(a.pcd_lista_conferida_em) : '—'}</div>`) : '',
      ].filter(Boolean).join('') || '—';
      const envioCoopCell = [
        porVeiculo ? respostaAtfVeiculos : exigeAtf ? (role === 'admin' && (a.atf_status === 'emitida' || a.atf_cooperativa_response === 'aceita') && (a.atf_emitida_em || a.atf_cooperativa_response_at)
          ? `<div class="text-xs"><div>ATF ✅</div><div class="text-slate-500">${dt(a.atf_emitida_em || a.atf_cooperativa_response_at)}</div></div>`
          : role === 'admin' && a.atf_cooperativa_response === 'rejeitada'
            ? `<div class="text-xs"><div>ATF ❌ Recusada</div><div class="text-slate-500">${dt(a.atf_cooperativa_response_at)}</div></div>`
            : `<div class="text-xs">ATF: ${a.atf_cooperativa_enviado_em ? dt(a.atf_cooperativa_enviado_em) : '—'}</div>`) : '',
        exigePcd ? `<div class="text-xs">PCD: ${a.pcd_cooperativa_enviado_em ? dt(a.pcd_cooperativa_enviado_em) : '—'}</div>` : '',
      ].filter(Boolean).join('') || '—';
      const parecerDataValidador = `<div class="text-xs text-slate-500">${a.doc_parecer_em ? new Date(a.doc_parecer_em).toLocaleDateString('pt-BR') : ''}</div><div class="text-xs text-slate-500">${escapeHtml(validatorFullName(a.doc_parecer_por) || '')}</div>`;
      const validacaoPedagogicaCell = propostaDispensada(a)
        ? `<div class="text-xs font-semibold text-amber-700">Dispensado</div>${parecerDataValidador}`
        : a.doc_status === 'aceito'
        ? `<div class="text-xs font-semibold text-emerald-700">Aprovado</div>${parecerDataValidador}`
        : a.doc_status === 'rejeitado'
          ? `<div class="text-xs font-semibold text-red-700">Reprovado</div>${parecerDataValidador}`
          : a.doc_status === 'correcoes'
            ? `<div class="text-xs font-semibold text-amber-700">Correções</div>${parecerDataValidador}`
            : a.doc_status === 'solicitada' || a.doc_status === 'nao_enviado'
              ? '<div class="text-xs font-semibold text-slate-500">Sem proposta</div>'
              : '<div class="text-xs font-semibold text-sky-700">Em análise</div>';

      const totalPax = totalPassengers(a);
      const dataFmt = new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR');
      const diaSemana = new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR', { weekday: 'long' });
      // Para a própria unidade, repetir o endereço da origem não agrega informação.
      // Mantemos-o para qualquer origem diferente da escola que está logada.
      const ocultarEnderecoDaOrigem = role === 'escola' && a.school_id === currentUser.schoolId;
      // Escola: origem/destino diferente da unidade logada mostra o endereço com a cidade.
      const comCidade = (endereco, cidade) => [endereco, cidade].map((x) => String(x || '').trim()).filter(Boolean).filter((x, i, arr) => !(i === 1 && arr[0].toLocaleLowerCase('pt-BR').includes(x.toLocaleLowerCase('pt-BR')))).join(' - ');
      const enderecoOrigemTxt = role === 'escola' ? comCidade(originAddress(a), originCity(a)) : originAddress(a);
      const nomeUnidadeLogada = role === 'escola' ? String(schoolName(currentUser.schoolId) || '').trim().toLocaleLowerCase('pt-BR') : '';
      const destinoEhUnidadeLogada = !!nomeUnidadeLogada && String(a.destination || '').trim().toLocaleLowerCase('pt-BR') === nomeUnidadeLogada;
      const enderecoDestinoTxt = !destinoEhUnidadeLogada ? comCidade(a.destination_address, a.city) : (a.destination_address || a.city);
      const enderecoOrigemTabela = ocultarEnderecoDaOrigem
        ? ''
        : `<div class="text-xs text-slate-500">${escapeHtml(enderecoOrigemTxt || '-')}</div>`;
      const enderecoOrigemCard = ocultarEnderecoDaOrigem
        ? ''
        : `<div class="text-xs text-slate-500">${escapeHtml(enderecoOrigemTxt || '-')}</div>`;
      // Escola: viagem reprovada mostra o motivo nas Ações.
      if (role === 'escola' && a.situacao === 'reprovada') {
        acoes = `<span class="text-xs font-medium text-red-700 whitespace-normal">Motivo: ${escapeHtml(a.rejection_reason || a.admin_decision_reason || 'não informado')}</span>`;
      }
      const temAcoes = acoes !== SEM_ACOES_AGENDA;
      const exibeMotoristas = isAgendaEditor || a.admin_decision === 'aprovada';
      const motoristasCell = exibeMotoristas ? driversLabelHtml(a.driver_ids) : (role === 'escola' && a.situacao === 'reprovada' ? '' : '<span class="text-slate-400">Aguardando aprovação</span>');
      const motoristaVinculado = ehMotorista && (a.driver_ids || []).includes(currentUser.driverId);
      const canceladaHojeMotorista = motoristaVinculado && a.situacao === 'cancelada' && a.trip_date === fmtDate(new Date());
      const outros = ehMotorista
        ? (a.driver_ids || []).filter((id) => id !== currentUser.driverId).map((id) => drivers.find((d) => d.id === id)).filter(Boolean)
        : [];
      const compartilhadaHtml = outros.map((d) => {
        const v = driverVehicle(d.id);
        return `${escapeHtml(d.name)}${d.phone ? ` • ${escapeHtml(d.phone)}` : ''}${v?.plate ? ` • ${escapeHtml(v.plate)}` : ''}`;
      }).join('<br>');
      const viagensIndicadas = motoristaVinculado ? numeroViagensIndicadas(a) : 1;

      const dataAtfReg = dt(a.atf_emitida_em || a.atf_cooperativa_response_at || a.atf_cooperativa_enviado_em);
      const tr = `
    <tr data-agenda-id="${a.id}" onclick="selecionarLinhaAgenda('${a.id}')" class="hover:bg-slate-50${agendaLinhaSelecionada === a.id ? ' agenda-linha-sel' : ''}">
      <td class="px-4 py-3 text-sm">
        <div class="font-medium">${dataFmt}</div>
        <div class="text-xs text-slate-500 capitalize">${diaSemana}</div>
        <div class="text-xs font-medium text-slate-600">${turnoLabel}</div>
      </td>
      <td class="px-4 py-3 text-sm">${hhmm(a.departure_time)}</td>
      <td class="px-4 py-3 text-sm">${hhmm(a.return_time)}</td>
      <td class="px-4 py-3 text-sm">
        <div>${escapeHtml(originName(a))}</div>
        ${enderecoOrigemTabela}
      </td>
      <td class="px-4 py-3 text-sm">
        <div>${escapeHtml(a.destination)}</div>
        <div class="text-xs text-slate-500">${escapeHtml(enderecoDestinoTxt || '-')}</div>
      </td>
      <td class="px-4 py-3 text-sm">
        <div class="font-medium">${totalPax} total</div>
        <div class="text-xs text-slate-500">${a.students_count || 0} alunos + ${a.companions_count || 0} acomp.${a.pca_count ? ` • ${a.pca_count} PCD + ${a.apoio_count || 0} apoio (veículo adaptado)` : ''}</div>
      </td>
      <td class="px-4 py-3 text-xs text-slate-500">
        <div>${a.created_at ? new Date(a.created_at).toLocaleDateString('pt-BR') : '-'}</div>
        <div>${escapeHtml(a.requester_name || '-')}</div>
      </td>
      <td class="px-4 py-3 text-xs text-slate-500">${validacaoPedagogicaCell}</td>
      <td class="px-4 py-3">${atfCell}${dataAtfReg ? `<span class="ag-dt">desde ${dataAtfReg}</span>` : ''}</td>
      <td class="px-4 py-3">${situacaoCell}</td>${confirmarViagemTd}
      <td class="px-4 py-3">${statusCell}${a.situacao_em ? `<span class="ag-dt">desde ${dt(a.situacao_em)}</span>` : ''}</td>
      <td class="px-4 py-3 text-xs">${motoristasCell}</td>
      <td class="px-4 py-3 whitespace-nowrap">${acoes}</td>
      <td class="px-4 py-3 text-sm text-center">${listaEscolaCell}</td>
      <td class="px-4 py-3 text-sm text-center">${conferenciaCell}</td>
      <td class="px-4 py-3 text-sm">${envioCoopCell}</td>
    </tr>`;

      // Cartão pro celular (mesmas informações da tabela, só que empilhadas em vez de
      // lado a lado) - segue o mesmo modelo de planilha que os motoristas já usam hoje:
      // Data/Turno, Saída/Retorno, Origem, Destino, Passageiros, ATF e Motorista(s) em
      // destaque; Situação como selo colorido no topo; as mesmas ações de sempre embaixo.
      const tl = usaLinhaTempo ? linhaTempoAgenda(a, {
        role, dt, totalPax, dataFmt, diaSemana, turnoLabel, acoes, temAcoes, motoristasCell, exibeMotoristas,
        situacaoStatusHtml: situacaoBase, precisaAtf, exigePcd, listaEscolaCell, conferenciaCell, envioCoopCell,
      }) : '';
      const card = `
    <div class="${ehMotorista ? 'driver-trip-card' : 'border'} ${canceladaHojeMotorista ? 'border-l-4 border-red-600 bg-red-50/40' : 'bg-white'} rounded-lg overflow-hidden shadow-sm" data-horario="${a.departure_time || ''}">
      <div class="px-4 py-2.5 flex items-center justify-between gap-2 ${canceladaHojeMotorista ? 'bg-red-50 border-b border-red-100' : 'bg-slate-50 border-b border-slate-100'}">
        <div class="text-sm">
          <span class="font-semibold">${dataFmt}</span>
          <span class="text-slate-500"> • ${turnoLabel}</span>
        </div>
        ${canceladaHojeMotorista ? '<span class="rounded-full bg-red-600 px-2 py-1 text-[10px] font-extrabold tracking-wide text-white">VIAGEM CANCELADA</span>' : statusCell}
      </div>
      <div class="p-4 space-y-2.5 text-sm">
        <div class="flex items-center justify-between gap-2">
          <span class="text-slate-500 text-xs">Saída → Retorno</span>
          <span class="font-bold text-base text-slate-800">${horaComH(a.departure_time)} → ${horaComH(a.return_time)}</span>
        </div>
        ${canceladaHojeMotorista ? `<div class="rounded-md border-l-4 border-red-600 bg-red-50 px-3 py-2 text-xs leading-5 text-red-800"><strong>Cancelada pela unidade.</strong>${a.cancelled_at ? ` ${new Date(a.cancelled_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.` : ''}<br>Motivo: ${escapeHtml(a.cancel_reason || 'Não informado.')}</div>` : ''}
        <div>
          <div class="text-slate-500 text-xs">Origem</div>
          <div class="font-medium">${escapeHtml(originName(a))}</div>
          ${enderecoOrigemCard}
        </div>
        <div>
          <div class="text-slate-500 text-xs">Destino</div>
          <div class="font-medium">${escapeHtml(a.destination)}</div>
          <div class="text-xs text-slate-500">${escapeHtml(enderecoDestinoTxt || '-')}</div>
        </div>
        <div class="flex items-center justify-between gap-2">
          <span class="text-slate-500 text-xs">Passageiros</span>
          <span class="font-medium">${totalPax} total</span>
        </div>
        ${motoristaVinculado ? `<div class="rounded-lg bg-emerald-50 px-3 py-2 text-left text-sm font-bold text-emerald-800">Número de viagens: ${String(viagensIndicadas).padStart(2, '0')}</div>` : ''}
        <div class="flex items-center justify-between gap-2">
          <span class="text-slate-500 text-xs">ATF</span>
          ${atfCell}
        </div>
        ${!ehMotorista ? `<div class="flex items-start justify-between gap-2">
          <span class="text-slate-500 text-xs">${role === 'escola' ? 'Viagem' : 'Situação'}</span>
          <span class="text-right">${situacaoCell}</span>
        </div>` : ''}
        ${role === 'escola' ? `<div class="flex items-start justify-between gap-2">
          <span class="text-slate-500 text-xs">Confirmar viagem</span>
          <span class="text-right">${confirmacaoSit}</span>
        </div>` : ''}
        ${!ehMotorista ? `<div class="flex items-start justify-between gap-2">
          <span class="text-slate-500 text-xs">Validação pedagógica</span>
          <span class="text-right">${validacaoPedagogicaCell}</span>
        </div>` : ''}
        ${!ehMotorista ? `<div class="flex items-center justify-between gap-2">
          <span class="text-slate-500 text-xs">Motorista(s)</span>
          <span class="text-right">${motoristasCell}</span>
        </div>` : ''}
        ${ehMotorista ? `<div class="text-xs text-slate-600"><span class="text-slate-400">Solicitante:</span> ${escapeHtml(a.requester_name || schoolName(a.school_id) || '-')} ${requesterContact(a) ? `• ${escapeHtml(requesterContact(a))}` : ''}</div>` : ''}
        ${ehMotorista && compartilhadaHtml ? `<div class="text-xs text-slate-600 bg-slate-50 rounded p-2"><span class="text-slate-400">Viagem compartilhada:</span><br>${compartilhadaHtml}</div>` : ''}
      </div>
      ${temAcoes ? `<div class="px-4 py-3 border-t border-slate-100 bg-slate-50 flex flex-wrap gap-x-1 gap-y-2">${acoes}</div>` : ''}
    </div>`;

      return { tr, card, tl };
    });
  tbody.innerHTML = linhas.map((l) => l.tr).join('');
  if (tlWrap && usaLinhaTempo) {
    const cab = role === 'escola'
      ? '<div class="tl-cab tl-esc"><span>Data da viagem</span><span>Saída</span><span>Retorno</span><span>Viagem e evolução</span><span>Ações</span></div>'
      : '<div class="tl-cab tl-ped"><span>Data da viagem</span><span>Viagem e evolução</span><span>Ações</span></div>';
    tlWrap.innerHTML = cab + linhas.map((l) => l.tl).join('');
  }
  if (cardsWrap) cardsWrap.innerHTML = linhas.map((l) => l.card).join('');
}

// ============ AGENDA POR DATA (Motorista) - semana inteira OU hoje + próximos 3 dias ============
// Resolve o problema de "sexta-feira sem saber a agenda de segunda": a Agenda normal
// (Minhas Viagens) e o filtro "semana" ali são presos à semana de calendário
// (domingo-sábado), então numa sexta a "semana" acaba na própria sexta. Aqui a opção
// "Hoje + 3 dias" é uma janela móvel a partir de hoje - numa sexta ela sempre alcança
// a segunda-feira seguinte.
let agendaPorDataModo = 'proximos';

function setAgendaPorDataModo(modo) {
  agendaPorDataModo = modo;
  renderAgendaPorData();
}

function renderAgendaPorData() {
  const btnSemana = document.getElementById('btnAgendaDataSemana');
  const btnProximos = document.getElementById('btnAgendaDataProximos');
  if (btnSemana && btnProximos) {
    btnSemana.className = 'px-3 py-1.5 rounded-md font-medium ' + (agendaPorDataModo === 'semana' ? 'bg-white shadow text-emerald-700' : 'text-slate-500');
    btnProximos.className = 'px-3 py-1.5 rounded-md font-medium ' + (agendaPorDataModo === 'proximos' ? 'bg-white shadow text-emerald-700' : 'text-slate-500');
  }

  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  let start, end;
  if (agendaPorDataModo === 'semana') {
    start = new Date(hoje); start.setDate(hoje.getDate() - hoje.getDay());
    end = new Date(start); end.setDate(start.getDate() + 6);
  } else {
    start = new Date(hoje);
    end = new Date(hoje); end.setDate(hoje.getDate() + 3);
  }
  const startStr = fmtDate(start);
  const endStr = fmtDate(end);
  const hojeStr = fmtDate(hoje);

  // "Minhas próximas viagens" é pessoal: apenas viagens confirmadas do motorista
  // logado. A visão de todos os motoristas está em Agenda Geral.
  const fonte = currentUser?.role === 'motorista'
    ? agenda.filter((a) => (viagemConfirmadaParaMotorista(a) || (a.situacao === 'cancelada' && a.trip_date === hojeStr && (a.driver_ids || []).includes(currentUser.driverId))) && (a.driver_ids || []).includes(currentUser.driverId))
    : getVisibleAgenda();
  const visiveis = fonte.filter((a) => a.trip_date >= startStr && a.trip_date <= endStr && (a.situacao !== 'cancelada' || a.trip_date === hojeStr) && a.situacao !== 'reprovada');
  const porDia = {};
  visiveis.forEach((a) => { (porDia[a.trip_date] = porDia[a.trip_date] || []).push(a); });

  const dias = [];
  const cursor = new Date(start);
  while (cursor <= end) { dias.push(fmtDate(cursor)); cursor.setDate(cursor.getDate() + 1); }

  const container = document.getElementById('agendaPorDataLista');
  if (!container) return;
  container.innerHTML = dias.map((dataStr) => {
    const trips = (porDia[dataStr] || []).slice().sort((a, b) => (a.departure_time || '').localeCompare(b.departure_time || ''));
    const dObj = new Date(dataStr + 'T00:00');
    const diaSemana = dObj.toLocaleDateString('pt-BR', { weekday: 'long' });
    const dataFmt = dObj.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    const isHoje = dataStr === hojeStr;
    return `
      <div class="border rounded-lg overflow-hidden ${isHoje ? 'border-emerald-300' : 'border-slate-200'}">
        <div class="px-4 py-2 flex items-center justify-between ${isHoje ? 'bg-emerald-50' : 'bg-slate-50'}">
          <div class="font-semibold text-sm capitalize">${diaSemana} <span class="text-slate-500 font-normal">- ${dataFmt}</span>${isHoje ? ' <span class="ml-1 text-xs bg-emerald-600 text-white px-2 py-0.5 rounded-full">Hoje</span>' : ''}</div>
          <div class="text-xs text-slate-500">${trips.length ? trips.length + ' viagem(ns)' : 'sem viagens'}</div>
        </div>
        <div class="divide-y divide-slate-100" data-dia="${dataStr}">
          ${trips.length ? trips.map(renderAgendaPorDataItem).join('') : '<div class="px-4 py-3 text-sm text-slate-400" data-placeholder="1">Nenhuma viagem atribuída</div>'}
        </div>
      </div>`;
  }).join('');

  // PEDIDO DO USUÁRIO ("a mesma regra de apresentar no bora lá na tela hoje,
  // vale para a tela próximas"): mescla a van do MarkCarro (mesma placa deste
  // motorista) dentro do bloco de cada dia, pelo horário - ver
  // mesclarAgendaMarkCarroPorDia().
  if (currentUser?.role === 'motorista') mesclarAgendaMarkCarroPorDia(container, startStr, endStr);
}

function renderAgendaPorDataItem(a, agendaGeral = false) {
  let acao = '';
  const canceladaHoje = a.situacao === 'cancelada' && a.trip_date === fmtDate(new Date());
  if (a.status === 'approved' && !canceladaHoje) acao = `<button onclick="startTransit('${a.id}')" class="text-blue-600 hover:text-blue-800 text-xs font-medium whitespace-nowrap">Iniciar viagem</button>`;
  else if (a.status === 'in_transit' && !canceladaHoje) acao = `<button onclick="completeTrip('${a.id}')" class="text-slate-700 hover:text-slate-900 text-xs font-medium whitespace-nowrap">Concluir viagem</button>`;
  const totalPax = totalPassengers(a);
  const minhaViagem = currentUser?.role === 'motorista' && (a.driver_ids || []).includes(currentUser.driverId);
  const outros = !agendaGeral && currentUser?.role === 'motorista'
    ? (a.driver_ids || []).filter((id) => id !== currentUser.driverId).map((id) => drivers.find((d) => d.id === id)).filter(Boolean)
    : [];
  const compartilhadaHtml = outros.map((d) => {
    const v = driverVehicle(d.id);
    return `${escapeHtml(d.name)}${d.phone ? ` • ${escapeHtml(d.phone)}` : ''}${v?.plate ? ` • ${escapeHtml(v.plate)}` : ''}`;
  }).join('<br>');
  const numeroViagens = minhaViagem ? numeroViagensIndicadas(a) : 1;
  return `
    <div class="driver-trip-card px-4 py-4 flex items-center justify-between gap-3 ${canceladaHoje ? 'border-l-4 border-red-600 bg-red-50/40' : 'bg-white'} rounded-xl mb-3" data-horario="${a.departure_time || ''}">
      <div>
        <div class="font-medium text-sm">${escapeHtml(originName(a))} → ${escapeHtml(a.destination)}</div>
        <div class="font-bold text-sm text-slate-700">${horaComH(a.departure_time)} → ${horaComH(a.return_time)} <span class="font-normal text-xs text-slate-500">• ${totalPax} passageiros SEMED</span></div>
        ${canceladaHoje ? `<div class="mt-2 rounded-md border-l-4 border-red-600 bg-red-50 px-2 py-1.5 text-xs text-red-800"><strong>VIAGEM CANCELADA</strong>${a.cancelled_at ? ` às ${new Date(a.cancelled_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}<br>Motivo: ${escapeHtml(a.cancel_reason || 'Não informado.')}</div>` : ''}
        <div class="text-xs text-slate-500 mt-1">${escapeHtml(originAddress(a) || '-')}</div>
        <div class="text-xs text-slate-500 mt-1">${escapeHtml(a.destination_address || a.city || '-')}</div>
        ${agendaGeral ? `<div class="text-xs text-slate-700 mt-2"><span class="text-slate-400">Motorista(s) escalado(s):</span> ${driversLabelHtml(a.driver_ids)}</div>` : ''}
        ${minhaViagem ? `<div class="mt-2 inline-flex rounded-md bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800">Número de viagens: ${String(numeroViagens).padStart(2, '0')}</div>` : ''}
        ${currentUser?.role === 'motorista' ? `<div class="text-xs text-slate-600 mt-1">Solicitante: ${escapeHtml(a.requester_name || schoolName(a.school_id) || '-')}${requesterContact(a) ? ` • ${escapeHtml(requesterContact(a))}` : ''}</div>` : ''}
        ${compartilhadaHtml ? `<div class="text-xs text-slate-600 mt-1">Compartilhada com:<br>${compartilhadaHtml}</div>` : ''}
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <span style="${SITUACAO_COLORS[a.situacao] || ''}" class="px-2 py-1 rounded text-xs font-medium">${canceladaHoje ? 'Cancelada' : (SITUACAO_LABELS[a.situacao] || a.situacao)}</span>
        ${minhaViagem ? acao : ''}
      </div>
    </div>`;
}

let editExcursionId = null;
function openExcursionEditor(id) {
  if (!ehAgendaAdmin()) return;
  const trip = agenda.find((a) => a.id === id); if (!trip) return;
  editExcursionId = id;
  const set = (field, value) => { const el = document.getElementById(field); if (el) el.value = value ?? ''; };
  set('editTripDate', trip.trip_date); set('editDepartureTime', hhmm(trip.departure_time)); set('editReturnTime', hhmm(trip.return_time));
  set('editOriginName', originName(trip)); set('editOriginAddress', originAddress(trip)); set('editOriginCity', originCity(trip));
  set('editDestination', trip.destination); set('editDestinationAddress', trip.destination_address); set('editCity', trip.city);
  set('editStudentsCount', trip.students_count || 0); set('editCompanionsCount', trip.companions_count || 0); set('editRequesterContact', trip.requester_contact); set('editNotes', trip.notes);
  document.getElementById('editSituacao').innerHTML = Object.entries(SITUACAO_LABELS).map(([v, l]) => `<option value="${v}" ${trip.situacao === v ? 'selected' : ''}>${l}</option>`).join('');
  document.getElementById('editAtfStatus').innerHTML = Object.entries(ATF_LABELS).map(([v, l]) => `<option value="${v}" ${trip.atf_status === v ? 'selected' : ''}>${l}</option>`).join('');
  document.getElementById('excursionEditorModal').classList.remove('hidden');
}

let agendaGeralModo = 'proximos';
function setAgendaGeralModo(modo) { agendaGeralModo = modo; renderAgendaGeralMotorista(); }

async function renderAgendaGeralMotorista() {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const inicio = fmtDate(hoje);
  const fimData = new Date(hoje);
  if (agendaGeralModo === 'proximos') fimData.setDate(fimData.getDate() + 3);
  const fim = fmtDate(fimData);
  const hojeBtn = document.getElementById('btnAgendaGeralHoje');
  const proximosBtn = document.getElementById('btnAgendaGeralProximos');
  if (hojeBtn) hojeBtn.className = 'px-3 py-1.5 rounded-md font-medium ' + (agendaGeralModo === 'hoje' ? 'bg-white shadow text-emerald-700' : 'text-slate-500');
  if (proximosBtn) proximosBtn.className = 'px-3 py-1.5 rounded-md font-medium ' + (agendaGeralModo === 'proximos' ? 'bg-white shadow text-emerald-700' : 'text-slate-500');
  const viagens = agenda.filter((a) => (viagemConfirmadaParaMotorista(a) || (a.situacao === 'cancelada' && a.trip_date === inicio)) && a.trip_date >= inicio && a.trip_date <= fim)
    .sort((a, b) => (a.trip_date + (a.departure_time || '')).localeCompare(b.trip_date + (b.departure_time || '')));
  const porDia = {};
  viagens.forEach((a) => { (porDia[a.trip_date] ||= []).push(a); });

  // PEDIDO DO USUÁRIO ("mesma regra de apresentar no bora lá na tela hoje,
  // vale pra tela geral"): busca a van do MarkCarro (mesma placa deste
  // motorista) ANTES de montar os blocos de dia, pra incluir também um dia
  // que só tenha corrida do MarkCarro (sem nenhuma do Bora Lá nele).
  const minhaPlaca = placaDoMotoristaAtual();
  const porDiaMc = {};
  let erroMc = false;
  if (minhaPlaca) {
    try {
      const doMarkCarro = await buscarAgendaMarkCarro(inicio, fim);
      (doMarkCarro || [])
        .filter((l) => normalizarPlaca(l.placa) === normalizarPlaca(minhaPlaca))
        .forEach((l) => { (porDiaMc[l.data_viagem] ||= []).push(l); });
    } catch (e) {
      console.error('Erro ao buscar agenda do MarkCarro (Agenda Geral):', e);
      erroMc = true;
    }
  }

  const container = document.getElementById('agendaGeralLista');
  if (!container) return;
  const dias = [...new Set([...Object.keys(porDia), ...Object.keys(porDiaMc)])].sort();
  container.innerHTML = dias.length ? dias.map((data) => {
    const d = new Date(data + 'T00:00');
    const rotulo = d.toLocaleDateString('pt-BR', { weekday:'long', day:'2-digit', month:'2-digit' });
    const totalViagens = (porDia[data]?.length || 0) + (porDiaMc[data]?.length || 0);
    // Cards do Bora Lá e do MarkCarro juntos no mesmo bloco do dia, ordenados
    // por horário de saída (destaque visual do MarkCarro é a própria borda
    // azul do cardMarkCarroHTML()).
    const cards = [
      ...(porDia[data] || []).map((a) => ({ horario: a.departure_time || '', html: renderAgendaPorDataItem(a, true) })),
      ...(porDiaMc[data] || []).map((l) => ({ horario: l.hora_saida || '', html: cardMarkCarroHTML(l, true) })),
    ].sort((x, y) => x.horario.localeCompare(y.horario)).map((c) => c.html).join('');
    return `<div class="border rounded-xl overflow-hidden"><div class="px-4 py-3 bg-slate-50 border-b flex justify-between"><strong class="capitalize">${rotulo}</strong><span class="text-xs text-slate-500">${totalViagens} viagem(ns)</span></div><div class="p-3">${cards}</div></div>`;
  }).join('') : '<p class="text-center text-sm text-slate-500 py-8">Nenhuma viagem confirmada neste período.</p>';

  document.getElementById('agendaGeralMarkCarroAviso')?.classList.toggle('hidden', !erroMc);
}

// Soma no card "Corridas hoje" do dashboard do motorista (renderDashboard())
// as viagens do MarkCarro de hoje com a mesma placa - ver comentário lá.
async function atualizarStatHojeComMarkCarro(baseBoraLa, hojeStr) {
  const minhaPlaca = placaDoMotoristaAtual();
  const el = document.getElementById('statHoje');
  if (!minhaPlaca || !el) return;
  try {
    const doMarkCarro = await buscarAgendaMarkCarro(hojeStr, hojeStr);
    const totalMc = (doMarkCarro || []).filter((l) => normalizarPlaca(l.placa) === normalizarPlaca(minhaPlaca)).length;
    if (totalMc) el.textContent = baseBoraLa + totalMc;
  } catch (e) {
    console.error('Erro ao somar corridas do MarkCarro no dashboard:', e);
  }
}

// Busca a agenda pública (só leitura) do MarkCarro - outro projeto Supabase - via a
// função (RPC) agenda_publica_veiculos, entregue como SQL pro Admin rodar lá. Devolve
// [{sistema:'markcarro', placa, data_viagem, hora_saida, hora_retorno, detalhe, status}].
async function buscarAgendaMarkCarro(desde, ate) {
  const resp = await fetch(`${MARKCARRO_SUPABASE_URL}/rest/v1/rpc/agenda_publica_veiculos`, {
    method: 'POST',
    headers: {
      apikey: MARKCARRO_ANON_KEY,
      Authorization: `Bearer ${MARKCARRO_ANON_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_desde: desde, p_ate: ate }),
  });
  if (!resp.ok) {
    const corpo = await resp.json().catch(() => ({}));
    throw new Error(corpo?.message || corpo?.error || 'Erro ao buscar agenda do MarkCarro');
  }
  return await resp.json();
}

// Placa(s) de uma excursão do Bora Lá - deriva de excursion_drivers (a.driver_ids,
// carregado em loadExcursionDriversInto) -> drivers.vehicle_id -> vehicles.plate. Uma
// excursão pode ter mais de um motorista/veículo atribuído.
function placasDaExcursao(trip) {
  const placas = (trip.driver_ids || [])
    .map((id) => drivers.find((d) => d.id === id))
    .filter(Boolean)
    .map((d) => vehicles.find((v) => v.id === d.vehicle_id)?.plate)
    .filter(Boolean);
  return [...new Set(placas)];
}

// Nome(s) do(s) motorista(s) de uma excursão do Bora Lá (mesma fonte que
// placasDaExcursao) - PEDIDO DO USUÁRIO ("traga os nomes da escala"): junta
// o(s) nome(s) com " / " quando a excursão tem mais de um motorista/van.
function motoristasDaExcursao(trip) {
  const nomes = (trip.driver_ids || [])
    .map((id) => drivers.find((d) => d.id === id))
    .filter(Boolean)
    .map((d) => d.name)
    .filter(Boolean);
  return [...new Set(nomes)];
}

// Placa da van do motorista logado (currentUser.driverId -> drivers.vehicle_id ->
// vehicles.plate) - usada pra filtrar a agenda do MarkCarro só pela van dele.
function placaDoMotoristaAtual() {
  if (!currentUser?.driverId) return null;
  const driver = drivers.find((d) => d.id === currentUser.driverId);
  if (!driver) return null;
  return vehicles.find((v) => v.id === driver.vehicle_id)?.plate || null;
}

// Placa "normalizada" (só letras/números maiúsculos) pra comparar a placa
// cadastrada aqui no Bora Lá com a placa cadastrada no MarkCarro - são 2
// cadastros de texto livre, digitados por pessoas diferentes em sistemas
// diferentes ("ABC-1234" vs "ABC1234" vs "abc 1234" etc.), então comparar
// direto (só toUpperCase) pode nunca bater mesmo sendo a mesma van, e a
// van do MarkCarro simplesmente nunca aparece pro motorista - sem erro
// nenhum, silenciosamente. Usado em toda comparação de placa entre os 2
// sistemas (Hoje, Próximas, Agenda Geral, dashboard).
function normalizarPlaca(p) {
  return (p || '').toString().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// Card de uma corrida do MarkCarro (mesma placa do motorista logado), no mesmo
// "molde" visual do card do Bora Lá (driver-trip-card) - PEDIDO DO USUÁRIO
// ("use a mesma configuração do card do bora lá, com informações do
// solicitante e setor"). Borda azul + etiqueta "MarkCarro" no lugar da
// situação/motorista(s) do Bora Lá, já que esses conceitos não existem lá
// (nem ATF, nem "Número de viagens"). data-horario é usado por
// mesclarAgendaMarkCarroPorDia() pra ordenar junto com os cards do Bora Lá.
function cardMarkCarroHTML(l, mostrarMotorista = false) {
  // PEDIDO DO USUÁRIO ("aparece a viagem agendada no markcarro, mas não
  // aparece sómente IDA ou Volta - tem que aparecer conforme o gravado no
  // markcarro"): quando a RPC do MarkCarro manda l.sentido = 'ida' ou
  // 'volta' (motorista/van diferente em cada trecho - ver SQL
  // agenda_publica_veiculos), negrita o sentido no lugar do rótulo "Saída →
  // Retorno" e sublinha só o horário correspondente àquele trecho. Quando
  // sentido é 'ambos' (mesma van faz os 2 trechos) ou vier vazio (RPC
  // antiga, antes dessa atualização), mantém o comportamento de sempre.
  const destacarIda = l.sentido === 'ida';
  const destacarVolta = l.sentido === 'volta';
  // PEDIDO DO USUÁRIO (o <strong> sozinho só deixava em negrito, do mesmo
  // tamanho pequeno do rótulo "Saída → Retorno" - queria destaque de
  // verdade): quando é só Ida ou só Volta, o rótulo passa a usar a MESMA
  // classe do horário ao lado (text-base font-bold), não mais o texto
  // cinza pequeno.
  // PEDIDO DO USUÁRIO ("pedi para sublinhar a palavra ida ou volta - não
  // falei pra tirar a formatação do texto que já estava E SUBLINHE A
  // PALAVRA"): mantém o destaque grande/negrito/azul de antes pra Ida/Volta
  // (não é mais só texto cinza pequeno) e ACRESCENTA o sublinhado na
  // palavra, além do sublinhado que já existia no horário correspondente.
  const classeRotulo = (destacarIda || destacarVolta) ? 'text-base font-bold text-blue-700' : 'text-slate-500 text-xs';
  const rotuloHorario = destacarIda ? '<u>Ida</u>' : destacarVolta ? '<u>Volta</u>' : 'Saída → Retorno';
  const horaSaidaHTML = destacarIda ? `<u>${escapeHtml(horaComH(l.hora_saida))}</u>` : escapeHtml(horaComH(l.hora_saida));
  const horaRetornoHTML = l.hora_retorno ? (destacarVolta ? `<u>${escapeHtml(horaComH(l.hora_retorno))}</u>` : escapeHtml(horaComH(l.hora_retorno))) : '';
  return `
    <div class="driver-trip-card rounded-lg overflow-hidden bg-white shadow-sm border-l-4 border-blue-400 mb-3" data-horario="${escapeHtml(l.hora_saida || '')}">
      <div class="px-4 py-2.5 flex items-center justify-between gap-2 bg-blue-50 border-b border-blue-100">
        <span class="text-sm font-semibold">${l.data_viagem ? new Date(l.data_viagem + 'T00:00').toLocaleDateString('pt-BR') : ''}</span>
        <span class="px-2 py-1 rounded text-xs font-bold bg-blue-600 text-white whitespace-nowrap">🚐 MarkCarro</span>
      </div>
      <div class="p-4 space-y-2.5 text-sm">
        <div class="flex items-center justify-between gap-2">
          <span class="${classeRotulo}">${rotuloHorario}</span>
          <span class="font-bold text-base text-slate-800">${horaSaidaHTML}${horaRetornoHTML ? ' → ' + horaRetornoHTML : ''}</span>
        </div>
        <div>
          <div class="text-slate-500 text-xs">Origem</div>
          <div class="font-medium">${escapeHtml(l.origem || '-')}</div>
        </div>
        <div>
          <div class="text-slate-500 text-xs">Destino</div>
          <div class="font-medium">${escapeHtml(l.destino || '-')}</div>
        </div>
        ${l.qtd_pessoas ? `<div class="flex items-center justify-between gap-2">
          <span class="text-slate-500 text-xs">Passageiros</span>
          <span class="font-medium">${escapeHtml(l.qtd_pessoas)} total</span>
        </div>` : ''}
        ${l.nome_solicitante ? `<div class="text-xs text-slate-600"><span class="text-slate-400">Solicitante:</span> ${escapeHtml(l.nome_solicitante)}${l.telefone_solicitante ? ` • ${escapeHtml(l.telefone_solicitante)}` : ''}</div>` : ''}
        ${mostrarMotorista && l.motorista ? `<div class="text-xs text-slate-700"><span class="text-slate-400">Motorista(s) escalado(s):</span> ${escapeHtml(l.motorista)}</div>` : ''}
        ${l.justificativa ? `<div class="text-xs text-slate-600"><span class="text-slate-400">Justificativa:</span> ${escapeHtml(l.justificativa)}</div>` : ''}
      </div>
    </div>`;
}

// Insere 1 card do MarkCarro dentro de um container que já tem cards do Bora Lá
// marcados com [data-horario], respeitando a ordem por horário de saída.
function inserirCardMarkCarroPorHorario(container, l) {
  if (!container) return;
  container.querySelector('[data-placeholder]')?.remove();
  const temp = document.createElement('div');
  temp.innerHTML = cardMarkCarroHTML(l).trim();
  const card = temp.firstElementChild;
  const proximo = Array.from(container.querySelectorAll(':scope > [data-horario]'))
    .find((el) => (el.dataset.horario || '') > (l.hora_saida || ''));
  if (proximo) container.insertBefore(card, proximo);
  else container.appendChild(card);
}

// Busca a agenda do MarkCarro no período, filtra pela placa do motorista
// logado e mescla, por horário, dentro dos containers de cada dia
// (marcados com [data-dia="YYYY-MM-DD"], dentro de `raiz`) - PEDIDO DO
// USUÁRIO ("a mesma regra de apresentar no bora lá na tela hoje, vale para a
// tela próximas e tela geral"). Usada pela tela "Agendas de Hoje" (raiz é o
// próprio container de 1 dia só) e "Próximas viagens" (raiz tem 1
// [data-dia] por dia da janela) - a "Agenda Geral" resolve isso no próprio
// renderAgendaGeralMotorista() (ela já é assíncrona e precisa incluir dias
// que só têm corrida do MarkCarro, sem nenhuma do Bora Lá).
async function mesclarAgendaMarkCarroPorDia(raiz, desde, ate) {
  const minhaPlaca = placaDoMotoristaAtual();
  if (!minhaPlaca || !raiz) return;
  try {
    const doMarkCarro = await buscarAgendaMarkCarro(desde, ate);
    (doMarkCarro || [])
      .filter((l) => normalizarPlaca(l.placa) === normalizarPlaca(minhaPlaca))
      .forEach((l) => {
        const container = raiz.dataset && raiz.dataset.dia !== undefined
          ? raiz
          : raiz.querySelector(`[data-dia="${l.data_viagem}"]`);
        inserirCardMarkCarroPorHorario(container, l);
      });
  } catch (e) {
    console.error('Erro ao mesclar agenda do MarkCarro:', e);
  }
}

// AGENDA COMBINADA (Admin): Bora Lá + MarkCarro, só leitura - ver comentário na seção
// "screen-agendacombinada" do app.html. Não confirma/cancela/atribui nada.

// ============ SOLICITAÇÕES CARRO (MarkCarro) ============
// Tudo é lido/gravado no MarkCarro (Edge Function bora-la-solicitacoes). O login é o mesmo
// e-mail nas duas aplicações; o Bora Lá não gerencia corridas nem guarda as solicitações.
let carroContexto = null;
let carroSolicitacoes = [];
let carroCondutores = {};
async function carroApi(action, payload = {}) {
  if (!sb) throw new Error('Esta tela precisa da conexão com o Supabase.');
  const { data: { session } } = await sb.auth.getSession();
  if (!session?.access_token) throw new Error('Sua sessão expirou. Entre novamente.');
  let resp;
  try {
    resp = await fetch(MARKCARRO_SOLICITACOES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: MARKCARRO_ANON_KEY, Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ action, ...payload }),
    });
  } catch (err) {
    // Bloqueio de rede/CORS: função não publicada no MarkCarro ou com "Verify JWT" ligado.
    throw new Error('Não foi possível conectar ao MarkCarro. Confira se a função "bora-la-solicitacoes" está publicada no projeto MarkCarro e com "Enforce JWT verification" desligado.');
  }
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || json.error) throw new Error(json.error || `Falha na comunicação com o MarkCarro (${resp.status}).`);
  return json;
}
async function carroCarregarContexto(forcar = false) {
  if (!carroContexto || forcar) carroContexto = await carroApi('contexto');
  return carroContexto;
}
function carroDataBR(d) { return d ? new Date(String(d).slice(0, 10) + 'T00:00').toLocaleDateString('pt-BR') : '-'; }
function carroStatusBadge(st) {
  const cls = { Confirmada: 'mc-confirmada', Cancelada: 'mc-cancelada', 'Em Análise': 'mc-em-analise', Ocupado: 'mc-ocupado', Desprezado: 'mc-desprezado' }[st] || 'mc-pendente';
  return `<span class="mc-badge ${cls}">${escapeHtml(st || 'Pendente')}</span>`;
}
function carroDescreverCondutor(email) {
  const c = carroCondutores[String(email || '').toLowerCase()];
  if (!c) return escapeHtml(email || '');
  return escapeHtml(`${c.nome}${c.capacidade ? ` (${c.capacidade})` : ''}${c.telefone ? ` · ${c.telefone}` : ''}`);
}
function carroCondutorTexto(s) {
  if (s.status === 'Ocupado') return 'Sem veículo disponível';
  if (s.status !== 'Confirmada') return 'Aguardando confirmação do gestor';
  const ida = s.condutor_ida || '', volta = s.condutor_volta || '';
  if (!ida && !volta) return 'Condutor ainda não atribuído';
  if (ida && volta && ida === volta) return `Ida e Volta: ${carroDescreverCondutor(ida)}`;
  return [ida ? `Ida: ${carroDescreverCondutor(ida)}` : '', volta ? `Volta: ${carroDescreverCondutor(volta)}` : ''].filter(Boolean).join('<br>');
}
// Mesmas regras do MarkCarro: cancela até 30 min antes da saída; edita sem motorista e até 12h antes.
function carroSaida(s) { const d = new Date(`${s.data_viagem}T${String(s.hora_saida || '').slice(0, 5)}:00`); return isNaN(d.getTime()) ? null : d; }
function carroPodeCancelar(s) {
  if (['Cancelada', 'Desprezado'].includes(s.status)) return false;
  if (!s.data_viagem || !s.hora_saida) return true;
  const saida = carroSaida(s);
  return !saida || (saida.getTime() - Date.now()) > 30 * 60 * 1000;
}
function carroMotivoNaoEditavel(s) {
  if (s.condutor_ida || s.condutor_volta) return 'Já há motorista atribuído a esta viagem - não é possível editar.';
  const saida = s.data_viagem && s.hora_saida ? carroSaida(s) : null;
  if (saida && (saida.getTime() - Date.now()) <= 12 * 60 * 60 * 1000) return 'Faltam menos de 12h para o horário de saída - não é mais possível editar.';
  return null;
}
function carroPodeEditar(s) { return !['Cancelada', 'Desprezado'].includes(s.status) && !carroMotivoNaoEditavel(s); }
function carroHora(t) { return t ? String(t).slice(0, 5) : ''; }
async function openCarroSolicitacoes() {
  const box = document.getElementById('carroSolicitacoesLista');
  if (!box) return;
  ['carroFiltroData', 'carroFiltroSolicitacao', 'carroFiltroTrajeto'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
  const ocultarPassadas = document.getElementById('carroOcultarPassadas'); if (ocultarPassadas) ocultarPassadas.checked = true;
  box.innerHTML = '<p class="py-8 text-center text-sm text-slate-500">Carregando...</p>';
  try {
    const r = await carroApi('listar');
    carroSolicitacoes = r.solicitacoes || [];
    carroLocais = r.locais || [];
    carroEmailConsultado = r.email || '';
    carroCondutores = {};
    (r.condutores || []).forEach((c) => { carroCondutores[String(c.email || '').toLowerCase()] = c; });
    // O navegador pode restaurar datas antigas nos filtros ao recarregar: a aba sempre abre sem filtro.
    ['carroFiltroData', 'carroFiltroSolicitacao', 'carroFiltroTrajeto'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
    if (ocultarPassadas) ocultarPassadas.checked = true;
    const st = r.setor;
    document.getElementById('carroSetorCards')?.classList.toggle('hidden', !st);
    if (st) [['Total', st.total], ['Pendentes', st.pendentes], ['Aprovadas', st.aprovadas], ['Ocupadas', st.ocupadas], ['Canceladas', st.canceladas]].forEach(([k, v]) => { const el = document.getElementById('carroSetor' + k); if (el) el.textContent = v || 0; });
    renderCarroSolicitacoes();
  } catch (err) {
    box.innerHTML = `<p class="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">⚠️ ${escapeHtml(err.message)}</p>`;
  }
}
function filtrarCarroHoje() { const el = document.getElementById('carroFiltroData'); if (el) el.value = fmtDate(new Date()); renderCarroSolicitacoes(); }
function limparFiltrosCarro() { ['carroFiltroData', 'carroFiltroSolicitacao', 'carroFiltroTrajeto'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; }); const ocultar = document.getElementById('carroOcultarPassadas'); if (ocultar) ocultar.checked = false; renderCarroSolicitacoes(); }
function carroLinha(s) {
  const motivo = !['Cancelada', 'Desprezado'].includes(s.status) ? carroMotivoNaoEditavel(s) : null;
  const editado = s.editado_pelo_solicitante && ['Pendente', 'Em Análise', '', null, undefined].includes(s.status);
  const botoes = `${carroPodeEditar(s) ? `<button class="mc-btn-editar" onclick="abrirEdicaoCarro('${s.id}')">Editar</button>` : ''}${carroPodeCancelar(s) ? `<button class="mc-btn-cancelar" onclick="cancelarCarroSolicitacao('${s.id}')">Cancelar</button>` : ''}`;
  return { motivo, editado, botoes };
}
function renderCarroSolicitacoes() {
  const box = document.getElementById('carroSolicitacoesLista');
  if (!box) return;
  const dataViagem = document.getElementById('carroFiltroData')?.value || '';
  const dataSolic = document.getElementById('carroFiltroSolicitacao')?.value || '';
  const trajeto = (document.getElementById('carroFiltroTrajeto')?.value || '').trim().toLowerCase();
  const ocultarPassadas = !!document.getElementById('carroOcultarPassadas')?.checked;
  const hoje = fmtDate(new Date());
  const rows = carroSolicitacoes.filter((s) => (!dataViagem || s.data_viagem === dataViagem)
    && (!dataSolic || String(s.data_solicitacao || '').slice(0, 10) === dataSolic)
    && (!trajeto || `${s.origem || ''} ${s.destino || ''}`.toLowerCase().includes(trajeto))
    && (!ocultarPassadas || (s.data_viagem || '') >= hoje));
  if (!rows.length) {
    const semFiltro = !dataViagem && !dataSolic && !trajeto && !ocultarPassadas;
    box.innerHTML = `<p class="py-8 text-center text-sm text-slate-500">Nenhuma solicitação${semFiltro && carroEmailConsultado ? ` no MarkCarro para o e-mail <strong>${escapeHtml(carroEmailConsultado)}</strong>` : ''}</p>`;
    return;
  }
  // Ordem do MarkCarro: hoje, futuras e, após o separador, as passadas (mais recente primeiro).
  const ord = [...rows].sort((a, b) => `${a.data_viagem || ''}${a.hora_saida || ''}`.localeCompare(`${b.data_viagem || ''}${b.hora_saida || ''}`));
  const atuais = ord.filter((s) => (s.data_viagem || '') >= hoje);
  const passadas = ocultarPassadas ? [] : ord.filter((s) => (s.data_viagem || '') < hoje).reverse();
  const td = 'px-3 py-3 border-b border-slate-100 align-middle';
  const linha = (s) => { const x = carroLinha(s); return `<tr>
    <td class="${td}">${s.data_solicitacao ? new Date(s.data_solicitacao).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '-'}</td>
    <td class="${td}">${carroDataBR(s.data_viagem)}</td>
    <td class="${td} whitespace-nowrap">${carroHora(s.hora_saida)} - ${carroHora(s.hora_retorno)}</td>
    <td class="${td}" style="max-width:200px;overflow-wrap:break-word">${escapeHtml(s.origem || '')} → ${escapeHtml(s.destino || '')}</td>
    <td class="${td}" style="max-width:200px;overflow-wrap:break-word">${escapeHtml(s.justificativa || '')}</td>
    <td class="${td}">${carroStatusBadge(s.status)} ${s.tipo_viagem === 'Motoboy' ? '<span class="mc-badge mc-motoboy">🏍️ Motoboy</span>' : ''} ${x.editado ? '<span class="mc-badge mc-editado">Editado</span>' : ''}</td>
    <td class="${td}" style="max-width:170px;overflow-wrap:break-word">${escapeHtml(carroCondutorTexto(s))}</td>
    <td class="${td}" style="max-width:150px"><div class="flex flex-wrap gap-1">${x.botoes}</div>${x.motivo ? `<div class="text-[11px] text-slate-400 mt-1 italic">${escapeHtml(x.motivo)}</div>` : ''}</td>
  </tr>`; };
  const card = (s) => { const x = carroLinha(s); return `<div class="rounded-xl border border-l-4 bg-white p-3 shadow-sm ${s.tipo_viagem === 'Motoboy' ? 'border-l-orange-500' : 'border-l-blue-500'}">
    <div class="flex items-start justify-between gap-2"><div><p class="text-lg font-bold">${carroHora(s.hora_saida)}${s.hora_retorno ? ` <span class="text-slate-300">–</span> ${carroHora(s.hora_retorno)}` : ''}</p><p class="text-sm text-slate-600">${carroDataBR(s.data_viagem)}</p></div>${carroStatusBadge(s.status)}</div>
    ${s.tipo_viagem === 'Motoboy' ? '<span class="mt-2 inline-block rounded-md bg-orange-600 px-2.5 py-1 text-[11px] font-bold uppercase text-white">🏍️ Motoboy</span>' : ''}${x.editado ? ' <span class="mc-badge mc-editado mt-1">Editado</span>' : ''}
    <p class="mt-2 text-sm"><span class="text-xs text-slate-400">Origem</span><br>${escapeHtml(s.origem || '—')}</p>
    <p class="mt-1 text-sm"><span class="text-xs text-slate-400">Destino</span><br>${escapeHtml(s.destino || '—')}</p>
    ${s.justificativa ? `<p class="mt-1 text-sm italic text-slate-600">${escapeHtml(s.justificativa)}</p>` : ''}
    <p class="mt-1 text-xs text-slate-600">🚗 ${escapeHtml(carroCondutorTexto(s))}</p>
    ${x.botoes ? `<div class="mt-3 flex gap-2">${x.botoes}</div>` : ''}${x.motivo ? `<p class="mt-1 text-xs italic text-slate-400">${escapeHtml(x.motivo)}</p>` : ''}
  </div>`; };
  const sepTabela = '<tr><td colspan="8" class="py-2 px-3"><hr class="border-slate-200"><p class="text-[11px] text-slate-400 mt-1">Agendas passadas</p></td></tr>';
  const sepCard = '<div><hr class="border-slate-200"><p class="text-[11px] text-slate-400 mt-1">Agendas passadas</p></div>';
  const th = 'px-3 py-3 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 bg-slate-50 border-b';
  box.innerHTML = `<div class="mc-tabela overflow-x-auto rounded-xl border"><table class="w-full text-sm" style="border-collapse:collapse"><thead><tr><th class="${th}">Solicitado em</th><th class="${th}">Data Viagem</th><th class="${th}">Horário</th><th class="${th}">Trajeto</th><th class="${th}">Justificativa</th><th class="${th}">Status</th><th class="${th}">Condutor</th><th class="${th}">Ações</th></tr></thead><tbody>${atuais.map(linha).join('')}${passadas.length ? sepTabela + passadas.map(linha).join('') : ''}</tbody></table></div>
    <div class="mc-cards space-y-3">${atuais.map(card).join('')}${passadas.length ? sepCard + passadas.map(card).join('') : ''}</div>`;
}
async function cancelarCarroSolicitacao(id) {
  const s = carroSolicitacoes.find((x) => String(x.id) === String(id));
  if (!s) return;
  if (!carroPodeCancelar(s)) { toast('⚠️ Não é mais possível cancelar: faltam menos de 30 minutos para a saída.', true); return; }
  if (!window.confirm('Cancelar esta solicitação?')) return;
  try {
    await carroApi('cancelar', { id });
    toast('✅ Solicitação cancelada');
    openCarroSolicitacoes();
  } catch (err) { toast('❌ ' + err.message, true); }
}
let carroLocais = [];
let carroEmailConsultado = '';
function abrirEdicaoCarro(id) {
  const s = carroSolicitacoes.find((x) => String(x.id) === String(id));
  if (!s) return;
  if (!carroPodeEditar(s)) { toast('⚠️ ' + (carroMotivoNaoEditavel(s) || 'Não é mais possível editar: esta solicitação já foi decidida.'), true); return; }
  const opcoes = (valor) => { const naLista = carroLocais.includes(valor); return `<option value="">Selecione...</option>${carroLocais.map((l) => `<option value="${escapeHtml(l)}" ${l === valor ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}<option value="Outro" ${valor && !naLista ? 'selected' : ''}>Outro</option>`; };
  const outro = (valor) => valor && !carroLocais.includes(valor);
  const campo = 'w-full px-3 py-2 border rounded-lg text-sm';
  const wrap = document.createElement('div');
  wrap.id = 'carroEdicaoModal';
  wrap.className = 'fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4';
  wrap.innerHTML = `<div class="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl max-h-[90vh] overflow-y-auto">
    <h4 class="text-base font-bold text-slate-900 mb-3">Editar Solicitação</h4>
    <div class="space-y-3 text-sm">
      <div class="grid grid-cols-2 gap-3"><label class="block text-xs font-medium text-slate-700">Hora de Saída<input type="time" id="carroEdSaida" value="${escapeHtml(carroHora(s.hora_saida))}" class="${campo} mt-1"></label><label class="block text-xs font-medium text-slate-700">Hora de Retorno<input type="time" id="carroEdRetorno" value="${escapeHtml(carroHora(s.hora_retorno))}" class="${campo} mt-1"></label></div>
      <label class="block text-xs font-medium text-slate-700">Origem<select id="carroEdOrigem" onchange="carroAlternarOutro('carroEdOrigem','carroEdOrigemBox')" class="${campo} mt-1">${opcoes(s.origem)}</select></label>
      <div id="carroEdOrigemBox" class="${outro(s.origem) ? '' : 'hidden'}"><input id="carroEdOrigemOutro" value="${outro(s.origem) ? escapeHtml(s.origem) : ''}" placeholder="Informe a origem" class="${campo}"></div>
      <label class="block text-xs font-medium text-slate-700">Destino<select id="carroEdDestino" onchange="carroAlternarOutro('carroEdDestino','carroEdDestinoBox')" class="${campo} mt-1">${opcoes(s.destino)}</select></label>
      <div id="carroEdDestinoBox" class="${outro(s.destino) ? '' : 'hidden'}"><input id="carroEdDestinoOutro" value="${outro(s.destino) ? escapeHtml(s.destino) : ''}" placeholder="Informe o destino" class="${campo}"></div>
      <label class="block text-xs font-medium text-slate-700">${s.tipo_viagem === 'Motoboy' ? 'Nº de volumes/entregas' : 'Nº Passageiros'}<input type="number" min="1" id="carroEdQtd" value="${escapeHtml(s.qtd_pessoas || 1)}" class="${campo} mt-1"></label>
      <label class="block text-xs font-medium text-slate-700">Justificativa<textarea id="carroEdJust" rows="3" class="${campo} mt-1">${escapeHtml(s.justificativa || '')}</textarea></label>
      <p class="text-xs text-slate-500">Edição disponível só até 12h antes do horário de saída, e somente enquanto nenhum motorista tiver sido atribuído.</p>
    </div>
    <div class="mt-4 flex justify-end gap-2"><button type="button" onclick="document.getElementById('carroEdicaoModal').remove()" class="rounded-lg border px-4 py-2 text-sm font-semibold">Cancelar</button><button type="button" onclick="salvarEdicaoCarro('${s.id}')" class="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white">Salvar</button></div>
  </div>`;
  document.body.appendChild(wrap);
}
async function salvarEdicaoCarro(id) {
  const dados = {
    id,
    hora_saida: document.getElementById('carroEdSaida').value,
    hora_retorno: document.getElementById('carroEdRetorno').value,
    origem: carroValorLocal('carroEdOrigem', 'carroEdOrigemOutro'),
    destino: carroValorLocal('carroEdDestino', 'carroEdDestinoOutro'),
    qtd_pessoas: parseInt(document.getElementById('carroEdQtd').value, 10) || 1,
    justificativa: (document.getElementById('carroEdJust').value || '').trim(),
  };
  if (!dados.hora_saida || !dados.origem || !dados.destino || !dados.justificativa) { toast('⚠️ Preencha hora de saída, origem, destino e justificativa.', true); return; }
  try {
    await carroApi('editar', dados);
    document.getElementById('carroEdicaoModal')?.remove();
    toast('✅ Solicitação atualizada.');
    openCarroSolicitacoes();
  } catch (err) { toast('❌ ' + err.message, true); }
}

function carroPreencherSelect(id, valores, placeholder, comOutro = true) {
  const sel = document.getElementById(id); if (!sel) return;
  sel.innerHTML = `<option value="">${placeholder}</option>${valores.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('')}${comOutro ? '<option value="Outro">Outro</option>' : ''}`;
}
function carroAlternarOutro(idSelect, idBox) {
  document.getElementById(idBox)?.classList.toggle('hidden', document.getElementById(idSelect)?.value !== 'Outro');
}
function carroValorLocal(idSelect, idOutro) {
  const v = document.getElementById(idSelect)?.value || '';
  return v === 'Outro' ? (document.getElementById(idOutro)?.value || '').trim() : v;
}
async function carroCarregarSetores(setorAtual = '') {
  const unidade = document.getElementById('carroUnidade')?.value || '';
  if (!unidade || unidade === 'Outro') { carroPreencherSelect('carroSetor', [], unidade === 'Outro' ? 'Selecione…' : 'Selecione a unidade primeiro'); carroAlternarOutro('carroSetor', 'carroSetorOutroBox'); return; }
  try {
    const r = await carroApi('setores', { unidade });
    carroPreencherSelect('carroSetor', r.setores || [], 'Selecione…');
    if (setorAtual) document.getElementById('carroSetor').value = setorAtual;
  } catch (err) { toast('❌ ' + err.message, true); }
  carroAlternarOutro('carroSetor', 'carroSetorOutroBox');
}
async function openCarroNova() {
  const form = document.getElementById('carroNovaForm');
  const aviso = document.getElementById('carroNovaAviso');
  if (!form) return;
  form.classList.add('hidden');
  form.reset();
  if (aviso) { aviso.classList.remove('hidden'); aviso.textContent = 'Carregando dados do MarkCarro…'; aviso.className = 'rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600'; }
  try {
    const ctx = await carroCarregarContexto(true);
    const u = ctx.usuario || {};
    document.getElementById('carroSolicitanteInfo').textContent = `${u.nome || '-'} · ${u.email || ''}${u.telefone ? ' · ' + u.telefone : ''}`;
    carroPreencherSelect('carroOrigem', ctx.locais || [], 'Selecione…');
    carroPreencherSelect('carroDestino', ctx.locais || [], 'Selecione…');
    ['carroOrigemOutroBox', 'carroDestinoOutroBox'].forEach((id) => document.getElementById(id)?.classList.add('hidden'));
    const selU = document.getElementById('carroUnidade'), selS = document.getElementById('carroSetor');
    if (u.escola) {
      // Escola: unidade travada na unidade logada e setor travado em "ADM Escolar".
      selU.innerHTML = `<option value="${escapeHtml(u.escola)}">${escapeHtml(u.escola)}</option>`;
      selS.innerHTML = '<option value="ADM Escolar">ADM Escolar</option>';
      selU.disabled = true; selS.disabled = true;
      ['carroUnidadeOutroBox', 'carroSetorOutroBox'].forEach((id) => document.getElementById(id)?.classList.add('hidden'));
    } else {
      selU.disabled = false; selS.disabled = false;
      carroPreencherSelect('carroUnidade', ctx.unidades || [], 'Selecione a unidade…');
      const perfil = ctx.perfil_mc || {};
      if (perfil.unidade && (ctx.unidades || []).includes(perfil.unidade)) { selU.value = perfil.unidade; await carroCarregarSetores(perfil.setor || ''); }
      else carroPreencherSelect('carroSetor', [], 'Selecione a unidade primeiro');
      carroAlternarOutro('carroUnidade', 'carroUnidadeOutroBox');
    }
    document.getElementById('carroRecorrenciaWrap')?.classList.toggle('hidden', !ctx.pode_recorrencia);
    document.getElementById('carroRecorrente').checked = false;
    document.getElementById('carroRecorrenciaBox')?.classList.add('hidden');
    form.classList.remove('hidden');
    aviso?.classList.add('hidden');
    carroAlternarTipo();
  } catch (err) {
    if (aviso) { aviso.className = 'rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800'; aviso.textContent = '⚠️ ' + err.message; }
  }
}
function carroAlternarTipo() {
  const motoboy = document.getElementById('carroTipo')?.value === 'Motoboy';
  const lbl = document.getElementById('carroQtdLabel'); if (lbl) lbl.textContent = motoboy ? 'Nº de volumes/entregas *' : 'Nº passageiros *';
}
function carroDatasRecorrencia(inicio, fim, dias) {
  const out = []; const d = new Date(inicio + 'T00:00'); const f = new Date(fim + 'T00:00');
  while (d <= f) { if (dias.includes(d.getDay())) out.push(fmtDate(d)); d.setDate(d.getDate() + 1); }
  return out;
}
async function enviarCarroSolicitacao() {
  const ctx = carroContexto || {};
  const escola = !!ctx.usuario?.escola;
  const unidade = escola ? ctx.usuario.escola : carroValorLocal('carroUnidade', 'carroUnidadeOutro');
  const setor = escola ? 'ADM Escolar' : carroValorLocal('carroSetor', 'carroSetorOutro');
  const dados = {
    unidade, setor,
    data_viagem: document.getElementById('carroData').value,
    hora_saida: document.getElementById('carroSaida').value,
    hora_retorno: document.getElementById('carroRetorno').value,
    tipo_viagem: document.getElementById('carroTipo').value,
    qtd_pessoas: parseInt(document.getElementById('carroQtd').value, 10) || 1,
    origem: carroValorLocal('carroOrigem', 'carroOrigemOutro'),
    destino: carroValorLocal('carroDestino', 'carroDestinoOutro'),
    justificativa: (document.getElementById('carroJustificativa').value || '').trim(),
  };
  if (!dados.unidade || !dados.setor || !dados.data_viagem || !dados.hora_saida || !dados.hora_retorno || !dados.origem || !dados.destino || !dados.justificativa) { toast('⚠️ Preencha todos os campos obrigatórios.', true); return; }
  let datas = [dados.data_viagem];
  if (ctx.pode_recorrencia && document.getElementById('carroRecorrente')?.checked) {
    const dias = [...document.querySelectorAll('.carro-rec-dia:checked')].map((c) => parseInt(c.value, 10));
    const fim = document.getElementById('carroRecorrenciaAte').value;
    if (!dias.length) { toast('⚠️ Marque pelo menos um dia da semana para repetir.', true); return; }
    if (!fim || fim < dados.data_viagem) { toast('⚠️ Informe a data final da repetição (igual ou depois da data da viagem).', true); return; }
    datas = carroDatasRecorrencia(dados.data_viagem, fim, dias);
    if (!datas.length) { toast('⚠️ Nenhuma data cai nos dias marcados dentro do período.', true); return; }
  }
  const btn = document.getElementById('carroEnviarBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }
  try {
    const r = await carroApi('criar', { ...dados, datas });
    toast(r.criadas > 1 ? `✅ ${r.criadas} solicitações enviadas ao MarkCarro.` : '✅ Solicitação enviada ao MarkCarro.');
    openCarroNova();
  } catch (err) { toast('❌ ' + err.message, true); }
  finally { if (btn) { btn.disabled = false; btn.textContent = 'Enviar Solicitação'; } }
}

function setAgendaCombinadaDia(offset) {
  const d = new Date(); d.setDate(d.getDate() + offset);
  const v = fmtDate(d);
  const ini = document.getElementById('agendaCombinadaInicio');
  const fim = document.getElementById('agendaCombinadaFim');
  if (ini) ini.value = v;
  if (fim) fim.value = v;
  renderAgendaCombinadaAdmin();
}

function acStatusCor(t) {
  const x = String(t || '').toLowerCase();
  if (/cancel|reprov|recus|negad/.test(x)) return 'c';
  if (/conclu|finaliz/.test(x)) return 's';
  if (/trânsito|transito|andamento|curso/.test(x)) return 'm';
  if (/aprov|confirm/.test(x)) return 'v';
  if (/motorista|atf|coop|atribu/.test(x)) return 'a';
  return 'm';
}
async function renderAgendaCombinadaAdmin() {
  const tbody = document.getElementById('agendaCombinadaTable');
  if (!tbody) return;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const daqui30 = new Date(hoje.getTime() + 30 * 86400000);
  const inicio = document.getElementById('agendaCombinadaInicio')?.value || fmtDate(hoje);
  const fim = document.getElementById('agendaCombinadaFim')?.value || fmtDate(daqui30);
  const filtroPlaca = (document.getElementById('agendaCombinadaFiltroPlaca')?.value || '').trim().toUpperCase();
  const filtroSistema = document.getElementById('agendaCombinadaFiltroSistema')?.value || '';

  const linhas = [];
  if (filtroSistema !== 'markcarro') {
    agenda
      .filter((a) => viagemConfirmadaParaMotorista(a) && a.trip_date >= inicio && a.trip_date <= fim)
      .forEach((a) => {
        const placas = placasDaExcursao(a);
        const motoristas = motoristasDaExcursao(a);
        (placas.length ? placas : [null]).forEach((placa, idx) => linhas.push({
          sistema: 'bora_la', placa, motorista: motoristas[idx] || motoristas[0] || null,
          data_viagem: a.trip_date, hora_saida: a.departure_time,
          hora_retorno: a.return_time, detalhe: `${originName(a) || ''} → ${a.destination || ''}`, status: a.status === 'completed' ? 'Concluída' : a.status === 'in_transit' ? 'Em trânsito' : (SITUACAO_LABELS[a.situacao] || statusLabel(a.status)),
        }));
      });
  }

  const avisoEl = document.getElementById('agendaCombinadaAvisoMarkCarro');
  if (filtroSistema !== 'bora_la') {
    try {
      const doMarkCarro = await buscarAgendaMarkCarro(inicio, fim);
      linhas.push(...(doMarkCarro || []));
      avisoEl?.classList.add('hidden');
    } catch (e) {
      console.error('Erro ao buscar agenda do MarkCarro (admin):', e);
      avisoEl?.classList.remove('hidden');
    }
  } else {
    avisoEl?.classList.add('hidden');
  }

  const filtradas = (filtroPlaca ? linhas.filter((l) => (l.placa || '').toUpperCase().includes(filtroPlaca)) : linhas)
    .filter((l) => !filtroSistema || l.sistema === filtroSistema)
    .sort((a, b) => `${a.data_viagem || ''} ${a.hora_saida || ''}`.localeCompare(`${b.data_viagem || ''} ${b.hora_saida || ''}`));

  if (!filtradas.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="text-center text-slate-500 py-8">Nenhuma van ocupada no período</td></tr>';
    return;
  }

  tbody.innerHTML = filtradas.map((l) => `
    <tr class="${!l.placa ? 'bg-amber-50' : ''}">
      <td class="px-4 py-2">${l.data_viagem ? new Date(l.data_viagem + 'T00:00').toLocaleDateString('pt-BR') : '-'}</td>
      <td class="px-4 py-2">${hhmm(l.hora_saida)}${l.hora_retorno ? ' - ' + hhmm(l.hora_retorno) : ''}</td>
      <td class="px-4 py-2 font-semibold">${l.placa || '<span class="text-amber-600">sem placa</span>'}</td>
      <td class="px-4 py-2">${l.motorista || '<span class="text-slate-400">—</span>'}</td>
      <td class="px-4 py-2"><span class="px-2 py-0.5 rounded-full text-xs font-semibold ${l.sistema === 'bora_la' ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'}">${l.sistema === 'bora_la' ? 'Bora Lá' : 'MarkCarro'}</span></td>
      <td class="px-4 py-2">${l.detalhe || ''}</td>
      <td class="px-4 py-2">${l.status ? `<span class="ac-status ${acStatusCor(l.status)}">${escapeHtml(String(l.status))}</span>` : ''}</td>
    </tr>
  `).join('');
}
function closeExcursionEditor() { document.getElementById('excursionEditorModal').classList.add('hidden'); editExcursionId = null; }
async function saveExcursionEditor() {
  if (!editExcursionId || !ehAgendaAdmin()) return;
  const v = (id) => document.getElementById(id).value;
  const patch = { trip_date:v('editTripDate'), departure_time:v('editDepartureTime')||null, turno:turnoFromHora(v('editDepartureTime'))||null, return_time:v('editReturnTime')||null, origin_name:v('editOriginName').trim()||null, origin_address:v('editOriginAddress').trim()||null, origin_city:v('editOriginCity').trim()||null, destination:v('editDestination').trim(), destination_address:v('editDestinationAddress').trim()||null, city:v('editCity').trim()||null, students_count:parseInt(v('editStudentsCount'),10)||0, companions_count:parseInt(v('editCompanionsCount'),10)||0, situacao:v('editSituacao'), atf_status:v('editAtfStatus'), requester_contact:v('editRequesterContact').trim()||null, notes:v('editNotes').trim()||null };
  if (!patch.trip_date || !patch.destination) { toast('⚠️ Informe data e destino.', true); return; }
  if (!await updateExcursion(editExcursionId, patch)) return;
  await loadAgenda(); renderAgenda(); renderDashboard(); closeExcursionEditor(); toast('✅ Viagem atualizada.');
}

async function updateSituacao(id, value) {
  // Cancelar pelo Status também pede o motivo (mesma janela do botão Cancelar) e avisa os motoristas.
  const atual = agenda.find((a) => a.id === id);
  if (value === 'cancelada' && atual?.situacao !== 'cancelada') { renderAgenda(); openCancelModal(id); return; }
  const ok = await updateExcursion(id, { situacao: value });
  if (ok) { await loadAgenda(); renderAgenda(); renderDashboard(); }
}

async function updateAtf(id, value) {
  const ok = await updateExcursion(id, { atf_status: value });
  if (ok) {
    const trip = agenda.find((a) => a.id === id);
    if (trip && value === 'emitida') await notifyAssignedDrivers(trip, 'ATF emitida', `A ATF da viagem para ${trip.destination || '-'} foi confirmada como emitida.`);
    if (trip && value === 'nao_emitida') await notifyAssignedDrivers(trip, 'ATF solicitada', `A ATF da viagem para ${trip.destination || '-'} está pendente de emissão.`);
    await loadAgenda(); await loadNotifications(); renderAgenda();
  }

  const semValidacao = filaPedagogia(visible.filter(aguardaParecerPedagogico));
  const semValidacaoBox = document.getElementById('dashboardSemValidacao');
  const semValidacaoLista = document.getElementById('dashboardSemValidacaoLista');
  if (semValidacaoBox) semValidacaoBox.classList.toggle('hidden', currentUser?.role !== 'pedagogia');
  if (semValidacaoLista && currentUser?.role === 'pedagogia') {
    semValidacaoLista.innerHTML = semValidacao.slice(0, 6).map((a) => `<button onclick="openValidacaoModal('${a.id}')" class="text-left bg-white/70 hover:bg-white rounded-lg px-3 py-2 text-sm"><strong>${escapeHtml(originName(a))}</strong> → ${escapeHtml(a.destination)}<span class="text-slate-500"> • ${a.trip_date ? new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'}</span></button>`).join('') || '<p class="text-sm text-amber-800">Nenhuma validação pendente.</p>';
  }

  const dashboardValidacoes = document.getElementById('dashboardValidacoes');
  const listaAValidar = document.getElementById('dashboardAValidarLista');
  const listaValidadas = document.getElementById('dashboardValidadasLista');
  const mostraRelacao = ['admin', 'pedagogia'].includes(currentUser?.role);
  if (dashboardValidacoes) dashboardValidacoes.classList.toggle('hidden', !mostraRelacao);
  const renderLinhaValidacao = (a) => `<button onclick="${a.status === 'pending' && currentUser?.role === 'pedagogia' ? `openValidacaoModal('${a.id}')` : `showScreen('agenda')`}" class="w-full text-left rounded-lg bg-white/75 hover:bg-white px-3 py-2 text-sm"><strong>${escapeHtml(originName(a))}</strong> → ${escapeHtml(a.destination)}<span class="block text-xs text-slate-500">${a.trip_date ? new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'} • ${escapeHtml(publicoAlvoLabel(a.validation_target_id || a.publico_alvo))}</span></button>`;
  if (mostraRelacao && listaAValidar && listaValidadas) {
    const aValidar = currentUser?.role === 'pedagogia' ? filaPedagogia(visible.filter(aguardaParecerPedagogico)) : visible.filter(aguardaParecerPedagogico);
    const validadas = visible.filter((a) => a.status !== 'pending' || ['aceito','correcoes','rejeitado'].includes(a.doc_status));
    listaAValidar.innerHTML = aValidar.slice(0, 8).map(renderLinhaValidacao).join('') || '<p class="text-sm text-amber-800">Nenhuma solicitação pendente.</p>';
    listaValidadas.innerHTML = validadas.slice(0, 8).map(renderLinhaValidacao).join('') || '<p class="text-sm text-emerald-800">Nenhuma solicitação validada no filtro.</p>';
  }
}

async function updateExcursionField(id, field, value) {
  const ok = await updateExcursion(id, { [field]: value });
  if (ok) { await loadAgenda(); renderAgenda(); }
}

async function updateExcursion(id, patch) {
  // Qualquer gravação efetiva feita pelo Admin (editar, aprovar, recusar, atribuir
  // etc.) encerra a pendência inicial da ocorrência. Apenas abrir a Agenda não chama
  // esta função, portanto não remove item algum da fila.
  if (currentUser?.role === 'admin' && !patch.admin_processed_at) {
    patch = { ...patch, admin_processed_at: new Date().toISOString(), admin_processed_by: currentUser.id };
  }
  if (sb) {
    const { error } = await sb.from('excursions').update(patch).eq('id', id);
    if (error) { toast('❌ Erro ao atualizar: ' + error.message, true); return false; }
  } else {
    const v = agenda.find((a) => a.id === id);
    if (v) { Object.assign(v, patch); saveDemoData(); }
  }
  return true;
}

function pendenciaDataHora(a) {
  const data = a.trip_date ? new Date(`${a.trip_date}T00:00`).toLocaleDateString('pt-BR') : 'sem data';
  const criado = a.created_at ? new Date(a.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
  const horario = a.departure_time ? `${horaComH(a.departure_time)} → ${horaComH(a.return_time)}` : 'Horário não informado';
  return `<strong class="text-sm text-slate-800">${data}</strong><span class="mx-1 text-slate-300">|</span><strong class="text-sm text-slate-800">${horario}</strong>${criado ? `<span class="text-slate-400"> · solicitado em ${criado}</span>` : ''}`;
}

function pendenciaCard(a, { badge, tone = 'amber', detail = '', action = '' } = {}) {
  const toneClasses = {
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    amber: 'border-amber-200 bg-amber-50 text-amber-800',
    blue: 'border-blue-200 bg-blue-50 text-blue-800',
    red: 'border-red-200 bg-red-50 text-red-800',
  };
  const toneIcon = { emerald: 'clipboard-check', amber: 'clock-3', blue: 'file-text', red: 'circle-x' };
  return `<article class="rounded-xl border bg-white p-4 shadow-sm border-l-4 transition-shadow hover:shadow-md ${toneClasses[tone] || toneClasses.amber}">
    <div class="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2"><span class="grid h-7 w-7 place-items-center rounded-lg ${toneClasses[tone] || toneClasses.amber}"><i data-lucide="${toneIcon[tone] || toneIcon.amber}" class="h-4 w-4"></i></span><span class="rounded-full px-2 py-0.5 text-xs font-bold ${toneClasses[tone] || toneClasses.amber}">${escapeHtml(badge || 'Pendente')}</span></div>
        <h3 class="mt-2 font-bold text-slate-800">${escapeHtml(originName(a))} <span class="text-slate-400">→</span> ${escapeHtml(a.destination || '-')}</h3>
        <div class="mt-1 text-xs text-slate-500">${pendenciaDataHora(a)}</div>
        <p class="mt-1 text-sm font-semibold text-violet-700">Público-alvo: ${escapeHtml(publicoAlvoLabel(a.validation_target_id || a.publico_alvo))}</p>
        <p class="mt-1 text-sm text-slate-600">${escapeHtml(a.requester_name || schoolName(a.school_id) || 'Solicitante não identificado')} · ${totalPassengers(a)} passageiros</p>
        <p class="mt-1 text-xs text-slate-500">${escapeHtml(originAddress(a) || '-') } → ${escapeHtml(a.destination_address || a.city || '-')}</p>
        ${detail ? `<p class="mt-2 text-xs font-medium text-slate-600">${detail}</p>` : ''}
      </div>
      ${action ? `<div class="w-full shrink-0 lg:w-[300px]">${action}</div>` : ''}
    </div>
  </article>`;
}

// Pendências: tipos à esquerda com o total de cada um (substitui visualmente o campo "Tipo de pendência").
function navPendencias(blocos, tipoFiltro, extras = []) {
  const nav = document.getElementById('pendenciasNav'); if (!nav) return;
  const sel = document.getElementById('pendenciasFiltroTipo');
  const qtd = {}; let total = 0;
  blocos.forEach(([tipo, html]) => { const n = (String(html).match(/data-qtd="(\d+)"/g) || []).reduce((t, m) => t + Number(m.replace(/\D/g, '')), 0); qtd[tipo] = (qtd[tipo] || 0) + n; if (tipo !== 'vencidas') total += n; });
  const tipos = [...new Set([...blocos.map(([t]) => t), ...extras])];
  const rotulo = (t) => [...(sel?.options || [])].find((o) => o.value === t)?.textContent || t;
  const item = (t, label, n) => `<button type="button" data-tipo="${t}" class="${(tipoFiltro || '') === t ? 'on' : ''}" onclick="escolherTipoPendencia('${t}')">${escapeHtml(label)}<span data-qtd-tipo="${t}">${n === '' ? '' : n}</span></button>`;
  nav.innerHTML = item('', 'Todas', total) + tipos.map((t) => item(t, rotulo(t), t in qtd ? qtd[t] : '')).join('');
}
function escolherTipoPendencia(tipo) {
  const sel = document.getElementById('pendenciasFiltroTipo'); if (sel) sel.value = tipo;
  renderPendencias();
}
function pendenciaBloco(titulo, subtitulo, cards, icon, tone, extraCabecalho = '') {
  const colors = { emerald: 'text-emerald-700 bg-emerald-50 border-emerald-100', amber: 'text-amber-700 bg-amber-50 border-amber-100', blue: 'text-blue-700 bg-blue-50 border-blue-100', red: 'text-red-700 bg-red-50 border-red-100' };
  return `<section class="screen-panel p-4" data-qtd="${cards.length}">
    <div class="mb-3 flex items-center justify-between gap-3"><div class="flex items-start gap-3"><span class="grid h-10 w-10 place-items-center rounded-xl border text-lg ${colors[tone] || colors.amber}">${icon}</span><div><h2 class="font-bold text-slate-800">${titulo}</h2><p class="text-xs text-slate-500 mt-0.5">${subtitulo}</p></div></div><div class="flex items-center gap-2">${extraCabecalho}<span class="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">${cards.length}</span></div></div>
    <div class="space-y-3">${cards.length ? cards.join('') : '<p class="rounded-lg bg-slate-50 px-3 py-4 text-center text-sm text-slate-400">Nenhum item nesta fila.</p>'}</div>
  </section>`;
}

function abrirAgendaDaPendencia(data) {
  const filtroData = document.getElementById('filtroData');
  const filtroPeriodo = document.getElementById('filtroPeriodo');
  const filtroSituacao = document.getElementById('filtroSituacao');
  if (filtroData) filtroData.value = data || '';
  if (filtroPeriodo) filtroPeriodo.value = 'dia';
  if (filtroSituacao) filtroSituacao.value = '';
  showScreen('agenda');
}

function abrirValidacaoDaPendencia(id) {
  // Abre o modal sobre a própria tela de Pendências (que continua ao fundo).
  validacaoReturnScreen = 'pendencias';
  openValidacaoModal(id);
}

// P4: Admin define o setor de uma solicitação sem setor responsável (vale para a série).
async function encaminharSemSetor(id) {
  const trip = agenda.find((a) => a.id === id);
  const setorId = document.getElementById(`semSetorSel-${id}`)?.value || '';
  if (!trip) return;
  if (!setorId) { toast('⚠️ Escolha o setor.', true); return; }
  if (!await updateExcursion(id, { validation_sector_id: setorId })) return;
  await replicarNaSerie(trip, { validation_sector_id: setorId });
  await logDocHistory(id, 'encaminhado', trip.validation_sector_id || null, setorId, 'Setor definido pelo Admin (solicitação sem setor responsável).');
  notifyValidadoresSetor({ ...trip, validation_sector_id: setorId }, 'Solicitação encaminhada ao seu setor', `${originName(trip)} → ${trip.destination || '-'} (${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'}) aguarda análise da proposta pedagógica.`, setorId).catch(() => {});
  await loadAgenda(); renderPendencias();
  toast('↪️ Encaminhado para ' + (validationSectors.find((x) => x.id === setorId)?.name || 'o setor') + '.');
}

function populatePendenciasUnidadeFilter() {
  const wrap = document.getElementById('pendenciasFiltroUnidadeWrap');
  const select = document.getElementById('pendenciasFiltroUnidade');
  const podeFiltrar = ['admin', 'pedagogia'].includes(currentUser?.role) || (currentUser?.role === 'operacional' && canViewScreen('pendencias'));
  if (wrap) wrap.classList.toggle('hidden', !podeFiltrar);
  if (!select || !podeFiltrar) return;
  const atual = select.value;
  select.innerHTML = '<option value="">Todas as unidades</option>' + schools
    .slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR'))
    .map((school) => `<option value="${school.id}">${escapeHtml(school.name)}</option>`).join('');
  if ([...select.options].some((option) => option.value === atual)) select.value = atual;
}

function populatePendenciasPublicoFilter() {
  populatePublicoAlvoFilter('pendenciasFiltroPublico', 'Todos os públicos');
}

function normalizaPublicoAlvo(txt) {
  return String(txt || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\bens\.?(?=\s)/g, 'ensino').replace(/[^a-z0-9]+/g, ' ').trim();
}

function publicoAlvoFiltroOptions() {
  // Somente os públicos cadastrados em Admin > Validadores > "Público-alvo e destino da validação".
  // Sem cadastro (modo demonstração/base antiga), usa os rótulos fixos do sistema.
  const ativos = validationTargets.filter((t) => t.active !== false);
  const lista = ativos.length ? ativos.map((t) => [String(t.id), String(t.name || '').trim()]) : Object.entries(PUBLICO_ALVO_LABELS);
  return lista.filter(([, nome]) => nome).sort((x, y) => x[1].localeCompare(y[1], 'pt-BR'));
}

function populatePublicoAlvoFilter(selectId, placeholder) {
  const select = document.getElementById(selectId);
  if (!select) return;
  const atual = select.value;
  select.innerHTML = `<option value="">${escapeHtml(placeholder)}</option>` + publicoAlvoFiltroOptions()
    .map(([id, nome]) => `<option value="${escapeHtml(id)}">${escapeHtml(nome)}</option>`).join('');
  if ([...select.options].some((option) => option.value === atual)) select.value = atual;
}

function publicoAlvoCorresponde(a, filtro) {
  if (!filtro) return true;
  const alvo = validationTargets.find((t) => String(t.id) === String(filtro));
  const nomeFiltro = normalizaPublicoAlvo(alvo?.name || PUBLICO_ALVO_LABELS[filtro] || filtro);
  const candidatos = [a.validation_target_id, a.publico_alvo]
    .filter(Boolean)
    .map((id) => String(id));
  if (candidatos.includes(String(filtro))) return true;
  return candidatos.some((id) => normalizaPublicoAlvo(publicoAlvoLabel(id) === '-' ? id : publicoAlvoLabel(id)) === nomeFiltro);
}

function limparFiltrosPendencias() {
  const data = document.getElementById('pendenciasFiltroData'); if (data) data.value = '';
  const unidade = document.getElementById('pendenciasFiltroUnidade'); if (unidade) unidade.value = '';
  const tipo = document.getElementById('pendenciasFiltroTipo'); if (tipo) tipo.value = '';
  const publico = document.getElementById('pendenciasFiltroPublico'); if (publico) publico.value = '';
  const ocultar = document.getElementById('pendenciasOcultarPassadas'); if (ocultar) ocultar.checked = true;
  const ano = document.getElementById('pendenciasFiltroAno'); if (ano) ano.value = '';
  renderPendencias();
}
function populatePendenciasAnoFilter() {
  const sel = document.getElementById('pendenciasFiltroAno'); if (!sel) return;
  const atual = new Date().getFullYear();
  const anos = new Set([atual, atual + 1]);
  agenda.forEach((a) => { const y = Number(String(a.trip_date || '').slice(0, 4)); if (y) anos.add(y); });
  const v = sel.value;
  sel.innerHTML = '<option value="">Todos</option>' + [...anos].sort((x, y) => y - x).map((y) => `<option value="${y}">${y}</option>`).join('');
  if ([...sel.options].some((o) => o.value === v)) sel.value = v;
}

// ---- Dispensar proposta pedagógica: nativo no Admin; direito liberável ao Co_Admin ----
const DISPENSA_PROPOSTA_PREFIXO = 'Proposta pedagógica dispensada pelo Admin';
function podeDispensarProposta() {
  return currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canViewScreen('dispensarproposta'));
}
function propostaDispensada(a) {
  return a?.doc_status === 'aceito' && String(a.doc_parecer_comentario || '').startsWith(DISPENSA_PROPOSTA_PREFIXO);
}
// Grava na viagem e nas demais datas ativas da série, sem encerrar a fila inicial do Admin.
async function gravarDispensaNaSerie(trip, patch) {
  const ids = serieDaViagem(trip).filter((x) => x.id === trip.id || !['cancelada', 'reprovada'].includes(x.situacao)).map((x) => x.id);
  if (sb) {
    const { error } = await sb.from('excursions').update(patch).in('id', ids);
    if (error) { toast('❌ Erro ao atualizar: ' + error.message, true); return false; }
  } else { agenda.filter((x) => ids.includes(x.id)).forEach((x) => Object.assign(x, patch)); saveDemoData(); }
  return ids.length;
}
function dispensarPropostaPedagogica(id) {
  const trip = agenda.find((a) => a.id === id);
  if (!trip || !podeDispensarProposta()) return;
  document.getElementById('dispensaPropostaModal')?.remove();
  const quando = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const serie = trip.recurrence_group_id ? serieDaViagem(trip).filter((x) => !['cancelada', 'reprovada'].includes(x.situacao)).length : 1;
  const m = document.createElement('div');
  m.id = 'dispensaPropostaModal';
  m.className = 'fixed inset-0 z-[80] grid place-items-center bg-slate-900/50 p-4';
  m.innerHTML = `<div class="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
    <h3 class="text-lg font-bold text-slate-800">Dispensar proposta pedagógica</h3>
    <p class="mt-1 text-sm text-slate-500">${escapeHtml(originName(trip) || '-')} → ${escapeHtml(trip.destination || '-')} · ${quando}</p>
    <label class="mt-4 mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">Motivo (opcional)</label>
    <textarea id="dispensaPropostaMotivo" rows="3" maxlength="300" class="w-full rounded-lg border px-3 py-2 text-sm"></textarea>
    <p class="mt-2 text-xs text-slate-500">A solicitação fica validada sem proposta${serie > 1 ? ` · vale para as ${serie} datas da série` : ''}. Nenhum aviso é enviado. Pode ser desfeito.</p>
    <div class="mt-4 flex justify-end gap-2"><button type="button" onclick="document.getElementById('dispensaPropostaModal').remove()" class="rounded-lg border px-4 py-2 text-sm font-semibold">Cancelar</button><button type="button" onclick="confirmarDispensaProposta('${trip.id}')" class="rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700">Dispensar e validar</button></div>
  </div>`;
  m.addEventListener('click', (e) => { if (e.target === m) m.remove(); });
  document.body.appendChild(m);
  document.getElementById('dispensaPropostaMotivo')?.focus();
}
async function confirmarDispensaProposta(id) {
  const trip = agenda.find((a) => a.id === id);
  if (!trip || !podeDispensarProposta()) return;
  const motivo = (document.getElementById('dispensaPropostaMotivo')?.value || '').trim();
  const agora = new Date().toISOString();
  const comentario = DISPENSA_PROPOSTA_PREFIXO + (motivo ? ` — ${motivo}` : '.');
  const n = await gravarDispensaNaSerie(trip, { doc_status: 'aceito', doc_parecer_comentario: comentario, doc_parecer_por: currentUser.id, doc_parecer_em: agora, pedagogy_approved_by: currentUser.id, pedagogy_approved_at: agora });
  if (!n) return;
  await logDocHistory(id, 'aceito', trip.validation_sector_id || trip.setor_pedagogico_atual, trip.validation_sector_id || trip.setor_pedagogico_atual, comentario);
  document.getElementById('dispensaPropostaModal')?.remove();
  await loadAgenda(); renderAgenda(); renderPendencias(); renderDashboard();
  toast(`✅ Proposta dispensada${n > 1 ? ` (${n} datas da série)` : ''}.`);
}
async function desfazerDispensaProposta(id) {
  const trip = agenda.find((a) => a.id === id);
  if (!trip || !podeDispensarProposta() || !propostaDispensada(trip)) return;
  if (!window.confirm('Desfazer a dispensa? A solicitação volta a aguardar a proposta pedagógica.')) return;
  const temArquivo = !!(trip.doc_drive_url || trip.doc_filename);
  const n = await gravarDispensaNaSerie(trip, { doc_status: temArquivo ? 'em_analise' : 'nao_enviado', doc_parecer_comentario: null, doc_parecer_por: null, doc_parecer_em: null, pedagogy_approved_by: null, pedagogy_approved_at: null });
  if (!n) return;
  await loadAgenda(); renderAgenda(); renderPendencias(); renderDashboard();
  toast('↺ Dispensa desfeita.');
}

async function solicitarPropostaPedagogica(id) {
  const trip = agenda.find((a) => a.id === id);
  if (!trip || !(currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('agenda')))) return;
  if (!window.confirm(`Solicitar proposta pedagógica à unidade para a viagem de ${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'}?`)) return;
  const ok = await updateExcursion(id, {
    doc_status: 'solicitada',
    doc_parecer_comentario: 'Proposta pedagógica solicitada pelo Admin.',
    doc_parecer_por: currentUser.id,
    doc_parecer_em: new Date().toISOString(),
  });
  if (!ok) return;
  await loadAgenda(); renderPendencias(); renderAgenda();
  toast('✅ Proposta pedagógica solicitada à unidade.');
}

function renderPendencias() {
  const container = document.getElementById('pendenciasLista');
  const ehOperacionalPend = currentUser?.role === 'operacional' && canViewScreen('pendencias');
  if (!container || !(['admin', 'escola', 'pedagogia'].includes(currentUser?.role) || ehOperacionalPend)) return;
  // Perfil administrativo (novo perfil): mesma fila do Admin; botões só com "editar".
  const ehAdmin = currentUser.role === 'admin' || ehOperacionalPend;
  const semAcoesPend = ehOperacionalPend && !canEditScreen('pendencias');
  const ehEscola = currentUser.role === 'escola';
  populatePendenciasUnidadeFilter();
  populatePendenciasPublicoFilter();
  const unidadeFiltro = (!ehEscola && (['admin', 'pedagogia'].includes(currentUser.role) || ehOperacionalPend))
    ? (document.getElementById('pendenciasFiltroUnidade')?.value || '') : '';
  const dataFiltro = document.getElementById('pendenciasFiltroData')?.value || '';
  const tipoFiltro = document.getElementById('pendenciasFiltroTipo')?.value || '';
  const publicoFiltro = document.getElementById('pendenciasFiltroPublico')?.value || '';
  populatePendenciasAnoFilter();
  const anoFiltro = document.getElementById('pendenciasFiltroAno')?.value || '';
  // Com uma data escolhida no filtro, a viagem aparece mesmo que já tenha passado.
  // As passadas não somem: ficam na fila "Vencidas".
  const ocultarPassadas = !dataFiltro && document.getElementById('pendenciasOcultarPassadas')?.checked !== false;
  const base = agenda.slice()
    .filter((a) => (!unidadeFiltro || a.school_id === unidadeFiltro)
      && (!anoFiltro || String(a.trip_date || '').startsWith(anoFiltro))
      && (!dataFiltro || a.trip_date === dataFiltro)
      && publicoAlvoCorresponde(a, publicoFiltro))
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const recentes = base.filter((a) => !ocultarPassadas || !viagemJaPassou(a));
  const abertasDe = (lista) => lista.filter((a) => !['cancelada', 'reprovada'].includes(a.situacao) && a.status !== 'rejected');
  const abertas = abertasDe(recentes);
  const abertasPassadas = ocultarPassadas ? abertasDe(base.filter((a) => viagemJaPassou(a))) : [];
  // Fila "Vencidas": cada viagem aparece uma vez, com o motivo da pendência.
  const vencidas = []; const vistasVenc = new Set();
  const addVencidas = (lista, motivo, acao = () => '') => lista.forEach((a) => { if (vistasVenc.has(a.id)) return; vistasVenc.add(a.id); vencidas.push(pendenciaCard(a, { badge: motivo, tone: 'red', action: acao(a) })); });
  const blocoVencidas = () => ['vencidas', pendenciaBloco('Vencidas', 'Pendências com a data da viagem já passada (ocultas nas demais filas).', vencidas, '🗂️', 'red')];
  const semValidacao = abertas.filter(aguardaParecerPedagogico);
  // P4: sem setor responsável — visível ao Admin e a todos os validadores.
  const semSetor = abertas.filter((a) => !['aceito', 'rejeitado'].includes(a.doc_status) && viagemSemSetor(a) && primeiraDaSerie(a));
  const blocoSemSetor = () => pendenciaBloco('Sem setor responsável', 'Público-alvo sem setor ou setor removido: encaminhe para o setor correto.', semSetor.map((a) => pendenciaCard(a, { badge: 'Sem setor', tone: 'amber', detail: `Público-alvo: ${escapeHtml(publicoAlvoLabel(a.validation_target_id || a.publico_alvo))}`, action: semAcoesPend ? '' : `<div class="flex gap-2"><select id="semSetorSel-${a.id}" class="min-w-0 flex-1 rounded-lg border px-2 py-2 text-sm"><option value="">Encaminhar para setor…</option>${validationSectors.filter((x) => x.active !== false).map((x) => `<option value="${x.id}">${escapeHtml(x.name)}</option>`).join('')}</select><button onclick="encaminharSemSetor('${a.id}')" class="rounded-lg bg-violet-600 px-3 py-2 text-sm font-bold text-white">Encaminhar</button></div>` })), '⚠️', 'amber');
  const reenvio = abertas.filter((a) => ['solicitada', 'correcoes'].includes(a.doc_status));
  const botaoAgenda = (a) => (ehAdmin || currentUser.role === 'pedagogia') ? `<button onclick="abrirAgendaDaPendencia('${a.trip_date}')" class="w-full min-w-0 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-700">Abrir agenda da data</button>` : '';
  const botaoValidacaoAdmin = (a) => ehAdmin ? `<button onclick="abrirValidacaoDaPendencia('${a.id}')" class="w-full min-w-0 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm font-bold text-violet-700 hover:bg-violet-100">Validação pedagógica</button>` : '';
  const acoesAdmin = (a, { incluirReprovacao = false } = {}) => semAcoesPend ? '' : `<div class="grid grid-cols-2 gap-2">${botaoAgenda(a)}${botaoValidacaoAdmin(a)}${incluirReprovacao ? `<button onclick="openRejectModal('${a.id}')" class="min-w-0 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-bold text-red-700 hover:bg-red-100">Reprovar solicitação</button>` : ''}${a.doc_status === 'nao_enviado' ? `<button onclick="solicitarPropostaPedagogica('${a.id}')" class="min-w-0 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-bold text-blue-700 hover:bg-blue-100">Solicitar proposta</button>` : ''}${podeDispensarProposta() && a.doc_status !== 'aceito' && primeiraDaSerie(a) ? `<button onclick="dispensarPropostaPedagogica('${a.id}')" class="min-w-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-800 hover:bg-amber-100">Dispensar proposta</button>` : ''}</div>`;

  const introTitulo = document.getElementById('pendenciasIntroTitulo');
  const introTexto = document.getElementById('pendenciasIntroTexto');
  if (introTitulo) introTitulo.textContent = ehAdmin ? 'Fila de tratativas administrativas' : ehEscola ? 'Pendências da unidade' : 'Acompanhamento pedagógico (somente consulta)';
  if (introTexto) introTexto.textContent = ehAdmin
    ? 'Um item novo sai da fila inicial somente depois que o Admin salva uma tratativa na Agenda.'
    : ehEscola ? 'Ações que ainda precisam ser realizadas pela sua unidade solicitante.' : 'Indicadores das solicitações que ainda aguardam análise ou documentação pedagógica.';

  if (ehAdmin) {
    // Viagens já aprovadas, em rota ou concluídas são históricas: mesmo nas bases
    // antigas (sem admin_processed_at preenchido) elas não podem voltar à fila.
    const ehNova = (a) => !a.admin_processed_at && ['pending', 'pedagogy_approved'].includes(a.status);
    const novas = abertas.filter(ehNova);
    addVencidas(abertasPassadas.filter(ehNova), 'Nova solicitação', (a) => acoesAdmin(a, { incluirReprovacao: true }));
    addVencidas(abertasPassadas.filter(aguardaParecerPedagogico), 'Sem validação pedagógica', (a) => acoesAdmin(a));
    addVencidas(abertasPassadas.filter((a) => ['solicitada', 'correcoes'].includes(a.doc_status)), 'Proposta aguardada', (a) => acoesAdmin(a));
    const canceladasPelaUnidade = recentes.filter((a) => a.situacao === 'cancelada' && a.cancelled_by && a.cancelled_by === a.created_by);
    const listagensConferencia = abertas.filter((a) => a.listagem_status === 'enviada' || (lvTemControle(a) && (a.driver_ids || []).some((did) => lvStatus(a, did) === 'enviada')));
    // Pedidos de correção da listagem feitos pela escola.
    const cardsCorrecao = semAcoesPend ? [] : abertas.flatMap((a) => (a.driver_ids || []).filter((did) => lvMapa(a)[did]?.correcao_pedida_em).map((did) => pendenciaCard(a, {
      badge: `Correção pedida · ${lvPlaca(did)}`, tone: 'amber', detail: `"${escapeHtml(lvMapa(a)[did].correcao_motivo || '')}"`,
      action: `<div class="grid grid-cols-2 gap-2"><button onclick="liberarCorrecaoListagem('${a.id}','${did}')" class="rounded-lg bg-orange-600 px-3 py-2 text-sm font-bold text-white">Liberar para correção</button><button onclick="recusarPedidoCorrecaoListagem('${a.id}','${did}')" class="rounded-lg border px-3 py-2 text-sm font-bold text-slate-700">Recusar pedido</button></div>` })));
    const cardsConferencia = listagensConferencia.flatMap((a) => {
      const botao = semAcoesPend ? '' : `<button onclick="openListagemVeiculoModal('${a.id}')" class="shrink-0 rounded-lg bg-blue-600 px-3 py-2 text-sm font-bold text-white hover:bg-blue-700">Conferir listagem</button>`;
      if (!lvTemControle(a)) return [pendenciaCard(a, { badge: 'Aguardando conferência', tone: 'blue', action: botao })];
      return (a.driver_ids || []).filter((did) => lvStatus(a, did) === 'enviada').map((did) => pendenciaCard(a, { badge: `Aguardando conferência · ${lvPlaca(did)}`, tone: 'blue', detail: escapeHtml(`${driverName(did) || ''} · ${lvCoopNome(did)}`), action: botao }));
    });
    const blocos = [
      ['novas', pendenciaBloco('Novas solicitações', 'Aguardando a primeira tratativa do Admin.', novas.map((a) => pendenciaCard(a, { badge: 'Nova solicitação', tone: 'emerald', action: acoesAdmin(a, { incluirReprovacao: true }) })), '🚌', 'emerald')],
      ['validacao', pendenciaBloco('Sem validação pedagógica', 'Solicitações que ainda não receberam parecer pedagógico.', semValidacao.map((a) => pendenciaCard(a, { badge: 'Aguardando validação', tone: 'amber', action: acoesAdmin(a) })), '⏳', 'amber')],
      ['semsetor', blocoSemSetor()],
      ['proposta', pendenciaBloco('Proposta pedagógica aguardada', 'Solicitada pelo Admin ou devolvida pela Pedagogia.', reenvio.map((a) => pendenciaCard(a, { badge: a.doc_status === 'solicitada' ? 'Solicitada à unidade' : 'Aguardando reenvio', tone: 'blue', detail: escapeHtml(a.doc_parecer_comentario || 'Aguardando proposta pedagógica da unidade.'), action: acoesAdmin(a) })), '📄', 'blue')],
      ['listagem', pendenciaBloco('Listagens para conferência', 'Listagens enviadas pelas unidades e aguardando análise do Admin.', [...cardsCorrecao, ...cardsConferencia], '👥', 'blue')],
      ['canceladas', pendenciaBloco('Canceladas pela unidade', 'Também chegam como notificação para o Admin e o motorista.', canceladasPelaUnidade.map((a) => pendenciaCard(a, { badge: 'Cancelada pela unidade', tone: 'red', detail: escapeHtml(a.cancel_reason || 'Sem motivo informado.') })), '🚫', 'red')],
      ...(ocultarPassadas ? [blocoVencidas()] : []),
    ];
    container.innerHTML = blocos.filter(([tipo]) => (tipoFiltro ? tipoFiltro === tipo : tipo !== 'vencidas')).map(([, html]) => html).join('') || '<p class="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">Nenhuma pendência para este filtro.</p>';
    navPendencias(blocos, tipoFiltro, sb ? ['financeiro'] : []);
    if ((!tipoFiltro || tipoFiltro === 'financeiro') && sb) {
      sb.from('finance_requests').select('*').in('status', ['solicitado', 'em_analise']).order('created_at', { ascending: true }).then(({ data, error }) => {
        if (error || !data?.length) return;
        const cards = data.filter((f) => {
          const trip = agenda.find((a) => a.finance_request_id === f.id) || agenda.find((a) => a.id === f.root_excursion_id);
          return !!trip
            && (!unidadeFiltro || trip.school_id === unidadeFiltro)
            && (!dataFiltro || trip.trip_date === dataFiltro)
            && publicoAlvoCorresponde(trip, publicoFiltro);
        }).map((f) => {
          const trip = agenda.find((a) => a.finance_request_id === f.id) || agenda.find((a) => a.id === f.root_excursion_id) || {};
          const itens = (f.items || []).map((i) => `${escapeHtml(i.description || 'Item')} · ${i.quantity || 0} · R$ ${Number(i.value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`).join(' | ');
          return pendenciaCard(trip, { badge: 'Aporte financeiro', tone: 'amber', detail: `R$ ${Number(f.requested_total || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} · ${itens}`, action: semAcoesPend ? '' : `<button onclick="showScreen('financeiro')" class="shrink-0 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-sm font-bold text-orange-700">Abrir aporte</button>` });
        });
        const empty = container.querySelector('p.rounded-xl.bg-slate-50'); if (empty && tipoFiltro === 'financeiro') empty.remove();
        container.insertAdjacentHTML('beforeend', pendenciaBloco('Aporte financeiro', 'Solicitações encaminhadas ao setor financeiro.', cards, '💲', 'amber'));
        const qf = document.querySelector('#pendenciasNav [data-qtd-tipo="financeiro"]'); if (qf) qf.textContent = cards.length;
        safeIcons();
      });
    }
  } else if (ehEscola) {
    const minhas = abertas.filter((a) => a.school_id === currentUser.schoolId);
    const propostas = minhas.filter((a) => ['solicitada', 'correcoes'].includes(a.doc_status) && primeiraDaSerie(a));
    // E10: proposta nunca enviada (ex.: janela de envio fechada após o wizard) e proposta rejeitada.
    const naoEnviadas = minhas.filter((a) => a.status === 'pending' && (a.doc_status || 'nao_enviado') === 'nao_enviado' && primeiraDaSerie(a));
    const rejeitadas = minhas.filter((a) => a.doc_status === 'rejeitado' && primeiraDaSerie(a));
    const aConfirmar = minhas.filter((a) => a.admin_decision === 'aprovada' && !a.escola_confirmada_em && !['rejected', 'completed', 'in_transit'].includes(a.status));
    const listagens = minhas.filter((a) => viagemValidadaCompletamente(a) && precisaListagemComNomesDocumentos(a) && ['nao_enviada', 'rejeitada'].includes(a.listagem_status || 'nao_enviada'));
    const pcdPendentes = minhas.filter((a) => a.pcd_list_status === 'rejeitada');
    const minhasPassadas = abertasPassadas.filter((a) => a.school_id === currentUser.schoolId && primeiraDaSerie(a));
    addVencidas(minhasPassadas.filter((a) => a.status === 'pending' && (a.doc_status || 'nao_enviado') === 'nao_enviado'), 'Proposta não enviada');
    addVencidas(minhasPassadas.filter((a) => a.doc_status === 'rejeitado'), 'Proposta rejeitada');
    addVencidas(minhasPassadas.filter((a) => ['solicitada', 'correcoes'].includes(a.doc_status)), 'Proposta solicitada');
    addVencidas(abertasPassadas.filter((a) => a.school_id === currentUser.schoolId && a.admin_decision === 'aprovada' && !a.escola_confirmada_em && !['rejected', 'completed', 'in_transit'].includes(a.status)), 'Confirmação pendente');
    const botaoProposta = (a) => `<button onclick="openDocUploadModal('${a.id}')" class="shrink-0 rounded-lg bg-blue-600 px-3 py-2 text-sm font-bold text-white hover:bg-blue-700">${a.doc_status === 'correcoes' ? 'Reenviar proposta' : a.doc_status === 'rejeitado' ? 'Enviar nova proposta' : 'Enviar proposta'}</button>`;
    const botaoLista = (a) => `<button onclick="openListagemVeiculoModal('${a.id}')" class="shrink-0 rounded-lg border border-emerald-200 bg-emerald-100 px-3 py-2 text-sm font-bold text-emerald-800 hover:bg-emerald-200">${a.listagem_status === 'rejeitada' ? 'Corrigir listagem' : 'Preencher listagem'}</button>`;
    const blocosEscola = [
      ['proposta', pendenciaBloco('Proposta pedagógica não enviada', 'Solicitações criadas sem o envio da proposta.', naoEnviadas.map((a) => pendenciaCard(a, { badge: 'Proposta não enviada', tone: 'red', detail: seloSerieHtml(a), action: botaoProposta(a) })), '📄', 'red')],
      ['proposta', pendenciaBloco('Proposta pedagógica rejeitada', 'Envie uma nova proposta para continuar.', rejeitadas.map((a) => pendenciaCard(a, { badge: 'Proposta rejeitada', tone: 'red', detail: escapeHtml('Motivo: ' + (a.doc_parecer_comentario || 'não informado.')) + dicaHtml('proposta_rejeitada'), action: botaoProposta(a) })), '❌', 'red')],
      ['proposta', pendenciaBloco('Proposta pedagógica', 'Envie ou reenvie o arquivo solicitado pelo fluxo administrativo/pedagógico.', propostas.map((a) => pendenciaCard(a, { badge: a.doc_status === 'correcoes' ? 'Correções solicitadas' : 'Proposta solicitada', tone: 'blue', detail: escapeHtml(a.doc_parecer_comentario || 'Envie a proposta pedagógica para a continuidade do fluxo.') + (a.doc_status === 'correcoes' ? dicaHtml('proposta_correcoes') : ''), action: botaoProposta(a) })), '📄', 'blue')],
      ['confirmacao', pendenciaBloco('Confirmar viagem', 'Viagens aprovadas aguardando a confirmação da unidade.', aConfirmar.map((a) => pendenciaCard(a, { badge: 'Aguardando confirmação', tone: 'blue', action: `<div class="grid gap-2"><button onclick="confirmarViagemEscola('${a.id}')" class="rounded-lg bg-blue-600 px-3 py-2 text-sm font-bold text-white hover:bg-blue-700">Confirmar</button>${foraPrazoCancelamento(a) ? '<span class="text-center text-xs italic text-slate-400">Cancelamento permitido até 2 h antes da saída.</span>' : `<span class="flex items-center gap-1"><button onclick="openCancelModal('${a.id}')" class="flex-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-bold text-red-700 hover:bg-red-100">🚫 Cancelar</button>${dicaHtml('cancelamento')}</span>`}</div>` })), '✅', 'blue',
        dataFiltro && aConfirmar.length > 1 ? `<button onclick="confirmarTodasDaData('${dataFiltro}')" class="rounded-lg bg-blue-600 px-3 py-2 text-sm font-bold text-white shadow hover:bg-blue-700">✅ Confirmar todas de ${new Date(dataFiltro + 'T00:00').toLocaleDateString('pt-BR')} (${aConfirmar.length})</button>` : '')],
      ['listagem', pendenciaBloco('Listagem de passageiros', 'Viagens aprovadas que exigem lista por ATF e/ou PCD.', listagens.flatMap((a) => {
        const recusados = a.listagem_status === 'rejeitada' && lvTemControle(a) ? (a.driver_ids || []).filter((did) => lvStatus(a, did) === 'rejeitada') : [];
        const expirado = prazoListagemExpirado(a);
        const acaoLista = expirado ? '' : botaoLista(a);
        if (recusados.length) return recusados.map((did) => pendenciaCard(a, { badge: `Refazer listagem — veículo ${lvPlaca(did)}`, tone: 'emerald', detail: `${escapeHtml(lvMapa(a)[did]?.motivo || '')}<div class="mt-1">${prazoListagemHtml(a)}</div>`, action: acaoLista }));
        return [pendenciaCard(a, { badge: a.listagem_status === 'rejeitada' ? 'Listagem para corrigir' : 'Listagem para enviar', tone: 'emerald', detail: prazoListagemHtml(a), action: acaoLista })];
      }), '👥', 'emerald')],
      ['listagem', pendenciaBloco('Correções em Listagem PCD', 'A unidade deve revisar os dados de estudante PCD e respectivo apoio.', pcdPendentes.map((a) => pendenciaCard(a, { badge: 'Lista PCD pendente', tone: 'amber', detail: escapeHtml(a.pcd_list_reason || 'Revise a listagem PCD.'), action: `<button onclick="openPcdCorrectionModal('${a.id}')" class="shrink-0 rounded-lg bg-amber-600 px-3 py-2 text-sm font-bold text-white">Refazer listagem PCD</button>` })), '♿', 'amber')],
      ...(ocultarPassadas ? [blocoVencidas()] : []),
    ];
    container.innerHTML = blocosEscola.filter(([tipo]) => (tipoFiltro ? tipoFiltro === tipo : tipo !== 'vencidas')).map(([, html]) => html).join('') || '<p class="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">Nenhuma pendência para este filtro.</p>';
    navPendencias(blocosEscola, tipoFiltro);
  } else {
    const botaoValidacao = (a) => `<button onclick="abrirValidacaoDaPendencia('${a.id}')" class="shrink-0 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-700">Abrir solicitação</button>`;
    addVencidas(filaPedagogia(abertasPassadas.filter(aguardaParecerPedagogico)), 'Aguardando Pedagogia', botaoValidacao);
    addVencidas(filaPedagogia(abertasPassadas.filter((a) => ['solicitada', 'correcoes'].includes(a.doc_status))), 'Proposta aguardada', botaoValidacao);
    const blocosPedagogia = [
      ['semsetor', blocoSemSetor()],
      ['validacao', pendenciaBloco('Solicitações sem validação pedagógica', 'Em ordem de criação; aguardando parecer da Pedagogia.', filaPedagogia(semValidacao).map((a) => pendenciaCard(a, { badge: 'Aguardando Pedagogia', tone: 'amber', detail: seloSerieHtml(a), action: botaoValidacao(a) })), '⏳', 'amber')],
      ['proposta', pendenciaBloco('Proposta aguardando da unidade', 'Pedido do Admin ou correção solicitada pela Pedagogia.', filaPedagogia(reenvio).map((a) => pendenciaCard(a, { badge: a.doc_status === 'solicitada' ? 'Solicitada pelo Admin' : 'Aguardando reenvio', tone: 'blue', detail: escapeHtml(a.doc_parecer_comentario || 'Aguardando proposta pedagógica da unidade.'), action: botaoValidacao(a) })), '📄', 'blue')],
      ...(ocultarPassadas ? [blocoVencidas()] : []),
    ];
    container.innerHTML = blocosPedagogia.filter(([tipo]) => (tipoFiltro ? tipoFiltro === tipo : tipo !== 'vencidas')).map(([, html]) => html).join('') || '<p class="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">Nenhuma pendência para este filtro.</p>';
    navPendencias(blocosPedagogia, tipoFiltro);
  }
}

// ---- Série recorrente: a proposta/parecer é tratado só na 1ª ocorrência ativa ----
function serieDaViagem(a) {
  if (!a?.recurrence_group_id) return [a];
  return agenda.filter((x) => x.recurrence_group_id === a.recurrence_group_id)
    .sort((x, y) => (x.trip_date || '').localeCompare(y.trip_date || '') || String(x.id).localeCompare(String(y.id)));
}
function serieAtivas(a) {
  const serie = serieDaViagem(a);
  const ativas = serie.filter((x) => !['cancelada', 'reprovada'].includes(x.situacao));
  return ativas.length ? ativas : serie;
}
// "Ocultar passadas" (Escola/Pedagogia): viagem de hoje continua. Na série representada
// pela 1ª data, ela só some quando todas as datas ativas já passaram.
function viagemJaPassou(a) {
  const hoje = fmtDate(new Date());
  if (a?.recurrence_group_id && primeiraDaSerie(a)) return !serieAtivas(a).some((x) => (x.trip_date || '') >= hoje);
  return !!a?.trip_date && a.trip_date < hoje;
}
function primeiraDaSerie(a) { return !a?.recurrence_group_id || serieAtivas(a)[0]?.id === a.id; }
function seloSerieHtml(a) {
  if (!a?.recurrence_group_id) return '';
  const datas = serieAtivas(a).map((x) => x.trip_date ? new Date(x.trip_date + 'T00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '').filter(Boolean);
  return `<span class="ml-1 inline-block rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-700" title="${escapeHtml(datas.join(', '))}">🔁 Série: ${datas.length} data(s)</span><span class="block text-[11px] font-normal text-slate-500">${escapeHtml(datas.join(', '))}</span>`;
}
// Replica um patch nas demais ocorrências ativas da série (não toca canceladas/reprovadas).
async function replicarNaSerie(trip, patch) {
  if (!trip?.recurrence_group_id) return true;
  const outras = serieDaViagem(trip).filter((x) => x.id !== trip.id && !['cancelada', 'reprovada'].includes(x.situacao));
  if (!outras.length) return true;
  if (sb) {
    const { error } = await sb.from('excursions').update(patch).in('id', outras.map((x) => x.id));
    if (error) { toast('⚠️ A 1ª data foi atualizada, mas as demais datas da série não: ' + error.message, true); return false; }
  } else { outras.forEach((x) => Object.assign(x, patch)); saveDemoData(); }
  return true;
}

// ---- Pedagogia: fila de análise (P1/P5) ----
function meusSetoresValidacao() { return new Set(validatorSectorAssignments.filter((v) => v.profile_id === currentUser?.id).map((v) => v.sector_id)); }
// Validação atrelada a um validador específico: só essa pessoa analisa.
function validacaoDeOutraPessoa(a) { return currentUser?.role === 'pedagogia' && !!a?.validator_profile_id && a.validator_profile_id !== currentUser.id; }
function viagemNoMeuSetor(a) {
  if (validacaoDeOutraPessoa(a)) return false;
  if (a?.validator_profile_id && a.validator_profile_id === currentUser?.id) return true;
  if (currentUser?.role !== 'pedagogia' || !validationSectors.length) return true;
  const meus = meusSetoresValidacao();
  return !meus.size || meus.has(a.validation_sector_id);
}
// Aguarda parecer: proposta ainda não aceita/rejeitada (o aceite tira da fila, mesmo antes da decisão do Admin).
function aguardaParecerPedagogico(a) {
  return a.status === 'pending' && a.situacao === 'sem_validacao' && !['aceito', 'rejeitado'].includes(a.doc_status);
}
function filaPedagogia(lista) {
  return lista.filter((a) => viagemNoMeuSetor(a) && primeiraDaSerie(a));
}
// P4: sem setor responsável (público-alvo sem setor ou setor removido).
function viagemSemSetor(a) {
  if (!validationSectors.length) return false;
  const setor = validationSectors.find((s) => s.id === a.validation_sector_id);
  return !setor || setor.active === false;
}

// ---- E8: prazo da listagem (48 horas antes da saída), igual em todas as telas ----
function prazoListagemMs(trip) { return new Date(`${trip.trip_date}T${trip.departure_time ? hhmm(trip.departure_time) : '00:00'}:00`).getTime() - 48 * 60 * 60 * 1000; }
function prazoListagemExpirado(trip) { return Date.now() >= prazoListagemMs(trip); }
function prazoListagemTexto(trip) {
  const d = new Date(prazoListagemMs(trip));
  return `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}
function prazoListagemHtml(trip) {
  return prazoListagemExpirado(trip)
    ? `<span class="font-semibold text-red-600">Prazo da listagem encerrado em ${prazoListagemTexto(trip)} — contate o Admin.</span>`
    : `<span class="font-semibold text-amber-700">⏰ Enviar listagem até ${prazoListagemTexto(trip)}</span>${dicaHtml('listagem_prazo')}`;
}

// Quando a viagem faz parte de uma série recorrente (recurrence_group_id), aprovar
// a primeira ocorrência aprova a série inteira. Recusar/cancelar fica sempre por linha.
async function updateExcursionCascade(id, patch) {
  const trip = agenda.find((a) => a.id === id);
  const groupId = trip && trip.recurrence_group_id;
  if (!groupId) return updateExcursion(id, patch);

  if (currentUser?.role === 'admin' && !patch.admin_processed_at) {
    patch = { ...patch, admin_processed_at: new Date().toISOString(), admin_processed_by: currentUser.id };
  }

  if (sb) {
    const { error } = await sb.from('excursions').update(patch).eq('recurrence_group_id', groupId);
    if (error) { toast('❌ Erro ao atualizar: ' + error.message, true); return false; }
  } else {
    agenda.filter((a) => a.recurrence_group_id === groupId).forEach((a) => Object.assign(a, patch));
    saveDemoData();
  }
  return true;
}

async function pedagogyApprove(id) {
  const trip = agenda.find((a) => a.id === id);
  const precisaAtf = trip && precisaListagemComNomesDocumentos(trip);
  const ok = await updateExcursionCascade(id, {
    status: 'pedagogy_approved',
    pedagogy_approved_by: currentUser.id,
    pedagogy_approved_at: new Date().toISOString(),
    situacao: precisaAtf ? 'aguarda_atf' : 'aprovada',
    atf_status: precisaAtf ? 'nao_emitida' : 'nao_precisa',
    // Este botão é um atalho direto do Admin (bypassa a tela Validações) - mesmo assim
    // marca o parecer documental como aceito, pra escola/pedagogia verem tudo coerente.
    doc_status: 'aceito',
    doc_parecer_por: currentUser.id,
    doc_parecer_em: new Date().toISOString(),
  });
  if (!ok) return;
  await loadAgenda(); renderAgenda(); renderDashboard();
  toast(trip && trip.recurrence_group_id
    ? '✅ Viagem aprovada pela pedagogia - toda a série recorrente foi validada junto!'
    : '✅ Viagem aprovada pela pedagogia! Aguardando aprovação final do admin.');
}

// A decisão administrativa é independente da escala. O Admin pode preparar a
// atribuição antes; a aprovação apenas publica a escala para a escola e motoristas.
async function adminApprove(id) {
  if (!(currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('agenda')))) return;
  const trip = agenda.find((a) => a.id === id); if (!trip) return;
  const patch = {
    admin_decision: 'aprovada', admin_decision_by: currentUser.id, admin_decision_at: new Date().toISOString(), admin_decision_reason: null,
    situacao: (trip.driver_ids || []).length ? 'aprovada' : 'aguarda_motorista',
  };
  if (precisaListagemComNomesDocumentos(trip) && !(trip.driver_ids || []).length) patch.atf_status = 'em_analise';
  if ((trip.driver_ids || []).length) patch.status = 'approved';
  if (!precisaListagemComNomesDocumentos(trip)) patch.atf_status = 'nao_precisa';
  const ok = await updateExcursion(id, patch);
  if (!ok) return;
  await notifyRequester({ ...trip, ...patch }, 'Solicitação aprovada', 'A solicitação de transporte foi aprovada pelo Administrador.');
  await notifyPedagogia('Solicitação aprovada pelo Admin', `A solicitação para ${trip.destination || '-'} foi aprovada administrativamente.`, id);
  if ((trip.driver_ids || []).length) {
    await notifyAssignedDrivers({ ...trip, ...patch }, 'Escala confirmada', `Sua escala para ${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'} foi confirmada pelo Administrador.`);
  }
  await loadAgenda(); await loadNotifications(); renderAgenda(); renderPendencias(); renderDashboard();
  toast((trip.driver_ids || []).length ? '✅ Solicitação aprovada.' : '✅ Solicitação aprovada. Atribua o(s) motorista(s) para liberar a escala.');
}

const REJECT_REASONS = ['Falta de dados', 'Fora do calendário letivo', 'Falta de veículo/motorista disponível', 'Documentação pendente', 'Outro'];
const CANCEL_REASONS = ['Não haverá mais a viagem', 'Mudança de data', 'Outro'];

function onMotivoSelectChange(selectId, outroId) {
  document.getElementById(outroId).classList.toggle('hidden', document.getElementById(selectId).value !== 'Outro');
}

function openRejectModal(id) {
  rejectTargetId = id;
  document.getElementById('rejectMotivoSelect').value = REJECT_REASONS[0];
  document.getElementById('rejectMotivoOutro').value = '';
  document.getElementById('rejectMotivoOutro').classList.add('hidden');
  document.getElementById('rejectModal').classList.remove('hidden');
}
function closeRejectModal() { document.getElementById('rejectModal').classList.add('hidden'); rejectTargetId = null; }
async function confirmReject() {
  const escolhido = document.getElementById('rejectMotivoSelect').value;
  const motivo = escolhido === 'Outro' ? (document.getElementById('rejectMotivoOutro').value.trim() || 'Outro') : escolhido;
  const ok = await updateExcursion(rejectTargetId, {
    status: 'rejected', rejection_reason: motivo, situacao: 'reprovada',
    admin_decision: 'reprovada', admin_decision_by: currentUser.id, admin_decision_at: new Date().toISOString(), admin_decision_reason: motivo,
  });
  if (ok) {
    const trip = agenda.find((a) => a.id === rejectTargetId);
    if (trip) await notifyRequester(trip, 'Solicitação reprovada', `A solicitação foi reprovada pelo Administrador. Motivo: ${motivo}`);
    if (trip) await notifyPedagogia('Solicitação reprovada pelo Admin', `A solicitação para ${trip.destination || '-'} foi reprovada administrativamente. Motivo: ${motivo}`, rejectTargetId);
    await loadAgenda(); await loadNotifications(); renderAgenda(); renderPendencias(); renderDashboard(); toast('🚫 Solicitação reprovada.');
  }
  closeRejectModal();
}

// Escola: confirma de uma vez as viagens aprovadas e ainda não confirmadas da data filtrada.
async function confirmarTodasDaData(data) {
  if (currentUser?.role !== 'escola') return;
  const lista = agenda.filter((a) => a.school_id === currentUser.schoolId && a.trip_date === data && a.admin_decision === 'aprovada'
    && !a.escola_confirmada_em && !['cancelada', 'reprovada'].includes(a.situacao) && !['rejected', 'completed', 'in_transit'].includes(a.status))
    .sort((x, y) => String(x.departure_time || '').localeCompare(String(y.departure_time || '')));
  if (lista.length < 2) return;
  const dataTxt = new Date(data + 'T00:00').toLocaleDateString('pt-BR');
  const ok = await confirmarRespostaCoop({ titulo: `Confirmar ${lista.length} viagens de ${dataTxt}?`, tom: 'blue', botao: 'Confirmar todas',
    info: lista.map((a) => `${horaComH(a.departure_time)} → ${horaComH(a.return_time)} · ${a.destination || '-'}`).join(' | '),
    texto: 'Depois de confirmadas, só será possível cancelar (até 2 h antes da saída).' });
  if (!ok) return;
  const agora = new Date().toISOString();
  const falhas = [];
  for (const a of lista) {
    if (!await updateExcursion(a.id, { escola_confirmada_em: agora, escola_confirmada_por: currentUser.id })) falhas.push(`${horaComH(a.departure_time)} ${a.destination || ''}`);
  }
  await loadAgenda(); renderPendencias(); renderAgenda();
  toast(falhas.length ? `⚠️ ${lista.length - falhas.length} confirmada(s). Não confirmadas: ${falhas.join(', ')}` : `✅ ${lista.length} viagens confirmadas.`, !!falhas.length);
}

async function confirmarViagemEscola(id) {
  const trip = agenda.find((a) => a.id === id);
  if (!trip || currentUser?.role !== 'escola' || trip.school_id !== currentUser.schoolId) return;
  if (trip.admin_decision !== 'aprovada') { toast('⚠️ A confirmação é liberada após a aprovação do Admin.', true); return; }
  if (trip.escola_confirmada_em) return;
  const data = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  if (!window.confirm(`Confirmar a viagem de ${data} para ${trip.destination || '-'}? Depois de confirmada, só será possível cancelar.`)) return;
  const ok = await updateExcursion(id, { escola_confirmada_em: new Date().toISOString(), escola_confirmada_por: currentUser.id });
  if (!ok) return;
  await loadAgenda(); renderAgenda(); renderValidacoesEscola();
  if (document.getElementById('screen-pendencias')?.classList.contains('active-screen')) renderPendencias();
  toast('✅ Viagem confirmada.');
}

function openCancelModal(id) {
  cancelTargetId = id;
  document.getElementById('cancelMotivoSelect').value = CANCEL_REASONS[0];
  document.getElementById('cancelMotivoOutro').value = '';
  document.getElementById('cancelMotivoOutro').classList.add('hidden');
  document.getElementById('cancelModal').classList.remove('hidden');
}
function closeCancelModal() { document.getElementById('cancelModal').classList.add('hidden'); cancelTargetId = null; }
// Escola: cancelamento até 2 h antes da saída.
function foraPrazoCancelamento(trip) {
  if (!trip?.trip_date) return false;
  return Date.now() > new Date(`${trip.trip_date}T${trip.departure_time ? hhmm(trip.departure_time) : '00:00'}:00`).getTime() - 2 * 60 * 60 * 1000;
}

async function confirmCancel() {
  const trip = agenda.find((a) => a.id === cancelTargetId);
  if (currentUser?.role === 'escola' && trip && foraPrazoCancelamento(trip)) { toast('⚠️ Cancelamento permitido até 2 h antes da saída.', true); closeCancelModal(); return; }
  const escolhido = document.getElementById('cancelMotivoSelect').value;
  const motivo = escolhido === 'Outro' ? (document.getElementById('cancelMotivoOutro').value.trim() || 'Outro') : escolhido;
  const ok = await updateExcursion(cancelTargetId, {
    situacao: 'cancelada', cancel_reason: motivo, cancelled_by: currentUser.id, cancelled_at: new Date().toISOString(),
  });
  if (ok) {
    if (trip) {
      const data = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
      await notifyAssignedDrivers(trip, 'CANCELADA!', `${data} - ${originName(trip)} - ${hhmm(trip.departure_time)}H → ${hhmm(trip.return_time)}H`);
    }
    await loadAgenda(); await loadNotifications(); renderAgenda(); renderDashboard(); if (currentUser?.role === 'escola') renderValidacoesEscola();
    if (document.getElementById('screen-pendencias')?.classList.contains('active-screen')) renderPendencias();
    toast('🚫 Viagem cancelada.');
  }
  closeCancelModal();
}

// Exclusão de verdade (hard delete), diferente de "Cancelar" (que só muda a situação e
// mantém a viagem no histórico). Só é oferecida aqui, na Agenda Mestra, porque excursions
// é a única tabela do sistema em que isso é seguro: todo o histórico que depende de uma
// viagem (passageiros, listagens, comentários de validação etc.) está configurado no banco
// com "on delete cascade", ou seja, some junto - não há risco de ficar lixo órfão nem de
// violar chave estrangeira. Em Usuários/Motoristas/Veículos/Cooperativas/Unidades o banco
// recusaria (ou apagaria histórico de forma irreversível), por isso lá o app usa
// Bloquear/Reativar em vez de excluir de verdade.
let deleteExcursionTargetId = null;
function openDeleteExcursionModal(id) {
  deleteExcursionTargetId = id;
  const trip = agenda.find((a) => a.id === id);
  const info = document.getElementById('deleteExcursionInfo');
  if (info) {
    info.textContent = trip
      ? `${trip.destination} - ${new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR')} (${schoolName(trip.school_id)})`
      : '';
  }
  document.getElementById('deleteExcursionModal').classList.remove('hidden');
}
function closeDeleteExcursionModal() {
  document.getElementById('deleteExcursionModal').classList.add('hidden');
  deleteExcursionTargetId = null;
}
async function confirmDeleteExcursion() {
  const id = deleteExcursionTargetId;
  if (!id) return;
  if (sb) {
    const { error } = await sb.from('excursions').delete().eq('id', id);
    if (error) { toast('❌ Erro ao excluir: ' + error.message, true); return; }
  } else {
    const idx = agenda.findIndex((a) => a.id === id);
    if (idx !== -1) { agenda.splice(idx, 1); saveDemoData(); }
  }
  await loadAgenda();
  renderAgenda();
  renderDashboard();
  toast('🗑️ Viagem excluída permanentemente.');
  closeDeleteExcursionModal();
}

// ============ VALIDAÇÕES (Escola envia o projeto pedagógico, Pedagogia dá o parecer) ============
function populateValidacaoOrigemFilter() {
  const sel = document.getElementById('validacaoFiltroOrigem');
  if (!sel) return;
  const atual = sel.value;
  sel.innerHTML = '<option value="">Todas as origens</option>'
    + schools.filter((s) => s.tipo !== 'entidade').map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')
    + '<option value="__OUTROS__">Entidade / Outro</option>';
  sel.value = atual;
}

async function openValidacoesScreen() {
  await loadValidationConfig();
  const isEscola = currentUser.role === 'escola';
  const escolaBox = document.getElementById('validacoesEscola');
  const pedagogiaBox = document.getElementById('validacoesPedagogia');
  if (escolaBox) escolaBox.classList.toggle('hidden', !isEscola);
  if (pedagogiaBox) pedagogiaBox.classList.toggle('hidden', isEscola);

  if (isEscola) {
    populateValidacaoDestinoEscolaFilter();
    populatePublicoAlvoFilter('validacaoFiltroPublicoEscola', 'Todos os públicos');
    renderValidacoesEscola();
  } else {
    // Por padrão, mostra primeiro o setor da própria pessoa (se ela tiver um definido em
    // "Usuários") - mas ela pode trocar pra "Todos" ou outro setor a qualquer momento.
    const sel = document.getElementById('validacaoFiltroSetor');
    if (sel && validationSectors.length) {
      const anterior = sel.value;
      sel.innerHTML = '<option value="">Meus setores</option><option value="__todos__">Todos os setores</option>' + validationSectors.filter((s) => s.active !== false).map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
      sel.value = (anterior === '__todos__' || validationSectors.some((s) => s.id === anterior)) ? anterior : '';
    }
    if (sel && !sel.dataset.inited) {
      sel.value = currentUser.setorPedagogico || '';
      sel.dataset.inited = '1';
    }
    populateValidacaoOrigemFilter();
    populatePublicoAlvoFilter('validacaoFiltroPublico', 'Todos os públicos');
    renderValidacoesPedagogia();
  }
}

function populateValidacaoDestinoEscolaFilter() {
  const sel = document.getElementById('validacaoFiltroDestinoEscola');
  if (!sel) return;
  const atual = sel.value;
  const destinos = [...new Set(getVisibleAgenda().filter((a) => a.school_id === currentUser.schoolId).map((a) => String(a.destination || '').trim()).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'pt-BR'));
  sel.innerHTML = '<option value="">Todos os destinos</option>' + destinos.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
  sel.value = destinos.includes(atual) ? atual : '';
}

async function atualizarValidacoesEscola() {
  await loadSchools();
  await loadAgenda();
  await loadValidationConfig();
  populateValidacaoDestinoEscolaFilter();
  populatePublicoAlvoFilter('validacaoFiltroPublicoEscola', 'Todos os públicos');
  renderValidacoesEscola();
  toast('🔄 Validações atualizadas.');
}

function populateValidacaoStatusEscolaFilter() {
  const sel = document.getElementById('validacaoFiltroStatusEscola');
  if (!sel || sel.options.length > 1) return;
  sel.innerHTML = '<option value="">Todos os status</option>' + Object.entries(SITUACAO_LABELS).map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
}

function limparFiltrosValidacoesEscola() {
  ['validacaoFiltroDestinoEscola', 'validacaoFiltroDataEscola', 'validacaoFiltroPublicoEscola', 'validacaoFiltroStatusEscola', 'validacaoFiltroConfirmacaoEscola'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
  const passadasEl = document.getElementById('validacaoMostrarPassadasEscola'); if (passadasEl) passadasEl.checked = false;
  renderValidacoesEscola();
}

// Escola › Validações › Ações: só o resultado do que foi feito na Agenda/Pendências.
function resultadoAgendaEscola(a) {
  const quando = (v) => v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  if (a.situacao === 'cancelada') {
    const pelaUnidade = a.cancelled_by && (a.cancelled_by === a.created_by || a.cancelled_by === currentUser?.id);
    const quem = a.cancelled_by ? (pelaUnidade ? ' pela unidade' : ' pela SEMED') : '';
    return `<div class="text-xs font-semibold text-red-700">🚫 Cancelada${quem}${a.cancelled_at ? ' em ' + quando(a.cancelled_at) : ''}</div><div class="text-xs text-slate-600">Motivo: ${escapeHtml(a.cancel_reason || 'não informado')}</div>`;
  }
  if (a.escola_confirmada_em) return `<div class="text-xs font-semibold text-blue-700">✅ Confirmada em ${quando(a.escola_confirmada_em)}</div>`;
  if (a.admin_decision === 'aprovada' && a.situacao !== 'reprovada') return '<span class="text-xs text-slate-500">Aguardando confirmação</span>';
  return '<span class="text-slate-300 text-xs">—</span>';
}

function renderValidacoesEscola() {
  populateValidacaoStatusEscolaFilter();
  const tbody = document.getElementById('validacoesEscolaTable');
  if (!tbody) return;
  const destinoFiltro = document.getElementById('validacaoFiltroDestinoEscola')?.value || '';
  const dataFiltro = document.getElementById('validacaoFiltroDataEscola')?.value || '';
  let minhas = getVisibleAgenda().filter((a) => a.school_id === currentUser.schoolId);
  if (destinoFiltro) minhas = minhas.filter((a) => (a.destination || '') === destinoFiltro);
  if (dataFiltro) minhas = minhas.filter((a) => (a.trip_date || '') === dataFiltro);
  const publicoFiltro = document.getElementById('validacaoFiltroPublicoEscola')?.value || '';
  if (publicoFiltro) minhas = minhas.filter((a) => publicoAlvoCorresponde(a, publicoFiltro));
  const statusFiltro = document.getElementById('validacaoFiltroStatusEscola')?.value || '';
  if (statusFiltro) minhas = minhas.filter((a) => a.situacao === statusFiltro);
  const confirmacaoFiltro = document.getElementById('validacaoFiltroConfirmacaoEscola')?.value || '';
  if (confirmacaoFiltro) minhas = minhas.filter((a) => (confirmacaoFiltro === 'confirmada') === !!a.escola_confirmada_em);
  // Origem/destino igual à unidade logada: não repete o endereço da própria unidade.
  const nomeUnidade = String(schoolName(currentUser.schoolId) || '').trim().toLocaleLowerCase('pt-BR');
  const origemEhMinha = (a) => a.solicitation_type !== 'agendamento' && a.school_id === currentUser.schoolId;
  const destinoEhMinha = (a) => !!nomeUnidade && String(a.destination || '').trim().toLocaleLowerCase('pt-BR') === nomeUnidade;
  if (minhas.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" class="text-center py-8 text-slate-500 text-sm">Nenhuma solicitação encontrada</td></tr>';
    return;
  }
  // Ordem cronológica; ativas (hoje em diante) separadas das passadas, que só
  // aparecem com "Mostrar solicitações passadas" marcado.
  const hojeEscola = fmtDate(new Date());
  const mostrarPassadas = !!document.getElementById('validacaoMostrarPassadasEscola')?.checked;
  const ordenar = (lista) => lista.slice().sort((a, b) => ((a.trip_date || '') + (a.departure_time || '')).localeCompare((b.trip_date || '') + (b.departure_time || '')));
  const ativas = ordenar(minhas.filter((a) => (a.trip_date || '') >= hojeEscola));
  const passadas = ordenar(minhas.filter((a) => (a.trip_date || '') < hojeEscola));
  const secao = (titulo, n) => `<tr><td colspan="9" class="px-4 py-2 bg-slate-100 text-xs font-bold uppercase tracking-wide text-slate-700">${titulo} (${n})</td></tr>`;
  const linhaEscola = (passada) => (a) => {
      // P8: proposta rejeitada permite nova proposta da escola.
      const podeEnviar = !['cancelada', 'reprovada'].includes(a.situacao) && ['nao_enviado', 'solicitada', 'correcoes', 'rejeitado'].includes(a.doc_status);
      const btnLabel = a.doc_status === 'correcoes' ? '📎 Reenviar' : a.doc_status === 'rejeitado' ? '📎 Enviar nova proposta' : a.doc_status === 'solicitada' ? '📎 Enviar proposta' : '📎 Anexar';
      // Sempre mostra o nome completo de quem deu o parecer (não só o comentário) - fica
      // claro pra escola quem exatamente aprovou/pediu correção/rejeitou.
      const parecerPorTxt = a.doc_parecer_por ? ` <span class="text-slate-500">— ${escapeHtml(validatorFullName(a.doc_parecer_por))}</span>` : '';
      const aprovadoDataValidador = `${a.doc_parecer_em ? `<div class="text-xs text-slate-500">${new Date(a.doc_parecer_em).toLocaleDateString('pt-BR')}</div>` : ''}${a.doc_parecer_por ? `<div class="text-xs text-slate-500">${escapeHtml(validatorFullName(a.doc_parecer_por))}</div>` : ''}`;
      // Viagem futura com validação pedagógica aprovada pode ser cancelada pela unidade,
      // mesmo sem motorista atribuído ou decisão do Admin.
      const podeCancelarValidada = a.doc_status === 'aceito' && !foraPrazoCancelamento(a)
        && !['cancelada', 'reprovada'].includes(a.situacao) && !['rejected', 'completed', 'in_transit'].includes(a.status);
      let parecerCell = '<span class="text-xs text-slate-400">—</span>';
      if ((a.doc_status === 'correcoes' || a.doc_status === 'solicitada') && a.doc_parecer_comentario) {
        parecerCell = `<span class="text-xs text-amber-700">✏️ ${escapeHtml(a.doc_parecer_comentario)}${parecerPorTxt}</span>`;
      } else if (a.doc_status === 'rejeitado' && a.doc_parecer_comentario) {
        parecerCell = `<span class="text-xs text-red-700">🚫 Proposta rejeitada: ${escapeHtml(a.doc_parecer_comentario)}${parecerPorTxt}</span>${dicaHtml('proposta_rejeitada')}<div class="text-[11px] text-slate-500">Envie uma nova proposta para continuar.</div>`;
      } else if (a.doc_status === 'aceito') {
        parecerCell = `<div class="text-xs text-emerald-700">✅ Aprovado</div>${aprovadoDataValidador}`;
      }
      return `
    <tr class="hover:bg-slate-50${passada ? ' text-slate-400 opacity-70' : ''}">
      <td class="px-4 py-3 text-sm">${new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR')}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(originName(a))}${origemEhMinha(a) ? '' : `<div class="text-xs text-slate-500">${escapeHtml(originAddress(a) || '-')}<div class="text-xs text-slate-400">${escapeHtml(originCity(a) || '')}</div></div>`}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(a.destination)}${destinoEhMinha(a) ? '' : `<div class="text-xs text-slate-500">${escapeHtml(a.destination_address || a.city || '-')}</div>`}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(publicoAlvoLabel(a.validation_target_id || a.publico_alvo))}</td>
      <td class="px-4 py-3 text-sm">
        <span style="${DOC_STATUS_COLORS[a.doc_status] || ''}" class="px-2 py-1 rounded text-xs font-medium">${DOC_STATUS_LABELS[a.doc_status] || a.doc_status}</span>
        ${a.doc_filename ? `<div class="text-xs text-slate-400 mt-1">${a.doc_filename}</div>` : ''}
        ${podeEnviar ? `<div class="mt-1"><button onclick="openDocUploadModal('${a.id}')" class="text-xs font-semibold text-emerald-600 hover:text-emerald-800">${btnLabel}</button></div>` : ''}
      </td>
      <td class="px-4 py-3">${parecerCell}</td>
      <td class="px-4 py-3 text-sm">${resultadoAgendaEscola(a)}</td>
      <td class="px-4 py-3">${a.situacao === 'reprovada' ? '' : (a.escola_confirmada_em ? '<span class="text-xs font-bold text-blue-600">Confirmada</span>' : '<span class="text-xs font-bold text-black">Pendente</span>')}</td>
      <td class="px-4 py-3"><span style="${SITUACAO_COLORS[a.situacao] || ''}" class="px-2 py-1 rounded text-xs font-medium whitespace-nowrap">${SITUACAO_LABELS[a.situacao] || a.situacao || '-'}</span></td>
    </tr>`;
    };
  tbody.innerHTML = secao('Solicitações ativas', ativas.length)
    + (ativas.length ? ativas.map(linhaEscola(false)).join('') : '<tr><td colspan="9" class="text-center py-6 text-slate-500 text-sm">Nenhuma solicitação ativa</td></tr>')
    + (mostrarPassadas ? secao('Solicitações passadas', passadas.length) + (passadas.length ? passadas.map(linhaEscola(true)).join('') : '<tr><td colspan="9" class="text-center py-6 text-slate-500 text-sm">Nenhuma solicitação passada</td></tr>') : '');
}

async function atualizarValidacoesPedagogia() {
  await loadSchools();
  await loadAgenda();
  populateValidacaoOrigemFilter();
  populatePublicoAlvoFilter('validacaoFiltroPublico', 'Todos os públicos');
  renderValidacoesPedagogia();
  toast('🔄 Validações atualizadas.');
}

// Unidade cadastrada (schools) não precisa de endereço na listagem de validação.
function origemEhUnidade(a) {
  return a?.solicitation_type !== 'agendamento' && !!a?.school_id && schools.some((s) => s.id === a.school_id);
}
function destinoEhUnidade(a) {
  const nome = String(a?.destination || '').trim().toLocaleLowerCase('pt-BR');
  return !!nome && schools.some((s) => String(s.name || '').trim().toLocaleLowerCase('pt-BR') === nome);
}

async function limparFiltrosValidacoesPedagogia() {
  ['validacaoFiltroOrigem', 'validacaoFiltroPublico', 'validacaoFiltroDoc', 'validacaoFiltroAnalisadas'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
  const setor = document.getElementById('validacaoFiltroSetor');
  if (setor) setor.value = [...setor.options].some((o) => o.value === '__todos__') ? '__todos__' : '';
  const ocultar = document.getElementById('validacaoOcultarPassadas'); if (ocultar) ocultar.checked = true;
  try { await loadSchools(); await loadAgenda(); } catch (_) {}
  const origemAnt = document.getElementById('validacaoFiltroOrigem');
  populateValidacaoOrigemFilter();
  populatePublicoAlvoFilter('validacaoFiltroPublico', 'Todos os públicos');
  if (origemAnt) origemAnt.value = '';
  const pub = document.getElementById('validacaoFiltroPublico'); if (pub) pub.value = '';
  renderValidacoesPedagogia();
}

// Validações (Pedagogia): destaca a linha clicada (mesmo amarelo suave da Agenda); os botões seguem iguais.
let validacaoLinhaSelecionada = null;
function selecionarLinhaValidacao(id) {
  validacaoLinhaSelecionada = id;
  document.querySelectorAll('tr[data-val-id]').forEach((tr) => tr.classList.toggle('agenda-linha-sel', tr.dataset.valId === id));
}
function renderValidacoesPedagogia() {
  const tbody = document.getElementById('validacoesPedagogiaTable');
  if (!tbody) return;
  const setorEl = document.getElementById('validacaoFiltroSetor');
  const origemEl = document.getElementById('validacaoFiltroOrigem');
  const publicoEl = document.getElementById('validacaoFiltroPublico');
  const todosSetores = setorEl?.value === '__todos__';
  const setorFiltro = setorEl && !todosSetores ? setorEl.value : '';
  const origemFiltro = origemEl ? origemEl.value : '';
  const publicoFiltro = publicoEl ? publicoEl.value : '';
  const docFiltro = document.getElementById('validacaoFiltroDoc')?.value || '';
  const analisadasFiltro = document.getElementById('validacaoFiltroAnalisadas')?.value || '';
  const docFiltroEl = document.getElementById('validacaoFiltroDoc'); if (docFiltroEl) docFiltroEl.disabled = !!analisadasFiltro;
  const meusSetores = new Set(validatorSectorAssignments.filter((v) => v.profile_id === currentUser?.id).map((v) => v.sector_id));
  // A proposta solicitada pelo Admin aparece em Pendências como aviso à
  // Pedagogia, mas não pode ser analisada antes de a unidade enviar o arquivo.
  // "Propostas analisadas": mostra só as aprovadas, rejeitadas ou com correções (apenas consulta).
  let lista = analisadasFiltro
    ? agenda.filter((a) => (a.doc_status || '') === analisadasFiltro && primeiraDaSerie(a))
    : agenda.filter((a) => !['cancelada', 'reprovada'].includes(a.situacao) && !['aceito', 'rejeitado', 'solicitada', 'correcoes'].includes(a.doc_status || 'nao_enviado') && primeiraDaSerie(a));
  if (!analisadasFiltro && docFiltro) lista = lista.filter((a) => (a.doc_status || 'nao_enviado') === docFiltro);
  if (validationSectors.length) {
    lista = lista.filter((a) => !validacaoDeOutraPessoa(a));
    lista = lista.filter((a) => (a.validator_profile_id && a.validator_profile_id === currentUser?.id) || (todosSetores || (setorFiltro ? a.validation_sector_id === setorFiltro : (!meusSetores.size || meusSetores.has(a.validation_sector_id)))));
  } else if (setorFiltro) lista = lista.filter((a) => a.setor_pedagogico_atual === setorFiltro);
  if (origemFiltro) lista = lista.filter((a) => origemFiltroId(a) === origemFiltro);
  if (publicoFiltro) lista = lista.filter((a) => publicoAlvoCorresponde(a, publicoFiltro));
  if (document.getElementById('validacaoOcultarPassadas')?.checked !== false) lista = lista.filter((a) => !viagemJaPassou(a));

  if (lista.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="text-center py-8 text-slate-500 text-sm">${analisadasFiltro ? 'Nenhuma proposta encontrada' : 'Nenhuma solicitação pendente de validação'}</td></tr>`;
    return;
  }
  const podeEditarValidacao = currentUser?.role === 'pedagogia' || (currentUser?.role === 'operacional' && canEditScreen('validacoes'));
  tbody.innerHTML = lista
    .slice()
    .sort((a, b) => (a.trip_date || '').localeCompare(b.trip_date || ''))
    .map((a) => {
      const totalPax = (a.students_count || 0) + (a.companions_count || 0) + (a.pca_count || 0) + (a.apoio_count || 0);
      return `
    <tr data-val-id="${a.id}" onclick="selecionarLinhaValidacao('${a.id}')" class="hover:bg-slate-50${validacaoLinhaSelecionada === a.id ? ' agenda-linha-sel' : ''}">
      <td class="px-4 py-3 text-sm">${new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR')}${seloSerieHtml(a)}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(originName(a))}${origemEhUnidade(a) ? '' : `<div class="text-xs text-slate-500">${escapeHtml(originAddress(a) || '-')}</div>`}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(a.destination)}${destinoEhUnidade(a) ? '' : `<div class="text-xs text-slate-500">${escapeHtml(a.destination_address || a.city || '-')}</div>`}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(publicoAlvoLabel(a.validation_target_id || a.publico_alvo))}</td>
      <td class="px-4 py-3 text-sm">${totalPax}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(validationSectors.find((s) => s.id === a.validation_sector_id)?.name || SETOR_PEDAGOGICO_LABELS[a.setor_pedagogico_atual] || '-')}</td>
      <td class="px-4 py-3 text-sm"><span style="${DOC_STATUS_COLORS[a.doc_status] || ''}" class="px-2 py-1 rounded text-xs font-medium">${DOC_STATUS_LABELS[a.doc_status] || a.doc_status}</span></td>
      <td class="px-4 py-3 text-sm"><button onclick="openValidacaoModal('${a.id}'${analisadasFiltro ? ', true' : ''})" class="text-xs text-emerald-600 hover:text-emerald-800">📋 ${podeEditarValidacao && !analisadasFiltro ? 'Analisar' : 'Consultar'}</button></td>
    </tr>`;
    }).join('');
}

// ---- upload do documento (Escola) ----
let docUploadTargetId = null;
let pendingWizardProposalFile = null;
// Marca se o arquivo foi escolhido NESTA solicitação (o navegador pode manter o anterior).
const arquivoEscolhidoWizard = { proposta: false, financeiro: false };
// Troca o campo de arquivo por um novo vazio (value='' nem sempre zera o histórico).
function zerarCampoArquivo(id) {
  const el = document.getElementById(id);
  if (!el) return;
  try { el.value = ''; } catch (_) {}
  const novo = el.cloneNode(false);
  el.parentNode.replaceChild(novo, el);
}

function slugify(text) {
  return (text || 'unidade').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'unidade';
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function logDocHistory(excursionId, evento, setorOrigem, setorDestino, comentario, tipo) {
  if (sb) {
    await sb.from('excursion_doc_history').insert([{
      excursion_id: excursionId, evento, setor_origem: setorOrigem || null, setor_destino: setorDestino || null,
      comentario: comentario || null, por: currentUser.id, tipo: tipo || 'documento',
    }]);
  }
  // Modo demo: não crítico manter o histórico persistente entre sessões - ignoramos aqui.
}

function openDocUploadModal(id) {
  docUploadTargetId = id;
  const trip = agenda.find((a) => a.id === id);
  if (!trip) return;
  document.getElementById('docUploadInfo').textContent = `${trip.destination} - ${new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR')}`;
  const box = document.getElementById('docUploadCorrecaoBox');
  if (['correcoes', 'solicitada'].includes(trip.doc_status) && trip.doc_parecer_comentario) {
    box.textContent = trip.doc_status === 'solicitada'
      ? '📄 Proposta pedagógica solicitada: ' + trip.doc_parecer_comentario
      : '✏️ A Pedagogia pediu correções: ' + trip.doc_parecer_comentario;
    box.classList.remove('hidden');
  } else {
    box.classList.add('hidden');
  }
  zerarCampoArquivo('docFileInput');
  if (pendingWizardProposalFile && window.DataTransfer) {
    const transfer = new DataTransfer();
    transfer.items.add(pendingWizardProposalFile);
    document.getElementById('docFileInput').files = transfer.files;
    pendingWizardProposalFile = null;
  }
  document.getElementById('docUploadModal').classList.remove('hidden');
}
function closeDocUploadModal() {
  document.getElementById('docUploadModal').classList.add('hidden');
  zerarCampoArquivo('docFileInput');
  pendingWizardProposalFile = null;
  docUploadTargetId = null;
}

// Um único caminho de upload para proposta e listagens: limite conservador para
// Apps Script, timeout explícito e identificador idempotente para evitar duplicidade.
async function uploadToGoogleDrive(driveUrl, payload) {
  if (!driveUrl) throw new Error('URL do Google Drive não configurada.');
  const uploadId = payload.uploadId || (window.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 45000);
    try {
      // text/plain é uma "simple request": evita a pré-validação CORS que o
      // Google Apps Script não responde para application/json. O Apps Script já
      // lê o mesmo JSON em e.postData.contents, portanto não exige mudança nele.
      const resp = await fetch(driveUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...payload, uploadId }), signal: controller.signal });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.ok) throw new Error(json.error || `Falha no Drive (HTTP ${resp.status}).`);
      return json;
    } catch (err) {
      lastError = err;
      // Só faz a segunda tentativa para falha de rede/timeout; o uploadId permite
      // que o Apps Script trate a repetição como a mesma operação.
      if (attempt === 1) break;
    } finally { window.clearTimeout(timer); }
  }
  throw lastError || new Error('Falha no upload para o Google Drive.');
}

// Envio direto ao Google Drive: o Apps Script só confere o login e abre a sessão de
// upload; o arquivo vai em binário do navegador para o Drive (sem a conversão em texto
// e sem passar pelo script), com progresso real. Se o script publicado ainda não tiver
// esse recurso, cai no envio antigo (Base64 pelo script) automaticamente.
function putBinarioDrive(uploadUrl, blob, mimeType, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', mimeType || 'application/octet-stream');
    xhr.upload.onprogress = (ev) => { if (ev.lengthComputable && onProgress) onProgress(ev.loaded / ev.total); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { try { resolve(JSON.parse(xhr.responseText || '{}')); } catch (err) { reject(new Error('Resposta inválida do Google Drive.')); } }
      else reject(new Error(`Falha no Google Drive (HTTP ${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error('Falha de conexão com o Google Drive.'));
    xhr.ontimeout = () => reject(new Error('O envio ao Google Drive demorou demais.'));
    xhr.timeout = 10 * 60 * 1000;
    xhr.send(blob);
  });
}
async function postAppsScript(driveUrl, payload) {
  const resp = await fetch(driveUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload) });
  return resp.json().catch(() => ({}));
}
// Abertura antecipada: ao escolher o arquivo, o Bora Lá já pede ao Google a sessão de
// envio (a parte de ~3 s); ao clicar em Enviar, só falta transferir o arquivo.
const sessoesDrivePre = new Map();
function chaveSessaoDrive(excursionId, filename, mimeType, size) { return `${excursionId}|${filename}|${mimeType}|${size}`; }
function preAbrirEnvioDrive(excursionId, filename, mimeType, blob) {
  const driveUrl = getDriveUploadUrl();
  if (!sb || !driveUrl || !excursionId || !blob?.size) return;
  const chave = chaveSessaoDrive(excursionId, filename, mimeType, blob.size);
  if (sessoesDrivePre.has(chave)) return;
  sessoesDrivePre.set(chave, (async () => {
    const { data: { session } } = await sb.auth.getSession();
    if (!session?.access_token) return null;
    return postAppsScript(driveUrl, { action: 'iniciar', excursionId, filename, mimeType, size: blob.size, origin: window.location.origin, accessToken: session.access_token });
  })().catch(() => null));
}
function nomeArquivoProposta(trip, file) {
  const ext = (file.name.split('.').pop() || 'pdf').toLowerCase();
  const unidadeSlug = slugify(schoolName(trip.school_id) || trip.requester_name);
  return { ext, filename: `${trip.id}_${trip.trip_date}_${unidadeSlug}.${ext}` };
}
function nomeArquivoListagemEnviado(trip, did, arquivo) {
  const v = driverVehicle(did);
  const unidadeSlug = slugify(schoolName(trip.school_id) || trip.requester_name);
  const motoristaSlug = slugify(driverName(did) || (v ? v.plate : did));
  const ext = ((arquivo.name.match(/\.(xlsx|pdf)$/i)?.[1] || (arquivo.type === 'application/pdf' ? 'pdf' : 'xlsx')).toLowerCase());
  const filename = `${dataArquivoListagem(trip)}_${unidadeSlug}_${motoristaSlug}.${ext}`;
  const mimeType = arquivo.type || (ext === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf');
  return { filename, mimeType };
}
function preAbrirEnvioProposta() {
  const trip = agenda.find((a) => a.id === docUploadTargetId);
  const file = document.getElementById('docFileInput')?.files?.[0];
  if (!trip || !file || file.size > 8 * 1024 * 1024) return;
  preAbrirEnvioDrive(trip.id, nomeArquivoProposta(trip, file).filename, file.type, file);
}

async function enviarArquivoDrive(driveUrl, { excursionId, filename, mimeType, blob, accessToken, replaceFileId = '' }, onProgress) {
  let inicio = null;
  const chave = chaveSessaoDrive(excursionId, filename, mimeType, blob.size);
  if (sessoesDrivePre.has(chave)) {
    inicio = await sessoesDrivePre.get(chave);
    sessoesDrivePre.delete(chave);
  }
  if (!inicio?.ok || !inicio.uploadUrl) {
    try {
      inicio = await postAppsScript(driveUrl, { action: 'iniciar', excursionId, filename, mimeType, size: blob.size, origin: window.location.origin, accessToken });
    } catch (err) { inicio = null; }
  }
  if (inicio?.ok && inicio.uploadUrl) {
    try {
      const meta = await putBinarioDrive(inicio.uploadUrl, blob, mimeType, onProgress);
      if (!meta?.id) throw new Error('O Google Drive não devolveu o arquivo enviado.');
      // O script confere o arquivo enviado (formato real e tamanho) e só então põe o
      // arquivo anterior desta excursão na lixeira. Arquivo recusado não é gravado.
      const fim = await postAppsScript(driveUrl, { action: 'finalizar', excursionId, fileId: meta.id, replaceFileId, accessToken }).catch(() => null);
      if (fim && fim.ok === false) { const recusa = new Error(fim.error || 'Arquivo recusado.'); recusa.recusado = true; throw recusa; }
      return { ok: true, fileId: meta.id, url: `https://drive.google.com/file/d/${meta.id}/preview` };
    } catch (err) {
      if (err?.recusado) throw err;
      console.warn('Envio direto ao Drive falhou; usando o envio pelo script:', err);
    }
  }
  // Sem sessão de envio (script antigo ou falha ao abrir): segue pelo caminho anterior.
  const fileBase64 = await blobToBase64(blob);
  return uploadToGoogleDrive(driveUrl, { excursionId, filename, mimeType, fileBase64, accessToken, replaceFileId });
}

async function reactivateExcursion(id) {
  if (!(currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('agenda')))) return;
  const trip = agenda.find((a) => a.id === id); if (!trip) return;
  if (!window.confirm('Reativar esta solicitação? Ela voltará a aguardar decisão administrativa, sem restaurar motoristas automaticamente.')) return;
  const patch = {
    status: 'pending', situacao: 'sem_validacao', admin_decision: 'pendente', admin_decision_by: null, admin_decision_at: null, admin_decision_reason: null,
    rejection_reason: null, cancel_reason: null, cancelled_by: null, cancelled_at: null, reactivated_at: new Date().toISOString(), reactivated_by: currentUser.id,
    escola_confirmada_em: null, escola_confirmada_por: null,
  };
  const ok = await updateExcursion(id, patch);
  if (!ok) return;
  await notifyRequester({ ...trip, ...patch }, 'Solicitação reativada', 'A solicitação foi reativada pelo Administrador e voltou para acompanhamento.');
  await loadAgenda(); await loadNotifications(); renderAgenda(); renderPendencias(); renderDashboard(); toast('↻ Solicitação reativada.');
}

// Botão de envio desabilitado com texto de andamento enquanto o arquivo sobe (evita
// clique duplo e mostra que o envio está em curso).
let envioBotaoAtual = null;
function envioProgresso(texto) { if (envioBotaoAtual) envioBotaoAtual.textContent = texto; }
async function comBotaoEnviando(seletor, fn) {
  const btn = document.querySelector(seletor);
  const original = btn ? btn.textContent : '';
  if (btn) { if (btn.disabled) return; btn.disabled = true; btn.classList.add('opacity-60', 'cursor-wait'); btn.textContent = 'Enviando…'; }
  envioBotaoAtual = btn;
  try { return await fn(); }
  finally { envioBotaoAtual = null; if (btn) { btn.disabled = false; btn.classList.remove('opacity-60', 'cursor-wait'); btn.textContent = original; } }
}

function confirmUploadDoc() { return comBotaoEnviando('button[onclick="confirmUploadDoc()"]', confirmUploadDocInterno); }
async function confirmUploadDocInterno() {
  if (!docUploadTargetId) return;
  const trip = agenda.find((a) => a.id === docUploadTargetId);
  if (!trip) return;
  const fileInput = document.getElementById('docFileInput');
  const file = fileInput.files[0];
  if (!file) { toast('⚠️ Escolha um arquivo antes de enviar.', true); return; }
  if (file.size > 8 * 1024 * 1024) { toast('⚠️ O arquivo deve ter no máximo 8 MB para envio seguro ao Google Drive.', true); return; }

  const { filename } = nomeArquivoProposta(trip, file);
  const driveUrl = getDriveUploadUrl();

  let docPatch = { doc_filename: filename };
  if (driveUrl) {
    try {
      const { data: { session } } = await sb.auth.getSession();
      if (!session?.access_token) throw new Error('Sua sessão expirou. Entre novamente antes de enviar o documento.');
      const respJson = await enviarArquivoDrive(driveUrl, {
          excursionId: trip.id,
          filename,
          mimeType: file.type,
          blob: file,
          accessToken: session.access_token,
          replaceFileId: trip.doc_drive_file_id || '',
      }, (frac) => envioProgresso(`Enviando… ${Math.round(frac * 100)}%`));
      docPatch.doc_drive_file_id = respJson.fileId || null;
      docPatch.doc_drive_url = respJson.url || null;
    } catch (err) {
      toast('❌ Erro ao enviar pro Google Drive: ' + (err && err.message ? err.message : err), true);
      return;
    }
  } else {
    toast('⚠️ Google Drive ainda não configurado (peça pro Admin configurar em Cooperativas) - arquivo registrado só localmente.', true);
  }

  const wasReenvio = !!(trip.doc_status && trip.doc_status !== 'nao_enviado');
  const patchEnvio = {
    ...docPatch,
    doc_uploaded_at: new Date().toISOString(),
    doc_status: 'em_analise',
    doc_parecer_comentario: null,
  };
  const ok = await updateExcursion(docUploadTargetId, patchEnvio);
  if (!ok) return;
  // E9: a proposta vale para toda a série; a Pedagogia analisa só a 1ª data.
  await replicarNaSerie(trip, patchEnvio);
  // P3: avisa os validadores do setor.
  notifyValidadoresSetor(trip, wasReenvio ? 'Nova versão da proposta pedagógica' : 'Nova proposta pedagógica para análise',
    `${originName(trip)} → ${trip.destination || '-'} (${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'}) aguarda análise.`).catch(() => {});
  avisarSetoresPedagogicos({ ...trip, ...patchEnvio }, 'proposta').catch(() => {});
  // O envio já está gravado: fecha a janela na hora; histórico e recarga seguem em segundo plano.
  const idEnviado = docUploadTargetId;
  toast('✅ Documento enviado para análise da Pedagogia.');
  closeDocUploadModal();
  Promise.resolve(logDocHistory(idEnviado, wasReenvio ? 'reenviado' : 'enviado', null, trip.setor_pedagogico_atual, null))
    .then(() => loadAgenda()).then(() => { renderValidacoesEscola(); if (document.getElementById('screen-pendencias')?.classList.contains('active-screen')) renderPendencias(); })
    .catch((err) => console.warn('Atualização após o envio do documento falhou:', err));
}

// ---- parecer + encaminhamento (Pedagogia) ----
let validacaoTargetId = null;
let validacaoReturnScreen = null;
let validacaoSnapshot = null;

function openValidacaoModal(id, somenteLeituraForcada = false) {
  validacaoTargetId = id;
  const trip = agenda.find((a) => a.id === id);
  if (!trip) return;
  const meusSetores = new Set(validatorSectorAssignments.filter((v) => v.profile_id === currentUser?.id).map((v) => v.sector_id));
  if (validacaoDeOutraPessoa(trip)) { toast('⚠️ Esta validação está atrelada a outro validador.', true); return; }
  if (currentUser?.role === 'pedagogia' && !(trip.validator_profile_id === currentUser.id) && validationSectors.length && meusSetores.size && !meusSetores.has(trip.validation_sector_id)) {
    toast('⚠️ Esta validação está vinculada a outro setor.', true); return;
  }
  // O transporte adaptado PCD é pedido à parte à cooperativa; portanto não entra na
  // lotação/ATF do veículo regular escalado pela Secretaria.
  const totalPax = (trip.students_count || 0) + (trip.companions_count || 0);
  document.getElementById('validacaoInfo').innerHTML = `
    <div><strong>Origem:</strong> ${escapeHtml(originName(trip))}</div>
    <div><strong>Endereço da origem:</strong> ${escapeHtml(originAddress(trip) || '-')}</div>
    <div><strong>Destino:</strong> ${escapeHtml(trip.destination)} (${escapeHtml(trip.city || '-')})</div>
    <div><strong>Data:</strong> ${new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR')}</div>
    <div><strong>Pessoas:</strong> ${totalPax}</div>
    <div><strong>Público-alvo:</strong> ${escapeHtml(publicoAlvoLabel(trip.validation_target_id || trip.publico_alvo))}</div>
    <div><strong>Setor atual:</strong> ${escapeHtml(validationSectors.find((s) => s.id === trip.validation_sector_id)?.name || SETOR_PEDAGOGICO_LABELS[trip.setor_pedagogico_atual] || '-')}</div>
    ${trip.doc_parecer_por ? `<div class="col-span-2"><strong>Última análise por:</strong> ${escapeHtml(validatorFullName(trip.doc_parecer_por))}${trip.doc_parecer_em ? ' em ' + new Date(trip.doc_parecer_em).toLocaleDateString('pt-BR') : ''}</div>` : ''}
  `;
  const preview = document.getElementById('validacaoDocPreview');
  // P9: link para abrir em nova aba (a pré-visualização embutida falha sem login Google).
  const docLink = document.getElementById('validacaoDocLink');
  if (docLink) {
    const docUrlSegura = urlSegura(trip.doc_drive_url);
    docLink.classList.toggle('hidden', !docUrlSegura);
    docLink.href = docUrlSegura ? docUrlSegura.replace(/\/preview(\?.*)?$/, '/view') : '#';
  }
  if (urlDriveSegura(trip.doc_drive_url)) {
    preview.innerHTML = `<iframe referrerpolicy="no-referrer" src="${escapeHtml(urlDriveSegura(trip.doc_drive_url).replace(/\/view(\?.*)?$/, '/preview'))}" style="width:100%;height:62vh;min-height:520px;border:0"></iframe>`;
  } else if (trip.doc_filename) {
    preview.innerHTML = `<div class="p-4 text-sm text-slate-500">📄 ${trip.doc_filename}<br/><span class="text-xs">Google Drive não configurado ainda - documento registrado só localmente, sem pré-visualização.</span></div>`;
  } else {
    preview.innerHTML = '<div class="p-4 text-sm text-slate-500">Nenhum documento enviado ainda.</div>';
  }
  document.getElementById('parecerSelect').value = 'aceito';
  document.getElementById('parecerComentario').value = '';
  const motivoEnc = document.getElementById('encaminharMotivo'); if (motivoEnc) motivoEnc.value = '';
  const dicaPar = document.getElementById('dicaParecer'); if (dicaPar) dicaPar.innerHTML = dicaHtml('parecer_aceite');
  // P7: retrato da proposta no momento da abertura (o parecer só grava se nada mudou).
  validacaoSnapshot = { doc_status: trip.doc_status || null, doc_uploaded_at: trip.doc_uploaded_at || null };
  const encaminhar = document.getElementById('encaminharSetor');
  if (validationSectors.length) {
    encaminhar.innerHTML = validationSectors.filter((s) => s.active !== false).map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
    encaminhar.value = trip.validation_sector_id || validationSectors[0]?.id || '';
  } else encaminhar.value = trip.setor_pedagogico_atual || 'administracao';
  const parecerFinal = ['aceito', 'rejeitado'].includes(trip.doc_status);
  const somenteConsulta = somenteLeituraForcada || parecerFinal || (currentUser?.role === 'admin') || (currentUser?.role === 'operacional' && !canEditScreen('validacoes'));
  // P6: sem documento (ou fora de "em análise") só é possível pedir correções.
  const semDocumento = !trip.doc_drive_url && !trip.doc_filename;
  const bloqueiaAceite = !somenteConsulta && (semDocumento || trip.doc_status !== 'em_analise');
  const optAceito = document.querySelector('#parecerSelect option[value="aceito"]');
  if (optAceito) optAceito.disabled = bloqueiaAceite;
  if (bloqueiaAceite) document.getElementById('parecerSelect').value = 'correcoes';
  const aviso = document.getElementById('parecerAviso');
  if (aviso) {
    const msg = parecerFinal ? `Parecer já registrado (${DOC_STATUS_LABELS[trip.doc_status] || trip.doc_status}) — somente consulta.`
      : bloqueiaAceite ? (semDocumento ? 'Sem documento enviado — só é possível pedir correções.' : 'A proposta não está em análise — só é possível pedir correções.') : '';
    aviso.textContent = msg;
    aviso.className = msg ? 'mb-2 rounded-lg border bg-slate-50 px-3 py-2 text-xs text-slate-600' : 'hidden';
  }
  document.getElementById('parecerSelect').disabled = somenteConsulta;
  document.getElementById('parecerComentario').disabled = somenteConsulta;
  document.getElementById('encaminharSetor').disabled = somenteConsulta;
  const motivoEncEl = document.getElementById('encaminharMotivo'); if (motivoEncEl) motivoEncEl.disabled = somenteConsulta;
  document.getElementById('btnSalvarParecer').hidden = somenteConsulta;
  document.getElementById('btnEncaminharValidacao').hidden = somenteConsulta;
  document.getElementById('validacaoModal').classList.remove('hidden');
}
function closeValidacaoModal() {
  document.getElementById('validacaoModal').classList.add('hidden'); validacaoTargetId = null;
  const voltar = validacaoReturnScreen; validacaoReturnScreen = null;
  if (voltar) showScreen(voltar);
}

async function confirmParecer() { return comBotaoEnviando('#btnSalvarParecer', confirmParecerInterno); }
async function confirmParecerInterno() {
  if (currentUser?.role === 'operacional' && !canEditScreen('validacoes')) { toast('⚠️ Seu perfil permite apenas consultar validações.', true); return; }
  const id = validacaoTargetId;
  if (!id) return;
  const trip = agenda.find((a) => a.id === id);
  if (!trip) return;
  const parecer = document.getElementById('parecerSelect').value; // 'aceito' | 'correcoes' | 'rejeitado'
  const comentario = document.getElementById('parecerComentario').value.trim();
  if (parecer !== 'aceito' && !comentario) {
    toast('⚠️ Informe o comentário explicando a correção/rejeição.', true); return;
  }
  if (parecer === 'aceito' && ((!trip.doc_drive_url && !trip.doc_filename) || trip.doc_status !== 'em_analise')) {
    toast('⚠️ Só é possível aceitar uma proposta enviada e em análise.', true); return;
  }

  const agora = new Date().toISOString();
  const docPatch = {
    doc_status: parecer,
    doc_parecer_comentario: comentario || null,
    doc_parecer_por: currentUser.id,
    doc_parecer_em: agora,
    ...(parecer === 'aceito' ? { pedagogy_approved_by: currentUser.id, pedagogy_approved_at: agora } : {}),
  };

  // P7: grava só se a proposta continua como estava ao abrir (sem novo envio nem outro parecer).
  const snap = validacaoSnapshot || { doc_status: trip.doc_status || null, doc_uploaded_at: trip.doc_uploaded_at || null };
  if (sb) {
    let q = sb.from('excursions').update(docPatch).eq('id', id);
    q = snap.doc_status ? q.eq('doc_status', snap.doc_status) : q.is('doc_status', null);
    q = snap.doc_uploaded_at ? q.eq('doc_uploaded_at', snap.doc_uploaded_at) : q.is('doc_uploaded_at', null);
    const { data, error } = await q.select('id');
    if (error) { toast('❌ Erro ao salvar: ' + error.message, true); return; }
    if (!data || !data.length) {
      toast('⚠️ A escola enviou nova versão ou outro validador registrou parecer enquanto esta janela estava aberta. Recarregue antes de salvar.', true);
      await loadAgenda(); renderValidacoesPedagogia(); return;
    }
  } else {
    if (!await updateExcursion(id, docPatch)) return;
  }
  // E9: o parecer da 1ª ocorrência vale para a série (exceto datas canceladas/reprovadas).
  await replicarNaSerie(trip, docPatch);

  await logDocHistory(id, parecer, trip.validation_sector_id || trip.setor_pedagogico_atual, trip.validation_sector_id || trip.setor_pedagogico_atual, comentario || null);
  // P3: avisa a unidade sobre o parecer.
  const quando = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const resumo = `${originName(trip)} → ${trip.destination || '-'} (${quando})`;
  const avisos = {
    aceito: ['Proposta pedagógica aceita', `A proposta da solicitação ${resumo} foi aceita pela Pedagogia. Aguarde a decisão administrativa.`],
    correcoes: ['Correções na proposta pedagógica', `A Pedagogia pediu correções na proposta da solicitação ${resumo}: ${comentario}`],
    rejeitado: ['Proposta pedagógica rejeitada', `A proposta da solicitação ${resumo} foi rejeitada: ${comentario}. Envie uma nova proposta para continuar.`],
  };
  notifyRequester(trip, ...avisos[parecer]).catch(() => {});
  await loadAgenda();
  renderValidacoesPedagogia();
  renderDashboard();
  if (currentUser?.role === 'pedagogia') renderPendencias();
  toast(parecer === 'aceito' ? '✅ Proposta pedagógica aceita!' : parecer === 'rejeitado' ? '🚫 Proposta pedagógica rejeitada. A unidade poderá enviar nova proposta.' : '✏️ Correções solicitadas à unidade.');
  closeValidacaoModal();
}

async function confirmEncaminhar() { return comBotaoEnviando('#btnEncaminharValidacao', confirmEncaminharInterno); }
async function confirmEncaminharInterno() {
  if (currentUser?.role === 'operacional' && !canEditScreen('validacoes')) { toast('⚠️ Seu perfil permite apenas consultar validações.', true); return; }
  const id = validacaoTargetId;
  if (!id) return;
  const trip = agenda.find((a) => a.id === id);
  if (!trip) return;
  const destino = document.getElementById('encaminharSetor').value;
  const motivo = (document.getElementById('encaminharMotivo')?.value || '').trim();
  const setorAtual = validationSectors.length ? trip.validation_sector_id : trip.setor_pedagogico_atual;
  if (destino === setorAtual) { toast('⚠️ Esse já é o setor atual.', true); return; }
  if (!motivo) { toast('⚠️ Informe o motivo do encaminhamento.', true); return; }
  const patch = validationSectors.length ? { validation_sector_id: destino } : { setor_pedagogico_atual: destino };
  const ok = await updateExcursion(id, patch);
  if (!ok) return;
  await replicarNaSerie(trip, patch);
  await logDocHistory(id, 'encaminhado', setorAtual || null, destino, motivo);
  const nomeDestino = validationSectors.find((s) => s.id === destino)?.name || SETOR_PEDAGOGICO_LABELS[destino] || destino;
  if (validationSectors.length) notifyValidadoresSetor({ ...trip, validation_sector_id: destino }, 'Solicitação encaminhada ao seu setor', `${originName(trip)} → ${trip.destination || '-'} (${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'}). Motivo: ${motivo}`, destino).catch(() => {});
  await loadAgenda();
  renderValidacoesPedagogia();
  if (currentUser?.role === 'pedagogia') renderPendencias();
  toast('↪️ Encaminhado para ' + nomeDestino + '.');
  closeValidacaoModal();
}

// ============ ACESSO EXTERNO PARA PASSAGEIROS ============
function viagemExigeListaCompleta(trip) {
  return cidadeEhForaDeNovaLima(trip?.city) || cidadeEhForaDeNovaLima(originCity(trip));
}
function passageiroPortalUrl(token) {
  return `${window.location.origin}${window.location.pathname.replace(/[^/]+$/, '')}passageiros.html?token=${encodeURIComponent(token)}`;
}
function gerarTokenAcessoPassageiros() {
  if (window.crypto?.randomUUID) return crypto.randomUUID();
  if (window.crypto?.getRandomValues) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('Este navegador não oferece geração segura de link. Use um navegador atualizado.');
}
async function prepararLinkPassageiros(id) {
  if (!ehAgendaAdmin()) return;
  const trip = agenda.find((a) => a.id === id);
  if (!trip) return;
  if (!viagemValidadaCompletamente(trip)) { toast('⚠️ O link só pode ser liberado depois da aprovação e atribuição do motorista.', true); return; }
  if (!trip.requester_email) { toast('⚠️ Esta solicitação não possui e-mail da entidade externa/origem. Cadastre o e-mail na solicitação.', true); return; }
  let token = trip.passenger_access_token;
  if (!token) token = gerarTokenAcessoPassageiros();
  const patch = {
    passenger_access_token: token,
    passenger_access_status: 'aberto',
    passenger_access_submitted_at: null,
    passenger_access_expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  };
  if (sb) {
    const { error } = await sb.from('excursions').update(patch).eq('id', id);
    if (error) { toast('❌ Erro ao liberar cadastro externo: ' + error.message, true); return; }
  } else { Object.assign(trip, patch); saveDemoData(); }
  await loadAgenda();
  const url = passageiroPortalUrl(token);
  const assunto = `Cadastro de passageiros - ${trip.destination} - ${new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR')}`;
  const dataAprov = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const corpo = `${saudacaoEmailBrasilia()}\n\nSua solicitação de transporte foi aprovada.\n\nDestino: ${trip.destination || '-'}\nData: ${dataAprov}\nSaída: ${hhmm(trip.departure_time)}h - Retorno: ${hhmm(trip.return_time)}h\n\nPreencha o cadastro de passageiros pelo link abaixo (nome completo, tipo e número do documento):\n${url}\n\nQuantidade máxima: conforme a capacidade dos veículos atribuídos. Não é obrigatório preencher toda a capacidade.\n\nBora Lá - Excursões / Semed Nova Lima`;
  const pa = (t) => `<p style="margin:0 0 12px">${t}</p>`;
  const htmlAprov = emailPadraoHtml('Solicitação aprovada',
    pa('Sua solicitação de transporte foi aprovada.')
    + pa(`<strong>Destino:</strong> ${escapeHtml(trip.destination || '-')}<br><strong>Data:</strong> ${escapeHtml(dataAprov)}<br><strong>Saída:</strong> ${escapeHtml(hhmm(trip.departure_time))}h - <strong>Retorno:</strong> ${escapeHtml(hhmm(trip.return_time))}h`)
    + pa(`Preencha o cadastro de passageiros pelo link abaixo (nome completo, tipo e número do documento):<br><a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`)
    + pa('Quantidade máxima: conforme a capacidade dos veículos atribuídos. Não é obrigatório preencher toda a capacidade.'));
  const enviado = await tentarEnviarEmailAutomatico(trip.requester_email, assunto, corpo, '', htmlAprov);
  registrarEmailUnidade(trip.school_id, assunto, corpo, trip.requester_email, enviado);
  if (enviado) {
    await updateExcursion(id, { passenger_access_notified_at: new Date().toISOString() });
    await loadAgenda();
    toast('✉️ Link de cadastro enviado por e-mail.'); 
  } else {
    window.location.href = `mailto:${encodeURIComponent(trip.requester_email)}?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo)}`;
    toast('✉️ Não foi possível enviar automaticamente; foi aberto um rascunho de e-mail.');
  }
}
async function reabrirCadastroPassageiros(id) {
  if (!ehAgendaAdmin()) return;
  const trip = agenda.find((a) => a.id === id);
  if (!trip?.passenger_access_token) return;
  const patch = { passenger_access_status: 'aberto', passenger_access_submitted_at: null };
  const ok = await updateExcursion(id, patch);
  if (ok) { await loadAgenda(); renderAgenda(); toast('🔓 Cadastro de passageiros reaberto.'); }
}

// ============ LISTAGEM DE PASSAGEIROS (nome + CI/CNH/CPF, pra ATF) ============
async function openPassengerModal(id) {
  passengerModalExcursionId = id;
  passengerModalReviewMode = currentUser?.role === 'admin' && (() => { const t = agenda.find(a => a.id === id); return t && (t.solicitation_type === 'agendamento' || !t.school_id) && t.passenger_access_status === 'enviado'; })();
  const trip = agenda.find((a) => a.id === id);
  if (sb) {
    const { data } = await sb.from('excursion_passengers').select('*').eq('excursion_id', id).order('created_at');
    passengerRows = (data || []).map((p) => ({ nome: p.nome, documento: p.documento || '', tipo_documento: p.tipo_documento || 'cpf' }));
  } else {
    passengerRows = ((trip && trip.passengers) || []).map((p) => ({ ...p }));
  }
  if (passengerRows.length === 0) passengerRows.push({ nome: '', documento: '', tipo_documento: 'cpf' });
  renderPassengerRows();
  const footer = document.getElementById('passengerModalFooter');
  if (footer) {
    footer.innerHTML = passengerModalReviewMode
      ? `<button onclick="closePassengerModal()" class="px-4 py-2 bg-slate-100 rounded-lg text-sm">Fechar</button>
         <button onclick="rejeitarPassengerPortal()" class="px-4 py-2 bg-red-600 text-white rounded-lg text-sm">🚫 Devolver para correção</button>
         <button onclick="aprovarPassengerPortal()" class="px-4 py-2 bg-emerald-600 text-white rounded-lg text-sm">✅ Aprovar e enviar</button>`
      : `<button onclick="closePassengerModal()" class="px-4 py-2 bg-slate-100 rounded-lg text-sm">Cancelar</button>
         <button onclick="confirmSavePassengers()" class="px-4 py-2 bg-emerald-600 text-white rounded-lg text-sm">Salvar</button>`;
  }
  document.getElementById('passengerModal').classList.remove('hidden');
}
function closePassengerModal() { document.getElementById('passengerModal').classList.add('hidden'); passengerModalExcursionId = null; passengerModalReviewMode = false; }
async function aprovarPassengerPortal() {
  if (!passengerModalExcursionId || !passengerModalReviewMode) return;
  const id = passengerModalExcursionId, trip = agenda.find(a => a.id === id);
  const rows = passengerRows.filter(p => p.nome && p.nome.trim()).map(p => ({ ...p, driver_id: p.driver_id || (trip.driver_ids || [])[0] || null }));
  const capacidade = totalCapacity(trip.driver_ids || []);
  if (!rows.length) { toast('⚠️ A lista está vazia.', true); return; }
  if (rows.length > capacidade) { toast(`⚠️ A lista ultrapassa a capacidade total (${capacidade}).`, true); return; }
  if (precisaListagemComNomesDocumentos(trip) && rows.some(p => !p.nome.trim() || !p.documento.trim() || !p.tipo_documento)) { toast('⚠️ Nome, tipo e documento são obrigatórios.', true); return; }
  if (!await savePassengersForExcursion(id, rows)) return;
  const ok = await updateExcursion(id, { listagem_status:'aceita', passenger_access_status:'bloqueado', listagem_parecer_por:currentUser.id, listagem_parecer_em:new Date().toISOString(), listagem_parecer_comentario:null });
  if (!ok) return;
  await notifyRequester(trip, 'Listagem aprovada', 'A listagem de passageiros foi aprovada e será encaminhada à cooperativa.');
  closePassengerModal(); await loadAgenda(); await loadNotifications(); renderAgenda();
  toast('✅ Listagem aprovada. Confira a prévia antes de enviar à cooperativa.');
  await openCooperativaEmailModal(id, 'atf');
}
async function rejeitarPassengerPortal() {
  if (!passengerModalExcursionId || !passengerModalReviewMode) return;
  const id = passengerModalExcursionId, trip = agenda.find(a => a.id === id);
  const motivo = (window.prompt('Informe o motivo da devolução para correção:') || '').trim();
  if (!motivo) return;
  const ok = await updateExcursion(id, { listagem_status:'rejeitada', passenger_access_status:'aberto', listagem_parecer_por:currentUser.id, listagem_parecer_em:new Date().toISOString(), listagem_parecer_comentario:motivo });
  if (!ok) return;
  await notifyRequester({ ...trip, listagem_parecer_comentario:motivo }, 'Listagem devolvida para correção', 'A listagem de passageiros foi devolvida para correção. Motivo: ' + motivo);
  if (trip.requester_email) await notifyRequesterEmail({ ...trip, listagem_parecer_comentario:motivo }, 'Bora Lá - correção da listagem de passageiros', buildRequesterRejectedEmail({ ...trip, listagem_parecer_comentario:motivo }), buildRequesterRejectedEmailHtml({ ...trip, listagem_parecer_comentario:motivo }));
  closePassengerModal(); await loadAgenda(); await loadNotifications(); renderAgenda(); toast('🚫 Listagem devolvida para correção.');
}
function renderPassengerRows() {
  document.getElementById('passengerRows').innerHTML = passengerRows.map((p, i) => `
    <div class="flex gap-2 items-center">
      <span class="text-xs text-slate-400 w-5 text-right">${i + 1}.</span>
      <input type="text" value="${escapeHtml(p.nome)}" placeholder="Nome do passageiro" oninput="updatePassengerField(${i}, 'nome', this.value)" class="flex-1 px-2 py-1.5 border rounded text-sm" />
      <select onchange="updatePassengerField(${i}, 'tipo_documento', this.value)" class="w-40 px-2 py-1.5 border rounded text-sm"><option value="cpf" ${(p.tipo_documento||'cpf')==='cpf'?'selected':''}>CPF</option><option value="rg" ${(p.tipo_documento||'')==='rg'?'selected':''}>RG</option><option value="certidao_nascimento" ${(p.tipo_documento||'')==='certidao_nascimento'?'selected':''}>Certidão de nascimento</option></select><input type="text" value="${escapeHtml(p.documento || '')}" placeholder="Número do documento" oninput="updatePassengerField(${i}, 'documento', this.value)" class="w-40 px-2 py-1.5 border rounded text-sm" />
      <button onclick="removePassengerRow(${i})" class="text-slate-400 hover:text-red-600 text-sm px-1">✕</button>
    </div>`).join('');
}
function addPassengerRow() { passengerRows.push({ nome: '', documento: '', tipo_documento: 'cpf' }); renderPassengerRows(); }
function removePassengerRow(i) { passengerRows.splice(i, 1); renderPassengerRows(); }
function updatePassengerField(i, field, value) { if (passengerRows[i]) passengerRows[i][field] = value; }
// Salva (substitui) toda a listagem de passageiros de uma viagem - usado tanto pela
// listagem simples antiga (driver_id sempre null) quanto pela listagem por veículo nova
// (driver_id = motorista/veículo dono daquela linha).
async function savePassengersForExcursion(id, rows) {
  if (sb) {
    const { error: delErr } = await sb.from('excursion_passengers').delete().eq('excursion_id', id);
    if (delErr) { toast('❌ Erro ao salvar listagem: ' + delErr.message, true); return false; }
    if (rows.length) {
      const { error: insErr } = await sb.from('excursion_passengers')
        .insert(rows.map((p) => ({ excursion_id: id, nome: p.nome.trim(), tipo_documento: p.tipo_documento || 'cpf', documento: (p.documento || '').trim() || null, driver_id: p.driver_id || null })));
      if (insErr) { toast('❌ Erro ao salvar listagem: ' + insErr.message, true); return false; }
    }
  } else {
    const trip = agenda.find((a) => a.id === id);
    if (trip) { trip.passengers = rows.map((p) => ({ nome: p.nome.trim(), tipo_documento: p.tipo_documento || 'cpf', documento: (p.documento || '').trim(), driver_id: p.driver_id || null })); saveDemoData(); }
  }
  return true;
}
async function confirmSavePassengers() {
  const rows = passengerRows.filter((p) => p.nome && p.nome.trim()).map((p) => ({ ...p, driver_id: null }));
  const ok = await savePassengersForExcursion(passengerModalExcursionId, rows);
  if (!ok) return;
  closePassengerModal();
  toast('✅ Listagem de passageiros salva!');
}
async function getExcursionPassengers(id) {
  if (sb) {
    const { data } = await sb.from('excursion_passengers').select('*').eq('excursion_id', id).order('created_at');
    return (data || []).map((p) => ({ nome: p.nome, documento: p.documento || '', tipo_documento: p.tipo_documento || 'cpf' }));
  }
  const trip = agenda.find((a) => a.id === id);
  return ((trip && trip.passengers) || []).map((p) => ({ ...p }));
}
// Mesma consulta acima, mas agrupada por driver_id (veículo) - usada pela listagem por
// veículo (novo fluxo) e pelo e-mail automático pra cooperativa.
async function getExcursionPassengersGrouped(id) {
  let rows;
  if (sb) {
    const { data } = await sb.from('excursion_passengers').select('*').eq('excursion_id', id).order('created_at');
    rows = (data || []).map((p) => ({ nome: p.nome, tipo_documento: p.tipo_documento || 'cpf', documento: p.documento || '', driver_id: p.driver_id || null }));
  } else {
    const trip = agenda.find((a) => a.id === id);
    rows = ((trip && trip.passengers) || []).map((p) => ({ ...p }));
  }
  const grouped = {};
  rows.forEach((p) => {
    const key = p.driver_id || '_sem_veiculo';
    (grouped[key] = grouped[key] || []).push(p);
  });
  return grouped;
}
// No modo Supabase de verdade os alunos PCD não vêm junto do select de excursions
// (ficam na tabela à parte excursion_pcd_students) - busca sob demanda, só quando
// precisa montar o e-mail (no modo demo já vem junto em trip.pcd_students).
async function getExcursionPcdStudents(id) {
  if (sb) {
    const { data } = await sb.from('excursion_pcd_students').select('*').eq('excursion_id', id).order('created_at');
    return (data || []).map((p) => ({ nome_aluno: p.nome_aluno, documento_aluno: p.documento_aluno || '', cadeirante: !!p.cadeirante, nome_apoio: p.nome_apoio || '', documento_apoio: p.documento_apoio || '' }));
  }
  const trip = agenda.find((a) => a.id === id);
  return ((trip && trip.pcd_students) || []).map((p) => ({ ...p }));
}

// ============ LISTAGEM DE PASSAGEIROS POR VEÍCULO (viagens que precisam de cooperativa) ============
// Quando a viagem é pra fora de Nova Lima (ou tem aluno PCD) e já tem motorista(s)/veículo(s)
// atribuído(s), a escola preenche UMA listagem POR VEÍCULO (limitada à capacidade daquele
// veículo - não precisa usar a capacidade toda). Ao enviar, a listagem vai pro Google Drive
// (1 PDF ou Excel por veículo) e o gestor é notificado pra conferir: aceita -> segue automaticamente
// (ou manualmente, se o e-mail automático não estiver configurado) pra cooperativa
// correspondente; rejeita -> escola é notificada e reenvia. Não há prazo/deadline nesse
// fluxo - a conferência acontece quando o gestor tiver disponibilidade.
let listagemVeiculoTargetId = null;
let listagemRowsByDriver = {}; // { [driverId]: [{ nome, tipo_documento, documento }, ...] }
let listagemMetodoByDriver = {}; // manual | pdf
let listagemUploadsByDriver = {}; // File pendente por veículo
let listagemFilesByDriver = {}; // último arquivo salvo no Drive por veículo
let listagemPasteText = '';

async function openListagemVeiculoModal(id) {
  listagemVeiculoTargetId = id;
  const trip = agenda.find((a) => a.id === id);
  if (!trip) return;
  const driverIds = trip.driver_ids || [];
  const grouped = await getExcursionPassengersGrouped(id);
  const status = trip.listagem_status || 'nao_enviada';
  const editable = currentUser.role === 'escola' && (status === 'nao_enviada' || status === 'rejeitada');

  listagemRowsByDriver = {};
  listagemMetodoByDriver = {};
  listagemUploadsByDriver = {};
  listagemFilesByDriver = {};
  listagemPasteText = '';
  const arquivos = await listagemFilesForTrip(id);
  arquivos.forEach((file) => { if (file.driver_id) listagemFilesByDriver[file.driver_id] = file; });
  driverIds.forEach((did) => {
    const existentes = (grouped[did] || []).map((p) => ({ nome: p.nome, tipo_documento: p.tipo_documento || 'cpf', documento: p.documento || '' }));
    listagemRowsByDriver[did] = existentes.length ? existentes : (editable ? [{ nome: '', documento: '', tipo_documento: 'cpf' }] : []);
    listagemMetodoByDriver[did] = 'manual';
  });

  renderListagemVeiculoModal();
  const aviso = document.getElementById('listagemAviso');
  if (aviso) { const t = dicaTexto('listagem_aviso'); aviso.innerHTML = t ? `<b>Atenção:</b> ${escapeHtml(t)}` : ''; aviso.classList.toggle('hidden', !t); }
  document.getElementById('listagemVeiculoModal').classList.remove('hidden');
}
function closeListagemVeiculoModal() {
  document.getElementById('listagemVeiculoModal').classList.add('hidden');
  listagemVeiculoTargetId = null;
  listagemRejeitarDriverId = null;
  listagemRowsByDriver = {};
  listagemMetodoByDriver = {};
  listagemUploadsByDriver = {};
  listagemFilesByDriver = {};
  listagemPasteText = '';
  listagemAdminEditando = new Set();
}

// ===== Listagem / ATF por veículo (excursions.listagem_veiculos — migration_039) =====
// Cada motorista/veículo da viagem tem: status da listagem, conferência, envio à
// cooperativa e resposta da ATF. Os campos antigos da viagem continuam como resumo.
let listagemRejeitarDriverId = null;
function lvMapa(trip) { const m = trip?.listagem_veiculos; return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; }
function lvTemControle(trip) { return Object.keys(lvMapa(trip)).length > 0; }
function lvStatus(trip, did) { return lvMapa(trip)[did]?.status || trip?.listagem_status || 'nao_enviada'; }
function lvEnvio(trip, did) { const e = lvMapa(trip)[did]; return e ? (e.coop_enviado_em || null) : (trip?.atf_cooperativa_enviado_em || null); }
function lvAtf(trip, did) {
  if (trip?.atf_status === 'emitida') return 'aceita';
  const e = lvMapa(trip)[did];
  return e ? (e.atf || null) : (trip?.atf_cooperativa_response === 'rejeitada' ? 'rejeitada' : null);
}
function lvAtfData(trip, did) { const e = lvMapa(trip)[did]; return (e && e.atf_em) || trip?.atf_emitida_em || trip?.atf_cooperativa_response_at || null; }
function lvConferida(trip, did) {
  const e = lvMapa(trip)[did];
  if (e) return e.status === 'aceita' ? (e.parecer_em || null) : null;
  return trip?.atf_lista_conferida_em || (trip?.listagem_status === 'aceita' ? trip.listagem_parecer_em : null) || null;
}
function lvEditavelEscola(trip, did) { return ['nao_enviada', 'rejeitada'].includes(lvStatus(trip, did)); }
// Cópia completa do mapa (cria as entradas que faltam a partir dos campos antigos).
function lvGarantir(trip) {
  const mapa = JSON.parse(JSON.stringify(lvMapa(trip)));
  (trip.driver_ids || []).forEach((did) => {
    if (!mapa[did]) mapa[did] = { status: lvStatus(trip, did), parecer_em: lvConferida(trip, did), coop_enviado_em: lvEnvio(trip, did), atf: lvAtf(trip, did) };
  });
  return mapa;
}
function lvResumoStatus(trip, mapa) {
  const st = (trip.driver_ids || []).map((did) => mapa[did]?.status || 'nao_enviada');
  if (st.some((x) => x === 'rejeitada')) return 'rejeitada';
  if (st.length && st.every((x) => x === 'aceita')) return 'aceita';
  return 'enviada';
}
function lvTodasAtf(trip, mapa) { const ids = trip.driver_ids || []; return ids.length > 0 && ids.every((did) => mapa[did]?.atf === 'aceita'); }
function lvPlaca(did) { return driverVehicle(did)?.plate || driverName(did) || 'veículo'; }
function lvCoopNome(did) { return cooperativaById(driverCooperativaId(did))?.name || 'Cooperativa'; }

function painelVeiculoListagemHtml(trip, did) {
  const st = lvStatus(trip, did);
  const e = lvMapa(trip)[did] || {};
  const dt = (v) => v ? new Date(v).toLocaleDateString('pt-BR') : '';
  const precisaAtf = precisaListagemComNomesDocumentos(trip);
  const admin = ehAgendaAdmin();
  let html = '';
  if (st === 'aceita') html += `<div class="font-bold text-emerald-700">✅ Aceita${lvConferida(trip, did) ? ' ' + dt(lvConferida(trip, did)) : ''}</div>`;
  else if (st === 'rejeitada') html += `<div class="font-bold text-red-700">🚫 Recusada${e.motivo ? ': ' + escapeHtml(e.motivo) : ''}</div>`;
  else if (st === 'enviada') html += '<div class="font-bold text-amber-700">Aguardando conferência</div>';
  if (st === 'aceita' && precisaAtf && admin) {
    const env = lvEnvio(trip, did), atf = lvAtf(trip, did), coop = escapeHtml(lvCoopNome(did));
    const origem = e.atf_origem && e.atf_origem !== 'cooperativa'
      ? `registrada pelo admin · ${{ telefone: 'telefone', email: 'e-mail', outro: 'outro' }[e.atf_origem] || e.atf_origem}${e.atf_obs ? ' · ' + escapeHtml(e.atf_obs) : ''}`
      : 'registrada pela cooperativa';
    const resposta = atf === 'aceita' ? `ATF ✅ ${dt(lvAtfData(trip, did))} <span class="text-slate-400">(${origem})</span>`
      : atf === 'rejeitada' ? `<span class="text-red-700">ATF ❌ Recusada ${dt(e.atf_em || trip.atf_cooperativa_response_at)}</span>` : 'aguardando';
    html += `<div class="mt-1 text-slate-500">✉️ ${env ? `Enviada à ${coop} em ${dt(env)}` : `Ainda não enviada à ${coop}`} · Resposta: ${resposta}</div>`;
    if (admin && atf !== 'aceita') {
      html += `<div class="mt-2 flex flex-wrap justify-end gap-2"><button onclick="enviarCoopVeiculo('${did}')" class="rounded-lg border border-blue-300 px-3 py-1.5 text-xs font-bold text-blue-700">✉️ ${env ? 'Reenviar' : 'Enviar'} à cooperativa</button><button onclick="document.getElementById('atfManual-${did}').classList.toggle('hidden')" class="rounded-lg border border-emerald-600 px-3 py-1.5 text-xs font-bold text-emerald-700">📝 Registrar ATF emitida (manual)</button></div>
        <div id="atfManual-${did}" class="hidden mt-3 space-y-2 rounded-lg border-t bg-slate-50 p-3">
          <div class="font-bold">Registrar ATF emitida — ${coop}</div>
          <div class="flex gap-4"><label><input type="radio" name="atfOrigem-${did}" value="telefone" checked> Telefone</label><label><input type="radio" name="atfOrigem-${did}" value="email"> E-mail</label><label><input type="radio" name="atfOrigem-${did}" value="outro"> Outro</label></div>
          <input id="atfObs-${did}" class="w-full rounded border px-2 py-1" placeholder="Observação (opcional): ex. contato com Fulano, nº ATF">
          <div class="flex justify-end gap-2"><button onclick="document.getElementById('atfManual-${did}').classList.add('hidden')" class="rounded border px-3 py-1">Cancelar</button><button onclick="registrarAtfManual('${did}')" class="rounded bg-emerald-600 px-3 py-1 font-bold text-white">Confirmar registro</button></div>
        </div>`;
    }
  }
  // Escola: listagem enviada é só consulta; antes da ATF e dentro do prazo, pode pedir correção ao Admin.
  if (currentUser?.role === 'escola' && ['enviada', 'aceita'].includes(st)) {
    const atfEmitida = lvAtf(trip, did) === 'aceita';
    if (atfEmitida) html += '<div class="mt-2 text-slate-500">🔒 ATF emitida — não é possível editar nem incluir passageiros.</div>';
    else if (e.correcao_pedida_em) html += `<div class="mt-2 flex flex-wrap items-center justify-between gap-2"><span class="text-slate-500">🔒 Listagem enviada — somente consulta.</span><span class="rounded-full bg-orange-100 px-2 py-1 font-semibold text-orange-700">Correção solicitada em ${new Date(e.correcao_pedida_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · aguardando o Admin</span></div>`;
    else if (!prazoListagemExpirado(trip)) html += `<div class="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2"><span class="text-slate-500">🔒 Listagem enviada — somente consulta.</span><button onclick="pedirCorrecaoListagem('${did}')" class="rounded-lg border border-orange-300 bg-white px-3 py-1.5 font-semibold text-orange-700">✏️ Pedir correção ao Admin</button></div>`;
    else html += '<div class="mt-2 text-slate-500">🔒 Listagem enviada — prazo encerrado. Fale com o Admin.</div>';
    if (e.correcao_recusada_em && !e.correcao_pedida_em) html += `<div class="mt-1 text-red-700">Pedido de correção recusado: ${escapeHtml(e.correcao_recusa_motivo || '')}</div>`;
  }
  if (admin && e.correcao_pedida_em) {
    html += `<div class="mt-2 rounded-lg border border-orange-200 bg-orange-50 p-2"><b class="text-orange-800">Correção pedida pela unidade:</b> ${escapeHtml(e.correcao_motivo || '')}<div class="mt-2 flex justify-end gap-2"><button onclick="closeListagemVeiculoModal();liberarCorrecaoListagem('${trip.id}','${did}')" class="rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-bold text-white">Liberar para correção</button><button onclick="closeListagemVeiculoModal();recusarPedidoCorrecaoListagem('${trip.id}','${did}')" class="rounded-lg border px-3 py-1.5 text-xs">Recusar pedido</button></div></div>`;
  }
  if (admin && st === 'enviada') {
    html += `<div class="mt-2 flex flex-wrap justify-end gap-2"><button onclick="aceitarListagemVeiculo('${did}')" class="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white">✅ Aceitar este veículo</button><button onclick="abrirRecusaListagemVeiculo('${did}')" class="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white">Recusar este veículo</button></div>`;
  }
  return html ? `<div class="mt-3 border-t pt-3 text-xs">${html}</div>` : '';
}

async function aceitarListagemVeiculo(did) {
  const id = listagemVeiculoTargetId;
  const trip = agenda.find((a) => a.id === id);
  if (!id || !trip || !ehAgendaAdmin()) return;
  const agora = new Date().toISOString();
  const mapa = lvGarantir(trip);
  mapa[did] = { ...mapa[did], status: 'aceita', parecer_em: agora, parecer_por: currentUser.id, motivo: null };
  const resumo = lvResumoStatus(trip, mapa);
  const patch = { listagem_veiculos: mapa, listagem_status: resumo };
  if (resumo === 'aceita') {
    const precisa = precisaListagemComNomesDocumentos(trip);
    Object.assign(patch, {
      listagem_parecer_por: currentUser.id, listagem_parecer_em: agora, listagem_parecer_comentario: null,
      atf_lista_conferida_em: precisa ? agora : trip.atf_lista_conferida_em || null,
      atf_lista_conferida_por: precisa ? currentUser.id : trip.atf_lista_conferida_por || null,
    });
  } else if (resumo === 'enviada') patch.listagem_parecer_comentario = null;
  if (!await updateExcursion(id, patch)) return;
  await logDocHistory(id, 'aceito', null, null, `Veículo ${lvPlaca(did)}`, 'listagem');
  await notifyRequester(trip, 'Listagem aprovada', `A listagem do veículo ${lvPlaca(did)} foi aprovada e será encaminhada à cooperativa do veículo.`);
  await loadAgenda(); await loadNotifications();
  renderAgenda();
  toast(`✅ Listagem do veículo ${lvPlaca(did)} aceita. Confira a prévia antes de enviar à cooperativa.`);
  closeListagemVeiculoModal();
  await openCooperativaEmailModal(id, 'atf', did);
}

function abrirRecusaListagemVeiculo(did) {
  listagemRejeitarDriverId = did;
  const box = document.getElementById('listagemRejeitarBox');
  const label = box?.querySelector('label');
  if (label) label.textContent = `Motivo da recusa — veículo ${lvPlaca(did)} (obrigatório)`;
  box?.classList.remove('hidden');
  box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function recusarListagemVeiculo() {
  const id = listagemVeiculoTargetId, did = listagemRejeitarDriverId;
  const trip = agenda.find((a) => a.id === id);
  if (!id || !did || !trip) return;
  const motivo = (document.getElementById('listagemParecerComentario').value || '').trim();
  if (!motivo) { toast('⚠️ Informe o motivo da recusa, pra escola saber o que corrigir.', true); return; }
  const agora = new Date().toISOString();
  const mapa = lvGarantir(trip);
  mapa[did] = { ...mapa[did], status: 'rejeitada', motivo, parecer_em: agora, parecer_por: currentUser.id, coop_enviado_em: null, atf: null, atf_em: null };
  const comentario = (trip.driver_ids || []).filter((d) => mapa[d]?.status === 'rejeitada').map((d) => `${lvPlaca(d)}: ${mapa[d].motivo || '-'}`).join(' | ');
  const ok = await updateExcursion(id, { listagem_veiculos: mapa, listagem_status: 'rejeitada', listagem_parecer_por: currentUser.id, listagem_parecer_em: agora, listagem_parecer_comentario: comentario });
  if (!ok) return;
  await logDocHistory(id, 'rejeitado', null, null, `Veículo ${lvPlaca(did)}: ${motivo}`, 'listagem');
  await notifyRequester({ ...trip, listagem_parecer_comentario: comentario }, 'Listagem devolvida para correção', `A listagem do veículo ${lvPlaca(did)} da viagem para ${trip.destination || '-'} foi devolvida para correção. Motivo: ${motivo}`);
  if (trip.requester_email) await notifyRequesterEmail({ ...trip, listagem_parecer_comentario: comentario }, 'Bora Lá - correção da listagem de passageiros', buildRequesterRejectedEmail({ ...trip, listagem_parecer_comentario: comentario }), buildRequesterRejectedEmailHtml({ ...trip, listagem_parecer_comentario: comentario }));
  await loadAgenda(); await loadNotifications();
  renderAgenda();
  toast(`🚫 Listagem do veículo ${lvPlaca(did)} recusada - a unidade foi notificada para corrigir.`);
  closeListagemVeiculoModal();
}

function enviarCoopVeiculo(did) {
  const id = listagemVeiculoTargetId;
  closeListagemVeiculoModal();
  openCooperativaEmailModal(id, 'atf', did);
}

async function registrarAtfManual(did) {
  const id = listagemVeiculoTargetId;
  const trip = agenda.find((a) => a.id === id);
  if (!id || !trip || !ehAgendaAdmin()) return;
  const origem = document.querySelector(`input[name="atfOrigem-${did}"]:checked`)?.value || 'telefone';
  const obs = (document.getElementById(`atfObs-${did}`)?.value || '').trim();
  const agora = new Date().toISOString();
  const mapa = lvGarantir(trip);
  mapa[did] = { ...mapa[did], atf: 'aceita', atf_em: agora, atf_por: currentUser.id, atf_origem: origem, atf_obs: obs || null };
  const patch = { listagem_veiculos: mapa };
  if (lvTodasAtf(trip, mapa)) Object.assign(patch, {
    atf_status: 'emitida', atf_emitida_em: agora, atf_emitida_por: currentUser.id,
    atf_cooperativa_response: 'aceita', atf_cooperativa_response_at: agora,
    situacao: ['cancelada', 'reprovada'].includes(trip.situacao) ? trip.situacao : 'aprovada',
  });
  if (!await updateExcursion(id, patch)) return;
  await logDocHistory(id, 'aceito', null, null, `ATF ${lvPlaca(did)} registrada manualmente (${origem})${obs ? ': ' + obs : ''}`, 'listagem');
  await loadAgenda(); renderAgenda(); renderPendencias();
  renderListagemVeiculoModal();
  toast(`✅ ATF do veículo ${lvPlaca(did)} registrada.`);
}

// Envio da escola: marca como "enviada" apenas os veículos submetidos.
async function lvSubmeterEscola(id, driverIds) {
  if (!driverIds.length) return true;
  if (sb) {
    const { error } = await sb.rpc('school_submit_listagem_veiculos', { p_excursion_id: id, p_driver_ids: driverIds });
    if (error) { toast('❌ Listagem enviada, mas não foi possível registrar os veículos: ' + error.message, true); return false; }
    return true;
  }
  const trip = agenda.find((a) => a.id === id); if (!trip) return true;
  const mapa = { ...lvMapa(trip) }, agora = new Date().toISOString();
  driverIds.forEach((did) => { mapa[did] = { ...(mapa[did] || {}), status: 'enviada', enviada_em: agora, motivo: null, coop_enviado_em: null, atf: null, atf_em: null }; });
  trip.listagem_veiculos = mapa; saveDemoData();
  return true;
}

function renderListagemVeiculoModal() {
  const id = listagemVeiculoTargetId;
  const trip = agenda.find((a) => a.id === id);
  if (!trip) return;
  const role = currentUser.role;
  const status = trip.listagem_status || 'nao_enviada';
  const editable = role === 'escola' && (status === 'nao_enviada' || status === 'rejeitada');

  document.getElementById('listagemVeiculoInfo').textContent =
    `${trip.destination} - ${new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR')} - ${(trip.driver_ids || []).length} veículo(s)`;

  let statusHtml = `<span style="${LISTAGEM_STATUS_COLORS[status] || ''}" class="px-2 py-1 rounded text-xs font-medium">${LISTAGEM_STATUS_LABELS[status] || status}</span>`;
  if (status === 'rejeitada' && trip.listagem_parecer_comentario) {
    statusHtml += `<div class="text-xs text-red-700 mt-2">🚫 ${escapeHtml(trip.listagem_parecer_comentario)} <span class="text-slate-500">— ${escapeHtml(validatorFullName(trip.listagem_parecer_por))}</span></div>`;
  } else if (status === 'aceita') {
    statusHtml += `<div class="text-xs text-emerald-700 mt-2">✅ Aceita por ${escapeHtml(validatorFullName(trip.listagem_parecer_por))}${trip.listagem_parecer_em ? ' em ' + new Date(trip.listagem_parecer_em).toLocaleDateString('pt-BR') : ''}</div>`;
    if (trip.cooperativa_email_sent_at) statusHtml += `<div class="text-xs text-emerald-700 mt-1">✉️ E-mail para cooperativa enviado em ${new Date(trip.cooperativa_email_sent_at).toLocaleString('pt-BR')} <button onclick="reenviarListagemParaCooperativas('${id}')" class="underline ml-1">Reenviar</button></div>`;
    else if (trip.cooperativa_email_last_error) statusHtml += `<div class="text-xs text-amber-700 mt-1">⚠️ O envio ainda não foi registrado. <button onclick="reenviarListagemParaCooperativas('${id}')" class="underline ml-1">Abrir prévia</button></div>`;
  } else if (status === 'enviada' && trip.listagem_enviada_em) {
    statusHtml += `<div class="text-xs text-slate-500 mt-2">Enviada em ${new Date(trip.listagem_enviada_em).toLocaleDateString('pt-BR')} - aguardando conferência do gestor.</div>`;
  }
  document.getElementById('listagemStatusBox').innerHTML = statusHtml;

  const driverIds = trip.driver_ids || [];
  document.getElementById('listagemVeiculoBlocos').innerHTML = driverIds.map((did) => renderListagemVeiculoBloco(did, (editable && lvEditavelEscola(trip, did)) || listagemAdminEditando.has(did))).join('')
    || '<p class="text-sm text-slate-500">Esta viagem ainda não tem motorista/veículo atribuído.</p>';
  const preview = document.getElementById('listagemArquivoPreview');
  if (preview) { preview.classList.add('hidden'); preview.innerHTML = ''; }

  document.getElementById('listagemRejeitarBox').classList.add('hidden');
  document.getElementById('listagemParecerComentario').value = '';
  listagemRejeitarDriverId = null;

  const footer = document.getElementById('listagemVeiculoFooter');
  let btns = `<button onclick="closeListagemVeiculoModal()" class="px-4 py-2 bg-slate-100 rounded-lg text-sm">Fechar</button>`;
  if (editable) {
    btns += `<button onclick="confirmEnviarListagem()" class="px-4 py-2 bg-emerald-600 text-white rounded-lg text-sm">📤 Enviar listagem</button>`;
  }
  // Admin: aceitar/recusar passa a ser por veículo, dentro de cada bloco.
  footer.innerHTML = btns;

  // Para o Admin, abre automaticamente a primeira planilha enviada na própria tela.
  const primeiroExcel = role === 'admin' && driverIds.find((did) => /\.xlsx$/i.test(String(listagemFilesByDriver[did]?.filename || listagemFilesByDriver[did]?.name || '')));
  if (primeiroExcel) visualizarListagemExcel(primeiroExcel);
}

function renderListagemVeiculoBloco(did, editable) {
  const v = driverVehicle(did);
  const d = drivers.find((x) => x.id === did);
  const capacidade = v ? v.capacity : 0;
  const rows = listagemRowsByDriver[did] || [];
  const metodo = listagemMetodoByDriver[did] || 'manual';
  const arquivo = listagemUploadsByDriver[did] || listagemFilesByDriver[did];
  const preenchidos = rows.filter((p) => p.nome && p.nome.trim()).length;
  const corContagem = capacidade && preenchidos > capacidade ? 'text-red-600' : 'text-slate-500';

  const linhas = editable && metodo === 'manual'
    ? rows.map((p, i) => `
        <div class="flex gap-2 items-center">
          <span class="text-xs text-slate-400 w-5 text-right">${i + 1}.</span>
          <input type="text" value="${escapeHtml(p.nome || '')}" placeholder="Nome completo" oninput="updateListagemField('${did}', ${i}, 'nome', this.value)" class="flex-1 px-2 py-1.5 border rounded text-sm" />
          <select onchange="updateListagemField('${did}', ${i}, 'tipo_documento', this.value)" class="w-36 px-2 py-1.5 border rounded text-sm">
            <option value="cpf" ${p.tipo_documento === 'cpf' ? 'selected' : ''}>CPF</option>
            <option value="rg" ${p.tipo_documento === 'rg' ? 'selected' : ''}>RG</option>
            <option value="certidao_nascimento" ${p.tipo_documento === 'certidao_nascimento' ? 'selected' : ''}>Certidão</option>
          </select>
          <input type="text" value="${escapeHtml(p.documento || '')}" placeholder="Número" oninput="updateListagemField('${did}', ${i}, 'documento', this.value)" class="w-32 px-2 py-1.5 border rounded text-sm" />
          <button onclick="removeListagemRow('${did}', ${i})" class="text-slate-400 hover:text-red-600 text-sm px-1">✕</button>
        </div>`).join('')
    : (rows.filter((p) => p.nome && p.nome.trim()).map((p, i) => `<div class="text-sm text-slate-700">${i + 1}. ${escapeHtml(p.nome)}${p.documento ? ' - ' + escapeHtml(p.documento) : ''}</div>`).join('')
        || '<p class="text-xs text-slate-400">Nenhum passageiro preenchido.</p>');

  const atingiuCapacidade = capacidade > 0 && rows.length >= capacidade;
  const addBtn = editable && metodo === 'manual'
    ? (atingiuCapacidade
        ? `<p class="text-xs text-amber-600 mt-1">⚠️ Capacidade máxima atingida (${capacidade} lugares).</p>`
        : `<button onclick="addListagemRow('${did}')" class="mt-1 px-3 py-1 border rounded-lg text-xs">+ Adicionar linha</button>`)
    : '';

  const adminEdita = listagemAdminEditando.has(did);
  const escolhas = editable && !adminEdita ? `<div class="grid gap-3 md:grid-cols-2 mb-4">
    <section class="rounded-xl border p-3 ${metodo === 'manual' ? 'border-emerald-400 bg-emerald-50' : 'border-slate-200'}"><strong class="text-sm text-emerald-900">Digitar no sistema</strong><p class="mt-1 text-xs text-slate-600">Preencha os passageiros diretamente nesta tela.</p><button onclick="selectListagemMethod('${did}','manual')" class="mt-3 rounded-lg px-3 py-2 text-xs font-bold ${metodo === 'manual' ? 'bg-emerald-600 text-white' : 'border border-emerald-300 text-emerald-800'}">${metodo === 'manual' ? 'Selecionado' : 'Usar digitação'}</button></section>
    <section class="rounded-xl border p-3 ${metodo === 'pdf' ? 'border-violet-400 bg-violet-50' : 'border-slate-200'}"><strong class="text-sm text-violet-900">Modelo Excel + envio de arquivo</strong><p class="mt-1 text-xs text-slate-600">Baixe o modelo com dados da viagem, preencha e envie o próprio Excel ou exporte-o em PDF.</p><div class="mt-3 flex flex-wrap gap-2"><button onclick="selectListagemMethod('${did}','pdf');downloadListagemModelo('${listagemVeiculoTargetId}','${did}')" class="rounded-lg border border-violet-300 bg-white px-3 py-2 text-xs font-bold text-violet-800">⬇ Baixar Excel</button><label class="cursor-pointer rounded-lg bg-violet-600 px-3 py-2 text-xs font-bold text-white">Enviar Excel ou PDF<input type="file" accept="application/pdf,.pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.xlsx" class="hidden" onchange="onListagemPdfSelected('${did}',this)"></label></div><p class="mt-2 text-xs ${arquivo ? 'text-emerald-700' : 'text-slate-500'}">${arquivo ? `📄 ${escapeHtml(arquivo.name || arquivo.filename)}` : 'Nenhum arquivo selecionado.'}</p></section>
  </div>` : '';
  const arquivoInfo = arquivo ? `<div class="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700"><span>Arquivo enviado: <strong>${escapeHtml(arquivo.name || arquivo.filename || 'listagem')}</strong></span>${arquivo.drive_url ? `<button onclick="abrirArquivoListagem('${did}')" class="font-bold text-blue-700 hover:underline">Abrir arquivo</button>` : ''}${currentUser?.role === 'admin' && /\.xlsx$/i.test(String(arquivo.name || arquivo.filename || '')) ? `<button onclick="visualizarListagemExcel('${did}')" class="font-bold text-emerald-700 hover:underline">Visualizar Excel</button>` : ''}</div>` : '';
  return `
    <div class="border rounded-xl p-4 shadow-sm">
      <div class="flex items-center justify-between mb-3">
        <div class="font-semibold text-sm">🚌 ${v ? `${escapeHtml(v.plate)} · ${v.capacity} lugares` : 'Veículo não vinculado'}${d ? ` <span class="text-slate-500 font-normal">· ${escapeHtml(d.name)} · ${escapeHtml(lvCoopNome(did))}</span>` : ''}</div>
        <div class="text-xs ${corContagem}">${preenchidos}/${capacidade || '?'} preenchidos</div>
      </div>
      ${escolhas}
      <div class="space-y-2">${linhas}</div>
      ${addBtn}
      ${arquivoInfo}
      ${preenchidos ? `<button onclick="downloadListagemPdf('${listagemVeiculoTargetId}','${did}')" class="mt-3 rounded-lg border border-violet-300 bg-violet-50 px-3 py-2 text-xs font-bold text-violet-800">⬇ Gerar PDF para conferência</button>` : ''}
      ${barraAdminListagemHtml(did, preenchidos, arquivo)}
      ${(() => { const t = agenda.find((a) => a.id === listagemVeiculoTargetId); return t && t.listagem_status !== 'nao_enviada' ? painelVeiculoListagemHtml(t, did) : ''; })()}
    </div>`;
}

// ===== Admin/Co_Admin: baixar Excel e preencher/corrigir a listagem do veículo =====
// Excel: listagem preenchida quando houver nomes; modelo do veículo quando estiver vazia.
// Ao salvar, o veículo volta para "Aguardando conferência" e a unidade recebe aviso.
// Mesma regra da escola: depois da ATF emitida, não edita.
let listagemAdminEditando = new Set();
function barraAdminListagemHtml(did, preenchidos, arquivo) {
  if (!ehAgendaAdmin()) return '';
  const trip = agenda.find((a) => a.id === listagemVeiculoTargetId);
  if (!trip) return '';
  const id = trip.id;
  if (listagemAdminEditando.has(did)) {
    const ehXlsx = arquivo && /\.xlsx$/i.test(String(arquivo.filename || arquivo.name || ''));
    return `<div class="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2"><span class="text-xs font-bold text-emerald-900">✍️ Preenchimento pelo Admin</span>${ehXlsx ? `<button onclick="importarArquivoListagemAdmin('${did}')" class="rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-bold text-blue-700">📥 Trazer nomes do arquivo enviado</button>` : ''}<span class="flex-1"></span><button onclick="cancelarListagemAdmin('${did}')" class="rounded-lg border bg-white px-3 py-1.5 text-xs font-semibold">Cancelar</button><button onclick="salvarListagemAdmin('${did}')" class="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white">💾 Salvar listagem do veículo</button></div>`;
  }
  const atfEmitida = lvAtf(trip, did) === 'aceita';
  const excel = `<button onclick="baixarExcelListagemAdmin('${did}')" class="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800">⬇️ ${preenchidos ? 'Baixar Excel da listagem' : 'Baixar Excel (modelo do veículo)'}</button>`;
  const manual = atfEmitida
    ? '<span class="text-xs text-slate-500">🔒 ATF emitida — não é possível editar a listagem.</span>'
    : `<button onclick="editarListagemAdmin('${did}')" class="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800">✍️ ${preenchidos ? 'Editar listagem' : 'Preencher listagem manual'}</button>`;
  return `<div class="mt-3 flex flex-wrap items-center gap-2">${excel}${manual}</div>${uploadAdminListagemHtml(trip, did, atfEmitida)}${statusAdminListagemHtml(trip, did, atfEmitida)}`;
}
// Admin/Co_Admin: envio de arquivo da listagem (sem o prazo de 48 h). Segue o trâmite
// normal: "Aguardando conferência", aceite e envio à cooperativa.
function uploadAdminListagemHtml(trip, did, atfEmitida) {
  if (atfEmitida) return '';
  return `<div class="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-violet-200 bg-violet-50/60 px-3 py-2 text-xs"><b class="text-violet-900">📤 Enviar arquivo da listagem</b><input id="admListagemArquivo-${did}" type="file" accept=".xlsx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="max-w-[16rem] text-xs"><span class="text-slate-500">Excel (.xlsx) ou PDF</span><button id="btnAdmListagemArquivo-${did}" onclick="enviarArquivoListagemAdmin('${did}')" class="rounded-lg bg-violet-600 px-3 py-1.5 font-bold text-white">Enviar arquivo</button></div>`;
}
const LV_STATUS_ADMIN_LABELS = { nao_enviada: 'Aguardando envio', enviada: 'Aguardando conferência', aceita: 'Aceita', rejeitada: 'Recusada' };
// Status do veículo com a opção "Emitida": registra a ATF como se a cooperativa tivesse validado.
function statusAdminListagemHtml(trip, did, atfEmitida) {
  const e = lvMapa(trip)[did] || {};
  if (atfEmitida) {
    const quando = lvAtfData(trip, did) ? new Date(lvAtfData(trip, did)).toLocaleDateString('pt-BR') : '';
    const origem = e.atf_origem && e.atf_origem !== 'cooperativa' ? `registrada pelo admin · ${{ telefone: 'telefone', email: 'e-mail', outro: 'outro' }[e.atf_origem] || e.atf_origem}${e.atf_obs ? ' · ' + escapeHtml(e.atf_obs) : ''}` : 'registrada pela cooperativa';
    return `<div class="mt-3 flex flex-wrap items-center gap-2 text-xs"><span class="rounded-md bg-emerald-100 px-2 py-1 font-bold text-emerald-800">✅ Emitida${quando ? ' em ' + quando : ''}</span><span class="text-slate-500">${origem}</span></div>`;
  }
  const st = lvStatus(trip, did);
  return `<div class="mt-3 flex flex-wrap items-center gap-2 rounded-lg border bg-slate-50 px-3 py-2 text-xs"><b>Status do veículo:</b><select onchange="onStatusAdminListagem('${did}', this.value)" class="rounded border px-2 py-1 text-xs"><option value="">${LV_STATUS_ADMIN_LABELS[st] || st}</option><option value="emitida">Emitida (ATF emitida)</option></select><span class="text-slate-500">"Emitida" registra a ATF como se a cooperativa tivesse validado a documentação.</span></div>
    <div id="admEmitida-${did}" class="hidden mt-2 space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs">
      <div class="font-bold text-emerald-900">Registrar como Emitida — ${escapeHtml(lvCoopNome(did))}</div>
      <div class="flex flex-wrap gap-4"><label><input type="radio" name="admEmitidaOrigem-${did}" value="telefone" checked> Telefone</label><label><input type="radio" name="admEmitidaOrigem-${did}" value="email"> E-mail</label><label><input type="radio" name="admEmitidaOrigem-${did}" value="outro"> Outro</label></div>
      <input id="admEmitidaObs-${did}" class="w-full rounded border px-2 py-1" placeholder="Observação (opcional): ex. nº da ATF, contato com Fulano">
      <div class="flex justify-end gap-2"><button onclick="onStatusAdminListagem('${did}', '')" class="rounded border bg-white px-3 py-1">Cancelar</button><button onclick="marcarEmitidaAdmin('${did}')" class="rounded bg-emerald-600 px-3 py-1 font-bold text-white">Confirmar Emitida</button></div>
    </div>`;
}
function onStatusAdminListagem(did, valor) {
  document.getElementById(`admEmitida-${did}`)?.classList.toggle('hidden', valor !== 'emitida');
  if (valor !== 'emitida') renderListagemVeiculoModal();
}
async function marcarEmitidaAdmin(did) {
  const id = listagemVeiculoTargetId;
  const trip = agenda.find((a) => a.id === id);
  if (!id || !trip || !ehAgendaAdmin()) return;
  const origem = document.querySelector(`input[name="admEmitidaOrigem-${did}"]:checked`)?.value || 'telefone';
  const obs = (document.getElementById(`admEmitidaObs-${did}`)?.value || '').trim();
  const agora = new Date().toISOString();
  const mapa = lvGarantir(trip);
  mapa[did] = { ...mapa[did], atf: 'aceita', atf_em: agora, atf_por: currentUser.id, atf_origem: origem, atf_obs: obs || null, emitida_pelo_admin: true };
  const patch = { listagem_veiculos: mapa };
  if (lvTodasAtf(trip, mapa)) Object.assign(patch, {
    atf_status: 'emitida', atf_emitida_em: agora, atf_emitida_por: currentUser.id,
    atf_cooperativa_response: 'aceita', atf_cooperativa_response_at: agora,
    situacao: ['cancelada', 'reprovada'].includes(trip.situacao) ? trip.situacao : 'aprovada',
  });
  if (!await updateExcursion(id, patch)) return;
  const dataTxt = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const msg = `A ATF do veículo ${lvPlaca(did)} da viagem para ${trip.destination || '-'} em ${dataTxt} foi registrada como emitida pelo Setor de Transporte.`;
  await logDocHistory(id, 'aceito', null, null, `ATF ${lvPlaca(did)} marcada como Emitida pelo Admin (${origem})${obs ? ': ' + obs : ''}`, 'listagem');
  await notifyRequester(trip, 'ATF emitida', msg);
  const coopId = driverCooperativaId(did);
  if (coopId) await notificarGrupo('cooperativa', id, 'ATF registrada pelo Setor de Transporte', msg, coopId);
  await loadAgenda(); await loadNotifications(); renderAgenda(); renderPendencias();
  renderListagemVeiculoModal();
  toast(`✅ ATF do veículo ${lvPlaca(did)} registrada como Emitida.`);
}
async function enviarArquivoListagemAdmin(did) {
  const id = listagemVeiculoTargetId;
  const trip = agenda.find((a) => a.id === id);
  if (!id || !trip || !ehAgendaAdmin()) return;
  if (lvAtf(trip, did) === 'aceita') { toast('🔒 ATF emitida — não é possível alterar a listagem.', true); return; }
  const file = document.getElementById(`admListagemArquivo-${did}`)?.files?.[0];
  if (!file) { toast('⚠️ Escolha o arquivo da listagem (Excel ou PDF).', true); return; }
  if (!(/\.(xlsx|pdf)$/i.test(file.name))) { toast('⚠️ Envie um arquivo Excel (.xlsx) ou PDF.', true); return; }
  if (file.size > 25 * 1024 * 1024) { toast('⚠️ O arquivo passa de 25 MB.', true); return; }
  const n = nomeArquivoListagemEnviado(trip, did, file);
  const btn = document.getElementById(`btnAdmListagemArquivo-${did}`); if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }
  try {
    let fileId = null, url = null;
    if (sb) {
      const driveUrl = getDriveUploadUrl();
      if (!driveUrl) { toast('⚠️ Google Drive ainda não configurado (Cooperativas › URL de upload).', true); return; }
      const { data: { session } } = await sb.auth.getSession();
      if (!session?.access_token) { toast('⚠️ Sua sessão expirou. Entre novamente.', true); return; }
      const resp = await enviarArquivoDrive(driveUrl, { excursionId: id, filename: n.filename, mimeType: n.mimeType, blob: file, accessToken: session.access_token, replaceFileId: listagemFilesByDriver[did]?.drive_file_id || '' });
      fileId = resp?.fileId || null; url = resp?.url || null;
      if (!fileId && !url) throw new Error('o Drive não devolveu o arquivo.');
    }
    if (!await registrarListagemFile(id, did, n.filename, fileId, url)) return;
    const agora = new Date().toISOString();
    const mapa = lvGarantir(trip);
    mapa[did] = { ...mapa[did], status: 'enviada', enviada_em: agora, motivo: null, enviada_admin_em: agora, enviada_admin_por: currentUser.id };
    const patch = { listagem_veiculos: mapa, listagem_status: lvResumoStatus(trip, mapa), listagem_parecer_comentario: null };
    if (!trip.listagem_enviada_em) patch.listagem_enviada_em = agora;
    if (precisaListagemComNomesDocumentos(trip) && !trip.atf_lista_enviada_em) patch.atf_lista_enviada_em = agora;
    if (!await updateExcursion(id, patch)) return;
    await logDocHistory(id, 'enviado', null, null, `Arquivo da listagem do veículo ${lvPlaca(did)} enviado pelo Admin`, 'listagem');
    await notifyRequester(trip, 'Listagem enviada pelo Admin', `O Setor de Transporte enviou o arquivo da listagem do veículo ${lvPlaca(did)} da viagem para ${trip.destination || '-'}.`);
    await loadAgenda(); await loadNotifications(); renderAgenda();
    toast(`✅ Arquivo da listagem do veículo ${lvPlaca(did)} enviado — aguardando conferência.`);
    await openListagemVeiculoModal(id);
  } catch (err) {
    toast('❌ Não foi possível enviar o arquivo: ' + (err?.message || err), true);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Enviar arquivo'; }
  }
}
function baixarExcelListagemAdmin(did) {
  const rows = (listagemRowsByDriver[did] || []).filter((p) => String(p.nome || '').trim());
  downloadListagemModelo(listagemVeiculoTargetId, did, rows.length ? rows : null);
}
async function editarListagemAdmin(did) {
  const trip = agenda.find((a) => a.id === listagemVeiculoTargetId);
  if (!trip || !ehAgendaAdmin()) return;
  if (lvAtf(trip, did) === 'aceita') { toast('🔒 ATF emitida — não é possível editar a listagem.', true); return; }
  listagemAdminEditando.add(did);
  listagemMetodoByDriver[did] = 'manual';
  const rows = listagemRowsByDriver[did] || (listagemRowsByDriver[did] = []);
  const arquivo = listagemFilesByDriver[did];
  if (!rows.some((p) => String(p.nome || '').trim()) && arquivo && /\.xlsx$/i.test(String(arquivo.filename || arquivo.name || ''))) {
    await importarArquivoListagemAdmin(did, true);
  }
  if (!(listagemRowsByDriver[did] || []).length) listagemRowsByDriver[did] = [{ nome: '', tipo_documento: 'cpf', documento: '' }];
  renderListagemVeiculoModal();
}
async function cancelarListagemAdmin(did) {
  listagemAdminEditando.delete(did);
  const grouped = await getExcursionPassengersGrouped(listagemVeiculoTargetId);
  listagemRowsByDriver[did] = (grouped[did] || []).map((p) => ({ nome: p.nome, tipo_documento: p.tipo_documento || 'cpf', documento: p.documento || '' }));
  renderListagemVeiculoModal();
}
function tipoDocumentoDoTexto(t) {
  const x = String(t || '').toLowerCase();
  if (/certid/.test(x)) return 'certidao_nascimento';
  if (/\brg\b|identidade/.test(x)) return 'rg';
  return 'cpf';
}
// Lê a planilha (.xlsx) enviada pela unidade e traz nome/documento para a edição manual.
// Segurança: planilhas enviadas pelas unidades são lidas com o ExcelJS (somente .xlsx).
// O leitor antigo (SheetJS 0.18) tem falhas conhecidas ao abrir arquivos manipulados.
async function lerPlanilhaComoLinhas(buffer, maxLinhas = 2000) {
  if (!window.ExcelJS) throw new Error('leitor de Excel indisponível');
  const bytes = new Uint8Array(buffer);
  if (bytes.length > 15 * 1024 * 1024) throw new Error('arquivo muito grande');
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) throw new Error('use um arquivo .xlsx');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const texto = (v) => {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return v.toLocaleDateString('pt-BR');
    if (typeof v === 'object') {
      if (Array.isArray(v.richText)) return v.richText.map((r) => r.text || '').join('');
      if ('text' in v) return String(v.text ?? '');
      if ('result' in v) return texto(v.result);
      return '';
    }
    return v;
  };
  const linhas = [];
  const total = Math.min(ws.rowCount, maxLinhas);
  for (let i = 1; i <= total; i++) {
    const vals = ws.getRow(i).values || [];
    const linha = [];
    for (let c = 1; c < vals.length; c++) linha.push(texto(vals[c]));
    linhas.push(linha);
  }
  return linhas;
}
async function importarArquivoListagemAdmin(did, silencioso = false) {
  const file = listagemUploadsByDriver[did] || listagemFilesByDriver[did];
  if (!file || !window.ExcelJS) { if (!silencioso) toast('⚠️ Não foi possível ler o arquivo nesta tela.', true); return false; }
  try {
    let buffer;
    if (file instanceof File) buffer = await file.arrayBuffer();
    else {
      let url = file.drive_url || '';
      const fid = file.drive_file_id || (url.match(/\/d\/([^/]+)/)?.[1]) || (url.match(/[?&]id=([^&]+)/)?.[1]);
      if (fid) url = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fid)}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error('arquivo indisponível');
      buffer = await response.arrayBuffer();
    }
    const linhas = await lerPlanilhaComoLinhas(buffer);
    const cab = linhas.findIndex((l) => l.some((c) => /nome/i.test(String(c))));
    if (cab < 0) throw new Error('coluna "Nome" não encontrada');
    const cNome = linhas[cab].findIndex((c) => /nome/i.test(String(c)));
    const cDoc = linhas[cab].findIndex((c) => /doc|cpf|rg/i.test(String(c)));
    const rows = linhas.slice(cab + 1).map((l) => ({ nome: String(l[cNome] || '').trim(), documento: cDoc >= 0 ? String(l[cDoc] || '').trim() : '' }))
      .filter((p) => p.nome).map((p) => ({ ...p, tipo_documento: tipoDocumentoDoTexto(p.documento) }));
    if (!rows.length) throw new Error('planilha sem nomes');
    listagemRowsByDriver[did] = rows;
    if (!silencioso) { renderListagemVeiculoModal(); toast(`📥 ${rows.length} passageiro(s) trazidos do arquivo. Confira e salve.`); }
    return true;
  } catch (err) {
    if (!silencioso) toast('⚠️ Não foi possível ler a planilha: ' + (err?.message || err) + '. Digite os nomes manualmente.', true);
    return false;
  }
}
async function salvarListagemAdmin(did) {
  const id = listagemVeiculoTargetId;
  const trip = agenda.find((a) => a.id === id);
  if (!trip || !ehAgendaAdmin()) return;
  if (lvAtf(trip, did) === 'aceita') { toast('🔒 ATF emitida — não é possível editar a listagem.', true); return; }
  const v = driverVehicle(did);
  const rows = (listagemRowsByDriver[did] || []).filter((p) => String(p.nome || '').trim());
  if (!rows.length) { toast(`⚠️ Preencha ao menos um passageiro no veículo ${v ? v.plate : driverName(did)}.`, true); return; }
  if (v?.capacity && rows.length > v.capacity) { toast(`⚠️ O veículo tem ${v.capacity} lugares.`, true); return; }
  if (precisaListagemComNomesDocumentos(trip) && rows.some((p) => !String(p.documento || '').trim() || !p.tipo_documento)) {
    toast('⚠️ Para esta viagem, informe nome, tipo e número do documento de todos os passageiros.', true); return;
  }
  // Os demais veículos mantêm o que está gravado no banco.
  const grouped = await getExcursionPassengersGrouped(id);
  const todos = [];
  (trip.driver_ids || []).forEach((d) => {
    const lista = d === did ? rows : (grouped[d] || []);
    lista.filter((p) => String(p.nome || '').trim()).forEach((p) => todos.push({ nome: String(p.nome).trim(), tipo_documento: p.tipo_documento || 'cpf', documento: String(p.documento || '').trim(), driver_id: d }));
  });
  if (!await savePassengersForExcursion(id, todos)) return;
  const agora = new Date().toISOString();
  const mapa = lvGarantir(trip);
  const anterior = mapa[did]?.status || 'nao_enviada';
  mapa[did] = { ...mapa[did], status: 'enviada', enviada_em: agora, motivo: null, editada_admin_em: agora, editada_admin_por: currentUser.id };
  const patch = { listagem_veiculos: mapa, listagem_status: lvResumoStatus(trip, mapa), listagem_parecer_comentario: null };
  if (!trip.listagem_enviada_em) patch.listagem_enviada_em = agora;
  if (!await updateExcursion(id, patch)) return;
  const acao = anterior === 'nao_enviada' ? 'preenchida' : 'corrigida';
  await logDocHistory(id, 'enviado', null, null, `Listagem do veículo ${lvPlaca(did)} ${acao} pelo Admin`, 'listagem');
  await notifyRequester(trip, `Listagem ${acao} pelo Admin`, `A listagem do veículo ${lvPlaca(did)} da viagem para ${trip.destination || '-'} em ${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'} foi ${acao} pelo Setor de Transporte.`);
  listagemAdminEditando.delete(did);
  await loadAgenda(); await loadNotifications(); renderAgenda();
  toast(`✅ Listagem do veículo ${lvPlaca(did)} salva — aguardando conferência.`);
  await openListagemVeiculoModal(id);
}

function selectListagemMethod(driverId, method) {
  listagemMetodoByDriver[driverId] = method;
  if (method === 'manual') delete listagemUploadsByDriver[driverId];
  renderListagemVeiculoModal();
}
function onListagemPdfSelected(driverId, input) {
  const file = input.files?.[0]; if (!file) return;
  const aceita = file.type === 'application/pdf' || file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' || /\.(pdf|xlsx)$/i.test(file.name);
  if (!aceita) { toast('⚠️ Para upload, selecione um arquivo Excel (.xlsx) ou PDF.', true); input.value = ''; return; }
  listagemMetodoByDriver[driverId] = 'pdf'; listagemUploadsByDriver[driverId] = file; renderListagemVeiculoModal();
  const trip = agenda.find((a) => a.id === listagemVeiculoTargetId);
  if (trip) { const n = nomeArquivoListagemEnviado(trip, driverId, file); preAbrirEnvioDrive(trip.id, n.filename, n.mimeType, file); }
}

function abrirArquivoListagem(driverId) {
  const file = listagemUploadsByDriver[driverId] || listagemFilesByDriver[driverId];
  if (!file?.drive_url) { toast('⚠️ O arquivo ainda não foi enviado ao Drive.', true); return; }
  const destinoSeguro = urlSegura(file.drive_url); if (!destinoSeguro) { toast('⚠️ Endereço do arquivo inválido.', true); return; }
  window.open(destinoSeguro, '_blank', 'noopener');
}

async function visualizarListagemExcel(driverId) {
  const file = listagemUploadsByDriver[driverId] || listagemFilesByDriver[driverId];
  const preview = document.getElementById('listagemArquivoPreview');
  if (!file || !preview) return;
  preview.classList.remove('hidden');
  preview.innerHTML = '<p class="text-sm text-slate-600">Lendo a planilha enviada…</p>';
  if (!window.ExcelJS) { preview.innerHTML = '<p class="text-sm text-red-700">Não foi possível carregar o leitor de Excel. Abra o arquivo no Drive.</p>'; return; }
  try {
    let buffer;
    if (file instanceof File) buffer = await file.arrayBuffer();
    else {
      let url = file.drive_url || '';
      const id = file.drive_file_id || (url.match(/\/d\/([^/]+)/)?.[1]) || (url.match(/[?&]id=([^&]+)/)?.[1]);
      if (id) url = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error('arquivo indisponível');
      buffer = await response.arrayBuffer();
    }
    const values = (await lerPlanilhaComoLinhas(buffer, 80)).map((row) => row.slice(0, 8));
    if (!values.length) throw new Error('planilha sem dados');
    const cols = Math.max(...values.map((row) => row.length));
    preview.innerHTML = `<div class="mb-2 flex items-center justify-between gap-3"><div><strong class="text-sm text-slate-900">Prévia da planilha</strong><p class="text-xs text-slate-600">${escapeHtml(file.filename || file.name || 'Listagem')}</p></div><button onclick="abrirArquivoListagem('${driverId}')" class="rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs font-bold text-blue-700">Abrir arquivo</button></div><div class="max-h-96 overflow-auto border rounded-lg bg-white"><table class="min-w-full text-left text-xs"><tbody>${values.map((row, i) => `<tr class="${i === 0 ? 'bg-emerald-700 text-white font-bold' : i % 2 ? 'bg-slate-50' : 'bg-white'}">${Array.from({ length: cols }, (_, c) => `<td class="border px-2 py-1.5 align-top">${escapeHtml(String(row[c] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  } catch (error) {
    preview.innerHTML = `<p class="text-sm text-amber-800">Não foi possível ler a planilha nesta tela. Use “Abrir arquivo” para consultá-la no Drive.</p><button onclick="abrirArquivoListagem('${driverId}')" class="mt-2 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-800">Abrir arquivo</button>`;
  }
}
// Data no nome dos arquivos de listagem: dd-mm-aaaa ("/" não é aceito em nome de arquivo).
function dataArquivoListagem(trip) {
  const [y, m, d] = String(trip?.trip_date || '').split('-');
  return y && m && d ? `${d}-${m}-${y}` : 'data';
}

// rows (opcional): baixa a listagem já preenchida, no mesmo layout do modelo.
async function downloadListagemModelo(excursionId, driverId, rows = null) {
  const trip = agenda.find((a) => a.id === excursionId), d = drivers.find((x) => x.id === driverId), v = driverVehicle(driverId);
  if (!trip || !window.ExcelJS) { toast('⚠️ O gerador do modelo ainda não carregou. Verifique a internet e tente novamente.', true); return; }
  const capacidade = Number(v?.capacity || 0), dataViagem = trip.trip_date ? new Date(trip.trip_date+'T00:00').toLocaleDateString('pt-BR') : '-';
  const destinoCompleto = `${trip.destination || '-'}${trip.destination_address ? ' — ' + trip.destination_address : ''}${trip.city ? ' · ' + trip.city : ''}`;
  const linhasInfo = [
    `DATA: ${dataViagem}   |   SAÍDA: ${horaComH(trip.departure_time)}   |   RETORNO: ${horaComH(trip.return_time)}`,
    `ORIGEM: ${originName(trip) || '-'} — ${originAddress(trip) || '-'}`,
    `DESTINO: ${destinoCompleto}`,
    `MOTORISTA: ${d?.name || '-'}   |   VEÍCULO: ${v?.type || 'Veículo'}${v?.plate ? ' · ' + v.plate : ''}   |   ${capacidade} lugares`,
  ];
  // Layout: título centralizado com o favicon antes, sem fundos verdes; dados da viagem
  // separados por linhas finas; só as colunas A–C visíveis; cabeçalho e dados travados
  // (planilha protegida) e apenas Nome/Documento liberados para digitação.
  const preenchida = (rows || []).filter((p) => String(p.nome || '').trim());
  const HEADER_ROW = 6, FIRST = HEADER_ROW + 1, LAST = HEADER_ROW + Math.max(capacidade, preenchida.length);
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Listagem', { views:[{state:'frozen', ySplit:HEADER_ROW, topLeftCell:`A${FIRST}`, activeCell:`B${FIRST}`, showGridLines:false}], properties:{defaultRowHeight:0} });
  ws.columns = [{width:6},{width:58},{width:30}];
  for (let c=4; c<=16384; c++) ws.getColumn(c).hidden = true;
  const thin = {style:'thin',color:{argb:'FF94A3B8'}}, sep = {style:'thin',color:{argb:'FFCBD5E1'}};
  ws.mergeCells('A1:C1'); ws.getCell('A1').value = 'BORA LÁ — EXCURSÕES / SEMED NOVA LIMA';
  ws.getCell('A1').font = {name:'Arial',size:14,bold:true,color:{argb:'FF065F46'}};
  ws.getCell('A1').alignment = {horizontal:'center',vertical:'middle'};
  ws.getRow(1).height = 30;
  linhasInfo.forEach((texto, i) => {
    const r = 2 + i; ws.mergeCells(`A${r}:C${r}`);
    const cell = ws.getCell(`A${r}`); cell.value = texto;
    cell.font = {name:'Arial',size:10,color:{argb:'FF0F172A'}}; cell.alignment = {vertical:'middle',wrapText:true};
    // Altura pelo tamanho do texto (célula mesclada não ajusta sozinha no Excel).
    ws.getRow(r).height = Math.max(1, Math.ceil(texto.length / 80)) * 14 + 5;
  });
  for (let r=1; r<=5; r++) for (let c=1; c<=3; c++) {
    const cell = ws.getCell(r,c);
    cell.border = { left: c===1 ? thin : undefined, right: c===3 ? thin : undefined, top: r===1 ? thin : undefined, bottom: r===1 ? thin : (r===5 ? thin : sep) };
  }
  ws.getRow(HEADER_ROW).values = ['Nº','NOME COMPLETO','DOCUMENTO'];
  ws.getRow(HEADER_ROW).height = 22;
  for (let c=1; c<=3; c++) { const cell=ws.getCell(HEADER_ROW,c); cell.font={name:'Arial',size:10,bold:true,color:{argb:'FF0F172A'}}; cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFACC15'}}; cell.alignment={horizontal:'center',vertical:'middle'}; cell.border={top:thin,bottom:thin,left:thin,right:thin}; }
  for (let r=FIRST; r<=LAST; r++) {
    ws.getRow(r).height = 21;
    ws.getCell(r,1).value = r - HEADER_ROW;
    const pax = preenchida[r - FIRST];
    if (pax) { ws.getCell(r,2).value = String(pax.nome).trim(); ws.getCell(r,3).value = String(pax.documento || '').trim(); }
    for (let c=1; c<=3; c++) {
      const cell = ws.getCell(r,c);
      cell.font = {name:'Arial',size:10,color:{argb:'FF0F172A'}}; cell.alignment = {vertical:'middle',wrapText:true,horizontal: c===1 ? 'center' : undefined};
      cell.border = {top:thin,bottom:thin,left:thin,right:thin};
      if (c===1) cell.fill = {type:'pattern',pattern:'solid',fgColor:{argb:'FFF1F5F9'}};
      else cell.protection = {locked:false};
    }
  }
  // Favicon antes do título (o título fica centralizado na faixa A:C).
  try { const response=await fetch('assets/favicon-512.png'); const buffer=await response.arrayBuffer(); const imageId=wb.addImage({buffer,extension:'png'}); ws.addImage(imageId,{tl:{col:1.2,row:0.12},ext:{width:24,height:24}}); } catch (_) { /* o título continua legível se a imagem não puder ser carregada */ }
  await ws.protect('', { selectLockedCells:true, selectUnlockedCells:true });
  const bytes=await wb.xlsx.writeBuffer(); const blob=new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}); const link=document.createElement('a'); link.href=URL.createObjectURL(blob); link.download=`${dataArquivoListagem(trip)}_${slugify(schoolName(trip.school_id) || trip.requester_name || originName(trip))}_${slugify(d?.name || v?.plate || 'motorista')}${preenchida.length ? '_listagem' : ''}.xlsx`; document.body.appendChild(link); link.click(); setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
}

function addListagemRow(driverId) {
  const v = driverVehicle(driverId);
  const rows = listagemRowsByDriver[driverId] || (listagemRowsByDriver[driverId] = []);
  if (v && v.capacity && rows.length >= v.capacity) { toast(`⚠️ Capacidade máxima do veículo (${v.capacity} lugares) atingida.`, true); return; }
  rows.push({ nome: '', tipo_documento: 'cpf', documento: '' });
  renderListagemVeiculoModal();
}
function removeListagemRow(driverId, idx) {
  const rows = listagemRowsByDriver[driverId];
  if (rows) rows.splice(idx, 1);
  renderListagemVeiculoModal();
}
function updateListagemField(driverId, idx, field, value) {
  // Não re-renderiza tudo aqui (perderia o foco do campo enquanto a pessoa digita) -
  // só atualiza o estado em memória; a lista completa é montada de novo só ao salvar.
  const rows = listagemRowsByDriver[driverId];
  if (rows && rows[idx]) rows[idx][field] = value;
}

function applyListagemPaste() {
  const raw = String(document.getElementById('listagemPasteArea')?.value || listagemPasteText || '').trim();
  const trip = agenda.find((a) => a.id === listagemVeiculoTargetId);
  const driverIds = trip?.driver_ids || [];
  if (!raw) { toast('⚠️ Cole os nomes e documentos antes de distribuir.', true); return; }
  const passageiros = raw.split(/\r?\n/).map((line) => {
    const cols = line.split('\t').map((item) => item.trim());
    if (cols.length < 2) {
      const porPontoEVirgula = line.split(';').map((item) => item.trim());
      return { nome: porPontoEVirgula[0] || '', documento: porPontoEVirgula.slice(1).join(' ') || '' };
    }
    return { nome: cols[0] || '', documento: cols.slice(1).join(' ') || '' };
  }).filter((p) => p.nome || p.documento);
  if (!passageiros.length) { toast('⚠️ Não encontrei linhas válidas. Use duas colunas: Nome e Documento.', true); return; }
  const capacidadeTotal = driverIds.reduce((sum, did) => sum + Number(driverVehicle(did)?.capacity || 0), 0);
  if (capacidadeTotal && passageiros.length > capacidadeTotal) { toast(`⚠️ Foram colados ${passageiros.length} passageiros, mas os veículos têm ${capacidadeTotal} lugares.`, true); return; }
  let cursor = 0;
  driverIds.forEach((did) => {
    const limite = Number(driverVehicle(did)?.capacity || passageiros.length);
    listagemRowsByDriver[did] = passageiros.slice(cursor, cursor + limite).map((p) => ({ nome:p.nome, documento:p.documento, tipo_documento:'cpf' }));
    cursor += limite;
  });
  listagemPasteText = raw;
  renderListagemVeiculoModal();
  const area = document.getElementById('listagemPasteArea'); if (area) area.value = raw;
  toast(`✅ ${passageiros.length} passageiro(s) distribuído(s) por veículo.`);
}

function downloadListagemPdf(excursionId, driverId) {
  const trip = agenda.find((a) => a.id === excursionId);
  const blob = trip && gerarListagemPdf(trip, driverId);
  if (!blob) { toast('⚠️ Não foi possível gerar o PDF. Verifique sua conexão e tente novamente.', true); return; }
  const v = driverVehicle(driverId);
  const destino = String(trip.destination || 'destino').replace(/[\\/:*?"<>|]/g, '').trim();
  const data = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR').replace(/\//g, '-') : 'data';
  const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `Excursão ${destino} - ${data}${v?.plate ? ' - ' + v.plate : ''}.pdf`; link.click(); URL.revokeObjectURL(link.href);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// Gera um PDF simples com a listagem de um veículo - usado só como anexo pro Google
// Drive (não é a ATF em si, quem emite a ATF é a cooperativa).
function gerarListagemPdf(trip, driverId) {
  if (!window.jspdf) return null;
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const v = driverVehicle(driverId);
  const d = drivers.find((x) => x.id === driverId);
  const rows = (listagemRowsByDriver[driverId] || []).filter((p) => p.nome && p.nome.trim());
  doc.setFontSize(13);
  doc.text('Listagem de passageiros', 14, 15);
  doc.setFontSize(10);
  doc.text(`${trip.destination} - ${new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR')}`, 14, 22);
  doc.text(`Veículo: ${v ? v.plate + ' (' + v.capacity + ' lugares)' : '-'}  |  Motorista: ${d ? d.name : '-'}`, 14, 28);
  if (typeof doc.autoTable === 'function') {
    doc.autoTable({ startY: 34, head: [['#', 'Nome', 'Tipo', 'Documento']], body: rows.map((r, i) => [i + 1, r.nome, ({cpf:'CPF',rg:'RG',certidao_nascimento:'Certidão'}[r.tipo_documento] || r.tipo_documento || '-'), r.documento || '-']) });
  }
  return doc.output('blob');
}

async function registrarListagemFile(excursionId, driverId, filename, driveFileId, driveUrl) {
  if (sb) {
    // Mantém somente o arquivo vigente por veículo. Em um reenvio, o Admin
    // passa a consultar a versão nova, sem ficar preso ao anexo rejeitado.
    const { error: deleteError } = await sb.from('excursion_listagem_files').delete().eq('excursion_id', excursionId).eq('driver_id', driverId);
    if (deleteError) { toast('❌ Não foi possível substituir o arquivo anterior: ' + deleteError.message, true); return false; }
    const { error: insertError } = await sb.from('excursion_listagem_files').insert([{ excursion_id: excursionId, driver_id: driverId, filename, drive_file_id: driveFileId || null, drive_url: driveUrl || null, created_by: currentUser.id }]);
    if (insertError) { toast('❌ Não foi possível registrar o novo arquivo: ' + insertError.message, true); return false; }
  } else {
    const trip = agenda.find((a) => a.id === excursionId);
    if (trip) {
      trip.listagem_files = trip.listagem_files || [];
      trip.listagem_files = trip.listagem_files.filter((file) => file.driver_id !== driverId);
      trip.listagem_files.push({ driver_id: driverId, filename, drive_file_id: driveFileId || null, drive_url: driveUrl || null, created_at: new Date().toISOString() });
      saveDemoData();
    }
  }
  return true;
}
async function listagemFilesForTrip(id) {
  if (sb) {
    const { data } = await sb.from('excursion_listagem_files').select('*').eq('excursion_id', id).order('created_at');
    return data || [];
  }
  const trip = agenda.find((a) => a.id === id);
  return (trip && trip.listagem_files) || [];
}

function cidadeEhForaDeNovaLima(cidade) {
  const c = String(cidade || '').trim().toLowerCase();
  return !!c && c !== 'nova lima';
}
function viagemForaDeNovaLima(trip) {
  return cidadeEhForaDeNovaLima(trip?.city);
}
function origemExternaForaDeNovaLima(trip) {
  return cidadeEhForaDeNovaLima(originCity(trip));
}
function precisaListagemComNomesDocumentos(trip) {
  return viagemForaDeNovaLima(trip) || origemExternaForaDeNovaLima(trip);
}

function confirmEnviarListagem() { return comBotaoEnviando('#listagemVeiculoFooter button[onclick="confirmEnviarListagem()"]', confirmEnviarListagemInterno); }
async function confirmEnviarListagemInterno() {
  const id = listagemVeiculoTargetId;
  const trip = agenda.find((a) => a.id === id);
  if (!id || !trip) return;
  if (currentUser?.role === 'escola' && prazoListagemExpirado(trip)) { toast(`⚠️ Prazo da listagem encerrado em ${prazoListagemTexto(trip)} — contate o Admin.`, true); return; }
  const driverIds = trip.driver_ids || [];
  if (!driverIds.length) { toast('⚠️ Esta viagem ainda não tem motorista/veículo atribuído.', true); return; }

  const foraDeNovaLima = precisaListagemComNomesDocumentos(trip);
  // Somente os veículos ainda não enviados ou recusados são reenviados; os demais ficam travados.
  const driversEnviar = driverIds.filter((did) => lvEditavelEscola(trip, did));
  if (!driversEnviar.length) { toast('⚠️ Não há listagem de veículo para enviar.', true); return; }

  // Cada veículo deve ter uma listagem manual preenchida ou um arquivo (Excel/PDF) selecionado.
  for (const did of driversEnviar) {
    if (listagemMetodoByDriver[did] === 'pdf') {
      const exigeNovoArquivo = trip.listagem_status === 'rejeitada';
      if (!listagemUploadsByDriver[did] && (exigeNovoArquivo || !listagemFilesByDriver[did])) { toast(`⚠️ Selecione um novo arquivo Excel ou PDF para o veículo ${driverVehicle(did)?.plate || driverName(did)}.`, true); return; }
      continue;
    }
    const rows = (listagemRowsByDriver[did] || []).filter((p) => p.nome && p.nome.trim());
    if (!rows.length) {
      const v = driverVehicle(did);
      toast(`⚠️ Preencha ao menos um passageiro na listagem do veículo ${v ? v.plate : driverName(did)}.`, true);
      return;
    }
  }

  // REGRA EXTERNA/ATF: destino fora de Nova Lima OU origem em outro município exige a relação completa de
  // passageiros com NOME + DOCUMENTO (CI/CNH/CPF). Não permitir envio com
  // documento faltando nem com quantidade de passageiros inferior ao solicitado.
  if (foraDeNovaLima) {
    for (const did of driversEnviar) {
      if (listagemMetodoByDriver[did] === 'pdf') continue;
      const rows = listagemRowsByDriver[did] || [];
      for (const p of rows) {
        const nome = String(p.nome || '').trim();
        const documento = String(p.documento || '').trim();
        const tipo = String(p.tipo_documento || '').trim();
        if ((nome && (!documento || !tipo)) || (!nome && (documento || tipo))) {
          const v = driverVehicle(did);
          toast(`⚠️ Para viagens fora de Nova Lima, todos os passageiros precisam ter nome e documento. Confira o veículo ${v ? v.plate : driverName(did)}.`, true);
          return;
        }
      }
    }
  }

  const allRows = [];
  driverIds.forEach((did) => {
    if (listagemMetodoByDriver[did] === 'pdf') return;
    (listagemRowsByDriver[did] || []).filter((p) => p.nome && p.nome.trim())
      .forEach((p) => allRows.push({ nome: p.nome.trim(), tipo_documento: p.tipo_documento || 'cpf', documento: (p.documento || '').trim(), driver_id: did }));
  });

  if (foraDeNovaLima && allRows.some((p) => !p.nome || !p.documento || !p.tipo_documento)) {
    toast('⚠️ Para esta viagem, informe nome completo, tipo e número do documento de todos os passageiros preenchidos.', true);
    return;
  }

  if (allRows.length) { const savedOk = await savePassengersForExcursion(id, allRows); if (!savedOk) return; }

  const driveUrl = getDriveUploadUrl();
  if (!driveUrl) {
    toast('⚠️ Google Drive ainda não configurado (peça pro Admin configurar em Cooperativas) - listagem registrada só no sistema.', true);
  } else if (!window.jspdf && driversEnviar.some((did) => listagemMetodoByDriver[did] !== 'pdf')) {
    toast('⚠️ Não foi possível gerar o PDF da listagem (verifique sua internet) - listagem registrada só no sistema.', true);
  } else {
    const { data: { session } } = await sb.auth.getSession();
    if (!session?.access_token) { toast('⚠️ Sua sessão expirou. Entre novamente antes de enviar a listagem.', true); return; }
    let arquivosSalvos = true;
    try {
      // A conversão e o envio dos arquivos são independentes. Fazer até três em
      // paralelo reduz bastante o tempo quando a viagem usa mais de um veículo,
      // sem criar uma rajada excessiva no Apps Script/Google Drive.
      const prepararArquivo = async (did) => {
        const v = driverVehicle(did);
        const unidadeSlug = slugify(schoolName(trip.school_id) || trip.requester_name);
        const arquivoEnviado = listagemMetodoByDriver[did] === 'pdf' ? listagemUploadsByDriver[did] : null;
        const blob = arquivoEnviado || gerarListagemPdf(trip, did);
        if (!blob) return null;
        if (arquivoEnviado) { const n = nomeArquivoListagemEnviado(trip, did, arquivoEnviado); return { did, filename: n.filename, mimeType: n.mimeType, blob }; }
        const filename = `${trip.trip_date}_${unidadeSlug}_${v ? v.plate : did}.pdf`;
        return { did, filename, mimeType: 'application/pdf', blob };
      };
      const totalArquivos = driversEnviar.length;
      const fracoes = {};
      const mostrarProgresso = () => {
        const soma = Object.values(fracoes).reduce((a, b) => a + b, 0);
        envioProgresso(`Enviando ${totalArquivos > 1 ? `${totalArquivos} arquivos` : 'arquivo'}… ${Math.round((soma / totalArquivos) * 100)}%`);
      };
      mostrarProgresso();
      for (let inicio = 0; inicio < driversEnviar.length; inicio += 3) {
        const arquivosParaEnviar = (await Promise.all(driversEnviar.slice(inicio, inicio + 3).map(prepararArquivo))).filter(Boolean);
        await Promise.all(arquivosParaEnviar.map(async (arquivo) => {
          const respJson = await enviarArquivoDrive(driveUrl, { excursionId: id, filename: arquivo.filename, mimeType: arquivo.mimeType, blob: arquivo.blob, accessToken: session.access_token, replaceFileId: listagemFilesByDriver[arquivo.did]?.drive_file_id || '' }, (frac) => { fracoes[arquivo.did] = frac; mostrarProgresso(); });
          fracoes[arquivo.did] = 1; mostrarProgresso();
          const saved = await registrarListagemFile(id, arquivo.did, arquivo.filename, respJson.fileId, respJson.url);
          if (!saved) throw new Error('Não foi possível registrar o arquivo da listagem.');
        }));
      }
    } catch (err) {
      toast('⚠️ Listagem salva, mas houve erro ao enviar um dos arquivos pro Drive: ' + (err && err.message ? err.message : err), true);
      arquivosSalvos = false;
    }
    if (!arquivosSalvos) return;
  }

  const wasReenvio = trip.listagem_status === 'rejeitada';
  const patchOk = await updateExcursion(id, {
    listagem_status: 'enviada',
    listagem_enviada_em: new Date().toISOString(),
    atf_lista_enviada_em: foraDeNovaLima ? new Date().toISOString() : trip.atf_lista_enviada_em || null,
    listagem_parecer_comentario: null,
  });
  if (!patchOk) return;
  await lvSubmeterEscola(id, driversEnviar);
  // A listagem já está gravada: fecha a janela na hora; histórico, aviso ao Admin e recarga seguem em segundo plano.
  toast('✅ Listagem enviada! O Admin foi notificado para conferir.');
  closeListagemVeiculoModal();
  Promise.all([
    logDocHistory(id, wasReenvio ? 'reenviado' : 'enviado', null, null, null, 'listagem'),
    notifyAdmins('Listagem de passageiros para conferência', `${originName(trip) || requesterName(trip)} enviou a listagem da viagem para ${trip.destination || '-'} em ${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'}.`),
  ]).then(() => Promise.all([loadAgenda(), loadNotifications()]))
    .then(() => { renderAgenda(); renderPendencias(); })
    .catch((err) => console.warn('Atualização após o envio da listagem falhou:', err));
}

async function confirmAceitarListagem() {
  const id = listagemVeiculoTargetId;
  const trip = agenda.find((a) => a.id === id);
  if (!id || !trip) return;
  const ok = await updateExcursion(id, {
    listagem_status: 'aceita',
    listagem_parecer_por: currentUser.id,
    listagem_parecer_em: new Date().toISOString(),
    listagem_parecer_comentario: null,
    atf_lista_conferida_em: precisaListagemComNomesDocumentos(trip) ? new Date().toISOString() : trip.atf_lista_conferida_em || null,
    atf_lista_conferida_por: precisaListagemComNomesDocumentos(trip) ? currentUser.id : trip.atf_lista_conferida_por || null,
  });
  if (!ok) return;
  await logDocHistory(id, 'aceito', null, null, null, 'listagem');
  await notifyRequester(trip, 'Listagem aprovada', 'A listagem de passageiros foi aprovada e será encaminhada à cooperativa do veículo.');
  await loadAgenda(); await loadNotifications();
  renderAgenda();
  toast('✅ Listagem aceita. Confira a prévia antes de enviar à cooperativa.');
  closeListagemVeiculoModal();
  await openCooperativaEmailModal(id, 'atf');
}

let pcdListTargetId = null;
async function conferirListaPcd(id) {
  if (!ehAgendaAdmin()) return;
  const trip = agenda.find((a) => a.id === id); if (!trip) return;
  const rows = await getExcursionPcdStudents(id);
  pcdListTargetId = id;
  document.getElementById('pcdListInfo').textContent = `${originName(trip)} → ${trip.destination} · ${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'}`;
  document.getElementById('pcdListRows').innerHTML = rows.length ? `<table class="w-full text-sm whitespace-nowrap"><thead class="bg-violet-50 text-violet-950"><tr><th class="px-3 py-2 text-left">#</th><th class="px-3 py-2 text-left">Estudante PCD</th><th class="px-3 py-2 text-left">Cadeirante</th><th class="px-3 py-2 text-left">Documento</th><th class="px-3 py-2 text-left">Apoio</th><th class="px-3 py-2 text-left">Documento do apoio</th></tr></thead><tbody>${rows.map((p, i) => `<tr class="border-t"><td class="px-3 py-2 text-slate-500">${i + 1}</td><td class="px-3 py-2">${escapeHtml(p.nome_aluno || '-')}</td><td class="px-3 py-2">${p.cadeirante ? 'Sim' : 'Não'}</td><td class="px-3 py-2">${escapeHtml(p.documento_aluno || '-')}</td><td class="px-3 py-2">${escapeHtml(p.nome_apoio || '-')}</td><td class="px-3 py-2">${escapeHtml(p.documento_apoio || '-')}</td></tr>`).join('')}</tbody></table>` : '<p class="p-4 text-sm text-red-600">Nenhum estudante PCD registrado.</p>';
  document.getElementById('pcdListReasonWrap').classList.add('hidden');
  document.getElementById('pcdRejectConfirm').classList.add('hidden');
  document.getElementById('pcdListReason').value = '';
  document.getElementById('pcdListModal').classList.remove('hidden');
}
function closePcdListModal() { document.getElementById('pcdListModal').classList.add('hidden'); pcdListTargetId = null; }
function showPcdRejectBox() { document.getElementById('pcdListReasonWrap').classList.remove('hidden'); document.getElementById('pcdRejectConfirm').classList.remove('hidden'); }
async function aprovarListaPcd() {
  const id = pcdListTargetId; const trip = agenda.find((a) => a.id === id); if (!trip) return;
  const rows = await getExcursionPcdStudents(id);
  const incompleto = rows.some((p) => !String(p.nome_aluno || '').trim() || !String(p.documento_aluno || '').trim() || !String(p.nome_apoio || '').trim() || !String(p.documento_apoio || '').trim());
  if (!rows.length || incompleto) { toast('⚠️ Cada PCD precisa ter nome/documento e respectivo apoio/documento.', true); return; }
  const now = new Date().toISOString();
  if (!await updateExcursion(id, { pcd_list_status: 'aprovada', pcd_lista_enviada_em: trip.pcd_lista_enviada_em || now, pcd_lista_conferida_em: now, pcd_lista_conferida_por: currentUser.id, pcd_list_reviewed_at: now, pcd_list_reviewed_by: currentUser.id, pcd_list_reason: null })) return;
  await notifyRequester(trip, 'Lista PCD aprovada', 'A lista de estudante(s) PCD e apoio foi aprovada e será encaminhada à cooperativa.');
  await loadAgenda(); await loadNotifications(); renderAgenda(); renderPendencias(); closePcdListModal(); openCooperativaEmailModal(id, 'pcd'); toast('✅ Lista PCD aprovada. Confira e envie a prévia à cooperativa.');
}
async function rejeitarListaPcd() {
  const id = pcdListTargetId; const trip = agenda.find((a) => a.id === id); const motivo = document.getElementById('pcdListReason').value.trim();
  if (!trip || !motivo) { toast('⚠️ Informe o motivo da pendência.', true); return; }
  const now = new Date().toISOString();
  if (!await updateExcursion(id, { pcd_list_status: 'rejeitada', pcd_list_reason: motivo, pcd_list_reviewed_at: now, pcd_list_reviewed_by: currentUser.id })) return;
  await notifyRequester(trip, 'Lista PCD com pendência', `A lista PCD precisa ser corrigida. Motivo: ${motivo}`);
  await loadAgenda(); await loadNotifications(); renderAgenda(); renderPendencias(); closePcdListModal(); toast('⚠️ Pendência da lista PCD enviada à unidade.');
}
async function dispensarPcd() {
  const id = pcdListTargetId; const trip = agenda.find((a) => a.id === id); if (!trip) return;
  if (!window.confirm('Dispensar somente o transporte PCD desta solicitação? A excursão e os demais passageiros serão preservados.')) return;
  if (sb) { const { error } = await sb.from('excursion_pcd_students').delete().eq('excursion_id', id); if (error) { toast('❌ ' + error.message, true); return; } }
  const patch = { pca_count: 0, apoio_count: 0, pcd_list_status: 'dispensada', pcd_list_reviewed_at: new Date().toISOString(), pcd_list_reviewed_by: currentUser.id, pcd_list_reason: 'PCD Auto Recusa' };
  if (!await updateExcursion(id, patch)) return;
  await notifyAdmins('Lista PCD dispensada', `O transporte PCD da viagem de ${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'} foi dispensado pela unidade.`);
  await loadAgenda(); await loadNotifications(); renderAgenda(); renderPendencias(); closePcdListModal(); toast('✅ Transporte PCD dispensado; a excursão foi mantida.');
}

// A escola só pode corrigir a própria lista PCD que foi devolvida pelo Admin. O
// salvamento é feito por RPC para trocar todas as linhas de forma atômica, sem
// abrir permissão genérica de edição das listas das demais unidades.
async function openPcdCorrectionModal(id) {
  if (currentUser?.role !== 'escola') return;
  const trip = agenda.find((a) => a.id === id);
  if (!trip || trip.school_id !== currentUser.schoolId || trip.pcd_list_status !== 'rejeitada') return;
  pcdCorrectionTargetId = id;
  pcdCorrectionRows = await getExcursionPcdStudents(id);
  if (!pcdCorrectionRows.length) pcdCorrectionRows = [{ nome_aluno: '', documento_aluno: '', cadeirante: false, nome_apoio: '', documento_apoio: '' }];
  const info = document.getElementById('pcdCorrectionInfo');
  if (info) info.textContent = `${originName(trip)} → ${trip.destination} · ${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'}`;
  const reason = document.getElementById('pcdCorrectionReason');
  if (reason) reason.textContent = trip.pcd_list_reason || 'Revise os dados e reenvie a lista.';
  renderPcdCorrectionRows();
  document.getElementById('pcdCorrectionModal').classList.remove('hidden');
}
function closePcdCorrectionModal() {
  document.getElementById('pcdCorrectionModal').classList.add('hidden');
  pcdCorrectionTargetId = null; pcdCorrectionRows = [];
}
function renderPcdCorrectionRows() {
  const target = document.getElementById('pcdCorrectionRows'); if (!target) return;
  target.innerHTML = pcdCorrectionRows.map((p, i) => `
    <div class="rounded-xl border border-violet-100 bg-violet-50/40 p-3 grid gap-2 md:grid-cols-2">
      <label class="text-xs font-semibold text-slate-600">Estudante PCD<input value="${escapeHtml(p.nome_aluno)}" oninput="updatePcdCorrectionField(${i}, 'nome_aluno', this.value)" class="mt-1 w-full rounded-lg border bg-white px-2 py-2 text-sm" /></label>
      <label class="text-xs font-semibold text-slate-600">Documento do estudante<input value="${escapeHtml(p.documento_aluno)}" oninput="updatePcdCorrectionField(${i}, 'documento_aluno', this.value)" class="mt-1 w-full rounded-lg border bg-white px-2 py-2 text-sm" /></label>
      <label class="text-xs font-semibold text-slate-600">Apoio responsável<input value="${escapeHtml(p.nome_apoio)}" oninput="updatePcdCorrectionField(${i}, 'nome_apoio', this.value)" class="mt-1 w-full rounded-lg border bg-white px-2 py-2 text-sm" /></label>
      <label class="text-xs font-semibold text-slate-600">Documento do apoio<input value="${escapeHtml(p.documento_apoio)}" oninput="updatePcdCorrectionField(${i}, 'documento_apoio', this.value)" class="mt-1 w-full rounded-lg border bg-white px-2 py-2 text-sm" /></label>
      <label class="flex items-center gap-2 text-xs font-semibold text-slate-600"><input type="checkbox" ${p.cadeirante ? 'checked' : ''} onchange="updatePcdCorrectionField(${i}, 'cadeirante', this.checked)" /> Usuário de cadeira de rodas</label>
      <div class="flex items-end justify-end"><button onclick="removePcdCorrectionRow(${i})" class="rounded-lg px-2 py-2 text-xs font-semibold text-red-700 hover:bg-red-50">Remover</button></div>
    </div>`).join('');
}
function updatePcdCorrectionField(index, field, value) { if (pcdCorrectionRows[index]) pcdCorrectionRows[index][field] = value; }
function addPcdCorrectionRow() { pcdCorrectionRows.push({ nome_aluno: '', documento_aluno: '', cadeirante: false, nome_apoio: '', documento_apoio: '' }); renderPcdCorrectionRows(); }
function removePcdCorrectionRow(index) { pcdCorrectionRows.splice(index, 1); if (!pcdCorrectionRows.length) addPcdCorrectionRow(); else renderPcdCorrectionRows(); }
async function savePcdCorrection() {
  const id = pcdCorrectionTargetId;
  const rows = pcdCorrectionRows.map((p) => ({ nome_aluno: String(p.nome_aluno || '').trim(), documento_aluno: String(p.documento_aluno || '').trim(), cadeirante: !!p.cadeirante, nome_apoio: String(p.nome_apoio || '').trim(), documento_apoio: String(p.documento_apoio || '').trim() })).filter((p) => p.nome_aluno || p.documento_aluno || p.nome_apoio || p.documento_apoio);
  if (!id || !rows.length || rows.some((p) => !p.nome_aluno || !p.documento_aluno || !p.nome_apoio || !p.documento_apoio)) { toast('⚠️ Informe nome e documento do estudante PCD e do respectivo apoio em cada linha.', true); return; }
  if (sb) {
    const { error } = await sb.rpc('school_resubmit_pcd_list', { p_excursion_id: id, p_rows: rows });
    if (error) { toast('❌ Não foi possível reenviar a lista PCD: ' + error.message, true); return; }
  } else {
    const trip = agenda.find((a) => a.id === id); if (trip) { trip.pcd_students = rows; trip.pcd_list_status = 'enviada'; trip.pcd_list_reason = null; saveDemoData(); }
  }
  closePcdCorrectionModal(); await loadAgenda(); await loadNotifications(); renderAgenda(); renderPendencias();
  toast('✅ Lista PCD reenviada para conferência do Administrador.');
}

async function confirmRejeitarListagem() {
  if (listagemRejeitarDriverId) { await recusarListagemVeiculo(); return; }
  const id = listagemVeiculoTargetId;
  const trip = agenda.find((a) => a.id === id);
  if (!id || !trip) return;
  const comentario = (document.getElementById('listagemParecerComentario').value || '').trim();
  if (!comentario) { toast('⚠️ Informe o motivo da rejeição, pra escola saber o que corrigir.', true); return; }
  const ok = await updateExcursion(id, {
    listagem_status: 'rejeitada',
    listagem_parecer_por: currentUser.id,
    listagem_parecer_em: new Date().toISOString(),
    listagem_parecer_comentario: comentario,
  });
  if (!ok) return;
  await logDocHistory(id, 'rejeitado', null, null, comentario, 'listagem');
  await notifyRequester({ ...trip, listagem_parecer_comentario: comentario }, 'Listagem devolvida para correção', `A listagem da viagem para ${trip.destination || '-'} foi devolvida para correção. Motivo: ${comentario}`);
  if (trip.requester_email) await notifyRequesterEmail({ ...trip, listagem_parecer_comentario: comentario }, 'Bora Lá - correção da listagem de passageiros', buildRequesterRejectedEmail({ ...trip, listagem_parecer_comentario: comentario }), buildRequesterRejectedEmailHtml({ ...trip, listagem_parecer_comentario: comentario }));
  await loadAgenda(); await loadNotifications();
  renderAgenda();
  toast('🚫 Listagem rejeitada - o solicitante foi notificado para corrigir e reenviar.');
  closeListagemVeiculoModal();
}

// Tenta mandar o e-mail de verdade via Edge Function (Resend) - se não estiver
// configurada ou der erro, devolve false e preserva a mensagem para a própria tela.
async function tentarEnviarEmailAutomatico(to, subject, text, cc = '', html = '', opcoes = {}) {
  ultimoErroEnvioAutomatico = '';
  if (!sb) { ultimoErroEnvioAutomatico = 'O envio automático exige conexão com o Supabase.'; return false; }
  try {
    const { data: { session } } = await sb.auth.getSession();
    const url = localStorage.getItem('sb_url') || DEFAULT_SUPABASE_URL;
    const anonKey = localStorage.getItem('sb_key') || DEFAULT_SUPABASE_ANON_KEY;
    const resp = await fetch(`${url}/functions/v1/send-cooperativa-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session ? session.access_token : anonKey}`, apikey: anonKey },
      // permitirResposta: só nos e-mails às cooperativas (sem o aviso de "não responda").
      body: JSON.stringify({ to, subject, text, cc: cc || undefined, bcc: opcoes.bcc || undefined, html: html || undefined, permitirResposta: opcoes.permitirResposta === true || undefined }),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || json.error) ultimoErroEnvioAutomatico = json.error || `Falha no envio (HTTP ${resp.status}).`;
    return resp.ok && !json.error;
  } catch (err) {
    ultimoErroEnvioAutomatico = err?.message || String(err);
    return false;
  }
}

// Monta o corpo do e-mail pra cooperativa a partir da listagem por veículo já aceita -
// mesmo modelo do e-mail de ATF de sempre, só que com uma seção por veículo.
function buildListagemEmailBody(trip, driverIdsForCoop, grouped, files) {
  const destinoEnd = [trip.destination_address, trip.city].filter(Boolean).join(', ');
  const dataFmt = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const assinatura = 'Bora Lá - Excursões / Semed Nova Lima';
  const blocos = driverIdsForCoop.map((did) => {
    const v = driverVehicle(did);
    const d = drivers.find((x) => x.id === did);
    const rows = (grouped[did] || []).filter((p) => String(p.nome || '').trim());
    const arquivo = files.filter((f) => f.driver_id === did).at(-1);
    const cab = `Motorista: ${d ? d.name : '-'}${v?.plate ? ' — placa ' + v.plate : ''}${v?.capacity ? ' — ' + v.capacity + ' lugares' : ''}`;
    // LGPD: o e-mail leva só a contagem; nomes e documentos ficam no Bora Lá.
    if (rows.length) return `${cab}\nPassageiros neste veículo: ${rows.length}\nA listagem com nomes e documentos está no Bora Lá, em Pendências → ATF para emissão (botões PDF e Excel).`;
    if (arquivo) return `${cab}\nListagem de passageiros enviada em arquivo. A listagem com nomes e documentos está no Bora Lá, em Pendências → ATF para emissão (botões PDF e Excel).`;
    return `${cab}\n  (listagem não encontrada)`;
  }).join('\n\n');

  return `${saudacaoEmailBrasilia()}

Solicitamos a emissão de ATF para a viagem abaixo.

Unidade solicitante: ${requesterName(trip)}
Data: ${dataFmt}
Saída: ${horaComH(trip.departure_time)} | Retorno: ${horaComH(trip.return_time)}
Origem: ${originName(trip)}${originAddress(trip) ? ' → ' + originAddress(trip) : ''}
Destino: ${trip.destination || '-'}${destinoEnd ? ' → ' + destinoEnd : ''}

${blocos}

Pedimos, por gentileza, confirmação da emissão da ATF por esta aplicação ou em resposta a este e-mail.

${assinatura}`;
}
function buildListagemEmailHtml(trip, driverIdsForCoop, grouped, files) {
  const esc = (value) => escapeHtml(value ?? '-');
  const sm = (t) => t ? ` <span style="font-size:12px;color:#475569">→ ${esc(t)}</span>` : '';
  const destinoEnd = [trip.destination_address, trip.city].filter(Boolean).join(', ');
  const dataFmt = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const th = 'background:#e5e7eb;color:#111827;border:1px solid #cbd5e1;padding:7px;font-size:11px;text-align:left';
  const td = 'border:1px solid #cbd5e1;padding:6px';
  const blocos = driverIdsForCoop.map((did) => {
    const motorista = drivers.find((d) => d.id === did);
    const veiculo = driverVehicle(did);
    const rows = (grouped[did] || []).filter((p) => String(p.nome || '').trim());
    const arquivo = files.filter((f) => f.driver_id === did).at(-1);
    const cab = `<p style="margin:0"><strong>Motorista:</strong> ${esc(motorista?.name || '-')} &nbsp; <strong>Placa:</strong> ${esc(veiculo?.plate || '-')}${veiculo?.capacity ? ` &nbsp; ${esc(veiculo.capacity)} lugares` : ''}</p>`;
    // LGPD: o e-mail leva só a contagem; nomes e documentos ficam no Bora Lá.
    const ondeVer = '<p style="margin:4px 0 0">A listagem com nomes e documentos está no Bora Lá, em Pendências → ATF para emissão (botões PDF e Excel).</p>';
    if (rows.length) return `<section style="margin:16px 0">${cab}<p style="margin:0"><strong>Passageiros neste veículo:</strong> ${rows.length}</p>${ondeVer}</section>`;
    if (arquivo) return `<section style="margin:16px 0">${cab}<p style="margin:4px 0 0"><strong>Listagem de passageiros:</strong> enviada em arquivo.</p>${ondeVer}</section>`;
    return `<section style="margin:16px 0">${cab}<p style="margin:4px 0 0;color:#64748b">Listagem não encontrada.</p></section>`;
  }).join('');

  return `<div style="font-family:Arial,sans-serif;color:#0f172a;line-height:1.5;font-size:14px;max-width:820px"><p style="margin:0 0 10px">${saudacaoEmailBrasilia()}<br>Solicitamos a emissão de ATF para a viagem abaixo.</p><p style="margin:0 0 12px"><strong>Unidade solicitante:</strong> ${esc(requesterName(trip))}<br><strong>Data:</strong> ${esc(dataFmt)}<br><strong>Saída:</strong> ${esc(horaComH(trip.departure_time))} &nbsp;|&nbsp; <strong>Retorno:</strong> ${esc(horaComH(trip.return_time))}<br><strong>Origem:</strong> ${esc(originName(trip))}${sm(originAddress(trip))}<br><strong>Destino:</strong> ${esc(trip.destination || '-')}${sm(destinoEnd)}</p>${blocos}<p style="margin:16px 0 0">Pedimos, por gentileza, confirmação da emissão da ATF por esta aplicação ou em resposta a este e-mail.<br><strong>Bora Lá - Excursões / Semed Nova Lima</strong></p></div>`;
}

// Depois que o gestor aceita a listagem: tenta mandar automaticamente (Resend) pra cada
// cooperativa envolvida (pode ter mais de uma, se os veículos forem de cooperativas
// diferentes); quando não dá pra automatizar, cai pro mesmo modal manual de sempre,
// já pré-preenchido, pra conferir e clicar em enviar.
async function enviarListagemParaCooperativas(id) {
  const trip = agenda.find((a) => a.id === id);
  if (!trip) return;
  const driverIds = trip.driver_ids || [];
  if (!driverIds.length) return;

  const gruposPorCoop = {};
  driverIds.forEach((did) => {
    const d = drivers.find((x) => x.id === did);
    const coopId = (d && d.cooperativa_id) || '';
    (gruposPorCoop[coopId] = gruposPorCoop[coopId] || []).push(did);
  });
  const grupoIds = Object.keys(gruposPorCoop);
  const grouped = await getExcursionPassengersGrouped(id);
  const files = await listagemFilesForTrip(id);

  let precisaManual = false;
  for (const coopId of grupoIds) {
    const coop = cooperativaById(coopId || null);
    const driversDoGrupo = gruposPorCoop[coopId];
    const subject = buildCooperativaEmailSubject(trip, false);
    const body = buildListagemEmailBody(trip, driversDoGrupo, grouped, files);
    const html = buildListagemEmailHtml(trip, driversDoGrupo, grouped, files);
    const copiaSetor = appSettings.email_copia_setor || appSettings.remetente_email || '';
    const enviouAuto = coop && coop.email ? await tentarEnviarEmailAutomatico(coop.email, subject, body, copiaSetor, html, { permitirResposta: true }) : false;
    if (enviouAuto) {
      await updateExcursion(id, { cooperativa_email_sent_at: new Date().toISOString(), atf_cooperativa_enviado_em: new Date().toISOString(), atf_status: precisaListagemComNomesDocumentos(trip) ? 'aguardando' : trip.atf_status, cooperativa_email_last_error: null, situacao: 'envio_coop' });
      toast(`✉️ E-mail enviado automaticamente para ${coop.name}.`);
    } else if (!precisaManual) {
      await updateExcursion(id, { cooperativa_email_last_error: `Falha ao enviar para ${coop ? coop.email : 'cooperativa sem e-mail'}` });
      precisaManual = true;
      openCooperativaEmailModalPreenchido(id, coopId, subject, body, html);
    } else {
      toast(`ℹ️ Também envie manualmente para ${coop ? coop.name : 'a cooperativa correspondente'} (botão ✉️ na Agenda).`);
    }
  }
  const algumaCoopTemEmail = grupoIds.some((c) => { const coop = cooperativaById(c || null); return coop && coop.email; });
  if (algumaCoopTemEmail) {
    await updateExcursion(id, { envio_coop_data: fmtDate(new Date()), atf_cooperativa_enviado_em: new Date().toISOString(), atf_status: precisaListagemComNomesDocumentos(trip) ? 'aguardando' : trip.atf_status, situacao: 'envio_coop' });
    await loadAgenda();
    renderAgenda();
  }
}

// ============ ENVIAR PARA A COOPERATIVA (ATF ou transporte PCD) ============
// Não geramos a ATF - quem emite é a cooperativa. Aqui só preparamos um e-mail com os
// dados da viagem + a listagem, prontinho pra abrir no e-mail de quem estiver logado
// (imita exatamente o que já é feito manualmente hoje pelo setor de excursão).
async function reenviarListagemParaCooperativas(id) {
  if (!ehAgendaAdmin()) return;
  await openCooperativaEmailModal(id, 'atf');
}

async function openCooperativaEmailModal(id, preferredType = '', driverId = null) {
  emailTargetId = id;
  const trip = agenda.find((a) => a.id === id);
  if (!trip) return;

  const driverIds = trip.driver_ids || [];
  // Aprovação por veículo: cooperativa travada e somente a listagem daquele veículo.
  emailDriverFiltro = driverId && driverIds.includes(driverId) ? driverId : null;
  const defaultCoopId = (emailDriverFiltro ? driverCooperativaId(emailDriverFiltro) : (driverIds.length ? driverCooperativaId(driverIds[0]) : '')) || '';
  const copia = document.getElementById('emailCopiaSetor');
  if (copia) copia.value = appSettings.email_copia_setor || appSettings.remetente_email || '';

  populateCooperativaSelect('emailCooperativaId', defaultCoopId);
  const selCoop = document.getElementById('emailCooperativaId');
  if (selCoop) selCoop.disabled = !!emailDriverFiltro;

  const precisaPcd = (trip.pca_count || 0) > 0;
  const precisaAtf = precisaListagemComNomesDocumentos(trip);
  const tipo = document.getElementById('emailTipo');
  const tipoWrap = document.getElementById('emailTipoWrap');
  tipo.innerHTML = `${precisaPcd ? '<option value="pcd">Transporte adaptado PCD</option>' : ''}${precisaAtf ? '<option value="atf">Solicitação de ATF</option>' : ''}`;
  tipoWrap.classList.toggle('hidden', !(precisaPcd && precisaAtf));
  tipo.value = preferredType && [...tipo.options].some((option) => option.value === preferredType) ? preferredType : (precisaPcd ? 'pcd' : 'atf');
  await onEmailTipoChange();

  onEmailCooperativaChange();
  document.getElementById('cooperativaEmailModal').classList.remove('hidden');
}
function closeCooperativaEmailModal() { document.getElementById('cooperativaEmailModal').classList.add('hidden'); emailTargetId = null; emailHtmlBody = ''; emailDriverFiltro = null; const sel = document.getElementById('emailCooperativaId'); if (sel) sel.disabled = false; }
// Motoristas/veículos incluídos no e-mail de ATF (um veículo ou todos da cooperativa escolhida).
function idsEmailCoop(trip) {
  if (emailDriverFiltro) return [emailDriverFiltro];
  const coopId = document.getElementById('emailCooperativaId')?.value || '';
  return (trip.driver_ids || []).filter((did) => !coopId || driverCooperativaId(did) === coopId);
}
// Abre o mesmo modal de sempre, mas já com assunto/corpo prontos (usado como fallback
// manual quando o e-mail automático da listagem por veículo não está configurado/falha).
function openCooperativaEmailModalPreenchido(id, coopId, subject, body, html = '') {
  emailTargetId = id;
  emailDriverFiltro = null;
  emailHtmlBody = html;
  populateCooperativaSelect('emailCooperativaId', coopId || '');
  document.getElementById('emailAssunto').value = subject;
  document.getElementById('emailCorpo').value = body;
  document.getElementById('emailTipoWrap').classList.add('hidden');
  document.getElementById('emailTipo').innerHTML = '<option value="atf">Solicitação de ATF</option>';
  document.getElementById('emailTipo').value = 'atf';
  const copia = document.getElementById('emailCopiaSetor');
  if (copia) copia.value = appSettings.email_copia_setor || appSettings.remetente_email || '';
  onEmailCooperativaChange();
  document.getElementById('cooperativaEmailModal').classList.remove('hidden');
}
function onEmailCooperativaChange() {
  const coop = cooperativaById(document.getElementById('emailCooperativaId').value);
  document.getElementById('emailCooperativaAviso').classList.toggle('hidden', !coop || !!coop.email);
  renderCooperativaEmailPreview();
  if (emailTargetId && document.getElementById('emailTipo')?.value === 'atf') onEmailTipoChange();
}

async function onEmailTipoChange() {
  const trip = agenda.find((a) => a.id === emailTargetId);
  if (!trip) return;
  const tipo = document.getElementById('emailTipo').value || ((trip.pca_count || 0) > 0 ? 'pcd' : 'atf');
  document.getElementById('emailAssunto').value = buildCooperativaEmailSubject(trip, tipo === 'pcd');
  if (tipo === 'pcd') {
    const pcdStudents = await getExcursionPcdStudents(trip.id);
    document.getElementById('emailCorpo').value = buildPcdEmailBody(trip, pcdStudents);
    emailHtmlBody = coopEmailComCabecalho('Transporte adaptado PCD', buildPcdEmailHtml(trip, pcdStudents));
    renderCooperativaEmailPreview();
    return;
  }
  const ids = idsEmailCoop(trip);
  const grouped = await getExcursionPassengersGrouped(trip.id);
  const files = await listagemFilesForTrip(trip.id);
  document.getElementById('emailCorpo').value = buildListagemEmailBody(trip, ids, grouped, files);
  emailHtmlBody = coopEmailComCabecalho('Solicitação de ATF', buildListagemEmailHtml(trip, ids, grouped, files));
  renderCooperativaEmailPreview();
}

// Cabeçalho com a logo (mesmo modelo do e-mail "Confirmação de viagens").
// Padrão visual dos e-mails (logo, título, linha verde, saudação e assinatura).
function emailPadraoHtml(titulo, corpoHtml) {
  return `<div style="max-width:720px;font-family:Arial,sans-serif;color:#0f172a;line-height:1.5;font-size:14px"><table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse"><tr><td style="width:46px;padding:0 10px 8px 0;vertical-align:middle"><img src="${escapeHtml(notificacaoViagensFaviconUrl())}" width="42" height="42" alt="Bora Lá" style="display:block;width:42px;height:42px;border:0"></td><td style="padding:0 0 8px;vertical-align:middle"><div style="font-size:18px;font-weight:700">Bora Lá | ${escapeHtml(titulo)}</div><div style="font-size:11px;color:#475569">SEMED Nova Lima</div></td></tr></table><div style="height:3px;background:#16a34a;margin:3px 0 16px"></div><p style="margin:0 0 12px">${saudacaoEmailBrasilia()}</p>${corpoHtml}<p style="margin:18px 0 0">Bora Lá - Excursões / Semed Nova Lima</p></div>`;
}
function coopEmailComCabecalho(titulo, corpoHtml) {
  return `<div style="max-width:820px;font-family:Arial,sans-serif;color:#0f172a;line-height:1.45"><table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse"><tr><td style="width:46px;padding:0 10px 8px 0;vertical-align:middle"><img src="${escapeHtml(notificacaoViagensFaviconUrl())}" width="42" height="42" alt="Bora Lá" style="display:block;width:42px;height:42px;border:0"></td><td style="padding:0 0 8px;vertical-align:middle"><div style="font-size:18px;font-weight:700">Bora Lá | ${escapeHtml(titulo)}</div><div style="font-size:11px;color:#475569">SEMED Nova Lima</div></td></tr></table><div style="height:3px;background:#16a34a;margin:3px 0 14px"></div>${corpoHtml}</div>`;
}

function buildPcdEmailHtml(trip, pcdStudents) {
  const esc = (v) => escapeHtml(v ?? '-');
  const destinoCompleto = trip.destination_address
    ? `${trip.destination}, ${trip.destination_address}${trip.city ? ', ' + trip.city : ''}`
    : `${trip.destination}${trip.city ? ', ' + trip.city : ''}`;
  const dataHora = `${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }) : '-'} — ${horaComH(trip.departure_time)} às ${horaComH(trip.return_time)}`;
  // LGPD: o e-mail leva só a contagem; nomes, documentos e apoios ficam no Bora Lá.
  const qtdPcd = (pcdStudents || []).length;
  const qtdCadeirante = (pcdStudents || []).filter((p) => p.cadeirante).length;
  const resumoPcd = qtdPcd
    ? `<p style="margin:0 0 6px"><strong>Estudantes PCD:</strong> ${qtdPcd}${qtdCadeirante ? ` (${qtdCadeirante} em cadeira de rodas)` : ''}</p><p style="margin:0">Nomes, documentos e apoios estão no Bora Lá, em Pendências → Transporte e listagem PCD (botões PDF e Excel).</p>`
    : `<p style="margin:0;color:#64748b">Nenhum estudante cadastrado ainda - edite a solicitação antes de enviar.</p>`;
  return `<p style="margin:0 0 10px">${saudacaoEmailBrasilia()}</p><p style="margin:0 0 10px">Solicitamos o transporte adaptado para o atendimento abaixo:</p><p style="margin:0 0 12px"><strong>Unidade solicitante:</strong> ${esc(requesterName(trip))}<br><strong>Data e horário:</strong> ${esc(dataHora)}<br><strong>Origem:</strong> ${esc(originName(trip))} — ${esc(originAddress(trip) || '-')}<br><strong>Destino:</strong> ${esc(destinoCompleto)}</p>${resumoPcd}<p style="margin:12px 0 0">Pedimos a confirmação do atendimento e, se disponível, a indicação do veículo e motorista responsáveis.</p><p style="margin:16px 0 0">Atenciosamente,<br>Bora Lá - Excursões / Semed Nova Lima</p>`;
}

function renderCooperativaEmailPreview() {
  const coop = cooperativaById(document.getElementById('emailCooperativaId')?.value || '');
  const copia = document.getElementById('emailCopiaSetor')?.value || '';
  const dest = document.getElementById('emailDestinatarios');
  if (dest) dest.innerHTML = coop?.email
    ? `${escapeHtml(coop.email)}${copia ? `<br><span class="text-slate-500">cc: ${escapeHtml(copia)}</span>` : ''}`
    : '<span class="text-amber-700">Cooperativa sem e-mail cadastrado</span>';
  const prev = document.getElementById('emailMensagemPreview');
  if (prev) prev.innerHTML = emailHtmlBody || `<pre class="whitespace-pre-wrap text-xs">${escapeHtml(document.getElementById('emailCorpo')?.value || '')}</pre>`;
}

function buildCooperativaEmailSubject(trip, isPcd) {
  const dataFmt = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '';
  return isPcd
    ? `Transporte PCD - ${schoolName(trip.school_id)}_${dataFmt}`
    : `Solicitação de ATF - ${trip.destination} - ${dataFmt}`;
}

// Modelo real usado pelo setor (transporte PCD/veículo adaptado - vale pra qualquer
// destino, mesmo dentro de Nova Lima, e não depende de motorista cadastrado no sistema).
function buildPcdEmailBody(trip, pcdStudents) {
  const destinoCompleto = trip.destination_address
    ? `${trip.destination}, ${trip.destination_address}${trip.city ? ', ' + trip.city : ''}`
    : `${trip.destination}${trip.city ? ', ' + trip.city : ''}`;
  // LGPD: o e-mail leva só a contagem; nomes, documentos e apoios ficam no Bora Lá.
  const qtdCadeirante = (pcdStudents || []).filter((p) => p.cadeirante).length;
  const listagem = (pcdStudents && pcdStudents.length)
    ? `Estudantes PCD: ${pcdStudents.length}${qtdCadeirante ? ` (${qtdCadeirante} em cadeira de rodas)` : ''}\nNomes, documentos e apoios estão no Bora Lá, em Pendências → Transporte e listagem PCD (botões PDF e Excel).`
    : '(nenhum aluno cadastrado ainda - edite a solicitação antes de enviar)';
  const assinatura = 'Bora Lá - Excursões / Semed Nova Lima';
  return `${saudacaoEmailBrasilia()}

Solicitamos o transporte adaptado para o atendimento abaixo:

Unidade solicitante: ${requesterName(trip)}
Data e horário: ${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }) : '-'} — ${horaComH(trip.departure_time)} às ${horaComH(trip.return_time)}
Origem: ${originName(trip)} — ${originAddress(trip) || '-'}
Destino: ${destinoCompleto}

Estudante(s) PCD e apoio(s):
${listagem}

Pedimos a confirmação do atendimento e, se disponível, a indicação do veículo e motorista responsáveis.

Atenciosamente,
${assinatura}`;
}

// Rascunho nosso (não recebemos um modelo real desse - só o de PCD) para o pedido de
// ATF de uma excursão comum pra fora de Nova Lima. Ajustável no próprio modal antes
// de enviar, ou me avise se tiver um modelo diferente pra eu adaptar.
function buildAtfEmailBody(trip, passengers, driverNames) {
  const destinoCompleto = trip.destination_address
    ? `${trip.destination}, ${trip.destination_address}${trip.city ? ', ' + trip.city : ''}`
    : `${trip.destination}${trip.city ? ', ' + trip.city : ''}`;
  const dataFmt = trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const totalPax = passengers.filter((p) => String(p.nome || '').trim()).length;
  const listagem = passengers.length
    ? passengers.map((p, i) => `${i + 1}. ${p.nome}${p.documento ? ' - ' + p.documento : ''}`).join('\n')
    : '(listagem de passageiros ainda não cadastrada - use o botão "📋 Lista" antes de enviar)';
  const assinatura = 'Bora Lá - Excursões / Semed Nova Lima';
  return `${saudacaoEmailBrasilia()}

Solicita-se a emissão de ATF para a excursão abaixo:

Unidade: ${requesterName(trip)}
Endereço: ${requesterAddress(trip)}
Destino: ${destinoCompleto}
Data: ${dataFmt}
Saída: ${hhmm(trip.departure_time)} - Retorno: ${hhmm(trip.return_time)}
Motorista(s): ${driverNames.length ? driverNames.join(', ') : '(a definir)'}
Nº de passageiros: ${totalPax}

Listagem:
${listagem}

Gentileza acusar o recebimento.

${assinatura}`;
}

function copyEmailText() {
  const texto = document.getElementById('emailCorpo').value;
  navigator.clipboard.writeText(texto).then(
    () => toast('📋 Texto copiado! Cole no seu e-mail.'),
    () => toast('⚠️ Não foi possível copiar automaticamente - selecione e copie o texto manualmente.', true)
  );
}

async function sendCooperativaEmail(somenteAbrirEmail = false) {
  const coop = cooperativaById(document.getElementById('emailCooperativaId').value);
  if (!coop) { toast('⚠️ Selecione a cooperativa.', true); return; }
  if (!coop.email) { toast('⚠️ Essa cooperativa não tem e-mail cadastrado (tela Cooperativas).', true); return; }

  const assunto = document.getElementById('emailAssunto').value;
  const corpo = document.getElementById('emailCorpo').value;
  const copiaSetor = appSettings.email_copia_setor || appSettings.remetente_email || '';
  // "Abrir e-mail" só abre o programa de e-mail; "Enviar pela aplicação" tenta o envio automático.
  const enviou = somenteAbrirEmail ? false : await tentarEnviarEmailAutomatico(coop.email, assunto, corpo, copiaSetor, emailHtmlBody, { permitirResposta: document.getElementById('emailTipo')?.value !== 'pcd' });
  if (!enviou) {
    const mailto = `mailto:${encodeURIComponent(coop.email)}?cc=${encodeURIComponent(copiaSetor)}&subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo)}`;
    window.open(mailto, '_blank');
  }

  const trip = agenda.find((a) => a.id === emailTargetId);
  const isPcd = document.getElementById('emailTipo').value === 'pcd';
  // ATF: registra o envio em cada veículo incluído no e-mail.
  let lvPatch = {};
  if (!isPcd && trip) {
    const agoraEnvio = new Date().toISOString();
    const mapa = lvGarantir(trip);
    idsEmailCoop(trip).forEach((did) => {
      const jaAceita = mapa[did]?.atf === 'aceita';
      mapa[did] = { ...mapa[did], coop_enviado_em: agoraEnvio, coop_id: coop.id, ...(jaAceita ? {} : { atf: null, atf_em: null }) };
    });
    lvPatch = { listagem_veiculos: mapa };
  }
  const ok = await updateExcursion(emailTargetId, {
    ...lvPatch,
    envio_coop_data: fmtDate(new Date()),
    ...(isPcd ? { pcd_cooperativa_enviado_em: new Date().toISOString(), pcd_coop_id: coop.id } : { atf_cooperativa_enviado_em: new Date().toISOString(), atf_status: trip && precisaListagemComNomesDocumentos(trip) ? 'aguardando' : trip?.atf_status }),
    situacao: 'envio_coop'
  });
  if (ok && trip) {
    // C9: aviso no sino dos agentes da cooperativa.
    const qtdVeic = isPcd ? 0 : idsEmailCoop(trip).length;
    notificarGrupo('cooperativa', trip.id, isPcd ? 'Novo pedido de transporte PCD' : 'Novo pedido de ATF',
      `${trip.destination || '-'} · ${trip.trip_date ? new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-'}${qtdVeic ? ` · ${qtdVeic} veículo(s)` : ''}`, coop.id).catch(() => {});
  }
  if (ok) { await loadAgenda(); renderAgenda(); }
  closeCooperativaEmailModal();
  toast(enviou ? '✉️ E-mail enviado à cooperativa, com cópia para o setor.' : '✉️ E-mail preparado com cópia para o setor. Confira e clique em enviar no seu programa de e-mail.');
}

// Atribuição de motorista(s): cada motorista dirige sempre o próprio veículo, então
// não existe mais um dropdown separado de veículo - a capacidade já vem junto do nome.
function openAssignModal(id) {
  assignTargetId = id;
  const trip = agenda.find((a) => a.id === id);
  assignTargetTotalPax = trip ? totalPassengers(trip) : 0;
  const currentIds = (trip && trip.driver_ids) || [];
  const list = document.getElementById('assignMotoristasList');
  const ativos = drivers.filter((d) => d.active !== false);
  list.innerHTML = ativos.length
    ? ativos.map((d) => {
        const v = driverVehicle(d.id);
        const capTxt = v ? `${v.capacity} lugares${v.plate ? ' · ' + v.plate : ''}` : 'sem veículo vinculado';
        return `
          <label class="flex items-center gap-3 rounded-lg border border-slate-100 px-3 py-2 text-sm hover:bg-slate-50">
            <input type="checkbox" value="${d.id}" ${currentIds.includes(d.id) ? 'checked' : ''} onchange="updateAssignCapacidade()" class="assign-driver-check" />
            <span class="grid flex-1 gap-0.5"><strong>${escapeHtml(d.name)}</strong><span class="text-xs text-slate-600"><strong>Capacidade:</strong> ${escapeHtml(capTxt)}</span><span class="text-xs text-slate-500"><strong>Cooperativa:</strong> ${escapeHtml(cooperativaName(d) || '—')}</span></span>
          </label>`;
      }).join('')
    : '<p class="text-sm text-slate-500">Nenhum motorista ativo cadastrado.</p>';
  updateAssignCapacidade();
  document.getElementById('assignModal').classList.remove('hidden');
}

function updateAssignCapacidade() {
  const ids = Array.from(document.querySelectorAll('.assign-driver-check:checked')).map((el) => el.value);
  const el = document.getElementById('assignCapacidadeTotal');
  const cap = totalCapacity(ids);
  if (!ids.length) { el.innerHTML = ''; return; }
  const trip = agenda.find((a) => a.id === assignTargetId);
  const unicaViaturaInterna = viagemInteiraEmNovaLima(trip) && ids.length === 1;
  const insuficiente = cap < assignTargetTotalPax;
  const viagens = unicaViaturaInterna ? numeroViagensIndicadas(trip, ids) : 1;
  el.innerHTML = `<span class="${insuficiente && !unicaViaturaInterna ? 'text-red-600 font-medium' : 'text-slate-600'}">`
    + `Capacidade total selecionada: ${cap} lugares (viagem tem ${assignTargetTotalPax} passageiro${assignTargetTotalPax === 1 ? '' : 's'})`
    + `${unicaViaturaInterna ? ` • <strong>Número de viagens: ${String(viagens).padStart(2, '0')}</strong>${viagens > 1 ? ' (idas e voltas pelo mesmo veículo)' : ''}` : ''}`
    + `${insuficiente && !unicaViaturaInterna ? ' - ⚠️ Lugares insuficientes!' : ''}</span>`;
}

function closeAssignModal() { document.getElementById('assignModal').classList.add('hidden'); assignTargetId = null; }

async function confirmAssign() {
  const ids = Array.from(document.querySelectorAll('.assign-driver-check:checked')).map((el) => el.value);
  const cap = totalCapacity(ids);
  const tripParaEscala = agenda.find((a) => a.id === assignTargetId);
  if (!tripParaEscala) return;
  const unicaViaturaInterna = viagemInteiraEmNovaLima(tripParaEscala) && ids.length === 1;
  // Sem nenhuma seleção é uma remoção deliberada da escala, não uma tentativa
  // de transportar passageiros com capacidade zero.
  if (ids.length > 0 && cap < assignTargetTotalPax && !unicaViaturaInterna) {
    toast(`⚠️ Lugares insuficientes: ${assignTargetTotalPax} passageiros e só ${cap} lugares nos veículos selecionados. Adicione outro motorista/veículo.`, true);
    return;
  }

  if (sb) {
    // A RPC troca toda a escala numa transação única. É mais segura do que
    // deletar e inserir no navegador em duas requisições separadas.
    const { error } = await sb.rpc('admin_set_excursion_drivers', { p_excursion_id: assignTargetId, p_driver_ids: ids });
    // Compatibilidade temporária enquanto a migration ainda não foi executada:
    // mantém o método antigo somente se a RPC ainda não existir no projeto.
    const rpcAusente = error && (error.code === 'PGRST202' || /admin_set_excursion_drivers|function.*does not exist/i.test(error.message || ''));
    if (error && !rpcAusente) { toast('❌ Não foi possível atribuir motoristas: ' + error.message, true); return; }
    if (rpcAusente) {
      const { error: delErr } = await sb.from('excursion_drivers').delete().eq('excursion_id', assignTargetId);
      if (delErr) { toast('❌ Erro ao atualizar motoristas: ' + delErr.message, true); return; }
      if (ids.length) {
        const { error: insErr } = await sb.from('excursion_drivers').insert(ids.map((driver_id) => ({ excursion_id: assignTargetId, driver_id })));
        if (insErr) { toast('❌ Erro ao atribuir motoristas: ' + insErr.message, true); return; }
      }
    }
  }

  const jaAprovada = tripParaEscala.admin_decision === 'aprovada';
  const patch = {
    assigned_driver_id: ids[0] || null, // mantido só por compatibilidade
  };
  // A escala só altera situação, ATF e publicação quando a decisão administrativa
  // já foi aprovada. Antes disso ela fica preparada, invisível fora do Admin.
  if (jaAprovada) Object.assign(patch, ids.length ? {
    status: 'approved', approved_by: currentUser.id, approved_at: new Date().toISOString(),
    situacao: precisaListagemComNomesDocumentos(tripParaEscala) ? 'sem_listagem' : 'aprovada',
    atf_status: precisaListagemComNomesDocumentos(tripParaEscala) ? 'nao_emitida' : 'nao_precisa',
  } : {
    // A decisão permanece aprovada, mas sem motorista a viagem volta a aguardar escala.
    situacao: 'aguarda_motorista',
  });
  if (!sb) patch.driver_ids = ids;

  const ok = await updateExcursion(assignTargetId, patch);
  if (ok) {
    const tripAtual = { ...tripParaEscala, ...patch, driver_ids: ids };
    const precisaLista = jaAprovada && ids.length > 0 && precisaListagemComNomesDocumentos(tripAtual);
    if (precisaLista) {
      const extra = {};
      const solicitanteExterno = tripAtual.solicitation_type === 'agendamento' || !tripAtual.school_id;
      if (solicitanteExterno) {
        extra.passenger_access_token = tripAtual.passenger_access_token || gerarTokenAcessoPassageiros();
        extra.passenger_access_status = 'aberto';
        extra.passenger_access_submitted_at = null;
      } else {
        extra.listagem_status = 'nao_enviada';
        const perfilEscola = allProfiles.find(p => p.role === 'escola' && p.school_id === tripAtual.school_id && p.active !== false);
        if (perfilEscola?.email) extra.requester_email = perfilEscola.email;
      }
      await updateExcursion(assignTargetId, extra);
      const atualizado = { ...tripAtual, ...extra };
      await notifyRequester(atualizado, 'Lista de passageiros liberada', 'A viagem foi aprovada e o motorista foi atribuído. Preencha a listagem de passageiros.');
      if (atualizado.requester_email) {
        const base = location.href.split('#')[0].replace(/[^/]*$/, '');
        const link = (atualizado.solicitation_type === 'agendamento' || !atualizado.school_id) && atualizado.passenger_access_token
          ? `${base}passageiros.html?token=${encodeURIComponent(atualizado.passenger_access_token)}`
          : '';
        const sent = await notifyRequesterEmail(atualizado, 'Bora Lá - preencher listagem de passageiros', buildRequesterPassengerEmail(atualizado, link), buildRequesterPassengerEmailHtml(atualizado, link));
        if (sent) await updateExcursion(assignTargetId, { passenger_access_notified_at: new Date().toISOString() });
      }
    }
    await loadAgenda(); await loadNotifications(); renderAgenda(); renderDashboard();
    const voltas = numeroViagensIndicadas(tripAtual, ids);
    if (jaAprovada && ids.length) await notifyAssignedDrivers(tripAtual, 'Escala atualizada', 'Sua escala confirmada foi atualizada pelo Administrador.');
    const mensagemEscala = ids.length === 0
      ? '✅ Motorista(s) removido(s). A viagem permanece aprovada e está aguardando nova atribuição.'
      : (jaAprovada ? '✅ Motorista(s) atribuído(s) e escala publicada!' : '✅ Motorista(s) atribuído(s). A escala permanecerá interna até a aprovação administrativa.');
    toast(mensagemEscala + (ids.length && voltas > 1 ? ` Número de viagens do veículo: ${String(voltas).padStart(2, '0')}.` : '') + (precisaLista ? ' A listagem de passageiros foi liberada.' : ''));
  }
  closeAssignModal();
}

async function startTransit(id) {
  const ok = await updateExcursion(id, { status: 'in_transit' });
  if (ok) { await loadAgenda(); renderAgenda(); renderDashboard(); toast('🚌 Viagem iniciada!'); }
}
async function completeTrip(id) {
  const ok = await updateExcursion(id, { status: 'completed' });
  if (ok) { await loadAgenda(); renderAgenda(); renderDashboard(); toast('🏁 Viagem concluída!'); }
}

// ============ WIZARD (NOVA SOLICITAÇÃO) ============
function openSolicitacaoScreen() {
  const avisoEscola = document.getElementById('solicitacaoAvisoEscola');
  if (avisoEscola) { avisoEscola.innerHTML = `<b>Importante:</b> ${escapeHtml(dicaTexto('solicitacao_aviso'))}`; avisoEscola.classList.toggle('hidden', currentUser?.role !== 'escola'); }
  const dicaAnt = document.getElementById('dicaAntecedencia'); if (dicaAnt) dicaAnt.innerHTML = solicitacaoSemTravaAdmin() ? '' : dicaHtml('solicitacao_antecedencia');
  populateEscolaSelect();
  populateAgendamentoDestinoSelect();
  aplicarRecorrenciaPorPerfil();
  resetWizard();
  if (currentUser?.role === 'pedagogia' && !allProfiles.length) loadAllProfiles().then(renderValidadorWizard).catch(() => {});
  // Renderiza imediatamente com a escola do perfil logado. A configuração dinâmica
  // chega depois, sem trocar a tela temporariamente pelo estado do administrador.
  loadValidationConfig().then(() => { populatePublicoAlvoWizard(); renderValidadorWizard(); }).catch(() => {});
  prepararWizardPedagogia();
}
// Pedagogia registra para qualquer unidade: escolhe a validação (setor ou validador) e
// a proposta (anexar agora ou solicitar à unidade). Sem aporte financeiro.
function prepararWizardPedagogia() {
  const ped = currentUser?.role === 'pedagogia';
  document.getElementById('wValidacaoPedagogiaBox')?.classList.toggle('hidden', !ped);
  document.getElementById('wPropostaPedagogiaOpcoes')?.classList.toggle('hidden', !ped);
  document.getElementById('wAporteBox')?.classList.toggle('hidden', ped);
  if (ped) { const fin = document.getElementById('wFinanceRequested'); if (fin) { fin.checked = false; fin.dispatchEvent(new Event('change')); } }
  const alvo = document.getElementById('wPublicoAlvo');
  if (alvo && !alvo.dataset.validadorHook) { alvo.dataset.validadorHook = '1'; alvo.addEventListener('change', renderValidadorWizard); }
  const setor = document.querySelector('input[name="wValidacaoModo"][value="setor"]'); if (setor) setor.checked = true;
  const anexar = document.querySelector('input[name="wPropostaModo"][value="anexar"]'); if (anexar) anexar.checked = true;
  renderValidadorWizard();
}
function setorDoPublicoWizard() {
  const alvo = document.getElementById('wPublicoAlvo')?.value || '';
  return validationTargets.find((t) => t.id === alvo)?.default_sector_id || null;
}
function renderValidadorWizard() {
  const sel = document.getElementById('wValidadorEspecifico'); if (!sel) return;
  const setor = setorDoPublicoWizard();
  const ids = new Set(validatorSectorAssignments.filter((v) => !setor || v.sector_id === setor).map((v) => v.profile_id));
  const lista = allProfiles.filter((p) => p.role === 'pedagogia' && p.active !== false && (ids.has(p.id) || p.id === currentUser?.id));
  const nomeSetor = validationSectors.find((x) => x.id === setor)?.name || 'setor do público-alvo';
  const info = document.getElementById('wValidacaoSetorInfo'); if (info) info.textContent = `${nomeSetor}: qualquer validador do setor analisa`;
  const atual = sel.value;
  sel.innerHTML = lista.length ? lista.sort((a, b) => (a.id === currentUser?.id) - (b.id === currentUser?.id) || String(a.full_name || a.email).localeCompare(String(b.full_name || b.email), 'pt-BR'))
    .map((p) => `<option value="${p.id}">${escapeHtml(p.id === currentUser?.id ? `Eu mesma(o) — ${p.full_name || p.email}` : `${p.full_name || p.email} — ${nomeSetor}`)}</option>`).join('')
    : '<option value="">Nenhum validador no setor</option>';
  if ([...sel.options].some((o) => o.value === atual)) sel.value = atual;
  sel.disabled = document.querySelector('input[name="wValidacaoModo"]:checked')?.value !== 'validador';
}

function aplicarRecorrenciaPorPerfil() {
  const escola = ['escola', 'pedagogia'].includes(currentUser?.role);
  document.querySelectorAll('[data-recorrencia-continuada]').forEach((el) => el.classList.toggle('hidden', escola));
  const selecionada = document.querySelector('input[name="wRecorrencia"]:checked');
  if (escola && selecionada && ['semanal', 'quinzenal', 'mensal'].includes(selecionada.value)) {
    const unico = document.querySelector('input[name="wRecorrencia"][value="unico"]');
    if (unico) unico.checked = true;
  }
}

function populatePublicoAlvoWizard() {
  const select = document.getElementById('wPublicoAlvo');
  if (!select || !validationTargets.length) return;
  select.innerHTML = '<option value="">— selecione —</option>' + validationTargets.filter((t) => t.active !== false).map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
}
function publicoAlvoLabel(value) {
  return validationTargets.find((t) => t.id === value)?.name || PUBLICO_ALVO_LABELS[value] || '-';
}

function populateEscolaSelect() {
  const sel = document.getElementById('wEscola');
  if (!sel) return;

  const visiveis = schools.filter((s) => s.active !== false || s.id === currentUser.schoolId);
  sel.innerHTML = (currentUser.role === 'escola' ? '' : '<option value="">— Selecione a unidade —</option>') + visiveis.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}${s.acronym ? ' — ' + escapeHtml(s.acronym) : ''}</option>`).join('')
    + (currentUser.role === 'pedagogia' ? '' : '<option value="__outra__">Outra (não cadastrada)</option>');
  if (currentUser.role === 'escola' && currentUser.schoolId) {
    sel.value = currentUser.schoolId;
    sel.disabled = true;
  } else {
    sel.disabled = false;
  }
  onWEscolaChange();
}

function getTipoSolicitacaoWizard() {
  return document.querySelector('input[name="wTipoSolicitacao"]:checked')?.value || 'excursao';
}

function onWTipoSolicitacaoChange() {
  const tipo = getTipoSolicitacaoWizard();
  const isAgendamento = tipo === 'agendamento';

  const origemBox = document.getElementById('wAgendamentoOrigemBox');
  const destinoNormalBox = document.getElementById('wDestinoNormalBox');
  const destinoAgendamentoBox = document.getElementById('wDestinoAgendamentoBox');
  const destinoTitulo = document.getElementById('wDestinoTitulo');

  if (origemBox) origemBox.classList.toggle('hidden', !isAgendamento);
  if (destinoNormalBox) destinoNormalBox.classList.toggle('hidden', isAgendamento);
  if (destinoAgendamentoBox) destinoAgendamentoBox.classList.toggle('hidden', !isAgendamento);
  if (destinoTitulo) destinoTitulo.textContent = isAgendamento ? 'Destino do agendamento' : 'Destino da excursão';

  if (isAgendamento) {
    populateAgendamentoDestinoSelect();
    const escolaId = document.getElementById('wEscola')?.value;
    if (escolaId && escolaId !== '__outra__') {
      const destino = document.getElementById('wDestinoEscola');
      if (destino) {
        destino.value = escolaId;
        onWDestinoEscolaChange();
      }
    }
  }
}

function populateAgendamentoDestinoSelect() {
  const sel = document.getElementById('wDestinoEscola');
  if (!sel) return;

  const visiveis = schools.filter((s) => s.active !== false);
  sel.innerHTML = '<option value="">— selecione a escola de destino —</option>' +
    visiveis.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');

  const escolaSelecionada = document.getElementById('wEscola')?.value;
  if (escolaSelecionada && escolaSelecionada !== '__outra__' && visiveis.some((s) => s.id === escolaSelecionada)) {
    sel.value = escolaSelecionada;
  }
  onWDestinoEscolaChange();
}

function onWDestinoEscolaChange() {
  const select = document.getElementById('wDestinoEscola');
  const endereco = document.getElementById('wDestinoEscolaEndereco');
  if (!select || !endereco) return;

  const escola = schools.find((s) => s.id === select.value);
  endereco.value = escola?.address || '';

  const cidade = document.getElementById('wCidadeAgendamento');
  if (cidade) cidade.value = escola?.city || '';
}

function onWEscolaChange() {
  const escolaEl = document.getElementById('wEscola');
  if (!escolaEl) return;

  const isOutra = escolaEl.value === '__outra__';
  const escola = schools.find((s) => s.id === escolaEl.value);
  const sigla = document.getElementById('wUnidadeSigla');
  if (sigla) sigla.value = isOutra ? (document.getElementById('wOutraSigla')?.value || '').toUpperCase() : (escola?.acronym || '');
  const outraBox = document.getElementById('wOutraBox');
  if (outraBox) outraBox.classList.toggle('hidden', !isOutra);

  if (getTipoSolicitacaoWizard() === 'agendamento' && !isOutra) {
    const destino = document.getElementById('wDestinoEscola');
    if (destino) {
      destino.value = escolaEl.value;
      onWDestinoEscolaChange();
    }
  }
}

function onWRecorrenciaChange() {
  const recorrencia = document.querySelector('input[name="wRecorrencia"]:checked').value;
  const datasEspecificas = recorrencia === 'datas_adicionais';
  document.getElementById('wRecorrenciaDetalhes').classList.toggle('hidden', recorrencia === 'unico');
  document.getElementById('wRecorrenciaPadrao')?.classList.toggle('hidden', datasEspecificas);
  document.getElementById('wRecorrenciaFimWrap')?.classList.toggle('hidden', datasEspecificas);
  document.getElementById('wDatasAdicionaisBox')?.classList.toggle('hidden', !datasEspecificas);
  if (!datasEspecificas) limparDatasAdicionais();
  if (datasEspecificas && !selectedRecurrenceDates().length) addRecurrenceDateField();
}

function toggleFinanceFields() {
  document.getElementById('wFinanceFields')?.classList.toggle('hidden', !document.getElementById('wFinanceRequested')?.checked);
}

let financeItemsPadraoHtml = null;
function addFinanceItemRow() {
  const box = document.getElementById('wFinanceItems');
  if (!box) return;
  const row = document.createElement('div');
  row.className = 'grid grid-cols-[minmax(0,1fr)_104px_116px_24px] gap-2';
  row.innerHTML = '<input data-finance-description placeholder="Descrição" class="min-w-0 rounded-lg border px-2 py-2" /><input data-finance-quantity type="number" min="0" step="0.01" placeholder="0,00" class="min-w-0 rounded-lg border px-2 py-2 text-right tabular-nums" /><input data-finance-value inputmode="decimal" placeholder="0,00" class="min-w-0 rounded-lg border px-2 py-2 text-right tabular-nums" /><button type="button" onclick="this.parentElement.remove()" class="rounded-lg text-red-600" title="Remover item">×</button>';
  box.appendChild(row);
}

function financeItemsFromWizard() {
  const rows = [...document.querySelectorAll('#wFinanceItems > div')];
  return rows.map((row) => {
    const description = row.querySelector('[data-finance-description]')?.value.trim() || '';
    const quantity = Number(row.querySelector('[data-finance-quantity]')?.value || 0);
    const raw = row.querySelector('[data-finance-value]')?.value || '';
    const value = Number(raw.replace(/\./g, '').replace(',', '.')) || 0;
    return { description, quantity, value };
  }).filter((item) => item.quantity > 0 || item.value > 0);
}

// Datas adicionais: cada data tem os próprios participantes e a própria lista PCD.
let wizardExtraDados = {}; // { chave: { alunos, acompanhantes, pcd: [...] } }
let wizardExtraSeq = 0;
function addRecurrenceDateField(value = '') {
  const container = document.getElementById('wDatasRecorrencia');
  if (!container) return;
  const inputs = container.querySelectorAll('input[type="date"]');
  if (inputs.length >= 3) { toast('⚠️ Você pode selecionar até 3 datas adicionais.', true); return; }
  const indice = inputs.length + 1;
  const key = 'x' + (++wizardExtraSeq);
  wizardExtraDados[key] = { alunos: '', acompanhantes: '', pcd: [] };
  const field = document.createElement('div');
  field.className = 'relative rounded-lg border border-emerald-200 bg-white p-3';
  field.dataset.extraKey = key;
  field.innerHTML = `<div class="flex flex-wrap items-end justify-between gap-2"><div class="min-w-[160px]"><label data-extra-label class="block text-xs font-semibold text-emerald-900 mb-1">Data adicional ${indice}</label><input type="date" value="${value}" class="w-full px-3 py-2 border border-emerald-200 rounded-lg bg-white text-sm" data-recurrence-extra-date /></div><button type="button" onclick="copiarParticipantesPrimeiraData('${key}')" class="px-3 py-1.5 rounded-lg border border-emerald-300 bg-white text-xs font-semibold text-emerald-700">⧉ Copiar da 1ª data</button></div>
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
      <div><label class="block text-xs font-medium mb-1">Nº de alunos <span class="text-red-600">*</span></label><input type="number" min="0" data-extra-alunos oninput="wizardExtraDados['${key}'].alunos = this.value" class="w-full px-3 py-2 border rounded-lg text-sm" /></div>
      <div><label class="block text-xs font-medium mb-1">Nº de acompanhantes <span class="text-red-600">*</span></label><input type="number" min="0" data-extra-acomp oninput="wizardExtraDados['${key}'].acompanhantes = this.value" class="w-full px-3 py-2 border rounded-lg text-sm" /></div>
      <div><label class="block text-xs font-medium mb-1">Nº de alunos PCD</label><input type="number" min="0" value="0" data-extra-pca oninput="renderExtraPcdRows('${key}')" class="w-full px-3 py-2 border rounded-lg text-sm" /></div>
    </div>
    <div data-extra-pcd-box class="hidden mt-2 space-y-2 bg-slate-50 border rounded-lg p-2"></div>
    <button type="button" onclick="removerDataAdicional('${key}')" class="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-slate-200 text-xs text-slate-600" title="Remover data">×</button>`;
  container.appendChild(field);
}

function removerDataAdicional(key) {
  document.querySelector(`#wDatasRecorrencia > [data-extra-key="${key}"]`)?.remove();
  delete wizardExtraDados[key];
  renumberRecurrenceDateFields();
}

function limparDatasAdicionais() {
  const box = document.getElementById('wDatasRecorrencia');
  if (box) box.innerHTML = '';
  wizardExtraDados = {};
}

function renderExtraPcdRows(key) {
  const field = document.querySelector(`#wDatasRecorrencia > [data-extra-key="${key}"]`);
  const dados = wizardExtraDados[key];
  if (!field || !dados) return;
  const n = parseInt(field.querySelector('[data-extra-pca]').value) || 0;
  while (dados.pcd.length < n) dados.pcd.push({ nome_aluno: '', cadeirante: false, documento_aluno: '', nome_apoio: '', documento_apoio: '' });
  dados.pcd.length = n;
  const box = field.querySelector('[data-extra-pcd-box]');
  box.classList.toggle('hidden', n === 0);
  const inp = (i, campo, rotulo, ph = '') => `<div><label class="block text-xs font-medium mb-1">${rotulo}</label><input type="text" value="${escapeHtml(dados.pcd[i][campo] || '')}" ${ph ? `placeholder="${ph}"` : ''} oninput="wizardExtraDados['${key}'].pcd[${i}].${campo} = this.value" class="w-full px-2 py-1.5 border rounded text-sm" /></div>`;
  box.innerHTML = dados.pcd.map((p, i) => `<div class="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end border-b border-slate-200 pb-2"><div class="sm:col-span-3 text-xs text-slate-500">Estudante PCD ${i + 1} desta data</div>${inp(i, 'nome_aluno', 'Nome do aluno')}${inp(i, 'documento_aluno', 'Documento do aluno', 'CI/CNH/CPF')}<div><label class="block text-xs font-medium mb-1">Cadeirante?</label><select onchange="wizardExtraDados['${key}'].pcd[${i}].cadeirante = this.value === 'sim'" class="w-full px-2 py-1.5 border rounded text-sm"><option value="nao" ${!p.cadeirante ? 'selected' : ''}>Não</option><option value="sim" ${p.cadeirante ? 'selected' : ''}>Sim</option></select></div>${inp(i, 'nome_apoio', 'Nome do apoio')}${inp(i, 'documento_apoio', 'Documento do apoio', 'CI/CNH/CPF')}</div>`).join('');
}

function copiarParticipantesPrimeiraData(key) {
  const field = document.querySelector(`#wDatasRecorrencia > [data-extra-key="${key}"]`);
  const dados = wizardExtraDados[key];
  if (!field || !dados) return;
  dados.alunos = document.getElementById('wAlunos').value;
  dados.acompanhantes = document.getElementById('wAcompanhantes').value;
  dados.pcd = wizardPcdList.map((p) => ({ ...p }));
  field.querySelector('[data-extra-alunos]').value = dados.alunos;
  field.querySelector('[data-extra-acomp]').value = dados.acompanhantes;
  field.querySelector('[data-extra-pca]').value = dados.pcd.length;
  renderExtraPcdRows(key);
}

// { 'AAAA-MM-DD': { alunos, acompanhantes, pcd } } das datas adicionais preenchidas.
function participantesDatasAdicionais() {
  const out = {};
  document.querySelectorAll('#wDatasRecorrencia > [data-extra-key]').forEach((field) => {
    const data = field.querySelector('[data-recurrence-extra-date]')?.value;
    const dados = wizardExtraDados[field.dataset.extraKey];
    if (data && dados) out[data] = dados;
  });
  return out;
}

function renumberRecurrenceDateFields() {
  document.querySelectorAll('#wDatasRecorrencia > div').forEach((row, i) => {
    const label = row.querySelector('[data-extra-label]') || row.querySelector('label');
    if (label) label.textContent = `Data adicional ${i + 1}`;
  });
}

function selectedRecurrenceDates() {
  return Array.from(document.querySelectorAll('[data-recurrence-extra-date]'))
    .map((input) => input.value)
    .filter(Boolean);
}

// Redesenha as linhas de "aluno PCD" conforme o número digitado em wPCA, preservando
// o que já tiver sido preenchido nas linhas existentes.
function renderPcdRows() {
  const n = parseInt(document.getElementById('wPCA').value) || 0;
  document.getElementById('wPcdBox').classList.toggle('hidden', n === 0);

  while (wizardPcdList.length < n) wizardPcdList.push({ nome_aluno: '', cadeirante: false, documento_aluno: '', nome_apoio: '', documento_apoio: '' });
  wizardPcdList.length = n;

  const rows = document.getElementById('wPcdRows');
  rows.innerHTML = wizardPcdList.map((p, i) => `
    <div class="grid grid-cols-3 gap-2 items-end border-b border-slate-200 pb-2">
      <div>
        <label class="block text-xs font-medium mb-1">Nome do aluno</label>
        <input type="text" value="${escapeHtml(p.nome_aluno)}" oninput="updatePcdField(${i}, 'nome_aluno', this.value)" class="w-full px-2 py-1.5 border rounded text-sm" />
      </div>
      <div>
        <label class="block text-xs font-medium mb-1">Documento do aluno</label>
        <input type="text" value="${escapeHtml(p.documento_aluno || '')}" placeholder="CI/CNH/CPF" oninput="updatePcdField(${i}, 'documento_aluno', this.value)" class="w-full px-2 py-1.5 border rounded text-sm" />
      </div>
      <div>
        <label class="block text-xs font-medium mb-1">Cadeirante?</label>
        <select onchange="updatePcdField(${i}, 'cadeirante', this.value === 'sim')" class="w-full px-2 py-1.5 border rounded text-sm">
          <option value="nao" ${!p.cadeirante ? 'selected' : ''}>Não</option>
          <option value="sim" ${p.cadeirante ? 'selected' : ''}>Sim</option>
        </select>
      </div>
      <div>
        <label class="block text-xs font-medium mb-1">Nome do apoio</label>
        <input type="text" value="${escapeHtml(p.nome_apoio)}" oninput="updatePcdField(${i}, 'nome_apoio', this.value)" class="w-full px-2 py-1.5 border rounded text-sm" />
      </div>
      <div>
        <label class="block text-xs font-medium mb-1">Documento do apoio</label>
        <input type="text" value="${escapeHtml(p.documento_apoio || '')}" placeholder="CI/CNH/CPF" oninput="updatePcdField(${i}, 'documento_apoio', this.value)" class="w-full px-2 py-1.5 border rounded text-sm" />
      </div>
      <div></div>
    </div>`).join('');
}

function updatePcdField(i, field, value) {
  if (wizardPcdList[i]) wizardPcdList[i][field] = value;
}

function clearWizardProposalInput(clearPending = true) {
  zerarCampoArquivo('wPropostaDocument');
  arquivoEscolhidoWizard.proposta = false;
  if (clearPending) pendingWizardProposalFile = null;
}

function resetWizard(options = {}) {
  // O arquivo não pode reaparecer numa solicitação nova. Ao concluir com proposta,
  // preservamos apenas a cópia temporária para transferi-la ao modal de upload.
  clearWizardProposalInput(!options.preservePendingProposal);
  // Escola já tem a própria unidade fixada (não escolhe outra), então a "Passo 1" não
  // pergunta nada de novo pra ela - pula direto pro Passo 2 (Destino).
  wizardMinStep = (currentUser.role === 'escola' && currentUser.schoolId) ? 2 : 1;
  wizardStep = wizardMinStep;
  for (let i = 1; i <= 5; i++) {
    document.getElementById('step' + i).classList.add('hidden');
    document.getElementById('prog' + i).className = i <= wizardMinStep ? 'h-1.5 flex-1 bg-emerald-500 rounded' : 'h-1.5 flex-1 bg-slate-200 rounded';
  }
  document.getElementById('step' + wizardMinStep).classList.remove('hidden');
  document.getElementById('wizardStep').textContent = wizardMinStep;
  updateWizardProgressLabels();
  document.getElementById('btnPrev').classList.add('hidden');
  document.getElementById('btnNext').textContent = 'Próximo →';
  document.getElementById('wOutraNome').value = '';
  document.getElementById('wOutraSigla').value = '';
  document.getElementById('wUnidadeSigla').value = '';
  document.getElementById('wOutraEndereco').value = '';
  document.getElementById('wOutraTelefone').value = '';
  document.getElementById('wOutraEmail').value = '';
  document.getElementById('wOutraBox').classList.add('hidden');
  const tipoExcursao = document.querySelector('input[name="wTipoSolicitacao"][value="excursao"]');
  if (tipoExcursao) tipoExcursao.checked = true;
  const origemNome = document.getElementById('wOrigemNome');
  const origemEndereco = document.getElementById('wOrigemEndereco');
  const destinoEscola = document.getElementById('wDestinoEscola');
  const destinoEscolaEndereco = document.getElementById('wDestinoEscolaEndereco');
  const cidadeAgendamento = document.getElementById('wCidadeAgendamento');
  if (origemNome) origemNome.value = '';
  const origemSigla = document.getElementById('wOrigemSigla');
  if (origemSigla) origemSigla.value = '';
  if (origemEndereco) origemEndereco.value = '';
  if (destinoEscola) destinoEscola.value = '';
  if (destinoEscolaEndereco) destinoEscolaEndereco.value = '';
  if (cidadeAgendamento) cidadeAgendamento.value = '';
  const origemCidade = document.getElementById('wOrigemCidade');
  if (origemCidade) origemCidade.value = '';
  const origemEmail = document.getElementById('wOrigemEmail');
  if (origemEmail) origemEmail.value = '';
  const outraCidade = document.getElementById('wOutraCidade');
  if (outraCidade) outraCidade.value = '';
  document.getElementById('wDestino').value = '';
  document.getElementById('wDestinoEndereco').value = '';
  document.getElementById('wCidade').value = '';
  document.getElementById('wData').value = '';
  document.getElementById('wHora').value = '';
  document.getElementById('wHoraRetorno').value = '';
  document.getElementById('wAlunos').value = '';
  document.getElementById('wAcompanhantes').value = '';
  document.getElementById('wPCA').value = 0;
  document.getElementById('wPublicoAlvo').value = '';
  wizardPcdList = [];
  document.getElementById('wPcdBox').classList.add('hidden');
  document.getElementById('wPcdRows').innerHTML = '';
  document.getElementById('wObservacoes').value = '';
  const financeRequested = document.getElementById('wFinanceRequested');
  if (financeRequested) financeRequested.checked = false;
  zerarCampoArquivo('wFinanceDocument');
  arquivoEscolhidoWizard.financeiro = false;
  const itensAporte = document.getElementById('wFinanceItems');
  if (itensAporte) { if (financeItemsPadraoHtml === null) financeItemsPadraoHtml = itensAporte.innerHTML; else itensAporte.innerHTML = financeItemsPadraoHtml; }
  const prazoBox = document.getElementById('wPrazoListagemInfo'); if (prazoBox) prazoBox.classList.add('hidden');
  ['wData', 'wHora', 'wHoraRetorno'].forEach((id) => document.getElementById(id)?.classList.remove('border-red-400'));
  document.querySelectorAll('[data-finance-quantity],[data-finance-value]').forEach((input) => { input.value = ''; });
  toggleFinanceFields();
  const unico = document.querySelector('input[name="wRecorrencia"][value="unico"]');
  if (unico) unico.checked = true;
  onWRecorrenciaChange();
  document.querySelectorAll('input[name="wDiaSemana"]').forEach((el) => { el.checked = false; });
  document.getElementById('wRecorrenciaFim').value = '';
  limparDatasAdicionais();
  onWTipoSolicitacaoChange();
}

function updateWizardProgressLabels() {
  document.querySelectorAll('.wizard-progress-step').forEach((label, index) => {
    label.classList.toggle('active', index + 1 <= wizardStep);
  });
}

function validateWizardStep(step) {
  const tipo = getTipoSolicitacaoWizard();
  const isAgendamento = tipo === 'agendamento';

  if (step === 1) {
    const escolaId = document.getElementById('wEscola')?.value;

    if (!escolaId) {
      toast('⚠️ Selecione a unidade solicitante.', true);
      return false;
    }

    if (isAgendamento && (!escolaId || escolaId === '__outra__')) {
      toast('⚠️ Selecione a escola que receberá a equipe/comitiva.', true);
      return false;
    }

    if (escolaId === '__outra__' && !document.getElementById('wOutraNome').value.trim()) {
      toast('⚠️ Informe o nome da unidade/solicitante.', true);
      return false;
    }
    if (escolaId === '__outra__' && !document.getElementById('wOutraEndereco').value.trim()) {
      toast('⚠️ Informe o endereço da unidade/solicitante.', true);
      return false;
    }
    if (escolaId === '__outra__' && !document.getElementById('wOutraCidade')?.value.trim()) {
      toast('⚠️ Informe a cidade da origem.', true);
      return false;
    }

    if (isAgendamento) {
      const origemNome = document.getElementById('wOrigemNome')?.value.trim();
      const origemEndereco = document.getElementById('wOrigemEndereco')?.value.trim();
      if (!origemNome) {
        toast('⚠️ Informe o nome da origem.', true);
        return false;
      }
      if (!origemEndereco) {
        toast('⚠️ Informe o endereço da origem.', true);
        return false;
      }
      if (!document.getElementById('wOrigemCidade')?.value.trim()) {
        toast('⚠️ Informe a cidade da origem.', true);
        return false;
      }
      if (!document.getElementById('wOrigemEmail')?.value.trim()) {
        toast('⚠️ Informe o e-mail da entidade/comitiva para envio do cadastro de passageiros.', true);
        return false;
      }
    }
  }

  if (step === 2) {
    if (isAgendamento) {
      const destinoEscola = document.getElementById('wDestinoEscola')?.value;
      const endereco = document.getElementById('wDestinoEscolaEndereco')?.value.trim();
      if (!destinoEscola) {
        toast('⚠️ Selecione a escola de destino.', true);
        return false;
      }
      if (!endereco) {
        toast('⚠️ A escola selecionada não possui endereço cadastrado.', true);
        return false;
      }
    } else if (!document.getElementById('wDestino').value.trim() || !document.getElementById('wDestinoEndereco').value.trim() || !document.getElementById('wCidade').value.trim()) {
      toast('⚠️ Informe destino, endereço e cidade.', true);
      return false;
    }
  }

  if (step === 3) {
    if (!document.getElementById('wData').value || !document.getElementById('wHora').value || !document.getElementById('wHoraRetorno').value) {
      toast('⚠️ Informe data, horário de saída e horário de retorno.', true);
      return false;
    }
    // Antecedência mínima: 36 h (Nova Lima) ou 72 h (origem ou destino fora); retorno depois da saída. Admin e Co_Admin sem trava.
    if (!solicitacaoSemTravaAdmin()) {
      const campoErro = (id, on) => document.getElementById(id)?.classList.toggle('border-red-400', on);
      const saida = new Date(`${document.getElementById('wData').value}T${document.getElementById('wHora').value}:00`).getTime();
      const fora = wizardForaDeNovaLima();
      const horasMin = fora ? 72 : 36;
      const semAntecedencia = saida < Date.now() + horasMin * 60 * 60 * 1000;
      const retornoAntes = document.getElementById('wHoraRetorno').value <= document.getElementById('wHora').value;
      campoErro('wData', semAntecedencia); campoErro('wHora', semAntecedencia); campoErro('wHoraRetorno', retornoAntes);
      if (semAntecedencia) { toast(fora ? '⚠️ Viagem para fora de Nova Lima: o pedido deve ser feito com no mínimo 72 h de antecedência da saída.' : '⚠️ O pedido deve ser feito com no mínimo 36 h de antecedência da saída.', true); return false; }
      if (retornoAntes) { toast('⚠️ O retorno deve ser depois da saída.', true); return false; }
    }
  }

  if (step === 4) {
    if (document.getElementById('wAlunos').value === '' || document.getElementById('wAcompanhantes').value === '') {
      toast('⚠️ Informe a quantidade de alunos e de acompanhantes (use 0 quando não houver).', true);
      return false;
    }
    if (!document.getElementById('wPublicoAlvo').value) {
      toast('⚠️ Escolha o público-alvo desta excursão.', true);
      return false;
    }
    if (wizardPcdList.some((p) => !p.nome_aluno.trim() || !p.documento_aluno.trim() || (p.nome_apoio && !p.documento_apoio.trim()))) {
      toast('⚠️ Para cada PCD, informe nome e documento; se houver apoio, informe também seu documento.', true);
      return false;
    }
    // E4: mesma regra da aprovação da lista PCD — apoio com documento é obrigatório.
    if (!solicitacaoSemTravaAdmin() && wizardPcdList.some((p) => !String(p.nome_apoio || '').trim() || !String(p.documento_apoio || '').trim())) {
      toast('⚠️ Informe o nome e o documento do apoio de cada aluno PCD.', true);
      return false;
    }
    const recorrencia = document.querySelector('input[name="wRecorrencia"]:checked').value;
    if (recorrencia !== 'unico') {
      const temDia = document.querySelectorAll('input[name="wDiaSemana"]:checked').length > 0;
      const fim = document.getElementById('wRecorrenciaFim').value;
      const extras = selectedRecurrenceDates();
      // A recorrência pode usar a regra periódica, datas específicas, ou as duas.
      // Não exigimos dias/fim quando a unidade escolheu ao menos uma data adicional.
      if ((!temDia || !fim) && !extras.length) {
        toast('⚠️ Defina dias da semana e data final, ou escolha ao menos uma data específica.', true);
        return false;
      }
      if ((temDia && !fim) || (!temDia && fim)) {
        toast('⚠️ Para a repetição periódica, informe os dias da semana e a data final.', true);
        return false;
      }
      if (new Set(extras).size !== extras.length) {
        toast('⚠️ Não repita uma data adicional na mesma recorrência.', true);
        return false;
      }
      if (extras.includes(document.getElementById('wData').value)) {
        toast('⚠️ A data adicional não pode ser igual à data da 1ª viagem.', true);
        return false;
      }
      const extraDados = participantesDatasAdicionais();
      for (const [dt, d] of Object.entries(extraDados)) {
        const dtBr = new Date(dt + 'T00:00').toLocaleDateString('pt-BR');
        if (String(d.alunos) === '' || String(d.acompanhantes) === '') {
          toast(`⚠️ Data adicional ${dtBr}: informe alunos e acompanhantes (use 0 quando não houver).`, true);
          return false;
        }
        if (d.pcd.some((p) => !String(p.nome_aluno || '').trim() || !String(p.documento_aluno || '').trim() || !String(p.nome_apoio || '').trim() || !String(p.documento_apoio || '').trim())) {
          toast(`⚠️ Data adicional ${dtBr}: preencha nome e documento de cada PCD e do respectivo apoio.`, true);
          return false;
        }
      }
      if (extras.some((d) => d <= document.getElementById('wData').value)) {
        toast('⚠️ Cada data adicional deve ser posterior à data inicial da viagem.', true);
        return false;
      }
    }
    if (document.getElementById('wFinanceRequested')?.checked) {
      const items = financeItemsFromWizard();
      if (!items.length || items.some((item) => !item.description || item.quantity <= 0 || item.value <= 0)) {
        toast('⚠️ Para solicitar aporte, informe item, quantidade e valor total em cada linha.', true);
        return false;
      }
    }
  }
  return true;
}

function wizardNext() {
  if (!validateWizardStep(wizardStep)) return;

  if (wizardStep < 5) {
    document.getElementById('step' + wizardStep).classList.add('hidden');
    wizardStep++;
    document.getElementById('step' + wizardStep).classList.remove('hidden');
    document.getElementById('wizardStep').textContent = wizardStep;
    updateWizardProgressLabels();

    for (let i = 1; i <= 5; i++) {
      document.getElementById('prog' + i).className = i <= wizardStep
        ? 'h-1.5 flex-1 bg-emerald-500 rounded'
        : 'h-1.5 flex-1 bg-slate-200 rounded';
    }

    document.getElementById('btnPrev').classList.remove('hidden');
    if (wizardStep === 5) {
      document.getElementById('btnNext').textContent = '✓ Enviar Solicitação';
      renderResumo();
    }
  } else {
    enviarSolicitacaoTravada();
  }
}

// Origem ou destino fora de Nova Lima, conforme os campos já preenchidos no wizard.
function wizardForaDeNovaLima() {
  const ag = getTipoSolicitacaoWizard() === 'agendamento';
  const escolaId = document.getElementById('wEscola')?.value;
  const cidadeDestino = ag ? document.getElementById('wCidadeAgendamento')?.value : document.getElementById('wCidade')?.value;
  const cidadeOrigem = ag ? document.getElementById('wOrigemCidade')?.value
    : (escolaId === '__outra__' ? document.getElementById('wOutraCidade')?.value : (schools.find((x) => x.id === escolaId)?.city || ''));
  return cidadeEhForaDeNovaLima(cidadeDestino || '') || cidadeEhForaDeNovaLima(cidadeOrigem || '');
}

// E7: impede envio duplicado (clique duplo) da solicitação.
let enviandoSolicitacao = false;
async function enviarSolicitacaoTravada() {
  if (enviandoSolicitacao) return;
  enviandoSolicitacao = true;
  const b = document.getElementById('btnNext');
  const texto = b ? b.textContent : '';
  if (b) { b.disabled = true; b.classList.add('opacity-60', 'cursor-wait'); b.textContent = 'Enviando…'; }
  try { await submitSolicitacao(); }
  finally {
    enviandoSolicitacao = false;
    if (b) { b.disabled = false; b.classList.remove('opacity-60', 'cursor-wait'); if (b.textContent === 'Enviando…') b.textContent = texto; }
  }
}

// Aviso do prazo da listagem no passo "Data e horário".
function atualizarPrazoListagemWizard() {
  const box = document.getElementById('wPrazoListagemInfo');
  if (!box) return;
  const data = document.getElementById('wData')?.value, hora = document.getElementById('wHora')?.value;
  if (!data || !hora) { box.classList.add('hidden'); return; }
  box.innerHTML = `⏰ Se a viagem exigir listagem de passageiros (ATF/PCD), ela deverá ser enviada até <b>${prazoListagemTexto({ trip_date: data, departure_time: hora })}</b>.`;
  box.classList.remove('hidden');
}

function wizardPrev() {
  if (wizardStep > wizardMinStep) {
    document.getElementById('step' + wizardStep).classList.add('hidden');
    wizardStep--;
    document.getElementById('step' + wizardStep).classList.remove('hidden');
    document.getElementById('wizardStep').textContent = wizardStep;
    updateWizardProgressLabels();

    for (let i = 1; i <= 5; i++) {
      document.getElementById('prog' + i).className = i <= wizardStep
        ? 'h-1.5 flex-1 bg-emerald-500 rounded'
        : 'h-1.5 flex-1 bg-slate-200 rounded';
    }

    document.getElementById('btnNext').textContent = 'Próximo →';
    if (wizardStep === wizardMinStep) document.getElementById('btnPrev').classList.add('hidden');
  }
}

function renderResumo() {
  const tipo = getTipoSolicitacaoWizard();
  const isAgendamento = tipo === 'agendamento';
  const escolaId = document.getElementById('wEscola').value;
  const isOutra = escolaId === '__outra__';
  const escola = isOutra ? (document.getElementById('wOutraNome').value || '-') : schoolName(escolaId);

  let origem;
  let origemEndereco;
  let destino;
  let destinoEndereco;
  let cidade;

  if (isAgendamento) {
    origem = document.getElementById('wOrigemNome')?.value || '-';
    origemEndereco = document.getElementById('wOrigemEndereco')?.value || '-';
    const destinoEscolaId = document.getElementById('wDestinoEscola')?.value;
    destino = schoolName(destinoEscolaId);
    destinoEndereco = document.getElementById('wDestinoEscolaEndereco')?.value || '-';
    cidade = document.getElementById('wCidadeAgendamento')?.value || '';
  } else {
    origem = escola;
    origemEndereco = isOutra ? (document.getElementById('wOutraEndereco').value || '-') : (schoolAddress(escolaId) || '-');
    destino = document.getElementById('wDestino').value;
    destinoEndereco = document.getElementById('wDestinoEndereco').value;
    cidade = document.getElementById('wCidade').value;
  }

  const data = document.getElementById('wData').value;
  const hora = document.getElementById('wHora').value;
  const horaRetorno = document.getElementById('wHoraRetorno').value;
  const alunos = parseInt(document.getElementById('wAlunos').value) || 0;
  const acompanhantes = parseInt(document.getElementById('wAcompanhantes').value) || 0;
  const pca = wizardPcdList.length;
  const apoios = wizardPcdList.filter((p) => p.nome_apoio && p.nome_apoio.trim()).length;
  const recorrencia = document.querySelector('input[name="wRecorrencia"]:checked').value;
  const turnoLabel = TURNO_LABELS[turnoFromHora(hora)] || '-';

  let recorrenciaTxt = 'Evento Único';
  if (recorrencia !== 'unico') {
    const dias = Array.from(document.querySelectorAll('input[name="wDiaSemana"]:checked'))
      .map((el) => ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][parseInt(el.value)]).join(', ');
    const fim = document.getElementById('wRecorrenciaFim').value;
    recorrenciaTxt = recorrencia === 'datas_adicionais'
      ? 'Repetição em datas específicas'
      : `Continuado ${recorrencia} - ${dias || 'nenhum dia escolhido'}, até ${fim ? new Date(fim + 'T00:00').toLocaleDateString('pt-BR') : '-'}`;
    const extras = selectedRecurrenceDates();
    const extraDados = participantesDatasAdicionais();
    if (extras.length) recorrenciaTxt += ` · datas adicionais: ${extras.map((d) => { const x = extraDados[d]; const pc = x?.pcd.length || 0; return `${new Date(d + 'T00:00').toLocaleDateString('pt-BR')} (${parseInt(x?.alunos) || 0} alunos + ${parseInt(x?.acompanhantes) || 0} acomp.${pc ? ` + ${pc} PCD + ${pc} apoio(s)` : ''})`; }).join(', ')}`;
  }

  document.getElementById('resumoSolicitacao').innerHTML = `
    <div><strong>Tipo de solicitação:</strong> ${isAgendamento ? 'Agendamento recebido' : 'Excursão da unidade'}</div>
    <div><strong>Unidade vinculada:</strong> ${escapeHtml(escola || '-')}</div>
    <div class="pt-2"><strong>Origem:</strong> ${escapeHtml(origem || '-')}</div>
    <div class="text-slate-500"><strong>Endereço da origem:</strong> ${escapeHtml(origemEndereco || '-')}</div>
    <div class="pt-2"><strong>Destino:</strong> ${escapeHtml(destino || '-')}</div>
    <div class="text-slate-500"><strong>Endereço do destino:</strong> ${escapeHtml(destinoEndereco || '-')}</div>
    <div><strong>Cidade:</strong> ${escapeHtml(cidade || '-')}</div>
    <div><strong>Turno (automático):</strong> ${turnoLabel}</div>
    <div><strong>Data/Hora:</strong> ${data ? new Date(data + 'T00:00').toLocaleDateString('pt-BR') : '-'} às ${hora || '-'}${horaRetorno ? ' (retorno previsto ' + horaRetorno + ')' : ''}</div>
    <div><strong>Passageiros:</strong> ${alunos} alunos + ${acompanhantes} acompanhantes${pca ? ` + ${pca} PCD + ${apoios} apoio(s)` : ''} = <strong>${alunos + acompanhantes + pca + apoios} pessoas</strong></div>
    <div><strong>Público-alvo:</strong> ${escapeHtml(publicoAlvoLabel(document.getElementById('wPublicoAlvo').value))}</div>
    <div><strong>Tipo:</strong> ${recorrenciaTxt}</div>
  `;

  const total = alunos + acompanhantes;
  const micros = Math.floor(total / 32);
  const resto = total % 32;
  const vans = Math.ceil(resto / 15);
  let sug = `<strong>🚌 Sugestão Automática de Veículos:</strong><br/>`;
  if (total === 0) {
    sug += 'Informe a quantidade de alunos para calcular.';
  } else {
    sug += `Total: ${total} pessoas<br/>`;
    if (micros > 0) sug += `• ${micros} micro-ônibus (32 lugares)<br/>`;
    if (vans > 0) sug += `• ${vans} van (15 lugares)<br/>`;
    const foraMunicipio = cidadeEhForaDeNovaLima(cidade) || cidadeEhForaDeNovaLima(document.getElementById('wOrigemCidade')?.value || (isAgendamento ? '' : document.getElementById('wOutraCidade')?.value || ''));
    if (foraMunicipio) sug += `<br/>⚠️ Viagem FORA de Nova Lima - será necessária <strong>ATF</strong>`;
  }
  document.getElementById('sugestaoVeiculos').innerHTML = sug;
}

function newGroupId() {
  return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'grp_' + Date.now() + '_' + Math.random().toString(36).slice(2);
}

let additionalRecurrenceSourceId = null;

function openAddRecurrenceDateModal(id) {
  const trip = agenda.find((a) => a.id === id);
  if (!trip || currentUser?.role !== 'escola' || trip.school_id !== currentUser.schoolId || !trip.recurrence_group_id) return;
  additionalRecurrenceSourceId = id;
  const input = document.getElementById('addRecurrenceDateInput');
  if (input) { input.value = ''; input.min = fmtDate(new Date()); }
  document.getElementById('addRecurrenceDateModal').classList.remove('hidden');
}

function closeAddRecurrenceDateModal() {
  document.getElementById('addRecurrenceDateModal').classList.add('hidden');
  additionalRecurrenceSourceId = null;
}

async function saveAdditionalRecurrenceDate() {
  const source = agenda.find((a) => a.id === additionalRecurrenceSourceId);
  const date = document.getElementById('addRecurrenceDateInput')?.value;
  if (!source || !date) { toast('⚠️ Escolha a nova data.', true); return; }
  const sameDate = agenda.some((a) => a.recurrence_group_id === source.recurrence_group_id && a.trip_date === date);
  if (sameDate) { toast('⚠️ Esta data já existe nesta recorrência.', true); return; }

  // Uma nova ocorrência herda a avaliação pedagógica da série, quando houver, mas
  // nunca herda decisão/escala administrativa. Assim ela aguarda confirmação própria.
  const { id, created_at, updated_at, driver_ids, assigned_vehicle_id, assigned_driver_id, approved_by, approved_at,
    admin_processed_at, admin_processed_by, cancelled_by, cancelled_at, cancel_reason, rejection_reason, ...base } = source;
  const focoValidado = !!source.pedagogy_approved_at || source.status === 'pedagogy_approved' || source.status === 'approved';
  const nova = {
    ...base,
    trip_date: date,
    status: focoValidado ? 'pedagogy_approved' : 'pending',
    situacao: focoValidado ? (precisaListagemComNomesDocumentos(source) ? 'aguarda_atf' : 'aprovada') : 'sem_validacao',
    recurrence_group_id: source.recurrence_group_id,
    selected_recurrence_dates: [date],
    created_by: currentUser.id,
  };

  let inserted;
  if (sb) {
    const { data, error } = await sb.from('excursions').insert([nova]).select().single();
    if (error) { toast('❌ Não foi possível adicionar a data: ' + error.message, true); return; }
    inserted = data;
    const { data: pcdRows } = await sb.from('excursion_pcd_students').select('nome_aluno,cadeirante,documento_aluno,nome_apoio,documento_apoio').eq('excursion_id', source.id);
    if (pcdRows?.length) {
      const { error: pcdError } = await sb.from('excursion_pcd_students').insert(pcdRows.map((row) => ({ ...row, excursion_id: inserted.id })));
      if (pcdError) toast('⚠️ A data foi criada, mas confira o cadastro PCD: ' + pcdError.message, true);
    }
  } else {
    inserted = { ...nova, id: 'e' + Date.now(), created_at: new Date().toISOString(), driver_ids: [] };
    agenda.push(inserted); saveDemoData();
  }
  closeAddRecurrenceDateModal();
  await loadAgenda(); renderAgenda();
  toast(`✅ Nova ocorrência criada para ${new Date(date + 'T00:00').toLocaleDateString('pt-BR')}. Aguarda confirmação do Admin.`);
}

// E-mail ao setor (Admin › Cooperativas › e-mail do setor) quando a Escola registra
// uma solicitação. Mesmo padrão visual dos demais avisos do Bora Lá.
// ---- E-mail aos setores pedagógicos (setor do público-alvo e, se houver, o validador específico) ----
async function destinatariosPedagogicos(a) {
  if (!validationSectors.length) await loadValidationConfig().catch(() => {});
  const lista = [];
  const setor = validationSectors.find((x) => x.id === a?.validation_sector_id);
  String(setor?.email || '').split(/[;,\n]+/).map((e) => e.trim()).filter(Boolean)
    .forEach((email) => lista.push({ tipo: 'setor_pedagogico', id: setor.id, nome: setor.name, email }));
  if (a?.validator_profile_id) {
    let v = allProfiles.find((p) => p.id === a.validator_profile_id);
    if (!v && sb) { const { data } = await sb.from('profiles').select('id,full_name,email').eq('id', a.validator_profile_id).maybeSingle(); v = data || null; }
    if (v && !v.email && sb) { const { data: em } = await sb.rpc('email_validador', { p_profile_id: a.validator_profile_id }); if (em) v = { ...v, email: em }; }
    if (v?.email) lista.push({ tipo: 'validador', id: v.id, nome: v.full_name || v.email, email: v.email });
  }
  const vistos = new Set();
  return { setorNome: setor?.name || '', lista: lista.filter((d) => { const k = d.email.toLowerCase(); if (vistos.has(k)) return false; vistos.add(k); return true; }) };
}
async function registrarEmailAutomatico(assunto, texto, destinatarios, ok) {
  if (!sb || !destinatarios.length) return;
  try { await sb.rpc('registrar_email_automatico', { p_assunto: assunto, p_mensagem: texto, p_destinatarios: destinatarios, p_status: ok ? 'enviado' : 'falhou', p_erro: ok ? null : (ultimoErroEnvioAutomatico || null) }); } catch (_) { /* histórico é complementar */ }
}
async function avisarSetoresPedagogicos(a, momento, qtdDatas = 1) {
  if (!a || !sb) return;
  const { setorNome, lista } = await destinatariosPedagogicos(a);
  if (!lista.length) return;
  const unidade = schoolName(a.school_id) || a.requester_name || originName(a) || '-';
  const data = a.trip_date ? new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const destinoViagem = `${a.destination || '-'}${a.city ? ' - ' + a.city : ''}`;
  const publico = publicoAlvoLabel(a.validation_target_id || a.publico_alvo);
  const nova = momento === 'nova';
  const titulo = nova ? 'Nova solicitação de viagem' : 'Proposta para análise';
  const assunto = `Bora Lá - ${nova ? 'nova solicitação' : 'proposta para análise'} - ${unidade} - ${data}`;
  const intro = nova
    ? `${currentUser?.role === 'pedagogia' ? `A Pedagogia registrou para a unidade ${unidade}` : `A unidade ${unidade} registrou`} uma nova solicitação de viagem${setorNome ? ` para o setor ${setorNome}` : ''}.`
    : `A proposta pedagógica da viagem abaixo chegou para análise${setorNome ? ` do setor ${setorNome}` : ''}.`;
  const linhas = nova
    ? [['Data', `${data}${qtdDatas > 1 ? ` (recorrente: ${qtdDatas} datas)` : ''}`], ['Saída', `${hhmm(a.departure_time)}h - Retorno: ${hhmm(a.return_time)}h`], ['Destino', destinoViagem], ['Público-alvo', publico && publico !== '-' ? publico : 'Não informado'], ['Passageiros', String(totalPassengers(a))]]
    : [['Unidade', unidade], ['Data', data], ['Destino', destinoViagem]];
  const fim = nova
    ? (['em_analise'].includes(a.doc_status) ? 'Proposta pedagógica: enviada.' : 'Proposta pedagógica: ainda não enviada. Você será avisado quando chegar.')
    : 'Acesse o Bora Lá, menu Validações, e clique em Analisar.';
  const pq = (t) => `<p style="margin:0 0 12px">${t}</p>`;
  const html = emailPadraoHtml(titulo, pq(escapeHtml(intro)) + pq(linhas.map(([k, v]) => `<strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}`).join('<br>')) + pq(escapeHtml(fim)));
  const texto = `${saudacaoEmailBrasilia()}\n\n${intro}\n\n${linhas.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${fim}\n\nBora Lá - Excursões / Semed Nova Lima`;
  const ok = await tentarEnviarEmailAutomatico(lista.map((d) => d.email).join(','), assunto, texto, '', html);
  await registrarEmailAutomatico(assunto, texto, lista, ok);
}

async function avisarSetorNovaSolicitacao(a, qtdDatas = 1) {
  const destino = appSettings.email_copia_setor || appSettings.remetente_email || '';
  if (!a) return;
  avisarSetoresPedagogicos(a, 'nova', qtdDatas).catch(() => {});
  if (!destino) return;
  const unidade = schoolName(a.school_id) || a.requester_name || originName(a) || '-';
  const data = a.trip_date ? new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
  const origem = `${originName(a) || '-'}${originAddress(a) ? ' - ' + originAddress(a) : ''}${originCity(a) ? ' - ' + originCity(a) : ''}`;
  const destinoViagem = `${a.destination || '-'}${a.destination_address ? ' - ' + a.destination_address : ''}${a.city ? ' - ' + a.city : ''}`;
  const publico = publicoAlvoLabel(a.validation_target_id || a.publico_alvo);
  const pcd = (a.pca_count || 0) > 0 ? `; ${a.pca_count} PCD + ${a.apoio_count || 0} apoio` : '';
  const pax = `${totalPassengers(a)} (${a.students_count || 0} alunos + ${a.companions_count || 0} acompanhantes${pcd})`;
  const agora = new Date();
  const quando = `${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  const solicitante = a.requester_name || currentUser?.user_metadata?.full_name || currentUser?.email || '-';
  const assunto = `Bora Lá - nova solicitação - ${unidade} - ${data}`;
  const linhas = [
    ['Solicitante', solicitante],
    ['Data', `${data}${qtdDatas > 1 ? ` (recorrente: ${qtdDatas} datas)` : ''}`],
    ['Saída', `${hhmm(a.departure_time)}h - Retorno: ${hhmm(a.return_time)}h`],
    ['Origem', origem], ['Destino', destinoViagem],
    ['Público-alvo', publico && publico !== '-' ? publico : 'Não informado'], ['Passageiros', pax],
  ];
  const intro = currentUser?.role === 'pedagogia' ? `A Pedagogia registrou uma nova solicitação de viagem para a unidade ${unidade} no sistema Bora Lá.` : `A unidade ${unidade} registrou uma nova solicitação de viagem no sistema Bora Lá.`;
  const fim = `Registrada em ${quando}. A solicitação segue o fluxo normal (validação pedagógica e análise administrativa).`;
  const texto = `${saudacaoEmailBrasilia()}\n\n${intro}\n\n${linhas.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${fim}\n\nBora Lá - Excursões / Semed Nova Lima`;
  const p = (t) => `<p style="margin:0 0 12px">${t}</p>`;
  const html = `<div style="max-width:720px;font-family:Arial,sans-serif;color:#0f172a;line-height:1.5;font-size:14px"><table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse"><tr><td style="width:46px;padding:0 10px 8px 0;vertical-align:middle"><img src="${escapeHtml(notificacaoViagensFaviconUrl())}" width="42" height="42" alt="Bora Lá" style="display:block;width:42px;height:42px;border:0"></td><td style="padding:0 0 8px;vertical-align:middle"><div style="font-size:18px;font-weight:700">Bora Lá | Nova solicitação de viagem</div><div style="font-size:11px;color:#475569">SEMED Nova Lima</div></td></tr></table><div style="height:3px;background:#16a34a;margin:3px 0 16px"></div>`
    + p(saudacaoEmailBrasilia()) + p(escapeHtml(intro))
    + p(linhas.map(([k, v]) => k === 'Saída' ? `<strong>Saída:</strong> ${escapeHtml(hhmm(a.departure_time))}h - <strong>Retorno:</strong> ${escapeHtml(hhmm(a.return_time))}h` : `<strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}`).join('<br>'))
    + p(escapeHtml(fim)) + '<p style="margin:18px 0 0">Bora Lá - Excursões / Semed Nova Lima</p></div>';
  const okTransp = await tentarEnviarEmailAutomatico(destino, assunto, texto, '', html);
  await registrarEmailAutomatico(assunto, texto, [{ tipo: 'setor_transporte', id: null, nome: 'Setor de Transporte', email: destino }], okTransp);
}

async function enviarDocumentoFinanceiro(trip, file) {
  const driveUrl = getDriveUploadUrl();
  if (!driveUrl || !sb) return null;
  if (file.size > 8 * 1024 * 1024) { toast('⚠️ Documento financeiro acima de 8 MB não foi enviado ao Drive.', true); return null; }
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session?.access_token) return null;
    const ext = (String(file.name).split('.').pop() || 'pdf').toLowerCase();
    const filename = `${trip.trip_date || fmtDate(new Date())}_${slugify(originName(trip))}_aporte.${ext}`;
    const resp = await enviarArquivoDrive(driveUrl, { excursionId: trip.id, filename, mimeType: file.type || 'application/pdf', blob: file, accessToken: session.access_token });
    return resp?.url ? String(resp.url).replace(/\/preview(\?.*)?$/, '/view') : null;
  } catch (err) {
    toast('⚠️ Solicitação registrada, mas o documento financeiro não foi enviado ao Drive: ' + (err?.message || err), true);
    return null;
  }
}

async function submitSolicitacao() {
  const tipo = getTipoSolicitacaoWizard();
  const isAgendamento = tipo === 'agendamento';
  const escolaId = document.getElementById('wEscola').value;
  const isOutra = escolaId === '__outra__';
  const hora = document.getElementById('wHora').value;
  const dataInicial = document.getElementById('wData').value;
  const recorrencia = document.querySelector('input[name="wRecorrencia"]:checked').value;
  const datasAdicionais = selectedRecurrenceDates();
  const ehPedagogiaWizard = currentUser?.role === 'pedagogia';
  const pedSolicitarProposta = ehPedagogiaWizard && document.querySelector('input[name="wPropostaModo"]:checked')?.value === 'solicitar';
  const pedValidador = ehPedagogiaWizard && document.querySelector('input[name="wValidacaoModo"]:checked')?.value === 'validador'
    ? (document.getElementById('wValidadorEspecifico')?.value || null) : null;
  if (ehPedagogiaWizard && document.querySelector('input[name="wValidacaoModo"]:checked')?.value === 'validador' && !pedValidador) { toast('⚠️ Escolha o validador da proposta.', true); return; }
  const propostaFile = !pedSolicitarProposta && arquivoEscolhidoWizard.proposta ? (document.getElementById('wPropostaDocument')?.files?.[0] || null) : null;
  const anexarProposta = !!propostaFile;
  const solicitarAporte = !!document.getElementById('wFinanceRequested')?.checked;
  const financeItems = solicitarAporte ? financeItemsFromWizard() : [];
  let primeiraViagemCriadaId = null;

  let originNameValue;
  let originAddressValue;
  let destinationValue;
  let destinationAddressValue;
  let cityValue;

  if (isAgendamento) {
    originNameValue = document.getElementById('wOrigemNome').value.trim();
    originAddressValue = document.getElementById('wOrigemEndereco').value.trim();
    const destinoEscolaId = document.getElementById('wDestinoEscola').value;
    destinationValue = schoolName(destinoEscolaId);
    destinationAddressValue = document.getElementById('wDestinoEscolaEndereco').value.trim() || null;
    cityValue = document.getElementById('wCidadeAgendamento').value.trim();
    var originCityValue = document.getElementById('wOrigemCidade')?.value.trim() || null;
    var originEmailValue = document.getElementById('wOrigemEmail')?.value.trim() || null;
    var originAcronymValue = document.getElementById('wOrigemSigla')?.value.trim().toUpperCase() || null;
  } else {
    originNameValue = isOutra ? (document.getElementById('wOutraNome').value.trim() || null) : (schoolName(escolaId) || null);
    originAddressValue = isOutra ? (document.getElementById('wOutraEndereco').value.trim() || null) : (schoolAddress(escolaId) || null);
    destinationValue = document.getElementById('wDestino').value.trim();
    destinationAddressValue = document.getElementById('wDestinoEndereco').value.trim() || null;
    cityValue = document.getElementById('wCidade').value.trim();
    var originCityValue = isOutra ? (document.getElementById('wOutraCidade')?.value.trim() || null) : (schools.find((x) => x.id === escolaId)?.city || null);
    var originEmailValue = isOutra ? (document.getElementById('wOutraEmail')?.value.trim() || null) : null;
    var originAcronymValue = isOutra
      ? (document.getElementById('wOutraSigla')?.value.trim().toUpperCase() || null)
      : (schools.find((x) => x.id === escolaId)?.acronym || null);
  }

  const base = {
    school_id: isOutra ? null : (escolaId || null),
    solicitation_type: tipo,
    origin_name: originNameValue,
    origin_acronym: originAcronymValue,
    origin_address: originAddressValue,
    origin_city: originCityValue,
    requester_address: isOutra ? (document.getElementById('wOutraEndereco').value || null) : null,
    requester_contact: isOutra ? (document.getElementById('wOutraTelefone').value || null) : currentRequesterContact(escolaId),
    requester_email: originEmailValue || (isOutra ? (document.getElementById('wOutraEmail').value || null) : null),
    turno: turnoFromHora(hora),
    destination: destinationValue,
    destination_address: destinationAddressValue,
    city: cityValue,
    departure_time: hora,
    return_time: document.getElementById('wHoraRetorno').value || null,
    students_count: parseInt(document.getElementById('wAlunos').value) || 0,
    companions_count: parseInt(document.getElementById('wAcompanhantes').value) || 0,
    pca_count: wizardPcdList.length,
    apoio_count: wizardPcdList.filter((p) => p.nome_apoio && p.nome_apoio.trim()).length,
    pcd_lista_enviada_em: wizardPcdList.length ? new Date().toISOString() : null,
    recurrence: recorrencia,
    selected_recurrence_dates: datasAdicionais,
    notes: document.getElementById('wObservacoes').value || null,
    status: 'pending',
    situacao: 'sem_validacao',
    atf_status: (cidadeEhForaDeNovaLima(cityValue) || cidadeEhForaDeNovaLima(originCityValue)) ? 'nao_emitida' : 'nao_precisa',
    publico_alvo: validationTargets.length ? null : (document.getElementById('wPublicoAlvo').value || null),
    setor_pedagogico_atual: validationTargets.length ? 'administracao' : setorPadraoPara(document.getElementById('wPublicoAlvo').value),
    validation_target_id: validationTargets.length ? (document.getElementById('wPublicoAlvo').value || null) : null,
    validation_sector_id: validationTargets.find((t) => t.id === document.getElementById('wPublicoAlvo').value)?.default_sector_id || null,
    doc_status: pedSolicitarProposta ? 'solicitada' : 'nao_enviado',
    ...(pedSolicitarProposta ? { doc_parecer_comentario: 'Proposta pedagógica solicitada pela Pedagogia.' } : {}),
    validator_profile_id: pedValidador,
    requester_name: isOutra
      ? (document.getElementById('wOutraNome').value || null)
      : (currentUser?.user_metadata?.full_name || (currentUser?.email ? currentUser.email.split('@')[0] : null)),
    created_by: currentUser?.id || null,
  };

  let tripDates = [dataInicial];
  let recurrenceGroupId = null;
  if (recorrencia !== 'unico') {
    const weekdays = Array.from(document.querySelectorAll('input[name="wDiaSemana"]:checked')).map((el) => parseInt(el.value));
    const fim = document.getElementById('wRecorrenciaFim').value;
    const geradas = (weekdays.length && fim) ? computeRecurrenceDates(dataInicial, fim, recorrencia, weekdays) : [];
    tripDates = [...new Set([...(geradas.length ? geradas : [dataInicial]), ...datasAdicionais])].sort();
    recurrenceGroupId = newGroupId();
  }

  const extrasPorData = participantesDatasAdicionais();
  const pcdDaData = (d) => extrasPorData[d] ? extrasPorData[d].pcd : wizardPcdList;
  const novas = tripDates.map((d) => {
    const x = extrasPorData[d];
    if (!x) return { ...base, trip_date: d, recurrence_group_id: recurrenceGroupId };
    return {
      ...base, trip_date: d, recurrence_group_id: recurrenceGroupId,
      students_count: parseInt(x.alunos) || 0,
      companions_count: parseInt(x.acompanhantes) || 0,
      pca_count: x.pcd.length,
      apoio_count: x.pcd.filter((p) => p.nome_apoio && p.nome_apoio.trim()).length,
      pcd_lista_enviada_em: x.pcd.length ? new Date().toISOString() : null,
    };
  });

  if (sb) {
    const { data, error } = await sb.from('excursions').insert(novas).select();
    if (error) { toast('❌ Erro ao salvar: ' + error.message, true); return; }
    primeiraViagemCriadaId = data?.[0]?.id || null;

    if (solicitarAporte && data?.length) {
      const requestedTotal = financeItems.reduce((total, item) => total + item.value, 0);
      const financeFile = arquivoEscolhidoWizard.financeiro ? document.getElementById('wFinanceDocument')?.files?.[0] : null;
      // E3: o documento financeiro vai para o Drive (mesma pasta da proposta).
      let financeDriveUrl = null;
      if (financeFile) financeDriveUrl = await enviarDocumentoFinanceiro(data[0], financeFile);
      const { data: finance, error: financeError } = await sb.from('finance_requests').insert([{
        root_excursion_id: data[0].id,
        recurrence_group_id: recurrenceGroupId,
        school_id: isOutra ? null : escolaId,
        requested_by: currentUser?.id || null,
        items: financeItems,
        requested_total: requestedTotal,
        document_filename: financeFile?.name || null,
        document_drive_url: financeDriveUrl,
        document_uploaded_at: financeFile ? new Date().toISOString() : null,
      }]).select().single();
      if (financeError) { toast('⚠️ Excursão criada, mas o aporte não foi registrado: ' + financeError.message, true); }
      else {
        const { error: linkError } = await sb.from('excursions').update({ finance_request_id: finance.id }).in('id', data.map((trip) => trip.id));
        if (linkError) toast('⚠️ Aporte criado, mas não foi vinculado às ocorrências: ' + linkError.message, true);
      }
    }

    if (data && data.length && data.some((row) => pcdDaData(row.trip_date).length)) {
      const pcdRows = [];
      data.forEach((row) => {
        pcdDaData(row.trip_date).forEach((p) => pcdRows.push({
          excursion_id: row.id,
          nome_aluno: p.nome_aluno,
          cadeirante: !!p.cadeirante,
          documento_aluno: (p.documento_aluno || '').trim() || null,
          nome_apoio: p.nome_apoio || null,
          documento_apoio: (p.documento_apoio || '').trim() || null,
        }));
      });
      const { error: pcdErr } = await sb.from('excursion_pcd_students').insert(pcdRows);
      if (pcdErr) toast('⚠️ Viagem salva, mas houve erro ao salvar os alunos PCD: ' + pcdErr.message, true);
    }

    toast(novas.length > 1 ? `✅ ${novas.length} viagens da recorrência foram criadas!` : '✅ Solicitação enviada com sucesso!');
    // Escola: aviso ao e-mail do setor (sem esperar - não altera nem bloqueia o fluxo/upload).
    if (['escola', 'pedagogia'].includes(currentUser?.role) && data?.[0]) avisarSetorNovaSolicitacao(data[0], data.length).catch(() => {});
    else if (data?.[0]) avisarSetoresPedagogicos(data[0], 'nova', data.length).catch(() => {});
    // Pedagogia: a unidade recebe o aviso, como se tivesse feito o pedido.
    if (currentUser?.role === 'pedagogia' && data?.[0]) {
      const dt = data[0].trip_date ? new Date(data[0].trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-';
      notificarGrupo('unidade', data[0].id, 'Nova solicitação registrada pela Pedagogia',
        `A Pedagogia registrou para a unidade a viagem para ${data[0].destination || '-'} em ${dt}.${pedSolicitarProposta ? ' Envie a proposta pedagógica em Pendências.' : ''}`).catch(() => {});
    }
  } else {
    novas.forEach((nova, i) => {
      nova.id = 'e' + Date.now() + '_' + i;
      nova.pcd_students = pcdDaData(nova.trip_date).map((p) => ({ ...p }));
      agenda.push(nova);
      if (i === 0) primeiraViagemCriadaId = nova.id;
    });
    saveDemoData();
    toast(novas.length > 1 ? `✅ ${novas.length} viagens da recorrência foram criadas (modo demo)!` : '✅ Solicitação enviada (modo demo)!');
  }

  await loadAgenda();
  renderDashboard();
  if (anexarProposta && primeiraViagemCriadaId) {
    pendingWizardProposalFile = propostaFile;
    resetWizard({ preservePendingProposal: true });
    openDocUploadModal(primeiraViagemCriadaId);
    toast('✅ Solicitação criada. Agora envie a proposta pedagógica.');
    return;
  }
  resetWizard();
  showScreen('solicitacao');
}

// ============ VEÍCULOS ============
let editVehicleId = null;

function renderVeiculos() {
  const podeEditar = currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('veiculos'));
  const grid = document.getElementById('veiculosGrid');
  if (vehicles.length === 0) {
    grid.innerHTML = '<p class="text-sm text-slate-500 col-span-full text-center py-8">Nenhum veículo cadastrado</p>';
    return;
  }
  grid.innerHTML = vehicles.map((v) => {
    const tipo = String(v.type || '').toLowerCase();
    const ehVan = /van|utilit.rio|sprinter/.test(tipo);
    const icon = ehVan ? 'car-front' : 'bus-front';
    const iconBg = ehVan ? 'bg-violet-100' : 'bg-sky-100';
    const iconColor = ehVan ? 'text-violet-700' : 'text-sky-700';
    return `
    <div class="bg-white rounded-xl border border-slate-200 p-5 card-hover">
      <div class="flex items-start justify-between mb-3">
        <div class="w-12 h-12 rounded-lg ${iconBg} flex items-center justify-center">
          <i data-lucide="${icon}" class="w-6 h-6 ${iconColor}"></i>
        </div>
        <div class="flex items-center gap-2">
          <span class="text-base bg-slate-100 px-2 py-1 rounded font-mono font-bold">${escapeHtml(v.plate)}</span>
          ${podeEditar ? `<button onclick="openVehicleModal('${v.id}')" class="text-xs text-emerald-600 hover:text-emerald-800">Editar</button>` : ''}
        </div>
      </div>
      <h3 class="font-semibold text-slate-800 capitalize"><i data-lucide="${icon}" class="w-4 h-4 inline ${iconColor}"></i> ${(v.type || '').replace('-', ' ')}</h3>
      <p class="text-sm text-slate-500">${v.cooperative || '-'}</p>
      ${(() => { const ds = drivers.filter((item) => item.vehicle_id === v.id); return ds.length ? `<div class="mt-2 mb-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700"><strong class="text-indigo-700">Motorista(s):</strong>${ds.map((d) => `<br>${escapeHtml(d.name)}${'phone' in d ? ` · ${escapeHtml(d.phone || 'não informado')}` : ''}`).join('')}</div>` : '<p class="mb-3 text-xs text-slate-400">Sem motorista vinculado.</p>'; })()}
      <div class="flex items-center justify-between text-sm border-t border-slate-100 pt-3">
        <span class="text-slate-600"><i data-lucide="users" class="w-4 h-4 inline"></i> ${v.capacity} lugares</span>
        <span class="flex items-center gap-2">
          ${v.active === false ? '<span class="text-xs text-slate-400">Inativo</span>' : '<span class="text-xs text-emerald-600">Ativo</span>'}
          ${podeEditar && v.active === false
            ? `<button onclick="toggleVehicleActive('${v.id}')" class="text-xs text-emerald-600 hover:text-emerald-800">Reativar</button>`
            : podeEditar ? `<button onclick="toggleVehicleActive('${v.id}')" class="text-xs text-red-600 hover:text-red-800">Bloquear</button>` : ''}
        </span>
      </div>
    </div>
  `;
  }).join('');
  safeIcons();
}

// Bloquear = some das listas de "vincular a um motorista" (populateDriverVehicleSelect via
// active !== false) mas continua existindo pra viagens já atribuídas a ele. Excluir de
// verdade também é bloqueado pelo Postgres aqui: excursions.assigned_vehicle_id referencia
// vehicles sem cascade/set null (NO ACTION) - o banco recusaria apagar um veículo que já
// foi usado em alguma viagem, então bloquear é a única forma segura de "aposentar" um veículo.
async function toggleVehicleActive(id) {
  const v = vehicles.find((x) => x.id === id);
  if (!v) return;
  const novoActive = v.active === false;
  const patch = { active: novoActive };
  if (sb) {
    const { error } = await sb.from('vehicles').update(patch).eq('id', id);
    if (error) { toast('❌ ' + error.message, true); return; }
  } else {
    Object.assign(v, patch);
    saveDemoData();
  }
  await loadVehicles();
  renderVeiculos();
  toast(novoActive ? '✅ Veículo reativado.' : '🚫 Veículo bloqueado - não aparece mais pra vincular a novos motoristas.');
}

function openVehicleModal(id) {
  editVehicleId = id || null;
  const v = editVehicleId ? vehicles.find((x) => x.id === editVehicleId) : null;
  document.getElementById('newVeiculoPlaca').value = v ? v.plate : '';
  document.getElementById('newVeiculoTipo').value = v ? (v.type || 'micro-onibus') : 'micro-onibus';
  document.getElementById('newVeiculoCapacidade').value = v ? v.capacity : '';
  const coopSelect = document.getElementById('newVeiculoCooperativa');
  if (coopSelect) {
    const selected = v ? (v.cooperative || '') : '';
    coopSelect.innerHTML = '<option value="">— nenhuma —</option>' + cooperativas.filter((c) => c.active !== false || c.name === selected).map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
    coopSelect.value = selected;
  }
  document.getElementById('vehicleModalTitle').textContent = v ? '🚌 Editar veículo' : '🚌 Novo veículo';
  document.getElementById('vehicleModal').classList.remove('hidden');
}
function closeVehicleModal() { document.getElementById('vehicleModal').classList.add('hidden'); editVehicleId = null; }
async function confirmSaveVehicle() {
  const wasEdit = !!editVehicleId;
  const plate = document.getElementById('newVeiculoPlaca').value.trim();
  if (!plate) { toast('⚠️ Informe a placa.', true); return; }
  const patch = {
    plate,
    type: document.getElementById('newVeiculoTipo').value,
    capacity: parseInt(document.getElementById('newVeiculoCapacidade').value) || 0,
    cooperative: document.getElementById('newVeiculoCooperativa').value || null,
  };
  if (wasEdit) {
    if (sb) {
      const { error } = await sb.from('vehicles').update(patch).eq('id', editVehicleId);
      if (error) { toast('❌ ' + error.message, true); return; }
    } else {
      const v = vehicles.find((x) => x.id === editVehicleId);
      if (v) Object.assign(v, patch);
      saveDemoData();
    }
  } else {
    patch.active = true;
    if (sb) {
      const { error } = await sb.from('vehicles').insert([patch]);
      if (error) { toast('❌ ' + error.message, true); return; }
    } else {
      patch.id = 'v' + Date.now();
      vehicles.push(patch);
      saveDemoData();
    }
  }
  await loadVehicles();
  renderVeiculos();
  closeVehicleModal();
  toast(wasEdit ? '✅ Veículo atualizado!' : '✅ Veículo cadastrado!');
}

// ============ MOTORISTAS ============
let editDriverId = null;

function renderMotoristas() {
  const podeEditar = currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('motoristas'));
  const tbody = document.getElementById('motoristasTable');
  const filtroCooperativa = document.getElementById('motoristasFiltroCooperativa');
  if (filtroCooperativa) {
    const selecionada = filtroCooperativa.value;
    filtroCooperativa.innerHTML = '<option value="">Todas as cooperativas</option>'
      + cooperativas.filter((c) => c.active !== false).map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
    filtroCooperativa.value = selecionada;
  }
  const coopId = filtroCooperativa?.value || '';
  const daCoop = coopId ? drivers.filter((m) => driverBelongsToCooperativa(m, coopId)) : drivers;
  const filtroMotorista = document.getElementById('motoristasFiltroMotorista');
  if (filtroMotorista) {
    const atual = filtroMotorista.value;
    const opcoes = daCoop.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'));
    filtroMotorista.innerHTML = '<option value="">Todos os motoristas</option>' + opcoes.map((m) => `<option value="${m.id}">${escapeHtml(m.name || '-')}</option>`).join('');
    filtroMotorista.value = opcoes.some((m) => m.id === atual) ? atual : '';
  }
  const motoristaId = filtroMotorista?.value || '';
  const motoristas = motoristaId ? daCoop.filter((m) => m.id === motoristaId) : daCoop;
  if (motoristas.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="text-center py-8 text-slate-500 text-sm">Nenhum motorista cadastrado</td></tr>';
    return;
  }
  const hoje = fmtDate(new Date());
  tbody.innerHTML = motoristas.map((m) => {
    const v = driverVehicle(m.id);
    const cnhVencida = m.cnh_vencimento && m.cnh_vencimento < hoje;
    return `
    <tr class="hover:bg-slate-50">
      <td class="px-4 py-3 text-sm font-medium">${escapeHtml(m.name)}</td>
      <td class="px-4 py-3 text-sm font-mono text-xs">${escapeHtml(m.cnh || '-')}</td>
      <td class="px-4 py-3 text-sm ${cnhVencida ? 'text-red-600 font-medium' : ''}">${m.cnh_vencimento ? new Date(m.cnh_vencimento + 'T00:00').toLocaleDateString('pt-BR') : '-'}${cnhVencida ? ' ⚠️' : ''}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(m.phone || '-')}</td>
      <td class="px-4 py-3 text-sm">${cooperativaName(m)}</td>
      <td class="px-4 py-3 text-sm">${v ? `${escapeHtml(v.plate)} (${escapeHtml(v.capacity)} lug.)` : '<span class="text-slate-400">—</span>'}</td>
      <td class="px-4 py-3 text-sm whitespace-nowrap">
        ${m.active === false ? '<span class="bg-slate-100 text-slate-500 px-2 py-1 rounded text-xs font-medium">Inativo</span>' : '<span class="bg-emerald-100 text-emerald-800 px-2 py-1 rounded text-xs font-medium">Ativo</span>'}
        ${podeEditar ? `<button onclick="openDriverModal('${m.id}')" class="ml-2 text-xs text-emerald-600 hover:text-emerald-800">Editar</button>` : ''}
        ${podeEditar && m.active === false
          ? `<button onclick="toggleDriverActive('${m.id}')" class="ml-2 text-xs text-emerald-600 hover:text-emerald-800">Reativar</button>`
          : podeEditar ? `<button onclick="toggleDriverActive('${m.id}')" class="ml-2 text-xs text-red-600 hover:text-red-800">Bloquear</button>` : ''}
        ${podeEditar ? `<button onclick="deleteDriverSafely('${m.id}')" class="ml-2 text-xs text-red-600 hover:text-red-800">Excluir</button>` : ''}
      </td>
    </tr>`;
  }).join('');
}

// Bloquear = some das listas de "vincular a um veículo/nova viagem" (via active !== false
// nos filtros) mas o histórico de viagens já atribuídas a ele continua intacto. Excluir de
// verdade é bloqueado pelo próprio Postgres aqui: excursions.assigned_driver_id referencia
// drivers sem "on delete cascade"/"set null" (é NO ACTION), então tentar apagar um motorista
// que já dirigiu alguma viagem seria recusado pelo banco com erro de violação de chave
// estrangeira - bloquear é a forma segura e reversível de "desativar" um motorista.
async function toggleDriverActive(id) {
  const m = drivers.find((x) => x.id === id);
  if (!m) return;
  const novoActive = m.active === false;
  const patch = { active: novoActive };
  if (sb) {
    const { error } = await sb.from('drivers').update(patch).eq('id', id);
    if (error) { toast('❌ ' + error.message, true); return; }
  } else {
    Object.assign(m, patch);
    saveDemoData();
  }
  await loadDrivers();
  renderMotoristas();
  toast(novoActive ? '✅ Motorista reativado.' : '🚫 Motorista bloqueado - não aparece mais pra vincular a novas viagens.');
}

async function deleteDriverSafely(id) {
  const d = drivers.find((x) => x.id === id); if (!d) return;
  if (agenda.some((a) => (a.driver_ids || []).includes(id) || a.assigned_driver_id === id)) { toast('⚠️ Este motorista possui histórico de viagens. Use Bloquear para preservar o histórico.', true); return; }
  if (!window.confirm(`Excluir permanentemente o motorista ${d.name}? Esta ação não pode ser desfeita.`)) return;
  if (sb) { const { error } = await sb.from('drivers').delete().eq('id', id); if (error) { toast('❌ ' + error.message, true); return; } }
  else { drivers = drivers.filter((x) => x.id !== id); saveDemoData(); }
  await loadDrivers(); renderMotoristas(); toast('✅ Motorista excluído.');
}

function openDriverModal(id) {
  editDriverId = id || null;
  const m = editDriverId ? drivers.find((x) => x.id === editDriverId) : null;
  document.getElementById('newMotoristaNome').value = m ? m.name : '';
  document.getElementById('newMotoristaCnh').value = m ? (m.cnh || '') : '';
  document.getElementById('newMotoristaCnhVencimento').value = m ? (m.cnh_vencimento || '') : '';
  document.getElementById('newMotoristaTelefone').value = m ? (m.phone || '') : '';
  populateCooperativaSelect('newMotoristaCooperativaId', m ? m.cooperativa_id : '');
  const vSel = document.getElementById('newMotoristaVeiculo');
  if (vSel) {
    vSel.innerHTML = '<option value="">— nenhum —</option>' + vehicles.filter((v) => v.active !== false).map((v) => `<option value="${v.id}" ${m && m.vehicle_id === v.id ? 'selected' : ''}>${escapeHtml(v.plate)} (${v.capacity} lugares)</option>`).join('');
  }
  document.getElementById('driverModalTitle').textContent = m ? '👤 Editar motorista' : '👤 Novo motorista';
  document.getElementById('driverModal').classList.remove('hidden');
}
function closeDriverModal() { document.getElementById('driverModal').classList.add('hidden'); editDriverId = null; }
async function confirmSaveDriver() {
  const wasEdit = !!editDriverId;
  const name = document.getElementById('newMotoristaNome').value.trim();
  if (!name) { toast('⚠️ Informe o nome.', true); return; }
  const vSel = document.getElementById('newMotoristaVeiculo');
  const coopSel = document.getElementById('newMotoristaCooperativaId');
  const cooperativaId = (coopSel && coopSel.value) || null;
  const coop = cooperativaId ? cooperativas.find((c) => c.id === cooperativaId) : null;
  const vehicleId = (vSel && vSel.value) || null;
  const patch = {
    name,
    cnh: document.getElementById('newMotoristaCnh').value.trim() || null,
    cnh_vencimento: document.getElementById('newMotoristaCnhVencimento').value || null,
    phone: document.getElementById('newMotoristaTelefone').value.trim() || null,
    cooperativa_id: cooperativaId,
    cooperative: coop ? coop.name : null, // mantido por compatibilidade com telas antigas
    vehicle_id: vehicleId,
  };
  // PEDIDO DO USUÁRIO ("dar permissão para vincular 2 ou mais motoristas a
  // um veículo"): antes, salvar um motorista com um veículo desvinculava
  // automaticamente qualquer outro motorista que já estivesse nesse mesmo
  // veículo (só permitia 1 motorista por veículo). Removido - agora vários
  // motoristas podem apontar pro mesmo vehicle_id ao mesmo tempo (a tela de
  // Veículos já mostrava a lista de "Motorista(s)" no plural, preparada pra
  // isso). Nada é desvinculado automaticamente mais.
  if (wasEdit) {
    if (sb) {
      const { error } = await sb.from('drivers').update(patch).eq('id', editDriverId);
      if (error) { toast('❌ ' + error.message, true); return; }
    } else {
      const d = drivers.find((x) => x.id === editDriverId);
      if (d) Object.assign(d, patch);
      saveDemoData();
    }
  } else {
    patch.active = true;
    if (sb) {
      const { error } = await sb.from('drivers').insert([patch]);
      if (error) { toast('❌ ' + error.message, true); return; }
    } else {
      patch.id = 'd' + Date.now();
      drivers.push(patch);
      saveDemoData();
    }
  }
  await loadDrivers();
  renderMotoristas();
  renderVeiculos();
  closeDriverModal();
  toast(wasEdit ? '✅ Motorista atualizado!' : '✅ Motorista cadastrado!');
}

// ============ UNIDADES (escolas/entidades) ============
let editUnidadeId = null;

function renderUnidades() {
  const tbody = document.getElementById('unidadesTable');
  const selUn = document.getElementById('unidadesFiltroUnidade');
  const selTipo = document.getElementById('unidadesFiltroTipo');
  const fTipo = selTipo?.value || '';
  if (selUn) {
    const atual = selUn.value;
    const opcoes = schools.filter((s) => !fTipo || (fTipo === 'entidade' ? s.tipo === 'entidade' : s.tipo !== 'entidade'))
      .slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'));
    selUn.innerHTML = '<option value="">Todas</option>' + opcoes.map((s) => `<option value="${s.id}">${escapeHtml(s.acronym ? s.acronym + ' - ' + s.name : s.name)}</option>`).join('');
    selUn.value = opcoes.some((s) => s.id === atual) ? atual : '';
  }
  const fUn = selUn?.value || '';
  if (schools.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="text-center py-8 text-slate-500 text-sm">Nenhuma unidade cadastrada</td></tr>';
    return;
  }
  const lista = schools.filter((s) => (!fUn || s.id === fUn) && (!fTipo || (fTipo === 'entidade' ? s.tipo === 'entidade' : s.tipo !== 'entidade')));
  if (!lista.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="text-center py-8 text-slate-500 text-sm">Nenhuma unidade encontrada</td></tr>';
    return;
  }
  tbody.innerHTML = lista.map((s) => {
    const statusBadge = s.active === false
      ? '<span class="bg-slate-100 text-slate-500 px-2 py-1 rounded text-xs font-medium">Bloqueada</span>'
      : '<span class="bg-emerald-100 text-emerald-800 px-2 py-1 rounded text-xs font-medium">Ativa</span>';
    const toggleBtn = s.active === false
      ? `<button onclick="toggleSchoolActive('${s.id}')" class="ml-2 text-xs text-emerald-600 hover:text-emerald-800">Reativar</button>`
      : `<button onclick="toggleSchoolActive('${s.id}')" class="ml-2 text-xs text-red-600 hover:text-red-800">Bloquear</button>`;
    return `
    <tr class="hover:bg-slate-50">
      <td class="px-4 py-3 text-sm font-bold text-blue-700">${escapeHtml(s.acronym || '-')}</td>
      <td class="px-4 py-3 text-sm font-medium">${escapeHtml(s.name)}</td>
      <td class="px-4 py-3 text-sm">${s.tipo === 'entidade' ? 'Entidade' : 'Escola'}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(s.address || '-')}<div class="text-xs text-slate-500">${escapeHtml(s.city || '-')}</div></td>
      <td class="px-4 py-3 text-sm">${escapeHtml(s.email || '-')}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(s.phone || s.contact || '-')}</td>
      <td class="px-4 py-3 text-sm whitespace-nowrap">${statusBadge}<button onclick="openUnidadeModal('${s.id}')" class="ml-2 text-xs text-emerald-600 hover:text-emerald-800">Editar</button>${toggleBtn}<button onclick="deleteSchoolSafely('${s.id}')" class="ml-2 text-xs text-red-600 hover:text-red-800">Excluir</button></td>
    </tr>`;
  }).join('');
}

// Bloquear = some do seletor de unidade do wizard "Nova Solicitação" (não dá mais pra
// abrir viagem nova em nome dela) mas o histórico de viagens já feitas continua intacto.
// Excluir de verdade não é seguro aqui: profiles.school_id e excursions.school_id
// apontam pra schools com "on delete set null", ou seja, o Postgres deixaria excluir,
// mas toda viagem/usuário já ligado a essa unidade perderia essa informação de vez
// (viraria null) - bloquear evita essa perda de histórico e ainda é reversível.
async function toggleSchoolActive(id) {
  const s = schools.find((x) => x.id === id);
  if (!s) return;
  const novoActive = s.active === false;
  const patch = { active: novoActive };
  if (sb) {
    const { error } = await sb.from('schools').update(patch).eq('id', id);
    if (error) { toast('❌ ' + error.message, true); return; }
  } else {
    Object.assign(s, patch);
    saveDemoData();
  }
  await loadSchools();
  renderUnidades();
  toast(novoActive ? '✅ Unidade reativada.' : '🚫 Unidade bloqueada - não aparece mais pra novas solicitações.');
}

async function deleteSchoolSafely(id) {
  const s = schools.find((x) => x.id === id); if (!s) return;
  if (agenda.some((a) => a.school_id === id) || allProfiles.some((p) => p.school_id === id)) { toast('⚠️ Esta unidade possui viagens ou usuários vinculados. Use Bloquear para preservar o histórico.', true); return; }
  if (!window.confirm(`Excluir permanentemente a unidade ${s.name}? Esta ação não pode ser desfeita.`)) return;
  if (sb) { const { error } = await sb.from('schools').delete().eq('id', id); if (error) { toast('❌ ' + error.message, true); return; } }
  else { schools = schools.filter((x) => x.id !== id); saveDemoData(); }
  await loadSchools(); renderUnidades(); toast('✅ Unidade excluída.');
}

function openUnidadeModal(id) {
  editUnidadeId = id || null;
  const s = editUnidadeId ? schools.find((x) => x.id === editUnidadeId) : null;
  document.getElementById('newUnidadeSigla').value = s ? (s.acronym || '') : '';
  document.getElementById('newUnidadeNome').value = s ? s.name : '';
  document.getElementById('newUnidadeTipo').value = s ? s.tipo : 'escola';
  document.getElementById('newUnidadeEndereco').value = s ? (s.address || '') : '';
  document.getElementById('newUnidadeCidade').value = s ? (s.city || '') : '';
  document.getElementById('newUnidadeEmail').value = s ? (s.email || '') : '';
  document.getElementById('newUnidadeTelefone').value = s ? (s.phone || s.contact || '') : '';
  document.getElementById('unidadeModalTitle').textContent = s ? '🏫 Editar unidade' : '🏫 Nova unidade';
  document.getElementById('unidadeModal').classList.remove('hidden');
}
function closeUnidadeModal() { document.getElementById('unidadeModal').classList.add('hidden'); editUnidadeId = null; }
async function confirmSaveUnidade() {
  const wasEdit = !!editUnidadeId;
  const name = document.getElementById('newUnidadeNome').value.trim();
  if (!name) { toast('⚠️ Informe o nome da unidade.', true); return; }
  const patch = {
    acronym: document.getElementById('newUnidadeSigla').value.trim().toUpperCase() || null,
    name,
    tipo: document.getElementById('newUnidadeTipo').value,
    address: document.getElementById('newUnidadeEndereco').value.trim() || null,
    city: document.getElementById('newUnidadeCidade').value.trim() || null,
    email: document.getElementById('newUnidadeEmail').value.trim() || null,
    phone: document.getElementById('newUnidadeTelefone').value.trim() || null,
  };
  if (wasEdit) {
    if (sb) {
      const { error } = await sb.from('schools').update(patch).eq('id', editUnidadeId);
      if (error) { toast('❌ ' + error.message, true); return; }
    } else {
      const s = schools.find((x) => x.id === editUnidadeId);
      if (s) Object.assign(s, patch);
      saveDemoData();
    }
  } else {
    if (sb) {
      const { error } = await sb.from('schools').insert([patch]);
      if (error) { toast('❌ ' + error.message, true); return; }
    } else {
      patch.id = 's' + Date.now();
      schools.push(patch);
      saveDemoData();
    }
  }
  await loadSchools();
  renderUnidades();
  closeUnidadeModal();
  toast(wasEdit ? '✅ Unidade atualizada!' : '✅ Unidade cadastrada!');
}

// ============ COOPERATIVAS + CONFIGURAÇÕES DE E-MAIL ============
let editCooperativaId = null;

function renderCooperativas() {
  // Perfil administrativo: "Envio de e-mail" continua só do Admin; edição conforme o perfil.
  const podeEditarCoop = currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('cooperativas'));
  document.getElementById('cooperativasSettingsBox')?.classList.toggle('hidden', currentUser?.role !== 'admin');
  document.getElementById('btnNovaCooperativa')?.classList.toggle('hidden', !podeEditarCoop);
  const tbody = document.getElementById('cooperativasTable');
  if (cooperativas.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="text-center py-8 text-slate-500 text-sm">Nenhuma cooperativa cadastrada</td></tr>';
    return;
  }
  tbody.innerHTML = cooperativas.map((c) => {
    const statusBadge = c.active === false
      ? '<span class="bg-slate-100 text-slate-500 px-2 py-1 rounded text-xs font-medium">Bloqueada</span>'
      : '<span class="bg-emerald-100 text-emerald-800 px-2 py-1 rounded text-xs font-medium">Ativa</span>';
    const toggleBtn = c.active === false
      ? `<button onclick="toggleCooperativaActive('${c.id}')" class="ml-2 text-xs text-emerald-600 hover:text-emerald-800">Reativar</button>`
      : `<button onclick="toggleCooperativaActive('${c.id}')" class="ml-2 text-xs text-red-600 hover:text-red-800">Bloquear</button>`;
    return `
    <tr class="hover:bg-slate-50">
      <td class="px-4 py-3 text-sm font-medium">${escapeHtml(c.name)}</td>
      <td class="px-4 py-3 text-sm">${c.email ? escapeHtml(c.email) : '<span class="text-amber-600">sem e-mail cadastrado</span>'}</td>
      <td class="px-4 py-3 text-sm">${escapeHtml(c.phone || '-')}</td>
      <td class="px-4 py-3 text-xs"><span class="block ${c.opera_atf === false ? 'text-slate-400' : 'text-amber-700'}">${c.opera_atf === false ? '— ATF' : '✓ ATF'}</span><span class="block ${c.opera_pcd ? 'text-violet-700' : 'text-slate-400'}">${c.opera_pcd ? '✓ PCD' : '— PCD'}</span></td>
      <td class="px-4 py-3 text-sm whitespace-nowrap">${statusBadge}${podeEditarCoop ? `<button onclick="openCooperativaModal('${c.id}')" class="ml-2 text-xs text-emerald-600 hover:text-emerald-800">Editar</button>${toggleBtn}` : ''}</td>
    </tr>`;
  }).join('');
}

// Bloquear = some das listas de "vincular a um motorista novo" (populateCooperativaSelect)
// mas continua existindo pra viagens já enviadas a ela (histórico/relatórios). Exclusão de
// verdade fica arriscada aqui também: drivers.cooperativa_id referencia cooperativas sem
// problema de FK (on delete set null), mas apagar perderia esse vínculo de motoristas que
// já usaram essa cooperativa - bloquear preserva o histórico sem impedir reverter depois.
async function toggleCooperativaActive(id) {
  const c = cooperativas.find((x) => x.id === id);
  if (!c) return;
  const novoActive = c.active === false;
  const patch = { active: novoActive };
  if (sb) {
    const { error } = await sb.from('cooperativas').update(patch).eq('id', id);
    if (error) { toast('❌ ' + error.message, true); return; }
  } else {
    Object.assign(c, patch);
    saveDemoData();
  }
  await loadCooperativas();
  renderCooperativas();
  toast(novoActive ? '✅ Cooperativa reativada.' : '🚫 Cooperativa bloqueada - não aparece mais pra vincular a novos motoristas.');
}

function openCooperativaModal(id) {
  editCooperativaId = id || null;
  const c = editCooperativaId ? cooperativas.find((x) => x.id === editCooperativaId) : null;
  document.getElementById('newCooperativaNome').value = c ? c.name : '';
  document.getElementById('newCooperativaEmail').value = c ? (c.email || '') : '';
  document.getElementById('newCooperativaTelefone').value = c ? (c.phone || '') : '';
  document.getElementById('newCooperativaOperaAtf').checked = c ? c.opera_atf !== false : true;
  document.getElementById('newCooperativaOperaPcd').checked = c ? !!c.opera_pcd : false;
  document.getElementById('cooperativaModalTitle').textContent = c ? '📨 Editar cooperativa' : '📨 Nova cooperativa';
  document.getElementById('cooperativaModal').classList.remove('hidden');
}
function closeCooperativaModal() { document.getElementById('cooperativaModal').classList.add('hidden'); editCooperativaId = null; }
async function confirmSaveCooperativa() {
  const wasEdit = !!editCooperativaId;
  const name = document.getElementById('newCooperativaNome').value.trim();
  if (!name) { toast('⚠️ Informe o nome da cooperativa.', true); return; }
  const patch = {
    name,
    email: document.getElementById('newCooperativaEmail').value.trim() || null,
    phone: document.getElementById('newCooperativaTelefone').value.trim() || null,
    opera_atf: document.getElementById('newCooperativaOperaAtf').checked,
    opera_pcd: document.getElementById('newCooperativaOperaPcd').checked,
  };
  if (wasEdit) {
    if (sb) {
      const { error } = await sb.from('cooperativas').update(patch).eq('id', editCooperativaId);
      if (error) { toast('❌ ' + error.message, true); return; }
    } else {
      const c = cooperativas.find((x) => x.id === editCooperativaId);
      if (c) Object.assign(c, patch);
      saveDemoData();
    }
  } else {
    if (sb) {
      const { error } = await sb.from('cooperativas').insert([patch]);
      if (error) { toast('❌ ' + error.message, true); return; }
    } else {
      patch.id = 'c' + Date.now();
      cooperativas.push(patch);
      saveDemoData();
    }
  }
  await loadCooperativas();
  renderCooperativas();
  closeCooperativaModal();
  toast(wasEdit ? '✅ Cooperativa atualizada!' : '✅ Cooperativa cadastrada!');
}

function fillSettingsForm() {
  document.getElementById('settingsRemetenteNome').value = 'Bora Lá - Excursões / Semed Nova Lima';
  document.getElementById('settingsRemetenteEmail').value = appSettings.email_copia_setor || appSettings.remetente_email || '';
  document.getElementById('settingsDriveUploadUrl').value = appSettings.drive_upload_url || '';
  lockDriveUploadUrl();
}
let driveUploadUrlUnlocked = false;
function lockDriveUploadUrl() {
  driveUploadUrlUnlocked = false;
  const input = document.getElementById('settingsDriveUploadUrl');
  const button = document.getElementById('btnUnlockDriveUrl');
  if (input) { input.readOnly = true; input.classList.add('bg-slate-50', 'text-slate-500', 'cursor-not-allowed'); }
  if (button) { button.textContent = '🔒 Desbloquear URL'; button.className = 'shrink-0 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800'; }
}
function unlockDriveUploadUrl() {
  const confirmation = window.prompt('Para alterar a URL de upload do Google Drive, digite exatamente: ALTERAR DRIVE');
  if (confirmation !== 'ALTERAR DRIVE') { toast('⚠️ URL do Drive continua protegida.', true); return; }
  driveUploadUrlUnlocked = true;
  const input = document.getElementById('settingsDriveUploadUrl');
  const button = document.getElementById('btnUnlockDriveUrl');
  if (input) { input.readOnly = false; input.classList.remove('bg-slate-50', 'text-slate-500', 'cursor-not-allowed'); input.focus(); }
  if (button) { button.textContent = '🔓 URL liberada'; button.className = 'shrink-0 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800'; }
  toast('🔓 URL liberada somente para esta alteração.');
}
async function confirmSaveSettings() {
  const nome = 'Bora Lá - Excursões / Semed Nova Lima';
  const email = document.getElementById('settingsRemetenteEmail').value.trim();
  const driveUrl = document.getElementById('settingsDriveUploadUrl').value.trim();
  const driveUrlChanged = driveUrl !== (appSettings.drive_upload_url || '').trim();
  if (driveUrlChanged && !driveUploadUrlUnlocked) { toast('⚠️ Desbloqueie a URL do Drive antes de alterá-la.', true); return; }
  if (sb) {
    const { error: e1 } = await sb.from('app_settings').upsert({ key: 'remetente_nome', value: nome });
    const { error: e2 } = await sb.from('app_settings').upsert({ key: 'remetente_email', value: email });
    const { error: e4 } = await sb.from('app_settings').upsert({ key: 'email_copia_setor', value: email });
    const { error: e3 } = driveUrlChanged ? await sb.rpc('set_drive_upload_url', { p_value: driveUrl, p_confirmation: 'ALTERAR DRIVE' }) : { error: null };
    if (e1 || e2 || e3 || e4) { toast('❌ Erro ao salvar configurações: ' + ((e1 || e2 || e3 || e4).message), true); return; }
  }
  appSettings = { remetente_nome: nome, remetente_email: email, email_copia_setor: email, drive_upload_url: driveUrl, escala_emails: appSettings.escala_emails || '' };
  if (!sb) saveDemoData();
  lockDriveUploadUrl();
  toast('✅ Configurações salvas!');
}

// ============ PDF ============
// ============ RELATÓRIOS (filtros próprios: período + unidade) ============
function populateUnidadeFilterSelect(selId) {
  const sel = document.getElementById(selId);
  if (!sel) return;
  const atual = sel.value;
  sel.innerHTML = '<option value="">Todas</option>'
    + schools.filter((s) => s.tipo !== 'entidade').map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')
    + '<option value="__OUTROS__">Entidade / Outro</option>';
  sel.value = atual;
}

function populateRelatorioFilters() {
  const tipo = document.getElementById('relTipo');
  const role = currentUser?.role;
  if (tipo) {
    // Cada perfil só vê os relatórios liberados para ele (ver RELATORIOS_POR_PERFIL).
    const permitidos = new Set(relatoriosPermitidos(role));
    Array.from(tipo.options).forEach((option) => { const ok = permitidos.has(option.value); option.hidden = !ok; option.disabled = !ok; });
    if (!permitidos.has(tipo.value)) tipo.value = [...permitidos][0] || 'escala';
  }
  populateUnidadeFilterSelect('relFiltroUnidade');
  // Escola: unidade travada na própria escola. Motorista/Escola: sem filtro de motorista.
  const relUnidade = document.getElementById('relFiltroUnidade');
  if (relUnidade) { relUnidade.disabled = role === 'escola'; if (role === 'escola') relUnidade.value = currentUser.schoolId || ''; }
  document.getElementById('relFiltroMotorista')?.closest('div')?.classList.toggle('hidden', ['escola', 'motorista'].includes(role));
  if (['escola', 'motorista', 'agente_externo', 'pedagogia'].includes(role)) document.getElementById('btnNotificarViagens')?.classList.add('hidden');
  const motorista = document.getElementById('relFiltroMotorista');
  if (motorista) {
    const atual = motorista.value;
    const motoristasVisiveis = currentUser?.role === 'agente_externo'
      ? drivers.filter((d) => d.active !== false && driverBelongsToCooperativa(d, currentUser.cooperativaId))
      : drivers.filter((d) => d.active !== false);
    motorista.innerHTML = '<option value="">Todos</option>' + motoristasVisiveis.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}${driverVehicle(d.id)?.plate ? ' · ' + escapeHtml(driverVehicle(d.id).plate) : ''}</option>`).join('');
    motorista.value = atual;
  }
  // Admin: relatório Veículos e filtros de Tipo de veículo / Cooperativa.
  const ehAdminRel = currentUser?.role === 'admin';
  document.getElementById('relFiltroTipoVeiculoWrap')?.classList.toggle('hidden', !ehAdminRel);
  document.getElementById('relFiltroCooperativaWrap')?.classList.toggle('hidden', !ehAdminRel);
  const relCoop = document.getElementById('relFiltroCooperativa');
  if (relCoop && ehAdminRel) { const atual = relCoop.value; relCoop.innerHTML = '<option value="">Todas</option>' + cooperativas.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join(''); relCoop.value = atual; }
  const podeEnviar = currentUser?.role === 'admin';
  document.getElementById('btnEnviarEscala')?.classList.toggle('hidden', !podeEnviar);
  document.getElementById('btnConfigurarEmailsEscala')?.classList.toggle('hidden', !podeEnviar);
  navRelatorios();
}

// Relatórios: os tipos liberados ficam numa lista à esquerda (mesmo campo "Tipo de relatório" por baixo).
function navRelatorios() {
  const tipo = document.getElementById('relTipo'); const sec = document.getElementById('screen-relatorios');
  if (!tipo || !sec) return;
  let nav = document.getElementById('relNav');
  if (!nav) {
    const painel = sec.firstElementChild;
    const grid = document.createElement('div'); grid.className = 'pend-layout';
    nav = document.createElement('nav'); nav.id = 'relNav'; nav.className = 'lado-nav'; nav.setAttribute('aria-label', 'Tipos de relatório');
    const dir = document.createElement('div'); dir.className = 'pend-direita';
    sec.insertBefore(grid, painel); grid.appendChild(nav); grid.appendChild(dir); dir.appendChild(painel);
    tipo.closest('div')?.classList.add('hidden');
    tipo.addEventListener('change', navRelatorios);
  }
  nav.innerHTML = [...tipo.options].filter((o) => !o.hidden && !o.disabled).map((o) => `<button type="button" class="${o.value === tipo.value ? 'on' : ''}" onclick="escolherRelatorio('${o.value}')">${escapeHtml(o.textContent)}</button>`).join('');
}
function escolherRelatorio(valor) {
  const tipo = document.getElementById('relTipo'); if (!tipo) return;
  tipo.value = valor; navRelatorios(); renderRelatorioPreview();
}

function clearRelatorioFilters() {
  ['relFiltroInicio', 'relFiltroFim'].forEach((id) => { const field = document.getElementById(id); if (field) field.value = ''; });
  const unidade = document.getElementById('relFiltroUnidade'); if (unidade) unidade.value = '';
  const motorista = document.getElementById('relFiltroMotorista'); if (motorista) motorista.value = '';
  const situacao = document.getElementById('relFiltroSituacao'); if (situacao) situacao.value = '';
  ['relFiltroTipoVeiculo', 'relFiltroCooperativa'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
  renderRelatorioPreview();
}

function setRelatorioHoje() {
  const hoje = fmtDate(new Date());
  const inicio = document.getElementById('relFiltroInicio');
  const fim = document.getElementById('relFiltroFim');
  if (inicio) inicio.value = hoje;
  if (fim) fim.value = hoje;
  renderRelatorioPreview();
}

function setRelatorioAmanha() {
  const d = new Date(); d.setDate(d.getDate() + 1);
  const amanha = fmtDate(d);
  const inicio = document.getElementById('relFiltroInicio');
  const fim = document.getElementById('relFiltroFim');
  if (inicio) inicio.value = amanha;
  if (fim) fim.value = amanha;
  renderRelatorioPreview();
}

function escalaRowsOrdenadas() {
  return filterRelatorio().slice().sort((a, b) => `${a.trip_date}${a.departure_time}`.localeCompare(`${b.trip_date}${b.departure_time}`));
}

function escalaPeriodoLabel() {
  const inicio = document.getElementById('relFiltroInicio')?.value || '';
  const fim = document.getElementById('relFiltroFim')?.value || '';
  if (inicio && fim && inicio === fim) return new Date(inicio + 'T00:00').toLocaleDateString('pt-BR');
  return inicio || fim ? `${inicio ? new Date(inicio + 'T00:00').toLocaleDateString('pt-BR') : 'início'} a ${fim ? new Date(fim + 'T00:00').toLocaleDateString('pt-BR') : 'fim'}` : 'todas as datas';
}

function escalaDestinatarios() {
  return (appSettings.escala_emails || '').split(/[;,\n]+/).map((email) => email.trim().toLowerCase()).filter((email, index, all) => email && all.indexOf(email) === index);
}

function openEscalaEmailsModal(configurar = true) {
  if (currentUser?.role !== 'admin') return;
  const rows = escalaRowsOrdenadas();
  document.getElementById('escalaEmailPeriodo').textContent = `Período selecionado: ${escalaPeriodoLabel()}`;
  document.getElementById('escalaEmailsConfigWrap').classList.remove('hidden');
  document.getElementById('escalaEmailsInput').value = appSettings.escala_emails || '';
  document.getElementById('escalaEnvioResumo').innerHTML = `<strong>${rows.length}</strong> viagem(ns) confirmada(s) e escalada(s) serão enviadas para: <strong>${escalaDestinatarios().join(', ') || 'nenhum e-mail configurado'}</strong>.`;
  document.getElementById('escalaMensagemPreview').innerHTML = buildEscalaEmailHtml(rows, true);
  document.getElementById('btnConfirmarEnvioEscala').classList.remove('hidden');
  document.getElementById('escalaEmailsModal').classList.remove('hidden');
}
function openEnviarEscalaModal() { openEscalaEmailsModal(false); }
function closeEscalaEmailsModal() { document.getElementById('escalaEmailsModal').classList.add('hidden'); }
async function saveEscalaEmails() {
  const value = document.getElementById('escalaEmailsInput').value.trim();
  const invalidos = value.split(/[;,\n]+/).map((email) => email.trim()).filter((email) => email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
  if (invalidos.length) { toast(`⚠️ E-mail inválido: ${invalidos[0]}`, true); return; }
  if (sb) {
    const { error } = await sb.from('app_settings').upsert({ key: 'escala_emails', value });
    if (error) { toast('❌ Não foi possível salvar os destinatários: ' + error.message, true); return; }
  }
  appSettings.escala_emails = value;
  if (!sb) saveDemoData();
  toast('✅ Destinatários da escala salvos.');
  openEscalaEmailsModal(false);
}

function buildEscalaEmailText(rows) {
  const linhas = rows.map((a, index) => `${index + 1}. ${new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR')} | ${horaComH(a.departure_time)} → ${horaComH(a.return_time)}\n${originName(a)} (${originAddress(a) || '-'}) → ${a.destination || '-'} (${a.destination_address || a.city || '-'})\nPSS: ${totalPassengers(a)} | ATF: ${ATF_LABELS[a.atf_status] || a.atf_status || '-'} | Motorista(s): ${(a.driver_ids || []).map(driverLabel).join(' / ') || '-'} `).join('\n\n');
  return `Bora Lá - Excursões / Semed Nova Lima\n\nESCALA DE TRANSPORTE\nPeríodo: ${escalaPeriodoLabel()}\n\n${linhas || 'Nenhuma viagem confirmada e escalada para o período selecionado.'}`;
}

function buildEscalaEmailHtml(rows, somenteQuadro = false) {
  const table = rows.length
    ? `<table style="width:100%;border-collapse:collapse;font-family:Arial,sans-serif;font-size:13px"><thead><tr style="background:#5b21b6;color:#fff"><th style="padding:9px;border:1px solid #ddd">Data</th><th style="padding:9px;border:1px solid #ddd">Horário</th><th style="padding:9px;border:1px solid #ddd">Origem</th><th style="padding:9px;border:1px solid #ddd">Destino</th><th style="padding:9px;border:1px solid #ddd">Pass.</th><th style="padding:9px;border:1px solid #ddd">Motorista / veículo</th></tr></thead><tbody>${rows.map((a) => `<tr><td style="padding:8px;border:1px solid #ddd">${new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR')}</td><td style="padding:8px;border:1px solid #ddd">${escapeHtml(horaComH(a.departure_time))} → ${escapeHtml(horaComH(a.return_time))}</td><td style="padding:8px;border:1px solid #ddd">${escapeHtml(originName(a))}${a.origin_acronym ? ` (${escapeHtml(a.origin_acronym)})` : ''}</td><td style="padding:8px;border:1px solid #ddd">${escapeHtml(a.destination || '-')}</td><td style="padding:8px;border:1px solid #ddd;text-align:center">${totalPassengers(a)}</td><td style="padding:8px;border:1px solid #ddd">${escapeHtml((a.driver_ids || []).map(driverLabel).join(' / ') || '-')}</td></tr>`).join('')}</tbody></table>`
    : '<p style="padding:16px">Nenhuma viagem confirmada e escalada no período.</p>';
  if (somenteQuadro) return table;
  return `<div style="max-width:820px;font-family:Arial,sans-serif;color:#0f172a;line-height:1.45"><table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse"><tr><td style="width:46px;padding:0 10px 8px 0;vertical-align:middle"><img src="${escapeHtml(notificacaoViagensFaviconUrl())}" width="42" height="42" alt="Bora Lá" style="display:block;width:42px;height:42px;border:0"></td><td style="padding:0 0 8px;vertical-align:middle"><div style="font-size:18px;font-weight:700">Bora Lá | Escala de transporte</div><div style="font-size:11px;color:#475569">SEMED Nova Lima</div></td></tr></table><div style="height:2px;background:#16a34a;margin:3px 0 14px"></div><p><strong>Período:</strong> ${escapeHtml(escalaPeriodoLabel())}</p>${table}<p style="margin-top:18px">Atenciosamente,<br><strong>Bora Lá - Excursões / Semed Nova Lima</strong></p></div>`;
}
async function sendEscalaEmail() {
  if (currentUser?.role !== 'admin') return;
  const destinatarios = escalaDestinatarios(); const rows = escalaRowsOrdenadas();
  if (!destinatarios.length) { toast('⚠️ Configure ao menos um e-mail destinatário.', true); return; }
  if (!rows.length) { toast('⚠️ Não há viagens confirmadas e escaladas para enviar.', true); return; }
  const subject = `Escala de transporte - ${escalaPeriodoLabel()}`;
  const text = buildEscalaEmailText(rows);
  const html = buildEscalaEmailHtml(rows);
  const copia = appSettings.email_copia_setor || appSettings.remetente_email || '';
  let enviados = 0;
  for (const email of destinatarios) if (await tentarEnviarEmailAutomatico(email, subject, text, copia && copia !== email ? copia : '', html)) enviados++;
  if (enviados === destinatarios.length) { closeEscalaEmailsModal(); toast(`✉️ Escala enviada para ${enviados} destinatário(s).`); return; }
  toast(`❌ ${enviados} de ${destinatarios.length} envio(s) concluído(s). ${ultimoErroEnvioAutomatico || 'Verifique a função de envio e tente novamente.'}`, true);
}

// ============ NOTIFICAÇÃO DE VIAGENS ÀS UNIDADES ============
// O filtro é independente do relatório em tela: parte de uma única data e só traz
// viagens já aprovadas e com motorista atribuído, sempre em ordem de saída.
function viagensNotificacaoBase(data) {
  return agenda.filter((a) => a.trip_date === data
    && a.admin_decision === 'aprovada'
    && !['cancelada', 'reprovada'].includes(a.situacao)
    && (a.driver_ids || []).length > 0)
    .sort((a, b) => String(a.departure_time || '').localeCompare(String(b.departure_time || '')));
}

function emailUnidadeDaViagem(trip) {
  if (trip?.requester_email) return String(trip.requester_email).trim();
  const escola = schools.find((s) => s.id === trip?.school_id);
  if (escola?.email) return String(escola.email).trim();
  const perfil = allProfiles.find((p) => p.role === 'escola' && p.school_id === trip?.school_id && p.active !== false && p.email);
  return perfil?.email ? String(perfil.email).trim() : '';
}

function tituloNotificacaoViagens(data) {
  return `Confirmar viagem(ns) - ${data ? new Date(`${data}T00:00`).toLocaleDateString('pt-BR') : ''}`;
}

function motoristasNotificacao(a) {
  const nomes = (a.driver_ids || []).map(driverLabel).filter((nome) => nome && nome !== '—');
  return nomes.length ? nomes.join(' / ') : 'A definir';
}

function confirmacaoEscolaLabel(a) { return a?.escola_confirmada_em ? 'Confirmada' : 'Pendente'; }

function buildNotificacaoViagensText(rows) {
  const mostrarConfirmacao = rows.some((a) => !a.escola_confirmada_em);
  const linhas = rows.map((a, index) => `${index + 1}. ${TURNO_LABELS[turnoFromHora(a.departure_time) || a.turno] || '-'} | ${horaComH(a.departure_time)} às ${horaComH(a.return_time)} — ${originName(a)} → ${a.destination || '-'}\nPassageiros: ${totalPassengers(a)}${mostrarConfirmacao ? ` | Confirmação: ${confirmacaoEscolaLabel(a)}` : ''}`).join('\n\n');
  return `${saudacaoEmailBrasilia()} equipe!\n\nEstá tudo pronto para a(s) viagem(ns) abaixo. Para liberarmos o(s) veículo(s), pedimos que a unidade confirme a viagem no Bora Lá. Aproveite para conferir com atenção os horários e a quantidade de passageiros.\n\nCaso haja pendência de confirmação, acesse o Bora Lá, vá ao menu Agenda, localize as viagens abaixo e clique em "Confirmar" na coluna Ações.\n\n${linhas}\n\nLembramos que o cuidado com o(s) veículo(s) durante a viagem é responsabilidade da unidade solicitante. Contamos com a colaboração de todos!\n\nObrigado e boa viagem!\nBora Lá - Excursões / Semed Nova Lima`;
}

// Impede que os clientes de e-mail transformem automaticamente nomes e endereços em links.
function textoEmailSemHiperlink(valor) {
  return String(valor || '')
    .replace(/ /g, '\u00a0')
    .replace(/([.,;:@])/g, '$1\u200b');
}

function notificacaoViagensFaviconUrl() {
  return 'https://neil-semed.github.io/Bora_la/assets/favicon-512.png';
}

let boraLaPdfFaviconPromise = null;
async function boraLaPdfFaviconData() {
  if (!boraLaPdfFaviconPromise) boraLaPdfFaviconPromise = fetch('assets/favicon-512.png')
    .then((r) => r.ok ? r.blob() : Promise.reject(new Error('favicon indisponível')))
    .then((blob) => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); }))
    .catch(() => null);
  return boraLaPdfFaviconPromise;
}

async function addBoraLaPdfHeader(doc, title, subtitle = '') {
  const pageWidth = doc.internal.pageSize.getWidth();
  const favicon = await boraLaPdfFaviconData();
  if (favicon) doc.addImage(favicon, 'PNG', 10, 8, 11, 11);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
  doc.text(`Bora Lá | ${title}`, favicon ? 24 : 10, 13);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(71, 85, 105);
  doc.text(subtitle || 'SEMED Nova Lima', favicon ? 24 : 10, 18);
  doc.setDrawColor(5, 150, 105); doc.setLineWidth(.55); doc.line(10, 22, pageWidth - 10, 22);
  doc.setTextColor(0, 0, 0);
  return 27;
}

function buildNotificacaoViagensHtml(rows, somenteQuadro = false) {
  const dataLabel = rows[0]?.trip_date
    ? new Date(`${rows[0].trip_date}T00:00`).toLocaleDateString('pt-BR')
    : '';
  const mostrarConfirmacao = rows.some((a) => !a.escola_confirmada_em);
  const w = mostrarConfirmacao ? ['9%', '9%', '9%', '24%', '30%', '7%', '12%'] : ['9%', '9%', '10%', '27%', '36%', '9%'];
  const table = rows.length
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;table-layout:fixed;font-family:Arial,sans-serif;font-size:13px"><thead><tr style="background:#e5e7eb;color:#111827"><th style="width:${w[0]};border:1px solid #cbd5e1;padding:9px 5px;font-size:11px;text-align:center">TURNO</th><th style="width:${w[1]};border:1px solid #cbd5e1;padding:9px 5px;font-size:11px;text-align:center">SAÍDA</th><th style="width:${w[2]};border:1px solid #cbd5e1;padding:9px 5px;font-size:11px;text-align:center">RETORNO</th><th style="width:${w[3]};border:1px solid #cbd5e1;padding:9px 6px;font-size:11px;text-align:center">ORIGEM</th><th style="width:${w[4]};border:1px solid #cbd5e1;padding:9px 6px;font-size:11px;text-align:center">DESTINO</th><th style="width:${w[5]};border:1px solid #cbd5e1;padding:9px 5px;font-size:11px;text-align:center">PASS</th>${mostrarConfirmacao ? `<th style="width:${w[6]};border:1px solid #cbd5e1;padding:9px 5px;font-size:11px;text-align:center">CONFIRMAÇÃO</th>` : ''}</tr></thead><tbody>${rows.map((a, index) => { const origem = `${originName(a)}${a.origin_acronym ? ` (${a.origin_acronym})` : ''}`; const destinoDaMesmaUnidade = String(a.destination || '').trim().toLocaleLowerCase('pt-BR') === String(originName(a) || '').trim().toLocaleLowerCase('pt-BR'); const enderecoDestino = destinoDaMesmaUnidade ? '' : [a.destination_address, a.city].filter(Boolean).filter((valor, posicao, lista) => !posicao || String(valor).trim().toLocaleLowerCase('pt-BR') !== String(lista[0]).trim().toLocaleLowerCase('pt-BR')).join(' · '); return `<tr style="background:${index % 2 ? '#f8fafc' : '#ffffff'}"><td style="border:1px solid #dbe2ea;padding:10px 5px;text-align:center;font-weight:700;vertical-align:middle">${escapeHtml(TURNO_LABELS[turnoFromHora(a.departure_time) || a.turno] || '-')}</td><td style="border:1px solid #dbe2ea;padding:10px 5px;text-align:center;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;vertical-align:middle">${escapeHtml(horaComH(a.departure_time))}</td><td style="border:1px solid #dbe2ea;padding:10px 5px;text-align:center;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;vertical-align:middle">${escapeHtml(horaComH(a.return_time))}</td><td style="border:1px solid #dbe2ea;padding:10px 6px;vertical-align:middle;word-break:break-word"><strong style="font-size:11px">${escapeHtml(textoEmailSemHiperlink(origem))}</strong></td><td style="border:1px solid #dbe2ea;padding:10px 6px;vertical-align:middle;word-break:break-word"><strong style="font-size:11px">${escapeHtml(textoEmailSemHiperlink(a.destination || '-'))}</strong>${enderecoDestino ? `<br><span style="color:#64748b;font-size:10px">${escapeHtml(textoEmailSemHiperlink(enderecoDestino))}</span>` : ''}</td><td style="border:1px solid #dbe2ea;padding:10px 5px;text-align:center;font-weight:700;vertical-align:middle">${totalPassengers(a)}</td>${mostrarConfirmacao ? `<td style="border:1px solid #dbe2ea;padding:10px 5px;text-align:center;font-weight:700;font-size:11px;vertical-align:middle;color:${a.escola_confirmada_em ? '#2563eb' : '#000000'}">${confirmacaoEscolaLabel(a)}</td>` : ''}</tr>`; }).join('')}</tbody></table>`
    : '<p style="padding:16px">Selecione ao menos uma origem com viagem escalada.</p>';
  if (somenteQuadro) return table;
  return `<div style="max-width:820px;font-family:Arial,sans-serif;color:#0f172a;line-height:1.45"><style>a{color:inherit!important;text-decoration:none!important;pointer-events:none!important}</style><table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse"><tr><td style="width:46px;padding:0 10px 8px 0;vertical-align:middle"><img src="${escapeHtml(notificacaoViagensFaviconUrl())}" width="42" height="42" alt="Bora Lá" style="display:block;width:42px;height:42px;border:0"></td><td style="padding:0 0 8px;vertical-align:middle"><div style="font-size:18px;font-weight:700">Bora Lá | Confirmação de viagens</div><div style="font-size:11px;color:#475569">SEMED Nova Lima</div></td></tr></table><div style="height:3px;background:#16a34a;margin:3px 0 14px"></div><p style="margin:0 0 8px"><strong>Data:</strong> ${escapeHtml(dataLabel || '-')} &nbsp;·&nbsp; <strong>Viagens:</strong> ${rows.length}</p><p style="margin:0 0 14px">${saudacaoEmailBrasilia()} equipe!<br>Está tudo pronto para a(s) viagem(ns) abaixo. Para liberarmos o(s) veículo(s), pedimos que a unidade <strong>confirme a viagem no Bora Lá</strong>. Aproveite para conferir com atenção os horários e a quantidade de passageiros.</p><div style="margin:0 0 14px;padding:11px 13px;border:1px solid #a7f3d0;background:#ecfdf5;border-radius:8px;font-size:13px;color:#065f46">Caso haja pendência de confirmação, acesse o Bora Lá, vá ao menu <strong>Agenda</strong>, localize as viagens abaixo e clique em <strong>✅ Confirmar</strong> na coluna <strong>Ações</strong>.</div>${table}<p style="border-left:4px solid #f59e0b;background:#fffbeb;color:#78350f;margin:18px 0 0;padding:11px 13px;font-size:13px">Lembramos que o cuidado com o(s) veículo(s) durante a viagem é responsabilidade da unidade solicitante. Contamos com a colaboração de todos!</p><p style="margin:18px 0 0">Obrigado e boa viagem!<br><strong>Bora Lá - Excursões / Semed Nova Lima</strong></p></div>`;
}

function openNotificarViagensModal() {
  if (!(currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && (canEditScreen('relatorios') || canEditScreen('agenda'))))) { toast('⚠️ Seu perfil não pode enviar esta notificação.', true); return; }
  const inicio = document.getElementById('relFiltroInicio')?.value || '';
  const fim = document.getElementById('relFiltroFim')?.value || '';
  const data = inicio && inicio === fim ? inicio : fmtDate(new Date());
  const input = document.getElementById('notificarViagensData');
  if (input) input.value = data;
  notificacaoViagensOrigensSelecionadas = new Set();
  renderNotificarViagensModal(false);
  document.getElementById('notificarViagensModal')?.classList.remove('hidden');
}

function closeNotificarViagensModal() {
  document.getElementById('notificarViagensModal')?.classList.add('hidden');
}

function toggleNotificacaoViagensOrigem(chave, marcada) {
  if (marcada) notificacaoViagensOrigensSelecionadas.add(chave);
  else notificacaoViagensOrigensSelecionadas.delete(chave);
  renderNotificarViagensModal(false);
}

function limparNotificacaoViagensOrigens() {
  notificacaoViagensOrigensSelecionadas.clear();
  renderNotificarViagensModal(false);
}

function renderNotificarViagensModal(inicializarOrigens = true) {
  const data = document.getElementById('notificarViagensData')?.value || '';
  const rows = viagensNotificacaoBase(data);
  const porOrigem = new Map();
  rows.forEach((a) => {
    const chave = origemFiltroId(a);
    if (!porOrigem.has(chave)) porOrigem.set(chave, { nome: originName(a), rows: [] });
    porOrigem.get(chave).rows.push(a);
  });
  const chaves = [...porOrigem.keys()];
  if (inicializarOrigens) {
    notificacaoViagensOrigensSelecionadas = new Set();
  } else {
    notificacaoViagensOrigensSelecionadas = new Set([...notificacaoViagensOrigensSelecionadas].filter((chave) => porOrigem.has(chave)));
  }

  const origemWrap = document.getElementById('notificarViagensOrigens');
  if (origemWrap) origemWrap.innerHTML = chaves.length
    ? chaves.map((chave) => {
      const grupo = porOrigem.get(chave);
      const temEmail = emailUnidadeDaViagem(grupo.rows[0]);
      return `<label class="flex items-start gap-2 rounded-md bg-white px-2 py-1.5 text-sm"><input type="checkbox" ${notificacaoViagensOrigensSelecionadas.has(chave) ? 'checked' : ''} onchange="toggleNotificacaoViagensOrigem('${escapeHtml(chave)}',this.checked)"><span>${escapeHtml(grupo.nome)} <span class="text-xs text-slate-400">(${grupo.rows.length})${temEmail ? '' : ' · sem e-mail'}</span></span></label>`;
    }).join('')
    : '<p class="text-sm text-slate-500">Nenhuma viagem aprovada e escalada nesta data.</p>';

  const selecionadas = rows.filter((a) => notificacaoViagensOrigensSelecionadas.has(origemFiltroId(a)));
  const destinatarios = [...new Set(selecionadas.map(emailUnidadeDaViagem).filter(Boolean))];
  const semEmail = [...new Set(selecionadas.filter((a) => !emailUnidadeDaViagem(a)).map((a) => originName(a)))];
  const titulo = tituloNotificacaoViagens(data);
  const assunto = document.getElementById('notificarViagensAssunto'); if (assunto) assunto.value = titulo;
  const mensagem = document.getElementById('notificarViagensMensagemPreview');
  // Prévia na tela sem o <style> do e-mail: ele valia para a página inteira e desativava os links das abas.
  if (mensagem) mensagem.innerHTML = buildNotificacaoViagensHtml(selecionadas).replace(/<style>[\s\S]*?<\/style>/g, '');
  const destinoEl = document.getElementById('notificarViagensDestinatarios');
  if (destinoEl) destinoEl.innerHTML = destinatarios.length ? `${destinatarios.map(escapeHtml).join('<br>')}${semEmail.length ? `<p class="mt-2 text-xs text-red-600">Sem e-mail: ${semEmail.map(escapeHtml).join(', ')}</p>` : ''}` : 'Nenhuma unidade selecionada';
  const enviar = document.getElementById('btnEnviarNotificacaoViagens'); if (enviar) enviar.disabled = !selecionadas.length || !destinatarios.length;
}

async function sendNotificarViagensEmails() {
  const data = document.getElementById('notificarViagensData')?.value || '';
  const rows = viagensNotificacaoBase(data).filter((a) => notificacaoViagensOrigensSelecionadas.has(origemFiltroId(a)));
  if (!rows.length) { toast('⚠️ Selecione ao menos uma origem com viagem escalada.', true); return; }
  const grupos = new Map();
  rows.forEach((a) => {
    const email = emailUnidadeDaViagem(a);
    if (!email) return;
    const chave = `${origemFiltroId(a)}|${email.toLowerCase()}`;
    if (!grupos.has(chave)) grupos.set(chave, { email, rows: [] });
    grupos.get(chave).rows.push(a);
  });
  if (!grupos.size) { toast('⚠️ Nenhuma unidade selecionada possui e-mail cadastrado.', true); return; }
  const assunto = tituloNotificacaoViagens(data);
  let enviados = 0;
  for (const grupo of grupos.values()) {
    const okGrupo = await tentarEnviarEmailAutomatico(grupo.email, assunto, buildNotificacaoViagensText(grupo.rows), '', buildNotificacaoViagensHtml(grupo.rows));
    registrarEmailUnidade(grupo.rows[0]?.school_id, assunto, buildNotificacaoViagensText(grupo.rows), grupo.email, okGrupo);
    if (okGrupo) enviados++;
  }
  // Mantém a prévia aberta: permite conferir os destinatários e reenviar sem refazer os filtros.
  if (enviados === grupos.size) { toast(`✉️ Notificação enviada para ${enviados} unidade(s). A página continua aberta para conferência.`); return; }
  toast(`❌ ${enviados} de ${grupos.size} envio(s) concluído(s). ${ultimoErroEnvioAutomatico || 'Verifique a função de envio e tente novamente.'}`, true);
}

function filterRelatorio() {
  // Os dois calendários compõem sempre um intervalo: data inicial até data final.
  const inicio = document.getElementById('relFiltroInicio').value;
  const fim = document.getElementById('relFiltroFim').value;
  const unidade = document.getElementById('relFiltroUnidade').value;
  const motorista = document.getElementById('relFiltroMotorista')?.value || '';
  return getVisibleAgenda().filter((a) => {
    if (inicio && a.trip_date < inicio) return false;
    if (fim && a.trip_date > fim) return false;
    if (unidade && origemFiltroId(a) !== unidade) return false;
    if (motorista && !(a.driver_ids || []).includes(motorista)) return false;
    // A escala não depende do estágio operacional: toda viagem aprovada pelo Admin
    // e com motorista atribuído deve aparecer, do primeiro ao último horário do dia.
    return a.admin_decision === 'aprovada' && !['cancelada', 'reprovada'].includes(a.situacao) && (a.driver_ids || []).length > 0;
  });
}

function renderEscalaPreview() {
  const box = document.getElementById('relatorioPreview'); if (!box) return;
  const rows = escalaRowsOrdenadas();
  box.innerHTML = rows.length ? `<table class="w-full min-w-[960px] text-left text-xs"><thead><tr class="bg-yellow-300 text-slate-900"><th class="border px-2 py-2">DATA</th><th class="border px-2 py-2">TURNO</th><th class="border px-2 py-2">SAÍDA</th><th class="border px-2 py-2">RETORNO</th><th class="border px-2 py-2">ORIGEM</th><th class="border px-2 py-2">ENDEREÇO ORIGEM</th><th class="border px-2 py-2">DESTINO</th><th class="border px-2 py-2">ENDEREÇO DESTINO</th><th class="border px-2 py-2">PSS</th><th class="border px-2 py-2">ATF</th><th class="border px-2 py-2">MOTORISTA(S)</th><th class="border px-2 py-2">CONFIRMAÇÃO</th></tr></thead><tbody>${rows.map((a) => `<tr class="odd:bg-white even:bg-slate-50"><td class="border px-2 py-2 font-semibold">${new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR')}</td><td class="border px-2 py-2">${TURNO_LABELS[turnoFromHora(a.departure_time) || a.turno] || '-'}</td><td class="border px-2 py-2 font-bold">${horaComH(a.departure_time)}</td><td class="border px-2 py-2 font-bold">${horaComH(a.return_time)}</td><td class="border px-2 py-2 font-medium">${escapeHtml(originName(a))}</td><td class="border px-2 py-2">${escapeHtml(originAddress(a) || '-')}</td><td class="border px-2 py-2 font-medium">${escapeHtml(a.destination || '-')}</td><td class="border px-2 py-2">${escapeHtml(a.destination_address || a.city || '-')}</td><td class="border px-2 py-2 text-center">${totalPassengers(a)}</td><td class="border px-2 py-2">${ATF_LABELS[a.atf_status] || a.atf_status || '-'}</td><td class="border px-2 py-2">${(a.driver_ids || []).map(driverLabel).join('<br>')}</td><td class="border px-2 py-2 text-xs font-bold ${a.escola_confirmada_em ? 'text-blue-600' : 'text-black'}">${confirmacaoEscolaLabel(a)}</td></tr>`).join('')}</tbody></table>` : '<p class="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-500">Nenhuma viagem confirmada e escalada para os filtros selecionados.</p>';
}

// Relatórios consolidados. Todos usam os mesmos filtros e respeitam o escopo do
// perfil conectado (por exemplo, a escola só recebe suas próprias solicitações).
function relatorioFiltroBase() {
  const inicio = document.getElementById('relFiltroInicio')?.value || '';
  const fim = document.getElementById('relFiltroFim')?.value || '';
  const unidade = document.getElementById('relFiltroUnidade')?.value || '';
  const motorista = document.getElementById('relFiltroMotorista')?.value || '';
  const situacao = document.getElementById('relFiltroSituacao')?.value || '';
  const tipoVeic = currentUser?.role === 'admin' ? (document.getElementById('relFiltroTipoVeiculo')?.value || '') : '';
  const coopRel = currentUser?.role === 'admin' ? (document.getElementById('relFiltroCooperativa')?.value || '') : '';
  return getVisibleAgenda().filter((a) => {
    if (tipoVeic && !(a.driver_ids || []).some((id) => (driverVehicle(id)?.type || '') === tipoVeic)) return false;
    if (coopRel && !(a.driver_ids || []).some((id) => driverBelongsToCooperativa(id, coopRel))) return false;
    if (inicio && a.trip_date < inicio) return false;
    if (fim && a.trip_date > fim) return false;
    if (unidade && origemFiltroId(a) !== unidade) return false;
    if (motorista && !(a.driver_ids || []).includes(motorista)) return false;
    if (situacao === 'aprovada' && a.admin_decision !== 'aprovada') return false;
    if (situacao === 'reprovada' && a.admin_decision !== 'reprovada') return false;
    if (situacao === 'cancelada' && a.situacao !== 'cancelada') return false;
    if (situacao === 'pendente' && (a.admin_decision === 'aprovada' || a.admin_decision === 'reprovada' || a.situacao === 'cancelada')) return false;
    return true;
  }).sort((a, b) => `${a.trip_date || ''}${a.departure_time || ''}`.localeCompare(`${b.trip_date || ''}${b.departure_time || ''}`));
}

function relatorioDadosViagem(a) {
  return {
    'Data da viagem': a.trip_date ? new Date(`${a.trip_date}T00:00`).toLocaleDateString('pt-BR') : '-',
    'Saída': horaComH(a.departure_time), 'Retorno': horaComH(a.return_time),
    'Unidade / solicitante': schoolName(a.school_id) || a.requester_name || '-',
    Origem: originName(a) || '-', Destino: a.destination || '-',
    Passageiros: totalPassengers(a), Motorista: (a.driver_ids || []).map(driverLabel).join(' / ') || 'Não atribuído',
  };
}

// Relatórios: datas e agentes dos eventos.
function relData(iso) { if (!iso) return ''; const d = new Date(String(iso).length <= 10 ? iso + 'T00:00' : iso); return isNaN(d) ? '' : d.toLocaleDateString('pt-BR'); }
function relAgente(id, comPerfil = true) {
  if (!id) return '-';
  const p0 = profilesById[id]; const p1 = (allProfiles || []).find((x) => x.id === id);
  const p = p0 || p1;
  if (!p) return validatorFullName(id) || '-';
  if (!p.role && p1?.role) p.role = p1.role;
  if (!p.role && id === currentUser?.id) p.role = currentUser.role;
  const perfil = p.role === 'operacional' ? (p.access_profile_name || 'Administrativo') : (ROLE_LABELS[p.role] || p.role || '');
  return `${p.full_name || p.email || '-'}${comPerfil && perfil ? ' (' + perfil + ')' : ''}`;
}
function relDecisaoLabel(v) { return ({ aprovada: 'Aprovada', reprovada: 'Reprovada', pendente: 'Pendente' })[v] || v || '-'; }
function relMaxData(lista) { return lista.filter(Boolean).sort().at(-1) || null; }
function relAtfEventos(a) {
  const m = lvMapa(a); const ents = Object.values(m);
  const emitida = a.atf_status === 'emitida' ? (a.atf_emitida_em || a.atf_cooperativa_response_at || relMaxData(ents.map((e) => e.atf === 'aceita' && e.atf_em))) : null;
  const envio = a.atf_cooperativa_enviado_em || relMaxData(ents.map((e) => e.coop_enviado_em));
  const recusa = a.atf_cooperativa_response === 'rejeitada' ? a.atf_cooperativa_response_at : relMaxData(ents.map((e) => e.atf === 'rejeitada' && e.atf_em));
  const partes = [ATF_LABELS[a.atf_status] || '-'];
  if (emitida) partes[0] = `Emitida em ${relData(emitida)}`;
  else if (recusa && a.atf_status !== 'emitida') partes.push(`recusada em ${relData(recusa)}`);
  if (envio) partes.push(`enviada à coop em ${relData(envio)}`);
  return partes.join(' / ');
}
function relListagemEventos(a) {
  const ents = Object.values(lvMapa(a));
  const enviada = a.listagem_enviada_em || relMaxData(ents.map((e) => e.enviada_em));
  const parecer = a.listagem_parecer_em || relMaxData(ents.map((e) => e.parecer_em));
  const coop = a.atf_cooperativa_enviado_em || relMaxData(ents.map((e) => e.coop_enviado_em));
  const st = a.listagem_status || 'nao_enviada';
  const partes = [];
  if (st === 'aceita') partes.push(`Aceita e encaminhada à coop${relData(coop || parecer) ? ' em ' + relData(coop || parecer) : ''}`);
  else if (st === 'rejeitada') partes.push(`Rejeitada${parecer ? ' em ' + relData(parecer) : ''}`);
  else partes.push(LISTAGEM_STATUS_LABELS[st] || st);
  if (enviada) partes.push(`enviada pela escola em ${relData(enviada)}`);
  return partes.join(' / ');
}

async function relatorioLinhas() {
  const tipo = document.getElementById('relTipo')?.value || 'escala';
  const viagens = relatorioFiltroBase();
  if (tipo === 'escala') return viagens.filter((a) => a.admin_decision === 'aprovada' && !['cancelada', 'reprovada'].includes(a.situacao) && (a.driver_ids || []).length).map((a) => ({ ...relatorioDadosViagem(a), ATF: ATF_LABELS[a.atf_status] || '-', Situação: 'Aprovada' }));
  if (tipo === 'solicitacoes') return viagens.map((a) => ({ ...relatorioDadosViagem(a), 'Data da solicitação': relData(a.created_at) || '-', Situação: `${SITUACAO_LABELS[a.situacao] || a.situacao || '-'}${a.situacao_em ? ' · desde ' + relData(a.situacao_em) : ''}`, 'Decisão administrativa': a.admin_decision && a.admin_decision !== 'pendente' ? `${relDecisaoLabel(a.admin_decision)}${a.admin_decision_at ? ' em ' + relData(a.admin_decision_at) : ''}${a.admin_decision_by ? ' por ' + relAgente(a.admin_decision_by, false) : ''}` : 'Pendente' }));
  if (tipo === 'validacoes') return viagens.map((a) => ({ ...relatorioDadosViagem(a), 'Proposta pedagógica': DOC_STATUS_LABELS[a.doc_status] || a.doc_status || 'Não enviada', Validador: validatorFullName(a.doc_parecer_por) || '-', 'Data da validação': a.doc_parecer_em ? new Date(a.doc_parecer_em).toLocaleDateString('pt-BR') : '-', Parecer: a.doc_parecer_comentario || '-' }));
  if (tipo === 'atf') return viagens.filter((a) => a.atf_status !== 'nao_precisa' || (a.pca_count || 0) > 0).map((a) => ({ ...relatorioDadosViagem(a), ATF: relAtfEventos(a), 'Listagem': relListagemEventos(a), PCD: `${a.pca_count || 0} estudante(s) / ${a.apoio_count || 0} apoio(s)${a.pcd_cooperativa_confirmado_em ? ' · confirmado em ' + relData(a.pcd_cooperativa_confirmado_em) : (a.pcd_cooperativa_enviado_em ? ' · enviado à coop em ' + relData(a.pcd_cooperativa_enviado_em) : '')}`, Status: SITUACAO_LABELS[a.situacao] || a.situacao || '-', Confirmação: ['cancelada', 'reprovada'].includes(a.situacao) ? '-' : (a.escola_confirmada_em ? `Confirmada pela unidade${relData(a.escola_confirmada_em) ? ' em ' + relData(a.escola_confirmada_em) : ''}` : 'Pendente') }));
  if (tipo === 'cancelamentos') return viagens.filter((a) => a.situacao === 'cancelada' || a.situacao === 'reprovada' || a.admin_decision === 'reprovada' || a.doc_status === 'rejeitado').map((a) => {
    // Resultado com a data do evento e o agente que o produziu (cancelamento, reprovação do Admin ou rejeição da proposta pela Pedagogia).
    if (a.situacao === 'cancelada') return { ...relatorioDadosViagem(a), Resultado: `Cancelada${relData(a.cancelled_at || a.situacao_em) ? ' em ' + relData(a.cancelled_at || a.situacao_em) : ''}`, Agente: relAgente(a.cancelled_by), Motivo: a.cancel_reason || '-' };
    if (a.admin_decision === 'reprovada' || a.situacao === 'reprovada') return { ...relatorioDadosViagem(a), Resultado: `Reprovada${relData(a.admin_decision_at || a.situacao_em) ? ' em ' + relData(a.admin_decision_at || a.situacao_em) : ''}`, Agente: relAgente(a.admin_decision_by), Motivo: a.admin_decision_reason || a.rejection_reason || '-' };
    return { ...relatorioDadosViagem(a), Resultado: `Proposta rejeitada${a.doc_parecer_em ? ' em ' + relData(a.doc_parecer_em) : ''}`, Agente: relAgente(a.doc_parecer_por), Motivo: a.doc_parecer_comentario || '-' };
  });
  if (tipo === 'financeiro') {
    if (sb) { const { data } = await sb.from('finance_requests').select('*').order('created_at', { ascending: false }); financeRequests = data || []; }
    return financeRequests.map((f) => { const a = viagens.find((x) => x.finance_request_id === f.id || x.id === f.root_excursion_id) || agenda.find((x) => x.finance_request_id === f.id || x.id === f.root_excursion_id); return { 'Data do pedido': f.created_at ? new Date(f.created_at).toLocaleDateString('pt-BR') : '-', 'Unidade / solicitante': a ? (schoolName(a.school_id) || a.requester_name || '-') : '-', Destino: a?.destination || '-', Itens: (f.items || []).map((i) => `${i.description || 'Item'} (${i.quantity || 0})`).join('; ') || '-', 'Valor solicitado': Number(f.requested_total || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), Situação: `${f.status || 'solicitado'}${f.decided_at ? ' em ' + relData(f.decided_at) : ''}`, 'Agente financeiro': f.decided_by ? relAgente(f.decided_by) : '-', Parecer: f.decision_comment || '-' }; });
  }
  if (tipo === 'veiculos') {
    const tipoVeic = document.getElementById('relFiltroTipoVeiculo')?.value || '';
    const coopRel = document.getElementById('relFiltroCooperativa')?.value || '';
    const motoristaRel = document.getElementById('relFiltroMotorista')?.value || '';
    const tipoLabel = { van: 'Van', 'micro-onibus': 'Micro-ônibus', onibus: 'Ônibus' };
    const hojeRel = fmtDate(new Date());
    const linhas = [];
    const coopAtual = currentUser?.role === 'agente_externo' ? currentUser.cooperativaId : '';
    vehicles.filter((v) => v.active !== false && (!tipoVeic || v.type === tipoVeic)).forEach((v) => {
      const mots = drivers.filter((d) => d.vehicle_id === v.id && d.active !== false && (!coopAtual || driverBelongsToCooperativa(d, coopAtual)));
      if (coopAtual && !mots.length) return;
      (mots.length ? mots : [null]).forEach((d) => {
        if (motoristaRel && d?.id !== motoristaRel) return;
        const coopId = d ? driverCooperativaId(d) : (cooperativas.some((c) => c.id === v.cooperative) ? v.cooperative : cooperativas.find((c) => String(c.name).toLowerCase() === String(v.cooperative || '').toLowerCase())?.id);
        if (coopRel && coopId !== coopRel) return;
        const venc = d?.cnh_vencimento || '';
        linhas.push({ Placa: v.plate || '-', Tipo: tipoLabel[v.type] || v.type || '-', Capacidade: v.capacity ? `${v.capacity} lugares` : '-', Cooperativa: cooperativaById(coopId)?.name || v.cooperative || '-', Motorista: d?.name || '-', Telefone: d?.phone || '-', 'Vencimento CNH': venc ? `${new Date(venc + 'T00:00').toLocaleDateString('pt-BR')}${venc < hojeRel ? ' · vencida' : ''}` : '-' });
      });
    });
    return linhas.sort((x, y) => String(x.Placa).localeCompare(String(y.Placa)));
  }
  if (tipo === 'km') {
    const inicio = document.getElementById('relFiltroInicio')?.value || '', fim = document.getElementById('relFiltroFim')?.value || '', motorista = document.getElementById('relFiltroMotorista')?.value || '';
    const cooperativaId = currentUser?.role === 'agente_externo' ? currentUser.cooperativaId : '';
    const proprioMotorista = currentUser?.role === 'motorista' ? currentUser.driverId : '';
    return (kmLogs || []).filter((k) => (!cooperativaId || kmDaCooperativa(k, cooperativaId)) && (!proprioMotorista || k.driver_id === proprioMotorista) && (!inicio || k.log_date >= inicio) && (!fim || k.log_date <= fim) && (!motorista || k.driver_id === motorista)).map((k) => ({ Data: k.log_date ? new Date(`${k.log_date}T00:00`).toLocaleDateString('pt-BR') : '-', Motorista: drivers.find((d) => d.id === k.driver_id)?.name || '-', Veículo: driverVehicle(k.driver_id)?.plate || '-', 'Odômetro inicial': k.odometer_start ?? '-', 'Odômetro final': k.odometer_end ?? '-', 'KM rodado': k.km_rodado ?? '-', Observações: k.observacoes || '-' }));
  }
  return [];
}

function tituloRelatorio() { return document.getElementById('relTipo')?.selectedOptions?.[0]?.textContent || 'Relatório'; }
function resumoRelatorioHtml(tipo, rows, viagens = []) {
  const passageiros = rows.reduce((sum, r) => sum + (Number(r.Passageiros) || 0), 0);
  const aprovadas = viagens.filter((a) => a.admin_decision === 'aprovada').length;
  const reprovadas = viagens.filter((a) => a.admin_decision === 'reprovada' || a.situacao === 'reprovada').length;
  const canceladas = viagens.filter((a) => a.situacao === 'cancelada').length;
  const km = rows.reduce((sum, r) => sum + (Number(r['KM rodado']) || 0), 0);
  const valor = tipo === 'financeiro' ? financeRequests.reduce((sum, f) => sum + Number(f.requested_total || 0), 0) : 0;
  const cards = tipo === 'veiculos'
    ? [['Veículos', new Set(rows.map((r) => r.Placa)).size, 'slate'], ['Lugares', [...new Map(rows.map((r) => [r.Placa, parseInt(r.Capacidade, 10) || 0])).values()].reduce((x, y) => x + y, 0), 'blue'], ['Motoristas', rows.filter((r) => r.Motorista !== '-').length, 'emerald'], ['CNH vencida', rows.filter((r) => String(r['Vencimento CNH']).includes('vencida')).length, 'red']]
    : tipo === 'km'
    ? [['Registros', rows.length, 'slate'], ['KM rodados', km.toLocaleString('pt-BR'), 'blue'], ['Motoristas', new Set(rows.map((r) => r.Motorista).filter(Boolean)).size, 'emerald']]
    : tipo === 'financeiro'
      ? [['Solicitações', rows.length, 'slate'], ['Valor solicitado', valor.toLocaleString('pt-BR', { style:'currency', currency:'BRL' }), 'amber'], ['Deferidos', rows.filter((r) => r.Situação === 'deferido').length, 'emerald'], ['Indeferidos', rows.filter((r) => r.Situação === 'indeferido').length, 'red']]
      : [['Registros', rows.length, 'slate'], ['Passageiros', passageiros, 'blue'], ['Aprovadas', aprovadas, 'emerald'], ['Reprovadas', reprovadas, 'red'], ['Canceladas', canceladas, 'amber']];
  const tones={slate:'bg-slate-50 border-slate-200 text-slate-800',blue:'bg-blue-50 border-blue-200 text-blue-800',emerald:'bg-emerald-50 border-emerald-200 text-emerald-800',red:'bg-red-50 border-red-200 text-red-800',amber:'bg-amber-50 border-amber-200 text-amber-800'};
  // Admin: somatórias de ATF e PCD na sequência dos cards (exceto no relatório Veículos).
  if (currentUser?.role === 'admin' && tipo !== 'veiculos') {
    const v = viagens || [];
    cards.push(
      ['ATF emitidas', v.filter((a) => a.atf_status === 'emitida').length, 'emerald'],
      ['ATF negadas', v.filter((a) => a.atf_cooperativa_response === 'rejeitada').length, 'red'],
      ['PCD realizados', v.filter((a) => a.pcd_cooperativa_confirmado_em).length, 'emerald'],
      ['PCD negados', v.filter((a) => a.pcd_cooperativa_response === 'negada').length, 'red'],
    );
    return `<div class="mb-4 grid gap-1.5" style="grid-template-columns:repeat(auto-fit,minmax(105px,1fr))">${cards.map(([label,value,tone]) => `<div class="rounded-lg border px-2 py-1.5 ${tones[tone]}"><div class="text-[10px] font-semibold">${label}</div><div class="text-base font-bold">${value}</div></div>`).join('')}</div>`;
  }
  // Cooperativa: somatórias de ATF e PCD na sequência dos cards nativos, menores e ajustados à largura.
  if (currentUser?.role === 'agente_externo') {
    const cc = contadoresCoop(viagens);
    cards.push(
      ['ATF requeridas', cc.atfReq, 'slate'],
      ['ATF emitidas', cc.atfEmit, 'emerald'],
      ['ATF negadas', cc.atfNeg, 'red'],
      ['PCD requeridos', cc.pcdReq, 'slate'],
      ['PCD confirmados', cc.pcdConf, 'emerald'],
      ['PCD negados', cc.pcdNeg, 'red'],
    );
    return `<div class="mb-4 grid gap-1.5" style="grid-template-columns:repeat(auto-fit,minmax(105px,1fr))">${cards.map(([label,value,tone]) => `<div class="rounded-lg border px-2 py-1.5 ${tones[tone]}"><div class="text-[10px] font-semibold">${label}</div><div class="text-base font-bold">${value}</div></div>`).join('')}</div>`;
  }
  return `<div class="mb-4 grid grid-cols-2 gap-2 md:grid-cols-5">${cards.map(([label,value,tone]) => `<div class="rounded-lg border px-2.5 py-2 ${tones[tone]}"><div class="text-[11px] font-semibold">${label}</div><div class="mt-0.5 text-lg font-bold">${value}</div></div>`).join('')}</div>`;
}
async function renderRelatorioPreview() {
  const tipo = document.getElementById('relTipo')?.value || 'escala';
  if (relModo === 'painel') { const pbox = document.getElementById('relatorioPreview'); if (pbox) { pbox.innerHTML = '<p class="p-5 text-center text-sm text-slate-500">Carregando painel…</p>'; await renderRelatorioPainel(pbox, tipo); } return; }
  relPainelCharts.forEach((c) => c.destroy()); relPainelCharts = [];
  if (tipo === 'escala') { renderEscalaPreview(); const box=document.getElementById('relatorioPreview'); const viagens=escalaRowsOrdenadas(); if(box && viagens.length) box.insertAdjacentHTML('afterbegin',resumoRelatorioHtml(tipo,viagens.map(relatorioDadosViagem),viagens)); return; }
  const box = document.getElementById('relatorioPreview'); if (!box) return;
  box.innerHTML = '<p class="p-5 text-center text-sm text-slate-500">Carregando relatório…</p>';
  const rows = await relatorioLinhas();
  if (!rows.length) { box.innerHTML = '<p class="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-500">Nenhum registro encontrado para os filtros selecionados.</p>'; return; }
  const headers = Object.keys(rows[0]);
  box.innerHTML = `${resumoRelatorioHtml(tipo,rows,relatorioFiltroBase())}<div class="mb-3 text-sm font-semibold text-slate-800">${escapeHtml(tituloRelatorio())} <span class="font-normal text-slate-500">· ${rows.length} registro(s)</span></div><div class="overflow-x-auto rounded-xl border border-slate-300"><table class="w-full min-w-[900px] text-left text-xs"><thead><tr style="background:#0f172a;color:#ffffff">${headers.map((h) => `<th style="background:#0f172a;color:#ffffff;border:1px solid #334155;padding:0.65rem 0.5rem;font-weight:700">${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr class="odd:bg-white even:bg-slate-50">${headers.map((h) => `<td class="border px-2 py-2 align-top">${escapeHtml(String(r[h] ?? '-'))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

// ---- Relatórios: visão Painel (indicadores + gráficos). A Tabela continua sendo a visão inicial. ----
let relModo = 'tabela';
let relPainelCharts = [];
const REL_COR = { verde: '#059669', verdeClaro: '#bfe6d6', azul: '#1d4ed8', vermelho: '#b91c1c', laranja: '#d97706', cinza: '#94a3b8', roxo: '#7c3aed' };
function setRelModo(modo) {
  relModo = modo === 'painel' ? 'painel' : 'tabela';
  document.querySelectorAll('[data-rel-modo]').forEach((b) => {
    const on = b.dataset.relModo === relModo;
    b.classList.toggle('bg-emerald-600', on); b.classList.toggle('text-white', on); b.classList.toggle('text-slate-700', !on);
  });
  renderRelatorioPreview();
}
function relContar(lista, chaveFn) {
  const m = new Map();
  lista.forEach((x) => { const k = chaveFn(x); if (k === null || k === undefined || k === '') return; m.set(k, (m.get(k) || 0) + 1); });
  return m;
}
function relSomar(lista, chaveFn, valorFn) {
  const m = new Map();
  lista.forEach((x) => { const k = chaveFn(x); if (!k) return; m.set(k, (m.get(k) || 0) + (Number(valorFn(x)) || 0)); });
  return m;
}
function relTop(mapa, n = 8) { return [...mapa.entries()].sort((a, b) => b[1] - a[1]).slice(0, n); }
function relMeses(lista, dataFn) { return [...new Set(lista.map((x) => String(dataFn(x) || '').slice(0, 7)).filter((k) => /^\d{4}-\d{2}$/.test(k)))].sort(); }
function relGrafMes(titulo, lista, dataFn, series) {
  const meses = relMeses(lista, dataFn);
  if (!meses.length) return null;
  return { titulo, largo: true, tipo: 'bar', labels: meses.map(monthLabel), datasets: series.map((s, i) => ({
    type: s.linha ? 'line' : 'bar', label: s.label,
    data: meses.map((k) => lista.filter((x) => String(dataFn(x) || '').slice(0, 7) === k && (!s.filtro || s.filtro(x))).reduce((t, x) => t + (s.valor ? Number(s.valor(x)) || 0 : 1), 0)),
    backgroundColor: s.cor || (i ? REL_COR.azul : REL_COR.verdeClaro), borderColor: s.cor || REL_COR.azul, borderRadius: 5, maxBarThickness: 70, tension: .35, pointRadius: 3, order: s.linha ? 1 : 2 + i,
  })) };
}
function relGrafRosca(titulo, partes) {
  const p = partes.filter(([, v]) => v > 0);
  if (!p.length) return null;
  return { titulo, tipo: 'doughnut', labels: p.map(([l]) => l), datasets: [{ data: p.map(([, v]) => v), backgroundColor: p.map(([, , c]) => c), borderWidth: 0 }] };
}
function relGrafBarrasH(titulo, mapa, cor = REL_COR.verde, n = 8, fmt = null) {
  const top = relTop(mapa, n);
  if (!top.length) return null;
  return { titulo, tipo: 'hbar', labels: top.map(([l]) => String(l).length > 34 ? String(l).slice(0, 33) + '…' : l), datasets: [{ label: titulo, data: top.map(([, v]) => fmt ? Math.round(v) : v), backgroundColor: cor, borderRadius: 4, maxBarThickness: 22 }] };
}
async function relPainelGraficos(tipo) {
  const unidadeDe = (a) => schoolName(a.school_id) || a.requester_name || originName(a) || '-';
  if (tipo === 'escala') {
    const v = escalaRowsOrdenadas();
    const motoristas = new Map(); v.forEach((a) => (a.driver_ids || []).forEach((d) => motoristas.set(driverLabel(d), (motoristas.get(driverLabel(d)) || 0) + 1)));
    const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    const porDia = dias.map((_, i) => v.filter((a) => a.trip_date && new Date(a.trip_date + 'T00:00').getDay() === i).length);
    return [
      relGrafMes('Viagens escaladas por mês', v, (a) => a.trip_date, [{ label: 'Viagens' }]),
      porDia.some(Boolean) ? { titulo: 'Viagens por dia da semana', tipo: 'bar', labels: dias, datasets: [{ label: 'Viagens', data: porDia, backgroundColor: REL_COR.verde, borderRadius: 5, maxBarThickness: 50 }] } : null,
      relGrafBarrasH('Motoristas mais escalados', motoristas, REL_COR.azul),
      relGrafBarrasH('Unidades com mais viagens', relContar(v, unidadeDe)),
    ];
  }
  const v = relatorioFiltroBase();
  if (tipo === 'solicitacoes') {
    const aprov = (a) => a.admin_decision === 'aprovada';
    return [
      relGrafMes('Solicitações por mês · barras = solicitadas · linha = aprovadas', v, (a) => a.trip_date, [{ label: 'Solicitadas' }, { label: 'Aprovadas', linha: true, filtro: aprov }]),
      relGrafRosca('Situação', [['Aprovadas', v.filter(aprov).length, REL_COR.verde], ['Reprovadas', v.filter((a) => a.admin_decision === 'reprovada' || a.situacao === 'reprovada').length, REL_COR.vermelho], ['Canceladas', v.filter((a) => a.situacao === 'cancelada').length, REL_COR.laranja], ['Pendentes', v.filter((a) => !['aprovada', 'reprovada'].includes(a.admin_decision) && !['cancelada', 'reprovada'].includes(a.situacao)).length, REL_COR.cinza]]),
      relGrafBarrasH('Unidades que mais solicitaram', relContar(v, unidadeDe)),
      relGrafBarrasH('Destinos mais frequentes', relContar(v, (a) => a.destination), REL_COR.azul),
    ];
  }
  if (tipo === 'validacoes') {
    const st = (s) => v.filter((a) => (a.doc_status || 'nao_enviado') === s).length;
    const setorDe = (a) => validationSectors.find((s) => s.id === a.validation_sector_id)?.name || SETOR_PEDAGOGICO_LABELS[a.setor_pedagogico_atual] || '';
    const comParecer = v.filter((a) => a.doc_parecer_em && a.doc_uploaded_at && ['aceito', 'rejeitado', 'correcoes'].includes(a.doc_status));
    const prazo = relSomar(comParecer, setorDe, (a) => Math.max(0, (new Date(a.doc_parecer_em) - new Date(a.doc_uploaded_at)) / 86400000));
    const qtdSetor = relContar(comParecer, setorDe);
    const media = new Map([...prazo.entries()].map(([k, t]) => [k, Math.round((t / (qtdSetor.get(k) || 1)) * 10) / 10]));
    return [
      relGrafMes('Pareceres por mês', v.filter((a) => a.doc_parecer_em), (a) => a.doc_parecer_em, [{ label: 'Aceitas', filtro: (a) => a.doc_status === 'aceito', cor: REL_COR.verde }, { label: 'Correções', filtro: (a) => a.doc_status === 'correcoes', cor: REL_COR.laranja }, { label: 'Rejeitadas', filtro: (a) => a.doc_status === 'rejeitado', cor: REL_COR.vermelho }]),
      relGrafRosca('Proposta pedagógica', [['Aceitas', st('aceito'), REL_COR.verde], ['Em análise', st('em_analise'), REL_COR.azul], ['Correções', st('correcoes'), REL_COR.laranja], ['Rejeitadas', st('rejeitado'), REL_COR.vermelho], ['Solicitadas', st('solicitada'), REL_COR.roxo], ['Não enviadas', st('nao_enviado'), REL_COR.cinza]]),
      relGrafBarrasH('Pareceres por setor', qtdSetor, REL_COR.verde),
      relGrafBarrasH('Prazo médio do parecer (dias) por setor', media, REL_COR.azul),
    ];
  }
  if (tipo === 'atf') {
    const va = v.filter((a) => a.atf_status !== 'nao_precisa' || (a.pca_count || 0) > 0);
    const rec = (a) => a.atf_cooperativa_response === 'rejeitada';
    return [
      relGrafMes('ATF por mês', va, (a) => a.trip_date, [{ label: 'Emitidas', filtro: (a) => a.atf_status === 'emitida', cor: REL_COR.verde }, { label: 'Aguardando', filtro: (a) => a.atf_status !== 'emitida' && !rec(a) && a.atf_status !== 'nao_precisa', cor: REL_COR.laranja }, { label: 'Recusadas', filtro: rec, cor: REL_COR.vermelho }]),
      relGrafRosca('Situação da ATF', [['Emitidas', va.filter((a) => a.atf_status === 'emitida').length, REL_COR.verde], ['Aguardando', va.filter((a) => a.atf_status !== 'emitida' && !rec(a) && a.atf_status !== 'nao_precisa').length, REL_COR.laranja], ['Recusadas', va.filter(rec).length, REL_COR.vermelho]]),
      relGrafRosca('Transporte PCD', [['Confirmados', va.filter((a) => a.pcd_cooperativa_confirmado_em).length, REL_COR.verde], ['Enviados à coop', va.filter((a) => a.pcd_cooperativa_enviado_em && !a.pcd_cooperativa_confirmado_em).length, REL_COR.azul], ['Negados', va.filter((a) => a.pcd_cooperativa_response === 'negada').length, REL_COR.vermelho]]),
      relGrafBarrasH('Listagens por situação', relContar(va, (a) => LISTAGEM_STATUS_LABELS[a.listagem_status || 'nao_enviada'] || a.listagem_status), REL_COR.azul),
    ];
  }
  if (tipo === 'financeiro') {
    if (sb) { const { data } = await sb.from('finance_requests').select('*').order('created_at', { ascending: false }); financeRequests = data || []; }
    const f = financeRequests;
    const viagemDe = (x) => agenda.find((a) => a.finance_request_id === x.id || a.id === x.root_excursion_id);
    return [
      relGrafMes('Valor solicitado × deferido por mês (R$)', f, (x) => x.created_at, [{ label: 'Solicitado', valor: (x) => x.requested_total }, { label: 'Deferido', linha: true, filtro: (x) => x.status === 'deferido', valor: (x) => x.approved_total ?? x.requested_total }]),
      relGrafRosca('Situação dos aportes', [['Deferidos', f.filter((x) => x.status === 'deferido').length, REL_COR.verde], ['Indeferidos', f.filter((x) => x.status === 'indeferido').length, REL_COR.vermelho], ['Aguardando', f.filter((x) => !['deferido', 'indeferido'].includes(x.status)).length, REL_COR.laranja]]),
      relGrafBarrasH('Valor solicitado por unidade (R$)', relSomar(f, (x) => { const a = viagemDe(x); return a ? unidadeDe(a) : ''; }, (x) => x.requested_total), REL_COR.verde, 8, true),
    ];
  }
  if (tipo === 'cancelamentos') {
    const vc = v.filter((a) => a.situacao === 'cancelada' || a.situacao === 'reprovada' || a.admin_decision === 'reprovada' || a.doc_status === 'rejeitado');
    const res = (a) => (a.situacao === 'cancelada' ? 'Cancelada' : (a.admin_decision === 'reprovada' || a.situacao === 'reprovada') ? 'Reprovada' : 'Proposta rejeitada');
    const motivo = (a) => String(a.situacao === 'cancelada' ? (a.cancel_reason || 'Sem motivo') : (a.admin_decision_reason || a.rejection_reason || a.doc_parecer_comentario || 'Sem motivo')).trim();
    const quem = (a) => { const id = a.situacao === 'cancelada' ? a.cancelled_by : (a.admin_decision === 'reprovada' || a.situacao === 'reprovada') ? a.admin_decision_by : a.doc_parecer_por; const p = profilesById[id] || (allProfiles || []).find((x) => x.id === id); return p ? (p.role === 'operacional' ? 'Administrativo' : ROLE_LABELS[p.role] || p.role) : 'Não identificado'; };
    return [
      relGrafMes('Ocorrências por mês', vc, (a) => a.trip_date, [{ label: 'Canceladas', filtro: (a) => res(a) === 'Cancelada', cor: REL_COR.laranja }, { label: 'Reprovadas', filtro: (a) => res(a) === 'Reprovada', cor: REL_COR.vermelho }, { label: 'Propostas rejeitadas', filtro: (a) => res(a) === 'Proposta rejeitada', cor: REL_COR.roxo }]),
      relGrafRosca('Quem cancelou / reprovou', [...relContar(vc, quem).entries()].map(([k, n], i) => [k, n, [REL_COR.verde, REL_COR.azul, REL_COR.laranja, REL_COR.vermelho, REL_COR.roxo, REL_COR.cinza][i % 6]])),
      relGrafBarrasH('Motivos mais frequentes', relContar(vc, motivo), REL_COR.laranja),
    ];
  }
  if (tipo === 'km') {
    const inicio = document.getElementById('relFiltroInicio')?.value || '', fim = document.getElementById('relFiltroFim')?.value || '', motorista = document.getElementById('relFiltroMotorista')?.value || '';
    const cooperativaId = currentUser?.role === 'agente_externo' ? currentUser.cooperativaId : '';
    const proprio = currentUser?.role === 'motorista' ? currentUser.driverId : '';
    const k = (kmLogs || []).filter((x) => (!cooperativaId || kmDaCooperativa(x, cooperativaId)) && (!proprio || x.driver_id === proprio) && (!inicio || x.log_date >= inicio) && (!fim || x.log_date <= fim) && (!motorista || x.driver_id === motorista));
    return [
      relGrafMes('KM rodados por mês', k, (x) => x.log_date, [{ label: 'KM', valor: (x) => x.km_rodado }]),
      relGrafBarrasH('KM por cooperativa', relSomar(k, (x) => cooperativaById(driverCooperativaId(x.driver_id))?.name || 'Sem cooperativa', (x) => x.km_rodado), REL_COR.azul, 8, true),
      relGrafBarrasH('KM por motorista', relSomar(k, (x) => drivers.find((d) => d.id === x.driver_id)?.name || '-', (x) => x.km_rodado), REL_COR.verde, 10, true),
    ];
  }
  if (tipo === 'veiculos') {
    const rows = await relatorioLinhas();
    const placas = new Map(rows.map((r) => [r.Placa, r]));
    const usoPorPlaca = new Map();
    v.filter((a) => !['cancelada', 'reprovada'].includes(a.situacao)).forEach((a) => (a.driver_ids || []).forEach((d) => { const pl = driverVehicle(d)?.plate; if (pl && placas.has(pl)) usoPorPlaca.set(pl, (usoPorPlaca.get(pl) || 0) + 1); }));
    const uniq = [...placas.values()];
    return [
      relGrafRosca('Veículos por tipo', [...relContar(uniq, (r) => r.Tipo).entries()].map(([k, n], i) => [k, n, [REL_COR.verde, REL_COR.azul, REL_COR.laranja, REL_COR.cinza][i % 4]])),
      relGrafBarrasH('Veículos por cooperativa', relContar(uniq, (r) => r.Cooperativa), REL_COR.azul),
      relGrafBarrasH('Viagens por veículo no período', usoPorPlaca, REL_COR.verde, 10),
    ];
  }
  return [];
}
async function renderRelatorioPainel(box, tipo) {
  relPainelCharts.forEach((c) => c.destroy()); relPainelCharts = [];
  const graficos = (await relPainelGraficos(tipo)).filter(Boolean);
  let resumo = '';
  if (tipo === 'escala') { const v = escalaRowsOrdenadas(); resumo = v.length ? resumoRelatorioHtml(tipo, v.map(relatorioDadosViagem), v) : ''; }
  else { const rows = await relatorioLinhas(); resumo = rows.length ? resumoRelatorioHtml(tipo, rows, relatorioFiltroBase()) : ''; }
  if (!graficos.length && !resumo) { box.innerHTML = '<p class="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-500">Nenhum registro encontrado para os filtros selecionados.</p>'; return; }
  box.innerHTML = `${resumo}<div class="mb-3 text-sm font-semibold text-slate-800">${escapeHtml(tituloRelatorio())} <span class="font-normal text-slate-500">· painel</span></div>
    <div class="grid gap-3 lg:grid-cols-2">${graficos.map((g, i) => `<div class="rounded-xl border bg-white p-3 ${g.largo ? 'lg:col-span-2' : ''}"><div class="mb-2 text-sm font-bold text-slate-700">${escapeHtml(g.titulo)}</div><div style="position:relative;height:${g.tipo === 'hbar' ? Math.max(160, g.labels.length * 30 + 30) : 260}px"><canvas id="relPainelChart${i}"></canvas></div></div>`).join('')}</div>`;
  if (!window.Chart) return;
  const eixo = { grid: { display: false }, ticks: { color: '#64748b', font: { size: 11 } } };
  graficos.forEach((g, i) => {
    const ctx = document.getElementById(`relPainelChart${i}`); if (!ctx) return;
    const rosca = g.tipo === 'doughnut', h = g.tipo === 'hbar';
    relPainelCharts.push(new Chart(ctx, {
      type: rosca ? 'doughnut' : 'bar',
      data: { labels: g.labels, datasets: g.datasets },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false, indexAxis: h ? 'y' : 'x',
        plugins: { legend: { display: rosca || g.datasets.length > 1, position: rosca ? 'right' : 'top', align: 'start', labels: { boxWidth: 12, color: '#475569', font: { size: 12 } } } },
        ...(rosca ? { cutout: '62%' } : { scales: { x: h ? { beginAtZero: true, ticks: { precision: 0, color: '#64748b' }, grid: { color: '#f1f5f9' } } : eixo, y: h ? { ...eixo, ticks: { color: '#334155', font: { size: 11 } } } : { beginAtZero: true, ticks: { precision: 0, color: '#64748b' }, grid: { color: '#f1f5f9' } } } }),
      },
      plugins: rosca ? [] : [dashRotuloBarras],
    }));
  });
}
async function exportRelatorioPainelPDF() {
  if (!window.jspdf) { toast('⚠️ Gerador de PDF indisponível.', true); return; }
  const tipo = document.getElementById('relTipo')?.value || 'escala';
  const box = document.getElementById('relatorioPreview');
  if (!relPainelCharts.length) await renderRelatorioPainel(box, tipo);
  if (!relPainelCharts.length) { toast('⚠️ Não há dados para o painel.', true); return; }
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  let y = await addBoraLaPdfHeader(doc, `${tituloRelatorio()} · Painel`, `Período: ${escalaPeriodoLabel()} · Gerado em ${new Date().toLocaleString('pt-BR')}`);
  // Indicadores (mesmos cards da tela).
  const cards = [...box.querySelectorAll('.grid > div.rounded-lg')].map((c) => [c.children[0]?.textContent.trim(), c.children[1]?.textContent.trim()]).filter(([l]) => l);
  if (cards.length) {
    doc.autoTable({ startY: y, head: [cards.map(([l]) => l)], body: [cards.map(([, v]) => v)], theme: 'grid', styles: { fontSize: 7.5, cellPadding: 1.6, halign: 'center' }, headStyles: { fillColor: [229, 231, 235], textColor: [17, 24, 39] }, bodyStyles: { fontStyle: 'bold', fontSize: 10 } });
    y = doc.lastAutoTable.finalY + 5;
  }
  const blocos = [...box.querySelectorAll('canvas[id^="relPainelChart"]')].map((cv) => ({ cv, largo: cv.closest('.lg\\:col-span-2') != null, titulo: cv.closest('.rounded-xl')?.firstElementChild?.textContent || '' }));
  const margem = 10, gap = 6, meia = (W - margem * 2 - gap) / 2;
  let x = margem, alturaLinha = 0;
  for (const b of blocos) {
    const w = b.largo ? W - margem * 2 : meia;
    const h = Math.min(w * (b.cv.height / b.cv.width), b.largo ? 70 : 78) + 6;
    if (b.largo && x !== margem) { y += alturaLinha + gap; x = margem; alturaLinha = 0; }
    if (y + h > H - 12) { doc.addPage(); y = 14; x = margem; alturaLinha = 0; }
    doc.setFontSize(8.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(30, 41, 59); doc.text(b.titulo, x, y + 3);
    const ih = h - 6, iw = Math.min(w, ih * (b.cv.width / b.cv.height));
    doc.addImage(b.cv.toDataURL('image/png', 1), 'PNG', x, y + 5, iw, ih);
    alturaLinha = Math.max(alturaLinha, h);
    if (b.largo || x !== margem) { y += alturaLinha + gap; x = margem; alturaLinha = 0; } else x = margem + meia + gap;
  }
  const pages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(7.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(120); doc.text(`Página ${i} de ${pages}`, W - 30, H - 6); }
  doc.save(`bora-la-${tipo}-painel-${Date.now()}.pdf`);
}

async function exportRelatorioExcel() {
  const tipo = document.getElementById('relTipo')?.value || 'escala';
  if (tipo === 'escala') { exportEscalaExcel(); return; }
  if (!window.XLSX) { toast('⚠️ Gerador de Excel indisponível.', true); return; }
  const rows = await relatorioLinhas(); if (!rows.length) { toast('⚠️ Não há registros para exportar.', true); return; }
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), tituloRelatorio().slice(0, 28)); XLSX.writeFile(wb, `bora-la-${tipo}-${Date.now()}.xlsx`);
}

async function exportRelatorioPDF() {
  const tipo = document.getElementById('relTipo')?.value || 'escala';
  if (relModo === 'painel') { await exportRelatorioPainelPDF(); return; }
  if (tipo === 'escala') { await exportEscalaPDF(); return; }
  if (!window.jspdf) { toast('⚠️ Gerador de PDF indisponível.', true); return; }
  const rows = await relatorioLinhas(); if (!rows.length) { toast('⚠️ Não há registros para exportar.', true); return; }
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ orientation:'landscape', unit:'mm', format:'a4' }); const headers = Object.keys(rows[0]);
  const startY = await addBoraLaPdfHeader(doc, tituloRelatorio(), `Período: ${escalaPeriodoLabel()} · Gerado em ${new Date().toLocaleString('pt-BR')}`);
  doc.autoTable({ startY, head:[headers], body:rows.map((r) => headers.map((h) => String(r[h] ?? '-'))), theme:'grid', styles:{fontSize:6.5,cellPadding:1.3}, headStyles:{fillColor:[229,231,235],textColor:[17,24,39]} }); doc.save(`bora-la-${tipo}-${Date.now()}.pdf`);
}

async function exportCoopList(id, tipo, formato) {
  const trip = agenda.find((a) => a.id === id); if (!trip) return;
  const titulo = tipo === 'pcd' ? 'LISTAGEM PCD' : 'LISTAGEM PARA ATF';
  const cabecalho = { Data: new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR'), Saída: horaComH(trip.departure_time), Retorno: horaComH(trip.return_time), Unidade: schoolName(trip.school_id) || trip.requester_name || '-', Origem: originName(trip), Destino: trip.destination || '-', Passageiros: totalPassengers(trip), PCD: trip.pca_count || 0, Apoios: trip.apoio_count || 0 };
  let nomes = [];
  if (sb) {
    const fonte = tipo === 'pcd' ? 'excursion_pcd_students' : 'excursion_passengers';
    const campos = tipo === 'pcd' ? 'nome_aluno,documento_aluno,nome_apoio,documento_apoio,cadeirante' : 'nome,tipo_documento,documento,driver_id';
    const { data, error } = await sb.from(fonte).select(campos).eq('excursion_id', id).order('created_at');
    if (error) { toast('❌ Não foi possível carregar a listagem: ' + error.message, true); return; }
    nomes = data || [];
    if (tipo !== 'pcd' && currentUser?.role === 'agente_externo') {
      // C8: só veículos da cooperativa já enviados a ela.
      const meus = cooperativeDriversForTrip(trip).map((d) => d.id).filter((did) => !lvTemControle(trip) || lvEnvio(trip, did));
      nomes = nomes.filter((p) => !p.driver_id || meus.includes(p.driver_id));
    }
  } else nomes = tipo === 'pcd' ? (trip.pcd_students || []) : (trip.passengers || []);
  if (tipo !== 'pcd') {
    nomes = nomes.filter((p) => String(p.nome || '').trim());
    cabecalho.Passageiros = nomes.length;
  }
  const dados = nomes.length ? nomes.map((p) => tipo === 'pcd'
    ? ({ ...cabecalho, 'Aluno PCD': p.nome_aluno || '-', 'Documento aluno': p.documento_aluno || '-', Apoio: p.nome_apoio || '-', 'Documento apoio': p.documento_apoio || '-', Cadeirante: p.cadeirante ? 'Sim' : 'Não' })
    : ({ ...cabecalho, Veículo: p.driver_id ? lvPlaca(p.driver_id) : '-', Passageiro: p.nome || '-', Documento: p.documento || '-', Tipo: p.tipo_documento || '-' })) : [cabecalho];
  if (formato === 'excel') {
    if (!window.XLSX) { toast('⚠️ Gerador de Excel indisponível.', true); return; }
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dados), tipo === 'pcd' ? 'PCD' : 'ATF'); XLSX.writeFile(wb, `bora-la-${tipo}-${trip.trip_date}.xlsx`); return;
  }
  if (!window.jspdf) { toast('⚠️ Gerador de PDF indisponível.', true); return; }
  const { jsPDF } = window.jspdf; const doc = new jsPDF(); const startY = await addBoraLaPdfHeader(doc, titulo, `SEMED Nova Lima · ${new Date(trip.trip_date + 'T00:00').toLocaleDateString('pt-BR')}`); doc.autoTable({ startY, head: [Object.keys(dados[0])], body: dados.map(Object.values), styles: { fontSize: 8 }, headStyles: { fillColor: [229,231,235], textColor:[17,24,39] } }); doc.save(`bora-la-${tipo}-${trip.trip_date}.pdf`);
}

async function exportEscalaPDF() {
  if (!window.jspdf) {
    toast('⚠️ Não foi possível carregar o gerador de PDF (verifique sua internet) e tente novamente.', true);
    return;
  }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const rows = filterRelatorio().sort((a, b) => (a.trip_date + a.departure_time).localeCompare(b.trip_date + b.departure_time));
  const inicio = document.getElementById('relFiltroInicio').value;
  const fim = document.getElementById('relFiltroFim').value;
  const periodo = inicio || fim
    ? `${inicio ? new Date(inicio + 'T00:00').toLocaleDateString('pt-BR') : '…'} a ${fim ? new Date(fim + 'T00:00').toLocaleDateString('pt-BR') : '…'}`
    : 'Todas as datas';

  const startY = await addBoraLaPdfHeader(doc, 'Escala de transporte', 'SEMED Nova Lima/MG');
  doc.autoTable({
    startY,
    body: [['PERÍODO', periodo, 'VIAGENS', String(rows.length)]],
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2, textColor: [0, 0, 0] },
    columnStyles: { 0: { fillColor: [34, 211, 238], fontStyle: 'bold', cellWidth: 25 }, 1: { cellWidth: 80 }, 2: { fillColor: [34, 211, 238], fontStyle: 'bold', cellWidth: 25 }, 3: { cellWidth: 20 } },
  });
  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 5,
    head: [['TURNO', 'SAÍDA', 'RETORNO', 'ORIGEM', 'ENDEREÇO ORIGEM', 'DESTINO', 'ENDEREÇO DESTINO', 'PSS', 'ATF', 'MOTORISTA', 'CONFIRMAÇÃO']],
    body: rows.map((a) => [
      TURNO_LABELS[turnoFromHora(a.departure_time) || a.turno] || '-',
      hhmm(a.departure_time), hhmm(a.return_time), originName(a), originAddress(a) || '-',
      a.destination || '-', a.destination_address || a.city || '-', String(totalPassengers(a)),
      ATF_LABELS[a.atf_status] || a.atf_status || '-',
      (a.driver_ids || []).map(driverLabel).join('\n'),
      confirmacaoEscolaLabel(a),
    ]),
    theme: 'grid',
    styles: { fontSize: 6.5, cellPadding: 1.25, valign: 'middle', lineColor: [148, 163, 184], lineWidth: .15 },
    headStyles: { fillColor: [250, 204, 21], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'center', fontSize: 6.5 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 0:{cellWidth:13}, 1:{cellWidth:12}, 2:{cellWidth:13}, 3:{cellWidth:30}, 4:{cellWidth:40}, 5:{cellWidth:30}, 6:{cellWidth:40}, 7:{cellWidth:10,halign:'center'}, 8:{cellWidth:18}, 9:{cellWidth:30}, 10:{cellWidth:20,fontStyle:'bold'} },
    didParseCell: (d) => { if (d.section === 'body' && d.column.index === 10) d.cell.styles.textColor = d.cell.raw === 'Confirmada' ? [37, 99, 235] : [0, 0, 0]; },
  });

  const pages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(`Gerado em ${new Date().toLocaleString('pt-BR')} - Página ${i} de ${pages}`, 14, 290);
  }

  doc.save(`bora-la-escala-${Date.now()}.pdf`);
  toast('📄 Escala em PDF gerada com sucesso!');
}

function exportEscalaExcel() {
  if (!window.XLSX) {
    toast('⚠️ Não foi possível carregar o gerador de Excel (verifique sua internet) e tente novamente.', true);
    return;
  }
  const rows = filterRelatorio().sort((a, b) => (a.trip_date + a.departure_time).localeCompare(b.trip_date + b.departure_time));
  const data = rows.map((a) => ({
    Data: new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR'),
    Turno: TURNO_LABELS[turnoFromHora(a.departure_time) || a.turno] || '-',
    'Saída': hhmm(a.departure_time),
    'Retorno': hhmm(a.return_time),
    Origem: originName(a),
    'Endereço origem': originAddress(a) || '-',
    Destino: a.destination,
    'Endereço destino': a.destination_address || a.city || '-',
    Passageiros: totalPassengers(a),
    ATF: ATF_LABELS[a.atf_status] || a.atf_status,
    Motorista: (a.driver_ids || []).map(driverLabel).join(' / '),
    'Confirmação': confirmacaoEscolaLabel(a),
  }));
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Escala');
  XLSX.writeFile(wb, `bora-la-escala-${Date.now()}.xlsx`);
  toast('📊 Escala em Excel gerada com sucesso!');
}

// Nomes antigos mantidos somente para atalhos salvos de versões anteriores.
function exportPDF() { exportEscalaPDF(); }
function exportExcel() { exportEscalaExcel(); }

const AJUDA_FAQ_PADRAO = [{"perfis": ["escola"], "tela": "solicitacao", "pergunta": "Como faço um pedido de viagem?", "resposta": "Menu Nova solicitação › preencha os passos › Enviar solicitação.", "onde_clicar": "", "ordem": 1}, {"perfis": ["escola"], "tela": "solicitacao", "pergunta": "Com quanto tempo de antecedência peço a viagem?", "resposta": "Dentro de Nova Lima: mínimo 36 h antes da saída. Fora de Nova Lima: mínimo 72 h.", "onde_clicar": "", "ordem": 2}, {"perfis": ["escola"], "tela": "solicitacao", "pergunta": "Meu pedido garante a viagem?", "resposta": "Não. Depende de veículos e agenda disponíveis, informações corretas, validação pedagógica ou programação já definida.", "onde_clicar": "", "ordem": 3}, {"perfis": ["escola"], "tela": "pendencias", "pergunta": "Como envio a proposta pedagógica?", "resposta": "No próprio pedido ou depois. PDF ou Word, até 8 MB.", "onde_clicar": "Pendências › Enviar proposta", "ordem": 4}, {"perfis": ["escola"], "tela": "pendencias", "pergunta": "Minha proposta foi rejeitada. E agora?", "resposta": "A viagem não foi cancelada. Leia o motivo e envie uma nova proposta.", "onde_clicar": "Pendências › Enviar nova proposta", "ordem": 5}, {"perfis": ["escola"], "tela": "pendencias", "pergunta": "A Pedagogia pediu correções. O que faço?", "resposta": "Leia o comentário e reenvie a proposta corrigida.", "onde_clicar": "Pendências › Reenviar proposta", "ordem": 6}, {"perfis": ["escola"], "tela": "pendencias", "pergunta": "Quando envio a listagem de passageiros?", "resposta": "Após a aprovação, nas viagens que pedem ATF. Até 48 h antes da saída.", "onde_clicar": "Pendências › Preencher listagem", "ordem": 7}, {"perfis": ["escola"], "tela": "agenda", "pergunta": "Por que não consigo enviar a listagem?", "resposta": "O prazo de 48 h antes da saída acabou. Fale com o Admin.", "onde_clicar": "", "ordem": 8}, {"perfis": ["escola"], "tela": "agenda", "pergunta": "Preciso corrigir a listagem já enviada.", "resposta": "Antes da ATF: peça a correção ao Admin. Depois da ATF, não é possível alterar.", "onde_clicar": "Listagem › Pedir correção ao Admin", "ordem": 9}, {"perfis": ["escola"], "tela": "agenda", "pergunta": "Posso trocar passageiros entre os veículos?", "resposta": "Não. Os passageiros de cada veículo não podem ser trocados. A responsabilidade é da unidade.", "onde_clicar": "", "ordem": 10}, {"perfis": ["escola"], "tela": "pendencias", "pergunta": "Como confirmo a viagem?", "resposta": "Após a aprovação do Admin, confirme a viagem.", "onde_clicar": "Pendências › Confirmar", "ordem": 11}, {"perfis": ["escola"], "tela": "agenda", "pergunta": "Até quando posso cancelar?", "resposta": "Até 2 h antes da saída, informando o motivo.", "onde_clicar": "Agenda ou Validações › Cancelar", "ordem": 12}, {"perfis": ["escola"], "tela": "solicitacao", "pergunta": "Viagem recorrente: envio proposta para cada data?", "resposta": "Não. Uma proposta vale para todas as datas.", "onde_clicar": "", "ordem": 13}, {"perfis": ["escola"], "tela": "solicitacao", "pergunta": "O que preencho para aluno PCD?", "resposta": "Nome e documento do aluno e do apoio.", "onde_clicar": "", "ordem": 14}, {"perfis": ["pedagogia"], "tela": "pendencias", "pergunta": "Onde vejo o que analisar?", "resposta": "Em Pendências e Validações, com as solicitações do seu setor.", "onde_clicar": "", "ordem": 15}, {"perfis": ["pedagogia"], "tela": "validacoes", "pergunta": "Aceitei e a solicitação sumiu. Está certo?", "resposta": "Sim. Ela segue para a decisão do Admin.", "onde_clicar": "", "ordem": 16}, {"perfis": ["pedagogia"], "tela": "validacoes", "pergunta": "Por que não consigo aceitar?", "resposta": "Só dá para aceitar proposta enviada e em análise. Sem documento, peça correções.", "onde_clicar": "", "ordem": 17}, {"perfis": ["pedagogia"], "tela": "validacoes", "pergunta": "O documento não abre.", "resposta": "Clique em \"Abrir documento em nova aba\".", "onde_clicar": "", "ordem": 18}, {"perfis": ["pedagogia"], "tela": "validacoes", "pergunta": "Correções ou rejeitar?", "resposta": "Correções: a escola ajusta e reenvia. Rejeitar: a escola envia nova proposta.", "onde_clicar": "", "ordem": 19}, {"perfis": ["pedagogia"], "tela": "validacoes", "pergunta": "A solicitação caiu no setor errado.", "resposta": "Escolha o setor, informe o motivo e confirme.", "onde_clicar": "Janela de validação › Encaminhar", "ordem": 20}, {"perfis": ["pedagogia"], "tela": "pendencias", "pergunta": "O que é \"Sem setor responsável\"?", "resposta": "Pedido sem setor definido. Escolha o setor e encaminhe.", "onde_clicar": "Pendências › Encaminhar", "ordem": 21}, {"perfis": ["pedagogia"], "tela": "validacoes", "pergunta": "Série recorrente: analiso cada data?", "resposta": "Não. Analise a primeira; o parecer vale para todas.", "onde_clicar": "", "ordem": 22}, {"perfis": ["pedagogia"], "tela": "validacoes", "pergunta": "Apareceu \"nova versão ou outro parecer\".", "resposta": "A proposta mudou. Feche, recarregue e analise de novo.", "onde_clicar": "", "ordem": 23}, {"perfis": ["cooperativa"], "tela": "pendenciascoop", "pergunta": "Como sei que chegou um pedido?", "resposta": "Pelo aviso no sino e pelo card em Pendências.", "onde_clicar": "", "ordem": 24}, {"perfis": ["cooperativa"], "tela": "pendenciascoop", "pergunta": "Como emito a ATF?", "resposta": "Abra o card e confirme a emissão.", "onde_clicar": "Card › Aprovar e emitir ATF › Confirmar emissão", "ordem": 25}, {"perfis": ["cooperativa"], "tela": "pendenciascoop", "pergunta": "Aprovei e a ATF não aparece emitida.", "resposta": "Há outra cooperativa na viagem. A ATF fica completa quando todas confirmarem.", "onde_clicar": "", "ordem": 26}, {"perfis": ["cooperativa"], "tela": "pendenciascoop", "pergunta": "Como baixo a listagem?", "resposta": "No card: PDF, Excel ou Abrir listagem. Só aparecem os seus veículos.", "onde_clicar": "", "ordem": 27}, {"perfis": ["cooperativa"], "tela": "pendenciascoop", "pergunta": "Como recuso um pedido?", "resposta": "Informe o motivo da recusa.", "onde_clicar": "Card › Reprovar (ATF) ou Recusar (PCD)", "ordem": 28}, {"perfis": ["cooperativa"], "tela": "pendenciascoop", "pergunta": "Por que recebi pedido PCD?", "resposta": "A SEMED enviou para a sua cooperativa, que opera PCD.", "onde_clicar": "", "ordem": 29}, {"perfis": ["cooperativa"], "tela": "km", "pergunta": "Onde vejo o KM dos meus veículos?", "resposta": "Na tela KM, com filtros de motorista, ano e mês.", "onde_clicar": "", "ordem": 30}, {"perfis": ["cooperativa"], "tela": "atfpcdcoop", "pergunta": "Onde vejo todos os pedidos de ATF e PCD?", "resposta": "Na tela ATF e PCD: pendentes, emitidos/confirmados e recusados, com filtros por data, unidade, motorista, tipo e situação.", "onde_clicar": "Menu ATF e PCD", "ordem": 31, "video_url": "assets/videos/C5_tela_atf_pcd.mp4"}, {"perfis": ["cooperativa"], "tela": "atfpcdcoop", "pergunta": "Como vejo e baixo a listagem?", "resposta": "No card, clique em Ver listagem (ou Ver lista PCD). Use PDF ou Excel para baixar; se a escola enviou arquivo, use Abrir arquivo.", "onde_clicar": "ATF e PCD › card › Ver listagem", "ordem": 32, "video_url": "assets/videos/C6_ver_baixar_listagem.mp4"}, {"perfis": ["cooperativa"], "tela": "atfpcdcoop", "pergunta": "Posso emitir ou recusar a ATF por esta tela?", "resposta": "Sim. Nos pedidos aguardando: Aprovar e emitir ATF ou Reprovar (com motivo). No PCD: Confirmar atendimento ou Recusar.", "onde_clicar": "ATF e PCD › card pendente", "ordem": 33, "video_url": "assets/videos/C7_responder_atf_pcd.mp4"}, {"perfis": ["cooperativa"], "tela": "atfpcdcoop", "pergunta": "Como vejo pedidos de viagens já realizadas?", "resposta": "Desmarque Ocultar solicitações passadas. As viagens de hoje sempre aparecem.", "onde_clicar": "ATF e PCD › filtros", "ordem": 34, "video_url": "assets/videos/C8_pedidos_passados.mp4"}, {"perfis": ["cooperativa"], "tela": "solicitacoescoop", "pergunta": "O que mostra a tela Solicitações?", "resposta": "As viagens confirmadas com motoristas da sua cooperativa, com a situação da ATF e, quando houver, do PCD, com as datas de resposta.", "onde_clicar": "Menu Solicitações", "ordem": 35, "video_url": "assets/videos/C9_tela_solicitacoes.mp4"}, {"perfis": ["cooperativa"], "tela": "solicitacoescoop", "pergunta": "Como encontro uma viagem específica?", "resposta": "Use os filtros de data, unidade e motorista no topo da tela.", "onde_clicar": "Solicitações › filtros", "ordem": 36, "video_url": "assets/videos/C10_encontrar_viagem.mp4"}, {"perfis": ["financeiro"], "tela": "financeiro", "pergunta": "O que é o aporte financeiro?", "resposta": "Pedido de recurso para despesas complementares da excursão, como pedágios, ingressos, diárias e alimentação. Não interfere na análise nem na realização da viagem.", "onde_clicar": "", "ordem": 37, "video_url": "https://neil-semed.github.io/Bora_la/apresentacoes/simulacao_financeiro.html"}, {"perfis": ["financeiro"], "tela": "financeiro", "pergunta": "Como analiso um pedido de aporte?", "resposta": "Em Pendências financeiras, confira itens, valores e o orçamento anexado, quando houver.", "onde_clicar": "Pendências financeiras › card", "ordem": 38, "video_url": "https://neil-semed.github.io/Bora_la/apresentacoes/simulacao_financeiro.html"}, {"perfis": ["financeiro"], "tela": "financeiro", "pergunta": "O que significa deferir?", "resposta": "Autorizar o uso do recurso do caixa escolar para as despesas informadas. O parecer é opcional.", "onde_clicar": "Pendências financeiras › Deferir", "ordem": 39, "video_url": "https://neil-semed.github.io/Bora_la/apresentacoes/simulacao_financeiro.html"}, {"perfis": ["financeiro"], "tela": "financeiro", "pergunta": "E se eu indeferir?", "resposta": "Informe o motivo. A excursão segue normalmente, sem alteração.", "onde_clicar": "Pendências financeiras › Indeferir", "ordem": 40, "video_url": "https://neil-semed.github.io/Bora_la/apresentacoes/simulacao_financeiro.html"}];
const AJUDA_DICAS_PADRAO = {"listagem_prazo": {"titulo": "Prazo da listagem (cards e agenda)", "texto": "A listagem para ATF deve ser enviada até 48 h antes da saída. Depois disso, fale com o Admin."}, "listagem_aviso": {"titulo": "Aviso na janela da listagem", "texto": "Depois de enviada, a listagem não pode ser alterada. Após a emissão da ATF, não é possível editar nem incluir passageiros. Não pode haver troca de passageiros entre os veículos escalados — responsabilidade da unidade solicitante."}, "solicitacao_antecedencia": {"titulo": "Data — Nova solicitação", "texto": "Pedido com no mínimo 36 h de antecedência (Nova Lima) ou 72 h (fora de Nova Lima)."}, "solicitacao_aviso": {"titulo": "Aviso no topo da Nova solicitação (Escola)", "texto": "O atendimento das solicitações depende da disponibilidade de veículos e de espaço na agenda, da exatidão das informações, da validação pedagógica ou de programação preestabelecida."}, "proposta_rejeitada": {"titulo": "Proposta rejeitada (Escola)", "texto": "A rejeição é da proposta, não da viagem. Envie uma nova proposta."}, "proposta_correcoes": {"titulo": "Correções na proposta (Escola)", "texto": "Leia o comentário e reenvie a proposta corrigida."}, "cancelamento": {"titulo": "Botão Cancelar (Escola)", "texto": "Cancelamento até 2 h antes da saída."}, "parecer_aceite": {"titulo": "Parecer — janela de validação (Pedagogia)", "texto": "Só é possível aceitar proposta enviada e em análise. Sem documento, peça correções."}, "coop_atf": {"titulo": "Botão Aprovar e emitir ATF (Cooperativa)", "texto": "O aceite vale só para os seus veículos. A ATF da viagem fica completa quando todas as cooperativas confirmarem."}, "coop_pcd": {"titulo": "Transporte PCD (Cooperativa)", "texto": "O pedido PCD vai só para a cooperativa escolhida pela SEMED. Informe veículo e motorista, se possível."}};
// Vídeos de treinamento (arquivos em assets/videos). Para incluir um vídeo novo, acrescente-o aqui.
const AJUDA_VIDEOS = {
  escola: [
    { arquivo: 'E1_fazer_pedido_de_viagem.mp4', titulo: 'Fazer um pedido de viagem', duracao: '1:32' },
    { arquivo: 'E2_enviar_proposta_pedagogica.mp4', titulo: 'Enviar a proposta pedagógica', duracao: '0:37' },
    { arquivo: 'E7_proposta_rejeitada.mp4', titulo: 'Proposta rejeitada: enviar nova', duracao: '0:34' },
    { arquivo: 'E8_correcoes_na_proposta.mp4', titulo: 'Correções pedidas pela Pedagogia', duracao: '0:32' },
    { arquivo: 'E3_confirmar_viagens.mp4', titulo: 'Confirmar viagens', duracao: '0:45' },
    { arquivo: 'E4_preencher_enviar_listagem.mp4', titulo: 'Preencher e enviar a listagem', duracao: '0:54' },
    { arquivo: 'E9_corrigir_listagem_enviada.mp4', titulo: 'Corrigir a listagem já enviada', duracao: '0:41' },
    { arquivo: 'E5_cancelar_viagem.mp4', titulo: 'Cancelar uma viagem', duracao: '0:33' },
    { arquivo: 'E6_pedir_transporte_pcd.mp4', titulo: 'Pedir transporte PCD', duracao: '1:06' },
    { arquivo: 'G1_meus_dados.mp4', titulo: 'Meus dados (LGPD)', duracao: '1:03' },
  ],
  pedagogia: [
    { arquivo: 'P1_encontrar_abrir_proposta.mp4', titulo: 'Encontrar e abrir a proposta', duracao: '0:33' },
    { arquivo: 'P2_dar_parecer.mp4', titulo: 'Dar o parecer', duracao: '0:44' },
    { arquivo: 'P3_encaminhar_outro_setor.mp4', titulo: 'Encaminhar para outro setor', duracao: '0:31' },
    { arquivo: 'G1_meus_dados.mp4', titulo: 'Meus dados (LGPD)', duracao: '1:03' },
  ],
  cooperativa: [
    { arquivo: 'C1_listagem_emitir_atf.mp4', titulo: 'Emitir a ATF', duracao: '0:46' },
    { arquivo: 'C4_baixar_listagem.mp4', titulo: 'Baixar a listagem', duracao: '0:41' },
    { arquivo: 'C2_recusar_com_motivo.mp4', titulo: 'Recusar com motivo', duracao: '0:26' },
    { arquivo: 'C3_confirmar_transporte_pcd.mp4', titulo: 'Confirmar transporte PCD', duracao: '0:29' },
    { arquivo: 'C5_tela_atf_pcd.mp4', titulo: 'Tela ATF e PCD', duracao: '0:38' },
    { arquivo: 'C6_ver_baixar_listagem.mp4', titulo: 'Ver e baixar a listagem', duracao: '0:36' },
    { arquivo: 'C7_responder_atf_pcd.mp4', titulo: 'Responder pela tela ATF e PCD', duracao: '0:48' },
    { arquivo: 'C8_pedidos_passados.mp4', titulo: 'Pedidos de viagens passadas', duracao: '0:29' },
    { arquivo: 'C9_tela_solicitacoes.mp4', titulo: 'Tela Solicitações', duracao: '0:41' },
    { arquivo: 'C10_encontrar_viagem.mp4', titulo: 'Encontrar uma viagem', duracao: '0:27' },
    { arquivo: 'G1_meus_dados.mp4', titulo: 'Meus dados (LGPD)', duracao: '1:03' },
  ],
};
// Pergunta do FAQ padrão → vídeo (o Admin pode trocar ou remover o link no editor do FAQ).
const AJUDA_VIDEO_DA_PERGUNTA = {
  'Como faço um pedido de viagem?': 'E1_fazer_pedido_de_viagem.mp4',
  'Como envio a proposta pedagógica?': 'E2_enviar_proposta_pedagogica.mp4',
  'Minha proposta foi rejeitada. E agora?': 'E7_proposta_rejeitada.mp4',
  'A Pedagogia pediu correções. O que faço?': 'E8_correcoes_na_proposta.mp4',
  'Como confirmo a viagem?': 'E3_confirmar_viagens.mp4',
  'Quando envio a listagem de passageiros?': 'E4_preencher_enviar_listagem.mp4',
  'Preciso corrigir a listagem já enviada.': 'E9_corrigir_listagem_enviada.mp4',
  'Até quando posso cancelar?': 'E5_cancelar_viagem.mp4',
  'O que preencho para aluno PCD?': 'E6_pedir_transporte_pcd.mp4',
  'Onde vejo o que analisar?': 'P1_encontrar_abrir_proposta.mp4',
  'O documento não abre.': 'P1_encontrar_abrir_proposta.mp4',
  'Por que não consigo aceitar?': 'P2_dar_parecer.mp4',
  'Correções ou rejeitar?': 'P2_dar_parecer.mp4',
  'A solicitação caiu no setor errado.': 'P3_encaminhar_outro_setor.mp4',
  'O que é "Sem setor responsável"?': 'P3_encaminhar_outro_setor.mp4',
  'Como emito a ATF?': 'C1_listagem_emitir_atf.mp4',
  'Como baixo a listagem?': 'C4_baixar_listagem.mp4',
  'Como recuso um pedido?': 'C2_recusar_com_motivo.mp4',
  'Por que recebi pedido PCD?': 'C3_confirmar_transporte_pcd.mp4',
};
AJUDA_FAQ_PADRAO.forEach((f) => { const v = AJUDA_VIDEO_DA_PERGUNTA[f.pergunta]; if (v && !f.video_url) f.video_url = 'assets/videos/' + v; });
function videoAjudaInfo(url) {
  const arq = String(url || '').split('/').pop();
  return Object.values(AJUDA_VIDEOS).flat().find((v) => v.arquivo === arq) || null;
}
function linkVideoAjuda(url, titulo) {
  if (!url) return '';
  if (!urlSegura(url) && !/^assets\/[\w./-]+$/.test(String(url))) return '';
  if (!/\.mp4(\?|$)/i.test(url)) return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="font-semibold text-blue-700">▶ Ver vídeo</a>`;
  const info = videoAjudaInfo(url);
  return `<button type="button" data-video="${escapeHtml(url)}" data-titulo="${escapeHtml(info?.titulo || titulo || 'Vídeo')}" onclick="abrirVideoAjuda(this.dataset.video, this.dataset.titulo)" class="font-semibold text-blue-700 hover:underline">▶ Ver vídeo${info?.duracao ? ` (${info.duracao})` : ''}</button>`;
}
function abrirVideoAjuda(url, titulo) {
  const modal = document.getElementById('videoAjudaModal');
  const player = document.getElementById('videoAjudaPlayer');
  if (!modal || !player) { window.open(url, '_blank', 'noopener'); return; }
  document.getElementById('videoAjudaTitulo').textContent = '▶ ' + (titulo || 'Vídeo');
  player.src = url;
  modal.classList.remove('hidden');
  player.play().catch(() => {});
}
function fecharVideoAjuda() {
  const player = document.getElementById('videoAjudaPlayer');
  if (player) { player.pause(); player.removeAttribute('src'); player.load(); }
  document.getElementById('videoAjudaModal')?.classList.add('hidden');
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.getElementById('videoAjudaModal')?.classList.contains('hidden')) fecharVideoAjuda();
});

// ============ AJUDA (fase 1): painel "?", guia rápido, dicas ⓘ, dúvidas ============
const AJUDA_PERFIL_POR_ROLE = { escola: 'escola', pedagogia: 'pedagogia', agente_externo: 'cooperativa', financeiro: 'financeiro' };
const AJUDA_PERFIL_LABEL = { escola: 'Escola', pedagogia: 'Pedagogia', cooperativa: 'Cooperativa', financeiro: 'Financeiro' };
const AJUDA_TELAS = { dashboard: 'Dashboard', pendencias: 'Pendências', agenda: 'Agenda', solicitacao: 'Nova solicitação', validacoes: 'Validações', relatorios: 'Relatórios', pendenciascoop: 'Pendências da cooperativa', solicitacoescoop: 'Solicitações da cooperativa', atfpcdcoop: 'ATF e PCD', financeiro: 'Pendências financeiras', km: 'KM' };
const AJUDA_GUIA = {
  financeiro: {
    passos: [
      'Em <b>Pendências financeiras</b>, veja os pedidos de aporte: itens, valores e documentos.',
      'Abra o orçamento ou a cotação anexada, quando houver.',
      '<b>Deferir</b>: autoriza o uso do recurso do caixa escolar, com parecer opcional.',
      '<b>Indeferir</b>: informe o motivo. A excursão segue normalmente, sem alteração.',
    ],
    prazos: 'O parecer financeiro não bloqueia a excursão nem altera sua aprovação.',
    aviso: false,
  },
  escola: {
    passos: [
      '<b>Nova solicitação</b>: mínimo 36 h antes da saída (Nova Lima) ou 72 h (fora de Nova Lima).',
      'Anexe a <b>proposta pedagógica</b> no pedido ou depois, em Pendências.',
      'Acompanhe o parecer da Pedagogia em <b>Validações</b>.',
      'Aprovada pelo Admin: <b>Confirmar</b> a viagem em Pendências.',
      'Viagem com ATF: envie a <b>listagem de passageiros</b> até 48 h antes da saída.',
      'Cancelamento até 2 h antes da saída.',
    ],
    prazos: 'Pedido: 36 h (Nova Lima) / 72 h (fora) antes · Listagem: até 48 h antes · Cancelar: até 2 h antes.',
    aviso: true,
  },
  pedagogia: {
    passos: [
      'Veja em <b>Pendências</b> ou <b>Validações</b> as propostas do seu setor.',
      'Abra a solicitação e leia o documento (se não abrir, use "Abrir em nova aba").',
      'Dê o parecer: <b>Aceitar</b>, <b>Pedir correções</b> ou <b>Rejeitar</b> (com comentário).',
      'Setor errado: <b>Encaminhar</b>, com o motivo.',
      'Série recorrente: analise a primeira data; o parecer vale para todas.',
    ],
    prazos: 'Aceitar só proposta enviada e em análise. Correções e rejeição exigem comentário.',
  },
  cooperativa: {
    passos: [
      'Pedidos chegam no <b>sino</b> e em <b>Pendências</b>.',
      'Baixe a listagem dos seus veículos (PDF, Excel ou arquivo).',
      'Emita a ATF e clique em <b>Aprovar e emitir ATF</b>.',
      'Pedido PCD: informe veículo e motorista e <b>Confirme</b>.',
      'Não pode atender: <b>Reprovar</b>/<b>Recusar</b>, com o motivo.',
      'Acompanhe o KM em <b>KM</b>.',
    ],
    prazos: 'O aceite vale só para os seus veículos da viagem.',
  },
};
let ajudaFaq = null;
let ajudaDicas = {};
let ajudaAba = 'perguntas';
let ajudaSoTela = true;
let ajudaPerfilAdmin = 'escola';

function ajudaPerfilAtual() {
  return AJUDA_PERFIL_POR_ROLE[currentUser?.role] || null;
}
function ajudaPodeEditar() {
  return currentUser?.role === 'admin' || (currentUser?.role === 'operacional' && canEditScreen('ajuda'));
}
function ajudaTelaAtual() {
  return (document.querySelector('.active-screen')?.id || '').replace('screen-', '');
}
async function carregarAjuda(forcar = false) {
  if (ajudaFaq && !forcar) return;
  ajudaDicas = Object.fromEntries(Object.entries(AJUDA_DICAS_PADRAO).map(([k, v]) => [k, { ...v }]));
  if (!sb) { ajudaFaq = AJUDA_FAQ_PADRAO.map((f, i) => ({ id: 'faq' + i, ativa: true, ...f })); return; }
  const [faq, dicas] = await Promise.all([
    sb.from('ajuda_faq').select('*').order('ordem').order('created_at'),
    sb.from('ajuda_dicas').select('*'),
  ]);
  ajudaFaq = faq.error ? AJUDA_FAQ_PADRAO.map((f, i) => ({ id: 'faq' + i, ativa: true, ...f })) : (faq.data || []);
  (dicas.data || []).forEach((d) => { ajudaDicas[d.chave] = { titulo: d.titulo, texto: d.texto }; });
}
function dicaTexto(chave) { return (ajudaDicas[chave] || AJUDA_DICAS_PADRAO[chave] || {}).texto || ''; }
// Ícone ⓘ com a explicação ao passar o mouse ou tocar.
function dicaHtml(chave) {
  const t = dicaTexto(chave);
  return t ? `<span class="dica-i" tabindex="0" data-dica="${chave}" onclick="event.stopPropagation()">ⓘ<span class="dica-bubble">${escapeHtml(t)}</span></span>` : '';
}

async function abrirAjuda() {
  await carregarAjuda();
  const painel = document.getElementById('ajudaPainel');
  if (!painel) return;
  if (!ajudaPerfilAtual()) ajudaPerfilAdmin = ajudaPerfilAdmin || 'escola';
  ajudaSoTela = true;
  const busca = document.getElementById('ajudaBusca'); if (busca) busca.value = '';
  document.getElementById('ajudaFormDuvida')?.classList.add('hidden');
  painel.classList.remove('hidden');
  renderAjuda();
}
function fecharAjuda() { document.getElementById('ajudaPainel')?.classList.add('hidden'); }
function trocarAbaAjuda(aba) { ajudaAba = aba; renderAjuda(); }
function trocarFiltroTelaAjuda(soTela) { ajudaSoTela = soTela; renderAjuda(); }

function renderAjuda() {
  const perfil = ajudaPerfilAtual() || ajudaPerfilAdmin;
  const tela = ajudaTelaAtual();
  const titulo = document.getElementById('ajudaTitulo');
  if (titulo) titulo.textContent = `Ajuda — ${AJUDA_PERFIL_LABEL[perfil] || ''}`;
  const seletor = document.getElementById('ajudaPerfilAdmin');
  if (seletor) { seletor.classList.toggle('hidden', !!ajudaPerfilAtual()); seletor.value = perfil; }
  document.querySelectorAll('[data-ajuda-aba]').forEach((b) => {
    const ativa = b.dataset.ajudaAba === ajudaAba;
    b.classList.toggle('border-emerald-600', ativa); b.classList.toggle('text-emerald-700', ativa);
    b.classList.toggle('border-transparent', !ativa); b.classList.toggle('text-slate-500', !ativa);
  });
  document.getElementById('ajudaAbaPerguntas')?.classList.toggle('hidden', ajudaAba !== 'perguntas');
  document.getElementById('ajudaAbaGuia')?.classList.toggle('hidden', ajudaAba !== 'guia');
  const contato = document.getElementById('ajudaContato');
  if (contato) contato.textContent = appSettings.email_copia_setor || appSettings.remetente_email || '';

  if (ajudaAba === 'guia') { renderAjudaGuia(perfil); return; }
  const termo = (document.getElementById('ajudaBusca')?.value || '').trim().toLocaleLowerCase('pt-BR');
  const doPerfil = (ajudaFaq || []).filter((f) => f.ativa !== false && (f.perfis || []).includes(perfil));
  const temDaTela = doPerfil.some((f) => f.tela === tela);
  const soTela = ajudaSoTela && temDaTela && !termo;
  const chips = document.getElementById('ajudaChips');
  if (chips) chips.innerHTML = temDaTela
    ? `<button onclick="trocarFiltroTelaAjuda(true)" class="rounded-full px-2 py-1 ${soTela ? 'bg-emerald-600 text-white' : 'border text-slate-600'}">Nesta tela: ${escapeHtml(AJUDA_TELAS[tela] || tela)}</button><button onclick="trocarFiltroTelaAjuda(false)" class="rounded-full px-2 py-1 ${!soTela ? 'bg-emerald-600 text-white' : 'border text-slate-600'}">Todas as perguntas</button>`
    : '<span class="rounded-full bg-emerald-600 px-2 py-1 text-white">Todas as perguntas</span>';
  const lista = doPerfil.filter((f) => (!soTela || f.tela === tela)
    && (!termo || `${f.pergunta} ${f.resposta} ${f.onde_clicar || ''}`.toLocaleLowerCase('pt-BR').includes(termo)));
  const box = document.getElementById('ajudaLista');
  if (!box) return;
  box.innerHTML = lista.length ? lista.map((f) => `<details class="rounded-lg border bg-white group">
      <summary class="cursor-pointer list-none px-3 py-2 font-semibold text-sm flex justify-between gap-2"><span>${escapeHtml(f.pergunta)}</span><span class="text-slate-400 group-open:hidden">+</span><span class="text-slate-400 hidden group-open:inline">−</span></summary>
      <div class="px-3 pb-3 text-xs text-slate-700 space-y-1">
        <p>${escapeHtml(f.resposta)}</p>
        ${f.onde_clicar ? `<p class="text-slate-500"><b>Onde clicar:</b> ${escapeHtml(f.onde_clicar)}</p>` : ''}
        ${linkVideoAjuda(f.video_url, f.pergunta)}
      </div></details>`).join('')
    : '<p class="rounded-lg bg-slate-50 p-4 text-center text-xs text-slate-500">Nenhuma pergunta encontrada. Use "Enviar minha dúvida ao setor".</p>';
}

function renderAjudaGuia(perfil) {
  const g = AJUDA_GUIA[perfil];
  const box = document.getElementById('ajudaAbaGuia');
  if (!box || !g) return;
  box.innerHTML = `<div class="flex items-center justify-between"><b class="text-sm">${AJUDA_PERFIL_LABEL[perfil]} — passo a passo</b><a href="assets/guia-rapido-${perfil}.pdf" target="_blank" rel="noopener" class="text-xs font-semibold text-blue-700">⬇ PDF</a></div>
    <ol class="mt-2 list-decimal space-y-1 pl-4 text-xs text-slate-700">${g.passos.map((p) => `<li>${p}</li>`).join('')}</ol>
    <div class="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800"><b>Prazos e regras:</b> ${g.prazos}</div>
    ${g.aviso ? `<p class="mt-2 text-xs text-slate-500">${escapeHtml(dicaTexto('solicitacao_aviso'))}</p>` : ''}
    ${(AJUDA_VIDEOS[perfil] || []).length ? `<div class="mt-3 rounded-lg border p-2"><b class="text-xs">🎬 Vídeos</b><ul class="mt-1 space-y-1 text-xs">${AJUDA_VIDEOS[perfil].map((v) => `<li><button type="button" data-video="assets/videos/${escapeHtml(v.arquivo)}" data-titulo="${escapeHtml(v.titulo)}" onclick="abrirVideoAjuda(this.dataset.video, this.dataset.titulo)" class="flex w-full justify-between gap-2 rounded px-1 py-0.5 text-left text-blue-700 hover:bg-slate-50"><span>▶ ${escapeHtml(v.titulo)}</span><span class="text-slate-400">${escapeHtml(v.duracao || '')}</span></button></li>`).join('')}</ul></div>` : ''}`;
}

function abrirFormDuvidaAjuda() {
  const f = document.getElementById('ajudaFormDuvida'); if (!f) return;
  const perfil = ajudaPerfilAtual() || ajudaPerfilAdmin;
  const info = document.getElementById('ajudaDuvidaInfo');
  if (info) info.textContent = `Tela: ${AJUDA_TELAS[ajudaTelaAtual()] || ajudaTelaAtual() || '-'} · Perfil: ${AJUDA_PERFIL_LABEL[perfil] || ROLE_LABELS[currentUser?.role] || ''}`;
  document.getElementById('ajudaDuvidaTexto').value = '';
  f.classList.remove('hidden');
  document.getElementById('ajudaDuvidaTexto').focus();
}
async function enviarDuvidaAjuda() {
  const texto = (document.getElementById('ajudaDuvidaTexto')?.value || '').trim();
  if (!texto) { toast('⚠️ Descreva sua dúvida.', true); return; }
  const perfil = ajudaPerfilAtual() || currentUser?.role;
  const tela = ajudaTelaAtual();
  if (!sb) { toast('✅ Dúvida enviada ao setor (modo demo).'); document.getElementById('ajudaFormDuvida')?.classList.add('hidden'); return; }
  const { error } = await sb.from('ajuda_duvidas').insert([{ autor: currentUser.id, perfil, tela, texto }]);
  if (error) { toast('❌ Não foi possível enviar: ' + error.message, true); return; }
  const quem = currentUser?.user_metadata?.full_name || currentUser?.email || '';
  const unidade = currentUser?.schoolId ? schoolName(currentUser.schoolId) : (currentUser?.cooperativaId ? cooperativaById(currentUser.cooperativaId)?.name : '');
  notificarGrupo('admins', null, 'Nova dúvida na Ajuda', `${AJUDA_PERFIL_LABEL[perfil] || perfil}${unidade ? ' · ' + unidade : ''} · ${AJUDA_TELAS[tela] || tela}: ${texto}`).catch(() => {});
  // E-mail ao setor: Escola e Cooperativa (a Pedagogia não envia e-mail).
  const setor = appSettings.email_copia_setor || appSettings.remetente_email || '';
  if (setor && ['escola', 'agente_externo'].includes(currentUser?.role)) {
    const pq = (t) => `<p style="margin:0 0 12px">${t}</p>`;
    const htmlDuvida = emailPadraoHtml('Nova dúvida na Ajuda',
      pq('Uma dúvida foi enviada pela Ajuda do Bora Lá.')
      + pq(`<strong>De:</strong> ${escapeHtml(quem)}${unidade ? ' (' + escapeHtml(unidade) + ')' : ''}<br><strong>Perfil:</strong> ${escapeHtml(AJUDA_PERFIL_LABEL[perfil] || perfil)}<br><strong>Tela:</strong> ${escapeHtml(AJUDA_TELAS[tela] || tela)}`)
      + `<p style="margin:0 0 12px;border-left:4px solid #0ea5e9;background:#f0f9ff;padding:10px 12px;white-space:pre-wrap">${escapeHtml(texto)}</p>`
      + pq('Responda pela tela Ajuda do Bora Lá.'));
    tentarEnviarEmailAutomatico(setor, `Bora Lá - dúvida de ${AJUDA_PERFIL_LABEL[perfil] || perfil}${unidade ? ' - ' + unidade : ''}`,
      `${saudacaoEmailBrasilia()}\n\nUma dúvida foi enviada pela Ajuda do Bora Lá.\n\nDe: ${quem}${unidade ? ' (' + unidade + ')' : ''}\nPerfil: ${AJUDA_PERFIL_LABEL[perfil] || perfil}\nTela: ${AJUDA_TELAS[tela] || tela}\n\n${texto}\n\nResponda pela tela Ajuda do Bora Lá.\n\nBora Lá - Excursões / Semed Nova Lima`, '', htmlDuvida).catch(() => {});
  }
  document.getElementById('ajudaFormDuvida')?.classList.add('hidden');
  toast('✅ Dúvida enviada ao setor. A resposta chegará no sino.');
}

// ---- Admin / Co_Admin: tela Ajuda ----
let ajudaAdminAba = 'faq';
let ajudaDuvidas = [];
let ajudaEditFaqId = null;
async function openAjudaAdmin() {
  await carregarAjuda(true);
  if (sb) {
    const { data } = await sb.from('ajuda_duvidas').select('*').order('created_at', { ascending: false });
    ajudaDuvidas = data || [];
  }
  renderAjudaAdmin();
}
function trocarAbaAjudaAdmin(aba) { ajudaAdminAba = aba; renderAjudaAdmin(); }
function renderAjudaAdmin() {
  const pode = ajudaPodeEditar();
  document.querySelectorAll('[data-ajuda-admin-aba]').forEach((b) => {
    const ativa = b.dataset.ajudaAdminAba === ajudaAdminAba;
    b.classList.toggle('border-emerald-600', ativa); b.classList.toggle('text-emerald-700', ativa);
    b.classList.toggle('border-transparent', !ativa); b.classList.toggle('text-slate-500', !ativa);
  });
  ['faq', 'dicas', 'duvidas'].forEach((a) => document.getElementById('ajudaAdmin-' + a)?.classList.toggle('hidden', ajudaAdminAba !== a));
  const novas = ajudaDuvidas.filter((d) => d.status === 'nova').length;
  const badge = document.getElementById('ajudaDuvidasBadge');
  if (badge) { badge.textContent = novas; badge.classList.toggle('hidden', !novas); }
  document.getElementById('btnNovaFaq')?.classList.toggle('hidden', !pode);
  if (ajudaAdminAba === 'faq') {
    const fp = document.getElementById('ajudaAdminFiltroPerfil')?.value || '';
    const ft = document.getElementById('ajudaAdminFiltroTela')?.value || '';
    const termo = (document.getElementById('ajudaAdminBusca')?.value || '').trim().toLocaleLowerCase('pt-BR');
    const selTela = document.getElementById('ajudaAdminFiltroTela');
    if (selTela && selTela.options.length <= 1) selTela.innerHTML = '<option value="">Todas</option>' + Object.entries(AJUDA_TELAS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
    const lista = (ajudaFaq || []).filter((f) => (!fp || (f.perfis || []).includes(fp)) && (!ft || f.tela === ft)
      && (!termo || `${f.pergunta} ${f.resposta}`.toLocaleLowerCase('pt-BR').includes(termo)));
    document.getElementById('ajudaAdminFaqTabela').innerHTML = lista.length ? lista.map((f) => `<tr class="hover:bg-slate-50">
      <td class="px-3 py-2 text-xs">${f.ordem ?? ''}</td>
      <td class="px-3 py-2 text-xs">${(f.perfis || []).map((p) => AJUDA_PERFIL_LABEL[p] || p).join(', ')}</td>
      <td class="px-3 py-2 text-xs">${escapeHtml(AJUDA_TELAS[f.tela] || (f.tela ? f.tela : 'Todas'))}</td>
      <td class="px-3 py-2 text-sm">${escapeHtml(f.pergunta)}<div class="text-xs text-slate-500">${escapeHtml(f.resposta)}</div></td>
      <td class="px-3 py-2 text-center">${f.ativa !== false ? '✅' : '—'}</td>
      <td class="px-3 py-2 text-right text-xs whitespace-nowrap">${pode ? `<button onclick="editarFaqAjuda('${f.id}')" class="text-emerald-700 hover:text-emerald-900">Editar</button> <button onclick="moverFaqAjuda('${f.id}',-1)" class="ml-1 text-slate-500">↑</button><button onclick="moverFaqAjuda('${f.id}',1)" class="text-slate-500">↓</button>` : ''}</td></tr>`).join('')
      : '<tr><td colspan="6" class="py-6 text-center text-sm text-slate-500">Nenhuma pergunta.</td></tr>';
  }
  if (ajudaAdminAba === 'dicas') {
    document.getElementById('ajudaAdminDicasLista').innerHTML = Object.keys(AJUDA_DICAS_PADRAO).map((k) => `<div class="rounded-lg border p-3">
      <div class="text-xs font-semibold text-slate-600">${escapeHtml((ajudaDicas[k] || AJUDA_DICAS_PADRAO[k]).titulo)}</div>
      <textarea id="dica-${k}" rows="2" class="mt-1 w-full rounded-lg border px-3 py-2 text-sm" ${pode ? '' : 'disabled'}>${escapeHtml(dicaTexto(k))}</textarea>
      ${pode ? `<div class="text-right"><button onclick="salvarDicaAjuda('${k}')" class="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white">Salvar</button></div>` : ''}</div>`).join('');
  }
  if (ajudaAdminAba === 'duvidas') {
    const porTela = {};
    ajudaDuvidas.forEach((d) => { const k = AJUDA_TELAS[d.tela] || d.tela || '-'; porTela[k] = (porTela[k] || 0) + 1; });
    document.getElementById('ajudaAdminDuvidasResumo').innerHTML = Object.keys(porTela).length
      ? 'Dúvidas por tela: ' + Object.entries(porTela).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="ml-1 rounded-full border bg-white px-2 py-0.5">${escapeHtml(k)}: <b>${n}</b></span>`).join('') : '';
    const mostrarArq = !!document.getElementById('ajudaMostrarArquivadas')?.checked;
    const lista = ajudaDuvidas.filter((d) => mostrarArq || d.status !== 'arquivada');
    document.getElementById('ajudaAdminDuvidasLista').innerHTML = lista.length ? lista.map((d) => {
      const autor = profilesById[d.autor] || allProfiles.find((p) => p.id === d.autor) || {};
      const nome = autor.full_name || autor.email || 'Usuário';
      const quando = d.created_at ? new Date(d.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
      const st = { nova: '<span class="rounded-full bg-red-100 px-2 py-0.5 text-red-700">Nova</span>', respondida: '<span class="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-700">Respondida</span>', arquivada: '<span class="rounded-full bg-slate-100 px-2 py-0.5 text-slate-500">Arquivada</span>' }[d.status] || '';
      return `<div class="rounded-lg border p-3 text-sm">
        <div class="flex flex-wrap justify-between gap-2 text-xs"><span><b>${escapeHtml(nome)}</b> · ${escapeHtml(AJUDA_PERFIL_LABEL[d.perfil] || d.perfil || '')}</span><span class="text-slate-500">${quando} · ${escapeHtml(AJUDA_TELAS[d.tela] || d.tela || '-')} ${st}</span></div>
        <p class="mt-1">${escapeHtml(d.texto)}</p>
        ${d.resposta ? `<p class="mt-1 rounded bg-emerald-50 px-2 py-1 text-xs text-emerald-900"><b>Resposta:</b> ${escapeHtml(d.resposta)}</p>` : ''}
        ${ajudaPodeEditar() && d.status === 'nova' ? `<textarea id="resp-${d.id}" rows="2" class="mt-2 w-full rounded-lg border px-3 py-2 text-xs" placeholder="Resposta (vai para o sino de quem perguntou)"></textarea>
        <div class="mt-1 flex flex-wrap gap-2 text-xs"><button onclick="responderDuvidaAjuda('${d.id}', false)" class="rounded bg-emerald-600 px-2 py-1 text-white">Responder</button><button onclick="responderDuvidaAjuda('${d.id}', true)" class="rounded border px-2 py-1">Responder e criar pergunta no FAQ</button><button onclick="arquivarDuvidaAjuda('${d.id}')" class="rounded border px-2 py-1 text-slate-500">Arquivar</button></div>` : ''}
      </div>`;
    }).join('') : '<p class="rounded-lg bg-slate-50 p-4 text-center text-sm text-slate-500">Nenhuma dúvida recebida.</p>';
  }
}

function editarFaqAjuda(id) {
  ajudaEditFaqId = id || null;
  const f = id ? (ajudaFaq || []).find((x) => x.id === id) : null;
  const sel = document.getElementById('faqTela');
  if (sel) sel.innerHTML = '<option value="">Todas as telas</option>' + Object.entries(AJUDA_TELAS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  ['escola', 'pedagogia', 'cooperativa', 'financeiro'].forEach((p) => { const c = document.getElementById('faqPerfil-' + p); if (c) c.checked = f ? (f.perfis || []).includes(p) : false; });
  document.getElementById('faqTela').value = f?.tela || '';
  document.getElementById('faqPergunta').value = f?.pergunta || '';
  document.getElementById('faqResposta').value = f?.resposta || '';
  document.getElementById('faqOndeClicar').value = f?.onde_clicar || '';
  document.getElementById('faqVideo').value = f?.video_url || '';
  document.getElementById('faqAtiva').checked = f ? f.ativa !== false : true;
  document.getElementById('faqModalTitulo').textContent = f ? 'Editar pergunta' : 'Nova pergunta';
  document.getElementById('faqModal').classList.remove('hidden');
}
function fecharFaqAjuda() { document.getElementById('faqModal')?.classList.add('hidden'); ajudaEditFaqId = null; }
async function salvarFaqAjuda(base = null) {
  if (!ajudaPodeEditar()) return false;
  const reg = base || {
    perfis: ['escola', 'pedagogia', 'cooperativa', 'financeiro'].filter((p) => document.getElementById('faqPerfil-' + p)?.checked),
    tela: document.getElementById('faqTela').value || null,
    pergunta: document.getElementById('faqPergunta').value.trim(),
    resposta: document.getElementById('faqResposta').value.trim(),
    onde_clicar: document.getElementById('faqOndeClicar').value.trim() || null,
    video_url: document.getElementById('faqVideo').value.trim() || null,
    ativa: document.getElementById('faqAtiva').checked,
  };
  if (!reg.perfis.length || !reg.pergunta || !reg.resposta) { toast('⚠️ Informe perfil, pergunta e resposta.', true); return false; }
  const atual = !base && ajudaEditFaqId ? (ajudaFaq || []).find((x) => x.id === ajudaEditFaqId) : null;
  if (!atual) reg.ordem = Math.max(0, ...(ajudaFaq || []).map((x) => x.ordem || 0)) + 1;
  if (sb) {
    const q = atual ? sb.from('ajuda_faq').update({ ...reg, updated_at: new Date().toISOString() }).eq('id', atual.id) : sb.from('ajuda_faq').insert([reg]);
    const { error } = await q;
    if (error) { toast('❌ ' + error.message, true); return false; }
  } else if (atual) Object.assign(atual, reg); else ajudaFaq.push({ id: 'faq' + Date.now(), ...reg });
  if (!base) fecharFaqAjuda();
  await carregarAjuda(true); renderAjudaAdmin(); toast('✅ Pergunta salva.');
  return true;
}
async function moverFaqAjuda(id, dir) {
  const lista = (ajudaFaq || []).slice().sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
  const i = lista.findIndex((x) => x.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= lista.length) return;
  const a = lista[i], b = lista[j];
  const oa = a.ordem || i + 1, ob = b.ordem || j + 1;
  if (sb) {
    const r1 = await sb.from('ajuda_faq').update({ ordem: ob }).eq('id', a.id);
    const r2 = await sb.from('ajuda_faq').update({ ordem: oa === ob ? ob + dir : oa }).eq('id', b.id);
    if (r1.error || r2.error) { toast('❌ ' + (r1.error || r2.error).message, true); return; }
  } else { a.ordem = ob; b.ordem = oa; }
  await carregarAjuda(true); renderAjudaAdmin();
}
async function salvarDicaAjuda(chave) {
  const texto = (document.getElementById('dica-' + chave)?.value || '').trim();
  if (!texto) { toast('⚠️ Informe o texto da dica.', true); return; }
  const titulo = (ajudaDicas[chave] || AJUDA_DICAS_PADRAO[chave]).titulo;
  if (sb) {
    const { error } = await sb.from('ajuda_dicas').upsert({ chave, titulo, texto, updated_at: new Date().toISOString() });
    if (error) { toast('❌ ' + error.message, true); return; }
  }
  ajudaDicas[chave] = { titulo, texto };
  toast('✅ Dica salva.');
}
async function responderDuvidaAjuda(id, criarFaq) {
  const d = ajudaDuvidas.find((x) => x.id === id); if (!d) return;
  const resposta = (document.getElementById('resp-' + id)?.value || '').trim();
  if (!resposta) { toast('⚠️ Escreva a resposta.', true); return; }
  if (sb) {
    const { error } = await sb.from('ajuda_duvidas').update({ status: 'respondida', resposta, respondida_por: currentUser.id, respondida_em: new Date().toISOString() }).eq('id', id);
    if (error) { toast('❌ ' + error.message, true); return; }
    if (d.autor) notificarGrupo('usuario', null, 'Resposta à sua dúvida', `Sua dúvida: "${d.texto}". Resposta: ${resposta}`, d.autor).catch(() => {});
  }
  if (criarFaq) {
    const perfil = ['escola', 'pedagogia', 'cooperativa'].includes(d.perfil) ? d.perfil : 'escola';
    await salvarFaqAjuda({ perfis: [perfil], tela: d.tela || null, pergunta: d.texto, resposta, onde_clicar: null, video_url: null, ativa: true });
  }
  await openAjudaAdmin(); toast('✅ Resposta enviada.');
}
async function arquivarDuvidaAjuda(id) {
  if (sb) { const { error } = await sb.from('ajuda_duvidas').update({ status: 'arquivada' }).eq('id', id); if (error) { toast('❌ ' + error.message, true); return; } }
  await openAjudaAdmin();
}

// ---- Listagem: pedido de correção ao Admin (Escola) e tratamento (Admin) ----
async function pedirCorrecaoListagem(did) {
  const id = listagemVeiculoTargetId;
  const trip = agenda.find((a) => a.id === id);
  if (!trip) return;
  const resp = await confirmarRespostaCoop({ titulo: `Pedir correção — veículo ${lvPlaca(did)}`, info: 'O Admin recebe o pedido e, se aceitar, libera a listagem deste veículo para você corrigir e reenviar dentro do prazo.', tom: 'amber', botao: 'Enviar pedido', pedirMotivo: true, rotuloMotivo: 'O que precisa ser corrigido? *', placeholderMotivo: 'Ex.: incluir 1 aluno; documento da Ana está errado' });
  if (!resp) return;
  if (sb) {
    const { error } = await sb.rpc('school_request_listagem_correction', { p_excursion_id: id, p_driver_id: did, p_motivo: resp.motivo });
    if (error) { toast('❌ ' + error.message, true); return; }
  } else {
    const mapa = lvGarantir(trip);
    mapa[did] = { ...mapa[did], correcao_pedida_em: new Date().toISOString(), correcao_motivo: resp.motivo, correcao_por: currentUser.id };
    trip.listagem_veiculos = mapa; saveDemoData();
  }
  await loadAgenda();
  await openListagemVeiculoModal(id);
  toast('✅ Pedido enviado ao Admin.');
}
// Admin: libera (devolve) a listagem do veículo para a escola corrigir, com o pedido como motivo.
async function liberarCorrecaoListagem(id, did) {
  const trip = agenda.find((a) => a.id === id);
  if (!trip || !ehAgendaAdmin()) return;
  const e = lvMapa(trip)[did] || {};
  if (lvAtf(trip, did) === 'aceita' && !window.confirm(`A ATF do veículo ${lvPlaca(did)} já foi emitida. Liberar mesmo assim? A ATF deste veículo precisará ser emitida de novo.`)) return;
  const motivo = e.correcao_motivo || 'Correção solicitada pela unidade.';
  const agora = new Date().toISOString();
  const mapa = lvGarantir(trip);
  mapa[did] = { ...mapa[did], status: 'rejeitada', motivo, parecer_em: agora, parecer_por: currentUser.id, coop_enviado_em: null, atf: null, atf_em: null, correcao_pedida_em: null, correcao_motivo: null, correcao_por: null };
  const comentario = (trip.driver_ids || []).filter((d) => mapa[d]?.status === 'rejeitada').map((d) => `${lvPlaca(d)}: ${mapa[d].motivo || '-'}`).join(' | ');
  const patch = { listagem_veiculos: mapa, listagem_status: 'rejeitada', listagem_parecer_por: currentUser.id, listagem_parecer_em: agora, listagem_parecer_comentario: comentario };
  if (trip.atf_status === 'emitida') patch.atf_status = 'aguardando';
  if (!await updateExcursion(id, patch)) return;
  await logDocHistory(id, 'rejeitado', null, null, `Veículo ${lvPlaca(did)} liberado para correção: ${motivo}`, 'listagem');
  notifyRequester(trip, 'Listagem liberada para correção', `A listagem do veículo ${lvPlaca(did)} da viagem para ${trip.destination || '-'} foi liberada para correção. Corrija e reenvie dentro do prazo.`).catch(() => {});
  await loadAgenda(); await loadNotifications(); renderPendencias();
  toast(`✅ Listagem do veículo ${lvPlaca(did)} liberada para correção.`);
}
async function recusarPedidoCorrecaoListagem(id, did) {
  const trip = agenda.find((a) => a.id === id);
  if (!trip || !ehAgendaAdmin()) return;
  const resp = await confirmarRespostaCoop({ titulo: `Recusar pedido — veículo ${lvPlaca(did)}`, tom: 'red', botao: 'Recusar pedido', pedirMotivo: true });
  if (!resp) return;
  const mapa = lvGarantir(trip);
  mapa[did] = { ...mapa[did], correcao_pedida_em: null, correcao_motivo: null, correcao_por: null, correcao_recusada_em: new Date().toISOString(), correcao_recusa_motivo: resp.motivo };
  if (!await updateExcursion(id, { listagem_veiculos: mapa })) return;
  notifyRequester(trip, 'Pedido de correção da listagem recusado', `O pedido de correção da listagem do veículo ${lvPlaca(did)} (viagem para ${trip.destination || '-'}) foi recusado: ${resp.motivo}`).catch(() => {});
  await loadAgenda(); renderPendencias();
  toast('ℹ️ Pedido recusado. A unidade foi avisada.');
}

// ============ TOAST ============
function toast(msg, isError = false) {
  const t = document.getElementById('toast');
  const m = document.getElementById('toastMsg');
  m.textContent = msg;
  m.className = 'text-sm font-medium ' + (isError ? 'text-red-600' : 'text-slate-800');
  t.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => t.classList.add('hidden'), 3000);
}

// ============ SERVICE WORKER (PWA) ============
// O Service Worker do app inteiro (sw.js) continua desativado: o cache dele fazia
// alguns navegadores mostrarem versões antigas do app mesmo depois de corrigidas, sem
// nenhum aviso disso acontecendo. Este bloco remove automaticamente, de qualquer
// aparelho que abrir o site, qualquer Service Worker/cache de visitas antigas — exceto
// o Service Worker novo e propositalmente "sem cache de HTML/JS" do app instalável do
// Motorista (sw-motorista.js, registrado só por motorista.html - ver função
// maybeRegisterMotoristaPwa acima), que não tem esse problema.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => {
    regs.forEach((reg) => {
      const scriptUrl = (reg.active && reg.active.scriptURL) || (reg.installing && reg.installing.scriptURL) || (reg.waiting && reg.waiting.scriptURL) || '';
      if (!scriptUrl.includes('sw-motorista.js')) reg.unregister();
    });
  });
}
if (window.caches && caches.keys) {
  caches.keys().then((keys) => keys.forEach((k) => { if (k !== 'bora-la-motorista-v1') caches.delete(k); }));
}

// ============ LGPD (aviso de privacidade, ciência, prazos e titulares) ============
function lgpdConfig() {
  const m = appSettingsMapa || {};
  return {
    nome: m.lgpd_encarregado_nome || 'Setor de Transporte/Excursão - SEMED Nova Lima',
    email: m.lgpd_encarregado_email || 'excursao.semed@pnl.mg.gov.br',
    telefone: m.lgpd_encarregado_telefone || '',
    prazo: m.lgpd_prazo_dias == null || m.lgpd_prazo_dias === '' ? 180 : Number(m.lgpd_prazo_dias),
    versao: Number(m.lgpd_aviso_versao) || 1,
    vigencia: m.lgpd_aviso_vigente_desde || '',
  };
}
function lgpdPrazoTexto(dias = lgpdConfig().prazo) {
  const d = Number(dias) || 0;
  if (d <= 0) return 'ao fim do uso';
  if (d % 365 === 0) return d === 365 ? '1 ano' : `${d / 365} anos`;
  if (d % 30 === 0) return d === 30 ? '1 mês' : `${d / 30} meses`;
  return `${d} dias`;
}
function aplicarTextosLgpd() {
  const t = lgpdPrazoTexto();
  document.querySelectorAll('[data-lgpd-prazo]').forEach((el) => { el.textContent = t; });
}
async function idsDePerfisAtivos(role) {
  if (!sb) return [];
  if (['admin', 'operacional'].includes(currentUser?.role)) {
    const { data } = await sb.from('profiles').select('id').eq('role', role).eq('active', true);
    return data || [];
  }
  const { data, error } = await sb.rpc('perfis_nomes');
  if (!error && Array.isArray(data)) return data.filter((p) => p.role === role && p.active !== false);
  const { data: d2 } = await sb.from('profiles').select('id').eq('role', role).eq('active', true);
  return d2 || [];
}

// Ciência no primeiro acesso (e a cada nova versão do aviso). Fora do modo treino e do app do motorista.
function verificarCienciaPrivacidade() {
  if (!sb || !currentUser || currentUser.role === 'motorista' || emModoTreino()) return;
  if ((currentUser.privacidadeVersao || 0) >= lgpdConfig().versao) return;
  const chk = document.getElementById('cienciaLgpdCheck');
  if (chk) chk.checked = false;
  const btn = document.getElementById('btnCienciaLgpd');
  if (btn) btn.disabled = true;
  document.getElementById('modalCienciaLgpd')?.classList.remove('hidden');
}
async function confirmarCienciaLgpd() {
  if (!document.getElementById('cienciaLgpdCheck')?.checked) return;
  const btn = document.getElementById('btnCienciaLgpd');
  if (btn) btn.disabled = true;
  const { data, error } = await sb.rpc('registrar_ciencia_privacidade');
  if (error && !/registrar_ciencia_privacidade|function/i.test(error.message || '')) {
    if (btn) btn.disabled = false;
    toast('❌ Não foi possível registrar a ciência: ' + error.message, true);
    return;
  }
  currentUser.privacidadeVersao = Number(data?.versao) || lgpdConfig().versao;
  currentUser.privacidadeEm = data?.em || new Date().toISOString();
  document.getElementById('modalCienciaLgpd')?.classList.add('hidden');
}

// ----- Tela Privacidade (LGPD), só Admin -----
const lgpdDataHora = (v) => (v ? new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '-');
async function openPrivacidadeScreen() {
  const c = lgpdConfig();
  document.getElementById('lgpdEncNome').value = c.nome;
  document.getElementById('lgpdEncEmail').value = c.email;
  document.getElementById('lgpdEncTelefone').value = c.telefone;
  const sel = document.getElementById('lgpdPrazo');
  sel.value = String(c.prazo);
  if (sel.value !== String(c.prazo)) { sel.add(new Option(`${c.prazo} dias após a viagem`, String(c.prazo))); sel.value = String(c.prazo); }
  document.getElementById('lgpdVersao').textContent = c.versao;
  document.getElementById('lgpdVigencia').textContent = c.vigencia || '-';
  if (!sb) {
    document.getElementById('lgpdPrevia').textContent = 'Modo demonstração: as exclusões só rodam com o Supabase.';
    carregarPedidosLgpd();
    return;
  }
  await Promise.all([carregarPreviaLgpd(), carregarExpurgosLgpd(), carregarCienciaLgpd(), carregarPedidosLgpd()]);
}
async function carregarPreviaLgpd() {
  const box = document.getElementById('lgpdPrevia');
  const { data, error } = await sb.rpc('lgpd_previa');
  if (error) { box.textContent = 'Rode a migration 061 no Supabase para ativar as exclusões.'; return; }
  if (data?.desligado) { box.textContent = 'Exclusão automática desligada.'; return; }
  box.textContent = `Próxima execução: ${data.viagens} viagem(ns) · ${data.passageiros} passageiro(s) · ${data.pcd} PCD · ${data.arquivos} arquivo(s).`
    + (data.lixeira_pendente ? ` ${data.lixeira_pendente} arquivo(s) aguardando a lixeira do Drive.` : '');
}
async function carregarExpurgosLgpd() {
  const tb = document.getElementById('lgpdExpurgosTable');
  const { data, error } = await sb.from('lgpd_expurgos').select('*').order('executado_em', { ascending: false }).limit(15);
  if (error) { tb.innerHTML = '<tr><td colspan="3" class="px-2 py-3 text-xs text-slate-400">Sem histórico (migration 061 pendente).</td></tr>'; return; }
  tb.innerHTML = (data || []).length
    ? data.map((r) => `<tr><td class="px-2 py-2 whitespace-nowrap">${escapeHtml(lgpdDataHora(r.executado_em))}</td><td class="px-2 py-2">${escapeHtml(`${r.viagens} viagem(ns) · ${r.passageiros} passageiro(s) · ${r.pcd} PCD · ${r.arquivos} arquivo(s) · ${r.emails} e-mail(s) · ${r.eventos} registro(s) de segurança`)}</td><td class="px-2 py-2">${r.origem === 'manual' ? 'Admin' : 'Automática'}</td></tr>`).join('')
    : '<tr><td colspan="3" class="px-2 py-3 text-xs text-slate-400">Nenhuma exclusão ainda.</td></tr>';
}
async function carregarCienciaLgpd() {
  const tb = document.getElementById('lgpdCienciaTable');
  const resumo = document.getElementById('lgpdCienciaResumo');
  const { data, error } = await sb.from('profiles').select('full_name,email,role,active,privacidade_ciencia_versao,privacidade_ciencia_em').order('full_name');
  if (error) { tb.innerHTML = '<tr><td colspan="3" class="px-2 py-3 text-xs text-slate-400">Rode a migration 061 no Supabase.</td></tr>'; resumo.textContent = ''; return; }
  const versao = lgpdConfig().versao;
  const ativos = (data || []).filter((p) => p.active !== false && p.role !== 'motorista');
  const ok = ativos.filter((p) => (Number(p.privacidade_ciencia_versao) || 0) >= versao).length;
  resumo.textContent = `${ok} de ${ativos.length} com ciência da versão ${versao}`;
  tb.innerHTML = ativos.map((p) => {
    const dada = (Number(p.privacidade_ciencia_versao) || 0) >= versao;
    return `<tr><td class="px-2 py-2">${escapeHtml(p.full_name || p.email || '-')}</td><td class="px-2 py-2 text-xs text-slate-500">${escapeHtml(ROLE_LABELS[p.role] || p.role || '-')}</td><td class="px-2 py-2 text-xs ${dada ? 'text-emerald-700' : 'text-amber-700'}">${dada ? escapeHtml(lgpdDataHora(p.privacidade_ciencia_em)) : 'Pendente'}</td></tr>`;
  }).join('') || '<tr><td colspan="3" class="px-2 py-3 text-xs text-slate-400">Nenhum usuário.</td></tr>';
}
async function salvarConfigLgpd() {
  const nome = document.getElementById('lgpdEncNome').value.trim();
  const email = document.getElementById('lgpdEncEmail').value.trim();
  const telefone = document.getElementById('lgpdEncTelefone').value.trim();
  const prazo = String(parseInt(document.getElementById('lgpdPrazo').value, 10) || 0);
  if (!nome || !EMAIL_VALIDO_LGPD.test(email)) { toast('⚠️ Informe o nome e um e-mail válido do encarregado.', true); return; }
  const linhas = [
    { key: 'lgpd_encarregado_nome', value: nome },
    { key: 'lgpd_encarregado_email', value: email },
    { key: 'lgpd_encarregado_telefone', value: telefone },
    { key: 'lgpd_prazo_dias', value: prazo },
  ];
  if (sb) {
    const { error } = await sb.from('app_settings').upsert(linhas);
    if (error) { toast('❌ Erro ao salvar: ' + error.message, true); return; }
  }
  linhas.forEach((l) => { appSettingsMapa[l.key] = l.value; });
  aplicarTextosLgpd();
  toast('✅ Privacidade salva.');
  if (sb) carregarPreviaLgpd();
}
const EMAIL_VALIDO_LGPD = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
async function publicarNovaVersaoAviso() {
  if (!sb) return;
  if (!window.confirm('Publicar uma nova versão do Aviso de Privacidade? Todos os usuários terão de dar ciência de novo no próximo acesso.')) return;
  const { data, error } = await sb.rpc('publicar_nova_versao_aviso');
  if (error) { toast('❌ ' + error.message, true); return; }
  appSettingsMapa.lgpd_aviso_versao = String(data);
  appSettingsMapa.lgpd_aviso_vigente_desde = new Date().toLocaleDateString('pt-BR');
  currentUser.privacidadeVersao = 0;
  openPrivacidadeScreen();
  toast(`✅ Versão ${data} publicada.`);
}
async function executarExpurgoLgpd() {
  if (!sb) return;
  if (!window.confirm(`Apagar agora os nomes e documentos das viagens com mais de ${lgpdPrazoTexto()}? Não dá para desfazer.`)) return;
  const { data, error } = await sb.rpc('lgpd_expurgar', { p_origem: 'manual' });
  if (error) { toast('❌ ' + error.message, true); return; }
  toast(data?.desligado ? 'ℹ️ Exclusão automática está desligada.' : `✅ ${data.viagens} viagem(ns), ${data.passageiros} passageiro(s) e ${data.pcd} PCD tratados.`);
  await Promise.all([carregarPreviaLgpd(), carregarExpurgosLgpd()]);
}
async function copiarChaveDriveLgpd() {
  if (!sb) return;
  const { data, error } = await sb.rpc('lgpd_chave_drive');
  if (error || !data) { toast('❌ Chave indisponível. Rode a migration 061.', true); return; }
  try { await navigator.clipboard.writeText(data); toast('📋 Chave copiada. Cole em LGPD_CHAVE no Apps Script.'); }
  catch (err) { window.prompt('Copie a chave:', data); }
}

// Dados de um titular (pedido de acesso/correção).
let lgpdTitularLinhas = [];
async function buscarTitularLgpd() {
  const box = document.getElementById('lgpdTitularResultado');
  const termo = document.getElementById('lgpdTitularBusca').value.replace(/[,()*%\\"']/g, ' ').trim();
  if (termo.length < 3) { box.innerHTML = '<p class="text-xs text-amber-700">Digite ao menos 3 letras ou números.</p>'; return; }
  if (!sb) { box.innerHTML = '<p class="text-xs text-slate-500">Disponível só com o Supabase.</p>'; return; }
  box.innerHTML = '<p class="text-xs text-slate-500">Buscando…</p>';
  const like = `"%${termo}%"`;
  const [pass, pcd] = await Promise.all([
    sb.from('excursion_passengers').select('nome,tipo_documento,documento,excursions(trip_date,destination)').or(`nome.ilike.${like},documento.ilike.${like}`).limit(200),
    sb.from('excursion_pcd_students').select('nome_aluno,documento_aluno,cadeirante,nome_apoio,documento_apoio,excursions(trip_date,destination)').or(`nome_aluno.ilike.${like},documento_aluno.ilike.${like},nome_apoio.ilike.${like},documento_apoio.ilike.${like}`).limit(200),
  ]);
  if (pass.error || pcd.error) { box.innerHTML = `<p class="text-xs text-red-700">${escapeHtml((pass.error || pcd.error).message)}</p>`; return; }
  const dataV = (e) => (e?.trip_date ? new Date(e.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-');
  lgpdTitularLinhas = [
    ...(pass.data || []).map((p) => ({ Lista: 'Passageiros', Nome: p.nome, Documento: p.documento || '', Tipo: p.tipo_documento || '', Apoio: '', 'Cadeira de rodas': '', Viagem: dataV(p.excursions), Destino: p.excursions?.destination || '' })),
    ...(pcd.data || []).map((p) => ({ Lista: 'PCD', Nome: p.nome_aluno, Documento: p.documento_aluno || '', Tipo: '', Apoio: [p.nome_apoio, p.documento_apoio].filter(Boolean).join(' - '), 'Cadeira de rodas': p.cadeirante ? 'Sim' : 'Não', Viagem: dataV(p.excursions), Destino: p.excursions?.destination || '' })),
  ];
  if (!lgpdTitularLinhas.length) { box.innerHTML = '<p class="text-xs text-slate-500">Nada encontrado nas listagens guardadas.</p>'; return; }
  box.innerHTML = `<div class="max-h-64 overflow-y-auto rounded-lg border"><table class="w-full text-left text-xs"><thead class="sticky top-0 bg-slate-50"><tr><th class="px-2 py-1.5">Lista</th><th class="px-2 py-1.5">Nome</th><th class="px-2 py-1.5">Documento</th><th class="px-2 py-1.5">Viagem</th></tr></thead><tbody class="divide-y">${lgpdTitularLinhas.map((l) => `<tr><td class="px-2 py-1.5">${escapeHtml(l.Lista)}</td><td class="px-2 py-1.5">${escapeHtml(l.Nome)}</td><td class="px-2 py-1.5">${escapeHtml(l.Documento || '-')}</td><td class="px-2 py-1.5">${escapeHtml(`${l.Viagem} · ${l.Destino}`)}</td></tr>`).join('')}</tbody></table></div>
    <div class="mt-2 flex items-center justify-between text-xs text-slate-500"><span>${lgpdTitularLinhas.length} registro(s)</span><button type="button" onclick="exportarTitularLgpd()" class="px-3 py-1.5 border rounded-lg font-semibold text-slate-700">Exportar CSV</button></div>`;
}
function exportarTitularLgpd() {
  if (!lgpdTitularLinhas.length) return;
  const cols = Object.keys(lgpdTitularLinhas[0]);
  const cel = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
  const csv = '\ufeff' + [cols.map(cel).join(';'), ...lgpdTitularLinhas.map((l) => cols.map((c) => cel(l[c])).join(';'))].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `bora-la-dados-titular-${Date.now()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ----- Menu do usuário (nome no topo) -----
function alternarMenuUsuario(ev) {
  ev?.stopPropagation();
  const m = document.getElementById('menuUsuario');
  if (!m) return;
  const abrir = m.classList.contains('hidden');
  m.classList.toggle('hidden', !abrir);
  document.getElementById('btnMenuUsuario')?.setAttribute('aria-expanded', abrir ? 'true' : 'false');
}
function fecharMenuUsuario() {
  document.getElementById('menuUsuario')?.classList.add('hidden');
  document.getElementById('btnMenuUsuario')?.setAttribute('aria-expanded', 'false');
}
document.addEventListener('click', (ev) => { if (!ev.target.closest?.('#menuUsuario, #btnMenuUsuario')) fecharMenuUsuario(); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') fecharMenuUsuario(); });

// ----- Meus dados (direitos do titular) -----
let lgpdPedidosDemo = [];
let meusPedidosLgpd = [];
let tipoPedidoLgpd = 'outro';
const LGPD_STATUS = {
  aberto: ['Aberto', 'bg-amber-100 text-amber-800'],
  em_analise: ['Em análise', 'bg-indigo-100 text-indigo-800'],
  concluido: ['Concluído', 'bg-emerald-100 text-emerald-800'],
  recusado: ['Recusado', 'bg-red-100 text-red-800'],
};
function rotuloPedidoLgpd(p) {
  if (p.tipo === 'correcao') return `Corrigir ${String(p.assunto || 'dado').toLowerCase()}`;
  if (p.tipo === 'exclusao') return 'Excluir ou anonimizar a conta';
  return p.assunto || 'Outro pedido';
}
function prazoPedidoLgpd(p) {
  const dias = 15 - Math.floor((Date.now() - new Date(p.criado_em).getTime()) / 86400000);
  return dias < 0 ? 'Vencido' : dias === 0 ? 'Hoje' : `${dias} dia(s)`;
}
function meuPerfilLgpd() {
  const p = profilesById[currentUser?.id] || {};
  const nome = p.full_name || currentUser?.user_metadata?.full_name || currentUser?.full_name || (currentUser?.email || '').split('@')[0];
  let vinculo = '';
  if (currentUser?.schoolId) vinculo = schoolName(currentUser.schoolId);
  else if (currentUser?.cooperativaId) vinculo = cooperativaById(currentUser.cooperativaId)?.name || '';
  const versao = sb ? (currentUser?.privacidadeVersao || 0) : 1;
  const em = sb ? currentUser?.privacidadeEm : new Date().toISOString();
  return {
    Nome: nome || '-',
    'E-mail': p.email || currentUser?.email || '-',
    Telefone: p.phone || '-',
    Perfil: [ROLE_LABELS[currentUser?.role] || currentUser?.role, vinculo].filter((x) => x && x !== '—').join(' · ') || '-',
    'Ciência do aviso': versao && em ? `${new Date(em).toLocaleDateString('pt-BR')}, versão ${versao}` : 'Pendente',
  };
}
async function openMeusDadosScreen() {
  const dados = meuPerfilLgpd();
  document.getElementById('mdCampos').innerHTML = Object.entries(dados)
    .map(([k, v]) => `<div class="flex justify-between gap-4 py-2.5"><span class="text-slate-500">${escapeHtml(k)}</span><span class="text-right font-medium text-slate-800">${escapeHtml(v)}</span></div>`).join('');
  await carregarMeusPedidosLgpd();
}
async function carregarMeusPedidosLgpd() {
  const tb = document.getElementById('mdPedidosTable');
  if (sb) {
    const { data, error } = await sb.from('lgpd_pedidos').select('*').eq('user_id', currentUser.id).order('criado_em', { ascending: false });
    if (error) { tb.innerHTML = '<tr><td colspan="3" class="px-2 py-3 text-xs text-slate-400">Indisponível (migration 062 pendente).</td></tr>'; meusPedidosLgpd = []; return; }
    meusPedidosLgpd = data || [];
  } else {
    meusPedidosLgpd = lgpdPedidosDemo.filter((p) => p.user_id === currentUser?.id);
  }
  tb.innerHTML = meusPedidosLgpd.length ? meusPedidosLgpd.map((p) => {
    const [rot, cor] = LGPD_STATUS[p.status] || LGPD_STATUS.aberto;
    const extra = p.resposta
      ? `<div class="mt-1 text-xs text-slate-500 whitespace-normal">"${escapeHtml(p.resposta)}" — Admin</div>`
      : (['aberto', 'em_analise'].includes(p.status) ? `<div class="mt-1 text-xs text-slate-500 whitespace-normal">Resposta em até 15 dias</div>` : '');
    return `<tr><td class="px-2 py-2 whitespace-nowrap align-top">${escapeHtml(new Date(p.criado_em).toLocaleDateString('pt-BR'))}</td><td class="px-2 py-2 align-top">${escapeHtml(rotuloPedidoLgpd(p))}</td><td class="px-2 py-2 align-top whitespace-normal min-w-[160px]"><span class="inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${cor}">${rot}</span>${extra}</td></tr>`;
  }).join('') : '<tr><td colspan="3" class="px-2 py-3 text-xs text-slate-400">Você ainda não fez pedidos.</td></tr>';
}
function abrirPedidoLgpd(tipo) {
  tipoPedidoLgpd = tipo;
  const titulos = { correcao: 'Corrigir um dado', outro: 'Outro pedido sobre meus dados', exclusao: 'Excluir ou anonimizar minha conta' };
  document.getElementById('pedidoLgpdTitulo').textContent = titulos[tipo];
  document.getElementById('pedidoLgpdCorrecao').classList.toggle('hidden', tipo !== 'correcao');
  document.getElementById('pedidoLgpdOutro').classList.toggle('hidden', tipo !== 'outro');
  document.getElementById('pedidoLgpdExclusao').classList.toggle('hidden', tipo !== 'exclusao');
  document.getElementById('pedidoLgpdDescRotulo').textContent = tipo === 'outro' ? 'Descreva o pedido' : tipo === 'exclusao' ? 'Motivo (opcional)' : 'Observação (opcional)';
  ['pedidoLgpdValor', 'pedidoLgpdDescricao', 'pedidoLgpdConfirma'].forEach((id) => { document.getElementById(id).value = ''; });
  const btn = document.getElementById('btnEnviarPedidoLgpd');
  btn.className = `px-4 py-2 rounded-lg text-white text-sm font-semibold ${tipo === 'exclusao' ? 'bg-red-600' : 'bg-emerald-600'}`;
  btn.textContent = tipo === 'exclusao' ? 'Enviar pedido de exclusão' : 'Enviar pedido';
  btn.disabled = false;
  document.getElementById('modalPedidoLgpd').classList.remove('hidden');
}
function fecharPedidoLgpd() { document.getElementById('modalPedidoLgpd').classList.add('hidden'); }
async function enviarPedidoLgpd() {
  const tipo = tipoPedidoLgpd;
  const descricao = document.getElementById('pedidoLgpdDescricao').value.trim();
  let assunto = null; let valor = null;
  if (tipo === 'correcao') {
    assunto = document.getElementById('pedidoLgpdCampo').value;
    valor = document.getElementById('pedidoLgpdValor').value.trim();
    if (!valor) { toast('⚠️ Informe o valor correto.', true); return; }
  } else if (tipo === 'outro') {
    assunto = document.getElementById('pedidoLgpdTipoOutro').value;
    if (!descricao) { toast('⚠️ Descreva o pedido.', true); return; }
  } else if (document.getElementById('pedidoLgpdConfirma').value.trim().toUpperCase() !== 'EXCLUIR') {
    toast('⚠️ Digite EXCLUIR para confirmar.', true); return;
  }
  const btn = document.getElementById('btnEnviarPedidoLgpd');
  btn.disabled = true;
  if (sb) {
    const { error } = await sb.rpc('criar_pedido_lgpd', { p_tipo: tipo, p_assunto: assunto, p_valor: valor, p_descricao: descricao || null });
    if (error) { btn.disabled = false; toast('❌ ' + error.message, true); return; }
  } else {
    if (tipo === 'exclusao' && lgpdPedidosDemo.some((p) => p.user_id === currentUser?.id && p.tipo === 'exclusao' && ['aberto', 'em_analise'].includes(p.status))) {
      btn.disabled = false; toast('❌ Já existe um pedido de exclusão em aberto.', true); return;
    }
    lgpdPedidosDemo.unshift({ id: 'demo-' + Date.now(), criado_em: new Date().toISOString(), user_id: currentUser?.id, tipo, assunto, valor, descricao, status: 'aberto', resposta: null });
  }
  fecharPedidoLgpd();
  toast('✅ Pedido enviado ao Admin. A resposta chega em até 15 dias.');
  await carregarMeusPedidosLgpd();
}
async function baixarMeusDados() {
  if (typeof XLSX === 'undefined') { toast('⚠️ Planilha indisponível no momento.', true); return; }
  const dados = meuPerfilLgpd();
  const viagens = (agenda || []).filter((a) => a.created_by ? a.created_by === currentUser?.id : (!sb && currentUser?.role === 'escola' && a.school_id === currentUser?.schoolId))
    .map((a) => ({ Data: a.trip_date ? new Date(a.trip_date + 'T00:00').toLocaleDateString('pt-BR') : '-', Destino: a.destination || '-', Cidade: a.city || '-', Situação: (typeof SITUACAO_LABELS !== 'undefined' && SITUACAO_LABELS[a.situacao]) || a.situacao || a.status || '-' }));
  let emails = [];
  if (sb) {
    const { data } = await sb.rpc('meus_emails_enviados');
    emails = (data || []).map((e) => ({ Data: new Date(e.criado_em).toLocaleString('pt-BR'), Assunto: e.assunto, Situação: e.status }));
  }
  const pedidos = meusPedidosLgpd.map((p) => ({ Data: new Date(p.criado_em).toLocaleDateString('pt-BR'), Pedido: rotuloPedidoLgpd(p), 'Valor informado': p.valor || '', Situação: (LGPD_STATUS[p.status] || [p.status])[0], Resposta: p.resposta || '' }));
  const wb = XLSX.utils.book_new();
  const aba = (linhas, vazio) => XLSX.utils.json_to_sheet(linhas.length ? linhas : [{ Informação: vazio }]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(Object.entries(dados).map(([Campo, Valor]) => ({ Campo, Valor }))), 'Cadastro');
  XLSX.utils.book_append_sheet(wb, aba(viagens, 'Nenhuma viagem pedida por você.'), 'Viagens que pedi');
  XLSX.utils.book_append_sheet(wb, aba(emails, 'Nenhum e-mail enviado por você pelo sistema.'), 'E-mails que enviei');
  XLSX.utils.book_append_sheet(wb, aba(pedidos, 'Nenhum pedido sobre dados.'), 'Meus pedidos');
  XLSX.writeFile(wb, `bora-la-meus-dados-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// ----- Pedidos dos titulares (Admin, tela Privacidade) -----
let pedidosLgpdAdmin = [];
let pedidoLgpdEmResposta = null;
function nomePerfilLgpd(id) {
  const p = (allProfiles || []).find((x) => x.id === id) || profilesById[id];
  return p ? `${p.full_name || p.email || 'Usuário'} (${ROLE_LABELS[p.role] || p.role || '-'})` : 'Usuário';
}
async function carregarPedidosLgpd() {
  const tb = document.getElementById('lgpdPedidosTable');
  const resumo = document.getElementById('lgpdPedidosResumo');
  if (!tb) return;
  if (sb) {
    const { data, error } = await sb.from('lgpd_pedidos').select('*').order('criado_em', { ascending: false }).limit(200);
    if (error) { tb.innerHTML = '<tr><td colspan="6" class="px-2 py-3 text-xs text-slate-400">Rode a migration 062 no Supabase.</td></tr>'; resumo.textContent = ''; return; }
    pedidosLgpdAdmin = data || [];
  } else {
    pedidosLgpdAdmin = lgpdPedidosDemo.slice();
  }
  const abertos = pedidosLgpdAdmin.filter((p) => ['aberto', 'em_analise'].includes(p.status));
  resumo.textContent = `${abertos.length} em aberto`;
  tb.innerHTML = pedidosLgpdAdmin.length ? pedidosLgpdAdmin.map((p) => {
    const [rot, cor] = LGPD_STATUS[p.status] || LGPD_STATUS.aberto;
    const aberto = ['aberto', 'em_analise'].includes(p.status);
    const prazo = aberto ? prazoPedidoLgpd(p) : '-';
    return `<tr><td class="px-2 py-2 whitespace-nowrap">${escapeHtml(new Date(p.criado_em).toLocaleDateString('pt-BR'))}</td><td class="px-2 py-2">${escapeHtml(nomePerfilLgpd(p.user_id))}</td><td class="px-2 py-2">${escapeHtml(rotuloPedidoLgpd(p))}${p.valor ? `<div class="text-xs text-slate-500">${escapeHtml(p.valor)}</div>` : ''}</td><td class="px-2 py-2 ${prazo === 'Vencido' ? 'font-semibold text-red-700' : ''}">${escapeHtml(prazo)}</td><td class="px-2 py-2"><span class="inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${cor}">${rot}</span></td><td class="px-2 py-2 text-right">${aberto ? `<button type="button" onclick="abrirRespostaLgpd('${escapeHtml(p.id)}')" class="px-3 py-1.5 border rounded-lg text-xs font-semibold">Responder</button>` : ''}</td></tr>`;
  }).join('') : '<tr><td colspan="6" class="px-2 py-3 text-xs text-slate-400">Nenhum pedido recebido.</td></tr>';
}
function abrirRespostaLgpd(id) {
  const p = pedidosLgpdAdmin.find((x) => x.id === id);
  if (!p) return;
  pedidoLgpdEmResposta = p;
  document.getElementById('respostaLgpdResumo').innerHTML = `<strong>${escapeHtml(nomePerfilLgpd(p.user_id))}</strong><br>${escapeHtml(rotuloPedidoLgpd(p))}${p.valor ? ` → ${escapeHtml(p.valor)}` : ''}${p.descricao ? `<div class="mt-1 text-xs text-slate-500">${escapeHtml(p.descricao)}</div>` : ''}`;
  document.getElementById('respostaLgpdStatus').value = 'concluido';
  document.getElementById('respostaLgpdTexto').value = p.resposta || '';
  const anon = document.getElementById('respostaLgpdAnonWrap');
  anon.classList.toggle('hidden', p.tipo !== 'exclusao');
  anon.classList.toggle('flex', p.tipo === 'exclusao');
  document.getElementById('respostaLgpdAnon').checked = false;
  document.getElementById('btnRespostaLgpd').disabled = false;
  document.getElementById('modalRespostaLgpd').classList.remove('hidden');
}
async function salvarRespostaLgpd() {
  const p = pedidoLgpdEmResposta;
  if (!p) return;
  const status = document.getElementById('respostaLgpdStatus').value;
  const resposta = document.getElementById('respostaLgpdTexto').value.trim();
  const anonimizar = p.tipo === 'exclusao' && document.getElementById('respostaLgpdAnon').checked;
  if (status !== 'em_analise' && !resposta) { toast('⚠️ Escreva a resposta para o usuário.', true); return; }
  if (anonimizar && !window.confirm('Anonimizar e bloquear esta conta agora? Não dá para desfazer.')) return;
  const btn = document.getElementById('btnRespostaLgpd');
  btn.disabled = true;
  const perfil = (allProfiles || []).find((x) => x.id === p.user_id) || profilesById[p.user_id];
  const email = perfil?.email || '';
  if (sb) {
    if (anonimizar) {
      const { error } = await sb.rpc('anonimizar_conta_lgpd', { p_pedido: p.id });
      if (error) { btn.disabled = false; toast('❌ ' + error.message, true); return; }
    }
    const { error } = await sb.rpc('responder_pedido_lgpd', { p_id: p.id, p_status: anonimizar ? 'concluido' : status, p_resposta: resposta || null });
    if (error) { btn.disabled = false; toast('❌ ' + error.message, true); return; }
    if (email && resposta) {
      const titulo = 'Resposta ao seu pedido sobre dados pessoais';
      const texto = `${saudacaoEmailBrasilia()}\n\nPedido: ${rotuloPedidoLgpd(p)}\n\n${resposta}\n\nVocê também pode ver a resposta no Bora Lá, em Meus dados.\n\nBora Lá - Excursões / Semed Nova Lima`;
      const html = emailPadraoHtml(titulo, `<p style="margin:0 0 8px"><strong>Pedido:</strong> ${escapeHtml(rotuloPedidoLgpd(p))}</p><p style="margin:0 0 12px;white-space:pre-wrap">${escapeHtml(resposta)}</p><p style="margin:0;font-size:12px;color:#475569">Você também pode ver a resposta no Bora Lá, em Meus dados.</p>`);
      await tentarEnviarEmailAutomatico(email, `Bora Lá - ${titulo}`, texto, '', html);
    }
    if (anonimizar) await loadAllProfiles().catch(() => {});
  } else {
    Object.assign(p, { status: anonimizar ? 'concluido' : status, resposta: resposta || p.resposta, respondido_em: new Date().toISOString() });
  }
  document.getElementById('modalRespostaLgpd').classList.add('hidden');
  toast('✅ Resposta registrada. O usuário foi avisado.');
  await carregarPedidosLgpd();
}
