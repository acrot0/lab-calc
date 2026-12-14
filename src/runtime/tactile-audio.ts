let context: AudioContext | undefined;
let last = 0;
const notes = { tick: [1450], step: [580], warn: [115,95], lock: [659,988], timer: [784,988,1175] };
export function play(kind: keyof typeof notes) {
  try {
    if (kind === 'tick' && performance.now()-last < 40) return;
    last = performance.now();
    const ctx = context ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    notes[kind].forEach((hz,i) => {
      const o = ctx.createOscillator(), gain = ctx.createGain();
      const at = ctx.currentTime+i*.092, end = at+(kind==='tick' ? .006 : .14);
      o.frequency.value=hz;
      gain.gain.setValueAtTime(.035, at);
      gain.gain.exponentialRampToValueAtTime(.0001,end);
      o.connect(gain).connect(ctx.destination);
      o.start(at);
      o.stop(end);
    });
    if (kind !== 'tick') navigator.vibrate?.(kind==='warn' ? [15,55,15] : 9);
  } catch { /* A denied audio or vibration API must never interrupt a calculation. */ }
}
