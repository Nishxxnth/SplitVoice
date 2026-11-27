/**
 * recognition.ts — Continuous tap-to-start / tap-to-stop Web Speech API wrapper.
 * Supports Chrome Android duplicate-final deduping, auto-restart on pause/no-speech/aborted,
 * optional screen Wake Lock, and a 3-minute safety cap.
 */

import type { Language } from '../types';

export interface RecognitionCallbacks {
  onTranscriptUpdate: (finalText: string, interimText: string) => void;
  onSafetyWarning?: (message: string) => void;
  onSafetyCapReached?: () => void;
  onError: (code: 'unsupported' | 'mic_denied' | 'network' | 'other', message: string) => void;
  onStateChange?: (listening: boolean) => void;
  onSpeechActivity?: (status: string) => void;
}

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getDefaultRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function isRecognitionSupported(): boolean {
  return getDefaultRecognitionCtor() !== null;
}

export function resolveRecognitionLang(lang: Language): string {
  if (lang === 'auto') return 'en-IN';
  return lang;
}

const MAX_LISTEN_MS = 3 * 60 * 1000; // 3-minute safety cap
const WARNING_LISTEN_MS = 2.5 * 60 * 1000; // 2m30s warning
const RESTART_DELAY_MS = 150;

export class VoiceRecognizer {
  private recognition: SpeechRecognitionLike | null = null;
  private ctorFactory: () => SpeechRecognitionCtor | null;
  private userWantsListening = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private safetyWarningTimer: ReturnType<typeof setTimeout> | null = null;
  private safetyCapTimer: ReturnType<typeof setTimeout> | null = null;
  private finalSegments: string[] = [];
  private lastFinalSegment = '';
  private interimText = '';
  private wakeLockSentinel: { release: () => Promise<void> } | null = null;
  private activeLang: Language = 'auto';
  private callbacks: RecognitionCallbacks | null = null;

  constructor(ctorFactory?: () => SpeechRecognitionCtor | null) {
    this.ctorFactory = ctorFactory || getDefaultRecognitionCtor;
  }

  get isListening(): boolean {
    return this.userWantsListening;
  }

  get finalTranscript(): string {
    return this.finalSegments.join(' ').replace(/\s+/g, ' ').trim();
  }

  start(lang: Language, callbacks: RecognitionCallbacks, initialFinalText = ''): void {
    const Ctor = this.ctorFactory();
    if (!Ctor) {
      callbacks.onError(
        'unsupported',
        'Speech recognition is not supported in this browser. Use the Type instead box below.',
      );
      return;
    }

    this.clearTimers();
    this.userWantsListening = true;
    this.activeLang = lang;
    this.callbacks = callbacks;
    this.finalSegments = initialFinalText.trim() ? [initialFinalText.trim()] : [];
    this.lastFinalSegment = this.finalSegments[this.finalSegments.length - 1] || '';
    this.interimText = '';

    this.acquireWakeLock();
    this.startSafetyTimers();
    this.callbacks.onStateChange?.(true);
    this.spawnInstance(Ctor);
  }

