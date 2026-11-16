import { useEffect, useRef, useState } from 'react';
import { askSnuggetHelper, type HelperTurn } from '../helper';
import { formatCombo } from '../keybindings';
import { useStore } from '../store';

interface Message extends HelperTurn {
  results?: string[];
  error?: boolean;
}

const SUGGESTIONS = [
  'Open YouTube, GitHub and Gmail',
  'Create an army with a Claude orchestrator and 2 Codex soldiers',
  'Open Claude Code in my last folder',
  'New desktop called Research'
];

// Kept outside the component so the conversation survives closing and
// reopening the panel (it's still per app run, not saved).
let transcript: Message[] = [];

export const SPARKLE_PATH =
  'M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9zM19 15l.9 2.6 2.6.9-2.6.9L19 22l-.9-2.6-2.6-.9 2.6-.9z';

// The Snugget helper (Cmd+J by default): ask in plain words, and it opens
// sites, starts Claude in a folder, builds armies, etc. — see src/helper.ts.
// Not modal, so what it does shows up on the canvas behind it right away.
export function SnuggetHelper() {
  const combo = useStore((s) => s.keybindings.helper);
  const [messages, setMessages] = useState<Message[]>(transcript);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    transcript = messages;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages]);

  useEffect(() => inputRef.current?.focus(), [busy]);

  const send = async (text: string) => {
    const request = text.trim();
    if (!request || busy) return;
    const history = messages.map(({ role, text }) => ({ role, text }));
    setMessages((m) => [...m, { role: 'user', text: request }]);
    setDraft('');
    setBusy(true);
    const answer = await askSnuggetHelper(request, history);
    setBusy(false);
    setMessages((m) => [
      ...m,
      'error' in answer
        ? { role: 'helper', text: answer.error, error: true }
        : { role: 'helper', text: answer.reply || 'Done.', results: answer.results }
    ]);
  };

  const close = () => useStore.getState().setHelperOpen(false);

  return (
    <div className="helper-panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="helper-head">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" className="helper-sparkle">
          <path d={SPARKLE_PATH} />
        </svg>
        <span className="helper-title">Snugget helper</span>
        <span className="helper-combo">{formatCombo(combo)}</span>
        {messages.length > 0 && (
          <button className="helper-clear" onClick={() => setMessages([])} disabled={busy}>
            Clear
          </button>
        )}
        <button className="helper-close" title="Close (Esc)" onClick={close}>
          ×
        </button>
      </div>

      <div className="helper-messages" ref={listRef}>
        {messages.length === 0 && !busy && (
          <div className="helper-empty">
            <span>Tell Snugget what to set up. For example:</span>
            {SUGGESTIONS.map((s) => (
              <button key={s} className="helper-suggestion" onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`helper-msg helper-msg-${m.role}${m.error ? ' helper-msg-error' : ''}`}>
            <div className="helper-bubble">{m.text}</div>
            {m.results && m.results.length > 0 && (
              <ul className="helper-results">
                {m.results.map((r, j) => (
                  <li key={j}>{r}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {busy && (
          <div className="helper-msg helper-msg-helper">
            <div className="helper-bubble helper-thinking">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
      </div>

      <form
        className="helper-input"
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={draft}
          placeholder="Open my usual sites, start Claude in pi-juris, make an army…"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(draft);
            }
          }}
        />
        <button type="submit" disabled={busy || !draft.trim()} title="Send (Enter)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z" />
          </svg>
        </button>
      </form>
    </div>
  );
}
