// BORA LÁ - EXCURSÕES | Upload autenticado de propostas e listagens para o Google Drive
// O endpoint valida a sessão do Supabase e a autorização na excursão.
//
// COMO PUBLICAR (gratuito, na conta Google dona da pasta):
//   1. script.google.com > Novo projeto > cole este código > Salvar.
//   2. Implantar > Nova implantação > tipo "App da Web":
//        Executar como: Eu  |  Quem pode acessar: Qualquer pessoa.
//   3. Autorize o acesso ao Drive e copie a URL do App da Web (termina em /exec).
//   4. No Bora Lá (Admin > Cooperativas > URL de upload do Google Drive), cole a URL e salve.
// Os arquivos herdam o compartilhamento da pasta (por isso não há ajuste de permissão
// arquivo a arquivo).

const FOLDER_ID = '1e5DmJxI9t57pSdMMMIYtgQLh4Wg4GJrl';
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // listagem em Excel
  'image/jpeg', 'image/png', // documentação financeira (orçamentos fotografados)
];

// Dados públicos do projeto Supabase do Bora Lá (os mesmos do site). Podem ser
// substituídos pelas Propriedades do script, se preferir.
const PADRAO_ = {
  SUPABASE_URL: 'https://rjuzhscynuleypaewgak.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJqdXpoc2N5bnVsZXlwYWV3Z2FrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg2NTQwNDAsImV4cCI6MjEwNDIzMDA0MH0.enT2gJB4dy2xz_Z91tPY4ysoJ-GEEn2dpo_RHiy5jAs',
};

function config_(key) {
  const value = PropertiesService.getScriptProperties().getProperty(key) || PADRAO_[key];
  if (!value) throw new Error(`Configure a propriedade ${key} no Apps Script.`);
  return value;
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

// Requisição GET ao Supabase com o JWT da pessoa (usada em paralelo por authorize_).
function supabaseRequest_(path, token) {
  return {
    url: config_('SUPABASE_URL').replace(/\/$/, '') + path,
    method: 'get',
    headers: { apikey: config_('SUPABASE_ANON_KEY'), Authorization: `Bearer ${token}` },
    muteHttpExceptions: true,
  };
}

function parseResposta_(response) {
  const code = response.getResponseCode();
  if (code < 200 || code >= 300) throw new Error('Sessão inválida ou sem permissão para esta excursão.');
  return JSON.parse(response.getContentText() || '{}');
}

// Id do usuário lido do próprio token (só para montar a consulta do perfil; a validade
// do token é confirmada em seguida pelo /auth/v1/user, na mesma rodada).
function userIdDoToken_(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Utilities.newBlob(Utilities.base64Decode(payload)).getDataAsString()).sub || '';
  } catch (err) { return ''; }
}

