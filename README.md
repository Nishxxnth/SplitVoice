# SplitVoice

**SplitVoice** is a voice-first shared and personal expense assistant built for India. It supports **English, Tamil, Hindi, Tanglish, and Hinglish**—including mixed-language sentences—and pairs a deterministic integer-paise money engine with optional AI transcription, two-stage LLM parsing, and vision receipt extraction.

> **Zero-key guarantee:** SplitVoice starts and runs end-to-end with **no `.env` file and no API keys** (including `docker compose up`). Every AI feature degrades gracefully to offline rules, browser Web Speech API, or manual entry.

---

## Features

- **Voice & Audio Input**:
  - **Browser Mic**: Continuous tap-to-start / tap-to-stop `SpeechRecognition` with live interim + final transcript editing, duplicate-segment deduplication, and automatic restart on pauses.
  - **Record Mode (Server STT)**: `MediaRecorder` (`audio/webm;codecs=opus` with `audio/mp4` Safari fallback), `echoCancellation`, `noiseSuppression`, `autoGainControl`, live audio level meter, low-level warning, 3-minute safety cap, and silence-based chunking for short-limit providers.
  - **Offline Fallback**: Always-editable transcript box and one-tap **Sample phrase** chips.
- **Multilingual Parsing**:
  - **Offline Rule Parser**: Normalises ASCII, Devanagari (`०-९`), and Tamil (`௦-௯`) digits, `k` suffixes (`2k` -> `2000`), Tamil-script English transliterations (`டின்னர்`, `ஹோட்டல்`), and Hindi/Tamil/English number words (`dedh sau`, `sava do sau`, `aayiram`, `irunooru`), with phonetic/fuzzy alias matching (`Machi` -> `Karthik`, `karthink` -> `Karthik`).
  - **Optional Two-Stage LLM Pipeline**: Stage A cleans noisy STT transcripts and produces an English restatement; Stage B parses into a structured `SplitProgram` schema (`exact`, `fraction`, `percent`, `shares`, `equal_rest`).
- **Deterministic Money Engine (Integer Paise)**:
  - Zero floating-point math for money; largest-remainder rounding with deterministic tie-breaking.
  - Zero-sum balance invariant across an append-only `localStorage` event log (`add_expense`, `undo`, `settlement`).
  - Optimal debt simplification using bitmask dynamic programming (for up to 12 non-zero members) with greedy fallback.
  - **Ambiguity Checks & Interactive Review Card**: Payer-is-participant default rule (unless excluded), clarifying prompts (e.g., `"Is Arun also sharing?"`), tappable member chips (`Shares` / `Excluded` / `Paid`), and voice corrections (`"include Arun"`, `"Karthik is not in this"`).
- **Itemized Receipt Splitting**:
  - Client-side image downscaling (1600px max, JPEG 0.8) + optional AI vision extraction, editable item table, ₹1 checksum validation, proportional GST/service charge/tip/discount allocation, and a built-in **Load sample receipt** demo.
- **UPI Settlement & Client-Side QR**:
  - Generates `upi://pay?...` deep links and client-side QR codes (bundled `qrcode`, no CDNs). Demo VPAs only—no real payments are processed.
- **Dynamic Groups & Personal Ledger**:
  - Create/rename/delete groups, add/remove/rename members, edit/learn aliases, or switch to **Personal Ledger** with automatic categories (`Food`, `Transport`, `Groceries`, `Rent`, `Bills`, `Shopping`, `Health`, `Entertainment`, `Travel`, `Education`, `Other`).

---

## Quick Start

### Option 1: Docker Compose (Recommended, No `.env` Required)

```bash
docker compose up --build
```

Open **http://localhost:3000** in Chrome or Edge.

### Option 2: Local Production Build

**Prerequisites:** Node.js 20+ and npm.

```bash
npm install
npm run build
npm start
```

Open **http://localhost:3000**.

### Option 3: Local Development (Hot Reload)

```bash
npm install
npm run dev
```

- Vite dev server runs on **http://localhost:5173** (proxies `/api/*` to Express on port `3000`).

---

## Optional Environment Variables

Copy `.env.example` to `.env` only if you want to enable optional AI features. **Never commit `.env`.**

```bash
cp .env.example .env
```

| Variable | Description | Default / Behavior when Unset |
|---|---|---|
| `LLM_BASE_URL` | OpenAI-compatible base URL (`https://api.openai.com/v1`) or Gemini native (`https://generativelanguage.googleapis.com/v1beta`) | `https://api.openai.com/v1` |
| `LLM_API_KEY` | API key for `/api/parse`, `/api/parse-receipt`, `/api/assign-items`, and Gemini STT | Shows `"key not set"` and uses offline rules |
| `LLM_MODEL` | Default LLM model name (e.g. `gpt-4o-mini`, `gemini-2.5-flash-lite`) | `gpt-4o-mini` |
| `LLM_STAGE_A_MODEL` | Fast model for Stage A transcript cleanup (8s timeout) | Falls back to `LLM_MODEL` |
| `LLM_STAGE_B_MODEL` | Stronger model for Stage B `SplitProgram` parsing (20s timeout) | Falls back to `LLM_MODEL` |
| `LLM_VISION_MODEL` | Vision model for `POST /api/parse-receipt` | Falls back to `LLM_MODEL` |
| `STT_PROVIDER` | Server speech-to-text provider: `sarvam`, `gemini`, `elevenlabs`, `indicconformer`, or `browser` | `browser` (Web Speech API) |
| `STT_PROVIDER_TA` / `STT_PROVIDER_HI` | Optional per-language STT provider override for Tamil / Hindi | Falls back to `STT_PROVIDER` |
| `STT_CONSENSUS` | Set `true` to run 2 configured STT providers and reconcile via Stage A | `false` |
| `SARVAM_API_KEY` | Sarvam AI subscription key (`saaras:v4`, 30s sync REST limit) | Falls back to `browser` / `"key not set"` |
| `SARVAM_MODE` | Sarvam `saaras:v4` mode: `codemix`, `transcribe`, `translate`, `verbatim`, `translit` | `codemix` |
| `ELEVENLABS_API_KEY` | ElevenLabs Speech-to-Text API key | Skipped if unset |
| `ELEVENLABS_STT_MODEL` | ElevenLabs model ID (`scribe_v3` or `scribe_v2`) | `scribe_v3` |
| `STT_GEMINI_MODEL` | Gemini model used specifically for audio transcription | Falls back to `LLM_MODEL` |
| `INDICCONFORMER_URL` | URL of optional local IndicConformer service (`http://stt-local:8000`) | Not required |

