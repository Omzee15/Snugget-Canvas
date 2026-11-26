import { FallbackIcon } from '../icons';
import { PRESET_ICONS } from '../presetIcons';
import { useStore } from '../store';

interface Props {
  // What's typed in the window's URL bar — narrows the list as you type.
  query: string;
  onOpen: (url: string) => void;
}

// What an empty browser window shows until a page is loaded: every saved
// bookmark (the titlebar's save icon, see BookmarksPanel), one click to open
// it right in this window. Sits over the still-blank <webview>, which keeps
// its event listeners attached for when the page does load.
export function BlankBookmarks({ query, onOpen }: Props) {
  const bookmarks = useStore((s) => s.bookmarks);
  const q = query.trim().toLowerCase();
  const matched = q
    ? bookmarks.filter((b) => b.name.toLowerCase().includes(q) || b.url.toLowerCase().includes(q))
    : bookmarks;

  return (
    <div className="blank-bookmarks" onPointerDown={(e) => e.stopPropagation()}>
      <div className="blank-bookmarks-head">Bookmarks</div>
      {bookmarks.length === 0 ? (
        <div className="blank-bookmarks-empty">
          No bookmarks yet. Open a website and click the bookmark icon in its title bar to see it here.
        </div>
      ) : matched.length === 0 ? (
        <div className="blank-bookmarks-empty">No bookmarks match “{query.trim()}” — press Enter to open it.</div>
      ) : (
        <div className="blank-bookmarks-grid">
          {matched.map((b) => (
            <button key={b.url} className="blank-bookmark" title={b.url} onClick={() => onOpen(b.url)}>
              {PRESET_ICONS[b.url] ?? <FallbackIcon name={b.name} />}
              <span className="blank-bookmark-name">{b.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