  stop(): string {
    this.userWantsListening = false;
    this.clearTimers();
    this.releaseWakeLock();

    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // ignore if already stopped
      }
      this.recognition = null;
    }

    // Preserve any unfinalized interim speech when the user taps Stop
    const leftover = this.interimText.trim();
    if (leftover && leftover.toLowerCase() !== this.lastFinalSegment.toLowerCase()) {
      this.finalSegments.push(leftover);
      this.lastFinalSegment = leftover;
    }

    this.interimText = '';
    const final = this.finalTranscript;
    this.callbacks?.onTranscriptUpdate(final, '');
    this.callbacks?.onStateChange?.(false);
    return final;
  }

  clear(): void {
    this.finalSegments = [];
    this.lastFinalSegment = '';
    this.interimText = '';
    this.callbacks?.onTranscriptUpdate('', '');
  }

  private spawnInstance(Ctor: SpeechRecognitionCtor): void {
    if (!this.userWantsListening) return;

    const rec = new Ctor();
    rec.lang = resolveRecognitionLang(this.activeLang);
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    rec.continuous = true;

    rec.onstart = () => {
      this.callbacks?.onSpeechActivity?.('Mic active — speak now');
    };

    rec.onspeechstart = () => {
      this.callbacks?.onSpeechActivity?.('Hearing speech…');
    };

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      let currentInterim = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = (result[0]?.transcript ?? '').trim();
        if (!text) continue;

        if (result.isFinal) {
          // Dedupe identical consecutive final segments (Chrome Android quirk)
          if (text.toLowerCase() !== this.lastFinalSegment.toLowerCase()) {
            this.finalSegments.push(text);
            this.lastFinalSegment = text;
          }
        } else {
          currentInterim = currentInterim ? `${currentInterim} ${text}` : text;
        }
      }

      this.interimText = currentInterim;
      this.callbacks?.onTranscriptUpdate(this.finalTranscript, this.interimText);
    };

    rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (event.error === 'no-speech' || event.error === 'aborted') {
        // Non-fatal: onend will restart if userWantsListening is still true
        return;
      }

      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.userWantsListening = false;
        this.clearTimers();
        this.releaseWakeLock();
        this.callbacks?.onStateChange?.(false);
        this.callbacks?.onError(
          'mic_denied',
          'Microphone permission denied. Please allow mic access or use the Type instead box.',
        );
        return;
      }

      if (event.error === 'network') {
        this.userWantsListening = false;
        this.clearTimers();
        this.releaseWakeLock();
        this.callbacks?.onStateChange?.(false);
        this.callbacks?.onError(
          'network',
          'Speech recognition network error. You can edit or type your expense below.',
        );
        return;
      }

      if (event.error === 'audio-capture') {
        this.userWantsListening = false;
        this.clearTimers();
        this.releaseWakeLock();
        this.callbacks?.onStateChange?.(false);
        this.callbacks?.onError(
          'other',
          'No microphone detected or mic is in use by another app. Check Windows mic settings or type below.',
        );
        return;
      }

      this.callbacks?.onError('other', `Mic error: ${event.error}. You can type below or use sample phrases.`);
    };

    rec.onend = () => {
      this.recognition = null;
      if (this.userWantsListening) {
        if (this.restartTimer) clearTimeout(this.restartTimer);
        this.restartTimer = setTimeout(() => {
          if (this.userWantsListening) {
            const NextCtor = this.ctorFactory();
            if (NextCtor) this.spawnInstance(NextCtor);
          }
        }, RESTART_DELAY_MS);
      } else {
        this.callbacks?.onStateChange?.(false);
      }
    };

    this.recognition = rec;
    try {
      rec.start();
    } catch (err) {
      this.userWantsListening = false;
      this.clearTimers();
      this.releaseWakeLock();
      this.callbacks?.onStateChange?.(false);
      this.callbacks?.onError('other', err instanceof Error ? err.message : 'Failed to start mic');
    }
  }

  private startSafetyTimers(): void {
    this.safetyWarningTimer = setTimeout(() => {
      if (this.userWantsListening) {
        this.callbacks?.onSafetyWarning?.(
          'Listening for 2.5 minutes — mic will auto-stop at 3 minutes.',
        );
      }
    }, WARNING_LISTEN_MS);

    this.safetyCapTimer = setTimeout(() => {
      if (this.userWantsListening) {
        this.stop();
        this.callbacks?.onSafetyCapReached?.();
      }
    }, MAX_LISTEN_MS);
  }

  private clearTimers(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.safetyWarningTimer) {
      clearTimeout(this.safetyWarningTimer);
      this.safetyWarningTimer = null;
    }
    if (this.safetyCapTimer) {
      clearTimeout(this.safetyCapTimer);
      this.safetyCapTimer = null;
    }
  }

  private acquireWakeLock(): void {
    try {
      const nav = typeof navigator !== 'undefined' ? (navigator as unknown as {
        wakeLock?: { request: (type: string) => Promise<{ release: () => Promise<void> }> };
      }) : null;
      if (nav?.wakeLock?.request) {
        nav.wakeLock
          .request('screen')
          .then((sentinel) => {
            if (this.userWantsListening) {
              this.wakeLockSentinel = sentinel;
            } else {
              sentinel.release().catch(() => {});
            }
          })
          .catch(() => {});
      }
    } catch {
      // Wake Lock optional
    }
  }

  private releaseWakeLock(): void {
    if (this.wakeLockSentinel) {
      this.wakeLockSentinel.release().catch(() => {});
      this.wakeLockSentinel = null;
    }
  }
}
