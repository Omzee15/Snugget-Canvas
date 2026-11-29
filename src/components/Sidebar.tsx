import { useEffect, useState } from 'react';
import { closeArmyWindow, renameArmyAgent } from '../army';
import { ICONS, windowIconSrc } from '../appIcons';
import { canvasController } from '../canvasController';
import { snugget } from '../bridge';
import { useStore } from '../store';
import type { Desk, Group, WindowNode } from '../types';

interface Editing {
  kind: 'desk' | 'group';
  id: string;
}

type SidebarBlock =
  | { kind: 'group'; group: Group; members: WindowNode[] }
  | { kind: 'loose'; win: WindowNode };

// Windows sort by sidebarOrder (independent of canvas z-order / creation
// order — see WindowNode.sidebarOrder) and are chunked into contiguous runs
// of the same groupId, so "windows in the same group are together" holds
// regardless of how they got there (multi-select + Cmd+G, or the per-row
// group dropdown, both keep a group's members adjacent in this order).
function buildSidebarBlocks(desk: Desk): SidebarBlock[] {
  const sorted = [...desk.windows].sort((a, b) => a.sidebarOrder - b.sidebarOrder);
  const groupsById = new Map(desk.groups.map((g) => [g.id, g]));
  const blocks: SidebarBlock[] = [];
  for (const win of sorted) {
    const group = win.groupId ? groupsById.get(win.groupId) : undefined;
    if (!group) {
      blocks.push({ kind: 'loose', win });
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last?.kind === 'group' && last.group.id === group.id) {
      last.members.push(win);
    } else {
      blocks.push({ kind: 'group', group, members: [win] });
    }
  }
  return blocks;
}

function ScreenRow({
  desk,
  win,
  indent,
  canMoveUp,
  canMoveDown
}: {
  desk: Desk;
  win: WindowNode;
  indent: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
}) {
  const selected = useStore(
    (s) => s.selectedWindowId === win.id && s.activeDeskId === desk.id
  );
  const group = desk.groups.find((g) => g.id === win.groupId) ?? null;
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');

  const startRename = () => {
    setDraft(win.title || win.url);
    setRenaming(true);
  };

  const commitRename = () => {
    const name = draft.trim();
    if (name) {
      // An army agent's name is its @handle, which other agents route by, so
      // renaming it here goes through the army path (see renameArmyAgent).
      if (win.agentKind && group?.army) renameArmyAgent(desk.id, win.id, name);
      else useStore.getState().updateWindow(desk.id, win.id, { title: name, titleOverridden: true });
    }
    setRenaming(false);
  };

  return (
    <div
      className={`screen-row${selected ? ' active' : ''}${indent ? ' indent' : ''}`}
      onClick={() => {
        if (renaming) return;
        useStore.getState().setActiveDesk(desk.id);
        canvasController.current?.focusWindow(win.id);
      }}
      onDoubleClick={() => {
        if (renaming) return;
        startRename();
      }}
      title={renaming ? undefined : `${win.title || win.url}\nClick to jump · double-click to rename`}
    >
      {win.favicon || windowIconSrc(win) ? (
        <img className="favicon" src={win.favicon || windowIconSrc(win)!} alt="" draggable={false} />
      ) : (
        <span className="favicon-dot" />
      )}
      {renaming ? (
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitRename();
            if (e.key === 'Escape') setRenaming(false);
          }}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        />
      ) : (
        <span className="screen-title">{win.title || win.url}</span>
      )}
      <span
        className={`group-pick${group ? ' has-group' : ''}`}
        title={group ? `Group: ${group.name}` : 'Assign to a group'}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <span
          className="group-dot"
          style={
            group
              ? { background: group.color, borderColor: group.color }
              : undefined
          }
        />
        <select
          value={win.groupId ?? ''}
          onChange={(e) =>
            useStore.getState().assignGroup(desk.id, win.id, e.target.value || null)
          }
        >
          <option value="">No group</option>
          {desk.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </span>
      <span className="row-reorder">
        <button
          className="icon-btn row-move"
          title="Move up"
          disabled={!canMoveUp}
          onClick={(e) => {
            e.stopPropagation();
            useStore.getState().moveSidebarOrder(desk.id, win.id, 'up');
          }}
        >
          ▲
        </button>
        <button
          className="icon-btn row-move"
          title="Move down"
          disabled={!canMoveDown}
          onClick={(e) => {
            e.stopPropagation();
            useStore.getState().moveSidebarOrder(desk.id, win.id, 'down');
          }}
        >
          ▼
        </button>
      </span>
      <button
        className="icon-btn row-close"
        title="Close screen"
        onClick={(e) => {
          e.stopPropagation();
          if (closeArmyWindow(desk.id, win, group ?? undefined)) return;
          useStore.getState().removeWindow(desk.id, win.id);
        }}
      >
        ×
      </button>
    </div>
  );
}

