import { ShotCaption } from '../camera/CinemaDirector';
import {
  CameraPresetId,
  PhysicsParams,
  QualityPresetId,
  SimulationSnapshot
} from '../types';

export interface HudCallbacks {
  onTogglePlay: () => void;
  onRestart: () => void;
  onScrubStart: () => void;
  onScrubMove: (progress: number) => void;
  onScrubEnd: () => void;
  onTimeScaleChange: (scale: number) => void;
  onPhysicsChange: (params: Partial<PhysicsParams>) => void;
  onCameraPreset: (preset: CameraPresetId) => void;
  onQualityChange: (quality: QualityPresetId) => void;
  onToggleAudio: () => boolean;
  onToggleRecord: () => boolean;
}

function formatClock(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

/**
 * Manages the Cinema Telemetry HUD, scrubbable timeline, physics/camera/quality
 * controls, loading overlay, and keyboard shortcuts.
 */
export class HudController {
  private readonly cb: HudCallbacks;

  private readonly loaderScreen = document.getElementById('loader-screen')!;
  private readonly loaderBar = document.getElementById('loader-bar')!;
  private readonly loaderStatus = document.getElementById('loader-status')!;
  private readonly loaderPct = document.getElementById('loader-pct')!;

  private readonly hudRoot = document.getElementById('hud-root')!;
  private readonly hudHiddenHint = document.getElementById('hud-hidden-hint')!;
  private readonly controlDrawer = document.getElementById('control-drawer')!;

  private readonly phaseBadge = document.getElementById('phase-badge')!;
  private readonly teleSep = document.getElementById('tele-sep')!;
  private readonly teleVel = document.getElementById('tele-vel')!;
  private readonly teleTidal = document.getElementById('tele-tidal')!;
  private readonly teleTemp = document.getElementById('tele-temp')!;
  private readonly teleEnergy = document.getElementById('tele-energy')!;
  private readonly teleFps = document.getElementById('tele-fps')!;

  private readonly captionShot = document.getElementById('caption-shot')!;
  private readonly captionDesc = document.getElementById('caption-desc')!;

  private readonly btnDirector = document.getElementById('btn-director')!;
  private readonly btnAudio = document.getElementById('btn-audio')!;
  private readonly btnAudioLabel = document.getElementById('btn-audio-label')!;
  private readonly btnRecord = document.getElementById('btn-record')!;
  private readonly btnRecordLabel = document.getElementById('btn-record-label')!;
  private readonly btnDrawer = document.getElementById('btn-drawer')!;
  private readonly btnHideHud = document.getElementById('btn-hide-hud')!;
  private readonly btnPlay = document.getElementById('btn-play')!;
  private readonly playIcon = document.getElementById('play-icon')!;
  private readonly btnRestart = document.getElementById('btn-restart')!;

  private readonly sliderSpeed = document.getElementById('slider-speed') as HTMLInputElement;
  private readonly valSpeed = document.getElementById('val-speed')!;
  private readonly sliderAngle = document.getElementById('slider-angle') as HTMLInputElement;
  private readonly valAngle = document.getElementById('val-angle')!;
  private readonly sliderTimescale = document.getElementById('slider-timescale') as HTMLInputElement;
  private readonly valTimescale = document.getElementById('val-timescale')!;

  private readonly scrubber = document.getElementById('timeline-scrubber')!;
  private readonly scrubberProgress = document.getElementById('scrubber-progress')!;
  private readonly scrubberThumb = document.getElementById('scrubber-thumb')!;
  private readonly scrubberRocheBand = document.getElementById('scrubber-roche-band')!;
  private readonly scrubberImpactBand = document.getElementById('scrubber-impact-band')!;
  private readonly scrubberImpactMarker = document.getElementById('scrubber-impact-marker')!;
  private readonly timeCurrent = document.getElementById('time-current')!;
  private readonly timeTotal = document.getElementById('time-total')!;

  private readonly speedPills = Array.from(document.querySelectorAll<HTMLButtonElement>('.mini-pill'));
  private readonly presetBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#camera-presets .preset-btn'));
  private readonly qualityBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#quality-presets .quality-btn'));
  private readonly phaseJumpChips = Array.from(document.querySelectorAll<HTMLElement>('.tp-seg'));

  private hudVisible = true;
  private drawerOpen = true;
  private isDraggingScrubber = false;
  private hintTimer: number | null = null;
  private lastMilestones = { roche: 32.0, impact: 44.5, post: 64.5, total: 95.0 };

  constructor(callbacks: HudCallbacks) {
    this.cb = callbacks;
    this.bindEvents();
  }

  public setLoading(visible: boolean, pct = 0, status = ''): void {
    if (visible) {
      this.loaderScreen.classList.remove('hidden');
      this.loaderBar.style.width = `${Math.round(pct)}%`;
      this.loaderPct.textContent = `${Math.round(pct)}%`;
      if (status) this.loaderStatus.textContent = status;
    } else {
      this.loaderBar.style.width = '100%';
      this.loaderPct.textContent = '100%';
      this.loaderScreen.classList.add('hidden');
    }
  }

  public setPlayingState(playing: boolean): void {
    this.playIcon.textContent = playing ? '❚❚' : '▶';
  }

  public setCameraPresetUI(preset: CameraPresetId): void {
    const isDir = preset === 'director';
    this.btnDirector.classList.toggle('active', isDir);
    for (const btn of this.presetBtns) {
      btn.classList.toggle('active', btn.dataset.preset === preset);
    }
  }

  public setQualityUI(quality: QualityPresetId): void {
    for (const btn of this.qualityBtns) {
      btn.classList.toggle('active', btn.dataset.quality === quality);
    }
  }

  public setTimeScaleUI(scale: number): void {
    this.sliderTimescale.value = scale.toFixed(2);
    this.valTimescale.textContent = `${scale.toFixed(2)}×`;
    for (const pill of this.speedPills) {
      const v = parseFloat(pill.dataset.speed || '1');
      pill.classList.toggle('active', Math.abs(v - scale) < 0.02);
    }
  }

  public setRecordingUI(recording: boolean, elapsedSec: number): void {
    this.btnRecord.classList.toggle('recording', recording);
    this.btnRecordLabel.textContent = recording
      ? `STOP ${formatClock(elapsedSec).slice(0, 5)}`
      : 'REC 60FPS';
  }

  public syncPhysicsInputs(approachSpeedKms: number, impactAngleDeg: number): void {
    this.sliderSpeed.value = approachSpeedKms.toFixed(1);
    this.valSpeed.textContent = `${approachSpeedKms.toFixed(1)} km/s`;
    this.sliderAngle.value = String(Math.round(impactAngleDeg));
    this.valAngle.textContent = `${Math.round(impactAngleDeg)}°`;
  }

  public setHudVisible(visible: boolean, showHint = true): void {
    this.hudVisible = visible;
    this.hudRoot.classList.toggle('hud-hidden', !this.hudVisible);

    if (!this.hudVisible && showHint) {
      this.hudHiddenHint.classList.add('visible');
      if (this.hintTimer) window.clearTimeout(this.hintTimer);
      this.hintTimer = window.setTimeout(() => {
        this.hudHiddenHint.classList.remove('visible');
      }, 3200);
    } else {
      if (this.hintTimer) window.clearTimeout(this.hintTimer);
      this.hudHiddenHint.classList.remove('visible');
    }
  }

  public toggleHud(): void {
    this.setHudVisible(!this.hudVisible, true);
  }

  public toggleDrawer(): void {
    this.drawerOpen = !this.drawerOpen;
    this.controlDrawer.classList.toggle('collapsed', !this.drawerOpen);
    this.btnDrawer.classList.toggle('active', this.drawerOpen);
  }

  public updateTelemetry(
    snap: SimulationSnapshot,
    caption: ShotCaption,
    fps: number,
    particleCount: number,
    isRecording: boolean,
    recElapsed: number
  ): void {
    // Phase badge
    this.phaseBadge.textContent = snap.phaseTitle;
    this.phaseBadge.className = `phase-badge phase-${snap.phase}`;

    // Real astrophysics readouts
    this.teleSep.textContent =
      snap.distanceKm > 150
        ? `${Math.round(snap.distanceKm).toLocaleString()} km`
        : 'COALESCED';
    this.teleVel.textContent = `${snap.relSpeedKms.toFixed(2)} km/s`;
    this.teleTidal.textContent = `${snap.tidalStressG.toFixed(3)} g`;
    this.teleTemp.textContent = `${Math.round(snap.peakTempK).toLocaleString()} K`;
    this.teleEnergy.textContent = `${(snap.energyReleasedJ / 1e32).toFixed(2)}e32 J`;
    this.teleFps.textContent = `${Math.round(fps)} FPS · ${Math.round(particleCount / 1000)}K GPU`;

    // Cinema shot caption
    this.captionShot.textContent = caption.shotLabel;
    this.captionDesc.textContent = caption.description;

    // Timeline markers & progress
    this.lastMilestones.roche = snap.rocheStartTime;
    this.lastMilestones.impact = snap.impactTime;
    this.lastMilestones.post = snap.postImpactTime;
    this.lastMilestones.total = snap.totalDuration;

    const pct = snap.progress * 100;
    this.scrubberProgress.style.width = `${pct.toFixed(3)}%`;
    this.scrubberThumb.style.left = `${pct.toFixed(3)}%`;

    const rochePct = (snap.rocheStartTime / snap.totalDuration) * 100;
    const impactPct = (snap.impactTime / snap.totalDuration) * 100;
    const postPct = (snap.postImpactTime / snap.totalDuration) * 100;

    this.scrubberRocheBand.style.left = `${rochePct.toFixed(2)}%`;
    this.scrubberRocheBand.style.width = `${Math.max(1, impactPct - rochePct).toFixed(2)}%`;
    this.scrubberImpactBand.style.left = `${impactPct.toFixed(2)}%`;
    this.scrubberImpactBand.style.width = `${Math.max(1, postPct - impactPct).toFixed(2)}%`;
    this.scrubberImpactMarker.style.left = `${impactPct.toFixed(2)}%`;

    this.timeCurrent.textContent = formatClock(snap.simTime);
    this.timeTotal.textContent = formatClock(snap.totalDuration);

    // Highlight active phase jump chip
    for (let i = 0; i < this.phaseJumpChips.length; i++) {
      this.phaseJumpChips[i].classList.toggle('active', snap.phase === i + 1);
    }

    if (isRecording) {
      this.setRecordingUI(true, recElapsed);
    }
  }

  private bindEvents(): void {
    this.btnPlay.addEventListener('click', () => this.cb.onTogglePlay());
    this.btnRestart.addEventListener('click', () => this.cb.onRestart());
    this.btnHideHud.addEventListener('click', () => this.toggleHud());
    this.btnDrawer.addEventListener('click', () => this.toggleDrawer());

    this.btnDirector.addEventListener('click', () => {
      const active = this.btnDirector.classList.contains('active');
      this.cb.onCameraPreset(active ? 'wide' : 'director');
    });

    this.btnAudio.addEventListener('click', () => {
      const enabled = this.cb.onToggleAudio();
      this.btnAudio.classList.toggle('active', enabled);
      this.btnAudioLabel.textContent = enabled ? 'AUDIO ON' : 'AUDIO OFF';
    });

    this.btnRecord.addEventListener('click', () => {
      const rec = this.cb.onToggleRecord();
      this.setRecordingUI(rec, 0);
    });

    // Physics sliders
    this.sliderSpeed.addEventListener('input', () => {
      const v = parseFloat(this.sliderSpeed.value);
      this.valSpeed.textContent = `${v.toFixed(1)} km/s`;
      this.cb.onPhysicsChange({ approachSpeedKms: v });
    });

    this.sliderAngle.addEventListener('input', () => {
      const v = parseFloat(this.sliderAngle.value);
      this.valAngle.textContent = `${Math.round(v)}°`;
      this.cb.onPhysicsChange({ impactAngleDeg: v });
    });

    // Time-scale slider & slow-mo preset pills
    this.sliderTimescale.addEventListener('input', () => {
      const v = parseFloat(this.sliderTimescale.value);
      this.setTimeScaleUI(v);
      this.cb.onTimeScaleChange(v);
    });

    for (const pill of this.speedPills) {
      pill.addEventListener('click', () => {
        const v = parseFloat(pill.dataset.speed || '1');
        this.setTimeScaleUI(v);
        this.cb.onTimeScaleChange(v);
      });
    }

    // Camera presets
    for (const btn of this.presetBtns) {
      btn.addEventListener('click', () => {
        const preset = (btn.dataset.preset || 'director') as CameraPresetId;
        this.cb.onCameraPreset(preset);
      });
    }

    // Quality presets
    for (const btn of this.qualityBtns) {
      btn.addEventListener('click', () => {
        const q = (btn.dataset.quality || 'ultra') as QualityPresetId;
        this.cb.onQualityChange(q);
      });
    }

    // Phase quick-jump chips above scrubber (dynamically aligned to live physical phase timestamps!)
    this.phaseJumpChips.forEach((chip, idx) => {
      chip.addEventListener('click', () => {
        const m = this.lastMilestones;
        let targetSec = 2.0;
        if (idx === 0) {
          targetSec = 1.5;
        } else if (idx === 1) {
          // Deep Roche showcase (S-curved L1 bridge, fracturing continents & lifting slabs!)
          targetSec = m.roche + (m.impact - m.roche) * 0.66;
        } else if (idx === 2) {
          // Right at hypervelocity contact & expanding shock dome
          targetSec = m.impact + 0.85;
        } else {
          // Phase IV molten synestia & Keplerian debris ring
          targetSec = m.post + 8.5;
        }
        const p = Math.max(0, Math.min(1, targetSec / Math.max(1, m.total)));
        this.cb.onScrubStart();
        this.cb.onScrubMove(p);
        this.cb.onScrubEnd();
      });
    });

    // Smooth pointer-captured timeline scrubbing
    const calcProgress = (clientX: number): number => {
      const rect = this.scrubber.getBoundingClientRect();
      return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    };

    this.scrubber.addEventListener('pointerdown', (e: PointerEvent) => {
      this.isDraggingScrubber = true;
      this.scrubber.setPointerCapture(e.pointerId);
      this.cb.onScrubStart();
      this.cb.onScrubMove(calcProgress(e.clientX));
    });

    this.scrubber.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.isDraggingScrubber) return;
      this.cb.onScrubMove(calcProgress(e.clientX));
    });

    const endScrub = (e: PointerEvent) => {
      if (!this.isDraggingScrubber) return;
      this.isDraggingScrubber = false;
      if (this.scrubber.hasPointerCapture(e.pointerId)) {
        this.scrubber.releasePointerCapture(e.pointerId);
      }
      this.cb.onScrubEnd();
    };
    this.scrubber.addEventListener('pointerup', endScrub);
    this.scrubber.addEventListener('pointercancel', endScrub);

    // Cinema keyboard shortcuts
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      switch (e.code) {
        case 'Space':
          e.preventDefault();
          this.cb.onTogglePlay();
          break;
        case 'KeyH':
          e.preventDefault();
          this.toggleHud();
          break;
        case 'KeyR':
          e.preventDefault();
          this.cb.onRestart();
          break;
        case 'KeyD':
          e.preventDefault();
          this.btnDirector.click();
          break;
        case 'KeyM':
          e.preventDefault();
          this.btnAudio.click();
          break;
        case 'KeyC':
          e.preventDefault();
          this.toggleDrawer();
          break;
      }
    });
  }
}
