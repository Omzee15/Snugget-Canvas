import { useState } from 'react';
import {
  addAgentsToArmy,
  AGENT_KINDS,
  allArmyRoles,
  applyArmyLayout,
  armyCwd,
  createAgentArmy,
  type ArmyMemberSpec
} from '../army';
import { AGENT_ICON } from '../appIcons';
import { snugget } from '../bridge';
import { uid, useStore } from '../store';
import type { AgentKind, ArmyRole } from '../types';

const DEFAULT_ARMY: ArmyMemberSpec[] = [
  { role: 'orchestrator', kind: 'claude' },
  { role: 'soldier', kind: 'codex' },
  { role: 'soldier', kind: 'gemini' }
];

// Opened from the "Agent army" Apps tile (new army) or a sidebar army's "+"
// (armyPickerGroupId set — adds agents to that army instead).
export function AgentArmyPicker() {
  const groupId = useStore((s) => s.armyPickerGroupId);
  const worldPos = useStore((s) => s.armyPickerWorldPos);
  const lastDir = useStore((s) => s.lastClaudeDir);
  const recents = useStore((s) => s.recentClaudeDirs);
  const armyName = useStore(
    (s) => s.desks.flatMap((d) => d.groups).find((g) => g.id === groupId)?.name ?? null
  );
  const adding = groupId !== null;
  const customRoles = useStore((s) => s.customRoles);
  const armyLayouts = useStore((s) => s.armyLayouts);

  const [name, setName] = useState('');
  const [cwd, setCwd] = useState(() => (groupId ? armyCwd(groupId) : '') || lastDir);
  const [members, setMembers] = useState<ArmyMemberSpec[]>(() =>
    adding ? [{ role: 'soldier', kind: 'codex' }] : DEFAULT_ARMY
  );

  const close = () => useStore.getState().closeArmyPicker();

  // Native Finder picker; leaves the field alone when the dialog is cancelled.
  const chooseDir = async (current: string, apply: (dir: string) => void) => {
    const dir = await snugget.chooseFolder(current.trim() || undefined);
    if (dir) apply(dir);
  };

  const update = (i: number, patch: Partial<ArmyMemberSpec>) =>
    setMembers((list) => list.map((m, j) => (j === i ? { ...m, ...patch } : m)));

  const invalid = members.length === 0 || members.some((m) => m.kind === 'custom' && !m.command?.trim());

  const submit = () => {
    if (invalid) return;
    const dir = cwd.trim();
    if (groupId) addAgentsToArmy(groupId, dir, members);
    else createAgentArmy(name, dir, members, worldPos ?? undefined);
    close();
  };

  return (
    <div className="palette-overlay" onPointerDown={close}>
      <div className="kb-settings army-picker" onPointerDown={(e) => e.stopPropagation()}>
        <div className="kb-settings-header">
          <h2>{adding ? `Add agents to ${armyName ?? 'army'}` : 'New agent army'}</h2>
          <div className="kb-settings-header-actions">
            <button className="kb-close" onClick={close} title="Close">
              ×
            </button>
          </div>
        </div>
        <div className="kb-settings-body">
          {!adding && (
            <label className="army-field">
              <span>Name</span>
              <input
                autoFocus
                value={name}
                placeholder="Army 1"
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submit()}
              />
            </label>
          )}

          <datalist id="army-dir-suggestions">
            {recents.map((dir) => (
              <option key={dir} value={dir} />
            ))}
          </datalist>

          <label className="army-field">
            <span>Default working directory</span>
            <span className="army-dir-input-row">
              <input
                list="army-dir-suggestions"
                value={cwd}
                placeholder="~ (home)"
                spellCheck={false}
                onChange={(e) => setCwd(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submit()}
              />
              <button type="button" className="claude-dir-browse" onClick={() => chooseDir(cwd, setCwd)}>
                Open folder…
              </button>
            </span>
          </label>
          {recents.length > 0 && (
            <div className="army-recents">
              {recents.slice(0, 5).map((dir) => (
                <button
                  key={dir}
                  className={`army-recent${dir === cwd ? ' active' : ''}`}
                  title={dir}
                  onClick={() => setCwd(dir)}
                >
                  {dir.split('/').filter(Boolean).slice(-2).join('/') || '/'}
                </button>
              ))}
            </div>
          )}

          {!adding && armyLayouts.length > 0 && (
            <>
              <div className="kb-group-title army-members-title">Saved layouts</div>
              <div className="palette-grid">
                {armyLayouts.map((layout) => (
                  <div className="agent-tile-wrap" key={layout.id}>
                    <button
                      className="palette-app"
                      onClick={() => {
                        applyArmyLayout(layout, worldPos ?? undefined);
                        close();
                      }}
                    >
                      <span>{layout.name}</span>
                      <span className="agent-tile-sub">
                        {layout.members.length} agent{layout.members.length === 1 ? '' : 's'}
                      </span>
                    </button>
                    <span
                      className="agent-tile-remove"
                      title="Delete this layout"
                      onClick={() => useStore.getState().removeArmyLayout(layout.id)}
                    >
                      ×
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}

          <div className="kb-group-title army-members-title">Agents</div>
          <div className="army-members">
            {members.map((m, i) => (
              <div className="army-member-block" key={i}>
              <div className="army-member">
                <select value={m.role} onChange={(e) => update(i, { role: e.target.value as ArmyRole })}>
                  {allArmyRoles(customRoles).map((r) => (
                    <option key={r.role} value={r.role}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <img className="army-member-icon" src={AGENT_ICON[m.kind]} alt="" draggable={false} />
                <select value={m.kind} onChange={(e) => update(i, { kind: e.target.value as AgentKind })}>
                  {AGENT_KINDS.map((k) => (
                    <option key={k.kind} value={k.kind}>
                      {k.label}
                    </option>
                  ))}
                </select>
                {m.kind === 'custom' ? (
                  <input
                    className="army-member-command"
                    value={m.command ?? ''}
                    placeholder="Launch command, e.g. aider"
                    spellCheck={false}
                    onChange={(e) => update(i, { command: e.target.value })}
                  />
                ) : (
                  <span className="army-member-spacer" />
                )}
                <button
                  className={`icon-btn army-member-dir-toggle${m.cwd !== undefined ? ' active' : ''}`}
                  title={m.cwd !== undefined ? 'Use the default directory' : 'Give this agent its own directory'}
                  onClick={() => update(i, { cwd: m.cwd !== undefined ? undefined : '' })}
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
                    <path d="M4 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Z" />
                  </svg>
                </button>
                <button
                  className="icon-btn army-member-remove"
                  title="Remove"
                  onClick={() => setMembers((list) => list.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </div>
              {m.cwd !== undefined && (
                <span className="army-member-dir-row">
                  <input
                    className="army-member-dir"
                    list="army-dir-suggestions"
                    autoFocus
                    value={m.cwd}
                    placeholder={`Directory for this agent (default: ${cwd.trim() || '~'})`}
                    spellCheck={false}
                    onChange={(e) => update(i, { cwd: e.target.value })}
                  />
                  <button
                    type="button"
                    className="claude-dir-browse"
                    onClick={() => chooseDir(m.cwd ?? '', (dir) => update(i, { cwd: dir }))}
                  >
                    Open folder…
                  </button>
                </span>
              )}
              </div>
            ))}
          </div>
          <button
            className="army-add-member"
            onClick={() => setMembers((list) => [...list, { role: 'soldier', kind: 'codex' }])}
          >
            + Add agent
          </button>

          <p className="army-hint">
            Agents use the default directory unless you give them their own with the folder button.
            Orchestrators start linked to every other agent. Drag from a window's right-hand port to another
            window to add a link. A link lets the agent it starts from prompt the one it points to (
            <code>snugget-army send</code>); the receiving agent answers with <code>snugget-army reply</code>.
            Custom CLIs don't get the briefing automatically, so tell them about <code>snugget-army help</code>{' '}
            yourself.
          </p>

          <CustomRoleEditor />

          <div className="army-actions">
            <button className="army-cancel" onClick={close}>
              Cancel
            </button>
            <button className="army-create" disabled={invalid} onClick={submit}>
              {adding ? `Add ${members.length} agent${members.length === 1 ? '' : 's'}` : `Create army (${members.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Roles beyond the built-in five (e.g. "Editor"). Each has a name and the
// briefing its agents get; deleting one moves its agents back to Soldier.
function CustomRoleEditor() {
  const customRoles = useStore((s) => s.customRoles);
  const [label, setLabel] = useState('');
  const [guidance, setGuidance] = useState('');

  const add = () => {
    const name = label.trim();
    if (!name) return;
    useStore.getState().addCustomRole({ id: uid(), label: name, guidance: guidance.trim() });
    setLabel('');
    setGuidance('');
  };

  return (
    <>
      <div className="kb-group-title army-members-title">Custom roles</div>
      {customRoles.length > 0 && (
        <div className="army-recents">
          {customRoles.map((r) => (
            <button
              key={r.id}
              className="army-recent"
              title="Delete this role"
              onClick={() => useStore.getState().removeCustomRole(r.id)}
            >
              {r.label} ×
            </button>
          ))}
        </div>
      )}
      <label className="agent-form-field">
        Role name
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Editor" spellCheck={false} />
      </label>
      <label className="agent-form-field">
        What this role does (its briefing)
        <textarea
          value={guidance}
          onChange={(e) => setGuidance(e.target.value)}
          placeholder="e.g. Polish the wording of the docs you are given; don't change code."
          rows={2}
        />
      </label>
      <div className="agent-form-actions">
        <button className="claude-dir-start" disabled={!label.trim()} onClick={add}>
          Add role
        </button>
      </div>
    </>
  );
}
