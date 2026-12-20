/**
 * One-click 60fps HD WebM Canvas Video Exporter via MediaRecorder API.
 */
export class VideoExporter {
  private readonly canvas: HTMLCanvasElement;
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private recording = false;
  private startTimeMs = 0;

  public onStateChange?: (recording: boolean, elapsedSec: number) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  public isRecording(): boolean {
    return this.recording;
  }

  public getElapsedSeconds(): number {
    return this.recording ? (performance.now() - this.startTimeMs) / 1000 : 0;
  }

  public toggle(): boolean {
    if (this.recording) {
      this.stop();
      return false;
    }
    return this.start();
  }

  public start(): boolean {
    if (this.recording || typeof MediaRecorder === 'undefined') return false;
    try {
      const stream = this.canvas.captureStream(60);
      const mimeCandidates = [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm'
      ];
      const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const options: MediaRecorderOptions = mimeType
        ? { mimeType, videoBitsPerSecond: 18_000_000 }
        : { videoBitsPerSecond: 18_000_000 };

      const rec = new MediaRecorder(stream, options);
      this.chunks = [];
      rec.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          this.chunks.push(ev.data);
        }
      };
      rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: mimeType || 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        a.href = url;
        a.download = `terracide-earth-collision-60fps-${stamp}.webm`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        this.chunks = [];
        this.recording = false;
        this.onStateChange?.(false, 0);
      };

      rec.start(250);
      this.recorder = rec;
      this.recording = true;
      this.startTimeMs = performance.now();
      this.onStateChange?.(true, 0);
      return true;
    } catch (err) {
      console.error('Failed to start HD video recording:', err);
      this.recording = false;
      this.onStateChange?.(false, 0);
      return false;
    }
  }

  public stop(): void {
    if (this.recorder && this.recording) {
      try {
        this.recorder.stop();
      } catch {
        this.recording = false;
        this.onStateChange?.(false, 0);
      }
    }
  }
}
