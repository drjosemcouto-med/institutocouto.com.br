// Consulta Médica Integrativa Online · backend próprio (Google Apps Script), conta drjosemcouto@gmail.com
// Custo zero: Apps Script + Google Agenda. Não toca no backend do Endolaser.
// Propriedades do script (Configurações do projeto > Propriedades do script):
//   CHAVE_INTEGRACAO  chave que a HÓRUS envia no pull (a mesma guardada no Vault como 'consulta_integracao_chave')
//   AVISO_EMAIL       e-mail que recebe o aviso de nova pré-reserva (opcional; padrão drjosemcouto@gmail.com)

var CFG = {
  tz: 'America/Sao_Paulo',
  duracao_min: 40,
  // janelas por dia da semana ('u' do Apps Script: 1 = segunda ... 7 = domingo); [início h, fim h]
  janelas: { 4: [14, 21], 5: [14, 21], 6: [7, 14] },   // quinta e sexta, 14h às 21h; sábado, 7h às 14h
  antecedencia_h: 2,     // não oferece horário com menos de 2 h de antecedência
  dias_janela: 14,       // procura horários nos próximos 14 dias
  marca: 'PRÉ-RESERVA · Consulta integrativa online',
  rotina: '[ROTINA]',
  servico: 'CONSULTA-ONLINE',
  valor: 'R$ 450,00',
  versao: '1.1.0'
};

var DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
var MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function ymd_(d) {
  return Utilities.formatDate(d, CFG.tz, 'yyyy-MM-dd');
}

function chave_(d) {
  return Utilities.formatDate(d, CFG.tz, 'yyyy-MM-dd HH:mm');
}

// Converte "YYYY-MM-DD HH:mm" (horário de São Paulo) em Date
function parseChave_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  return new Date(m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':00-03:00');
}

function rotulo_(d) {
  var dia = Number(Utilities.formatDate(d, CFG.tz, 'd'));
  var mes = Number(Utilities.formatDate(d, CFG.tz, 'M'));
  var wd = Number(Utilities.formatDate(d, CFG.tz, 'u')) % 7; // 0 = domingo
  return DIAS[wd] + ', ' + (dia < 10 ? '0' : '') + dia + '/' + (mes < 10 ? '0' : '') + mes +
    ', às ' + Utilities.formatDate(d, CFG.tz, 'HH:mm');
}

// Eventos que bloqueiam a agenda. Rotinas da Sofia não bloqueiam; dia inteiro (feriado, férias) bloqueia o dia.
function ocupados_(de, ate) {
  var cal = CalendarApp.getDefaultCalendar();
  return cal.getEvents(de, ate).filter(function (e) {
    return (e.getTitle() || '').indexOf(CFG.rotina) !== 0;
  }).map(function (e) {
    return { ini: e.getStartTime(), fim: e.getEndTime(), titulo: e.getTitle() };
  });
}

function conflita_(ini, fim, ocup) {
  for (var i = 0; i < ocup.length; i++) {
    if (ini < ocup[i].fim && fim > ocup[i].ini) return true;
  }
  return false;
}

// Gera os horários livres: quinta e sexta, 14:00 às 21:00; sábado, 07:00 às 14:00; blocos de 40 min, com 2 h de antecedência.
function horarios_(agora) {
  var fimJanela = new Date(agora.getTime() + CFG.dias_janela * 86400000);
  var ocup = ocupados_(agora, new Date(fimJanela.getTime() + 86400000));
  var slots = [];
  for (var dia = 0; dia <= CFG.dias_janela; dia++) {
    var base = new Date(agora.getTime() + dia * 86400000);
    var ymd = ymd_(base);
    var wd = Number(Utilities.formatDate(new Date(ymd + 'T12:00:00-03:00'), CFG.tz, 'u'));
    var janela = CFG.janelas[wd];
    if (!janela) continue;
    for (var min = janela[0] * 60; min + CFG.duracao_min <= janela[1] * 60; min += CFG.duracao_min) {
      var ini = new Date(ymd + 'T' + pad_(Math.floor(min / 60)) + ':' + pad_(min % 60) + ':00-03:00');
      var fim = new Date(ini.getTime() + CFG.duracao_min * 60000);
      if (ini.getTime() < agora.getTime() + CFG.antecedencia_h * 3600000) continue;
      if (conflita_(ini, fim, ocup)) continue;
      slots.push({ chave: chave_(ini), rotulo: rotulo_(ini) });
    }
  }
  return slots;
}

