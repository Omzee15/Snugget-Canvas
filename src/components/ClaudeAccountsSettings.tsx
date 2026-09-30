import { useState } from 'react';
import { requestAddClaudeAccount } from '../apps';
import { useStore } from '../store';

export function ClaudeAccountsSettings() {
  const accounts = useStore((s) => s.claudeAccounts);
  const defaultId = useStore((s) => s.defaultClaudeAccountId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const close = () => useStore.getState().setClaudeAccountsOpen(false);

  const startRename = (id: string, label: string) => {
    setEditingId(id);
    setDraft(label);
  };

  const commitRename = () => {
    if (editingId && draft.trim()) {
      useStore.getState().renameClaudeAccount(editingId, draft.trim());
    }
    setEditingId(null);
  };

  return (
    <div className="palette-overlay" onPointerDown={close}>
      <div className="kb-settings" onPointerDown={(e) => e.stopPropagation()}>
        <div className="kb-settings-header">
          <h2>Claude Accounts</h2>
          <div className="kb-settings-header-actions">
            <button className="kb-close" onClick={close} title="Close">
              ×
            </button>
          </div>
        </div>
        <div className="kb-settings-body">
          <div className="kb-group">
            <div className="kb-group-title">Accounts</div>
            <p className="claude-accounts-hint">
              Each account runs Claude Code fully isolated from your system-wide login and from
              every other account here. When one hits its usage limit, Claude Code windows
              pinned to it automatically switch to the next available account.
            </p>

            {accounts.length === 0 && (
              <div className="claude-accounts-empty">No accounts added yet.</div>
            )}

            {accounts.map((a) => (
              <div className="kb-row claude-account-row" key={a.id}>
                {editingId === a.id ? (
                  <input
                    autoFocus
                    className="claude-account-rename-input"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename();
                      if (e.key === 'Escape') setEditingId(null);
                    }}
                    onBlur={commitRename}
                  />
                ) : (
                  <span
                    className="kb-label claude-account-row-label"
                    onDoubleClick={() => startRename(a.id, a.label)}
                    title="Double-click to rename"
                  >
                    {a.label}
                    {a.id === defaultId && <span className="claude-account-tag">default</span>}
                    {a.status === 'exhausted' && <span className="claude-account-tag">limited</span>}
                  </span>
                )}
                <div className="claude-account-row-actions">
                  {a.id !== defaultId && (
                    <button onClick={() => useStore.getState().setDefaultClaudeAccountId(a.id)}>
                      Set as default
                    </button>
                  )}
                  {a.status === 'exhausted' && (
                    <button onClick={() => useStore.getState().markAccountOk(a.id)}>Mark OK</button>
                  )}
                  <button onClick={() => startRename(a.id, a.label)}>Rename</button>
                  <button
                    className="claude-account-remove"
                    onClick={() => useStore.getState().removeClaudeAccount(a.id)}
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}

            <button className="claude-accounts-add" onClick={() => requestAddClaudeAccount()}>
              + Add account
            </button>

            <p className="claude-accounts-hint">
              Removing an account keeps its login data on disk under Snugget's app-data folder —
              delete the <code>claude-accounts</code> folder there manually to fully erase it.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