### Optional Local IndicConformer STT Service
To run `ai4bharat/indic-conformer-600m-multilingual` locally alongside SplitVoice:
```bash
docker compose --profile local-stt up --build
```
- **Image size:** ~3.5 GB (PyTorch + Transformers + model weights downloaded on first run).
- **CPU latency:** ~2–6 seconds per 5–10 second audio clip on modern x86_64 CPUs.
- The main `app` service does **not** depend on `stt-local` and starts normally with `docker compose up` and no `.env`.

---

## End-to-End Demo Walkthrough

1. On first launch, enter your name (or keep `You`) and click **Load demo** (loads `Goa Trip` with `You`, `Karthik` aka `Machi`, `Arun`, `Priya`)—or click **Create your first group**.
2. Tap a sample phrase chip (e.g., `Dinner Rs 2,400 aachu, naan 1,500 kuduthen, Machi 900, Arun-a vittutu split pannu`) or tap **MIC** to record.
3. Review the parsed result on the **Review Card** (tap member chips to toggle `Shares`/`Excluded`/`Paid`, or confirm via voice `"yes"`). Click **Confirm & Save**.
4. Open **Balances** and click **Why? Explain You** (or say `"Why do I owe 450"`) to see the per-expense breakdown.
5. Open **Receipt** -> **Load sample receipt** -> apply item assignments -> **Save as expense**.
6. Open **Settle** (or say `"Who should I pay"`) to view the fewest transfers and UPI QR code -> say `"Priya paid me"` or click **Mark Paid**.

---

## Project Structure

```text
SplitVoice/
├── server/
│   ├── index.ts          # Express server, static dist/, /api/* endpoints
│   └── stt.ts            # SttProvider interface (Gemini, Sarvam, Browser)
├── src/
│   ├── engine/           # Pure integer-paise money, split, balances, DP simplify, receipt, groups
│   ├── parser/           # Offline normaliser, numberWords, lexicon.json, phonetic aliases, rules
│   ├── voice/            # Web Speech recognition, MediaRecorder, BrowserTts, i18n, dialogue
│   ├── ui/               # LedgerTab, BalancesTab, SettleTab, ReceiptTab, QrCode, GroupManagePanel
│   ├── App.tsx           # Main application & dialogue state machine
│   └── types.ts          # Shared TypeScript types
├── scripts/
│   └── eval.ts           # Synthetic + real-speech eval harness
├── tests/
│   ├── engine.test.ts    # Rounding, balances, DP vs greedy, receipt, undo tests
│   ├── parser.test.ts    # Multilingual parse & Acceptance 1 tests
│   ├── milestones.test.ts# Mic state machine, group CRUD, LLM mock, ambiguity tests
│   └── fixtures/         # 42 synthetic + real-speech utterance fixtures
├── Dockerfile            # Multi-stage build (Node 20 Alpine)
├── docker-compose.yml    # Exposes port 3000 with no .env required
└── .env.example
```

---

## API Endpoints

- `GET /api/health` — Returns `{ status, llm_configured, vision_configured, sarvam_configured, stt_provider }`.
- `POST /api/transcribe` — Transcribes base64 audio via `STT_PROVIDER` (`gemini` or `sarvam`); returns `501` with `fallback: "browser"` when unconfigured.
- `POST /api/parse` — Two-stage LLM cleanup + `SplitProgram` JSON parsing with zod validation; returns `501` with `fallback: true` when `LLM_API_KEY` is unset.
- `POST /api/parse-receipt` — Extracts itemized receipt JSON from a downscaled JPEG via `LLM_VISION_MODEL`.
- `POST /api/assign-items` — Maps spoken item assignments to receipt items.
- `POST /api/report-wrong` — Appends misparsed examples to `data/wrong-results.jsonl` (gitignored).
- `POST /api/tts` — Stub returning `501` when `SARVAM_API_KEY` is empty.

---

## Tests & Evaluation

Run all unit & acceptance tests (Vitest):
```bash
npm test
```

Run the multilingual parser evaluation harness (42 synthetic cases + real-speech baseline):
```bash
npm run eval
```

---

## Known Limitations

- Browser `SpeechRecognition` requires Chrome or Edge with microphone permission; unsupported browsers fall back to the editable transcript box, **Record** mode (when configured), or sample phrase chips.
- Browser `speechSynthesis` voices depend on OS-installed language packs; if a Tamil or Hindi voice is missing, replies are spoken in English and shown in script on screen.
- UPI deep links and QR codes use demo VPAs (`@demo.upi`) and do not process real payments.
- App state is stored locally in `localStorage` without user accounts or cloud sync.
