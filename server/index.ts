import express from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { selectSttProvider, type SttLanguage } from './stt.js';

// Load .env if present (without overriding existing environment variables)
try {
  const envPath = path.resolve('.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim();
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
} catch {
  // Ignore .env read errors
}

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

app.use(express.json({ limit: '16mb' }));
app.use(express.static(path.resolve('dist')));

const STAGE_A_TIMEOUT_MS = 8000;
const STAGE_B_TIMEOUT_MS = 20000;

async function callLLMText(
  systemPrompt: string,
  userContent: string,
  modelOverride?: string,
  timeoutMs = STAGE_A_TIMEOUT_MS,
  responseSchema?: Record<string, unknown>,
): Promise<string> {
  const baseUrl = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const apiKey = process.env.LLM_API_KEY;
  const model = modelOverride || process.env.LLM_MODEL || 'gpt-4o-mini';

  if (!apiKey) throw new Error('LLM_API_KEY not set');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const isGeminiNative =
      baseUrl.includes('generativelanguage.googleapis.com') &&
      !baseUrl.endsWith('/openai');

    if (isGeminiNative) {
      const geminiUrl = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
      const generationConfig: Record<string, unknown> = {
        temperature: 0,
        maxOutputTokens: 1000,
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingBudget: 0 },
      };
      if (responseSchema) {
        generationConfig.responseSchema = responseSchema;
      }

      const response = await fetch(geminiUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userContent}` }] }],
          generationConfig,
        }),
      });
      if (!response.ok) throw new Error(`Gemini API error: ${response.status}`);
      const data = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error('Empty Gemini response');
      return text;
    }

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        temperature: 0,
        max_tokens: 900,
      }),
    });
    if (!response.ok) throw new Error(`LLM API error: ${response.status}`);
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new Error('Empty LLM response');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function callLLMVision(
  systemPrompt: string,
  imageBase64: string,
  mimeType = 'image/jpeg',
): Promise<string> {
  const baseUrl = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_VISION_MODEL || process.env.LLM_MODEL || 'gpt-4o-mini';

  if (!apiKey) throw new Error('LLM_API_KEY not set');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const isGeminiNative =
      baseUrl.includes('generativelanguage.googleapis.com') &&
      !baseUrl.endsWith('/openai');

    if (isGeminiNative) {
      const geminiUrl = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
      const response = await fetch(geminiUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: systemPrompt },
                { inlineData: { mimeType, data: imageBase64 } },
              ],
            },
          ],
          generationConfig: { temperature: 0, maxOutputTokens: 1200 },
        }),
      });
      if (!response.ok) throw new Error(`Gemini Vision error: ${response.status}`);
      const data = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error('Empty Gemini Vision response');
      return text;
    }

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Extract the receipt JSON.' },
              { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
            ],
          },
        ],
        temperature: 0,
        max_tokens: 1200,
      }),
    });
    if (!response.ok) throw new Error(`LLM Vision error: ${response.status}`);
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new Error('Empty LLM Vision response');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

// Health check
app.get('/api/health', (_req, res) => {
  const stt = selectSttProvider();
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    llm_configured: !!process.env.LLM_API_KEY,
    vision_configured: !!(process.env.LLM_API_KEY && (process.env.LLM_VISION_MODEL || process.env.LLM_MODEL)),
    sarvam_configured: !!process.env.SARVAM_API_KEY,
    stt_provider: stt.mode,
  });
});

// ====== POST /api/transcribe ======
const transcribeReqSchema = z.object({
  audioBase64: z.string().min(1),
  mimeType: z.string().optional().default('audio/webm'),
  language: z.enum(['auto', 'ta', 'hi', 'en']).optional().default('auto'),
  durationSeconds: z.number().nonnegative().optional(),
  members: z.array(z.string()).optional().default([]),
});

app.post('/api/transcribe', async (req, res) => {
  const selection = selectSttProvider();
  if (!selection.provider) {
    res.status(501).json({
      error: selection.reason || 'STT key not set',
      fallback: 'browser',
      provider: 'browser',
    });
    return;
  }

  const parsed = transcribeReqSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid audio payload', details: parsed.error.issues });
    return;
  }

  const { audioBase64, mimeType, language, durationSeconds, members } = parsed.data;
  const audioBuffer = Buffer.from(audioBase64, 'base64');

  try {
    const result = await selection.provider.transcribe(
      audioBuffer,
      mimeType,
      language as SttLanguage,
      durationSeconds,
      members,
    );
    // Log metadata only — never store audio
    console.log(
      `[STT] provider=${result.provider} language=${language} detected=${result.detected_language} duration=${durationSeconds?.toFixed(1) ?? '?'}s`,
    );
    res.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Transcription failed';
    res.status(502).json({ error: message, fallback: 'browser' });
  }
});

// ====== POST /api/parse ======
const parseRequestSchema = z.object({
  transcript: z.string().min(1),
  language: z.string().optional(),
  ledger: z.enum(['personal', 'group']).optional().default('group'),
  members: z.union([
    z.array(z.string()),
    z.array(z.object({ name: z.string(), aliases: z.array(z.string()).default([]) })),
  ]),
  today: z.string().optional(),
});

const splitRuleSchema = z.object({
  type: z.enum(['fraction', 'percent', 'exact', 'shares', 'equal_rest']),
  member: z.string().optional(),
  members: z.array(z.string()).optional(),
  value: z.number().optional(),
});

const llmEntrySchema = z.object({
  description: z.string().min(1),
  category: z.enum([
    'Food', 'Transport', 'Groceries', 'Rent', 'Bills',
    'Shopping', 'Health', 'Entertainment', 'Travel', 'Education', 'Other',
  ]).default('Other'),
  total_rupees: z.number().nonnegative(),
  payers: z.array(
    z.object({
      member: z.string(),
      amount_rupees: z.union([z.number().nonnegative(), z.literal('all')]),
    }),
  ).default([]),
  participants: z.array(z.string()).default([]),
  exclusions: z.array(z.string()).default([]),
  split_rules: z.array(splitRuleSchema).default([]),
  ambiguities: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1).default(0.9),
});

const llmResponseSchema = z.object({
  intent: z.enum([
    'add_expense', 'personal_expense', 'undo', 'edit_share', 'explain',
    'who_to_pay', 'show_balances', 'mark_paid', 'confirm', 'reject',
    'create_group', 'add_member', 'remove_member', 'switch_group', 'list_members', 'unknown',
  ]),
  entries: z.array(llmEntrySchema).default([]),
  confidence: z.number().min(0).max(1),
  ambiguities: z.array(z.string()).default([]),
  group_name: z.string().optional(),
  member_names: z.array(z.string()).optional(),
});

app.post('/api/parse', async (req, res) => {
  if (!process.env.LLM_API_KEY) {
    res.status(501).json({ error: 'LLM_API_KEY not set', fallback: true });
    return;
  }

  const parsedReq = parseRequestSchema.safeParse(req.body);
  if (!parsedReq.success) {
    res.status(400).json({ error: 'Invalid request', details: parsedReq.error.issues });
    return;
  }

  const { transcript, language, ledger, members, today } = parsedReq.data;
  const memberNames = members.map((m) => (typeof m === 'string' ? m : m.name));
  const memberDesc = members
    .map((m) => (typeof m === 'string' ? m : `${m.name}${m.aliases.length ? ` (aliases: ${m.aliases.join(', ')})` : ''}`))
    .join(', ');

  const systemPrompt = `You convert expense speech in Tamil, Hindi, Tanglish, Hinglish or English (including Tamil-script transliterations of English words such as டின்னர் -> Dinner, ஹோட்டல் -> Hotel, கேப் -> Cab, ஆட்டோ -> Auto) into JSON only.
Ledger mode: ${ledger}
Allowed members (resolve names & aliases ONLY against this list): ${memberDesc || 'You'}
Language hint: ${language || 'auto'}
Today: ${today || new Date().toISOString().slice(0, 10)}

NEVER do arithmetic. Output plain numbers as stated. First-person ("I", "me", "naan", "maine", "நான்", "मैं", "मैंने") maps to "${memberNames[0] || 'You'}".

Output JSON schema:
{
  "intent": "add_expense"|"personal_expense"|"undo"|"edit_share"|"explain"|"who_to_pay"|"show_balances"|"mark_paid"|"confirm"|"reject"|"create_group"|"add_member"|"remove_member"|"switch_group"|"list_members"|"unknown",
  "entries": [
    {
      "description": string,
      "category": "Food"|"Transport"|"Groceries"|"Rent"|"Bills"|"Shopping"|"Health"|"Entertainment"|"Travel"|"Education"|"Other",
      "total_rupees": number,
      "payers": [{"member": string, "amount_rupees": number | "all"}],
      "participants": string[],
      "exclusions": string[],
      "split_rules": [{"type": "fraction"|"percent"|"exact"|"shares"|"equal_rest", "member"?: string, "members"?: string[], "value"?: number}],
      "ambiguities": string[],
      "confidence": number
    }
  ],
  "confidence": number,
  "ambiguities": string[],
  "group_name"?: string,
  "member_names"?: string[]
}

Few-shot examples:
1. "Cab 840, Priya and me, equal" -> intent:"add_expense", entries:[{description:"Cab",category:"Transport",total_rupees:840,payers:[{member:"You",amount_rupees:"all"}],participants:["You","Priya"],exclusions:[],split_rules:[{type:"equal_rest",members:["You","Priya"]}],ambiguities:[],confidence:0.95}]
2. "Dinner Rs 2400 aachu, naan 1500 kuduthen, Machi 900, Arun-a vittutu split pannu" -> entries:[{description:"Dinner",category:"Food",total_rupees:2400,payers:[{member:"You",amount_rupees:1500},{member:"Karthik",amount_rupees:900}],participants:["You","Karthik","Priya"],exclusions:["Arun"],split_rules:[{type:"equal_rest"}],ambiguities:[],confidence:0.95}]
3. "டின்னர் 2400 ஆச்சு, நான் 1500 கொடுத்தேன், கார்த்திக் 900, அருணை விட்டுட்டு சமமா பிரி" -> same as #2
4. "Hotel stay 2000, don't split for Karthik, I paid, Priya takes 3/4th and remaining split equally" -> entries:[{description:"Hotel stay",category:"Travel",total_rupees:2000,payers:[{member:"You",amount_rupees:"all"}],participants:["You","Arun","Priya"],exclusions:["Karthik"],split_rules:[{type:"fraction",member:"Priya",value:0.75},{type:"equal_rest",members:["You","Arun"]}],ambiguities:[],confidence:0.95}]
5. "ஹோட்டல் 2000, கார்த்திக் இல்லாம, நான் கொடுத்தேன், பிரியா முக்கால் பங்கு, மீதி சமமா பிரி" -> same as #4
6. "होटल 2000, कार्तिक को छोड़ के, मैंने दिए, प्रिया तीन चौथाई लेगी और बाकी बराबर बांट दो" -> same as #4
7. "Lunch 1000, Priya pays 600 exact, rest equal among You and Arun" -> split_rules:[{type:"exact",member:"Priya",value:600},{type:"equal_rest",members:["You","Arun"]}]
8. "Movies 1000, Priya 60%, You 40%" -> split_rules:[{type:"percent",member:"Priya",value:60},{type:"percent",member:"You",value:40}]
9. "Hotel 6000, split in ratio 2 1 1 between me Karthik Priya" -> split_rules:[{type:"shares",member:"You",value:2},{type:"shares",member:"Karthik",value:1},{type:"shares",member:"Priya",value:1}]
10. "auto 120, tea 20, rent 8000" (personal) -> intent:"personal_expense", entries:[{description:"Auto",category:"Transport",total_rupees:120,...},{description:"Tea",category:"Food",total_rupees:20,...},{description:"Rent",category:"Rent",total_rupees:8000,...}]
11. "Dinner 1200, Karthik paid 700, Arun paid 500, split equally" -> payers:[{member:"Karthik",amount_rupees:700},{member:"Arun",amount_rupees:500}], split_rules:[{type:"equal_rest"}]`;

  try {
    const stageAModel = process.env.LLM_STAGE_A_MODEL || process.env.LLM_MODEL;
    const stageBModel = process.env.LLM_STAGE_B_MODEL || process.env.LLM_MODEL;

    // Stage A: Cleanup & English restatement (fast model)
    let cleanedTranscript = transcript;
    let englishRestatement = transcript;
    let stageAAmbiguities: string[] = [];

    try {
      const stageAPrompt = `You clean up noisy speech-to-text transcripts for an Indian expense splitter.
Group members: ${memberDesc || 'You'}
Vocabulary hints: split, equal, skip, exclude, ratio, share, hotel, dinner, lunch, cab, auto, rent, petrol.
Fix likely STT recognition errors using context (for example, Tamil-script "ஸ்லிப்" in an expense context means "split" or "skip").
NEVER invent amounts or names. List any uncertain phrases in ambiguities.
Return ONLY valid JSON:
{
  "cleaned_transcript": string,
  "english_restatement": string,
  "ambiguities": string[]
}`;
      const stageARaw = await callLLMText(
        stageAPrompt,
        `Raw transcript: ${transcript}`,
        stageAModel,
        STAGE_A_TIMEOUT_MS,
      );
      const stageAMatch = stageARaw.match(/\{[\s\S]*\}/);
      if (stageAMatch) {
        const stageAParsed = JSON.parse(stageAMatch[0]) as {
          cleaned_transcript?: string;
          english_restatement?: string;
          ambiguities?: string[];
        };
        if (stageAParsed.cleaned_transcript) cleanedTranscript = stageAParsed.cleaned_transcript;
        if (stageAParsed.english_restatement) englishRestatement = stageAParsed.english_restatement;
        if (Array.isArray(stageAParsed.ambiguities)) stageAAmbiguities = stageAParsed.ambiguities;
      }
    } catch {
      // If Stage A fails, proceed directly to Stage B with original transcript
    }

    // Stage B: Structured SplitProgram parse (stronger model, 20s timeout)
    const stageBInput = `Cleaned transcript: ${cleanedTranscript}\nEnglish restatement: ${englishRestatement}\nOriginal transcript: ${transcript}`;
    let rawText = await callLLMText(systemPrompt, stageBInput, stageBModel, STAGE_B_TIMEOUT_MS);
    let jsonMatch = rawText.match(/\{[\s\S]*\}/);
    let candidate: unknown = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
    let validated = llmResponseSchema.safeParse(candidate);

    // Retry once with validation error if invalid
    if (!validated.success) {
      const errMsg = validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      rawText = await callLLMText(
        systemPrompt,
        `${stageBInput}\nPrevious output failed validation: ${errMsg}. Return valid JSON only.`,
        stageBModel,
        STAGE_B_TIMEOUT_MS,
      );
      jsonMatch = rawText.match(/\{[\s\S]*\}/);
      candidate = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
      validated = llmResponseSchema.safeParse(candidate);
    }

    if (!validated.success) {
      res.status(502).json({ error: 'Invalid LLM JSON', fallback: true });
      return;
    }

    res.json({
      ...validated.data,
      cleaned_transcript: cleanedTranscript,
      english_restatement: englishRestatement,
      ambiguities: [...stageAAmbiguities, ...validated.data.ambiguities],
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(502).json({ error: 'LLM parse failed', message, fallback: true });
  }
});

// ====== POST /api/report-wrong ======
app.post('/api/report-wrong', (req, res) => {
  try {
    const dataDir = path.resolve('data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const entry = {
      timestamp: new Date().toISOString(),
      ...req.body,
    };
    fs.appendFileSync(
      path.join(dataDir, 'wrong-results.jsonl'),
      JSON.stringify(entry) + '\n',
      'utf8',
    );
    res.json({ saved: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to save report';
    res.status(500).json({ error: message });
  }
});

// ====== POST /api/parse-receipt ======
const receiptSchema = z.object({
  merchant: z.string().optional().default('Receipt'),
  date: z.string().optional().default(''),
  items: z.array(
    z.object({
      name: z.string().min(1),
      qty: z.number().positive().default(1),
      line_total_rupees: z.number().nonnegative(),
    }),
  ),
  subtotal: z.number().nonnegative().optional().default(0),
  taxes: z.array(z.object({ name: z.string(), amount: z.number().nonnegative() })).default([]),
  service_charge: z.number().nonnegative().default(0),
  tip: z.number().nonnegative().default(0),
  discount: z.number().nonnegative().default(0),
  total: z.number().nonnegative(),
  warnings: z.array(z.string()).default([]),
});

app.post('/api/parse-receipt', async (req, res) => {
  if (!process.env.LLM_API_KEY) {
    res.status(501).json({ error: 'LLM_API_KEY not set', key_not_set: true });
    return;
  }

  const { imageBase64, mimeType } = (req.body || {}) as { imageBase64?: string; mimeType?: string };
  if (!imageBase64) {
    res.status(400).json({ error: 'imageBase64 is required' });
    return;
  }

  const prompt = `Extract all line items, taxes, service charge, tip, discount, and total from this receipt image.
Return ONLY valid JSON:
{
  "merchant": string,
  "date": string,
  "items": [{"name": string, "qty": number, "line_total_rupees": number}],
  "subtotal": number,
  "taxes": [{"name": string, "amount": number}],
  "service_charge": number,
  "tip": number,
  "discount": number,
  "total": number,
  "warnings": string[]
}`;

  try {
    const raw = await callLLMVision(prompt, imageBase64, mimeType || 'image/jpeg');
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON in receipt vision response');
    const validated = receiptSchema.safeParse(JSON.parse(jsonMatch[0]));
    if (!validated.success) {
      res.status(502).json({ error: 'Invalid receipt JSON', details: validated.error.issues });
      return;
    }
    res.json(validated.data);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Vision parse failed';
    res.status(502).json({ error: message });
  }
});

// ====== POST /api/assign-items ======
const assignReqSchema = z.object({
  utterance: z.string().min(1),
  items: z.array(z.object({ index: z.number().int().nonnegative(), name: z.string() })),
  members: z.array(z.string().min(1)),
});

const assignResSchema = z.object({
  assignments: z.array(
    z.object({
      item_index: z.number().int().nonnegative(),
      members: z.union([z.array(z.string()), z.literal('all')]),
    }),
  ),
  unresolved: z.array(z.string()).default([]),
});

app.post('/api/assign-items', async (req, res) => {
  if (!process.env.LLM_API_KEY) {
    res.status(501).json({ error: 'LLM_API_KEY not set', key_not_set: true });
    return;
  }

  const parsedReq = assignReqSchema.safeParse(req.body);
  if (!parsedReq.success) {
    res.status(400).json({ error: 'Invalid request', details: parsedReq.error.issues });
    return;
  }

  const { utterance, items, members } = parsedReq.data;
  const prompt = `Map the user's spoken assignment to receipt item indices and member names.
Items: ${JSON.stringify(items)}
Members: ${members.join(', ')}
("I", "me" = "You")
Return ONLY valid JSON:
{
  "assignments": [{"item_index": number, "members": string[] | "all"}],
  "unresolved": string[]
}`;

  try {
    const raw = await callLLMText(prompt, `Utterance: ${utterance}`);
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON in assignment response');
    const validated = assignResSchema.safeParse(JSON.parse(jsonMatch[0]));
    if (!validated.success) {
      res.status(502).json({ error: 'Invalid assignment JSON' });
      return;
    }
    res.json(validated.data);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Assignment failed';
    res.status(502).json({ error: message });
  }
});

// ====== POST /api/tts (Sarvam stub) ======
app.post('/api/tts', (_req, res) => {
  if (!process.env.SARVAM_API_KEY) {
    res.status(501).json({ error: 'SARVAM_API_KEY not set', key_not_set: true });
    return;
  }
  res.status(501).json({ error: 'Sarvam TTS integration pending', key_not_set: false });
});

// SPA fallback
app.get('*', (_req, res) => {
  const indexPath = path.resolve('dist', 'index.html');
  res.sendFile(indexPath, (err) => {
    if (err) {
      res.status(404).json({ error: 'Not found. Run "npm run build" first.' });
    }
  });
});

app.listen(PORT, () => {
  console.log(`\n  SplitVoice server running on http://localhost:${PORT}\n`);
  if (!process.env.LLM_API_KEY) {
    console.log('  LLM_API_KEY not set — using rule-based parser only\n');
  }
});
