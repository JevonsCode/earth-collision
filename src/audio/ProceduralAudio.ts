import { SimulationSnapshot } from '../types';

/**
 * 100% Procedural Web Audio API Soundscape Engine (zero external audio files).
 * Synthesizes:
 * - Deep cosmic sub-bass drone
 * - Rising Roche tidal stress rumble & ionized plasma crackle
 * - Procedural tectonic crustal cracking transients
 * - Colossal multi-layered low-frequency impact shockwave boom
 * - Post-impact churning magma ocean rumble with slow-motion time-dilation modulation
 */
export class ProceduralAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Continuous synthesis nodes
  private droneGain: GainNode | null = null;
  private droneOscA: OscillatorNode | null = null;
  private droneOscB: OscillatorNode | null = null;

  private tidalGain: GainNode | null = null;
  private tidalFilter: BiquadFilterNode | null = null;
  private plasmaGain: GainNode | null = null;
  private plasmaFilter: BiquadFilterNode | null = null;
  private magmaGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private enabled = false;
  private impactTriggered = false;
  private crackCooldown = 0;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public toggle(): boolean {
    if (!this.ctx) {
      this.initGraph();
    }
    this.enabled = !this.enabled;
    if (this.ctx && this.masterGain) {
      if (this.enabled && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.enabled ? 0.68 : 0.0, now, 0.12);
    }
    return this.enabled;
  }

  private initGraph(): void {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Master limiter/compressor prevents clipping during colossal impact boom
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 18;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.25;

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.0;
    masterGain.connect(compressor);
    compressor.connect(ctx.destination);
    this.masterGain = masterGain;

    // Create 4-second looping pink/brown-weighted noise buffer
    const len = ctx.sampleRate * 4;
    const buffer = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.065;
        b6 = white * 0.115926;
      }
    }
    this.noiseBuffer = buffer;

    // --- 1. Deep Cosmic Sub-Bass Drone ---
    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 115;
    droneFilter.Q.value = 1.4;

    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.28;
    droneFilter.connect(droneGain);
    droneGain.connect(masterGain);

    const oscA = ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.value = 38.0;
    oscA.connect(droneFilter);
    oscA.start();

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 57.15; // resonant deep fifth
    const oscBGain = ctx.createGain();
    oscBGain.gain.value = 0.35;
    oscB.connect(oscBGain);
    oscBGain.connect(droneFilter);
    oscB.start();

    this.droneOscA = oscA;
    this.droneOscB = oscB;
    this.droneGain = droneGain;

    // --- 2. Rising Roche Tidal Stress Rumble ---
    const tidalSrc = ctx.createBufferSource();
    tidalSrc.buffer = buffer;
    tidalSrc.loop = true;

    const tidalFilter = ctx.createBiquadFilter();
    tidalFilter.type = 'lowpass';
    tidalFilter.frequency.value = 85;
    tidalFilter.Q.value = 3.2;

    const tidalGain = ctx.createGain();
    tidalGain.gain.value = 0.0;

    tidalSrc.connect(tidalFilter);
    tidalFilter.connect(tidalGain);
    tidalGain.connect(masterGain);
    tidalSrc.start();

    this.tidalFilter = tidalFilter;
    this.tidalGain = tidalGain;

    // --- 3. Ionized Plasma Bridge Crackle & High Shimmer ---
    const plasmaSrc = ctx.createBufferSource();
    plasmaSrc.buffer = buffer;
    plasmaSrc.loop = true;

    const plasmaFilter = ctx.createBiquadFilter();
    plasmaFilter.type = 'bandpass';
    plasmaFilter.frequency.value = 1450;
    plasmaFilter.Q.value = 2.4;

    const plasmaGain = ctx.createGain();
    plasmaGain.gain.value = 0.0;

    plasmaSrc.connect(plasmaFilter);
    plasmaFilter.connect(plasmaGain);
    plasmaGain.connect(masterGain);
    plasmaSrc.start();

    this.plasmaFilter = plasmaFilter;
    this.plasmaGain = plasmaGain;

    // --- 4. Post-Impact Churning Magma Ocean Rumble ---
    const magmaSrc = ctx.createBufferSource();
    magmaSrc.buffer = buffer;
    magmaSrc.loop = true;

    const magmaFilter = ctx.createBiquadFilter();
    magmaFilter.type = 'lowpass';
    magmaFilter.frequency.value = 140;
    magmaFilter.Q.value = 1.6;

    const magmaGain = ctx.createGain();
    magmaGain.gain.value = 0.0;

    magmaSrc.connect(magmaFilter);
    magmaFilter.connect(magmaGain);
    magmaGain.connect(masterGain);
    magmaSrc.start();
    this.magmaGain = magmaGain;
  }

  private triggerCrustalCrack(intensity: number, timeScale: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 0.45 + Math.min(1.5, timeScale) * (0.65 + Math.random() * 0.7);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 220 + Math.random() * 980;
    bp.Q.value = 3.5 + Math.random() * 4.0;

    const env = this.ctx.createGain();
    const peak = Math.min(0.45, intensity * (0.18 + Math.random() * 0.25));
    env.gain.setValueAtTime(0.001, now);
    env.gain.exponentialRampToValueAtTime(peak, now + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0008, now + 0.25 + Math.random() * 0.35);

    src.connect(bp);
    bp.connect(env);
    env.connect(this.masterGain);

    src.start(now, Math.random() * 2.5, 0.7);
  }

  private triggerColossalImpactBoom(effectiveTimeScale: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const dilation = Math.max(0.35, Math.min(1.2, effectiveTimeScale));

    // A. Seismic Sub-Bass Drop (105 Hz -> 22 Hz)
    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(108 * dilation, now);
    subOsc.frequency.exponentialRampToValueAtTime(22, now + 4.8);

    const subEnv = this.ctx.createGain();
    subEnv.gain.setValueAtTime(0.001, now);
    subEnv.gain.linearRampToValueAtTime(0.95, now + 0.035);
    subEnv.gain.exponentialRampToValueAtTime(0.001, now + 6.5);

    subOsc.connect(subEnv);
    subEnv.connect(this.masterGain);
    subOsc.start(now);
    subOsc.stop(now + 6.8);

    // B. Colossal Shockwave Roar (sweeping low-pass noise blast)
    const blastSrc = this.ctx.createBufferSource();
    blastSrc.buffer = this.noiseBuffer;
    blastSrc.loop = true;
    blastSrc.playbackRate.value = 0.55 + dilation * 0.55;

    const blastFilter = this.ctx.createBiquadFilter();
    blastFilter.type = 'lowpass';
    blastFilter.frequency.setValueAtTime(2800 * dilation, now);
    blastFilter.frequency.exponentialRampToValueAtTime(95, now + 7.5);
    blastFilter.Q.value = 1.8;

    const blastEnv = this.ctx.createGain();
    blastEnv.gain.setValueAtTime(0.001, now);
    blastEnv.gain.linearRampToValueAtTime(0.85, now + 0.06);
    blastEnv.gain.exponentialRampToValueAtTime(0.001, now + 8.5);

    blastSrc.connect(blastFilter);
    blastFilter.connect(blastEnv);
    blastEnv.connect(this.masterGain);
    blastSrc.start(now);
    blastSrc.stop(now + 8.8);
  }

  public update(
    snap: SimulationSnapshot,
    dtReal: number,
    isPlaying: boolean,
    effectiveTimeScale: number
  ): void {
    // Reset impact boom trigger whenever user scrubs before contact
    if (snap.impactElapsed < -0.5) {
      this.impactTriggered = false;
    }

    if (!this.enabled || !this.ctx || !this.masterGain) return;

    const now = this.ctx.currentTime;
    const playScale = isPlaying ? 1.0 : 0.22;
    const slowMod = Math.max(0.45, Math.min(1.4, Math.pow(effectiveTimeScale, 0.35)));

    // 1. Deep cosmic sub-drone gently deepens with proximity & slow-mo
    if (this.droneOscA && this.droneOscB && this.droneGain) {
      const pitchShift = (1.0 + snap.rocheFactor * 0.18) * slowMod;
      this.droneOscA.frequency.setTargetAtTime(38.0 * pitchShift, now, 0.15);
      this.droneOscB.frequency.setTargetAtTime(57.15 * pitchShift, now, 0.15);
      this.droneGain.gain.setTargetAtTime((0.24 + snap.rocheFactor * 0.16) * playScale, now, 0.15);
    }

    // 2. Rising Roche Tidal Rumble
    if (this.tidalGain && this.tidalFilter) {
      const tidalAmp = (snap.rocheFactor * 0.58 + snap.cameraShake * 0.42) * playScale;
      this.tidalGain.gain.setTargetAtTime(tidalAmp, now, 0.12);
      this.tidalFilter.frequency.setTargetAtTime((75 + snap.rocheFactor * 260) * slowMod, now, 0.12);
    }

    // 3. Ionized Plasma Bridge Crackle
    if (this.plasmaGain && this.plasmaFilter) {
      const pAmp = (snap.plasmaBridgeIntensity * 0.32 + snap.impactFlash * 0.25) * playScale;
      this.plasmaGain.gain.setTargetAtTime(pAmp, now, 0.1);
      this.plasmaFilter.frequency.setTargetAtTime((900 + snap.rocheFactor * 1800) * slowMod, now, 0.1);
    }

    // 4. Churning Post-Impact Magma & Accretion Rumble
    if (this.magmaGain) {
      const mAmp = snap.meltProgress * (0.42 - snap.coolingProgress * 0.18) * playScale;
      this.magmaGain.gain.setTargetAtTime(Math.max(0, mAmp), now, 0.2);
    }

    // 5. Trigger Colossal Impact Shockwave Boom once as playback crosses contact!
    if (isPlaying && !this.impactTriggered && snap.impactElapsed >= -0.05 && snap.impactElapsed < 1.8) {
      this.impactTriggered = true;
      this.triggerColossalImpactBoom(effectiveTimeScale);
    }

    // 6. Procedural Tectonic Crustal Cracking bursts during Roche stress & shockwave
    this.crackCooldown -= dtReal;
    const crackLevel = Math.max(snap.riftIntensity * (1.0 - snap.meltProgress), snap.impactFlash * 0.6);
    if (isPlaying && crackLevel > 0.18 && this.crackCooldown <= 0) {
      this.triggerCrustalCrack(crackLevel, effectiveTimeScale);
      this.crackCooldown = (0.14 + Math.random() * 0.42) / Math.max(0.25, crackLevel);
    }
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
