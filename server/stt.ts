/**
 * stt.ts — Pluggable Speech-to-Text providers:
 *   sarvam, gemini, elevenlabs, indicconformer, browser
 * Supports per-language overrides (STT_PROVIDER_TA, STT_PROVIDER_HI).
 */

export type SttLanguage = 'auto' | 'ta' | 'hi' | 'en';
export type SarvamMode = 'transcribe' | 'codemix' | 'translate' | 'verbatim' | 'translit';

export interface SttOptions {
  mode?: SarvamMode;
}

export interface SttResult {
  transcript: string;
  detected_language: string;
  provider: string;
  mode?: string;
}

export interface SttProvider {
  name: string;
  transcribe(
    audioBuffer: Buffer,
    mimeType: string,
    language: SttLanguage,
    durationSeconds?: number,
    members?: string[],
    options?: SttOptions,
  ): Promise<SttResult>;
}

const SARVAM_MAX_SECONDS = 30;
export const SARVAM_MODES: SarvamMode[] = ['codemix', 'transcribe', 'translate', 'verbatim', 'translit'];

function mapSarvamLang(lang: SttLanguage): string {
  switch (lang) {
    case 'ta': return 'ta-IN';
    case 'hi': return 'hi-IN';
    case 'en': return 'en-IN';
    default: return 'unknown';
  }
}

function getFileExt(mimeType: string): string {
  if (mimeType.includes('wav')) return 'wav';
  if (mimeType.includes('mp4')) return 'mp4';
  if (mimeType.includes('ogg')) return 'ogg';
  return 'webm';
}

export class GeminiSttProvider implements SttProvider {
  name = 'gemini';

