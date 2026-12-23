import { $, h, toast, clock, confirmTwice, views, micError, bindSettings, boot } from './base.js';
import { listModels, inPreview, PREVIEW_TEXT } from './gemini.js';
import { PHASES, BUYERS, LEVELS, SECRETS, CRITERIA, progress } from './engine.js';
import * as m from './meeting.js';

const { settings, saveSettings } = m;
let plan = null, meet = null, timer;

/* ---------- Preparar ---------- */
const pick = (box, map, key, label) => $(box).replaceChildren(...Object.entries(map).map(([k, v]) => h('button', { role: 'radio', 'aria-checked': String(String(settings[key]) === k), onclick: () => { saveSettings({ [key]: key === 'level' ? Number(k) : k }); plan = null; renderHome(); } }, label ? label(v) : v[0])));
async function renderHome() {
  if (meet) return;
  pick('phases', PHASES, 'phase');
  pick('buyers', BUYERS, 'buyer');
  pick('levels', LEVELS, 'level');
  $('custom').value = settings.custom;
  const o = await m.offer();
  const step = !settings.key ? ['Falta a chave do Gemini.', 'Colocar a chave', () => { show('ajustes'); $('key').focus(); }]
    : !o.what ? ['O comprador precisa saber o que você vende para fazer perguntas difíceis.', 'Contar o que eu vendo', () => { show('oferta'); $('what').focus(); }] : null;
  $('need').hidden = !step;
  if (step) $('need').replaceChildren(h('p', {}, step[0]), h('button', { className: 'primary', onclick: step[2] }, step[1]));
  $('prepare').hidden = !!step || !!plan;
  $('visit').hidden = !plan;
  if (plan) {
    const { s } = plan;
    $('visit').replaceChildren(h('div', { className: 'visit' }, h('h2', {}, s.name), h('p', { className: 'role' }, `${s.role}, ${s.company}`), h('p', { className: 'quiet' }, s.segment), h('p', {}, plan.moment ? `Vocês retomam a reunião neste ponto: ${plan.moment}` : s.briefing)),
      h('div', { className: 'row' }, h('button', { className: 'primary big', onclick: enter }, 'Entrar na reunião'), h('button', { onclick: () => { plan = null; prepare(); } }, 'Trocar comprador')));
  }
}
$('custom').oninput = (e) => saveSettings({ custom: e.target.value });
async function prepare() {
  $('prepare').disabled = true;
  $('prepare').hidden = false;
  $('visit').hidden = true;
  $('prepare').textContent = 'Chamando o comprador…';
  try { plan = await m.prepare(settings); } catch (e) { toast(e.message); }
  $('prepare').disabled = false;
  $('prepare').textContent = 'Chamar o comprador';
  await renderHome();
  if (plan) $('visit').scrollIntoView({ block: 'center' });
}
$('prepare').onclick = prepare;

/* ---------- Reunião ---------- */
const STATUS = { conectando: 'chamando…', 'no ar': 'em reunião', reconectando: 'reconectando…' };
async function enter() {
  if (meet) return;
  const mt = new m.Meeting(plan, {
    status: (s) => { $('status').textContent = STATUS[s]; },
    level: (u, b, share) => { const z = $('balance').style; z.setProperty('--share', `${Math.max(12, Math.min(88, share))}%`); z.setProperty('--u', u); z.setProperty('--b', b); $('shareText').textContent = `você ${share}%`; },
    transcript: (turns) => { const box = $('lines'); const near = box.scrollHeight - box.scrollTop - box.clientHeight < 140; box.replaceChildren(...turns.map((t) => h('p', { className: t.who }, t.text.trim()))); if (near) box.scrollTop = box.scrollHeight; },
    notice: toast,
    ended: (r) => { clearInterval(timer); meet = null; table(false); if (r) { openId = r.id; show('reunioes'); } else { toast('Reunião encerrada sem fala sua, então nada foi guardado.'); renderHome(); } },
  });
  meet = mt;
  $('lines').replaceChildren(h('p', { className: 'quiet' }, `${plan.s.name} vai atender.`));
  $('tip').hidden = true;
  $('buyerName').textContent = plan.s.name.split(' ')[0];
  $('status').textContent = 'ligando o microfone…';
  table(true);
  try {
    await mt.start();
    const t0 = Date.now();
    timer = setInterval(() => { $('clock').textContent = clock((Date.now() - t0) / 1000); }, 500);
  } catch (e) { meet = null; table(false); toast(micError(e)); renderHome(); }
}
function table(on) {
  $('home').hidden = on;
  $('live').hidden = !on;
  $('clock').textContent = '';
  $('mute').setAttribute('aria-pressed', 'false');
  $('mute').textContent = 'Silenciar';
}
$('end').onclick = () => meet?.end();
$('mute').onclick = () => { if (!meet?.mic) return; const v = !meet.mic.muted; meet.mic.muted = v; $('mute').setAttribute('aria-pressed', String(v)); $('mute').textContent = v ? 'Ligar microfone' : 'Silenciar'; };
$('hint').onclick = async () => {
  if (!meet?.rec) return;
  $('hint').disabled = true;
  try { const t = await meet.hint(); $('tip').hidden = false; $('tip').replaceChildren(h('p', {}, t.hint), h('p', { className: 'better' }, t.line)); } catch (e) { toast(e.message); }
  $('hint').disabled = false;
};

