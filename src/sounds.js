// Small wood and stone sounds made in code, so there are no audio files to load.
let ctx;
let noise;
export const sound = { muted: false };

export function unlock() {
  if (!ctx) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    ctx = new AudioContext();
    noise = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === "suspended") ctx.resume();
}

function burst(freq, q, volume, length, delay = 0) {
  const t = ctx.currentTime + delay;
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = freq;
  filter.Q.value = q;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + length);
  source.connect(filter).connect(gain).connect(ctx.destination);
  source.start(t);
  source.stop(t + length);
}

function thump(from, to, volume, length) {
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + length);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + length);
}

export function play(name) {
  if (!ctx || sound.muted || ctx.state !== "running") return;
  if (name === "pickup") {
    burst(1800, 4, 0.18, 0.05);
    burst(2600, 6, 0.1, 0.05, 0.03);
  } else if (name === "stone") {
    burst(2400, 1.5, 0.35, 0.09);
    burst(900, 2, 0.25, 0.12, 0.02);
    thump(140, 70, 0.25, 0.1);
  } else {
    burst(700, 5, 0.6, 0.07);
    thump(220, 110, 0.3, 0.09);
  }
}
