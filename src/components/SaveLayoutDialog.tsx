import { useState } from 'react';
import { saveArmyLayout } from '../army';
import { useStore } from '../store';

// Names and saves the army currently open in the sidebar (see the layout
// button on an army row). Saved layouts show up in the army picker.
export function SaveLayoutDialog() {
  const groupId = useStore((s) => s.layoutDialogGroupId);
  const groupName = useStore(
    (s) => s.desks.flatMap((d) => d.groups).find((g) => g.id === groupId)?.name ?? ''
  );
  const [name, setName] = useState(groupName);
  const [error, setError] = useState<string | null>(null);

  const close = () => useStore.getState().closeLayoutDialog();
  const save = () => {
    if (!groupId) return;
    if (!saveArmyLayout(groupId, name)) {
      setError('This army has no agents to save.');
      return;
    }
    close();
  };

  return (
    <div className="palette-overlay" onPointerDown={close}>
      <div className="kb-settings" onPointerDown={(e) => e.stopPropagation()}>
        <div className="kb-settings-header">
          <h2>Save army layout</h2>
        </div>
        <div className="agent-form-field">
          Layout name
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            spellCheck={false}
          />
        </div>
        <p className="army-hint">
          Saves each agent's name, role, provider, folder, position and links. Its conversations aren't saved.
        </p>
        {error && <div className="appear-bg-error">{error}</div>}
        <div className="agent-form-actions">
          <button className="claude-dir-cancel" onClick={close}>
            Cancel
          </button>
          <button className="claude-dir-start" onClick={save}>
            Save layout
          </button>
        </div>
      </div>
    </div>
  );
}
