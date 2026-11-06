import { useState } from 'react';
import { claudeLaunchCommand } from '../apps';
import { snugget } from '../bridge';
import { uid, useStore } from '../store';
import type { ClaudeWorkspace, WindowNode } from '../types';

interface Props {
  deskId: string;
  node: WindowNode;
  // Overrides for a non-Claude use of this same "pick a folder" UI — the
  // code viewer (CodeViewer.tsx/requestCodeViewer in apps.ts) reuses this
  // component wholesale rather than duplicating the recents UI, just
  // swapping what "choosing" a folder means and what the window is called.
  heading?: string;
  confirmLabel?: string;
  onChoose?: (path: string) => void;
}

const FOLDER_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Z" />
  </svg>
);
const WORKSPACE_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 9a2 2 0 0 1 2-2h3l2 2h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9Z" />
    <path d="M7 7V6a2 2 0 0 1 2-2h3l2 2h5a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2" />
  </svg>
);
const STAR_ICON = (filled: boolean) => (
  <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
    <path d="m12 3.5 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8L12 3.5Z" />
  </svg>
);
const EDIT_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 20h4L19 9l-4-4L4 16v4Z" />
  </svg>
);

function folderName(p: string): string {
  const parts = p.split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '/';
}

// The folder's parent, home-relative where possible — shown dimmed next to
// the folder name so two same-named folders can still be told apart.
function parentLabel(p: string): string {
  const parts = p.split('/').filter(Boolean);
  if (parts.length <= 1) return '';
  const parent = parts.slice(0, -1);
  if (parent[0] === 'Users' && parent.length >= 2) return ['~', ...parent.slice(2)].join('/');
  return `/${parent.join('/')}`;
}

const stop = (e: React.PointerEvent) => e.stopPropagation();

// Recent/Saved show this many entries before a "More…" link, like VS Code's
// Welcome page.
const LIST_PREVIEW = 5;

function FolderLabel({ path }: { path: string }) {
  return (
    <>
      <span className="claude-dir-name">{folderName(path)}</span>
      <span className="claude-dir-parent">{parentLabel(path)}</span>
    </>
  );
}

