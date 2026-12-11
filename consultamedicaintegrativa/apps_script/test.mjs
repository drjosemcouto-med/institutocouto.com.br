// Testes locais do Code.js com mocks das APIs do Apps Script (sem tocar na agenda real)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const TZ = 'America/Sao_Paulo';
// dados obrigatórios de teste (CPF sintético com dígitos válidos)
const DADOS_T = { cpf: '52998224725', nascimento: '1990-05-10', cidade: 'São José dos Campos, SP' };
function fmt(d, tz, f) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hour12: false, minute: '2-digit', weekday: 'short' }).formatToParts(d);
  const g = (t) => parts.find((p) => p.type === t)?.value;
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[g('weekday')];
  const map = { yyyy: g('year'), MM: g('month'), dd: g('day'), HH: g('hour').padStart(2, '0'), mm: g('minute').padStart(2, '0'),
    d: String(Number(g('day'))), M: String(Number(g('month'))), u: String(wd === 0 ? 7 : wd) };
  return f.replace(/yyyy|MM|dd|HH|mm|d|M|u/g, (m) => map[m]);
}

function criaAmbiente(agendaSeed = []) {
  const eventos = agendaSeed.map((e) => ({ ...e }));
  const criados = [];
  const emails = [];
  const props = { CHAVE_INTEGRACAO: 'chave-teste-123' };
  const cal = {
    getEvents(de, ate) {
      return eventos.filter((e) => e.fim > de && e.ini < ate).map((e) => ({
        getTitle: () => e.titulo, getStartTime: () => e.ini, getEndTime: () => e.fim,
        getDescription: () => e.desc || '', getId: () => e.id, isAllDayEvent: () => !!e.diaTodo,
      }));
    },
    createEvent(titulo, ini, fim, opts) {
      const ev = { id: 'evt-' + (eventos.length + 1), titulo, ini, fim, desc: opts.description };
      eventos.push(ev); criados.push(ev);
      return { getId: () => ev.id, setColor() {} };
    },
  };
  const ctx = {
    CalendarApp: { getDefaultCalendar: () => cal, EventColor: { YELLOW: 'y' } },
    Utilities: { formatDate: fmt, getUuid: () => 'uuid-' + Math.random().toString(16).slice(2) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput(t) { return { t, setMimeType() { return this; }, getContent() { return this.t; } }; } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    MailApp: { sendEmail: (to, assunto, corpo) => emails.push({ to, assunto, corpo }) },
    console,
    Date: global.Date, // o relógio fixo dos testes precisa chegar ao script
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('./Code.js', import.meta.url), 'utf8'), ctx);
  return { ctx, eventos, criados, emails, run: (src) => vm.runInContext(src, ctx) };
}

const J = (o) => JSON.parse(o.getContent());
const agoraFixo = (iso) => iso; // usado abaixo via override de Date

// Fixa o relógio em uma data para os testes
function comRelogio(iso, fn) {
  const RealDate = Date;
  const alvo = new RealDate(iso).getTime();
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(alvo); else super(...a); }
    static now() { return alvo; }
  }
  global.Date = FakeDate;
  try { return fn(); } finally { global.Date = RealDate; }
}

const tests = [];
const t = (nome, fn) => tests.push([nome, fn]);

t('horários: quinta e sexta 14h às 21h, sábado 7h às 14h, blocos de 40 min, antecedência de 2 h', () => {
  comRelogio('2026-12-10T13:00:00-03:00', () => {
    const A = criaAmbiente();
    const r = J(A.ctx.doGet({ parameter: { acao: 'horarios' } }));
    const chaves = r.slots.map((s) => s.chave);
    // quinta 10/12 às 13h: com 2 h de antecedência, o primeiro é 15:00 -> 14:00 e 14:40 ficam fora; o bloco de 15:20 entra
    assert.equal(chaves[0], '2026-12-10 15:20');
    assert.ok(chaves.includes('2026-12-10 20:00'), 'último bloco da quinta: 20h às 20h40');
    assert.ok(!chaves.includes('2026-12-10 20:40'), 'não pode terminar depois das 21h');
    assert.ok(chaves.includes('2026-12-11 14:00'), 'sexta começa às 14h');
    assert.ok(chaves.includes('2026-12-12 07:00'), 'sábado começa às 7h');
    assert.ok(chaves.includes('2026-12-12 13:00'), 'último bloco do sábado: 13h às 13h40');
    assert.ok(!chaves.includes('2026-12-12 13:40'), 'sábado termina até as 14h');
    assert.ok(!chaves.some((c) => /^2026-12-12 (1[4-9]|2[0-3]):/.test(c)), 'sábado à tarde fora');
    assert.ok(!chaves.some((c) => c.startsWith('2026-12-13')), 'domingo fora');
    assert.ok(!chaves.some((c) => c.startsWith('2026-12-14')), 'segunda fora');
    assert.ok(!chaves.some((c) => c.startsWith('2026-12-16')), 'quarta fora');
    assert.equal(r.slots[0].rotulo, 'quinta-feira, 10/12, às 15:20');
  });
});

