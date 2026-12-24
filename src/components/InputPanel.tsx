import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  CloseIcon,
  CopyIcon,
  PasteIcon,
  UploadIcon,
  WandIcon,
  CheckIcon,
} from './Icons';
import { applyTextTransform } from '../lib/diffEngine';
import { measureText } from '../lib/textStats';
import type { TextTransform } from '../lib/types';
import { applyEditorText, normalizeEditorText } from '../lib/textEditing';
import { ToolbarMenu } from './ToolbarMenu';

import { readTextSourceFile } from '../lib/textSourceFile';

const textTools = [
  ['format-json', 'Format / Prettify JSON'],
  ['sort-lines', 'Sort lines (A → Z)'],
  ['sort-lines-desc', 'Sort lines (Z → A)'],
  ['trim-whitespace', 'Trim line whitespace'],
  ['line-breaks-to-spaces', 'Replace line breaks with spaces'],
  ['remove-blank-lines', 'Remove empty lines'],
] as const satisfies ReadonlyArray<readonly [TextTransform, string]>;

interface InputPanelProps {
  title: string;
  accent: 'left' | 'right';
  value: string;
  onChange: (value: string) => void;
  beginWorkspaceRead?: () => () => boolean;
  onError: (message: string) => void;
  onFileInfo?: (fileName: string | null) => void;
  fileName?: string | null;
  placeholder?: string;
  onReadyChange?: (ready: boolean) => void;
}

export function InputPanel({
  title,
  accent,
  value,
  onChange,
  beginWorkspaceRead,
  onError,
  onFileInfo,
  fileName,
  placeholder,
  onReadyChange,
}: InputPanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const sourceReadId = useRef(0);
  const dragDepth = useRef(0);
  const [dragOver, setDragOver] = useState(false);
  const [copied, setCopied] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);

  // A load started before a new edit, swap, or workspace change no longer owns this source.
  useLayoutEffect(() => () => { sourceReadId.current++; }, [value, fileName]);

  useEffect(() => {
    if (!toolsOpen) return;
    const onClick = (e: MouseEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        setToolsOpen(false);
      }
    };
    document.addEventListener('pointerdown', onClick);
    return () => document.removeEventListener('pointerdown', onClick);
  }, [toolsOpen]);

  const beginRead = () => {
    const ticket = ++sourceReadId.current;
    const isWorkspaceCurrent = beginWorkspaceRead?.();
    return () => sourceReadId.current === ticket && (isWorkspaceCurrent?.() ?? true);
  };

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    const isCurrent = beginRead();
    try {
      const text = await readTextSourceFile(file);
      if (!isCurrent()) return;
      onChange(text);
      onFileInfo?.(file.name);
      onReadyChange?.(true);
    } catch (error) {
      if (isCurrent() && error instanceof Error) onError(error.message);
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = 0;
    setDragOver(false);
    handleFile(e.dataTransfer.files?.[0]);
  };

  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(false);
  };

  const handleCopy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onError('Clipboard permission denied');
    }
  };

  const handlePaste = async () => {
    const isCurrent = beginRead();
    try {
      const text = await navigator.clipboard.readText();
      if (!isCurrent()) return;
      if (text) {
        onChange(text);
        onFileInfo?.(null);
        onReadyChange?.(true);
      }
    } catch {
      if (isCurrent()) onError('Clipboard access denied. Please paste directly into the box.');
    }
  };

  const handleTransform = (transform: TextTransform, close: () => void) => {
    const res = applyTextTransform(value, transform);
    if (!res.success) {
      onError(res.error ?? 'Transformation failed');
    } else {
      beginRead();
      onChange(applyEditorText(value, normalizeEditorText(res.result)));
      close();
    }
  };

  const { editorText, lines, words } = useMemo(() => {
    const stats = measureText(value);
    return {
      editorText: stats.hasCarriageReturn ? normalizeEditorText(value) : value,
      lines: stats.lines,
      words: stats.words,
    };
  }, [value]);

  return (
    <section className={`panel input-panel input-panel--${accent}`}>
      <div
        className="input-panel__dropzone"
        onDragEnter={(e) => {
          e.preventDefault();
          dragDepth.current++;
          setDragOver(true);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        data-dragover={dragOver || undefined}
      >
        <header className="input-panel__header">
          <div className="input-panel__title-group">
            <span className={`side-mark side-mark--${accent === 'left' ? 'old' : 'new'}`} aria-hidden="true">
              {accent === 'left' ? '−' : '+'}
            </span>
            <span className="input-panel__title">{title}</span>
            {fileName && (
              <span className="input-panel__file-badge" title={`Loaded from ${fileName}`}>
                <span className="file-badge-name" dir="auto">{fileName}</span>
                <button
                  type="button"
                  className="file-badge-close"
                  onClick={() => onFileInfo?.(null)}
                  title="Clear file tag"
                  aria-label="Clear file name"
                >
                  ×
                </button>
              </span>
            )}
          </div>

          <div className="input-panel__actions" role="group" aria-label={`${title} actions`}>
            <button
              type="button"
              className="btn btn--small"
              onClick={() => fileRef.current?.click()}
              title="Open file from disk"
              aria-label="Open file"
            >
              <UploadIcon size={14} />
              <span>Open file</span>
            </button>

            <button
              type="button"
              className="btn btn--small"
              onClick={handlePaste}
              title="Paste from clipboard"
              aria-label="Paste from clipboard"
            >
              <PasteIcon size={14} />
              <span>Paste</span>
            </button>

            {value && (
              <>
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={handleCopy}
                  title={copied ? 'Copied to clipboard' : 'Copy entire text'}
                  aria-label="Copy text"
                >
                  {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>

                <div className="input-panel__tools" ref={toolsMenuRef}>
                  <ToolbarMenu
                    name="Text tools"
                    label="Tools"
                    icon={<WandIcon size={14} />}
                    open={toolsOpen}
                    onOpenChange={setToolsOpen}
                    right
                  >
                    {(close) => textTools.map(([transform, label]) => (
                      <button key={transform} type="button" className="dropdown-item"
                        role="menuitem" tabIndex={-1} onClick={() => handleTransform(transform, close)}>
                        {label}
                      </button>
                    ))}
                  </ToolbarMenu>
                </div>

                <button
                  type="button"
                  className="btn btn--small btn--icon"
                  onClick={() => {
                    onChange('');
                    onFileInfo?.(null);
                    onReadyChange?.(false);
                  }}
                  title="Clear text"
                  aria-label={`Clear ${title.toLowerCase()}`}
                >
                  <CloseIcon size={14} />
                </button>
              </>
            )}
          </div>
        </header>

        <textarea
          className="input-panel__textarea"
          aria-label={title}
          value={editorText}
          onChange={(e) => {
            beginRead();
            onChange(applyEditorText(value, e.target.value));
            onReadyChange?.(true);
          }}
          placeholder={
            placeholder ?? 'Paste or type text, or drop a file here…'
          }
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
        />

        <footer className="input-panel__footer">
          <span>{lines.toLocaleString()} {lines === 1 ? 'line' : 'lines'}</span>
          <span>{words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
          <span>{value.length.toLocaleString()} {value.length === 1 ? 'char' : 'chars'}</span>
        </footer>
      </div>
      <input
        ref={fileRef}
        type="file"
        hidden
        onChange={(e) => {
          handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </section>
  );
}
