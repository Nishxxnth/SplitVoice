/**
 * stt.ts — Server-side Speech-to-Text provider interface & implementations
 * (Gemini audio, Sarvam REST speech-to-text, Browser fallback).
 */

export type SttLanguage = 'auto' | 'ta' | 'hi' | 'en';

export interface SttResult {
  transcript: string;
  detected_language: string;
  provider: string;
}

export interface SttProvider {
  name: string;
  transcribe(
    audioBuffer: Buffer,
    mimeType: string,
    language: SttLanguage,
    durationSeconds?: number,
    members?: string[],
  ): Promise<SttResult>;
}

const SARVAM_MAX_SECONDS = 30;

function mapSarvamLang(lang: SttLanguage): string {
  switch (lang) {
    case 'ta': return 'ta-IN';
    case 'hi': return 'hi-IN';
    case 'en': return 'en-IN';
    default: return 'unknown';
  }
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
    const model = process.env.LLM_STAGE_A_MODEL || process.env.LLM_MODEL || 'gemini-2.5-flash-lite';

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
                  mimeType: mimeType || 'audio/webm',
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
  ): Promise<SttResult> {
    const apiKey = process.env.SARVAM_API_KEY;
    if (!apiKey) {
      throw new Error('SARVAM_API_KEY not set');
    }

    if (durationSeconds !== undefined && durationSeconds > SARVAM_MAX_SECONDS) {
      // Fallback to Gemini if available when clip exceeds Sarvam's 30s limit
      if (process.env.LLM_API_KEY) {
        return new GeminiSttProvider().transcribe(audioBuffer, mimeType, language, durationSeconds, members);
      }
      throw new Error(
        `Sarvam sync REST limit is ${SARVAM_MAX_SECONDS}s per clip (recorded ${Math.round(durationSeconds)}s). Please record a shorter clip or use Gemini STT.`,
      );
    }

    const form = new FormData();
    const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType || 'audio/webm' });
    form.append('file', blob, `recording.${ext}`);
    form.append('model', 'saaras:v4');
    form.append('language_code', mapSarvamLang(language));

    const response = await fetch('https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      headers: {
        'api-subscription-key': apiKey,
      },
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
    };
  }
}

export function selectSttProvider(): { provider: SttProvider | null; mode: 'gemini' | 'sarvam' | 'browser'; reason?: string } {
  const configured = (process.env.STT_PROVIDER || '').toLowerCase();

  if (configured === 'sarvam') {
    if (!process.env.SARVAM_API_KEY) {
      return { provider: null, mode: 'browser', reason: 'SARVAM_API_KEY not set' };
    }
    return { provider: new SarvamSttProvider(), mode: 'sarvam' };
  }

  if (configured === 'gemini' || (!configured && process.env.LLM_API_KEY && (process.env.LLM_BASE_URL || '').includes('generativelanguage.googleapis.com'))) {
    if (!process.env.LLM_API_KEY) {
      return { provider: null, mode: 'browser', reason: 'LLM_API_KEY not set' };
    }
    return { provider: new GeminiSttProvider(), mode: 'gemini' };
  }

  return { provider: null, mode: 'browser', reason: 'STT_PROVIDER is browser or no server key set' };
}
