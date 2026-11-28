import React, { useRef, useState } from 'react';
import type { Language } from '../types';
import { AudioRecorder, type RecordedAudio } from '../voice/recorder';

interface CompareResultItem {
  label: string;
  provider: string;
  mode?: string;
  transcript: string;
  detected_language: string;
  latency_ms: number;
  error?: string;
}

interface ComparePageProps {
  members: string[];
  onBack: () => void;
}

export const ComparePage: React.FC<ComparePageProps> = ({ members, onBack }) => {
  const [language, setLanguage] = useState<Language>('ta-IN');
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [loading, setLoading] = useState(false);
  const [lastAudio, setLastAudio] = useState<RecordedAudio | null>(null);
  const [results, setResults] = useState<CompareResultItem[]>([]);
  const [status, setStatus] = useState('');

  // Save as test case fields
  const [expectedText, setExpectedText] = useState('');
  const [expectedAmounts, setExpectedAmounts] = useState('');
  const [expectedNames, setExpectedNames] = useState('');

  const recorderRef = useRef<AudioRecorder | null>(null);

  const mapLang = (l: Language): 'auto' | 'ta' | 'hi' | 'en' => {
    if (l === 'ta-IN') return 'ta';
    if (l === 'hi-IN') return 'hi';
    if (l === 'en-IN') return 'en';
    return 'auto';
  };

  const handleToggleRecord = async () => {
    if (recording) {
      setRecording(false);
      setLevel(0);
      const audio = await recorderRef.current?.stop();
      if (!audio) return;
      setLastAudio(audio);
      setLoading(true);
      setStatus('Sending audio to all configured STT providers…');
      try {
        const resp = await fetch('/api/transcribe-compare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64: audio.base64,
            mimeType: audio.mimeType,
            language: mapLang(language),
            durationSeconds: audio.durationSeconds,
            members,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          setStatus(data.error || 'Compare failed');
          setResults([]);
        } else {
          setResults(data.results || []);
          setStatus(`Compared ${(data.results || []).length} provider/mode runs.`);
        }
      } catch (err) {
        setStatus(err instanceof Error ? err.message : 'Compare request failed');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!recorderRef.current) recorderRef.current = new AudioRecorder();
    setResults([]);
    setStatus('');
    setSeconds(0);
    setRecording(true);
    await recorderRef.current.start({
      onLevel: setLevel,
      onTick: setSeconds,
      onLowLevelWarning: (msg) => setStatus(msg),
      onError: (msg) => {
        setStatus(msg);
        setRecording(false);
      },
    });
  };

  const handleSaveTestCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lastAudio) return;
    try {
      const resp = await fetch('/api/save-test-case', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: lastAudio.base64,
          mimeType: lastAudio.mimeType,
          language: mapLang(language),
          expected_text: expectedText.trim(),
          expected_amounts: expectedAmounts
            .split(',')
            .map((s) => parseFloat(s.trim()))
            .filter((n) => !Number.isNaN(n)),
          expected_names: expectedNames
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          members,
        }),
      });
      if (resp.ok) {
        setStatus('Saved audio & expected fields to tests/fixtures/real/');
        setExpectedText('');
        setExpectedAmounts('');
        setExpectedNames('');
      } else {
        setStatus('Failed to save test case');
      }
    } catch {
      setStatus('Failed to save test case');
    }
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-top">
          <div className="brand">
            <h1>STT Bake-Off (/compare)</h1>
          </div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onBack}>
            ← Back to App
          </button>
        </div>

        <select
          aria-label="Compare language"
          className="select"
          value={language}
          onChange={(e) => setLanguage(e.target.value as Language)}
        >
          <option value="ta-IN">Tamil (ta-IN)</option>
          <option value="hi-IN">Hindi (hi-IN)</option>
          <option value="en-IN">English (en-IN)</option>
          <option value="auto">Auto</option>
        </select>
      </header>

      <section className="voice-panel">
        <div className="mic-row">
          <button
            type="button"
            className={`mic-btn ${recording ? 'mic-listening' : 'mic-idle'}`}
            onClick={handleToggleRecord}
          >
            {recording ? 'STOP' : 'REC'}
          </button>
          <div className="voice-status-col">
            <strong>{recording ? `Recording ${seconds}s…` : 'Record once to compare all providers'}</strong>
            <div className="level-meter-track">
              <div className="level-meter-fill" style={{ width: `${Math.round(level * 100)}%` }} />
            </div>
          </div>
        </div>
        {loading && <div className="alert alert-info">Transcribing across providers…</div>}
        {status && <div className="alert alert-info">{status}</div>}
      </section>

      {results.length > 0 && (
        <section className="ledger-list" aria-label="Provider comparison results">
          {results.map((r, i) => (
            <div key={i} className="card">
              <div className="event-header">
                <strong>{r.label}</strong>
                <span className="badge badge-muted">{r.latency_ms} ms</span>
              </div>
              {r.error ? (
                <div className="alert alert-danger">{r.error}</div>
              ) : (
                <p className="live-transcript">{r.transcript || '(empty)'}</p>
              )}
            </div>
          ))}
        </section>
      )}

      {lastAudio && (
        <form className="card" onSubmit={handleSaveTestCase}>
          <strong>Save as Test Case (tests/fixtures/real/)</strong>
          <input
            type="text"
            className="input"
            placeholder="Expected transcript text"
            value={expectedText}
            onChange={(e) => setExpectedText(e.target.value)}
          />
          <input
            type="text"
            className="input"
            placeholder="Expected amounts comma-separated (e.g. 2000, 500)"
            value={expectedAmounts}
            onChange={(e) => setExpectedAmounts(e.target.value)}
          />
          <input
            type="text"
            className="input"
            placeholder="Expected names comma-separated (e.g. Arun, Karthik)"
            value={expectedNames}
            onChange={(e) => setExpectedNames(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">
            Save as test case
          </button>
        </form>
      )}
    </div>
  );
};
