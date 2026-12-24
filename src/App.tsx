import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { Header } from './components/Header';
import { InputPanel } from './components/InputPanel';
import { SourcesBar } from './components/SourcesBar';
import { DiffToolbar } from './components/DiffToolbar';
import { DiffSidebar } from './components/DiffSidebar';
import { DiffView, type ChangeJump, type SearchTarget } from './components/DiffView';
import { SourceEditor } from './components/SourceEditor';
import { KeyboardShortcutsModal } from './components/KeyboardShortcutsModal';
import { SessionNameModal } from './components/SessionNameModal';
import { SavedComparisonsDialog } from './components/SavedComparisonsDialog';
import { TextDialog } from './components/TextDialog';
import { AiSummaryDialog } from './components/AiSummaryDialog';
import { TextReviewDialog } from './components/TextReviewDialog';
import { DiffAppearanceDialog } from './components/DiffAppearanceDialog';
import { PrintReport } from './components/PrintReport';
import { SwapIcon } from './components/Icons';
import {
  DEFAULT_OPTIONS,
  type DiffOptions,
  type DiffResult,
  type SamplePreset,
  type ViewMode,
} from './lib/types';
import {
  loadJson,
  loadString,
  save,
  storageKeys,
} from './lib/storage';
import { appUpdate } from './lib/appUpdate';
import { SAMPLE_CHANGED, SAMPLE_ORIGINAL, SAMPLE_PRESETS } from './lib/sample';
import { buildTextDiffXlsx, TEXT_DIFF_XLSX_MIME } from './lib/textDiffXlsx';
import {
  applyContext,
  buildHtmlDiffReport,
  formatMarkdownPatch,
} from './lib/diffEngine';
import { sanitizeIgnoreRules } from './lib/ignoreRules';
import { normalizeSyntaxLanguage, type SyntaxLanguage } from './lib/syntaxLanguages';
import { createLineSearch, indexDiffMatches } from './lib/diffSearch';
import {
  buildChangeSections,
  type ChangeSection,
} from './lib/changeSections';
import {
  mergeChangeSections,
  type MergeDirection,
} from './lib/mergeSections';
import {
  createLineTokenizer,
  detectLang,
  type LineTokenizer,
} from './lib/highlighter';
import { readTextSourceFile } from './lib/textSourceFile';
import {
  MAX_SESSION_FILE_BYTES,
  createComparisonSession,
  normalizeSessionName,
  parseComparisonSession,
  serializeComparisonSession,
  sessionFileName,
  type ComparisonSession,
  type CreateComparisonSessionInput,
} from './lib/session';
import { createShareLink, parseShareFragment } from './lib/shareLink';
import { persistSavedShareDraft, sameSaveWorkspace } from './lib/savedShareDraft';
import type { DiffWorkerResponse } from './diffWorker';
import { diffAppearanceStyle, loadDiffAppearance, saveDiffAppearance } from './lib/diffAppearance';
import {
  addSavedComparison, deleteSavedComparison, listSavedComparisons,
  readSavedComparison, updateSavedComparison, type SavedComparison,
  SavedComparisonConflict,
} from './lib/savedComparisons';

type Theme = 'light' | 'dark';

interface WorkerJob {
  id: number;
  input: ComparisonInput;
  phase: 'display' | 'patch';
}

const DEBOUNCE_MS = 250;
const WORKER_TIMEOUT_MS = 7500;
const PATCH_TIMEOUT_MS = 7500;
const SECTION_LIST_CAP = 400;
const MERGE_HISTORY_LIMIT = 50;

interface MergeSnapshot {
  oldText: string;
  newText: string;
}

interface PrintReportRequest {
  viewMode: ViewMode;
  generatedAt: string;
}

interface TextDraft extends MergeSnapshot {
  names: { old: string | null; new: string | null };
  ready: { old: boolean; new: boolean };
  compared: boolean;
  savedId: string | null;
  savedRevision: string | null;
  sessionName: string | null;
  syntaxLanguage?: SyntaxLanguage;
}

function loadDraft(): TextDraft {
  const stored = loadJson<TextDraft | null>(storageKeys.draft, null);
  if (stored && typeof stored.oldText === 'string' && typeof stored.newText === 'string'
    && stored.names && stored.ready) return stored;
  const oldText = loadString(storageKeys.oldText, '');
  const newText = loadString(storageKeys.newText, '');
  return {
    oldText, newText,
    names: { old: null, new: null },
    ready: { old: oldText !== '', new: newText !== '' },
    compared: false,
    savedId: null,
    savedRevision: null,
    sessionName: null,
  };
}

interface ComparisonInput extends MergeSnapshot {
  options: DiffOptions;
  oldName: string | null;
  newName: string | null;
}

type SessionSnapshot = Omit<CreateComparisonSessionInput, 'name'>;
type SaveStatus = 'unsaved' | 'saving' | 'saved' | 'checking';
type IncomingShare = { hash: string; session: ComparisonSession | null };
type OutgoingShare = { link: string } | { error: string };
const narrowScreenQuery = '(max-width: 900px)';
const compactRailQuery = '(max-width: 1279px)';

function subscribeToScreen(callback: () => void) {
  const media = window.matchMedia(narrowScreenQuery);
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}

function snapshotSession(session: ComparisonSession): SessionSnapshot {
  const { original, changed } = session.sources;
  return {
    oldText: original.text, newText: changed.text,
    oldName: original.name, newName: changed.name,
    oldReady: original.ready, newReady: changed.ready,
    ...session.preferences,
    syntaxLanguage: normalizeSyntaxLanguage(session.preferences.syntaxLanguage),
  };
}

function equalSnapshots(a: SessionSnapshot, b: SessionSnapshot): boolean {
  return a === b || (
    a.oldText === b.oldText && a.newText === b.newText &&
    a.oldName === b.oldName && a.newName === b.newName &&
    a.oldReady === b.oldReady && a.newReady === b.newReady &&
    a.viewMode === b.viewMode && a.wrap === b.wrap &&
    a.lineNumbers === b.lineNumbers && a.syntaxEnabled === b.syntaxEnabled &&
    a.syntaxLanguage === b.syntaxLanguage &&
    (a.options === b.options || JSON.stringify(a.options) === JSON.stringify(b.options))
  );
}

function usePersistedState<T>(
  key: string,
  fallback: T,
  sanitize?: (raw: unknown) => T,
  deferPersistence?: { current: boolean },
): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const raw = loadJson(key, null);
    if (raw === null) return fallback;
    return sanitize ? sanitize(raw) : (raw as T);
  });
  const setPersisted = useCallback(
    (next: T) => {
      setValue(next);
      if (!deferPersistence?.current) save(key, next);
    },
    [key, deferPersistence],
  );
  return [value, setPersisted];
}

function sanitizeOptions(raw: unknown): DiffOptions {
  const o = (raw ?? {}) as Partial<DiffOptions>;
  return {
    ignoreCase: o.ignoreCase === true,
    ignoreWhitespace: o.ignoreWhitespace === true,
    ignoreLineEndings: o.ignoreLineEndings === true,
    ignoreQuoteStyle: o.ignoreQuoteStyle === true,
    ignoreDashStyle: o.ignoreDashStyle === true,
    context:
      o.context === 'all'
        ? 'all'
        : typeof o.context === 'number' && Number.isSafeInteger(o.context) && o.context >= 0
          ? o.context
          : DEFAULT_OPTIONS.context,
    granularity:
      o.granularity === 'words' || o.granularity === 'smart'
        ? o.granularity
        : 'chars',
    ignoreRules: sanitizeIgnoreRules(o.ignoreRules),
  };
}

