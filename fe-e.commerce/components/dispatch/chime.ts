// The sound of a new offer. Browsers keep audio silent until the first tap on
// the page, so the driver may need to touch the screen once after a reload.

let ctx: AudioContext | null = null;

export function unlockSound(): void {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  } catch {
    // No audio on this device: the popup still shows.
  }
}

export const soundReady = (): boolean => ctx?.state === "running";

/** Two short rising notes. */
export function chime(): void {
  if (!ctx || ctx.state !== "running") return;
  for (const [i, hz] of [660, 880].entries()) {
    const at = ctx.currentTime + i * 0.18;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.17);
  }
}
