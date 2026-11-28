/**
 * recorder.ts — MediaRecorder wrapper with echoCancellation, noiseSuppression, autoGainControl,
 * 16 kHz mono WAV encoding (falling back to webm/opus), low-level warning, and silence chunking.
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

/** Encode Float32 PCM samples at 16 kHz mono into a standard 16-bit WAV ArrayBuffer. */
function encodePcmToWav16k(samples: Float32Array, sampleRate = 16000): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function convertBlobTo16kMonoWav(blob: Blob): Promise<{ base64: string; mimeType: string }> {
  if (typeof AudioContext === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    throw new Error('OfflineAudioContext unavailable');
  }

  const rawBuf = await blob.arrayBuffer();
  const decodeCtx = new AudioContext();
  try {
    const decoded = await decodeCtx.decodeAudioData(rawBuf.slice(0));
    const targetRate = 16000;
    const targetLength = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, targetLength, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    const pcm = rendered.getChannelData(0);
    const wavBuf = encodePcmToWav16k(pcm, targetRate);
    return { base64: arrayBufferToBase64(wavBuf), mimeType: 'audio/wav' };
  } finally {
    decodeCtx.close().catch(() => {});
  }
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

      let base64: string;
      let outMime: string;
      try {
        const wav = await convertBlobTo16kMonoWav(blob);
        base64 = wav.base64;
        outMime = wav.mimeType;
      } catch {
        base64 = await this.blobToBase64(blob);
        outMime = this.mimeType;
      }

      const result: RecordedAudio = {
        base64,
        mimeType: outMime,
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