function pad_(n) { return (n < 10 ? '0' : '') + n; }

// CPF com dígitos verificadores (mesma regra do site)
function cpfOk_(valor) {
  var c = String(valor || '').replace(/\D/g, '');
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  var s = 0, i, d;
  for (i = 0; i < 9; i++) s += Number(c.charAt(i)) * (10 - i);
  d = (s * 10) % 11; if (d === 10) d = 0;
  if (d !== Number(c.charAt(9))) return false;
  s = 0;
  for (i = 0; i < 10; i++) s += Number(c.charAt(i)) * (11 - i);
  d = (s * 10) % 11; if (d === 10) d = 0;
  return d === Number(c.charAt(10));
}

// dados obrigatórios: nome, WhatsApp, e-mail, CPF, nascimento, cidade e aceite do termo
function valida_(b) {
  var nome = String(b.nome || '').trim().replace(/\s+/g, ' ');
  var zap = String(b.whatsapp || '').replace(/\D/g, '');
  var email = String(b.email || '').trim().toLowerCase();
  if (nome.split(' ').length < 2) return 'nome';
  if (!/^\d{2}9?\d{8}$/.test(zap)) return 'whatsapp';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'email';
  if (!cpfOk_(b.cpf)) return 'cpf';
  var mn = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b.nascimento || ''));
  if (!mn) return 'nascimento';
  var dn = new Date(Number(mn[1]), Number(mn[2]) - 1, Number(mn[3]));
  if (dn.getMonth() !== Number(mn[2]) - 1 || dn.getFullYear() < 1900 || dn > new Date()) return 'nascimento';
  if (String(b.cidade || '').trim().length < 3) return 'cidade';
  if (!b.aceite) return 'aceite';
  return null;
}

function reservar_(b) {
  var erro = valida_(b);
  if (erro) return { ok: false, erro: erro };
  var ini = parseChave_(b.slot_inicio);
  if (!ini) return { ok: false, erro: 'horario' };
  var fim = new Date(ini.getTime() + CFG.duracao_min * 60000);
  // o horário precisa estar entre os oferecidos agora (regra de janela, antecedência e agenda)
  var ok = horarios_(new Date()).some(function (s) { return s.chave === b.slot_inicio; });
  if (!ok) return { ok: false, slot_ok: false, erro: 'indisponivel' };

  var nome = String(b.nome).trim().replace(/\s+/g, ' ');
  var zap = String(b.whatsapp).replace(/\D/g, '');
  var cpf = String(b.cpf).replace(/\D/g, '');
  var payload = {
    id: Utilities.getUuid(),
    nome: nome,
    whatsapp: zap,
    email: String(b.email).trim().toLowerCase(),
    cpf: cpf,
    nascimento: b.nascimento,
    cidade: String(b.cidade).trim(),
    modalidade: b.modalidade === 'fastmed' ? 'FastMed Consulting' : 'Consulta integrativa online',
    slot_inicio: b.slot_inicio,
    slot_rotulo: rotulo_(ini),
    criado_em: new Date().toISOString(),
    aceite_em: new Date().toISOString(),
    status: 'aguardando',
    pix: 'pendente',
    termo: 'pendente'
  };
  var desc = [
    'Solicitação pelo site (Consulta Médica Integrativa Online).',
    'Valor: ' + CFG.valor + ' · ' + CFG.duracao_min + ' min · retorno incluído em até 45 dias.',
    'Pix: CPF 086.160.797-00 · José Manuel Couto Junior · pendente de identificação.',
    'WhatsApp: ' + zap + ' · E-mail: ' + payload.email + ' · Cidade: ' + payload.cidade,
    'CPF: ' + cpf.slice(0, 3) + '.' + cpf.slice(3, 6) + '.' + cpf.slice(6, 9) + '-' + cpf.slice(9) + ' (cliente)',
    'Nascimento: ' + payload.nascimento,
    'Termo de teleconsulta aceito pelo site.',
    '[LP-JSON] ' + JSON.stringify(payload)
  ].join('\n');

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, erro: 'ocupado' };
  try {
    // releitura dentro do lock: impede dois visitantes com o mesmo horário
    var ocup = ocupados_(ini, fim);
    if (conflita_(ini, fim, ocup)) {
      return { ok: false, slot_ok: false, erro: 'indisponivel' };
    }
    var ev = CalendarApp.getDefaultCalendar().createEvent(CFG.marca + ' · ' + nome, ini, fim, { description: desc });
    ev.setColor(CalendarApp.EventColor.YELLOW);
    try {
      MailApp.sendEmail(b.aviso_email || 'drjosemcouto@gmail.com', 'Nova pré-reserva · consulta online · ' + nome,
        'Nova pré-reserva pelo site.\n' + payload.slot_rotulo + '\n' + nome + ' · ' + zap + ' · ' + payload.email + '\nAguarda Pix e identificação.');
    } catch (x) { /* aviso não impede a reserva */ }
    return { ok: true, slot_ok: true, reserva: ev.getId(), slot_inicio: b.slot_inicio, slot_rotulo: payload.slot_rotulo };
  } finally {
    lock.releaseLock();
  }
}

