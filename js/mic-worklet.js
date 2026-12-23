// Converte o microfone em blocos de 40 ms de PCM 16 bits a 16 kHz.
class MicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.out = new Int16Array(640);
    this.n = 0;
    this.sum = 0;
    this.count = 0;
    this.phase = 0;
  }

  process(inputs) {
    const ch = inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.sum += ch[i];
      this.count++;
      this.phase++;
      if (this.phase >= this.ratio) {
        this.phase -= this.ratio;
        const v = Math.max(-1, Math.min(1, this.sum / this.count));
        this.sum = 0;
        this.count = 0;
        this.out[this.n++] = v * 32767;
        if (this.n === this.out.length) {
          const b = this.out.buffer;
          this.port.postMessage(b, [b]);
          this.out = new Int16Array(640);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('mic', MicProcessor);
