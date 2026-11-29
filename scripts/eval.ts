/**
 * eval.ts — Evaluation harness for SplitVoice parser.
 * Reports Synthetic and Real-speech fixtures separately with per-stage breakdown.
 * Usage: npm run eval
 */

import fs from 'fs';
import path from 'path';
import { normalise, convertNumberWords, parse } from '../src/parser/index';
import { calculate, computeShares, mentionsFromParseResult, resolveContacts, validate } from '../src/engine/index';
import { createProviderByName, listConfiguredSttProviders, type SttLanguage } from '../server/stt';
import type { GroupMember } from '../src/types';

interface FixtureCase {
  id: string;
  language: string;
  ledger?: 'personal' | 'group';
  text: string;
  members: string[];
  expected_amounts?: number[];
  expected_payers: Record<string, number>;
  expected_shares: Record<string, number>;
}

const PASS_THRESHOLD = 0.85;

function buildMembers(names: string[]): GroupMember[] {
  return names.map((name) => ({
    name,
    aliases: name === 'Karthik' ? ['Machi', 'Kartik'] : [],
    upi_id: `${name.toLowerCase()}@demo.upi`,
  }));
}

function mapsEqual(a: Record<string, number>, b: Record<string, number>): boolean {
  const keysA = Object.keys(a).filter((k) => a[k] !== 0).sort();
  const keysB = Object.keys(b).filter((k) => b[k] !== 0).sort();
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k, i) => k === keysB[i] && a[k] === b[k]);
}

function evalSuite(label: string, cases: FixtureCase[], enforceThreshold: boolean): number {
  const perLang: Record<string, { contactOk: number; shareOk: number; passed: number; total: number }> = {};
  let totalPassed = 0;

  console.log(`\n=== ${label} (${cases.length} cases) ===`);

  for (const c of cases) {
    const members = buildMembers(c.members);
    const isPersonal = c.ledger === 'personal';
    const norm = convertNumberWords(normalise(c.text));

    // Stage 1: transcript/normalisation has expected amounts
    const amountsOk = c.expected_amounts
      ? c.expected_amounts.every((amt) => norm.includes(String(amt)))
      : /\d+/.test(norm);

    // Stage 2: parse -> Mentions -> resolveContacts() -> calculate() -> validate()
    const res = parse(c.text, members, 'You', isPersonal);
    const mentions = mentionsFromParseResult(res);
    const resolutions = resolveContacts(mentions, members, 'You');
    const contactMapOk = resolutions.every((r) => r.status === 'matched' || r.status === 'not_person');

    const actualPayers: Record<string, number> = {};
    for (const p of res.payers) {
      actualPayers[p.member] = (actualPayers[p.member] ?? 0) + p.amount_paise;
    }
    const payersOk = mapsEqual(actualPayers, c.expected_payers);

    // Stage 3: final shares
    let actualShares: Record<string, number>;
    if (isPersonal) {
      actualShares = { You: res.total_paise };
    } else if (res.split.type === 'equal' && res.exclusions.length === 0 && res.participants === 'all') {
      const rec = validate(
        calculate(
          {
            description: res.description,
            category: res.category || 'Other',
            total_rupees: res.total_paise / 100,
            mentions,
            resolutions,
            source: 'rules',
            language: c.language,
          },
          c.members,
          'You',
        ),
        c.members,
      );
      actualShares = Object.fromEntries(rec.shares.map((s) => [s.contact, s.paise]));
    } else {
      const participants = res.participants === 'all' ? c.members : res.participants;
      actualShares = computeShares(res.total_paise, participants, res.split, res.exclusions);
    }
    const sharesOk = mapsEqual(actualShares, c.expected_shares);

    const passed = amountsOk && payersOk && sharesOk;

    if (!perLang[c.language]) perLang[c.language] = { contactOk: 0, shareOk: 0, passed: 0, total: 0 };
    perLang[c.language].total += 1;
    if (contactMapOk) perLang[c.language].contactOk += 1;
    if (sharesOk) perLang[c.language].shareOk += 1;
    if (passed) {
      perLang[c.language].passed += 1;
      totalPassed += 1;
    }

    const status = passed ? 'PASS' : 'FAIL';
    console.log(
      `[${status}] ${c.id.padEnd(14)} (${c.language.padEnd(8)}) stages:[map=${contactMapOk ? 'ok' : 'X'} amt=${amountsOk ? 'ok' : 'X'} pay=${payersOk ? 'ok' : 'X'} shr=${sharesOk ? 'ok' : 'X'}]`,
    );
    if (!passed) {
      if (!payersOk) console.log(`       payers expected=${JSON.stringify(c.expected_payers)} actual=${JSON.stringify(actualPayers)}`);
      if (!sharesOk) console.log(`       shares expected=${JSON.stringify(c.expected_shares)} actual=${JSON.stringify(actualShares)}`);
    }
  }

  console.log('--- Per-language Contact-Mapping & Share Exactness ---');
  for (const [lang, stats] of Object.entries(perLang)) {
    const mapPct = ((stats.contactOk / stats.total) * 100).toFixed(1);
    const shrPct = ((stats.shareOk / stats.total) * 100).toFixed(1);
    console.log(`  ${lang.padEnd(10)}: contact_map=${stats.contactOk}/${stats.total} (${mapPct}%) | shares_exact=${stats.shareOk}/${stats.total} (${shrPct}%)`);
  }

  const rate = cases.length > 0 ? totalPassed / cases.length : 1;
  console.log(`Suite ${label}: ${totalPassed}/${cases.length} (${(rate * 100).toFixed(1)}%)`);

  if (enforceThreshold && rate < PASS_THRESHOLD) {
    return 1;
  }
  return 0;
}

