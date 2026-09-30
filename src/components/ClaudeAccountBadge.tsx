import { useState } from 'react';
import { requestAddClaudeAccount } from '../apps';
import { useStore } from '../store';
import type { WindowNode } from '../types';

interface Props {
  deskId: string;
  node: WindowNode;
}

// Compact titlebar control for a Claude Code window — shows which account
// it's running under and lets the user override it at any time. Only ever
// touches the store (setWindowClaudeAccount); Terminal.tsx's own store
// subscription is what actually tears down and respawns the PTY once it
// notices the change, keeping it the sole owner of PTY lifecycle.
export function ClaudeAccountBadge({ deskId, node }: Props) {
  const accounts = useStore((s) => s.claudeAccounts);
  const [open, setOpen] = useState(false);

  const current = accounts.find((a) => a.id === node.claudeAccountId);

  const pick = (accountId: string) => {
    useStore.getState().setWindowClaudeAccount(deskId, node.id, accountId);
    setOpen(false);
  };

  // No accounts configured yet — show a lightweight "Add account" entry
  // point instead of the full switcher, since the normal dropdown's own
  // "+ Add account…" row would otherwise be unreachable for the very first
  // account (nothing to open a dropdown from).
  if (accounts.length === 0) {
    return (
      <div className="claude-account-badge" onPointerDown={(e) => e.stopPropagation()}>
        <button
          className="claude-account-trigger"
          title="Add a Claude account"
          onClick={() => requestAddClaudeAccount()}
        >
          <span className="claude-account-label">+ Add account</span>
        </button>
      </div>
    );
  }

  return (
    <div className="claude-account-badge" onPointerDown={(e) => e.stopPropagation()}>
      <button
        className="claude-account-trigger"
        title="Switch Claude account"
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`claude-account-dot${current?.status === 'exhausted' ? ' exhausted' : ''}`} />
        <span className="claude-account-label">{current?.label ?? 'Default'}</span>
        <span className="claude-account-caret">▾</span>
      </button>
      {open && (
        <>
          <div className="claude-account-backdrop" onClick={() => setOpen(false)} />
          <div className="claude-account-menu">
            {accounts.map((a) => (
              <button
                key={a.id}
                className={`claude-account-item${a.id === node.claudeAccountId ? ' active' : ''}`}
                onClick={() => pick(a.id)}
              >
                <span className={`claude-account-dot${a.status === 'exhausted' ? ' exhausted' : ''}`} />
                <span>{a.label}</span>
                {a.status === 'exhausted' && <span className="claude-account-tag">limited</span>}
              </button>
            ))}
            <div className="claude-account-divider" />
            <button
              className="claude-account-item"
              onClick={() => {
                setOpen(false);
                useStore.getState().setClaudeAccountsOpen(true);
              }}
            >
              Manage accounts…
            </button>
            <button
              className="claude-account-item"
              onClick={() => {
                setOpen(false);
                requestAddClaudeAccount();
              }}
            >
              + Add account…
            </button>
          </div>
        </>
      )}
    </div>
  );
}
