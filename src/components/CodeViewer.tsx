import { useEffect, useMemo, useRef, useState } from 'react';
import hljs from 'highlight.js/lib/common';
import { snugget } from '../bridge';
import { useStore } from '../store';
import type { CodeEntry, WindowNode } from '../types';

interface Props {
  deskId: string;
  node: WindowNode;
}

const FOLDER_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Z" />
  </svg>
);
const CHEVRON_ICON = (open: boolean) => (
  <svg
    className={`code-tree-chevron${open ? ' open' : ''}`}
    viewBox="0 0 16 16"
    width="10"
    height="10"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M5 3l6 5-6 5" />
  </svg>
);
const FILE_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 2.5h8l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 20V4A1.5 1.5 0 0 1 6 2.5Z" />
    <path d="M14 2.5V7a1 1 0 0 0 1 1h4.5" />
  </svg>
);

// Must match .code-editor-text / .code-hl line-height (12px × 1.55) so the
// highlighted layer and the gutter stay lined up with the textarea.
const LINE_HEIGHT_PX = 18.6;
// Highlighting a huge file on every keystroke would stutter; past this size
// the editor shows plain text.
const MAX_HIGHLIGHT_CHARS = 400_000;
const MAX_FIND_MATCHES = 2000;

// File extension → highlight.js language. Anything missing from this map (or
// from highlight.js's common set) is shown as plain text.
const HLJS_BY_EXT: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  jsonc: 'json',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'xml',
  htm: 'xml',
  xml: 'xml',
  svg: 'xml',
  md: 'markdown',
  mdx: 'markdown',
  py: 'python',
  rs: 'rust',
  go: 'go',
  yml: 'yaml',
  yaml: 'yaml',
  sh: 'bash',
  zsh: 'bash',
  bash: 'bash',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  swift: 'swift',
  rb: 'ruby',
  java: 'java',
  kt: 'kotlin',
  php: 'php',
  sql: 'sql',
  toml: 'ini',
  ini: 'ini',
  diff: 'diff'
};
const HLJS_BY_NAME: Record<string, string> = { Makefile: 'makefile', Dockerfile: 'dockerfile' };

// Files shown as a preview rather than as text. Must stay in step with
// MEDIA_MIME_BY_EXT in electron/main.cjs, which serves them.
type MediaKind = 'image' | 'pdf' | 'video' | 'audio';
const MEDIA_BY_EXT: Record<string, MediaKind> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  avif: 'image',
  bmp: 'image',
  ico: 'image',
  svg: 'image',
  pdf: 'pdf',
  mp4: 'video',
  m4v: 'video',
  mov: 'video',
  webm: 'video',
  ogv: 'video',
  mp3: 'audio',
  wav: 'audio',
  m4a: 'audio',
  aac: 'audio',
  ogg: 'audio',
  oga: 'audio',
  flac: 'audio'
};
const MEDIA_LABEL: Record<MediaKind, string> = { image: 'Image', pdf: 'PDF', video: 'Video', audio: 'Audio' };

function basename(p: string): string {
  return p.split('/').filter(Boolean).pop() ?? p;
}