// Shown in place of the terminal until a directory is chosen — lives inside
// the window's own content area (not a separate overlay/dialog) so a new
// Claude Code window looks and behaves like any other window from the start.
// "Open folder…" hands the choice to the macOS Finder picker. Claude Code
// windows can also start in a workspace (several folders, see ClaudeWorkspace).
export function ClaudeDirPicker({ deskId, node, heading, confirmLabel, onChoose }: Props) {
  const lastDir = useStore((s) => s.lastClaudeDir);
  const recents = useStore((s) => s.recentClaudeDirs);
  const savedDirs = useStore((s) => s.savedClaudeDirs);
  const allWorkspaces = useStore((s) => s.claudeWorkspaces);
  // Every folder the session opens with — the first is where Claude starts,
  // the rest go in as --add-dir. Starts out with the last-used folder.
  const [selected, setSelected] = useState<string[]>(lastDir ? [lastDir] : []);
  const [choosing, setChoosing] = useState(false);
  // The workspace being created or edited, or null while picking a folder.
  const [draft, setDraft] = useState<ClaudeWorkspace | null>(null);
  const [draftPath, setDraftPath] = useState('');
  const [showAll, setShowAll] = useState({ recent: false, saved: false });
  // Name being typed for "Save workspace", or null when not naming one.
  const [workspaceName, setWorkspaceName] = useState<string | null>(null);

  // Workspaces only mean something for a plain Claude Code window — not the
  // code viewer, OpenCode or other agents that share this picker.
  const workspacesEnabled = !onChoose && !!node.isClaude && !node.agentKind;
  const workspaces = workspacesEnabled ? allWorkspaces : [];
  // With more than one folder the selection is a workspace: Save names and
  // stores it (with all its folders) instead of starring a single folder.
  const isMulti = workspacesEnabled && selected.length > 1;
  const matchingWorkspace = isMulti
    ? allWorkspaces.find((w) => w.dirs.length === selected.length && selected.every((d) => w.dirs.includes(d)))
    : undefined;
  const isSaved = isMulti ? !!matchingWorkspace : selected.length === 1 && savedDirs.includes(selected[0]);

  const startAt = (path: string) => {
    if (onChoose) {
      onChoose(path);
      return;
    }
    const s = useStore.getState();
    s.setLastClaudeDir(path);
    if (path) s.addRecentClaudeDir(path);
    s.updateWindow(deskId, node.id, { cwd: path || undefined, pendingCwd: false });
  };

  // Runs in the first folder, with every folder handed to Claude via --add-dir.
  const startWorkspace = (dirs: string[]) => {
    if (dirs.length === 0) return;
    useStore.getState().updateWindow(deskId, node.id, {
      cwd: dirs[0],
      claudeAddDirs: dirs,
      initialCommand: claudeLaunchCommand({ claudeAddDirs: dirs }),
      pendingCwd: false
    });
  };

  const start = () => {
    if (!isMulti) {
      startAt(selected[0] ?? '');
      return;
    }
    const s = useStore.getState();
    s.setLastClaudeDir(selected[0]);
    s.addRecentClaudeDir(selected[0]);
    startWorkspace(selected);
  };

  const cancel = () => useStore.getState().removeWindow(deskId, node.id);

  const askFinder = async (startDir: string) => {
    setChoosing(true);
    try {
      return await snugget.chooseFolder(startDir || undefined);
    } catch (err) {
      console.error('chooseFolder failed', err);
      return null;
    } finally {
      setChoosing(false);
    }
  };

  // Only offered with nothing selected (for Claude). Picking a folder selects
  // it rather than starting, so more can be added before pressing Start;
  // windows without workspaces keep starting right away.
  const openFinder = async () => {
    const path = await askFinder(selected[0] ?? '');
    // Cancelling the Finder sheet leaves the picker as it was.
    if (!path) return;
    if (workspacesEnabled) setSelected([path]);
    else startAt(path);
  };

  const addFolder = async () => {
    const path = await askFinder(selected[selected.length - 1] ?? '');
    if (path) setSelected((dirs) => (dirs.includes(path) ? dirs : [...dirs, path]));
  };

  const saveSelectionAsWorkspace = () => {
    const name = workspaceName?.trim();
    if (!name || selected.length === 0) return;
    useStore.getState().saveClaudeWorkspace({ id: uid(), name, dirs: selected });
    setWorkspaceName(null);
  };

  const addDraftDir = (path: string) => {
    const p = path.trim();
    if (!p) return;
    setDraft((d) => (d && !d.dirs.includes(p) ? { ...d, dirs: [...d.dirs, p] } : d));
    setDraftPath('');
  };

  const saveDraft = () => {
    if (!draft || !draft.name.trim() || draft.dirs.length === 0) return;
    useStore.getState().saveClaudeWorkspace({ ...draft, name: draft.name.trim() });
    setDraft(null);
  };

  if (draft) {
    const isExisting = allWorkspaces.some((w) => w.id === draft.id);
    const canSave = !!draft.name.trim() && draft.dirs.length > 0;
    return (
      <div className="claude-dir-picker">
        <div className="claude-dir-picker-inner">
          <div className="claude-dir-picker-title">{isExisting ? 'Edit workspace' : 'New workspace'}</div>
          <input
            className="claude-dir-input"
            autoFocus
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            placeholder="Workspace name"
            spellCheck={false}
            onPointerDown={stop}
          />
          <div className="claude-dir-section-label">Folders</div>
          <div className="claude-dir-list claude-ws-folders">
            {draft.dirs.length === 0 ? (
              <div className="claude-dir-list-empty">Add the folders Claude should work across — from anywhere on disk.</div>
            ) : (
              draft.dirs.map((path, i) => (
                <div key={path} className="claude-dir-item" title={path}>
                  <div className="dir-browser-row claude-dir-static">
                    {FOLDER_ICON}
                    <FolderLabel path={path} />
                    {i === 0 && <span className="claude-ws-badge">starts here</span>}
                  </div>
                  <button
                    className="claude-dir-item-btn"
                    title="Remove from workspace"
                    onClick={() => setDraft({ ...draft, dirs: draft.dirs.filter((d) => d !== path) })}
                    onPointerDown={stop}
                  >
                    ×
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="claude-dir-row">
            <input
              className="claude-dir-input"
              value={draftPath}
              onChange={(e) => setDraftPath(e.target.value)}
              placeholder="Paste a folder path and press Enter"
              spellCheck={false}
              onPointerDown={stop}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addDraftDir(draftPath);
              }}
            />
            <button
              className="claude-dir-browse"
              disabled={choosing}
              onPointerDown={stop}
              onClick={async () => {
                const path = await askFinder(draft.dirs[draft.dirs.length - 1] ?? '');
                if (path) addDraftDir(path);
              }}
            >
              {choosing ? 'Choosing…' : 'Add folder…'}
            </button>
          </div>
          {draft.dirs.length > 0 && (
            <code className="claude-ws-command" title={claudeLaunchCommand({ claudeAddDirs: draft.dirs })}>
              {claudeLaunchCommand({ claudeAddDirs: draft.dirs })}
            </code>
          )}
          <div className="claude-dir-actions">
            <button className="claude-dir-cancel" onClick={() => setDraft(null)} onPointerDown={stop}>
              Back
            </button>
            <button className="claude-dir-cancel" disabled={!canSave} onClick={saveDraft} onPointerDown={stop}>
              Save workspace
            </button>
            <button
              className="claude-dir-start"
              disabled={draft.dirs.length === 0}
              onClick={() => startWorkspace(draft.dirs)}
              onPointerDown={stop}
            >
              Start
            </button>
          </div>
        </div>
      </div>
    );
  }

  const savedEntries = [
    ...workspaces.map((ws) => ({ kind: 'workspace' as const, ws })),
    ...savedDirs.map((path) => ({ kind: 'dir' as const, path }))
  ];

  return (
    <div className="claude-dir-picker">
      <div className="claude-dir-picker-inner">
        <div className="claude-dir-picker-title">{heading ?? `Start ${node.title || 'Claude Code'} in…`}</div>
        <div className="claude-open-box">
          {selected.length === 0 ? (
            <div className="claude-open-box-empty">
              No folder selected{onChoose ? '' : ' — starts in your home folder'}
            </div>
          ) : (
            <div className="claude-dir-extras">
              {selected.map((path, i) => (
                <span
                  key={path}
                  className="claude-dir-chip"
                  title={i === 0 && isMulti ? `${path}\nClaude starts here` : path}
                >
                  {FOLDER_ICON}
                  {folderName(path)}
                  <button
                    title="Remove"
                    onClick={() => setSelected((dirs) => dirs.filter((d) => d !== path))}
                    onPointerDown={stop}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
        {isMulti && workspaceName !== null && (
          <div className="claude-dir-row claude-ws-name-row">
            <input
              autoFocus
              value={workspaceName}
              onChange={(e) => setWorkspaceName(e.target.value)}
              placeholder="Workspace name"
              spellCheck={false}
              onPointerDown={stop}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveSelectionAsWorkspace();
                if (e.key === 'Escape') setWorkspaceName(null);
              }}
            />
            <button className="claude-dir-browse" onClick={() => setWorkspaceName(null)} onPointerDown={stop}>
              Cancel
            </button>
            <button
              className="claude-dir-browse claude-ws-name-save"
              disabled={!workspaceName.trim()}
              onClick={saveSelectionAsWorkspace}
              onPointerDown={stop}
            >
              Save
            </button>
          </div>
        )}
        <div className="claude-open-box-actions">
          {isMulti ? (
            <button
              className={`claude-dir-browse claude-dir-save-btn${isSaved ? ' saved' : ''}`}
              disabled={isSaved}
              title={matchingWorkspace ? `Saved as workspace "${matchingWorkspace.name}"` : 'Save these folders as a workspace'}
              onClick={() => setWorkspaceName('')}
              onPointerDown={stop}
            >
              {STAR_ICON(isSaved)}
              {isSaved ? 'Saved' : 'Save workspace'}
            </button>
          ) : (
            selected.length === 1 && (
              <button
                className={`claude-dir-browse claude-dir-save-btn${isSaved ? ' saved' : ''}`}
                title={isSaved ? 'Remove from saved' : 'Save this folder'}
                onClick={() => useStore.getState().toggleSavedClaudeDir(selected[0])}
                onPointerDown={stop}
              >
                {STAR_ICON(isSaved)}
                {isSaved ? 'Saved' : 'Save'}
              </button>
            )
          )}
          {workspacesEnabled && selected.length > 0 ? (
            <button
              className="claude-dir-browse"
              onClick={addFolder}
              onPointerDown={stop}
              disabled={choosing}
              title="Also give Claude access to another folder (--add-dir)"
            >
              {choosing ? 'Choosing…' : 'Add folder…'}
            </button>
          ) : (
            <button className="claude-dir-browse" onClick={openFinder} onPointerDown={stop} disabled={choosing}>
              {choosing ? 'Choosing…' : 'Open folder…'}
            </button>
          )}
        </div>
        <div className="claude-dir-columns">
          <div className="claude-dir-column">
            <div className="claude-dir-heading">Recent</div>
            {recents.length === 0 ? (
              <div className="claude-dir-links-empty">No recent folders</div>
            ) : (
              <>
                {(showAll.recent ? recents : recents.slice(0, LIST_PREVIEW)).map((path) => (
                  <div key={path} className="claude-dir-item" title={path}>
                    <button className="claude-dir-link" onClick={() => startAt(path)} onPointerDown={stop}>
                      <FolderLabel path={path} />
                    </button>
                  </div>
                ))}
                {recents.length > LIST_PREVIEW && (
                  <button
                    className="claude-dir-more"
                    onClick={() => setShowAll((v) => ({ ...v, recent: !v.recent }))}
                    onPointerDown={stop}
                  >
                    {showAll.recent ? 'Less' : 'More…'}
                  </button>
                )}
              </>
            )}
          </div>
          <div className="claude-dir-column">
            <div className="claude-dir-heading">Saved</div>
            {(showAll.saved ? savedEntries : savedEntries.slice(0, LIST_PREVIEW)).map((entry) =>
              entry.kind === 'workspace' ? (
                <div key={entry.ws.id} className="claude-dir-item" title={entry.ws.dirs.join('\n')}>
                  <button className="claude-dir-link" onClick={() => startWorkspace(entry.ws.dirs)} onPointerDown={stop}>
                    <span className="claude-dir-name">{entry.ws.name} (Workspace)</span>
                    <span className="claude-dir-parent">
                      {entry.ws.dirs.length} folder{entry.ws.dirs.length === 1 ? '' : 's'}
                    </span>
                  </button>
                  <button
                    className="claude-dir-item-btn"
                    title="Edit workspace"
                    onClick={() => setDraft(entry.ws)}
                    onPointerDown={stop}
                  >
                    {EDIT_ICON}
                  </button>
                  <button
                    className="claude-dir-item-btn"
                    title="Delete workspace"
                    onClick={() => useStore.getState().removeClaudeWorkspace(entry.ws.id)}
                    onPointerDown={stop}
                  >
                    ×
                  </button>
                </div>
              ) : (
                <div key={entry.path} className="claude-dir-item" title={entry.path}>
                  <button className="claude-dir-link" onClick={() => startAt(entry.path)} onPointerDown={stop}>
                    <FolderLabel path={entry.path} />
                  </button>
                  <button
                    className="claude-dir-item-btn"
                    title="Remove from saved"
                    onClick={() => useStore.getState().toggleSavedClaudeDir(entry.path)}
                    onPointerDown={stop}
                  >
                    ×
                  </button>
                </div>
              )
            )}
            {savedEntries.length > LIST_PREVIEW && (
              <button
                className="claude-dir-more"
                onClick={() => setShowAll((v) => ({ ...v, saved: !v.saved }))}
                onPointerDown={stop}
              >
                {showAll.saved ? 'Less' : 'More…'}
              </button>
            )}
            {workspacesEnabled && (
              <button
                className="claude-dir-action-link"
                onClick={() =>
                  setDraft({ id: uid(), name: '', dirs: selected })
                }
                onPointerDown={stop}
              >
                {WORKSPACE_ICON}
                New Workspace…
              </button>
            )}
          </div>
        </div>
        <div className="claude-dir-actions">
          <button className="claude-dir-cancel" onClick={cancel} onPointerDown={stop}>
            Cancel
          </button>
          {/* Focused on open so Enter starts, like the old path field did. */}
          <button className="claude-dir-start" autoFocus onClick={start} onPointerDown={stop}>
            {confirmLabel ?? 'Start'}
          </button>
        </div>
      </div>
    </div>
  );
}
