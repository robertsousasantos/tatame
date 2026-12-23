// A reunião ao vivo e o que acontece depois dela.
import { makeStore } from './base.js';
import { Mic, Player, SpeechGate, encodeWav } from './audio.js';
import { LiveSession } from './live.js';
import { askJson } from './gemini.js';
import { makeSync } from './sync.js';
import * as E from './engine.js';

export const store = makeStore('tatame', { key: '', phase: 'descoberta', buyer: 'surpresa', level: 2, custom: '', model: 'gemini-live-1' }, ['sessions', 'notes', 'audio']);
export const { settings, saveSettings, get, all, put, del } = store;
const listeners = new Set();
export const onChange = (f) => listeners.add(f);
export const changed = () => listeners.forEach((f) => f());

export const EMPTY = { id: 'oferta', what: '', price: '', proof: '', target: '', updatedAt: 0 };
export const offer = async () => ({ ...EMPTY, ...await get('notes', 'oferta') });
export const save = async (s, x) => { x.updatedAt = Date.now(); await put(s, x); changed(); };
export const sessions = async () => (await all('sessions')).filter((s) => !s.deleted).sort((a, b) => b.startedAt - a.startedAt);
export const answers = async () => (await all('notes')).filter((n) => n.kind === 'resposta' && !n.deleted).sort((a, b) => b.createdAt - a.createdAt);

export async function prepare({ phase, buyer, level, custom }) {
  const s = await askJson({ key: settings.key, model: 'gemini-3.5-flash-lite', schema: E.SCENARIO_SCHEMA, prompt: E.scenarioPrompt({ offer: await offer(), phase, buyer, custom }) });
  const v = E.VOICES[s.gender] || E.VOICES.feminino;
  return { s, phase, buyer, level, voice: v[Math.floor(Math.random() * v.length)] };
}

export class Meeting {
  constructor(plan, on) { Object.assign(this, { plan, on, cur: {}, peak: 0, buyerTime: 0, userTime: 0, gate: new SpeechGate() }); }

  async start() {
    this.player = new Player();
    this.mic = new Mic((pcm, level) => {
      this.peak = Math.max(this.peak, level);
      if (!this.live) return;
      if (this.gate.push(pcm, level)) this.userTime += pcm.length / 16000;
      this.live.audio(pcm);
    });
    this.mic.onlost = () => this.fail('O microfone foi desligado ou tomado por outro app.');
    try {
      await this.player.resume();
      await this.mic.start();
      this.offer = await offer();
    } catch (e) { this.release(); throw e; }
    if (this.ended) return this.release();
    const now = Date.now(), { s, phase, buyer, level, voice, moment } = this.plan;
    this.rec = { id: `${now.toString(36)}${settings.device}`, device: settings.device, startedAt: now, endedAt: 0, plan: { s, phase, buyer, level, voice, ...(moment && { moment }) }, turns: [], share: 50, state: 'aberta', review: null, error: '', updatedAt: now };
    this.live = new LiveSession({
      key: settings.key, model: settings.model, voice, silenceMs: 900,
      system: E.buyerPrompt({ s, offer: this.offer, phase, buyer, level, moment }),
      busy: () => this.player.speaking, recap: () => E.resumeText(E.transcriptOf(this.rec.turns.slice(-8))),
    }, {
      status: (x) => this.on.status(x), notice: (t) => this.on.notice(t), error: (t) => this.fail(t),
      audio: (b) => this.player.play(b),
      userText: (t) => this.add('user', t), tutorText: (t) => this.add('buyer', t),
      interrupted: () => { this.player.clear(); this.cur = {}; },
      turnComplete: () => { this.cur = {}; put('sessions', this.rec); },
    });
    this.live.start(E.opening(moment));
    this.awake = async () => {
      if (document.visibilityState !== 'visible') return;
      try { this.lock = await navigator.wakeLock?.request('screen'); } catch { /* a tela pode apagar */ }
      this.player.resume();
      this.mic.ctx?.resume();
    };
    document.addEventListener('visibilitychange', this.awake);
    this.awake();
    this.tick = setInterval(() => {
      if (this.player.speaking) this.buyerTime += 0.05;
      this.on.level(Math.min(1, Math.sqrt(this.peak) * 1.8), Math.min(1, Math.sqrt(this.player.level()) * 1.8), E.shareOf(this.userTime, this.buyerTime));
      this.peak = 0;
    }, 50);
  }