function getInitialTheme(): Theme {
  const stored = loadString(storageKeys.theme, '');
  if (stored === 'light' || stored === 'dark') return stored;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export default function App() {
  const narrow = useSyncExternalStore(subscribeToScreen, () => window.matchMedia(narrowScreenQuery).matches);
  const railInDialog = useSyncExternalStore(
    useCallback((onChange: () => void) => {
      const query = window.matchMedia(compactRailQuery);
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    }, []),
    () => window.matchMedia(compactRailQuery).matches,
  );
  const [draft] = useState(loadDraft);
  const [oldText, setOldText] = useState(draft.oldText);
  const [newText, setNewText] = useState(draft.newText);
  const [hasCompared, setHasCompared] = useState(draft.compared);
  // Opening a shared comparison does not rewrite this browser's draft or
  // preferences. It stays in memory unless the user explicitly saves a copy.
  const sharedWorkspace = useRef(false);
  const newDraftAwaitingInput = useRef(false);
  const [options, setOptions] = usePersistedState<DiffOptions>(
    storageKeys.options,
    DEFAULT_OPTIONS,
    sanitizeOptions,
    sharedWorkspace,
  );
  const [viewPreference, setViewPreference] = useState<ViewMode | null>(() => {
    const stored = loadString(storageKeys.viewMode, '');
    return stored === 'inline' || stored === 'side-by-side' ? stored : null;
  });
  const setViewMode = useCallback((mode: ViewMode) => {
    setViewPreference(mode);
    if (!sharedWorkspace.current) save(storageKeys.viewMode, mode);
  }, []);
  const [wrapPreference, setWrap] = usePersistedState<boolean | null>(
    storageKeys.wrap,
    null,
    (v) => typeof v === 'boolean' ? v : null,
    sharedWorkspace,
  );
  const viewMode = viewPreference ?? (narrow ? 'inline' : 'side-by-side');
  const wrap = wrapPreference ?? narrow;
  const [lineNumbers, setLineNumbers] = usePersistedState(
    storageKeys.lineNumbers,
    true,
    (v) => v === true,
    sharedWorkspace,
  );
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  const [result, setResult] = useState<DiffResult | null>(null);
  const [resultInput, setResultInput] = useState<ComparisonInput | null>(null);
  const [comparisonError, setComparisonError] = useState<string | null>(null);
  const [computing, setComputing] = useState(false);
  const [patch, setPatch] = useState<string | null>(null);
  const [patchUnavailableReason, setPatchUnavailableReason] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastUndo, setToastUndo] = useState<(() => void) | null>(null);
  const [globalDrag, setGlobalDrag] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aiSummaryTarget, setAiSummaryTarget] = useState<DiffResult | null>(null);
  const [textReviewOpen, setTextReviewOpen] = useState(false);
  const [textReviewAnchor, setTextReviewAnchor] = useState<{ side: 'original' | 'changed'; line: number } | null>(null);
  const [hasReviewNotes, setHasReviewNotes] = useState(false);
  const hasReviewNotesRef = useRef(false);
  const setReviewNotesPresence = useCallback((present: boolean) => {
    hasReviewNotesRef.current = present;
    setHasReviewNotes(present);
  }, []);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [diffAppearance, setDiffAppearance] = useState(loadDiffAppearance);
  const [reviewWorkspaceKey, setReviewWorkspaceKey] = useState(0);
  const resetTextReview = useCallback(() => {
    setTextReviewOpen(false);
    setTextReviewAnchor(null);
    setReviewWorkspaceKey(key => key + 1);
  }, []);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchSelection, setSearchSelection] = useState<{
    index: ReturnType<typeof indexDiffMatches>;
    ordinal: number;
  } | null>(null);
  const [expandedIndices, setExpandedIndices] = useState<Set<number>>(() => new Set());
  const [currentChangeIndex, setCurrentChangeIndex] = useState<number | null>(null);
  const [changeJump, setChangeJump] = useState<ChangeJump | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarOpener = useRef<HTMLElement | null>(null);
  const [advancedFiltersRequest, setAdvancedFiltersRequest] = useState(0);
  const [sessionNameDialogOpen, setSessionNameDialogOpen] = useState(false);
  const [sessionName, setSessionName] = useState<string | null>(draft.sessionName);
  const [savedOpen, setSavedOpen] = useState(false);
  const [savedEntries, setSavedEntries] = useState<SavedComparison[]>([]);
  const [savedLoadError, setSavedLoadError] = useState<string | null>(null);
  const [activeSavedId, setActiveSavedId] = useState<string | null>(draft.savedId);
  const [savedContent, setSavedContent] = useState<{ id: string; snapshot: SessionSnapshot } | null>(null);
  const [saving, setSaving] = useState<{ id: string; snapshot: SessionSnapshot } | null>(null);
  const [replaceRequest, setReplaceRequest] = useState<string | null>(null);
  const updateReady = useSyncExternalStore(appUpdate.subscribe, appUpdate.available, () => false);
  const [updating, setUpdating] = useState(false);
  const [updateWarning, setUpdateWarning] = useState<string | null>(null);
  // Reports whether the workspace would survive a reload.
  const persistDraft = useRef<() => boolean>(() => true);
  const [incomingShare, setIncomingShare] = useState<IncomingShare | null>(null);
  const [outgoingShare, setOutgoingShare] = useState<OutgoingShare | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [syntaxEnabled, setSyntaxEnabled] = usePersistedState(
    storageKeys.syntax,
    true,
    (v) => v === true,
    sharedWorkspace,
  );
  const [syntaxLanguage, setSyntaxLanguage] = useState(() => normalizeSyntaxLanguage(draft.syntaxLanguage));
  const [tokenizer, setTokenizer] = useState<LineTokenizer | null>(null);
  const [fileNames, setFileNames] = useState(draft.names);
  const [sourceReady, setSourceReady] = useState(draft.ready);
  const [mergePast, setMergePast] = useState<MergeSnapshot[]>([]);
  const [mergeFuture, setMergeFuture] = useState<MergeSnapshot[]>([]);
  const [printReport, setPrintReport] = useState<PrintReportRequest | null>(
    null,
  );

  const workerRef = useRef<Worker | null>(null);
  const workerJobRef = useRef<WorkerJob | null>(null);
  const workerWatchdogRef = useRef<number | undefined>(undefined);
  const seqRef = useRef(0);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const themeOverridden = useRef(loadString(storageKeys.theme, '') !== '');
  const lastVisibleContextRef = useRef<number | 'all'>(
    options.context === 0 ? 'all' : options.context,
  );
  const expectedMergeTextRef = useRef<MergeSnapshot | null>(null);
  const pendingMergeFocusIndexRef = useRef<number | null>(null);
  const lastLocalSave = useRef<{
    id: string;
    snapshot: SessionSnapshot;
    pending?: Promise<void>;
  } | null>(null);
  const openedSavedBaseline = useRef<string | null>(null);
  const replaceResolver = useRef<((confirmed: boolean) => void) | null>(null);
  const replacementInFlight = useRef(false);
  const importRequestId = useRef(0);
  const sourceReadTickets = useRef({ old: 0, new: 0 });
  const beginSourceRead = useCallback((side: 'old' | 'new') => {
    const ticket = ++sourceReadTickets.current[side];
    return () => sourceReadTickets.current[side] === ticket;
  }, []);
  const invalidateSourceReads = useCallback(() => {
    sourceReadTickets.current.old++;
    sourceReadTickets.current.new++;
  }, []);
  const incomingShareEpoch = useRef(0);
  const savedRevision = useRef<{ id: string; value: string } | null>(
    draft.savedId && draft.savedRevision ? { id: draft.savedId, value: draft.savedRevision } : null,
  );
  const workspaceHeading = useRef<HTMLHeadingElement>(null);
  const activeSaved = savedEntries.find((entry) => entry.id === activeSavedId);
  const draftSavedRevision = savedRevision.current?.id === activeSavedId ? savedRevision.current.value : null;
  const displayName = activeSaved?.name ?? sessionName;
  const savedBaseline = activeSavedId && savedContent?.id === activeSavedId ? savedContent.snapshot : null;

  const comparisonInput = useMemo<ComparisonInput>(() => ({
    oldText, newText, options, oldName: fileNames.old, newName: fileNames.new,
  }), [oldText, newText, options, fileNames]);
  const freshResult = result != null && !result.aborted && resultInput === comparisonInput;
  // A responsive default is not a deliberate change to the saved preferences.
  const snapshotView = viewPreference ?? savedBaseline?.viewMode ?? viewMode;
  const snapshotWrap = wrapPreference ?? savedBaseline?.wrap ?? wrap;
  const sessionSnapshot = useMemo<SessionSnapshot>(() => ({
    ...comparisonInput,
    oldReady: sourceReady.old, newReady: sourceReady.new,
    viewMode: snapshotView, wrap: snapshotWrap, lineNumbers, syntaxEnabled,
    syntaxLanguage,
  }), [comparisonInput, sourceReady, snapshotView, snapshotWrap, lineNumbers, syntaxEnabled, syntaxLanguage]);
  const saveStatus: SaveStatus = activeSavedId && saving?.id === activeSavedId ? 'saving'
    : savedBaseline && equalSnapshots(savedBaseline, sessionSnapshot) ? 'saved'
    : activeSavedId && !savedBaseline && !savedLoadError ? 'checking' : 'unsaved';
  const currentWorkspace = useRef({ sessionSnapshot, hasCompared });
  useLayoutEffect(() => {
    currentWorkspace.current = { sessionSnapshot, hasCompared };
  }, [sessionSnapshot, hasCompared]);
  const activeFilters = [
    ...(options.ignoreWhitespace ? ['Whitespace'] : []),
    ...(options.ignoreCase ? ['Case'] : []),
    ...(options.ignoreLineEndings ? ['Line endings'] : []),
    ...(options.ignoreQuoteStyle ? ['Quote style'] : []),
    ...(options.ignoreDashStyle ? ['Dash style'] : []),
  ];
  const ruleCount = options.ignoreRules.filter((rule) => rule.enabled).length;
  if (ruleCount > 0) activeFilters.push(`${ruleCount} custom ${ruleCount === 1 ? 'rule' : 'rules'}`);

  const showToast = useCallback((message: string) => {
    setToast(message);
    setToastUndo(null);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      setToastUndo(null);
    }, 4000);
  }, []);

  const retireWorker = useCallback(() => {
    window.clearTimeout(workerWatchdogRef.current);
    workerWatchdogRef.current = undefined;
    workerRef.current?.terminate();
    workerRef.current = null;
    workerJobRef.current = null;
  }, []);

  const ensureWorker = useCallback(() => {
    if (workerRef.current) return workerRef.current;
    const w = new Worker(new URL('./diffWorker.ts', import.meta.url), {
      type: 'module',
    });
    w.onmessage = (e: MessageEvent<DiffWorkerResponse>) => {
      const msg = e.data;
      const job = workerJobRef.current;
      if (workerRef.current !== w || !job || msg.id !== job.id || msg.kind !== job.phase) return;
      window.clearTimeout(workerWatchdogRef.current);
      workerWatchdogRef.current = undefined;
      if (msg.kind === 'patch') {
        workerJobRef.current = null;
        setPatch(msg.patch ?? null);
        setPatchUnavailableReason(msg.patchUnavailableReason ?? null);
        return;
      }

      setComputing(false);
      if (!msg.ok) {
        workerJobRef.current = null;
        setComparisonError(msg.error);
        return;
      }
      setResult(msg.result);
      setResultInput(job.input);
      if (msg.result.aborted) {
        workerJobRef.current = null;
        return;
      }

      job.phase = 'patch';
      workerWatchdogRef.current = window.setTimeout(() => {
        if (workerRef.current !== w || workerJobRef.current !== job || job.phase !== 'patch') return;
        retireWorker();
        setPatchUnavailableReason('Patch unavailable: export timed out. The comparison is still available.');
      }, PATCH_TIMEOUT_MS);
    };
    w.onerror = () => {
      if (workerRef.current !== w) return;
      const phase = workerJobRef.current?.phase;
      retireWorker();
      if (phase === 'display') {
        setComputing(false);
        setComparisonError('Diff worker failed — try smaller inputs.');
      } else if (phase === 'patch') {
        setPatchUnavailableReason('Patch unavailable: export failed. The comparison is still available.');
      }
    };
    workerRef.current = w;
    return w;
  }, [retireWorker]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    save(storageKeys.theme, theme);
    // Installed windows paint their title bar with this; match the header.
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#16181d' : '#ffffff');
  }, [theme]);

  useEffect(() => {
    const header = document.querySelector<HTMLElement>('.header');
    const root = document.documentElement;
    if (!header) return;
    const update = () =>
      root.style.setProperty('--header-h', `${header.offsetHeight}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(header);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => {
      if (!themeOverridden.current) setTheme(e.matches ? 'dark' : 'light');
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useLayoutEffect(() => retireWorker, [retireWorker]);

  useEffect(() => {
    if (options.context !== 0) {
      lastVisibleContextRef.current = options.context;
    }
  }, [options.context]);

  const detectedLanguage = useMemo(
    () => detectLang(fileNames.old, fileNames.new, oldText, newText),
    [fileNames.old, fileNames.new, oldText, newText],
  );
  const activeLanguage = syntaxEnabled ? syntaxLanguage : 'text';
  const syntaxLang = activeLanguage === 'auto' ? detectedLanguage : activeLanguage;
  const handleSyntaxLanguageChange = (language: SyntaxLanguage) => {
    setSyntaxLanguage(language);
    if (language !== 'text') setSyntaxEnabled(true);
  };
  const handleSyntaxToggle = (enabled: boolean) => {
    if (enabled && syntaxLanguage === 'text') setSyntaxLanguage('auto');
    setSyntaxEnabled(enabled);
  };

  useEffect(() => {
    if (!syntaxEnabled) {
      setTokenizer(null);
      return;
    }
    let cancelled = false;
    createLineTokenizer(syntaxLang, theme).then(
      (t) => { if (!cancelled) setTokenizer(t); },
      () => { if (!cancelled) setTokenizer(null); },
    );
    return () => {
      cancelled = true;
    };
  }, [syntaxEnabled, syntaxLang, theme]);
  useLayoutEffect(() => {
    setPatch(null);
    setPatchUnavailableReason(null);
    if (!hasCompared) {
      setResult(null);
      setResultInput(null);
      setComputing(false);
      setComparisonError(null);
      return;
    }
    setComparisonError(null);
    setComputing(true);
    const id = ++seqRef.current;
    const timer = window.setTimeout(() => {
      try {
        const w = ensureWorker();
        const job: WorkerJob = { id, input: comparisonInput, phase: 'display' };
        workerJobRef.current = job;
        w.postMessage({
          id,
          ...comparisonInput,
          oldName: comparisonInput.oldName ?? undefined,
          newName: comparisonInput.newName ?? undefined,
        });
        workerWatchdogRef.current = window.setTimeout(() => {
          if (workerRef.current !== w || workerJobRef.current !== job || job.phase !== 'display') return;
          retireWorker();
          setComputing(false);
          setComparisonError(
            'Comparison timed out. Check custom regex rules or try smaller inputs.',
          );
        }, WORKER_TIMEOUT_MS);
      } catch {
        retireWorker();
        setComputing(false);
        setComparisonError('Could not start the diff worker. Try reloading this page.');
      }
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      // Cancel obsolete display or patch work before a new input is presented.
      // A busy worker would otherwise queue the new comparison behind it.
      if (workerJobRef.current?.id === id) retireWorker();
    };
  }, [
    comparisonInput,
    hasCompared,
    ensureWorker,
    retireWorker,
  ]);

  // Reset expanded gaps when inputs or context settings change
  useEffect(() => {
    setExpandedIndices(new Set());
    setCurrentChangeIndex(null);
    setChangeJump(null);
  }, [comparisonInput]);

  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');
    let dragCounter = 0;
    let active = true;
    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragCounter++;
      setGlobalDrag(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onDragLeave = () => {
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) setGlobalDrag(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragCounter = 0;
      setGlobalDrag(false);
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      const side = e.clientX < window.innerWidth / 2 ? 'old' : 'new';
      const isCurrent = beginSourceRead(side);
      const before = currentWorkspace.current;
      readTextSourceFile(file)
        .then((text) => {
          const now = currentWorkspace.current;
          if (!active || !isCurrent() || before.hasCompared !== now.hasCompared) return;
          const a = before.sessionSnapshot;
          const b = now.sessionSnapshot;
          const targetLeft = side === 'old';
          const unchanged = targetLeft
            ? a.oldText === b.oldText && a.oldName === b.oldName && a.oldReady === b.oldReady
            : a.newText === b.newText && a.newName === b.newName && a.newReady === b.newReady;
          if (!unchanged) return;
          setFileNames((names) => ({
            ...names,
            [side]: file.name,
          }));
          if (targetLeft) {
            setOldText(text);
            setSourceReady((ready) => ({ ...ready, old: true }));
          } else {
            setNewText(text);
            setSourceReady((ready) => ({ ...ready, new: true }));
          }
        })
        .catch((error: unknown) => {
          if (active && isCurrent() && error instanceof Error) showToast(error.message);
        });
    };
    const resetDropOverlay = () => {
      dragCounter = 0;
      setGlobalDrag(false);
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('drop', resetDropOverlay, true);
    window.addEventListener('dragend', onDragLeave);
    return () => {
      active = false;
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('drop', resetDropOverlay, true);
      window.removeEventListener('dragend', onDragLeave);
    };
  }, [beginSourceRead, showToast]);

  useEffect(() => {
    const persist = () => {
      if (sharedWorkspace.current) return !sourceReady.old && !sourceReady.new;
      if (newDraftAwaitingInput.current) {
        if (!sourceReady.old && !sourceReady.new) return true;
        newDraftAwaitingInput.current = false;
        save(storageKeys.options, options);
      }
      const next: TextDraft = {
        oldText, newText, names: fileNames, ready: sourceReady,
        compared: hasCompared, savedId: activeSavedId, sessionName,
        savedRevision: draftSavedRevision,
        syntaxLanguage,
      };
      return save(storageKeys.draft, next);
    };
    persistDraft.current = persist;
    if (sharedWorkspace.current) return;
    const timer = window.setTimeout(persist, 500);
    window.addEventListener('pagehide', persist);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', persist);
    };
  }, [oldText, newText, fileNames, sourceReady, hasCompared, activeSavedId, draftSavedRevision, sessionName, syntaxLanguage, options]);

  useEffect(() => {
    const inspect = () => {
      incomingShareEpoch.current++;
      const hash = window.location.hash;
      try {
        const session = parseShareFragment(hash);
        setIncomingShare(session ? { hash, session } : null);
      } catch {
        setIncomingShare({ hash, session: null });
      }
    };
    inspect();
    window.addEventListener('hashchange', inspect);
    return () => window.removeEventListener('hashchange', inspect);
  }, []);

  useEffect(() => {
    if (!savedOpen && !activeSavedId) return;
    let cancelled = false;
    listSavedComparisons().then(
      (entries) => {
        if (cancelled) return;
        setSavedEntries(entries);
        setSavedLoadError(null);
      },
      () => {
        if (!cancelled) setSavedLoadError('Saved comparisons are unavailable in this browser.');
      },
    );
    return () => { cancelled = true; };
  }, [savedOpen, activeSavedId]);

  useEffect(() => {
    if (!activeSavedId || savedBaseline) return;
    let cancelled = false;
    readSavedComparison(activeSavedId).then(
      ({ session }) => {
        if (!cancelled) setSavedContent({ id: activeSavedId, snapshot: snapshotSession(session) });
      },
      () => {
        if (!cancelled) setActiveSavedId((current) => current === activeSavedId ? null : current);
      },
    );
    return () => { cancelled = true; };
  }, [activeSavedId, savedBaseline]);

  const upsertSavedEntry = useCallback((entry: SavedComparison) => {
    setSavedEntries((entries) => [...entries.filter(({ id }) => id !== entry.id), entry]);
  }, []);

  const persistSaved = useCallback((entry: SavedComparison, automatic = false) => {
    const marker: NonNullable<typeof lastLocalSave.current> = {
      id: entry.id, snapshot: sessionSnapshot,
    };
    setSaving(marker);
    const previous = lastLocalSave.current;
    const pending = (async () => {
      if (previous?.id === entry.id) await previous.pending;
      const base = savedRevision.current;
      if (base?.id !== entry.id) throw new SavedComparisonConflict();
      const updated = await updateSavedComparison(entry.id, {
        session: createComparisonSession({ ...sessionSnapshot, name: entry.name }),
        baseRevision: base.value,
        automatic,
      });
      savedRevision.current = { id: entry.id, value: updated.savedAt };
      setSavedContent({ id: entry.id, snapshot: sessionSnapshot });
      upsertSavedEntry(updated);
    })().catch((error: unknown) => {
      if (lastLocalSave.current === marker) lastLocalSave.current = null;
      if (error instanceof SavedComparisonConflict) {
        setActiveSavedId((current) => current === entry.id ? null : current);
      }
      throw error;
    }).finally(() => {
      marker.pending = undefined;
      setSaving((current) => current === marker ? null : current);
    });
    marker.pending = pending;
    lastLocalSave.current = marker;
    return pending;
  }, [sessionSnapshot, upsertSavedEntry]);

  const flushAutosave = useCallback(() => {
    if (!activeSaved?.autosave || !hasCompared || !savedBaseline) return;
    const last = lastLocalSave.current;
    const pending = last?.id === activeSaved.id && equalSnapshots(last.snapshot, sessionSnapshot)
      ? last.pending : last?.pending || !equalSnapshots(savedBaseline, sessionSnapshot)
        ? persistSaved(activeSaved, true) : undefined;
    return pending?.then(() => true, (error: unknown) => {
      showToast(error instanceof SavedComparisonConflict ? error.message :
        'Could not autosave this comparison. Export a backup to keep your edits.');
      return false;
    });
  }, [activeSaved, hasCompared, savedBaseline, sessionSnapshot, persistSaved, showToast]);

  const finishReplacePrompt = useCallback((confirmed: boolean) => {
    const resolve = replaceResolver.current;
    replaceResolver.current = null;
    setReplaceRequest(null);
    resolve?.(confirmed);
  }, []);

  const allowReplace = useCallback(async (action: string) => {
    if (replacementInFlight.current) return false;
    replacementInFlight.current = true;
    try {
      const pending = flushAutosave();
      const savedPending = pending ? await pending : null;
      if (savedPending === false) return false;
      const confirmed = !hasReviewNotesRef.current && (savedPending === true ||
        (!sourceReady.old && !sourceReady.new) || saveStatus === 'saved')
          ? true : await new Promise<boolean>((resolve) => {
            replaceResolver.current = resolve;
            setReplaceRequest(action);
          });
      if (!confirmed) return false;
      const latest = currentWorkspace.current;
      if (latest.hasCompared !== hasCompared ||
        !equalSnapshots(latest.sessionSnapshot, sessionSnapshot)) {
        showToast('The workspace changed while preparing to switch. Your edits were kept.');
        return false;
      }
      return true;
    } finally {
      replacementInFlight.current = false;
    }
  }, [flushAutosave, hasCompared, sourceReady, saveStatus, sessionSnapshot, showToast]);

  const applyUpdate = useCallback(async () => {
    setUpdateWarning(null);
    setUpdating(true);
    const outcome = await appUpdate.apply();
    if (outcome === 'reloading') return;
    setUpdating(false);
    showToast(outcome === 'other-windows'
      ? 'DiffLens is open in another window or tab. Close it, then update.'
      : 'The update could not start. Close all DiffLens windows, then reopen it.');
  }, [showToast]);

  const handleUpdate = useCallback(async () => {
    if (await flushAutosave() === false) return;
    const kept = persistDraft.current();
    if (hasReviewNotesRef.current) {
      setUpdateWarning('Updating reloads DiffLens and clears your line notes. To keep them, download a notes file from Review first.');
    } else if (!kept) {
      setUpdateWarning(sharedWorkspace.current
        ? 'This comparison came from a link and is not saved on this device. Updating reloads DiffLens and closes it.'
        : 'This comparison is too large to keep as a draft. Save it before updating, or it will be lost when DiffLens reloads.');
    } else await applyUpdate();
  }, [applyUpdate, flushAutosave]);

  const currentAllowReplace = useRef(allowReplace);
  useLayoutEffect(() => { currentAllowReplace.current = allowReplace; }, [allowReplace]);

  useEffect(() => {
    if (activeSaved && openedSavedBaseline.current === activeSaved.id) {
      lastLocalSave.current = { id: activeSaved.id, snapshot: sessionSnapshot };
      openedSavedBaseline.current = null;
    }
    if (!activeSaved?.autosave || !hasCompared) return;
    const timer = window.setTimeout(flushAutosave, 600);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushAutosave();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeSaved, hasCompared, flushAutosave, sessionSnapshot]);

  useEffect(() => {
    const expected = expectedMergeTextRef.current;
    if (
      expected &&
      expected.oldText === oldText &&
      expected.newText === newText
    ) {
      expectedMergeTextRef.current = null;
      return;
    }
    setMergePast([]);
    setMergeFuture([]);
  }, [oldText, newText]);

  const handleNewDiff = useCallback(async () => {
    if (!await allowReplace(sharedWorkspace.current
      ? 'Start a new comparison? Its text will replace this browser’s draft.'
      : 'Start a new comparison?')) return;
    resetTextReview();
    const previousWasShared = sharedWorkspace.current;
    newDraftAwaitingInput.current = previousWasShared;
    const clearRequestId = ++importRequestId.current;
    invalidateSourceReads();
    const hadSources = sourceReady.old || sourceReady.new;
    const prevOld = oldText;
    const prevNew = newText;
    const prevNames = fileNames;
    const prevOptions = options;
    const prevReady = sourceReady;
    const prevSessionName = sessionName;
    const prevSavedId = activeSavedId;
    setOldText('');
    setNewText('');
    setHasCompared(false);
    setActiveSavedId(null);
    setOptions(DEFAULT_OPTIONS);
    sharedWorkspace.current = false;
    setSyntaxLanguage('auto');
    lastVisibleContextRef.current = DEFAULT_OPTIONS.context;
    setFileNames({ old: null, new: null });
    setSourceReady({ old: false, new: false });
    setSessionName(null);
    setSessionNameDialogOpen(false);
    setSidebarOpen(false);
    setAdvancedFiltersRequest(0);
    setExpandedIndices(new Set());
    setCurrentChangeIndex(null);
    setChangeJump(null);
    setSearchQuery('');
    setSearchOpen(false);
    setEditorOpen(false);
    setMergePast([]);
    setMergeFuture([]);
    expectedMergeTextRef.current = null;
    pendingMergeFocusIndexRef.current = null;
    if (hadSources) {
      window.clearTimeout(toastTimerRef.current);
      setToast('Cleared');
      const undo = () => {
        const now = currentWorkspace.current;
        if (clearRequestId !== importRequestId.current || now.sessionSnapshot.oldReady || now.sessionSnapshot.newReady || now.hasCompared) {
          showToast('The workspace changed after clearing. Your current edits were kept.');
          return;
        }
        sharedWorkspace.current = previousWasShared;
        newDraftAwaitingInput.current = false;
        setOldText(prevOld);
        setNewText(prevNew);
        setFileNames(prevNames);
        setSourceReady(prevReady);
        setSessionName(prevSessionName);
        setActiveSavedId(prevSavedId);
        setHasCompared(hasCompared);
        setOptions(prevOptions);
        setSyntaxLanguage(syntaxLanguage);
        setToast('Restored');
        setToastUndo(null);
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = window.setTimeout(() => setToast(null), 2000);
      };
      setToastUndo(() => undo);
      const id = window.setTimeout(() => {
        setToast(null);
        setToastUndo(null);
      }, 6000);
      toastTimerRef.current = id;
    }
  }, [
    invalidateSourceReads,
    setOptions,
    oldText,
    newText,
    fileNames,
    options,
    sourceReady,
    sessionName,
    activeSavedId,
    hasCompared,
    allowReplace,
    resetTextReview,
    showToast,
    syntaxLanguage,
  ]);

  const finishSampleTransition = useCallback(() => {
    // A sample starts a local workspace. Keep a link's filters and view
    // settings out of it, including when the user first cleared the link.
    if (sharedWorkspace.current || newDraftAwaitingInput.current) {
      sharedWorkspace.current = true;
      const browserOptions = sanitizeOptions(loadJson(storageKeys.options, null));
      setOptions(browserOptions);
      lastVisibleContextRef.current = browserOptions.context === 0 ? 'all' : browserOptions.context;
      const browserView = loadString(storageKeys.viewMode, '');
      setViewPreference(browserView === 'inline' || browserView === 'side-by-side' ? browserView : null);
      const browserWrap = loadJson<unknown>(storageKeys.wrap, null);
      setWrap(typeof browserWrap === 'boolean' ? browserWrap : null);
      const browserLines = loadJson<unknown>(storageKeys.lineNumbers, null);
      setLineNumbers(browserLines === null || browserLines === true);
      const browserSyntax = loadJson<unknown>(storageKeys.syntax, null);
      setSyntaxEnabled(browserSyntax === null || browserSyntax === true);
    }
    sharedWorkspace.current = false;
    newDraftAwaitingInput.current = false;
  }, [setLineNumbers, setOptions, setSyntaxEnabled, setWrap]);

  const handleLoadSample = useCallback(async () => {
    if (!await allowReplace('Replace these sources with sample text?')) return;
    resetTextReview();
    finishSampleTransition();
    invalidateSourceReads();
    importRequestId.current++;
    // Samples are also reachable from an existing result. Do not display or
    // let line actions use the previous result while the new worker runs.
    setResult(null);
    setResultInput(null);
    setPatch(null);
    setOldText(SAMPLE_ORIGINAL);
    setNewText(SAMPLE_CHANGED);
    setFileNames({ old: null, new: null });
    setSyntaxLanguage('auto');
    setSourceReady({ old: true, new: true });
    setHasCompared(true);
    setActiveSavedId(null);
    setSessionName(null);
    setExpandedIndices(new Set());
    setMergePast([]);
    setMergeFuture([]);
  }, [allowReplace, finishSampleTransition, invalidateSourceReads, resetTextReview]);

  const handleSelectPreset = useCallback(async (preset: SamplePreset) => {
    if (!await allowReplace(`Open the ${preset.label} sample?`)) return;
    resetTextReview();
    finishSampleTransition();
    invalidateSourceReads();
    importRequestId.current++;
    setResult(null);
    setResultInput(null);
    setPatch(null);
    setOldText(preset.oldText);
    setNewText(preset.newText);
    setFileNames({ old: preset.oldName, new: preset.newName });
    setSyntaxLanguage('auto');
    setSourceReady({ old: true, new: true });
    setHasCompared(true);
    setActiveSavedId(null);
    setSessionName(null);
    setExpandedIndices(new Set());
    setMergePast([]);
    setMergeFuture([]);
  }, [allowReplace, finishSampleTransition, invalidateSourceReads, resetTextReview]);

  const handleSwap = useCallback(() => {
    invalidateSourceReads();
    setOldText(newText);
    setNewText(oldText);
    setFileNames((names) => ({ old: names.new, new: names.old }));
    setSourceReady((ready) => ({ old: ready.new, new: ready.old }));
    setExpandedIndices(new Set());
    setMergePast([]);
    setMergeFuture([]);
  }, [invalidateSourceReads, oldText, newText]);

  const handleCopyPatch = useCallback(async () => {
    if (!freshResult || patch === null) return;
    try {
      await navigator.clipboard.writeText(patch);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('Could not access the clipboard.');
    }
  }, [freshResult, patch, showToast]);

  const handleCopyMarkdown = useCallback(async () => {
    if (!freshResult || patch === null) return;
    try {
      await navigator.clipboard.writeText(formatMarkdownPatch(patch));
      setCopiedMarkdown(true);
      showToast('Copied Markdown diff to clipboard');
      window.setTimeout(() => setCopiedMarkdown(false), 2000);
    } catch {
      showToast('Could not access the clipboard.');
    }
  }, [freshResult, patch, showToast]);

  const triggerDownload = useCallback((blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const restoreSession = useCallback(
    (session: ComparisonSession, entry?: SavedComparison, fromLink = false) => {
      invalidateSourceReads();
      resetTextReview();
      const { original, changed } = session.sources;
      const preferences = session.preferences;
      sharedWorkspace.current = fromLink;
      newDraftAwaitingInput.current = false;

      setResult(null);
      setResultInput(null);
      setPatch(null);
      setOldText(original.text);
      setNewText(changed.text);
      setFileNames({ old: original.name, new: changed.name });
      setSourceReady({ old: original.ready, new: changed.ready });
      setHasCompared(original.ready && changed.ready);
      setActiveSavedId(entry?.id ?? null);
      setSavedContent(entry ? { id: entry.id, snapshot: snapshotSession(session) } : null);
      savedRevision.current = entry ? { id: entry.id, value: entry.savedAt } : null;
      openedSavedBaseline.current = entry?.id ?? null;
      setSessionName(session.name);
      setOptions(preferences.options);
      setViewMode(preferences.viewMode);
      setWrap(preferences.wrap);
      setLineNumbers(preferences.lineNumbers);
      setSyntaxEnabled(preferences.syntaxEnabled);
      setSyntaxLanguage(normalizeSyntaxLanguage(preferences.syntaxLanguage));
      lastVisibleContextRef.current = preferences.options.context === 0
        ? 'all'
        : preferences.options.context;
      setExpandedIndices(new Set());
      setCurrentChangeIndex(null);
      setChangeJump(null);
      setSidebarOpen(false);
      setAdvancedFiltersRequest(0);
      setSearchOpen(false);
      setSearchQuery('');
      setEditorOpen(false);
      setSessionNameDialogOpen(false);
      setSavedOpen(false);
      setMergePast([]);
      setMergeFuture([]);
      expectedMergeTextRef.current = null;
      pendingMergeFocusIndexRef.current = null;

      showToast(`Loaded session “${session.name}”`);
    },
    [
      invalidateSourceReads,
      setLineNumbers,
      setOptions,
      setSyntaxEnabled,
      resetTextReview,
      setViewMode,
      setWrap,
      showToast,
    ],
  );

  const consumeShare = (share: IncomingShare): boolean => {
    if (window.location.hash !== share.hash) return false;
    const url = new URL(window.location.href);
    url.hash = '';
    try {
      window.history.replaceState(window.history.state, '', url.href);
    } catch {
      showToast('Could not clear the link from the address bar. The workspace was kept.');
      return false;
    }
    setIncomingShare(null);
    return true;
  };

  const openIncomingShare = async (share: IncomingShare) => {
    if (!share.session || !consumeShare(share)) return;
    const epoch = ++incomingShareEpoch.current;
    const requestId = ++importRequestId.current;
    if (!await currentAllowReplace.current('Open this shared comparison?') ||
      epoch !== incomingShareEpoch.current || requestId !== importRequestId.current ||
      window.location.hash !== '') return;
    restoreSession(share.session, undefined, true);
  };

  const handleImportSession = useCallback(async (file: File) => {
    const requestId = ++importRequestId.current;
    if (file.size > MAX_SESSION_FILE_BYTES) {
      showToast('Could not open session: the file is larger than 32 MB.');
      return;
    }
    try {
      const session = parseComparisonSession(await file.text());
      if (requestId !== importRequestId.current ||
        !await currentAllowReplace.current('Open this comparison session?') ||
        requestId !== importRequestId.current) return;
      restoreSession(session);
    } catch (error) {
      if (requestId !== importRequestId.current) return;
      showToast(error instanceof Error ? error.message : 'Could not open session: the file is invalid.');
    }
  }, [restoreSession, showToast]);

  const handleSaveLocal = async (name: string, autosave: boolean) => {
    const requested = {
      generation: importRequestId.current, snapshot: sessionSnapshot,
      fromShare: sharedWorkspace.current, compared: hasCompared,
    };
    if (await flushAutosave() === false) throw new Error('Could not autosave the current comparison.');
    const session = createComparisonSession({ ...sessionSnapshot, viewMode, wrap, name });
    const snapshot = snapshotSession(session);
    const entry = await addSavedComparison(session, autosave);
    upsertSavedEntry(entry);
    const current = currentWorkspace.current;
    if (!sameSaveWorkspace(requested, {
      generation: importRequestId.current, snapshot: current.sessionSnapshot,
      fromShare: sharedWorkspace.current, compared: current.hasCompared,
    })) return;
    if (requested.fromShare) {
      // A link is ephemeral until explicitly saved. Resume this saved copy
      // with its own preferences, not the ones from the previous local draft.
      persistSavedShareDraft(session, entry);
      sharedWorkspace.current = false;
    }
    lastLocalSave.current = { id: entry.id, snapshot };
    savedRevision.current = { id: entry.id, value: entry.savedAt };
    setSavedContent({ id: entry.id, snapshot });
    setActiveSavedId(entry.id);
    setSessionName(null);
    setSavedOpen(false);
    showToast(`Saved “${entry.name}” on this device`);
  };

  const handleOpenSaved = async (entry: SavedComparison) => {
    const saved = await readSavedComparison(entry.id);
    if (!await currentAllowReplace.current(`Open “${entry.name}”?`)) return;
    // Autosave can update the entry being reopened while the request is pending.
    const resolved = entry.id === activeSavedId && activeSaved?.autosave
      ? await readSavedComparison(entry.id) : saved;
    importRequestId.current++;
    upsertSavedEntry(resolved.entry);
    restoreSession(resolved.session, resolved.entry);
  };

  const handleQuickSave = async () => {
    if (!activeSaved) {
      setSavedOpen(true);
      return;
    }
    try {
      await persistSaved(activeSaved);
      showToast(`Saved changes to “${activeSaved.name}”`);
    } catch (error) {
      showToast(error instanceof SavedComparisonConflict ? error.message : 'Could not save this comparison.');
    }
  };

  const handleCopySource = async (side: 'old' | 'new') => {
    try {
      await navigator.clipboard.writeText(side === 'old' ? oldText : newText);
      showToast(`Copied ${side === 'old' ? 'Original' : 'Changed'} text`);
    } catch {
      showToast('Could not access the clipboard. Use Download text instead.');
    }
  };

  const handleDownloadSource = (side: 'old' | 'new') => {
    const text = side === 'old' ? oldText : newText;
    const filename = fileNames[side]?.replace(/[/\\\r\n\t]/g, '_').trim();
    triggerDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }),
      filename || (side === 'old' ? 'original.txt' : 'changed.txt'));
  };

  const handleDownloadPatch = useCallback(() => {
    if (!freshResult) return;
    if (patch === null) {
      if (patchUnavailableReason) showToast(patchUnavailableReason);
      return;
    }
    const blob = new Blob([patch], { type: 'text/plain' });
    const base = (name: string | null) =>
      name ? name.replace(/\.[^./\\]+$/, '') : 'diff';
    triggerDownload(blob, `${base(fileNames.new)}.patch`);
  }, [freshResult, patch, patchUnavailableReason, showToast, fileNames.new, triggerDownload]);

  const openOutgoingShare = () => {
    setShareCopied(false);
    try {
      const session = createComparisonSession({ ...sessionSnapshot, viewMode, wrap, name: initialSessionName });
      setOutgoingShare({ link: createShareLink(window.location.href, session) });
    } catch (error) {
      setOutgoingShare({ error: error instanceof Error ? error.message : 'Export a session file instead.' });
    }
  };

  const copyShareLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setShareCopied(true);
      showToast('Copied comparison link to clipboard.');
    } catch {
      showToast('Could not access the clipboard. Export a session file instead.');
    }
  };

  const handleSaveSession = useCallback(
    (name: string) => {
      try {
        const session = createComparisonSession({ ...sessionSnapshot, viewMode, wrap, name });
        const serialized = serializeComparisonSession(session);
        triggerDownload(
          new Blob([serialized], { type: 'application/json' }),
          sessionFileName(session.name),
        );
        setSessionName(session.name);
        setSessionNameDialogOpen(false);
        showToast(`Exported session “${session.name}”`);
      } catch (error) {
        showToast(
            error instanceof Error ? error.message : 'Could not export session.',
        );
      }
    },
    [
      showToast,
      sessionSnapshot,
      triggerDownload,
      viewMode,
      wrap,
    ],
  );

  const handlePrintReport = useCallback(
    (reportViewMode: ViewMode) => {
      if (!freshResult) return;
      flushSync(() => {
        setPrintReport({
          viewMode: reportViewMode,
          generatedAt: new Date().toISOString(),
        });
      });
      window.print();
    },
    [freshResult],
  );

  const handleExportHtml = useCallback(() => {
    if (!freshResult || !result || result.rows.length === 0) return;
    const html = buildHtmlDiffReport({
      rows: result ? applyContext(result.rows, options.context, expandedIndices) : [],
      stats: result.stats,
      oldName: fileNames.old ?? 'original.txt',
      newName: fileNames.new ?? 'changed.txt',
      options,
    });
    const blob = new Blob([html], { type: 'text/html' });
    const base = (name: string | null) =>
      name ? name.replace(/\.[^./\\]+$/, '') : 'diff';
    triggerDownload(blob, `${base(fileNames.new)}-report.html`);
  }, [freshResult, result, options, expandedIndices, fileNames, triggerDownload]);

  const handleExportExcel = useCallback(() => {
    if (!freshResult || !result || result.aborted) return;
    try {
      const bytes = buildTextDiffXlsx({
        result, options, oldName: fileNames.old, newName: fileNames.new,
      });
      const base = (fileNames.new ?? 'diff').replace(/\.[^./\\]+$/, '').replace(/[/\\\r\n\t]/g, '_').trim();
      triggerDownload(new Blob([bytes], { type: TEXT_DIFF_XLSX_MIME }), `${base || 'diff'}-report.xlsx`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not export Excel report.');
    }
  }, [freshResult, result, options, fileNames, triggerDownload, showToast]);

  useEffect(() => {
    if (!freshResult || result !== aiSummaryTarget) {
      setAiSummaryTarget(null);
    }
  }, [aiSummaryTarget, freshResult, result]);

  const handleExpandGap = useCallback(
    (startRow: number, endRow: number) => {
      setExpandedIndices((prev) => {
        const next = new Set(prev);
        for (let k = startRow; k <= endRow; k++) {
          next.add(k);
        }
        return next;
      });
    },
    [],
  );

  const handleEditSources = useCallback(() => {
    setSearchOpen(false);
    if (editorOpen) {
      const editor = document.querySelector('.source-editor');
      const side = editor?.getAttribute('data-source-side') === 'right' ? 'right' : 'left';
      editor?.querySelector<HTMLTextAreaElement>(`.input-panel--${side} textarea`)?.focus({ preventScroll: true });
    } else {
      setEditorOpen(true);
    }
  }, [editorOpen]);
  const handleCloseEditor = useCallback(() => {
    setEditorOpen(false);
    document.querySelector<HTMLButtonElement>('[data-edit-sources]')?.focus({ preventScroll: true });
  }, []);

  const openSidebar = (advanced = false) => {
    sidebarOpener.current = document.activeElement instanceof HTMLElement
      ? document.activeElement : null;
    setSidebarOpen(true);
    if (advanced) setAdvancedFiltersRequest(request => request + 1);
  };
  useLayoutEffect(() => {
    if (!sidebarOpen || railInDialog || advancedFiltersRequest !== 0) return;
    document.querySelector<HTMLElement>('.workspace--sidebar-open .diff-sidebar [data-dialog-focus]')
      ?.focus({ preventScroll: true });
  }, [sidebarOpen, railInDialog, advancedFiltersRequest]);
  const handleCloseSidebar = useCallback(() => {
    const opener = sidebarOpener.current;
    sidebarOpener.current = null;
    setSidebarOpen(false);
    setAdvancedFiltersRequest(0);
    window.requestAnimationFrame(() => {
      if (opener?.isConnected && opener !== document.body) {
        opener.focus({ preventScroll: true });
      } else {
        document.querySelector<HTMLButtonElement>('[data-details-toggle="true"]')
          ?.focus({ preventScroll: true });
      }
    });
  }, []);

  const handleHideWhitespaceChanges = useCallback(
    (hidden: boolean) => {
      if (options.ignoreWhitespace === hidden) return;
      setOptions({ ...options, ignoreWhitespace: hidden });
    },
    [options, setOptions],
  );

  const handleHideUnchangedLines = useCallback(
    (hidden: boolean) => {
      const currentlyHidden = options.context === 0;
      if (currentlyHidden === hidden) return;

      if (hidden) {
        lastVisibleContextRef.current =
          options.context === 0 ? 'all' : options.context;
        setOptions({ ...options, context: 0 });
        return;
      }

      const restoredContext =
        lastVisibleContextRef.current === 0
          ? 'all'
          : lastVisibleContextRef.current;
      setOptions({ ...options, context: restoredContext });
    },
    [options, setOptions],
  );

  const canStartComparison = sourceReady.old && sourceReady.new;
  const hasAnySource = sourceReady.old || sourceReady.new;
  const handleCompare = () => {
    if (!canStartComparison) return;
    setHasCompared(true);
    window.requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      workspaceHeading.current?.focus({ preventScroll: true });
    });
  };

  useEffect(() => {
    const onBeforePrint = () => {
      if (
        !hasCompared ||
        !freshResult ||
        printReport
      ) {
        return;
      }
      flushSync(() => {
        setPrintReport({
          viewMode,
          generatedAt: new Date().toISOString(),
        });
      });
    };
    const onAfterPrint = () => setPrintReport(null);
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
    };
  }, [hasCompared, printReport, freshResult, viewMode]);

  const noDifferences = freshResult && result.stats != null &&
    result.stats.added + result.stats.removed + result.stats.changed === 0;
  const equalityLabel = noDifferences
    ? (oldText === newText ? 'Texts are identical' : 'No differences with current filters')
    : null;

  const lineSearch = useMemo(
    () => searchOpen ? createLineSearch(searchQuery) : null,
    [searchOpen, searchQuery],
  );
  const searchIndex = useMemo(
    () => indexDiffMatches(result?.rows ?? [], lineSearch),
    [result, lineSearch],
  );
  const searchOrdinal = searchSelection?.index === searchIndex ? searchSelection.ordinal : null;
  const selectedMatch = useMemo(
    () => searchOrdinal == null ? null : searchIndex.at(searchOrdinal),
    [searchOrdinal, searchIndex],
  );
  const navigateSearch = (step: 1 | -1) => {
    const { count } = searchIndex;
    if (!count) return;
    const ordinal = searchOrdinal == null
      ? (step === 1 ? 0 : count - 1)
      : (searchOrdinal + step + count) % count;
    setSearchSelection({ index: searchIndex, ordinal });
  };
  const toggleSearch = useCallback(() => {
    setSearchOpen((open) => !open);
    setSearchSelection(null);
  }, []);

  const visibleRows = useMemo(
    () =>
      result ? applyContext(result.rows, options.context, expandedIndices, selectedMatch?.rowIndex) : [],
    [result, options.context, expandedIndices, selectedMatch?.rowIndex],
  );
  const searchTarget = useMemo<SearchTarget | null>(() => {
    if (!result || !selectedMatch) return null;
    const visibleIndex = visibleRows.indexOf(result.rows[selectedMatch.rowIndex]);
    return visibleIndex < 0 ? null : { ...selectedMatch, visibleIndex };
  }, [result, selectedMatch, visibleRows]);

  const printRows = useMemo(
    () =>
      printReport && result
        ? applyContext(result.rows, options.context, expandedIndices)
        : [],
    [expandedIndices, options.context, printReport, result],
  );

  // DiffView virtualizes large result sets, so syntax highlighting can stay
  // lazy and only tokenize the rows that are actually mounted.
  const getTokens = useMemo(
    () => (tokenizer && syntaxLang !== 'text' && tokenizer.lang === syntaxLang
      ? (line: string) => tokenizer.getTokens(line) : null),
    [tokenizer, syntaxLang],
  );

  // Group contiguous changed rows into sections so navigation moves by hunk,
  // not line-by-line through a run of related edits.
  const changeSections = useMemo(
    () => buildChangeSections(visibleRows, result?.rows ?? visibleRows),
    [result, visibleRows],
  );

  const listedSections = useMemo(
    () => changeSections.slice(0, SECTION_LIST_CAP),
    [changeSections],
  );

  const movedSections = useMemo(
    () =>
      changeSections.filter(
        (section) => section.moveId != null && section.moveRole != null,
      ),
    [changeSections],
  );

  const ordinalBySectionStart = useMemo(() => {
    const map = new Map<number, number>();
    changeSections.forEach((section, index) => map.set(section.rowIndex, index));
    return map;
  }, [changeSections]);
  const sectionsAtStart = useMemo(
    () => new Map(changeSections.map((section) => [section.rowIndex, section])),
    [changeSections],
  );

  const activateSection = useCallback(
    (index: number, focus = true) => {
      const section = changeSections[index];
      if (!section) return;
      setCurrentChangeIndex(index);
      setSearchSelection(null);
      setChangeJump({ focus });
    },
    [changeSections],
  );

  const handleSelectChange = useCallback(
    (rowIndex: number) => {
      const index = ordinalBySectionStart.get(rowIndex);
      if (index == null) return;
      activateSection(index);
    },
    [activateSection, ordinalBySectionStart],
  );

  const handleNextChange = useCallback((focus = true) => {
    if (changeSections.length === 0) return;
    const nextIndex =
      currentChangeIndex === null
        ? 0
        : (currentChangeIndex + 1) % changeSections.length;
    activateSection(nextIndex, focus);
  }, [activateSection, changeSections.length, currentChangeIndex]);

  const handlePrevChange = useCallback((focus = true) => {
    if (changeSections.length === 0) return;
    const previousIndex =
      currentChangeIndex === null
        ? changeSections.length - 1
        : (currentChangeIndex - 1 + changeSections.length) %
          changeSections.length;
    activateSection(previousIndex, focus);
  }, [activateSection, changeSections.length, currentChangeIndex]);

  const currentMovedSectionIndex = useMemo(() => {
    if (currentChangeIndex == null) return null;
    const current = changeSections[currentChangeIndex];
    if (!current) return null;
    const index = movedSections.findIndex(
      (section) => section.rowIndex === current.rowIndex,
    );
    return index >= 0 ? index : null;
  }, [changeSections, currentChangeIndex, movedSections]);

  const activateMovedSection = useCallback(
    (index: number) => {
      const section = movedSections[index];
      if (!section) return;
      const changeIndex = ordinalBySectionStart.get(section.rowIndex);
      if (changeIndex != null) activateSection(changeIndex);
    },
    [activateSection, movedSections, ordinalBySectionStart],
  );

  const handleNextMovedSection = useCallback(() => {
    if (movedSections.length === 0) return;
    const next =
      currentMovedSectionIndex == null
        ? 0
        : (currentMovedSectionIndex + 1) % movedSections.length;
    activateMovedSection(next);
  }, [activateMovedSection, currentMovedSectionIndex, movedSections.length]);

  const handlePrevMovedSection = useCallback(() => {
    if (movedSections.length === 0) return;
    const previous =
      currentMovedSectionIndex == null
        ? movedSections.length - 1
        : (currentMovedSectionIndex - 1 + movedSections.length) %
          movedSections.length;
    activateMovedSection(previous);
  }, [activateMovedSection, currentMovedSectionIndex, movedSections.length]);

  const handleJumpToMovePair = useCallback(
    (rowIndex: number) => {
      const sectionIndex = ordinalBySectionStart.get(rowIndex);
      const peerRowIndex =
        sectionIndex == null
          ? null
          : changeSections[sectionIndex]?.movePeerRowIndex;
      if (peerRowIndex != null) handleSelectChange(peerRowIndex);
    },
    [changeSections, handleSelectChange, ordinalBySectionStart],
  );

  const currentSection: ChangeSection | null =
    currentChangeIndex == null ? null : changeSections[currentChangeIndex] ?? null;

  const applyMergeSnapshot = useCallback(
    (snapshot: MergeSnapshot, focusIndex: number) => {
      expectedMergeTextRef.current = snapshot;
      pendingMergeFocusIndexRef.current = focusIndex;
      setComputing(true);
      setOldText(snapshot.oldText);
      setNewText(snapshot.newText);
    },
    [],
  );

  const handleMergeSection = useCallback(
    (rowIndex: number, direction: MergeDirection) => {
      if (!freshResult) return;
      const sectionIndex = ordinalBySectionStart.get(rowIndex);
      if (sectionIndex == null) return;
      const section = changeSections[sectionIndex];
      if (!section) return;

      const sectionsToMerge =
        section.moveId == null
          ? [section]
          : changeSections.filter(
              (candidate) => candidate.moveId === section.moveId,
            );
      let merged: MergeSnapshot;
      try {
        merged = mergeChangeSections(oldText, newText, sectionsToMerge, direction);
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not apply this change section.');
        return;
      }
      if (merged.oldText === oldText && merged.newText === newText) return;

      const snapshot = { oldText, newText };
      setMergePast((past) => [
        ...past.slice(-(MERGE_HISTORY_LIMIT - 1)),
        snapshot,
      ]);
      setMergeFuture([]);
      applyMergeSnapshot(merged, sectionIndex);
      showToast(
        direction === 'changed-to-original'
          ? 'Applied Changed to Original'
          : 'Applied Original to Changed',
      );
    },
    [
      applyMergeSnapshot,
      changeSections,
      freshResult,
      newText,
      oldText,
      ordinalBySectionStart,
      showToast,
    ],
  );

  const handleUndoMerge = useCallback(() => {
    const snapshot = mergePast[mergePast.length - 1];
    if (!snapshot) return;
    const current = { oldText, newText };
    setMergePast((past) => past.slice(0, -1));
    setMergeFuture((future) => [
      ...future.slice(-(MERGE_HISTORY_LIMIT - 1)),
      current,
    ]);
    applyMergeSnapshot(snapshot, currentChangeIndex ?? 0);
    showToast('Merge undone');
  }, [
    applyMergeSnapshot,
    currentChangeIndex,
    mergePast,
    newText,
    oldText,
    showToast,
  ]);

  const handleRedoMerge = useCallback(() => {
    const snapshot = mergeFuture[mergeFuture.length - 1];
    if (!snapshot) return;
    const current = { oldText, newText };
    setMergeFuture((future) => future.slice(0, -1));
    setMergePast((past) => [
      ...past.slice(-(MERGE_HISTORY_LIMIT - 1)),
      current,
    ]);
    applyMergeSnapshot(snapshot, currentChangeIndex ?? 0);
    showToast('Merge redone');
  }, [
    applyMergeSnapshot,
    currentChangeIndex,
    mergeFuture,
    newText,
    oldText,
    showToast,
  ]);

  useEffect(() => {
    const requested = pendingMergeFocusIndexRef.current;
    if (requested == null || !freshResult || computing) return;
    pendingMergeFocusIndexRef.current = null;
    if (changeSections.length === 0) return;
    const focus = !document.activeElement?.matches('textarea, input, select, [contenteditable=true]');
    activateSection(Math.min(requested, changeSections.length - 1), focus);
  }, [activateSection, changeSections.length, computing, freshResult]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Ignore if user is currently typing in an input or textarea
      const target = e.target as HTMLElement;
      const inInput =
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.defaultPrevented || target?.closest('dialog[open]') || savedOpen ||
        sessionNameDialogOpen || replaceRequest || (railInDialog && sidebarOpen)) return;
      if (e.key === 'Escape' && searchOpen) {
        e.preventDefault();
        toggleSearch();
        return;
      }

      if (e.key === '?' && !inInput && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setShortcutsOpen((o) => !o);
        return;
      }

      if (!inInput && e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.key.toLowerCase() === 'n' || e.key === 'ArrowDown') {
          e.preventDefault();
          handleNextChange();
          return;
        }
        if (e.key.toLowerCase() === 'p' || e.key === 'ArrowUp') {
          e.preventDefault();
          handlePrevChange();
          return;
        }
      }

      if (!inInput && e.key === 'F7') {
        e.preventDefault();
        if (e.shiftKey) handlePrevChange();
        else handleNextChange();
        return;
      }

      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();

      if (!inInput && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedoMerge();
        else handleUndoMerge();
        return;
      }
      if (!inInput && key === 'y') {
        e.preventDefault();
        handleRedoMerge();
        return;
      }

      if (key === '1') {
        e.preventDefault();
        setViewMode('side-by-side');
      } else if (key === '2') {
        e.preventDefault();
        setViewMode('inline');
      } else if (key === 's') {
        e.preventDefault();
        handleDownloadPatch();
      } else if (key === 'f') {
        // Only hijack Ctrl/Cmd+F when a diff is visible; otherwise allow native find.
        if (hasCompared && result && (result.rows.length > 0 || noDifferences)) {
          e.preventDefault();
          toggleSearch();
        }
        return;
      } else if (key === 'e') {
        e.preventDefault();
        if (!hasCompared) {
          const missingSide = sourceReady.old ? 'right' : 'left';
          document
            .querySelector<HTMLTextAreaElement>(
              `.input-panel--${missingSide} textarea`,
            )
            ?.focus();
        } else {
          handleEditSources();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    setViewMode,
    handleDownloadPatch,
    handleNextChange,
    handlePrevChange,
    handleEditSources,
    handleUndoMerge,
    handleRedoMerge,
    hasCompared,
    sourceReady,
    result,
    noDifferences,
    railInDialog,
    sidebarOpen,
    replaceRequest,
    searchOpen,
    savedOpen,
    sessionNameDialogOpen,
    toggleSearch,
  ]);

  const initialSessionName = displayName ??
    (fileNames.old || fileNames.new
      ? `${fileNames.old ?? 'Original'} vs ${fileNames.new ?? 'Changed'}`
      : 'Comparison');
  const closeSessionName = useCallback(() => setSessionNameDialogOpen(false), []);
  const inputPanels = (
    <>
      <InputPanel
        title="Original text"
        accent="left"
        value={oldText}
        beginWorkspaceRead={() => beginSourceRead('old')}
        onChange={setOldText}
        onError={showToast}
        fileName={fileNames.old}
        onReadyChange={(ready) =>
          setSourceReady((state) => ({ ...state, old: hasCompared || ready }))
        }
        onFileInfo={(name) =>
          setFileNames((names) => ({ ...names, old: name }))
        }
      />
      <div className="panels__swap">
        <button
          type="button"
          className="btn btn--round"
          onClick={handleSwap}
          title="Swap original and changed text"
          aria-label="Swap texts"
        >
          <SwapIcon size={18} />
        </button>
      </div>
      <InputPanel
        title="Changed text"
        accent="right"
        value={newText}
        beginWorkspaceRead={() => beginSourceRead('new')}
        onChange={setNewText}
        onError={showToast}
        fileName={fileNames.new}
        onReadyChange={(ready) =>
          setSourceReady((state) => ({ ...state, new: hasCompared || ready }))
        }
        onFileInfo={(name) =>
          setFileNames((names) => ({ ...names, new: name }))
        }
      />
    </>
  );

  const jumpFromDetails = (jump: () => void) => {
    if (railInDialog) {
      sidebarOpener.current = null;
      setSidebarOpen(false);
      setAdvancedFiltersRequest(0);
    }
    jump();
  };

  const sidebar = sidebarOpen && (
    <DiffSidebar
      stats={result?.stats ?? null}
      equalityLabel={equalityLabel}
      advancedRequest={advancedFiltersRequest}
      timeMs={result?.timeMs}
      totalSections={changeSections.length}
      currentSectionIndex={currentChangeIndex}
      totalMovedSections={movedSections.length}
      currentMovedSectionIndex={currentMovedSectionIndex}
      onNextMovedSection={() => jumpFromDetails(handleNextMovedSection)}
      onPrevMovedSection={() => jumpFromDetails(handlePrevMovedSection)}
      onJumpToMovePair={(row) => jumpFromDetails(() => handleJumpToMovePair(row))}
      currentSection={currentSection}
      onMergeSection={handleMergeSection}
      sections={listedSections}
      hiddenSections={changeSections.length - listedSections.length}
      activeSectionStartRow={currentSection?.rowIndex ?? null}
      mergeDisabled={!freshResult}
      onSelectSection={(row) => jumpFromDetails(() => handleSelectChange(row))}
      options={options}
      onOptionsChange={setOptions}
      syntaxEnabled={activeLanguage !== 'text'}
      onSyntaxChange={handleSyntaxToggle}
      onClose={handleCloseSidebar}
    />
  );

  return (
    <div className={`app app--text${printReport ? ' app--print-report' : ''}`}
      style={diffAppearanceStyle(diffAppearance, theme)}>
      <a href="#main-content" className="skip-link">
        Skip to diff
      </a>
      <Header
        theme={theme}
        onToggleTheme={() => {
          themeOverridden.current = true;
          setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
        }}
        onNewDiff={handleNewDiff}
        busy={computing}
        onSelectPreset={handleSelectPreset}
        onTrySample={handleLoadSample}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onImportSession={handleImportSession}
        onShowSaved={() => setSavedOpen(true)}
        onUpdate={updateReady || updating ? () => { void handleUpdate(); } : undefined}
        updating={updating}
      />

      <div className="text-comparison-shell proof-desk">
      {!hasCompared ? (
        <main
          id="main-content"
          className="main main--landing"
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || !canStartComparison) return;
            event.preventDefault();
            void handleCompare();
          }}
        >
          <section className="text-intro">
            <h1>Compare text</h1>
            <p>Add two versions to see exactly what changed. Nothing leaves this device.</p>
          </section>
          <div className="compare-surface">
          <div className="panels">{inputPanels}</div>
          <div className="text-start">
            <p className="text-start__hint" role="status">
              {canStartComparison ? 'Both sources are ready.' : hasAnySource
                ? `Add the ${sourceReady.old ? 'changed' : 'original'} source to compare.`
                : 'Add an original and a changed source to compare.'}
            </p>
            <kbd className="text-start__key" aria-hidden="true">Ctrl/⌘ ↵</kbd>
            <button type="button" className="btn btn--primary" disabled={!canStartComparison}
              onClick={handleCompare}>Compare</button>
          </div>
          </div>
          <section className="starters" aria-labelledby="starters-title">
            <h2 id="starters-title">Or try an example</h2>
            <ul>
              {SAMPLE_PRESETS.map((preset) => (
                <li key={preset.id}>
                  <button type="button" className="starter" onClick={() => { void handleSelectPreset(preset); }}>
                    <span className="starter__name">{preset.label}</span>
                    <span className="starter__kind">{preset.category}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </main>
      ) : (
        <main
          id="main-content"
          className="main main--workspace"
        >
          <h1 className="sr-only" tabIndex={-1} ref={workspaceHeading}>Text comparison</h1>
          <SourcesBar
            oldText={oldText}
            newText={newText}
            oldName={fileNames.old}
            newName={fileNames.new}
            equalityLabel={equalityLabel}
            stats={freshResult && result && !result.aborted ? result.stats : null}
            sessionName={displayName}
            saveStatus={saveStatus}
            onSave={handleQuickSave}
            editorOpen={editorOpen}
            onEdit={editorOpen ? handleCloseEditor : handleEditSources}
            onSwap={handleSwap}
          />

          {editorOpen && <SourceEditor onClose={handleCloseEditor} narrow={narrow}>{inputPanels}</SourceEditor>}

          <div className={`workspace${sidebarOpen && !railInDialog ? ' workspace--sidebar-open' : ''}`}>
            {!railInDialog && sidebar}
            {railInDialog && sidebar && (
              <TextDialog id="text-details-sheet" labelId="diff-sidebar-title"
                className={`text-details-sheet${narrow ? '' : ' proof-desk__changes-dialog'}`}
                onClose={handleCloseSidebar}>{sidebar}</TextDialog>
            )}

            <section className="results" aria-label="Comparison results">
              <DiffToolbar
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                wrap={wrap}
                onWrapChange={setWrap}
                hideWhitespaceChanges={options.ignoreWhitespace}
                onHideWhitespaceChangesChange={handleHideWhitespaceChanges}
                ignoreCase={options.ignoreCase}
                onIgnoreCaseChange={(ignoreCase) => setOptions({ ...options, ignoreCase })}
                ignoreLineEndings={options.ignoreLineEndings}
                onIgnoreLineEndingsChange={(ignoreLineEndings) => setOptions({ ...options, ignoreLineEndings })}
                activeFilters={activeFilters}
                onOpenAdvancedFilters={() => openSidebar(true)}
                hideUnchangedLines={options.context === 0}
                onHideUnchangedLinesChange={handleHideUnchangedLines}
                lineNumbers={lineNumbers}
                onLineNumbersChange={setLineNumbers}
                syntaxLanguage={activeLanguage}
                detectedLanguage={detectedLanguage}
                onSyntaxLanguageChange={handleSyntaxLanguageChange}
                sidebarOpen={sidebarOpen}
                onToggleSidebar={() => sidebarOpen ? handleCloseSidebar() : openSidebar()}
                narrow={narrow}
                sidebarIsDialog={railInDialog}
                searchOpen={searchOpen}
                onToggleSearch={toggleSearch}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                searchCount={searchIndex.count}
                searchOrdinal={searchOrdinal}
                onSearchNext={() => navigateSearch(1)}
                onSearchPrev={() => navigateSearch(-1)}
                changeCount={changeSections.length}
                changeOrdinal={currentChangeIndex}
                onNextChange={() => handleNextChange(false)}
                onPrevChange={() => handlePrevChange(false)}
                onCopyPatch={handleCopyPatch}
                onDownloadPatch={handleDownloadPatch}
                onCopyMarkdown={handleCopyMarkdown}
                onExportHtml={handleExportHtml}
                onExportExcel={handleExportExcel}
                onOpenAiSummary={() => {
                  if (freshResult && result && !result.aborted) setAiSummaryTarget(result);
                }}
                onOpenTextReview={() => {
                  setTextReviewAnchor(null);
                  setTextReviewOpen(true);
                }}
                onOpenAppearance={() => setAppearanceOpen(true)}
                onPrintReport={handlePrintReport}
                reportReady={freshResult}
                onSaveSession={() => setSessionNameDialogOpen(true)}
                onShare={openOutgoingShare}
                onCopySource={handleCopySource}
                onDownloadSource={handleDownloadSource}
                canUndoMerge={mergePast.length > 0}
                canRedoMerge={mergeFuture.length > 0}
                onUndoMerge={handleUndoMerge}
                onRedoMerge={handleRedoMerge}
                patchReady={freshResult && patch !== null}
                patchUnavailableReason={freshResult && patch === null
                  ? patchUnavailableReason ?? 'Preparing the raw patch…'
                  : null}
                copied={copied}
                copiedMarkdown={copiedMarkdown}
              />

              {comparisonError && <div className="notice" role="alert">{comparisonError}</div>}
              {!result && !comparisonError && <p className="notice" role="status">Comparing sources…</p>}
              {result?.aborted && (
                <div className="notice">
                  <strong>This diff was too large to compute.</strong> Try
                  comparing smaller files, or enable an ignore option in the
                  sidebar to reduce the search space.
                </div>
              )}

              {result && !result.aborted && (
                <DiffView
                  rows={visibleRows}
                  viewMode={viewMode}
                  wrap={wrap}
                  lineNumbers={lineNumbers}
                   search={lineSearch}
                   searchTarget={searchTarget}
                   activeChangeRowIndex={currentSection?.rowIndex}
                   activeChangeEndRowIndex={currentSection?.endRowIndex}
                   changeJump={changeJump}
                   sectionsAtStart={sectionsAtStart}
                   onMergeSection={handleMergeSection}
                   mergeDisabled={!freshResult}
                  onExpandGap={handleExpandGap}
                  onCopyNotice={showToast}
                  onReviewLine={freshResult ? (side, line) => {
                    setTextReviewAnchor({ side, line });
                    setTextReviewOpen(true);
                  } : undefined}
                  getTokens={getTokens}
                />
              )}

            </section>
          </div>
        </main>
      )}

      {!hasCompared && (
        <footer className="footer">
          <p>
            Open source. Text comparisons run in your browser.
          </p>
        </footer>
      )}
      </div>

      {printReport &&
        result && freshResult && (
        <PrintReport
          rows={printRows}
          stats={result.stats}
          viewMode={printReport.viewMode}
          sessionName={displayName}
          oldName={fileNames.old ?? 'Original'}
          newName={fileNames.new ?? 'Changed'}
          generatedAt={printReport.generatedAt}
          options={options}
          expandedContextCount={expandedIndices.size}
        />
      )}

      {globalDrag && (
        <div className="drop-overlay" aria-hidden="true">
          <span className="drop-overlay__side drop-overlay__side--old">Drop as Original</span>
          <span className="drop-overlay__side drop-overlay__side--new">Drop as Changed</span>
        </div>
      )}

      {toast && (
        <div
          className="toast"
          role="status"
          aria-live="polite"
          onMouseEnter={() => window.clearTimeout(toastTimerRef.current)}
          onMouseLeave={() => {
            toastTimerRef.current = window.setTimeout(() => {
              setToast(null);
              setToastUndo(null);
            }, 2000);
          }}
        >
          <span>{toast}</span>
          {toastUndo && (
            <button
              type="button"
              className="btn btn--small toast__undo"
              onClick={() => {
                const fn = toastUndo;
                setToastUndo(null);
                fn();
              }}
            >
              Undo
            </button>
          )}
          <button
            type="button"
            className="toast__close"
            onClick={() => {
              setToast(null);
              setToastUndo(null);
            }}
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      <SessionNameModal
        isOpen={hasCompared && sessionNameDialogOpen}
        initialName={initialSessionName}
        onClose={closeSessionName}
        onSave={handleSaveSession}
      />

      {freshResult && result && result === aiSummaryTarget && (
        <AiSummaryDialog
          result={result}
          options={options}
          selection={currentSection &&
            visibleRows[currentSection.rowIndex] && visibleRows[currentSection.endRowIndex]
            ? { first: visibleRows[currentSection.rowIndex]!, last: visibleRows[currentSection.endRowIndex]! }
            : null}
          onClose={() => setAiSummaryTarget(null)}
        />
      )}
      <TextReviewDialog
        open={hasCompared && textReviewOpen}
        onClose={() => setTextReviewOpen(false)}
        oldText={oldText}
        newText={newText}
        workspaceKey={reviewWorkspaceKey}
        result={freshResult && result && !result.aborted ? result : null}
        selectedSection={currentSection}
        visibleRows={visibleRows}
        initialAnchor={textReviewAnchor}
        onNotesPresenceChange={setReviewNotesPresence}
      />
      {appearanceOpen && (
        <DiffAppearanceDialog
          appearance={diffAppearance}
          theme={theme}
          onApply={value => {
            setDiffAppearance(value);
            saveDiffAppearance(value);
            setAppearanceOpen(false);
          }}
          onClose={() => setAppearanceOpen(false)}
        />
      )}
      {outgoingShare && (
        <TextDialog labelId="share-text-title" descriptionId="share-text-description"
          className="text-confirm modal-card" onClose={() => setOutgoingShare(null)}>
          <header className="modal-header">
            <div className="modal-title"><h3 id="share-text-title">Share comparison link</h3></div>
          </header>
          <div className="modal-body">
            <p id="share-text-description">
              {'error' in outgoingShare ? outgoingShare.error :
                'The link contains both texts, filenames, and comparison settings. Anyone with the link can read them. It is not encrypted; share it only with people you trust.'}
            </p>
            {shareCopied && <p role="status">Link copied.</p>}
          </div>
          <footer className="modal-footer">
            <button type="button" className="btn" data-dialog-focus
              onClick={() => setOutgoingShare(null)}>Close</button>
            <button type="button" className="btn" onClick={() => {
              setOutgoingShare(null);
              setSessionNameDialogOpen(true);
            }}>Export session file</button>
            {'link' in outgoingShare && (
              <button type="button" className="btn btn--primary"
                onClick={() => { void copyShareLink(outgoingShare.link); }}>Copy link</button>
            )}
          </footer>
        </TextDialog>
      )}

      {incomingShare && !replaceRequest && !outgoingShare &&
        !sessionNameDialogOpen && !savedOpen && !shortcutsOpen && !textReviewOpen &&
        !aiSummaryTarget && !appearanceOpen && !(sidebarOpen && railInDialog) && (
        <TextDialog labelId="receive-share-title" descriptionId="receive-share-description"
          className="text-confirm modal-card" onClose={() => { consumeShare(incomingShare); }}>
          <header className="modal-header">
            <div className="modal-title"><h3 id="receive-share-title">
              {incomingShare.session ? 'Open shared comparison?' : 'Comparison link unavailable'}
            </h3></div>
          </header>
          <div className="modal-body">
            <p id="receive-share-description">
              {incomingShare.session
                ? 'Open the texts and settings from this link. They will not replace your saved draft or be saved on this device unless you save a copy.'
                : 'This comparison link is invalid or unsupported. Your workspace has not changed.'}
            </p>
          </div>
          <footer className="modal-footer">
            <button type="button" className="btn" data-dialog-focus
              onClick={() => { consumeShare(incomingShare); }}>Dismiss</button>
            {incomingShare.session && (
              <button type="button" className="btn btn--primary"
                onClick={() => { void openIncomingShare(incomingShare); }}>Open comparison</button>
            )}
          </footer>
        </TextDialog>
      )}

      {savedOpen && (
        <SavedComparisonsDialog
          entries={[...savedEntries].sort((a, b) => b.savedAt.localeCompare(a.savedAt))}
          loadError={savedLoadError}
          activeId={activeSavedId}
          canSave={hasCompared}
          initialName={initialSessionName}
          onClose={() => setSavedOpen(false)}
          onCreate={handleSaveLocal}
          onOpen={handleOpenSaved}
          onRename={async (entry, name) => {
            upsertSavedEntry(await updateSavedComparison(entry.id, { name: normalizeSessionName(name) }));
          }}
          onDelete={async (entry) => {
            await deleteSavedComparison(entry.id);
            setSavedEntries((entries) => entries.filter(({ id }) => id !== entry.id));
            if (activeSavedId === entry.id) {
              setActiveSavedId(null);
              setSavedContent(null);
              setSessionName(null);
            }
          }}
          onSave={async (entry) => {
            await persistSaved(entry);
            setSavedOpen(false);
            showToast(`Saved changes to “${entry.name}”`);
          }}
          onAutosave={async (entry, autosave) => {
            upsertSavedEntry(await updateSavedComparison(entry.id, { autosave }));
          }}
        />
      )}

      {replaceRequest && (
        <TextDialog labelId="replace-text-title" className="text-confirm modal-card"
          onClose={() => finishReplacePrompt(false)}>
          <header className="modal-header">
            <div className="modal-title"><h3 id="replace-text-title">{replaceRequest}</h3></div>
          </header>
          <div className="modal-body">
            <p>{hasReviewNotes
              ? 'Replacing this comparison clears its local line notes. Keep editing to export attached notes, or discard them and continue.'
              : 'This workspace has unsaved changes. Keep editing to save a copy, or discard the changes and continue.'}</p>
          </div>
          <footer className="modal-footer">
            <button type="button" className="btn btn--primary" data-dialog-focus
              onClick={() => finishReplacePrompt(false)}>Keep editing</button>
            <button type="button" className="btn"
              onClick={() => finishReplacePrompt(true)}>Discard and continue</button>
          </footer>
        </TextDialog>
      )}

      {updateWarning && (
        <TextDialog labelId="update-title" descriptionId="update-description" className="text-confirm modal-card"
          onClose={() => setUpdateWarning(null)}>
          <header className="modal-header">
            <div className="modal-title"><h3 id="update-title">Update DiffLens?</h3></div>
          </header>
          <div className="modal-body"><p id="update-description">{updateWarning}</p></div>
          <footer className="modal-footer">
            <button type="button" className="btn btn--primary" data-dialog-focus
              onClick={() => setUpdateWarning(null)}>Keep working</button>
            <button type="button" className="btn" onClick={() => { void applyUpdate(); }}>Update anyway</button>
          </footer>
        </TextDialog>
      )}

      <KeyboardShortcutsModal
        isOpen={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  );
}