// Assinatura real (primeiros bytes) de cada formato aceito: o tipo informado pelo
// navegador não basta, o conteúdo precisa confirmar.
const ASSINATURAS_ = {
  'application/pdf': ['25504446'],
  'application/msword': ['d0cf11e0'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['504b0304'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['504b0304'],
  'image/jpeg': ['ffd8ff'],
  'image/png': ['89504e47'],
};
const EXTENSOES_ = {
  'application/pdf': ['pdf'], 'application/msword': ['doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
  'image/jpeg': ['jpg', 'jpeg'], 'image/png': ['png'],
};
function hexInicio_(bytes) {
  let h = '';
  for (let i = 0; i < Math.min(8, bytes.length); i++) h += ((bytes[i] + 256) % 256).toString(16).padStart(2, '0');
  return h;
}
function conferirConteudo_(mimeType, bytes) {
  const hex = hexInicio_(bytes);
  if (!(ASSINATURAS_[mimeType] || []).some((sig) => hex.indexOf(sig) === 0)) throw new Error('O conteúdo do arquivo não corresponde ao formato informado.');
}
// Nome seguro: sem caracteres de controle/caminho, até 150 caracteres e com extensão coerente com o tipo.
function nomeSeguro_(filename, mimeType) {
  let nome = String(filename || 'documento').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 150) || 'documento';
  const ext = (nome.split('.').pop() || '').toLowerCase();
  if (!(EXTENSOES_[mimeType] || []).includes(ext)) throw new Error('A extensão do arquivo não corresponde ao formato.');
  return nome;
}

function authorize_(accessToken, excursionId) {
  if (!accessToken || !excursionId) throw new Error('Sessão ou excursão não informada.');
  const sub = userIdDoToken_(accessToken);
  if (!sub) throw new Error('Sessão inválida.');
  // As 3 conferências (sessão, acesso à excursão e perfil) agora vão juntas, em paralelo
  // (antes eram 3 chamadas em sequência). A regra de permissão é a mesma.
  const [userResp, excResp, profResp] = UrlFetchApp.fetchAll([
    supabaseRequest_('/auth/v1/user', accessToken),
    supabaseRequest_(`/rest/v1/excursions?id=eq.${encodeURIComponent(excursionId)}&select=id`, accessToken),
    supabaseRequest_(`/rest/v1/profiles?id=eq.${encodeURIComponent(sub)}&select=role`, accessToken),
  ]);
  const user = parseResposta_(userResp);
  if (!user || !user.id || user.id !== sub) throw new Error('Sessão inválida.');

  // A consulta usa o JWT da pessoa. O RLS só retorna uma excursão que ela pode acessar.
  const rows = parseResposta_(excResp);
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error('Sem permissão para enviar documento desta excursão.');

  const profiles = parseResposta_(profResp);
  const role = Array.isArray(profiles) ? profiles[0]?.role : null;
  if (!['escola', 'admin', 'operacional', 'pedagogia'].includes(role)) throw new Error('Este perfil não pode enviar documentos.');
}

// Ids de arquivos do Drive que pertencem a esta excursão (consultados com o JWT da pessoa:
// o RLS só devolve o que ela pode ver). Só esses podem ir para a lixeira.
function arquivosDaExcursao_(accessToken, excursionId) {
  const id = encodeURIComponent(excursionId);
  const [excResp, listResp, finResp] = UrlFetchApp.fetchAll([
    supabaseRequest_(`/rest/v1/excursions?id=eq.${id}&select=doc_drive_file_id,doc_drive_url`, accessToken),
    supabaseRequest_(`/rest/v1/excursion_listagem_files?excursion_id=eq.${id}&select=drive_file_id,drive_url`, accessToken),
    supabaseRequest_(`/rest/v1/finance_requests?root_excursion_id=eq.${id}&select=document_drive_url`, accessToken),
  ]);
  const ids = [];
  const deUrl = (u) => (String(u || '').match(/\/d\/([^/?#]+)/) || [])[1] || '';
  [excResp, listResp, finResp].forEach((resp) => {
    if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) return;
    (JSON.parse(resp.getContentText() || '[]') || []).forEach((r) => {
      [r.doc_drive_file_id, r.drive_file_id, deUrl(r.doc_drive_url), deUrl(r.drive_url), deUrl(r.document_drive_url)].forEach((x) => { if (x) ids.push(String(x)); });
    });
  });
  return ids;
}
function lixeiraSePermitido_(accessToken, excursionId, fileId) {
  if (!fileId) return;
  if (!arquivosDaExcursao_(accessToken, excursionId).includes(fileId)) return; // arquivo de outra excursão: não mexe
  try {
    const antigo = DriveApp.getFileById(fileId);
    if (antigo.getParents().hasNext() && antigo.getParents().next().getId() === FOLDER_ID) antigo.setTrashed(true);
  } catch (err) { /* arquivo antigo já não existe: segue */ }
}

// ENVIO DIRETO (mais rápido): o script só confere o login e abre uma sessão de upload
// no Google Drive; o navegador manda o arquivo em binário direto para o Drive (sem
// passar pelo script e sem a conversão em texto). Depois, "finalizar" só põe o
// arquivo anterior na lixeira.
function iniciarEnvio_(body) {
  const mimeType = String(body.mimeType || '');
  const size = Number(body.size || 0);
  if (!ALLOWED_MIME_TYPES.includes(mimeType)) throw new Error('Formato não permitido. Envie PDF, DOC, DOCX, XLSX, JPG ou PNG.');
  const filename = nomeSeguro_(body.filename || 'documento.pdf', mimeType);
  if (!size || size > MAX_FILE_BYTES) throw new Error('Arquivo vazio ou maior que 25 MB.');
  const origin = String(body.origin || '');
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) throw new Error('Origem inválida.');
  DriveApp.getFolderById(FOLDER_ID); // garante a permissão de Drive deste script
  const resp = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    payload: JSON.stringify({ name: filename, mimeType: mimeType, parents: [FOLDER_ID] }),
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': String(size),
      Origin: origin, // libera o envio do navegador (CORS) para este endereço
    },
    muteHttpExceptions: true,
  });
  const headers = resp.getAllHeaders();
  const uploadUrl = headers.Location || headers.location;
  if (resp.getResponseCode() !== 200 || !uploadUrl) throw new Error('Não foi possível abrir o envio no Google Drive.');
  return { ok: true, uploadUrl: uploadUrl };
}

// Confere o arquivo recém-enviado direto ao Drive (pasta, tamanho, tipo e assinatura real)
// e só então põe o arquivo anterior desta mesma excursão na lixeira.
function finalizarEnvio_(body, accessToken) {
  const anterior = String(body.replaceFileId || '');
  const novo = String(body.fileId || '');
  if (novo) {
    const arq = DriveApp.getFileById(novo);
    const naPasta = arq.getParents().hasNext() && arq.getParents().next().getId() === FOLDER_ID;
    if (!naPasta) throw new Error('Arquivo fora da pasta do Bora Lá.');
    const recente = (new Date().getTime() - arq.getDateCreated().getTime()) < 60 * 60 * 1000;
    const mime = arq.getMimeType();
    const inicio = UrlFetchApp.fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(novo)}?alt=media`, {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=0-7' }, muteHttpExceptions: true,
    }).getContent();
    try {
      if (!recente) throw new Error('Arquivo inválido.');
      if (!ALLOWED_MIME_TYPES.includes(mime)) throw new Error('Formato não permitido.');
      if (!arq.getSize() || arq.getSize() > MAX_FILE_BYTES) throw new Error('Arquivo vazio ou maior que 25 MB.');
      conferirConteudo_(mime, inicio);
    } catch (err) {
      arq.setTrashed(true); // conteúdo recusado: não fica no Drive
      throw err;
    }
  }
  if (anterior && anterior !== novo) lixeiraSePermitido_(accessToken, String(body.excursionId || ''), anterior);
  return { ok: true };
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    authorize_(String(body.accessToken || ''), String(body.excursionId || ''));
    if (body.action === 'iniciar') return json_(iniciarEnvio_(body));
    if (body.action === 'finalizar') return json_(finalizarEnvio_(body, String(body.accessToken || '')));

    const mimeType = String(body.mimeType || '');
    if (!ALLOWED_MIME_TYPES.includes(mimeType)) throw new Error('Formato não permitido. Envie PDF, DOC, DOCX, XLSX, JPG ou PNG.');
    const filename = nomeSeguro_(body.filename || 'documento.pdf', mimeType);
    const bytes = Utilities.base64Decode(String(body.fileBase64 || ''));
    if (!bytes.length || bytes.length > MAX_FILE_BYTES) throw new Error('Arquivo vazio ou maior que 25 MB.');
    conferirConteudo_(mimeType, bytes);

    const folder = DriveApp.getFolderById(FOLDER_ID);
    // Arquivo anterior: o app informa o id dele (replaceFileId) e só ele vai para a lixeira,
    // sem varrer a pasta inteira procurando pelo nome (era a parte mais lenta).
    lixeiraSePermitido_(String(body.accessToken || ''), String(body.excursionId || ''), String(body.replaceFileId || ''));

    // Sem ajuste de permissão por arquivo: o arquivo herda o compartilhamento da pasta.
    const file = folder.createFile(Utilities.newBlob(bytes, mimeType, filename));

    return json_({
      ok: true,
      fileId: file.getId(),
      url: 'https://drive.google.com/file/d/' + file.getId() + '/preview',
      viewUrl: 'https://drive.google.com/file/d/' + file.getId() + '/view',
    });
  } catch (err) {
    // Mensagem curta, sem detalhes internos.
    const msg = String(err && err.message ? err.message : err).slice(0, 200);
    return json_({ ok: false, error: msg });
  }
}

// ---------------------------------------------------------------------------------
// LGPD: lixeira automática das listagens vencidas (migration 061).
// O banco separa, toda noite, os arquivos de listagem de viagens que passaram do prazo
// de guarda. Esta rotina busca essa fila e põe os arquivos na lixeira do Drive (só os
// que estão na pasta do Bora Lá). A lixeira do Drive esvazia sozinha em 30 dias.
//
// COMO LIGAR (uma vez):
//   1. No Bora Lá: Configurações > Privacidade (LGPD) > "Copiar chave do Drive".
//   2. Aqui: Configurações do projeto (engrenagem) > Propriedades do script >
//      adicionar a propriedade LGPD_CHAVE com o valor copiado > Salvar.
//   3. Selecione a função instalarLixeiraLgpd no menu acima e clique em Executar
//      (autorize se pedir). Ela cria o gatilho diário das 4h.
function instalarLixeiraLgpd() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'lixeiraLgpdDiaria')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('lixeiraLgpdDiaria').timeBased().everyDays(1).atHour(4).create();
  lixeiraLgpdDiaria();
}

function rpcLgpd_(funcao, corpo) {
  const anon = config_('SUPABASE_ANON_KEY');
  const resp = UrlFetchApp.fetch(config_('SUPABASE_URL').replace(/\/$/, '') + '/rest/v1/rpc/' + funcao, {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: anon, Authorization: 'Bearer ' + anon },
    payload: JSON.stringify(corpo),
    muteHttpExceptions: true,
  });
  if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) {
    throw new Error('LGPD: falha em ' + funcao + ' (' + resp.getResponseCode() + ')');
  }
  return JSON.parse(resp.getContentText() || 'null');
}

function lixeiraLgpdDiaria() {
  const chave = PropertiesService.getScriptProperties().getProperty('LGPD_CHAVE');
  if (!chave) throw new Error('Configure a propriedade LGPD_CHAVE (veja as instruções acima).');
  const ids = rpcLgpd_('lgpd_drive_pendentes', { p_chave: chave }) || [];
  const feitos = [];
  ids.forEach((id) => {
    try {
      const arq = DriveApp.getFileById(String(id));
      const naPasta = arq.getParents().hasNext() && arq.getParents().next().getId() === FOLDER_ID;
      if (naPasta) arq.setTrashed(true);
      feitos.push(String(id)); // fora da pasta: não mexe, mas sai da fila
    } catch (err) {
      feitos.push(String(id)); // já não existe
    }
  });
  if (feitos.length) rpcLgpd_('lgpd_drive_confirmar', { p_chave: chave, p_ids: feitos });
}