function GoogleConnect() {
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    snugget.googleStatus().then((s) => setConnected(s.connected));
  }, []);

  const connect = async () => {
    setBusy(true);
    setError(null);
    const res = await snugget.googleSignIn();
    setBusy(false);
    setConnected(res.connected);
    if (!res.connected) setError(res.error ?? 'Sign-in failed');
  };

  const disconnect = async () => {
    setBusy(true);
    const res = await snugget.googleSignOut();
    setBusy(false);
    setConnected(res.connected);
  };

  return (
    <div className="google-connect">
      <button
        className="google-connect-btn"
        disabled={busy}
        onClick={connected ? disconnect : connect}
        title={connected ? 'Disconnect Google account' : 'Connect Google (Gmail/Calendar read access)'}
      >
        {busy ? 'Working…' : connected ? 'Google connected' : 'Connect Google'}
      </button>
      {error && <div className="google-connect-error">{error}</div>}
    </div>
  );
}

function CollapseToggle({ collapsed }: { collapsed: boolean }) {
  return (
    <button
      className="icon-btn sidebar-toggle"
      title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      onClick={() => useStore.getState().setSidebarCollapsed(!collapsed)}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
        <rect x="1.5" y="2.5" width="13" height="11" rx="2" />
        <path d="M6 2.5v11" />
        <path d={collapsed ? 'M9 6.5 10.5 8 9 9.5' : 'M11 6.5 9.5 8 11 9.5'} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

// Folded-down sidebar: a narrow column that keeps desktop switching and the
// settings entry points reachable without the full tree.
function SidebarRail() {
  const desks = useStore((s) => s.desks);
  const activeDeskId = useStore((s) => s.activeDeskId);

  return (
    <aside className="sidebar collapsed">
      <div className="sidebar-header" />
      <div className="rail-top">
        <CollapseToggle collapsed />
      </div>

      <div className="rail-desks">
        {desks.map((desk, i) => (
          <button
            key={desk.id}
            className={`rail-desk${desk.id === activeDeskId ? ' active' : ''}`}
            title={`${desk.name} · ${desk.windows.length} screen(s)`}
            onClick={() => useStore.getState().setActiveDesk(desk.id)}
          >
            {i + 1}
            {desk.windows.length > 0 && <span className="rail-count">{desk.windows.length}</span>}
          </button>
        ))}
        <button
          className="rail-desk rail-add"
          title="New desktop"
          onClick={() => useStore.getState().addDesk()}
        >
          +
        </button>
      </div>

      <div className="rail-footer">
        <button
          className="icon-btn"
          title="Appearance…"
          onClick={() => useStore.getState().setAppearanceOpen(true)}
        >
          ◐
        </button>
        <button
          className="icon-btn"
          title="Keyboard Shortcuts…"
          onClick={() => useStore.getState().setKeybindingsOpen(true)}
        >
          ⌘
        </button>
      </div>
    </aside>
  );
}

export function Sidebar() {
  const sidebarCollapsed = useStore((s) => s.sidebarCollapsed);
  return sidebarCollapsed ? <SidebarRail /> : <SidebarFull />;
}

function SidebarFull() {
  const desks = useStore((s) => s.desks);
  const activeDeskId = useStore((s) => s.activeDeskId);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<Editing | null>(null);
  const [draft, setDraft] = useState('');

  const startEdit = (kind: Editing['kind'], id: string, current: string) => {
    setEditing({ kind, id });
    setDraft(current);
  };

  const commitEdit = (deskId?: string) => {
    if (editing && draft.trim()) {
      const s = useStore.getState();
      if (editing.kind === 'desk') s.renameDesk(editing.id, draft.trim());
      else if (deskId) s.renameGroup(deskId, editing.id, draft.trim());
    }
    setEditing(null);
  };

  const nameEditor = (deskId?: string) => (
    <input
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commitEdit(deskId)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commitEdit(deskId);
        if (e.key === 'Escape') setEditing(null);
      }}
      onClick={(e) => e.stopPropagation()}
    />
  );

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-brand">
          <img className="sidebar-brand-icon" src={ICONS.snugget} alt="" draggable={false} />
          Snugget
        </span>
        <CollapseToggle collapsed={false} />
      </div>

      <div className="sidebar-section">
        <span>Desktops</span>
        <button
          className="icon-btn"
          title="New desktop"
          onClick={() => useStore.getState().addDesk()}
        >
          +
        </button>
      </div>

      <div className="desk-list">
        {desks.map((desk) => {
          const expanded = !collapsed[desk.id];
          const blocks = buildSidebarBlocks(desk);
          // Flat position (across all blocks) is what up/down actually
          // moves along — used only to disable the button at each end.
          const flatOrder = [...desk.windows].sort((a, b) => a.sidebarOrder - b.sidebarOrder);
          return (
            <div key={desk.id} className="desk-block">
              <div
                className={`desk-item${desk.id === activeDeskId ? ' active' : ''}`}
                onClick={() => useStore.getState().setActiveDesk(desk.id)}
                onDoubleClick={() => startEdit('desk', desk.id, desk.name)}
              >
                <button
                  className={`icon-btn chevron${expanded ? ' open' : ''}`}
                  title={expanded ? 'Collapse' : 'Expand'}
                  onClick={(e) => {
                    e.stopPropagation();
                    setCollapsed((c) => ({ ...c, [desk.id]: expanded }));
                  }}
                >
                  ▸
                </button>
                {editing?.kind === 'desk' && editing.id === desk.id ? (
                  nameEditor()
                ) : (
                  <>
                    <span className="desk-name">{desk.name}</span>
                    <span className="desk-count">{desk.windows.length}</span>
                    {desks.length > 1 && (
                      <button
                        className="icon-btn desk-delete"
                        title="Delete desktop"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (
                            desk.windows.length === 0 ||
                            window.confirm(
                              `Delete "${desk.name}" and its ${desk.windows.length} screen(s)?`
                            )
                          ) {
                            useStore.getState().removeDesk(desk.id);
                          }
                        }}
                      >
                        ×
                      </button>
                    )}
                  </>
                )}
              </div>

              {expanded && (
                <div className="desk-children">
                  {blocks.map((block) => {
                    if (block.kind === 'loose') {
                      const i = flatOrder.findIndex((w) => w.id === block.win.id);
                      return (
                        <ScreenRow
                          key={block.win.id}
                          desk={desk}
                          win={block.win}
                          indent={false}
                          canMoveUp={i > 0}
                          canMoveDown={i < flatOrder.length - 1}
                        />
                      );
                    }
                    const { group, members } = block;
                    return (
                      <div key={group.id}>
                        <div
                          className="group-row"
                          onDoubleClick={() => startEdit('group', group.id, group.name)}
                          title="Double-click to rename"
                        >
                          <span className="group-dot" style={{ background: group.color }} />
                          {editing?.kind === 'group' && editing.id === group.id ? (
                            nameEditor(desk.id)
                          ) : (
                            <>
                              <span className="group-name">
                                {group.army && <span className="group-army-tag">Army</span>}
                                {group.name}
                              </span>
                              <span className="desk-count">{members.length}</span>
                              {group.army && (
                                <button
                                  className="icon-btn group-add-agent"
                                  title="Save this army's layout"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    useStore.getState().openLayoutDialog(group.id);
                                  }}
                                >
                                  ⤓
                                </button>
                              )}
                              {group.army && (
                                <button
                                  className="icon-btn group-add-agent"
                                  title="Add agents to this army"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    useStore.getState().openArmyPicker(group.id);
                                  }}
                                >
                                  +
                                </button>
                              )}
                              <button
                                className="icon-btn row-close"
                                title={
                                  group.army
                                    ? 'Ungroup (windows and links stay — close the orchestrator to end the army)'
                                    : 'Delete group (screens stay open)'
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  useStore.getState().removeGroup(desk.id, group.id);
                                }}
                              >
                                ×
                              </button>
                            </>
                          )}
                        </div>
                        {members.map((win) => {
                          const i = flatOrder.findIndex((w) => w.id === win.id);
                          return (
                            <ScreenRow
                              key={win.id}
                              desk={desk}
                              win={win}
                              indent
                              canMoveUp={i > 0}
                              canMoveDown={i < flatOrder.length - 1}
                            />
                          );
                        })}
                      </div>
                    );
                  })}

                  {desk.windows.length === 0 && (
                    <div className="no-screens">No screens open</div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <SidebarFooter />
    </aside>
  );
}

function SidebarFooter() {
  return (
    <div className="sidebar-footer">
      <GoogleConnect />
      <button
        className="sidebar-kb-settings"
        onClick={() => useStore.getState().setAppearanceOpen(true)}
      >
        Appearance…
      </button>
      <button
        className="sidebar-kb-settings"
        onClick={() => useStore.getState().setKeybindingsOpen(true)}
      >
        Keyboard Shortcuts…
      </button>
    </div>
  );
}
