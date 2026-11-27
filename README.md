# SplitVoice

A voice-first shared and personal expense assistant for India, built as a hackathon prototype. Supports English, Tamil, Hindi, Tanglish, and Hinglish with offline rule-based parsing, integer-paise arithmetic, optimal debt simplification, itemized receipt splitting, and client-side UPI QR generation.

## Run Steps

### Local Development
```bash
npm install
npm run dev
```
Open `http://localhost:5173` (Vite dev server proxies `/api` to Express on port 3000).

### Production Build & Start
```bash
npm run build
npm start
```
Open `http://localhost:3000`.

### Docker (No `.env` or API keys required)
```bash
docker compose up --build
```
Open `http://localhost:3000`.

## Architecture

- **`src/engine/`**: Pure TypeScript functions using integer paise (no floats for money):
  - `money.ts` — Paise conversions and largest-remainder rounding with deterministic tie-breaking.
  - `split.ts` — Equal, exact, percent, and shares/ratio splitting with exclusions.
  - `balances.ts` — Zero-sum net balance computation over an append-only event log.
  - `simplify.ts` — Fewest-transfer debt simplification using bitmask DP (up to 12 non-zero members) and greedy fallback.
  - `explain.ts` — Per-expense balance explanation for any member.
  - `receipt.ts` — Itemized receipt allocation with proportional GST/service charge and checksum validation.
  - `eventlog.ts` — Append-only event log and group persistence in `localStorage`.
- **`src/parser/`**: Offline rule-based multilingual parser:
  - `normalise.ts` — ASCII, Devanagari, and Tamil digits, `k` suffix (`2k` -> `2000`), currency symbols, commas.
  - `numberWords.ts` — Hindi, Tamil, and English number words (`dedh sau`, `sava do sau`, `aayiram`, `irunooru`, etc.).
  - `lexicon.json` — Editable keyword dictionary for Tanglish, Hinglish, and English.
  - `aliases.ts` — Group alias resolution (`Machi` -> `Karthik`) and phonetic/fuzzy matching.
  - `parse.ts` — Intent and expense extraction.
- **`src/voice/`**: Browser Web Speech API wrappers (`SpeechRecognition` / `speechSynthesis`), dialogue state machine (`idle -> listening -> parsing -> confirming -> saved`), and optional `/api/parse` fallback.
- **`src/ui/`**: Mobile-first React components (Ledger, Balances, Settle with bundled `qrcode` UPI QR, Receipt).
- **`server/`**: Express server serving the built frontend, `GET /api/health`, and optional `POST /api/parse`.

## Environment Variables

All environment variables are optional. See `.env.example`:

- `LLM_BASE_URL` — OpenAI-compatible API base URL (optional)
- `LLM_API_KEY` — API key for optional LLM parsing (optional; shows `"key not set"` and uses offline rules when unset)
- `LLM_MODEL` — Model name (optional, defaults to `gpt-4o-mini`)

## Tests

```bash
npm test
```

## Known Limitations

- Speech recognition (`SpeechRecognition` / `webkitSpeechRecognition`) depends on browser support (Chrome/Edge); unsupported browsers automatically fall back to the `"Type instead"` input and sample phrase chips.
- `speechSynthesis` voices vary by OS/browser; if a Tamil or Hindi voice is not installed, replies are spoken in English and displayed on screen.
- UPI links and QR codes use demo VPAs (`@demo.upi`) and do not process real payments.
- State is persisted locally in `localStorage` without user accounts or cloud sync.
