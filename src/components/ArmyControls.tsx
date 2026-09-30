import { useState } from 'react';
import { ARMY_ROLES, handleOf, notifyRoleChange } from '../army';
import { canvasController } from '../canvasController';
import { dragListen } from '../drag';
import { useStore } from '../store';
import type { ArmyRole, WindowNode } from '../types';

interface Props {
  deskId: string;
  node: WindowNode;
}

const stop = (e: React.SyntheticEvent) => e.stopPropagation();

// Titlebar strip on an army window: busy/idle dot, the @handle other agents
// address it by (double-click to rename), and the role selector.
export function ArmyTitleControls({ deskId, node }: Props) {
  const activity = useStore((s) => s.agentActivity[node.id]);
  const queued = node.promptChain?.length ?? 0;
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');

  const commitRename = () => {
    setRenaming(false);
    const name = draft.trim().replace(/^@/, '').replace(/[^\w.-]+/g, '-');
    if (!name || name === node.agentName) return;
    const desk = useStore.getState().desks.find((d) => d.id === deskId);
    const taken = desk?.windows.some(
      (w) => w.id !== node.id && w.groupId === node.groupId && handleOf(w) === name
    );
    if (taken) return;
    useStore.getState().updateWindow(deskId, node.id, { agentName: name });
  };

  const setRole = (role: ArmyRole) => {
    useStore.getState().updateWindow(deskId, node.id, { armyRole: role });
    notifyRoleChange(deskId, node, role);
  };

  const status = activity ?? 'starting';
  return (
    <span className="army-controls" onPointerDown={stop} onDoubleClick={stop}>
      <span
        className={`army-activity army-activity-${status}`}
        title={queued > 0 ? `${status} · ${queued} message(s) queued` : status}
      />
      {renaming ? (
        <input
          className="army-name-input"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitRename();
            if (e.key === 'Escape') setRenaming(false);
          }}
        />
      ) : (
        <span
          className="army-name"
          title="Name other agents use to message this one · double-click to rename"
          onDoubleClick={() => {
            setDraft(handleOf(node));
            setRenaming(true);
          }}
        >
          @{handleOf(node)}
        </span>
      )}
      <select
        className={`army-role army-role-${node.armyRole ?? 'soldier'}`}
        value={node.armyRole ?? 'soldier'}
        title="Role in this army"
        onChange={(e) => setRole(e.target.value as ArmyRole)}
      >
        {ARMY_ROLES.map((r) => (
          <option key={r.role} value={r.role}>
            {r.label}
          </option>
        ))}
      </select>
    </span>
  );
}

// Node-editor ports on the window's left (in) and right (out) edges. Drag
// from the out port onto any other window of the same army to link them.
export function ArmyPorts({ deskId, node, color }: Props & { color: string | null }) {
  const onOutPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const s = useStore.getState();
    const toWorld = (x: number, y: number) => canvasController.current?.screenToWorld(x, y) ?? { x, y };
    let last = { x: e.clientX, y: e.clientY };
    s.setArmyLinkDraft({ deskId, fromId: node.id, ...toWorld(last.x, last.y) });
    dragListen(
      (ev) => {
        last = { x: ev.clientX, y: ev.clientY };
        useStore.getState().setArmyLinkDraft({ deskId, fromId: node.id, ...toWorld(last.x, last.y) });
      },
      () => {
        const st = useStore.getState();
        st.setArmyLinkDraft(null);
        const hit = document.elementFromPoint(last.x, last.y)?.closest('[data-window-id]') as HTMLElement | null;
        const targetId = hit?.dataset.windowId;
        if (!targetId || targetId === node.id || !node.groupId) return;
        const desk = st.desks.find((d) => d.id === deskId);
        const target = desk?.windows.find((w) => w.id === targetId);
        if (!target || target.groupId !== node.groupId || !target.agentKind) return;
        st.addArmyLink(deskId, node.groupId, node.id, targetId);
      }
    );
  };

  const style = color ? { borderColor: color } : undefined;
  return (
    <>
      <div className="army-port army-port-in" style={style} title="Incoming links" onPointerDown={stop} />
      <div
        className="army-port army-port-out"
        style={style}
        title="Drag onto another agent to let this one prompt it"
        onPointerDown={onOutPointerDown}
      />
    </>
  );
}