// Pull da HÓRUS: devolve as pré-reservas desde a data pedida, no formato que lp_importar_landing lê.
function integracao_(b) {
  var chaveOk = PropertiesService.getScriptProperties().getProperty('CHAVE_INTEGRACAO');
  if (!chaveOk || b.chave !== chaveOk) return { ok: false, erro: 'chave' };
  var desde = b.desde ? new Date(b.desde) : new Date(Date.now() - 30 * 86400000);
  var ate = new Date(Date.now() + 120 * 86400000);
  var evs = CalendarApp.getDefaultCalendar().getEvents(desde, ate);
  var pessoas = {}, reservas = [];
  evs.forEach(function (e) {
    var t = e.getTitle() || '';
    if (t.indexOf(CFG.marca) !== 0) return;
    var m = /\[LP-JSON\] (\{.*\})/.exec(e.getDescription() || '');
    if (!m) return;
    var p; try { p = JSON.parse(m[1]); } catch (x) { return; }
    var pid = 'cons-' + p.whatsapp;
    if (!pessoas[pid]) {
      pessoas[pid] = { id: pid, tipo: 'agendamento', nome: p.nome, whatsapp: p.whatsapp, email: p.email,
        cpf: p.cpf || '', nascimento: p.nascimento, cidade: p.cidade, como_conheceu: 'site consulta online',
        consent_em: p.aceite_em, consent_versao: 'consulta-online-1.0', origem: 'consulta-online' };
    }
    reservas.push({ id: p.id, pessoa_id: pid, whatsapp: p.whatsapp, status: p.status || 'aguardando',
      slot_inicio: p.slot_inicio, slot_rotulo: p.slot_rotulo, criado_em: p.criado_em,
      pix: p.pix || 'pendente', termo: p.termo || 'pendente', termo_em: p.aceite_em,
      regiao: '', dor: '', objetivo: 'consulta online', tempo: '', tentativas: '', prazo: '',
      observacao: 'Evento no Google Agenda: ' + e.getId() });
  });
  return { ok: true, agora: new Date().toISOString(), versao: CFG.versao,
    pessoas: Object.keys(pessoas).map(function (k) { return pessoas[k]; }), reservas: reservas };
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.acao === 'horarios') return json_({ ok: true, slots: horarios_(new Date()), servico: CFG.servico, valor: CFG.valor });
  return json_({ ok: true, servico: 'consulta-online', versao: CFG.versao });
}

function doPost(e) {
  var b = {};
  try { b = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) { return json_({ ok: false, erro: 'json' }); }
  try {
    if (b.acao === 'reservar') return json_(reservar_(b));
    if (b.acao === 'integracao') return json_(integracao_(b));
    return json_({ ok: false, erro: 'acao' });
  } catch (x) {
    return json_({ ok: false, erro: 'interno' });
  }
}