  async transcribe(
    audioBuffer: Buffer,
    mimeType: string,
    language: SttLanguage,
    _durationSeconds?: number,
    members: string[] = [],
  ): Promise<SttResult> {
    const apiKey = process.env.LLM_API_KEY;
    const baseUrl = (process.env.LLM_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    const model =
      process.env.STT_GEMINI_MODEL ||
      process.env.LLM_STAGE_A_MODEL ||
      process.env.LLM_MODEL ||
      'gemini-2.5-flash-lite';

    if (!apiKey) {
      throw new Error('LLM_API_KEY not set');
    }

    const memberHints = members.length > 0 ? members.join(', ') : 'You, Karthik, Arun, Priya';
    const prompt = [
      'Transcribe exactly what was said.',
      'Keep English words (such as split, equal, dinner, hotel, cab, auto, skip, ratio, share) in Latin script; use Tamil or Devanagari script for everything else.',
      'Do not translate or summarise.',
      `Use these member names as spelling hints: ${memberHints}.`,
      `Language hint: ${language}.`,
      'Return ONLY valid JSON: {"transcript": "...", "detected_language": "ta|hi|en"}',
    ].join(' ');

    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: mimeType || 'audio/wav',
                  data: audioBuffer.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Gemini STT failed: ${response.status}`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('Invalid JSON from Gemini STT');
    const parsed = JSON.parse(jsonMatch[0]) as { transcript?: string; detected_language?: string };

    return {
      transcript: (parsed.transcript || '').trim(),
      detected_language: parsed.detected_language || language,
      provider: 'gemini',
    };
  }
}

export class SarvamSttProvider implements SttProvider {
  name = 'sarvam';

  async transcribe(
    audioBuffer: Buffer,
    mimeType: string,
    language: SttLanguage,
    durationSeconds?: number,
    members: string[] = [],
    options?: SttOptions,
  ): Promise<SttResult> {
    const apiKey = process.env.SARVAM_API_KEY;
    if (!apiKey) {
      throw new Error('SARVAM_API_KEY not set');
    }

    if (durationSeconds !== undefined && durationSeconds > SARVAM_MAX_SECONDS) {
      if (process.env.LLM_API_KEY) {
        return new GeminiSttProvider().transcribe(audioBuffer, mimeType, language, durationSeconds, members);
      }
      throw new Error(
        `Sarvam sync REST limit is ${SARVAM_MAX_SECONDS}s per clip (recorded ${Math.round(durationSeconds)}s).`,
      );
    }

    const mode = options?.mode || (process.env.SARVAM_MODE as SarvamMode) || 'codemix';
    const form = new FormData();
    const ext = getFileExt(mimeType);
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType || 'audio/wav' });

    form.append('file', blob, `recording.${ext}`);
    form.append('model', 'saaras:v4');
    form.append('mode', mode);
    form.append('language_code', mapSarvamLang(language));

    // Up to 50 keyterms, max 64 chars each
    const keyterms = members
      .map((m) => m.trim())
      .filter((m) => m.length > 0 && m.length <= 64)
      .slice(0, 50);
    if (keyterms.length > 0) {
      form.append('keyterms', JSON.stringify(keyterms));
    }

    const response = await fetch('https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      headers: { 'api-subscription-key': apiKey },
      body: form,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`Sarvam STT failed (${response.status}): ${errText}`);
    }

    const data = (await response.json()) as {
      transcript?: string;
      language_code?: string;
    };

    return {
      transcript: (data.transcript || '').trim(),
      detected_language: data.language_code || mapSarvamLang(language),
      provider: 'sarvam',
      mode,
    };
  }
}

export class ElevenLabsSttProvider implements SttProvider {
  name = 'elevenlabs';

  async transcribe(
    audioBuffer: Buffer,
    mimeType: string,
    language: SttLanguage,
  ): Promise<SttResult> {
    const apiKey = process.env.ELEVENLABS_API_KEY;
    if (!apiKey) {
      throw new Error('ELEVENLABS_API_KEY not set');
    }

    const modelId = process.env.ELEVENLABS_STT_MODEL || 'scribe_v3';
    const form = new FormData();
    const ext = getFileExt(mimeType);
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType || 'audio/wav' });

    form.append('file', blob, `recording.${ext}`);
    form.append('model_id', modelId);
    if (language !== 'auto') {
      form.append('language_code', language);
    }

    const response = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: form,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`ElevenLabs STT failed (${response.status}): ${errText}`);
    }

    const data = (await response.json()) as {
      text?: string;
      language_code?: string;
    };

    return {
      transcript: (data.text || '').trim(),
      detected_language: data.language_code || language,
      provider: 'elevenlabs',
    };
  }
}

export class IndicConformerSttProvider implements SttProvider {
  name = 'indicconformer';

  async transcribe(
    audioBuffer: Buffer,
    mimeType: string,
    language: SttLanguage,
  ): Promise<SttResult> {
    const baseUrl = (process.env.INDICCONFORMER_URL || 'http://stt-local:8000').replace(/\/+$/, '');
    const form = new FormData();
    const ext = getFileExt(mimeType);
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType || 'audio/wav' });

    form.append('file', blob, `recording.${ext}`);
    form.append('language', language === 'auto' ? 'hi' : language);

    const response = await fetch(`${baseUrl}/transcribe`, {
      method: 'POST',
      body: form,
    });

    if (!response.ok) {
      throw new Error(`IndicConformer STT failed (${response.status})`);
    }

    const data = (await response.json()) as { transcript?: string; language?: string };
    return {
      transcript: (data.transcript || '').trim(),
      detected_language: data.language || language,
      provider: 'indicconformer',
    };
  }
}

export function createProviderByName(name: string): SttProvider | null {
  switch (name.toLowerCase()) {
    case 'sarvam':
      return process.env.SARVAM_API_KEY ? new SarvamSttProvider() : null;
    case 'gemini':
      return process.env.LLM_API_KEY ? new GeminiSttProvider() : null;
    case 'elevenlabs':
      return process.env.ELEVENLABS_API_KEY ? new ElevenLabsSttProvider() : null;
    case 'indicconformer':
      return process.env.INDICCONFORMER_URL ? new IndicConformerSttProvider() : null;
    default:
      return null;
  }
}

export function selectSttProvider(language: SttLanguage = 'auto'): {
  provider: SttProvider | null;
  mode: string;
  reason?: string;
} {
  let override = '';
  if (language === 'ta' && process.env.STT_PROVIDER_TA) {
    override = process.env.STT_PROVIDER_TA;
  } else if (language === 'hi' && process.env.STT_PROVIDER_HI) {
    override = process.env.STT_PROVIDER_HI;
  }

  const configured = (override || process.env.STT_PROVIDER || '').toLowerCase();

  if (configured && configured !== 'browser') {
    const p = createProviderByName(configured);
    if (p) return { provider: p, mode: configured };
    return { provider: null, mode: 'browser', reason: `${configured} key/URL not set` };
  }

  // Auto-detect Gemini if no explicit STT_PROVIDER and Gemini key is set
  if (!configured && process.env.LLM_API_KEY && (process.env.LLM_BASE_URL || '').includes('generativelanguage.googleapis.com')) {
    return { provider: new GeminiSttProvider(), mode: 'gemini' };
  }

  return { provider: null, mode: 'browser', reason: 'STT_PROVIDER is browser or no server key set' };
}

export function listConfiguredSttProviders(): string[] {
  const list: string[] = [];
  if (process.env.SARVAM_API_KEY) list.push('sarvam');
  if (process.env.LLM_API_KEY) list.push('gemini');
  if (process.env.ELEVENLABS_API_KEY) list.push('elevenlabs');
  if (process.env.INDICCONFORMER_URL) list.push('indicconformer');
  return list;
}
