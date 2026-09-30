import { useState } from 'react';
import { useStore } from '../store';
import type { WindowNode } from '../types';

interface Props {
  deskId: string;
  node: WindowNode;
}

// Non-blocking banner shown below an in-progress "add Claude account" login
// window (see requestAddClaudeAccount in apps.ts) — the terminal underneath
// stays fully interactive so the user can complete the real OAuth flow in
// it, unlike the modal-style ClaudeDirPicker. The account isn't added to the
// pool until the user explicitly confirms here; there's no attempt to parse
// a login-success message out of the PTY.
export function ClaudeAccountAddConfirm({ deskId, node }: Props) {
  const [label, setLabel] = useState('');

  const confirm = () => {
    const name = label.trim();
    if (!name) return;
    // Reuses node.claudeAccountId (the pendingId the login PTY was already
    // spawned under, baked into its CLAUDE_CONFIG_DIR) as the pool entry's
    // id, so it matches the on-disk directory that already holds the
    // credentials from the login just completed.
    useStore.getState().addClaudeAccount(name, node.claudeAccountId);
    useStore.getState().updateWindow(deskId, node.id, {
      pendingAccountSetup: false,
      title: name
    });
  };

  const cancel = () => useStore.getState().removeWindow(deskId, node.id);

  return (
    <div className="claude-account-confirm" onPointerDown={(e) => e.stopPropagation()}>
      <span className="claude-account-confirm-label">Finished logging in?</span>
      <input
        autoFocus
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="Nickname this account…"
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key === 'Enter') confirm();
          if (e.key === 'Escape') cancel();
        }}
      />
      <button className="claude-account-confirm-done" onClick={confirm} disabled={!label.trim()}>
        Done — save this account
      </button>
      <button className="claude-account-confirm-cancel" onClick={cancel}>
        Cancel
      </button>
    </div>
  );
}
