import { useEffect, useMemo, useRef, useState } from 'react';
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

// Ordered so a more specific rule (compound extensions like .d.ts) is
// checked before the plain .ts rule that would otherwise also match it.
const LANG_BY_EXT: [RegExp, string][] = [
  [/\.(tsx|jsx)$/, 'TypeScript React'],
  [/\.ts$/, 'TypeScript'],
  [/\.js$/, 'JavaScript'],
  [/\.(json|jsonc)$/, 'JSON'],
  [/\.(md|mdx)$/, 'Markdown'],
  [/\.(css|scss|less)$/, 'CSS'],
  [/\.html?$/, 'HTML'],
  [/\.py$/, 'Python'],
  [/\.rs$/, 'Rust'],
  [/\.go$/, 'Go'],
  [/\.(yml|yaml)$/, 'YAML'],
  [/\.sh$/, 'Shell'],
  [/\.(c|h)$/, 'C'],
  [/\.(cpp|hpp|cc)$/, 'C++'],
  [/\.swift$/, 'Swift'],
  [/\.rb$/, 'Ruby']
];
function languageFor(name: string): string {
  const hit = LANG_BY_EXT.find(([re]) => re.test(name));
  return hit ? hit[1] : 'Plain Text';
}

function basename(p: string): string {
  return p.split('/').filter(Boolean).pop() ?? p;
}

// One folder's children, fetched lazily on first expand and cached for the
// component's lifetime — see `childrenByDir` below. Recursing eagerly over a
// large repo would be slow and mostly wasted on folders the user never opens.
interface TreeState {
  childrenByDir: Record<string, CodeEntry[] | 'loading' | 'error'>;
}

export function CodeViewer({ deskId, node }: Props) {
  const rootDir = node.codeRootDir ?? '';
  const expanded = useMemo(() => new Set(node.codeExpandedDirs ?? [rootDir]), [node.codeExpandedDirs, rootDir]);
  const [tree, setTree] = useState<TreeState>({ childrenByDir: {} });
  const [content, setContent] = useState('');
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const savedContentRef = useRef(node.codeSavedContent ?? '');
  const openPathRef = useRef(node.codeOpenPath ?? null);
  openPathRef.current = node.codeOpenPath ?? null;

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
    setLoadingFile(true);
    setFileError(null);
    setSaveState('idle');
    useStore.getState().updateWindow(deskId, node.id, { codeOpenPath: path });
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

  const dirty = content !== savedContentRef.current;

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

  const onEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save();
      return;
    }
    // A code editor without Tab-to-indent fights the user on every line —
    // xterm/webviews elsewhere in the app own Tab for their own focus needs,
    // but a plain textarea has no such conflict.
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const { selectionStart, selectionEnd, value } = el;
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
        ) : (
          <>
            <div className="code-editor-bar">
              <span className="code-editor-path" title={node.codeOpenPath}>
                {node.codeOpenPath}
              </span>
              <span className="code-editor-lang">{languageFor(node.codeOpenPath)}</span>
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
            <textarea
              className="code-editor-text"
              value={content}
              spellCheck={false}
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={onEditorKeyDown}
              onPointerDown={(e) => e.stopPropagation()}
            />
          </>
        )}
      </div>
    </div>
  );
}
