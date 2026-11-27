/**
 * synthesis.ts — TtsProvider interface + BrowserTts implementation with voiceschanged support.
 */

import type { Language } from '../types';

export interface SpeakResult {
  spoken: boolean;
  usedFallbackEnglish: boolean;
  notice?: string;
}

export interface TtsProvider {
  speak(text: string, lang: Language, onEnd?: () => void): SpeakResult;
}

let lastSpokenText = '';
let lastSpokenLang: Language = 'en-IN';

export function isSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function getLastSpoken(): { text: string; lang: Language } {
  return { text: lastSpokenText, lang: lastSpokenLang };
}

export class BrowserTts implements TtsProvider {
  private cachedVoices: SpeechSynthesisVoice[] = [];
  private listenerAttached = false;

  constructor() {
    this.initVoices();
  }

  private initVoices(): void {
    if (!isSynthesisSupported()) return;
    this.cachedVoices = window.speechSynthesis.getVoices();
    if (!this.listenerAttached && typeof window.speechSynthesis.addEventListener === 'function') {
      this.listenerAttached = true;
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        this.cachedVoices = window.speechSynthesis.getVoices();
      });
    }
  }

  private getVoices(): SpeechSynthesisVoice[] {
    if (!isSynthesisSupported()) return [];
    const live = window.speechSynthesis.getVoices();
    if (live.length > 0) this.cachedVoices = live;
    return this.cachedVoices;
  }

  private pickVoice(lang: string): { voice: SpeechSynthesisVoice | null; fallbackEnglish: boolean } {
    const voices = this.getVoices();
    const target = lang === 'auto' ? 'en-IN' : lang;
    const prefix = target.split('-')[0].toLowerCase();

    if (voices.length === 0) {
      return { voice: null, fallbackEnglish: prefix !== 'en' };
    }

    const exact = voices.find((v) => v.lang.toLowerCase() === target.toLowerCase());
    if (exact) return { voice: exact, fallbackEnglish: false };

    const partial = voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
    if (partial) return { voice: partial, fallbackEnglish: false };

    const enVoice =
      voices.find((v) => v.lang.toLowerCase() === 'en-in') ||
      voices.find((v) => v.lang.toLowerCase().startsWith('en')) ||
      voices[0] ||
      null;

    return {
      voice: enVoice,
      fallbackEnglish: prefix !== 'en',
    };
  }

  speak(text: string, lang: Language = 'en-IN', onEnd?: () => void): SpeakResult {
    lastSpokenText = text;
    lastSpokenLang = lang;

    if (!isSynthesisSupported() || !text.trim()) {
      onEnd?.();
      return { spoken: false, usedFallbackEnglish: false };
    }

    window.speechSynthesis.cancel();

    const effectiveLang = lang === 'auto' ? 'en-IN' : lang;
    const { voice, fallbackEnglish } = this.pickVoice(effectiveLang);

    const utterance = new SpeechSynthesisUtterance(text);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = fallbackEnglish ? 'en-IN' : effectiveLang;
    }
    utterance.rate = 1.0;

    if (onEnd) {
      utterance.onend = () => onEnd();
      utterance.onerror = () => onEnd();
    }

    window.speechSynthesis.speak(utterance);

    return {
      spoken: true,
      usedFallbackEnglish: fallbackEnglish,
      notice: fallbackEnglish
        ? `No ${effectiveLang} voice installed — speaking in English and showing text.`
        : undefined,
    };
  }
}

export const defaultTts: TtsProvider = new BrowserTts();

export function speak(
  text: string,
  lang: Language = 'en-IN',
  onEnd?: () => void,
): SpeakResult {
  return defaultTts.speak(text, lang, onEnd);
}

export function replayLast(onEnd?: () => void): SpeakResult {
  if (!lastSpokenText) {
    return { spoken: false, usedFallbackEnglish: false };
  }
  return defaultTts.speak(lastSpokenText, lastSpokenLang, onEnd);
}

export function stopSpeaking(): void {
  if (isSynthesisSupported()) {
    window.speechSynthesis.cancel();
  }
}
