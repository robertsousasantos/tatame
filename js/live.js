// Conversa ao vivo pela Live API do Gemini (WebSocket BidiGenerateContent).
import { toBase64, fromBase64 } from './audio.js';

const URL_WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

// Do mais completo ao mais simples. Se o modelo recusar um campo, tentamos o próximo.
export function setupVariants({ model, voice, system, silenceMs, handle }) {
  const base = {
    model: `models/${model}`,
    generationConfig: { responseModalities: ['AUDIO'] },
    systemInstruction: { parts: [{ text: system }] },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };
  const withVoice = {
    ...base,
    generationConfig: { ...base.generationConfig, speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
  };
  const resumable = { ...withVoice, sessionResumption: handle ? { handle } : {}, contextWindowCompression: { slidingWindow: {} } };
  return [
    {
      ...resumable,
      realtimeInputConfig: { automaticActivityDetection: { endOfSpeechSensitivity: 'END_SENSITIVITY_LOW', silenceDurationMs: silenceMs } },
    },
    resumable,
    withVoice,
    base,
  ];
}

export function explainClose(code, reason = '') {
  const r = reason.toLowerCase();
  if (/api key|api_key|unauthenticated|permission/.test(r)) return { fatal: true, text: 'O Google recusou a chave de API. Confira a chave em Ajustes.' };
  if (/quota|exhausted|rate limit|billing|prepay|credit/.test(r)) return { fatal: true, text: 'O limite de uso da sua chave foi atingido. Espere um pouco ou veja o plano no Google AI Studio.' };
  if (/not found|not supported for bidi/.test(r)) return { model: true, text: 'Este modelo de voz não está disponível para a sua chave.' };
  return { text: reason ? `O Google encerrou a conexão: ${reason}` : `A conexão caiu (código ${code}).` };
}

export class LiveSession {
  // on: { status, audio, userText, tutorText, interrupted, turnComplete, error, notice }
  constructor(opts, on) {
    Object.assign(this, { opts, on, handle: '', variant: 0, tries: 0, closed: false, ready: false, queue: [] });
    this.models = [...new Set([opts.model || 'gemini-live-1', 'gemini-live-1', 'gemini-3.8-live'])];
  }

  start(firstText) { this.firstText = firstText; this.connect(); }

  connect() {
    if (this.closed) return;
    this.ready = false;
    const model = this.models[0];
    const setup = setupVariants({ ...this.opts, model, handle: this.handle })[this.variant];
    const ws = new WebSocket(`${URL_WS}?key=${encodeURIComponent(this.opts.key)}`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.on.status('conectando');
    const timer = setTimeout(() => { if (!this.ready && this.ws === ws) ws.close(4000, 'timeout'); }, 15000);

    ws.onopen = () => ws.send(JSON.stringify({ setup }));
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      const text = typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data);
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      if (msg.setupComplete) { clearTimeout(timer); this.onReady(model); }
      this.receive(msg);
    };
    ws.onclose = (e) => { clearTimeout(timer); if (this.ws === ws) this.dropped(e); };
  }

  onReady(model) {
    const resumed = !!this.handle;
    this.ready = true;
    this.tries = 0;
    this.model = model;
    this.on.status('no ar', { model, variant: this.variant });
    if (this.firstText) { this.text(this.firstText); this.firstText = ''; }
    else if (this.started && !resumed) this.text(this.opts.recap());
    this.started = true;
    for (const c of this.queue.splice(0)) this.audio(c);
  }

  receive(msg) {
    const upd = msg.sessionResumptionUpdate;
    if (upd?.resumable && upd.newHandle) this.handle = upd.newHandle;
    if (msg.goAway) this.goingAway = true;
    const c = msg.serverContent;
    if (c) {
      if (c.interrupted) this.on.interrupted();
      if (c.inputTranscription?.text) this.on.userText(c.inputTranscription.text);
      if (c.outputTranscription?.text) this.on.tutorText(c.outputTranscription.text);
      for (const p of c.modelTurn?.parts || []) if (p.inlineData?.data) this.on.audio(fromBase64(p.inlineData.data));
      if (c.turnComplete) this.on.turnComplete();
    }
    // Aviso de encerramento: trocamos de conexão numa pausa, sem perder o fio.
    if (this.goingAway && (msg.goAway ? !this.opts.busy() : c?.turnComplete)) this.swap();
  }

  swap() {
    this.goingAway = false;
    const old = this.ws;
    this.connect();
    old.onclose = null;
    old.close(1000);
  }

  dropped(e) {
    if (this.closed) return;
    this.goingAway = false;
    const wasReady = this.ready;
    const why = explainClose(e.code, e.reason);
    this.ready = false;
    if (why.fatal) return this.fail(why.text);
    if (!wasReady) {
      if (e.code === 1006 || e.code === 4000) { // rede, não configuração
        if (++this.tries > 4) return this.fail('Não consegui conectar ao Google. Verifique a internet e tente de novo.');
      } else if (this.handle) { this.handle = ''; // retomada expirada: recomeça com um resumo
      } else if (!why.model && this.variant < 3) { this.variant++;
      } else if (this.models.length > 1) {
        this.models.shift(); this.variant = 0; this.on.notice(`Usando o modelo ${this.models[0]}: o anterior não aceitou a conexão.`);
      } else return this.fail(why.text);
    } else if (++this.tries > 5) return this.fail(why.text);
    this.on.status('reconectando');
    setTimeout(() => this.connect(), Math.min(4000, 300 * 2 ** this.tries));
  }

  fail(text) { this.closed = true; this.on.error(text); }

  send(obj) { if (this.ready && this.ws.readyState === 1) { this.ws.send(JSON.stringify(obj)); return true; } return false; }

  audio(pcm) {
    const ok = this.send({ realtimeInput: { audio: { data: toBase64(pcm.buffer), mimeType: 'audio/pcm;rate=16000' } } });
    if (!ok && this.started) { this.queue.push(pcm); if (this.queue.length > 100) this.queue.shift(); } // até 4 s durante a troca
  }

  text(t) { return this.send({ realtimeInput: { text: t } }); }

  stop() {
    this.closed = true;
    if (this.ws) { this.ws.onclose = null; this.ws.onmessage = null; this.ws.close(1000); }
  }
}
