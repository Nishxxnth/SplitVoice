/**
 * recorder.ts — MediaRecorder wrapper with echoCancellation, noiseSuppression, autoGainControl,
 * low-level warning, silence-based chunk splitting for short-limit providers, and 3-min cap.
 */

export interface RecordedAudio {
  base64: string;
  mimeType: string;
  durationSeconds: number;
}

export interface RecorderCallbacks {
  onLevel?: (level: number) => void;
  onLowLevelWarning?: (message: string) => void;
  onTick?: (seconds: number) => void;
  onChunk?: (audio: RecordedAudio) => void;
  onSafetyCap?: (audio: RecordedAudio) => void;
  onError?: (message: string) => void;
  chunkMaxSeconds?: number;
}

const MAX_RECORD_SECONDS = 180; // 3 minutes

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mt of candidates) {
    if (MediaRecorder.isTypeSupported(mt)) return mt;
  }
  return '';
}

export function isMediaRecorderSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export class AudioRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: BlobPart[] = [];
  private startTime = 0;
  private chunkStartTime = 0;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private animFrame: number | null = null;
  private audioCtx: AudioContext | null = null;
  private mimeType = 'audio/webm';
  private callbacks: RecorderCallbacks = {};
  private stopResolver: ((audio: RecordedAudio) => void) | null = null;
  private lastNonLowTime = 0;
  private lowLevelWarned = false;
  private currentLevel = 0;
  private splittingChunk = false;

  async start(callbacks: RecorderCallbacks): Promise<void> {
    if (!isMediaRecorderSupported()) {
      callbacks.onError?.('MediaRecorder is not supported in this browser.');
      return;
    }

    this.callbacks = callbacks;
    this.chunks = [];
    this.lowLevelWarned = false;

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch {
      callbacks.onError?.('Microphone permission denied or no mic found.');
      return;
    }

    this.mimeType = pickSupportedMimeType() || 'audio/webm';
    this.startTime = Date.now();
    this.lastNonLowTime = this.startTime;
    this.spawnMediaRecorder();
    this.startMeter();

    this.tickTimer = setInterval(() => {
      const now = Date.now();
      const elapsed = Math.floor((now - this.startTime) / 1000);
      const chunkElapsed = (now - this.chunkStartTime) / 1000;
      this.callbacks.onTick?.(elapsed);

      if (!this.lowLevelWarned && elapsed >= 3 && now - this.lastNonLowTime >= 3000) {
        this.lowLevelWarned = true;
        this.callbacks.onLowLevelWarning?.(
          'Audio level is very low — check your mic or speak closer.',
        );
      }

      // Split at silence if provider has a short clip limit (e.g. 25s for Sarvam)
      const chunkLimit = this.callbacks.chunkMaxSeconds ?? 0;
      if (
        chunkLimit > 0 &&
        chunkElapsed >= chunkLimit &&
        this.currentLevel < 0.05 &&
        this.mediaRecorder?.state === 'recording'
      ) {
        this.splittingChunk = true;
        this.mediaRecorder.stop();
        return;
      }

      if (elapsed >= MAX_RECORD_SECONDS && this.mediaRecorder?.state === 'recording') {
        this.mediaRecorder.stop();
      }
    }, 500);
  }

  private spawnMediaRecorder(): void {
    if (!this.stream) return;
    const options = this.mimeType ? { mimeType: this.mimeType } : undefined;
    const mr = new MediaRecorder(this.stream, options);
    this.mediaRecorder = mr;
    this.chunks = [];
    this.chunkStartTime = Date.now();

    mr.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    mr.onstop = async () => {
      const durationSeconds = Math.max(0.1, (Date.now() - this.chunkStartTime) / 1000);
      const blob = new Blob(this.chunks, { type: this.mimeType });
      const base64 = await this.blobToBase64(blob);
      const result: RecordedAudio = {
        base64,
        mimeType: this.mimeType,
        durationSeconds,
      };

      if (this.splittingChunk) {
        this.splittingChunk = false;
        this.callbacks.onChunk?.(result);
        this.spawnMediaRecorder();
        return;
      }

      this.cleanup();
      if (this.stopResolver) {
        this.stopResolver(result);
        this.stopResolver = null;
      } else {
        this.callbacks.onSafetyCap?.(result);
      }
    };

    mr.start(250);
  }

  stop(): Promise<RecordedAudio | null> {
    this.splittingChunk = false;
    if (!this.mediaRecorder || this.mediaRecorder.state !== 'recording') {
      this.cleanup();
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      this.stopResolver = resolve;
      this.mediaRecorder?.stop();
    });
  }

  private startMeter(): void {
    try {
      if (!this.stream || typeof AudioContext === 'undefined') return;
      const ctx = new AudioContext();
      this.audioCtx = ctx;
      const src = ctx.createMediaStreamSource(this.stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const loop = () => {
        if (!this.mediaRecorder || this.mediaRecorder.state !== 'recording') return;
        analyser.getByteTimeDomainData(data);
        let maxDev = 0;
        for (let i = 0; i < data.length; i++) {
          const dev = Math.abs(data[i] - 128) / 128;
          if (dev > maxDev) maxDev = dev;
        }
        const level = Math.min(1, maxDev * 2.5);
        this.currentLevel = level;
        if (level >= 0.03) {
          this.lastNonLowTime = Date.now();
        }
        this.callbacks.onLevel?.(level);
        this.animFrame = requestAnimationFrame(loop);
      };
      this.animFrame = requestAnimationFrame(loop);
    } catch {
      // Level meter optional
    }
  }

  private cleanup(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.animFrame !== null) {
      cancelAnimationFrame(this.animFrame);
      this.animFrame = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.mediaRecorder = null;
  }

  private blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const dataUrl = String(reader.result || '');
        resolve(dataUrl.split(',')[1] || '');
      };
      reader.onerror = () => reject(new Error('Failed to read audio'));
      reader.readAsDataURL(blob);
    });
  }
}