  add(who, text) {
    let t = this.cur[who];
    if (!t) {
      t = this.cur[who] = { who, text: '' };
      const at = who === 'user' && this.cur.buyer ? this.rec.turns.indexOf(this.cur.buyer) : -1;
      if (at >= 0) this.rec.turns.splice(at, 0, t); else this.rec.turns.push(t);
    }
    t.text += text;
    this.on.transcript(this.rec.turns);
  }

  hint() { return askJson({ key: settings.key, model: 'gemini-3.5-flash-lite', schema: E.HINT_SCHEMA, prompt: E.hintPrompt({ offer: this.offer, transcript: E.transcriptOf(this.rec.turns) || '(a reunião acabou de começar)' }) }); }

  release() {
    clearInterval(this.tick);
    this.live?.stop();
    this.mic?.stop();
    this.player?.close();
    this.lock?.release().catch(() => {});
    document.removeEventListener('visibilitychange', this.awake);
  }
  fail(text) { if (!this.ended) { this.on.notice(text); this.end(); } }

  async end() {
    if (this.ended) return;
    this.ended = true;
    this.release();
    const r = this.rec;
    if (!r) return this.on.ended(null);
    if (!r.turns.some((t) => t.who === 'user' && t.text.trim())) { await del('sessions', r.id); return this.on.ended(null); }
    r.endedAt = Date.now();
    r.share = E.shareOf(this.userTime, this.buyerTime);
    r.state = 'avaliando';
    if (this.gate.seconds > 1) { const p = E.packAudio(this.gate.chunks); await put('audio', { id: r.id, wav: encodeWav(p.chunks, p.rate) }); }
    await save('sessions', r);
    review(r.id);
    this.on.ended(r);
  }
}

const active = new Set();
export async function review(id) {
  if (active.has(id) || !settings.key) return;
  active.add(id);
  const r = await get('sessions', id);
  try {
    if (r.state !== 'avaliando') { r.state = 'avaliando'; await save('sessions', r); }
    const audio = await get('audio', id);
    const past = (await sessions()).filter((x) => x.review && x.id !== id).slice(0, 3).map((x) => x.review.focus);
    r.review = await askJson({
      key: settings.key, model: 'gemini-3.8-flash', schema: E.REVIEW_SCHEMA, wav: audio?.wav,
      prompt: E.reviewPrompt({ ...r.plan, offer: await offer(), transcript: E.transcriptOf(r.turns), share: r.share, hasAudio: !!audio, past }),
    });
    r.state = 'pronta';
    r.error = '';
    await del('audio', id);
  } catch (e) { r.state = 'erro'; r.error = e.message; }
  active.delete(id);
  const cur = await get('sessions', id);
  if (cur && !cur.deleted) await save('sessions', r);
  sync();
}

export async function remove(store_, x) {
  await put(store_, { id: x.id, startedAt: x.startedAt, deleted: true, state: 'apagada', updatedAt: Date.now() });
  if (store_ === 'sessions') await del('audio', x.id);
  changed();
  sync();
}
export async function recover() {
  for (const s of await sessions()) {
    if (s.device !== settings.device || s.state === 'pronta' || s.state === 'erro') continue;
    if (!s.turns.some((t) => t.who === 'user')) { await del('sessions', s.id); continue; }
    s.endedAt ||= s.updatedAt;
    await put('sessions', s);
    review(s.id);
  }
}

let err = '';
export const syncError = () => err;
const doSync = makeSync({ settings, saveSettings, all, get, put, dirs: { 'tatame/reunioes': 'sessions', 'tatame/notas': 'notes' }, skip: (x) => x.state && x.state !== 'pronta' && x.state !== 'apagada' });
export async function sync() {
  try { await doSync(); err = ''; } catch (e) { err = e instanceof TypeError ? 'Sem conexão com o GitHub.' : e.message; }
  changed();
}
