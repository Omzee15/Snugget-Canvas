import { useState } from 'react';
import { agentKindLabel, AGENT_KINDS, allArmyRoles, roleLabel, sanitizeHandle, spawnCustomAgent } from '../army';
import { requestStandaloneAgent } from '../apps';
import { AGENT_ICON } from '../appIcons';
import { snugget } from '../bridge';
import { uid, useStore } from '../store';
import type { AgentKind, ArmyRole, CustomAgent } from '../types';

// Built-in agent CLIs that can open as a standalone window (custom CLIs need
// a command, so they only come from "New agent").
const BUILTIN_AGENTS = ['claude', 'codex', 'gemini', 'opencode'] as const;

const stop = (e: React.SyntheticEvent) => e.stopPropagation();
const close = () => useStore.getState().setAgentSelectorOpen(false);

// Last two path segments, the same shortening the folder picker uses.
const shortPath = (p: string) => p.split('/').filter(Boolean).slice(-2).join('/') || '/';

// Cmd+Shift+A: every agent you can start — your saved agents (with their
// folder, provider and role) and the built-in CLIs — plus a form to make a new one.
export function AgentSelector() {
  const customAgents = useStore((s) => s.customAgents);
  const desks = useStore((s) => s.desks);
  const activeDeskId = useStore((s) => s.activeDeskId);
  const selectedWindowId = useStore((s) => s.selectedWindowId);
  const [creating, setCreating] = useState(false);

  // Armies on the active desk, and which one a saved agent joins: the army of
  // the selected window if there is one, otherwise a new army ('').
  const desk = desks.find((d) => d.id === activeDeskId);
  const armies = desk?.groups.filter((g) => g.army) ?? [];
  const selectedGroupId = desk?.windows.find((w) => w.id === selectedWindowId)?.groupId ?? null;
  const [target, setTarget] = useState(() =>
    armies.some((g) => g.id === selectedGroupId) ? (selectedGroupId as string) : ''
  );

  return (
    <div className="palette-overlay" onPointerDown={close}>
      <div className="palette" onPointerDown={stop}>
        {creating ? (
          <AgentForm onDone={() => setCreating(false)} />
        ) : (
          <>
            <div className="palette-section">Your agents</div>
            {customAgents.length === 0 ? (
              <div className="agent-selector-empty">No saved agents yet. Create one below.</div>
            ) : (
              <>
                {armies.length > 0 && (
                  <label className="agent-form-field">
                    Add to
                    <select value={target} onChange={(e) => setTarget(e.target.value)}>
                      <option value="">New army</option>
                      {armies.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              <div className="palette-grid">
                {customAgents.map((a) => (
                  <div className="agent-tile-wrap" key={a.id}>
                    <button className="palette-app" onClick={() => { spawnCustomAgent(a, target || null); close(); }}>
                      <img className="app-icon" src={AGENT_ICON[a.kind]} alt="" draggable={false} />
                      <span>@{sanitizeHandle(a.name)}</span>
                      <span className="agent-tile-sub">
                        {agentKindLabel(a.kind)} · {roleLabel(a.role)} · {shortPath(a.cwd)}
                      </span>
                    </button>
                    <span
                      className="agent-tile-remove"
                      title="Delete this saved agent"
                      onClick={(e) => {
                        e.stopPropagation();
                        useStore.getState().removeCustomAgent(a.id);
                      }}
                    >
                      ×
                    </span>
                  </div>
                ))}
              </div>
              </>
            )}

            <div className="palette-section">Built-in agents</div>
            <div className="palette-grid">
              {BUILTIN_AGENTS.map((kind) => (
                <button
                  key={kind}
                  className="palette-app"
                  onClick={() => {
                    requestStandaloneAgent(kind);
                    close();
                  }}
                >
                  <img className="app-icon" src={AGENT_ICON[kind]} alt="" draggable={false} />
                  <span>{agentKindLabel(kind)}</span>
                </button>
              ))}
            </div>

            <div className="agent-form-actions">
              <button className="claude-dir-start" onClick={() => setCreating(true)}>
                + New agent
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function AgentForm({ onDone }: { onDone: () => void }) {
  const lastDir = useStore((s) => s.lastClaudeDir);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<AgentKind>('claude');
  const [command, setCommand] = useState('');
  const [cwd, setCwd] = useState(lastDir);
  const [role, setRole] = useState<ArmyRole>('soldier');
  const customRoles = useStore((s) => s.customRoles);

  const valid = Boolean(name.trim() && cwd.trim() && (kind !== 'custom' || command.trim()));

  const chooseFolder = async () => {
    const dir = await snugget.chooseFolder(cwd.trim() || undefined);
    if (dir) setCwd(dir);
  };

  const create = () => {
    if (!valid) return;
    const agent: CustomAgent = {
      id: uid(),
      name: name.trim(),
      kind,
      command: kind === 'custom' ? command.trim() : undefined,
      cwd: cwd.trim(),
      role
    };
    useStore.getState().addCustomAgent(agent);
    onDone();
  };

  return (
    <>
      <div className="palette-section">New agent</div>
      <label className="agent-form-field">
        Name (the @handle other agents use)
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} />
      </label>
      <label className="agent-form-field">
        AI provider
        <select value={kind} onChange={(e) => setKind(e.target.value as AgentKind)}>
          {AGENT_KINDS.map((k) => (
            <option key={k.kind} value={k.kind}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
      {kind === 'custom' && (
        <label className="agent-form-field">
          Launch command
          <input
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="e.g. aider --model sonnet"
            spellCheck={false}
          />
        </label>
      )}
      <div className="agent-form-field">
        Working folder
        <span className="army-dir-input-row">
          <input
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            placeholder="Folder this agent works in"
            spellCheck={false}
          />
          <button type="button" className="claude-dir-browse" onClick={chooseFolder}>
            Open folder…
          </button>
        </span>
      </div>
      <label className="agent-form-field">
        Role
        <select value={role} onChange={(e) => setRole(e.target.value as ArmyRole)}>
          {allArmyRoles(customRoles).map((r) => (
            <option key={r.role} value={r.role}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <div className="agent-form-actions">
        <button className="claude-dir-cancel" onClick={onDone}>
          Back
        </button>
        <button className="claude-dir-start" disabled={!valid} onClick={create}>
          Create agent
        </button>
      </div>
    </>
  );
}