t('agenda: evento real bloqueia o horário; rotina da Sofia não bloqueia', () => {
  comRelogio('2026-12-10T08:00:00-03:00', () => {
    const seed = [
      { id: 'a', titulo: 'Paciente X', ini: new Date('2026-12-10T14:00:00-03:00'), fim: new Date('2026-12-10T15:00:00-03:00') },
      { id: 'b', titulo: '[ROTINA][Sofia] Espelho 17:00', ini: new Date('2026-12-10T17:00:00-03:00'), fim: new Date('2026-12-10T17:15:00-03:00') },
    ];
    const A = criaAmbiente(seed);
    const chaves = J(A.ctx.doGet({ parameter: { acao: 'horarios' } })).slots.map((s) => s.chave);
    assert.ok(!chaves.includes('2026-12-10 14:00'));
    assert.ok(!chaves.includes('2026-12-10 14:40'), 'bloco que cruza o evento sai');
    assert.ok(chaves.includes('2026-12-10 15:20'));
    assert.ok(chaves.includes('2026-12-10 16:40'), 'rotina das 17h não bloqueia');
  });
});

t('feriado de dia inteiro bloqueia o dia', () => {
  comRelogio('2026-12-10T08:00:00-03:00', () => {
    const seed = [{ id: 'f', titulo: 'Feriado', diaTodo: true, ini: new Date('2026-12-11T00:00:00-03:00'), fim: new Date('2026-12-12T00:00:00-03:00') }];
    const A = criaAmbiente(seed);
    const chaves = J(A.ctx.doGet({ parameter: { acao: 'horarios' } })).slots.map((s) => s.chave);
    assert.ok(!chaves.some((c) => c.startsWith('2026-12-11')));
  });
});

t('reserva: cria evento de pré-reserva, avisa por e-mail e some da lista de horários', () => {
  comRelogio('2026-12-10T08:00:00-03:00', () => {
    const A = criaAmbiente();
    const h = J(A.ctx.doGet({ parameter: { acao: 'horarios' } })).slots;
    const body = { acao: 'reservar', nome: 'Carla Mendes Lima', whatsapp: '(12) 99999-0000', email: 'Carla@X.com',
      slot_inicio: h[0].chave, aceite: true, ...DADOS_T, cidade: 'São José dos Campos SP', nascimento: '1985-04-10' };
    const r = J(A.ctx.doPost({ postData: { contents: JSON.stringify(body) } }));
    assert.equal(r.ok, true); assert.equal(r.slot_ok, true);
    assert.equal(A.criados.length, 1);
    assert.match(A.criados[0].titulo, /^PRÉ-RESERVA · Consulta integrativa online · Carla Mendes Lima$/);
    assert.equal((A.criados[0].fim - A.criados[0].ini) / 60000, 40);
    assert.ok(A.criados[0].desc.includes('[LP-JSON] '));
    assert.equal(A.emails.length, 1);
    const h2 = J(A.ctx.doGet({ parameter: { acao: 'horarios' } })).slots.map((s) => s.chave);
    assert.ok(!h2.includes(h[0].chave), 'o horário reservado sai da lista');
  });
});

t('reserva: horário ocupado na agenda real é recusado, sem criar evento', () => {
  comRelogio('2026-12-10T08:00:00-03:00', () => {
    const seed = [{ id: 'a', titulo: 'Paciente X', ini: new Date('2026-12-10T14:00:00-03:00'), fim: new Date('2026-12-10T14:40:00-03:00') }];
    const A = criaAmbiente(seed);
    const body = { acao: 'reservar', nome: 'Ana Lima', whatsapp: '12991112222', email: 'ana@x.com', slot_inicio: '2026-12-10 14:00', aceite: true, ...DADOS_T };
    const r = J(A.ctx.doPost({ postData: { contents: JSON.stringify(body) } }));
    assert.equal(r.ok, false);
    assert.equal(r.erro, 'indisponivel');
    assert.equal(A.criados.length, 0);
  });
});

t('reserva: validações (nome, WhatsApp, e-mail, aceite)', () => {
  comRelogio('2026-12-10T08:00:00-03:00', () => {
    const A = criaAmbiente();
    const base = { acao: 'reservar', nome: 'Ana Lima', whatsapp: '12991112222', email: 'ana@x.com', slot_inicio: '2026-12-10 15:20', aceite: true, ...DADOS_T };
    const cases = [
      [{ nome: 'Ana' }, 'nome'],
      [{ whatsapp: '1234' }, 'whatsapp'],
      [{ email: 'ana@' }, 'email'],
      [{ aceite: false }, 'aceite'],
      [{ cpf: '' }, 'cpf'],
      [{ cpf: '12345678900' }, 'cpf'],
      [{ cpf: '11111111111' }, 'cpf'],
      [{ nascimento: '' }, 'nascimento'],
      [{ nascimento: '1990-02-30' }, 'nascimento'],
      [{ nascimento: '2999-01-01' }, 'nascimento'],
      [{ cidade: 'SP' }, 'cidade'],
    ];
    for (const [over, esperado] of cases) {
      const r = J(A.ctx.doPost({ postData: { contents: JSON.stringify({ ...base, ...over }) } }));
      assert.equal(r.erro, esperado, JSON.stringify(over));
    }
    assert.equal(A.criados.length, 0);
  });
});