interface AudioFixtureCase {
  id: string;
  audio_file: string;
  language: SttLanguage;
  expected_text?: string;
  expected_amounts?: number[];
  expected_names?: string[];
  expected_keywords?: string[];
  members?: string[];
}

async function evalAudioCases(): Promise<void> {
  const audioCasesPath = path.resolve('tests/fixtures/real/audio-cases.json');
  if (!fs.existsSync(audioCasesPath)) return;

  const cases = JSON.parse(fs.readFileSync(audioCasesPath, 'utf8')) as AudioFixtureCase[];
  const providers = listConfiguredSttProviders();
  if (cases.length === 0 || providers.length === 0) return;

  console.log(`\n=== Saved Audio Bake-Off (${cases.length} clips x ${providers.length} providers) ===`);
  const matrix: Record<string, Record<string, { amt: number; name: number; kw: number; total: number }>> = {};

  for (const pName of providers) {
    const provider = createProviderByName(pName);
    if (!provider) continue;
    matrix[pName] = {};

    for (const c of cases) {
      const audioPath = path.resolve('tests/fixtures/real/audio', c.audio_file);
      if (!fs.existsSync(audioPath)) continue;

      if (!matrix[pName][c.language]) {
        matrix[pName][c.language] = { amt: 0, name: 0, kw: 0, total: 0 };
      }
      matrix[pName][c.language].total += 1;

      try {
        const buf = fs.readFileSync(audioPath);
        const mime = c.audio_file.endsWith('.wav') ? 'audio/wav' : 'audio/webm';
        const res = await provider.transcribe(buf, mime, c.language, undefined, c.members || []);
        const norm = convertNumberWords(normalise(res.transcript));

        const amtOk = (c.expected_amounts || []).every((a) => norm.includes(String(a)));
        const nameOk = (c.expected_names || []).every((n) => norm.includes(n.toLowerCase()));
        const kwOk = (c.expected_keywords || []).every((k) => norm.includes(k.toLowerCase()));

        if (amtOk) matrix[pName][c.language].amt += 1;
        if (nameOk) matrix[pName][c.language].name += 1;
        if (kwOk) matrix[pName][c.language].kw += 1;
      } catch (err) {
        console.log(`[ERR] ${pName} on ${c.id}: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }
  }

  console.log('\n--- Provider-by-Language Accuracy (Amounts / Names / Keywords) ---');
  for (const [prov, langs] of Object.entries(matrix)) {
    for (const [lang, st] of Object.entries(langs)) {
      if (st.total === 0) continue;
      console.log(
        `  ${prov.padEnd(14)} ${lang.padEnd(6)}: amt=${st.amt}/${st.total} names=${st.name}/${st.total} kw=${st.kw}/${st.total}`,
      );
    }
  }
}

async function run(): Promise<void> {
  const synthPath = path.resolve('tests/fixtures/utterances.json');
  const synthCases = JSON.parse(fs.readFileSync(synthPath, 'utf8')) as FixtureCase[];
  const synthExit = evalSuite('Synthetic Fixtures (Rule Parser)', synthCases, true);

  const realPath = path.resolve('tests/fixtures/real/cases.json');
  if (fs.existsSync(realPath)) {
    const realCases = JSON.parse(fs.readFileSync(realPath, 'utf8')) as FixtureCase[];
    // Real messy speech requires LLM for full accuracy; report separately without failing offline CI
    evalSuite('Real-Speech Fixtures (Rule Baseline)', realCases, false);
  }

  await evalAudioCases();

  if (synthExit !== 0) {
    process.exit(1);
  }
}

run();