function extensionOf(path: string): string {
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

const mediaKindFor = (path: string): MediaKind | null => MEDIA_BY_EXT[extensionOf(path)] ?? null;

// URL the main process serves a local file at (see snugget-file in main.cjs).
const mediaUrl = (path: string) => `snugget-file://local${path.split('/').map(encodeURIComponent).join('/')}`;

// The highlight.js language for a file, or null for plain text.
function highlightLanguageFor(path: string): string | null {
  const id = HLJS_BY_NAME[basename(path)] ?? HLJS_BY_EXT[extensionOf(path)];
  return id && hljs.getLanguage(id) ? id : null;
}

function languageLabel(path: string): string {
  const id = highlightLanguageFor(path);
  return id ? hljs.getLanguage(id)?.name ?? id : 'Plain Text';
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// HTML for the highlighted layer behind the textarea. A trailing newline keeps
// the last line's height in step with the textarea.
function highlightHtml(code: string, lang: string | null): string {
  if (!lang || code.length > MAX_HIGHLIGHT_CHARS) return escapeHtml(code) + '\n';
  return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value + '\n';
}

// Start offsets of every case-insensitive occurrence of query.
function findMatches(text: string, query: string): number[] {
  if (!query) return [];
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  const out: number[] = [];
  let i = lower.indexOf(q);
  while (i !== -1 && out.length < MAX_FIND_MATCHES) {
    out.push(i);
    i = lower.indexOf(q, i + q.length);
  }
  return out;
}

// 1-based line number of a character offset.
const lineOf = (text: string, pos: number) => text.slice(0, pos).split('\n').length;

// One folder's children, fetched lazily on first expand and cached for the
// component's lifetime — see `childrenByDir` below. Recursing eagerly over a
// large repo would be slow and mostly wasted on folders the user never opens.
interface TreeState {
  childrenByDir: Record<string, CodeEntry[] | 'loading' | 'error'>;
}

// Images open fitted to the pane; clicking toggles actual size.
function MediaPreview({ path, kind }: { path: string; kind: MediaKind }) {
  const [actualSize, setActualSize] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setActualSize(false);
    setFailed(false);
  }, [path]);
  const src = mediaUrl(path);

  if (failed) return <div className="code-editor-empty code-editor-error">Could not load this file.</div>;
  if (kind === 'pdf') return <iframe key={src} className="code-media-pdf" src={src} title={basename(path)} />;
  return (
    <div
      className={`code-media${kind === 'image' && actualSize ? ' actual' : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {kind === 'image' ? (
        <img
          src={src}
          alt={basename(path)}
          draggable={false}
          onClick={() => setActualSize((a) => !a)}
          onError={() => setFailed(true)}
          title={actualSize ? 'Click to fit' : 'Click for actual size'}
        />
      ) : kind === 'video' ? (
        <video key={src} src={src} controls onError={() => setFailed(true)} />
      ) : (
        <audio key={src} src={src} controls onError={() => setFailed(true)} />
      )}
    </div>
  );
}

export function CodeViewer({ deskId, node }: Props) {
  const rootDir = node.codeRootDir ?? '';
  const expanded = useMemo(() => new Set(node.codeExpandedDirs ?? [rootDir]), [node.codeExpandedDirs, rootDir]);
  const [tree, setTree] = useState<TreeState>({ childrenByDir: {} });
  const [content, setContent] = useState('');
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [cursorLine, setCursorLine] = useState(1);
  const [find, setFind] = useState({ open: false, query: '', index: 0 });
  const savedContentRef = useRef(node.codeSavedContent ?? '');
  const openPathRef = useRef(node.codeOpenPath ?? null);
  openPathRef.current = node.codeOpenPath ?? null;
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);

  const setExpanded = (dirs: Set<string>) =>
    useStore.getState().updateWindow(deskId, node.id, { codeExpandedDirs: [...dirs] });

  const loadDir = async (dir: string) => {
    setTree((t) => ({ childrenByDir: { ...t.childrenByDir, [dir]: 'loading' } }));
    const res = await snugget.readCodeDir(dir);
    setTree((t) => ({
      childrenByDir: { ...t.childrenByDir, [dir]: res.error ? 'error' : res.entries }
    }));
  };

  useEffect(() => {
    if (rootDir) loadDir(rootDir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootDir]);

  const toggleDir = (dir: string) => {
    const next = new Set(expanded);
    if (next.has(dir)) next.delete(dir);
    else {
      next.add(dir);
      if (!tree.childrenByDir[dir]) loadDir(dir);
    }
    setExpanded(next);
  };

  const openFile = async (path: string) => {
    setFileError(null);
    setSaveState('idle');
    setCursorLine(1);
    useStore.getState().updateWindow(deskId, node.id, { codeOpenPath: path });
    // Previews stream straight from disk; there's no text to load or save.
    if (mediaKindFor(path)) {
      setLoadingFile(false);
      setContent('');
      savedContentRef.current = '';
      return;
    }
    setLoadingFile(true);
    const res = await snugget.readCodeFile(path);
    // A different file may have been clicked while this read was in flight.
    if (openPathRef.current !== path) return;
    setLoadingFile(false);
    if (res.error || res.content === undefined) {
      setFileError(res.error ?? 'Could not read this file.');
      setContent('');
      return;
    }
    setContent(res.content);
    savedContentRef.current = res.content;
    useStore.getState().updateWindow(deskId, node.id, { codeSavedContent: res.content });
  };

  // Re-open whatever was open on mount (e.g. after a restore) — read once,
  // not tied to codeOpenPath so typing doesn't re-trigger this.
  useEffect(() => {
    if (node.codeOpenPath) openFile(node.codeOpenPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mediaKind = node.codeOpenPath ? mediaKindFor(node.codeOpenPath) : null;
  const dirty = !mediaKind && content !== savedContentRef.current;

  const save = async () => {
    const path = openPathRef.current;
    if (!path || !dirty) return;
    setSaveState('saving');
    const res = await snugget.writeCodeFile(path, content);
    if (openPathRef.current !== path) return;
    if (res.ok) {
      savedContentRef.current = content;
      useStore.getState().updateWindow(deskId, node.id, { codeSavedContent: content });
      setSaveState('saved');
      setTimeout(() => setSaveState((s) => (s === 'saved' ? 'idle' : s)), 1500);
    } else {
      setSaveState('error');
    }
  };

  const language = node.codeOpenPath ? highlightLanguageFor(node.codeOpenPath) : null;
  const highlighted = useMemo(() => highlightHtml(content, language), [content, language]);
  const lineCount = useMemo(() => content.split('\n').length, [content]);
  const matches = useMemo(() => findMatches(content, find.query), [content, find.query]);
  const matchIndex = matches.length ? ((find.index % matches.length) + matches.length) % matches.length : -1;

  // Moving through matches selects the current one and scrolls it into view.
  // Only runs when the query or position changes, so typing doesn't jump the caret.
  useEffect(() => {
    const ta = textareaRef.current;
    if (!find.open || !ta || !find.query) return;
    const found = findMatches(ta.value, find.query);
    if (found.length === 0) return;
    const at = found[((find.index % found.length) + found.length) % found.length];
    ta.setSelectionRange(at, at + find.query.length);
    ta.scrollTop = Math.max(0, (lineOf(ta.value, at) - 1) * LINE_HEIGHT_PX - ta.clientHeight / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [find.index, find.query, find.open]);

  useEffect(() => {
    if (find.open) findInputRef.current?.select();
  }, [find.open]);

  const syncScroll = (ta: HTMLTextAreaElement) => {
    if (highlightRef.current) {
      highlightRef.current.scrollTop = ta.scrollTop;
      highlightRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
  };

  const stepFind = (delta: number) => setFind((f) => ({ ...f, index: f.index + delta }));
  const closeFind = () => {
    setFind((f) => ({ ...f, open: false }));
    textareaRef.current?.focus();
  };

  const onEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setFind((f) => ({ ...f, open: true }));
      return;
    }
    const { selectionStart, selectionEnd, value } = el;
    const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1;

    // Enter keeps the current line's indentation, and adds one more level
    // after an opening bracket.
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      const indent = /^[ \t]*/.exec(value.slice(lineStart, selectionStart))?.[0] ?? '';
      const opener = '{(['.includes(value[selectionStart - 1] ?? '') ? '  ' : '';
      const insert = `\n${indent}${opener}`;
      setContent(value.slice(0, selectionStart) + insert + value.slice(selectionEnd));
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = selectionStart + insert.length;
      });
      return;
    }
    // Shift+Tab removes up to two leading spaces from the current line.
    if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      const removed = /^ {1,2}/.exec(value.slice(lineStart))?.[0] ?? '';
      if (!removed) return;
      setContent(value.slice(0, lineStart) + value.slice(lineStart + removed.length));
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = Math.max(lineStart, selectionStart - removed.length);
      });
      return;
    }
    // A code editor without Tab-to-indent fights the user on every line —
    // xterm/webviews elsewhere in the app own Tab for their own focus needs,
    // but a plain textarea has no such conflict.
    if (e.key === 'Tab') {
      e.preventDefault();
      const next = `${value.slice(0, selectionStart)}  ${value.slice(selectionEnd)}`;
      setContent(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = selectionStart + 2;
      });
    }
  };

  const renderEntries = (entries: CodeEntry[], depth: number) =>
    entries.map((entry) => (
      <div key={entry.path}>
        <button
          className={`code-tree-row${entry.path === node.codeOpenPath ? ' active' : ''}`}
          style={{ paddingLeft: 10 + depth * 14 }}
          onClick={() => (entry.isDir ? toggleDir(entry.path) : openFile(entry.path))}
          onPointerDown={(e) => e.stopPropagation()}
          title={entry.path}
        >
          {entry.isDir ? CHEVRON_ICON(expanded.has(entry.path)) : <span className="code-tree-spacer" />}
          <span className="code-tree-icon">{entry.isDir ? FOLDER_ICON : FILE_ICON}</span>
          <span className="code-tree-name">{entry.name}</span>
        </button>
        {entry.isDir && expanded.has(entry.path) && renderChildren(entry.path, depth + 1)}
      </div>
    ));

  const renderChildren = (dir: string, depth: number) => {
    const kids = tree.childrenByDir[dir];
    if (kids === 'loading' || kids === undefined) return <div className="code-tree-empty" style={{ paddingLeft: 24 + depth * 14 }}>Loading…</div>;
    if (kids === 'error') return <div className="code-tree-empty" style={{ paddingLeft: 24 + depth * 14 }}>Could not read folder</div>;
    if (kids.length === 0) return <div className="code-tree-empty" style={{ paddingLeft: 24 + depth * 14 }}>Empty</div>;
    return renderEntries(kids, depth);
  };

  const findStatus = !find.query ? '' : matches.length ? `${matchIndex + 1}/${matches.length}` : '0';

  return (
    <div className="code-viewer">
      <div className="code-tree" onPointerDown={(e) => e.stopPropagation()}>
        <div className="code-tree-root" title={rootDir}>
          {FOLDER_ICON}
          <span>{basename(rootDir) || rootDir}</span>
        </div>
        <div className="code-tree-list">{renderChildren(rootDir, 0)}</div>
      </div>
      <div className="code-editor">
        {!node.codeOpenPath ? (
          <div className="code-editor-empty">Select a file to view it</div>
        ) : loadingFile ? (
          <div className="code-editor-empty">Loading…</div>
        ) : fileError ? (
          <div className="code-editor-empty code-editor-error">{fileError}</div>
        ) : mediaKind ? (
          <>
            <div className="code-editor-bar">
              <span className="code-editor-path" title={node.codeOpenPath}>
                {node.codeOpenPath}
              </span>
              <span className="code-editor-lang">{MEDIA_LABEL[mediaKind]}</span>
            </div>
            <MediaPreview path={node.codeOpenPath} kind={mediaKind} />
          </>
        ) : (
          <>
            <div className="code-editor-bar">
              <span className="code-editor-path" title={node.codeOpenPath}>
                {node.codeOpenPath}
              </span>
              <span className="code-editor-lang">{languageLabel(node.codeOpenPath)}</span>
              <span className={`code-editor-save${dirty ? ' dirty' : ''}`}>
                {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : saveState === 'error' ? 'Save failed' : dirty ? 'Unsaved' : ''}
              </span>
              <button
                className="code-editor-save-btn"
                disabled={!dirty}
                onClick={save}
                onPointerDown={(e) => e.stopPropagation()}
                title="Save (⌘S)"
              >
                Save
              </button>
            </div>
            {find.open && (
              <div className="code-find" onPointerDown={(e) => e.stopPropagation()}>
                <input
                  ref={findInputRef}
                  value={find.query}
                  placeholder="Find"
                  spellCheck={false}
                  onChange={(e) => setFind({ open: true, query: e.target.value, index: 0 })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') stepFind(e.shiftKey ? -1 : 1);
                    if (e.key === 'Escape') closeFind();
                  }}
                />
                <span className="code-find-count">{findStatus}</span>
                <button onClick={() => stepFind(-1)} title="Previous match (⇧↵)" disabled={matches.length === 0}>
                  ↑
                </button>
                <button onClick={() => stepFind(1)} title="Next match (↵)" disabled={matches.length === 0}>
                  ↓
                </button>
                <button onClick={closeFind} title="Close (Esc)">
                  ×
                </button>
              </div>
            )}
            <div className="code-editor-body">
              <div
                className="code-gutter"
                ref={gutterRef}
                aria-hidden
                style={{ minWidth: `${String(lineCount).length + 2}ch` }}
              >
                {Array.from({ length: lineCount }, (_, i) => (
                  <div key={i} className={i + 1 === cursorLine ? 'code-gutter-line active' : 'code-gutter-line'}>
                    {i + 1}
                  </div>
                ))}
              </div>
              <div className="code-editor-stack">
                <pre
                  className="code-hl"
                  ref={highlightRef}
                  aria-hidden
                  dangerouslySetInnerHTML={{ __html: highlighted }}
                />
                <textarea
                  ref={textareaRef}
                  className="code-editor-text code-editor-over"
                  value={content}
                  spellCheck={false}
                  wrap="off"
                  onChange={(e) => setContent(e.target.value)}
                  onKeyDown={onEditorKeyDown}
                  onScroll={(e) => syncScroll(e.currentTarget)}
                  onSelect={(e) => setCursorLine(lineOf(e.currentTarget.value, e.currentTarget.selectionStart))}
                  onPointerDown={(e) => e.stopPropagation()}
                />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
