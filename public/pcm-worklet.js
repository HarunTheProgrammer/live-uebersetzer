// Input has already been resampled by AudioContext to 16 kHz.
class PcmCapture extends AudioWorkletProcessor {
  constructor() { super(); this.samples = new Float32Array(1600); this.offset = 0; }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.samples[this.offset++] = sample;
      if (this.offset === 1600) {
        const bytes = new ArrayBuffer(3200); const view = new DataView(bytes); let energy = 0;
        for (let i=0; i<1600; i++) {
          const x = Math.max(-1, Math.min(1, this.samples[i]));
          view.setInt16(i*2, Math.round(x*(x<0?32768:32767)), true); energy += x*x;
        }
        this.port.postMessage({bytes, level:Math.sqrt(energy/1600)}, [bytes]); this.offset=0;
      }
    }
    return true;
  }
}
registerProcessor('pcm-capture', PcmCapture);
