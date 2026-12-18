import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DiffOptions, DiffResult } from '../lib/types';
import {
  getSummarizer, prepareSummaryInput, runOnDeviceSummary, summaryOptions,
  type LocalAvailability, type LocalSummarizerFactory, type SummaryInput, type SummarySelection,
} from '../lib/onDeviceSummary';
import { TextDialog } from './TextDialog';

interface Props {
  result: DiffResult;
  selection: SummarySelection | null;
  options: DiffOptions;
  onClose: () => void;
  /** Test seam. In production only the browser's built-in local API is used. */
  factory?: LocalSummarizerFactory | null;
}
type Job = { input: SummaryInput; status: 'running' | 'error' | 'done'; message: string };

export function AiSummaryDialog({ result, selection, options, onClose, factory }: Props) {
  const engine = factory === undefined ? getSummarizer(globalThis) : factory;
  const [availability, setAvailability] = useState<LocalAvailability | 'checking'>(engine ? 'checking' : 'unavailable');
  const [scope, setScope] = useState<'whole' | 'block'>(selection ? 'block' : 'whole');
  const [job, setJob] = useState<Job | null>(null);
  const active = useRef<AbortController | null>(null);
  const first = selection?.first;
  const last = selection?.last;
  const input = useMemo<SummaryInput>(() => {
    if (scope === 'block' && !(first && last)) return { ok: false, reason: 'Select a current change block.' };
    return prepareSummaryInput(result, scope === 'block' && first && last ? { first, last } : null);
  }, [result, scope, first, last]);
  const filters = [
    options.ignoreCase && 'case', options.ignoreWhitespace && 'whitespace', options.ignoreLineEndings && 'line endings',
    options.ignoreQuoteStyle && 'quote style', options.ignoreDashStyle && 'dash style',
    options.ignoreRules.some(rule => rule.enabled && rule.pattern.length > 0) && 'custom rules',
  ].filter(Boolean).join(', ');
  useEffect(() => {
    let current = true;
    if (engine) {
      // Passive capability check only, never create a model or share input on mount.
      void Promise.resolve().then(() => engine.availability(summaryOptions)).then(value => {
        if (current) setAvailability(value === 'available' || value === 'downloadable' || value === 'downloading' ? value : 'unavailable');
      }).catch(() => { if (current) setAvailability('unavailable'); });
    }
    return () => { current = false; };
  }, [engine]);
  useLayoutEffect(() => {
    setJob(null);
    return () => { active.current?.abort(); active.current = null; };
  }, [input, options, engine]);
  const close = () => { active.current?.abort(); active.current = null; onClose(); };
  const status = job?.input === input ? job : null;
  const supported = availability === 'available' || availability === 'downloadable' || availability === 'downloading';
  const generate = () => {
    if (!engine || !input.ok || !supported || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setJob({ input, status: 'running', message: 'Preparing the local model and summarizing…' });
    void runOnDeviceSummary(engine, input.text, controller.signal).then(message => {
      if (!controller.signal.aborted && active.current === controller) setJob({ input, status: 'done', message });
    }).catch(() => {
      if (!controller.signal.aborted && active.current === controller) {
        setJob({ input, status: 'error', message: 'The browser could not summarize these changes. Try a smaller block or check local model availability.' });
      }
    }).finally(() => { if (active.current === controller) active.current = null; });
  };
  return (
    <TextDialog labelId="ai-summary-title" descriptionId="ai-summary-help"
      className="text-confirm modal-card session-modal" onClose={close}>
      <header className="modal-header"><div className="modal-title"><h3 id="ai-summary-title">On-device AI summary</h3></div></header>
      <div className="modal-body session-modal__body">
        <p id="ai-summary-help">Generate a short summary in English using this browser’s local model. The browser may download a model when you choose Generate. DiffLens does not send your text to a server or save the summary.</p>
        <label htmlFor="ai-summary-scope" className="session-modal__label">What to summarize</label>
        <select id="ai-summary-scope" className="session-modal__input" data-dialog-focus value={scope}
          onChange={event => setScope(event.target.value === 'block' ? 'block' : 'whole')}>
          <option value="whole">Whole comparison</option>
          <option value="block" disabled={!selection}>Selected change block</option>
        </select>
        <p className="session-modal__hint">Original and changed text from changed lines only. {filters ? 'Ignore settings: ' + filters + '. Ignored differences do not select a line, but selected lines may contain ignored text.' : 'No ignore filters are active.'}</p>
        <p role="status">{!input.ok ? input.reason : availability === 'checking' ? 'Checking local model availability…'
          : !supported ? 'On-device AI is unavailable in this browser or on this device.'
          : (availability === 'downloadable' || availability === 'downloading') ? 'A browser-managed model download is needed and can be large.'
          : input.rows + (input.rows === 1 ? ' changed row.' : ' changed rows.')}</p>
        {status && <div role="status">{status.status === 'done' && <strong>AI-generated summary · verify against the diff</strong>}
          <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{status.message}</p></div>}
      </div>
      <footer className="modal-footer">
        <button type="button" className="btn" onClick={close}>{status?.status === 'running' ? 'Cancel and close' : 'Close'}</button>
        <button type="button" className="btn btn--primary" disabled={!input.ok || !supported || status?.status === 'running'} onClick={generate}>
          {availability === 'downloadable' || availability === 'downloading' ? 'Download model and generate' : 'Generate on device'}
        </button>
      </footer>
    </TextDialog>
  );
}
