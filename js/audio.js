// Microfone (PCM 16 kHz), alto-falante (PCM 24 kHz) e gravação só da fala do aluno.
export const MIC_RATE = 16000;
const OUT_RATE = 24000;

export function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

export function rms(int16) {
  let sum = 0;
  for (let i = 0; i < int16.length; i++) sum += int16[i] * int16[i];
  return Math.sqrt(sum / (int16.length || 1)) / 32768;
}

export function encodeWav(chunks, rate = MIC_RATE) {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const text = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, n * 2, true);
  const out = new Int16Array(buf, 44);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return buf;
}

export class Mic {
  constructor(onChunk) { this.onChunk = onChunk; this.muted = false; }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    try {
      this.ctx = new AudioContext({ sampleRate: MIC_RATE });
      this.src = this.ctx.createMediaStreamSource(this.stream);
    } catch { // navegadores que não reamostram o microfone: o worklet faz a conversão
      this.ctx?.close();
      this.ctx = new AudioContext();
      this.src = this.ctx.createMediaStreamSource(this.stream);
    }
    await this.ctx.audioWorklet.addModule(new URL('./mic-worklet.js', import.meta.url));
    this.node = new AudioWorkletNode(this.ctx, 'mic', { numberOfOutputs: 1 });
    this.node.port.onmessage = ({ data }) => {
      const pcm = new Int16Array(data);
      if (this.muted) pcm.fill(0); // silêncio mantém a conexão viva
      this.onChunk(pcm, rms(pcm));
    };
    this.src.connect(this.node).connect(this.ctx.destination); // o worklet não emite som
    await this.ctx.resume();
    this.stream.getAudioTracks()[0].onended = () => this.onlost?.();
  }

  stop() {
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    if (this.node) this.node.port.onmessage = null;
    this.ctx?.close().catch(() => {});
  }
}

export class Player {
  constructor() {
    this.ctx = new AudioContext({ sampleRate: OUT_RATE });
    this.meter = this.ctx.createAnalyser();
    this.meter.fftSize = 512;
    this.meter.connect(this.ctx.destination);
    this.wave = new Float32Array(512);
    this.next = 0;
    this.live = new Set();
  }

  async resume() { await this.ctx.resume(); }

  play(arrayBuffer) {
    const pcm = new Int16Array(arrayBuffer, 0, arrayBuffer.byteLength >> 1);
    if (!pcm.length) return;
    const buf = this.ctx.createBuffer(1, pcm.length, OUT_RATE);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
    const node = this.ctx.createBufferSource();
    node.buffer = buf;
    node.connect(this.meter);
    const now = this.ctx.currentTime;
    if (this.next < now) this.next = now + 0.06; // pequena folga contra engasgos de rede
    node.start(this.next);
    this.next += buf.duration;
    this.live.add(node);
    node.onended = () => this.live.delete(node);
  }

  get speaking() { return this.live.size > 0; }

  level() {
    if (!this.speaking) return 0;
    this.meter.getFloatTimeDomainData(this.wave);
    let s = 0;
    for (const x of this.wave) s += x * x;
    return Math.sqrt(s / this.wave.length);
  }

  clear() { // o aluno interrompeu: cala na hora
    for (const n of this.live) { n.onended = null; try { n.stop(); } catch { /* já parou */ } }
    this.live.clear();
    this.next = 0;
  }

  close() { this.clear(); this.ctx.close().catch(() => {}); }
}

// Guarda só os trechos em que o aluno fala, para o revisor ouvir sem pagar por silêncio.
export class SpeechGate {
  constructor() { this.floor = 0.004; this.pre = []; this.hang = 0; this.chunks = []; this.samples = 0; }

  push(pcm, level) {
    const speech = level > Math.max(0.01, this.floor * 3);
    if (!speech) this.floor = this.floor * 0.98 + Math.min(level, 0.02) * 0.02;
    if (speech) this.hang = MIC_RATE * 0.6;
    if (this.hang > 0) {
      for (const c of this.pre) this.keep(c);
      this.pre = [];
      this.keep(pcm);
      this.hang -= pcm.length;
    } else {
      this.pre.push(pcm);
      while (this.pre.reduce((a, c) => a + c.length, 0) > MIC_RATE * 0.3) this.pre.shift();
    }
    return speech;
  }

  keep(c) { this.chunks.push(c); this.samples += c.length; }
  get seconds() { return this.samples / MIC_RATE; }

  take() {
    const out = { seconds: this.seconds, wav: this.samples ? encodeWav(this.chunks) : null };
    this.chunks = []; this.samples = 0;
    return out;
  }
}