t('dupla reserva: segundo visitante no mesmo horário recebe "indisponivel"', () => {
  comRelogio('2026-12-10T08:00:00-03:00', () => {
    const A = criaAmbiente();
    const body = (n) => ({ postData: { contents: JSON.stringify({ acao: 'reservar', nome: n + ' Silva', whatsapp: '12991112222', email: n + '@x.com', slot_inicio: '2026-12-10 15:20', aceite: true, ...DADOS_T }) } });
    assert.equal(J(A.ctx.doPost(body('Ana'))).ok, true);
    const r2 = J(A.ctx.doPost(body('Bia')));
    assert.equal(r2.ok, false); assert.equal(r2.erro, 'indisponivel');
    assert.equal(A.criados.length, 1);
  });
});

t('integração HÓRUS: chave errada é recusada; chave certa devolve pessoas e reservas no formato do pull', () => {
  comRelogio('2026-12-10T08:00:00-03:00', () => {
    const A = criaAmbiente();
    J(A.ctx.doPost({ postData: { contents: JSON.stringify({ acao: 'reservar', nome: 'Ana Lima', whatsapp: '(12) 99111-2222', email: 'ana@x.com', slot_inicio: '2026-12-10 15:20', aceite: true, ...DADOS_T, cidade: 'SJC' }) } }));
    const ruim = J(A.ctx.doPost({ postData: { contents: JSON.stringify({ acao: 'integracao', chave: 'errada' }) } }));
    assert.equal(ruim.ok, false); assert.equal(ruim.erro, 'chave');
    const ok = J(A.ctx.doPost({ postData: { contents: JSON.stringify({ acao: 'integracao', chave: 'chave-teste-123' }) } }));
    assert.equal(ok.ok, true);
    assert.equal(ok.pessoas.length, 1); assert.equal(ok.reservas.length, 1);
    const p = ok.pessoas[0], r = ok.reservas[0];
    assert.equal(r.pessoa_id, p.id);
    assert.equal(r.slot_inicio, '2026-12-10 15:20');
    assert.equal(r.slot_rotulo, 'quinta-feira, 10/12, às 15:20');
    assert.equal(r.status, 'aguardando');
    assert.equal(p.whatsapp, '12991112222');
    assert.equal(p.cpf, DADOS_T.cpf);
    assert.equal(p.nascimento, DADOS_T.nascimento);
    assert.equal(p.cidade, 'SJC');
    assert.equal(p.consent_versao, 'consulta-online-1.0');
  });
});

t('pré-reserva no sábado à tarde (fora da janela) é recusada mesmo com chamada direta', () => {
  comRelogio('2026-12-10T08:00:00-03:00', () => {
    const A = criaAmbiente();
    const r = J(A.ctx.doPost({ postData: { contents: JSON.stringify({ acao: 'reservar', nome: 'Ana Lima', whatsapp: '12991112222', email: 'a@x.com', slot_inicio: '2026-12-12 15:00', aceite: true, ...DADOS_T }) } }));
    assert.equal(r.ok, false); assert.equal(A.criados.length, 0);
  });
});

t('pré-reserva em segunda-feira (dia fora da regra) é recusada mesmo com chamada direta', () => {
  comRelogio('2026-12-10T08:00:00-03:00', () => {
    const A = criaAmbiente();
    const r = J(A.ctx.doPost({ postData: { contents: JSON.stringify({ acao: 'reservar', nome: 'Ana Lima', whatsapp: '12991112222', email: 'a@x.com', slot_inicio: '2026-12-14 15:00', aceite: true, ...DADOS_T }) } }));
    assert.equal(r.ok, false); assert.equal(r.erro, 'indisponivel'); assert.equal(A.criados.length, 0);
  });
});

t('pré-reserva no sábado de manhã (9h) é aceita e cria evento de 40 min', () => {
  comRelogio('2026-12-10T08:00:00-03:00', () => {
    const A = criaAmbiente();
    const r = J(A.ctx.doPost({ postData: { contents: JSON.stringify({ acao: 'reservar', nome: 'Ana Lima', whatsapp: '12991112222', email: 'a@x.com', slot_inicio: '2026-12-12 09:00', aceite: true, ...DADOS_T }) } }));
    assert.equal(r.ok, true); assert.equal(A.criados.length, 1);
    assert.equal((A.criados[0].fim - A.criados[0].ini) / 60000, 40);
    assert.equal(r.slot_rotulo, 'sábado, 12/12, às 09:00');
  });
});

let falhas = 0;
for (const [nome, fn] of tests) {
  try { fn(); console.log('ok  ', nome); }
  catch (e) { falhas++; console.log('FAIL', nome, '\n    ', e.message); }
}
console.log(falhas ? `\n${falhas} falha(s)` : `\n${tests.length} testes passaram`);
process.exit(falhas ? 1 : 0);