/* ---------- Reuniões e avaliação ---------- */
let openId = null, limit = 20;
const stop = { 'avançou': 'Avançou', 'em aberto': 'Ficou em aberto', perdeu: 'Perdeu' };
const notes = (n) => h('span', { className: 'notes', role: 'img', 'aria-label': n ? `nota ${n} de 5` : 'não avaliado' }, [1, 2, 3, 4, 5].map((i) => h('i', { className: i <= n ? 'on' : '' })));
const again = (p, moment) => { plan = { ...p, moment }; show('reuniao'); };

function detail(s) {
  const r = s.review, { plan: p } = s;
  if (!r) return [];
  return [
    h('p', { className: 'lead' }, r.outcomeWhy),
    h('p', {}, h('strong', {}, 'Próximo treino: '), r.focus),
    h('div', { className: 'scores' }, Object.entries(CRITERIA).map(([k, l]) => { const x = r.scores.find((y) => y.key === k); return h('div', {}, h('strong', {}, l), notes(x?.score || 0), h('p', {}, x?.score ? x.why : 'Não apareceu nesta reunião.')); })),
    r.moments.length > 0 && h('h3', {}, 'Momentos para refazer'),
    r.moments.map((x) => h('div', { className: 'moment' }, h('h3', {}, x.title), h('p', { className: 'buyer' }, x.buyer), h('p', { className: 'user' }, x.said), h('p', {}, x.problem), h('p', { className: 'better' }, x.better),
      h('div', { className: 'row' }, h('button', { onclick: () => again(p, x.buyer) }, 'Refazer este momento'),
        h('button', { className: 'link', onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'Resposta guardada'; const now = Date.now(); await m.save('notes', { id: `r${now.toString(36)}`, kind: 'resposta', createdAt: now, title: x.title, buyer: x.buyer, line: x.better }); m.sync(); } }, 'Guardar resposta')))),
    r.strengths.length > 0 && [h('h3', {}, 'O que funcionou'), h('ul', {}, r.strengths.map((x) => h('li', {}, x)))],
    h('h3', {}, `O que ${p.s.name.split(' ')[0]} escondia`),
    h('dl', {}, Object.entries(SECRETS).map(([k, l]) => h('div', { className: r.discovered.includes(k) ? 'found' : '' }, h('dt', {}, l, h('span', {}, r.discovered.includes(k) ? ' você descobriu' : ' passou batido')), h('dd', {}, p.s[k])))),
  ];
}
function card(s) {
  const p = s.plan;
  const head = [h('h2', {}, p.s.name), h('p', { className: 'quiet' }, `${p.s.role}, ${p.s.company}`)];
  const meta = h('p', { className: 'quiet' }, `${PHASES[p.phase][0]}, ${LEVELS[p.level][0].toLowerCase()}, ${new Date(s.startedAt).toLocaleString('pt-BR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}, ${clock(((s.endedAt || s.updatedAt) - s.startedAt) / 1000)}, você falou ${s.share}% do tempo`);
  return h('article', { className: 'session' }, h('header', {}, h('div', {}, head), s.review && h('b', { className: `out ${s.review.outcome === 'avançou' ? 'yes' : ''}` }, stop[s.review.outcome])), meta,
    s.state === 'avaliando' && h('p', { role: 'status' }, settings.key ? 'O avaliador está ouvindo a reunião…' : 'Coloque a chave em Ajustes para receber a avaliação.'),
    s.state === 'erro' && h('div', { className: 'row' }, h('span', {}, `A avaliação parou: ${s.error}`), h('button', { onclick: () => m.review(s.id) }, 'Tentar de novo')),
    s.review && h('details', { open: s.id === openId, ontoggle: (e) => { if (e.target.open) openId = s.id; else if (openId === s.id) openId = null; } }, h('summary', {}, 'Ver avaliação'), detail(s)),
    h('details', {}, h('summary', {}, 'Transcrição'), h('div', { className: 'script' }, s.turns.map((t) => h('p', { className: t.who }, t.text.trim())))),
    h('div', { className: 'row' }, h('button', { onclick: () => again(p) }, 'Repetir com o mesmo comprador'), h('button', { className: 'link', onclick: (e) => confirmTwice(e.target, 'Toque de novo para apagar', () => m.remove('sessions', s)) }, 'Apagar')));
}
async function renderSessions() {
  const list = (await m.sessions()).filter((s) => s.state !== 'aberta');
  const pr = progress(list);
  $('progress').hidden = !pr.some((x) => x.notes.length);
  $('progress').replaceChildren(h('h2', {}, 'Sua evolução'), h('div', { className: 'trend' }, pr.map((x) => h('div', {}, h('strong', {}, CRITERIA[x.key]), h('span', { className: 'spark', 'aria-hidden': 'true' }, x.notes.map((n) => h('i', { style: `height:${n * 20}%` }))),
    h('span', {}, x.now ? x.now.toFixed(1).replace('.', ',') : 'sem nota', x.before && h('small', {}, x.now > x.before + 0.05 ? `, subiu de ${x.before.toFixed(1).replace('.', ',')}` : x.now < x.before - 0.05 ? `, caiu de ${x.before.toFixed(1).replace('.', ',')}` : ', estável'))))), h('p', { className: 'quiet' }, 'Média das 3 últimas reuniões, de 1 a 5, dada pelo avaliador. Compare reuniões da mesma dificuldade.'));
  $('list').replaceChildren(...(list.length ? list.slice(0, limit).map(card) : [h('p', {}, 'Depois da primeira reunião, a avaliação aparece aqui: o que funcionou, onde você perdeu força e uma fala melhor para cada momento.')]), ...(list.length > limit ? [h('button', { onclick: () => { limit += 20; renderSessions(); } }, 'Mostrar mais')] : []));
}

/* ---------- Minha oferta e respostas ---------- */
const FIELDS = ['what', 'price', 'proof', 'target'];
async function renderOffer() {
  if (!FIELDS.includes(document.activeElement?.id)) { const o = await m.offer(); FIELDS.forEach((f) => { $(f).value = o[f]; }); }
  const a = await m.answers();
  $('answers').replaceChildren(...(a.length ? a.map((x) => h('div', { className: 'moment' }, h('h3', {}, x.title), h('p', { className: 'buyer' }, x.buyer), h('p', { className: 'better' }, x.line), h('button', { className: 'link', onclick: (e) => confirmTwice(e.target, 'Toque de novo para apagar', () => m.remove('notes', x)) }, 'Apagar'))) : [h('p', {}, 'Na avaliação de cada reunião, use Guardar resposta nas falas que você quer ter na ponta da língua.')]));
}
FIELDS.forEach((f) => { $(f).onchange = async () => { const o = await m.offer(); FIELDS.forEach((k) => { o[k] = $(k).value.trim(); }); plan = null; await m.save('notes', o); m.sync(); }; });

/* ---------- Ajustes e partida ---------- */
bindSettings({ app: 'tatame', store: m.store, stores: ['sessions', 'notes'], sync: m.sync, syncError: m.syncError, afterImport: () => map[show.now](), testKey: async () => { await listModels(settings.key); m.recover(); } });
if (inPreview()) { $('preview').textContent = PREVIEW_TEXT; $('preview').hidden = false; }
const map = { reuniao: renderHome, reunioes: renderSessions, oferta: renderOffer, ajustes: async () => {} };
const show = views(map, 'reuniao');
let t;
m.onChange(() => { clearTimeout(t); t = setTimeout(() => map[show.now](), 120); });
addEventListener('beforeunload', (e) => { if (meet) e.preventDefault(); });
addEventListener('online', () => { m.recover(); m.sync(); });
saveSettings();
boot();
m.recover().then(m.sync);
