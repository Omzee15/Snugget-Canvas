// The Snugget helper (SnuggetHelper.tsx): a plain-language request goes to a
// headless Claude call (askHelper in electron/main.cjs) together with a
// snapshot of the canvas, and comes back as a list of actions that this file
// carries out with the same functions the menus and pickers use.
import {
  claudeLaunchCommand,
  openBlankPage,
  openNativeTerminal,
  openTerminalAt,
  openTextBox,
  openWebsites,
  requestClaudeTerminal,
  requestCodeViewer,
  requestStandaloneAgent,
  startCodeViewerAt
} from './apps';
import { ARMY_ROLES, applyArmyLayout, closeArmyWindow, createAgentArmy, type ArmyMemberSpec } from './army';
import { snugget } from './bridge';
import { canvasController } from './canvasController';
import { activeDesk, useStore } from './store';
import type { AgentKind, ArmyRole, Desk, WindowNode } from './types';

const ACTION_TYPES = [
  'open_websites',
  'open_app',
  'open_claude',
  'create_army',
  'apply_army_layout',
  'new_desktop',
  'switch_desktop',
  'focus_window',
  'send_prompt',
  'close_windows',
  'zoom_to_fit'
] as const;

const APP_KINDS = ['terminal', 'browser', 'code_viewer', 'text', 'opencode', 'codex', 'gemini'] as const;

export interface HelperAction {
  type: (typeof ACTION_TYPES)[number];
  urls?: string[];
  group_name?: string;
  app?: (typeof APP_KINDS)[number];
  folders?: string[];
  name?: string;
  agents?: { kind: string; role: string; count?: number; name?: string }[];
  window_ids?: string[];
  text?: string;
}

export interface HelperTurn {
  role: 'user' | 'helper';
  text: string;
}

const strings = { type: 'array', items: { type: 'string' } };

const SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ACTION_TYPES },
          urls: strings,
          group_name: { type: 'string' },
          app: { type: 'string', enum: APP_KINDS },
          folders: strings,
          name: { type: 'string' },
          agents: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string' },
                role: { type: 'string' },
                count: { type: 'integer' },
                name: { type: 'string' }
              },
              required: ['kind', 'role']
            }
          },
          window_ids: strings,
          text: { type: 'string' }
        },
        required: ['type']
      }
    }
  },
  required: ['reply', 'actions']
};

const SYSTEM_PROMPT = `You are the Snugget helper, built into Snugget: an infinite canvas app where websites, terminals, Claude Code sessions, code viewers and agent armies live as windows on one or more desktops.
Turn the user's request into actions. Snugget carries them out in order, right after you answer. Your reply alone does nothing: everything you say you're doing must be in actions.

Actions (only fill the fields each one uses):
- open_websites: urls (full https URLs; e.g. Gmail is https://mail.google.com, YouTube https://www.youtube.com). Optional group_name to put them in a named group, only if the user asks for a group.
- open_app: app = terminal | browser | code_viewer | text | opencode | codex | gemini. Optional folders[0] for a terminal or code_viewer to start in.
- open_claude: a Claude Code window. folders = absolute paths to start in (two or more makes a multi-folder workspace), or name = a saved workspace's name. With neither, it shows its folder picker.
- create_army: agents = [{kind: claude|codex|gemini|opencode or a custom agent's name, role: orchestrator|soldier|planner|reviewer|tester or a custom role, count}], optional name, optional folders[0] as the army's folder. An army normally has one orchestrator.
- apply_army_layout: name = a saved army layout.
- new_desktop: optional name. Later actions in the same answer land on it.
- switch_desktop: name.
- focus_window: window_ids = [one id] to bring into view.
- send_prompt: window_ids = Claude Code or agent windows, text = the prompt to type into them (queued until they're idle).
- close_windows: window_ids. Snugget asks the user to confirm first.
- zoom_to_fit: fit everything on the current desktop in view.

Rules:
- Only use window ids, workspace names, layout names and desktop names that appear in the snapshot.
- Folders must be absolute paths. Match what the user says against the known folders (recent, saved, workspaces, window folders) by name; ~ means the home folder.
- If the request is unclear, needs something Snugget can't do, or would be guessing, return no actions and say so (or ask) in reply.
- reply: one or two short, plain sentences saying what you're doing. No markdown.`;

function windowKind(w: WindowNode) {
  if (w.agentKind) return `${w.agentKind} agent`;
  if (w.isClaude) return 'claude code';
  if (w.kind === 'code') return 'code viewer';
  return w.kind;
}

function describeWindow(w: WindowNode, desk: Desk) {
  const parts = [`id=${w.id}`, `[${windowKind(w)}]`, JSON.stringify((w.title || '').slice(0, 80))];
  if (w.kind === 'web' && w.url) parts.push(w.url.slice(0, 120));
  const folder = w.codeRootDir ?? w.cwd;
  if (folder) parts.push(`folder=${folder}`);
  const group = w.groupId ? desk.groups.find((g) => g.id === w.groupId) : undefined;
  if (group) parts.push(`${group.army ? 'army' : 'group'}=${JSON.stringify(group.name)}`);
  if (w.agentName) parts.push(`@${w.agentName}`, `role=${w.armyRole}`);
  return `  - ${parts.join(' ')}`;
}

function canvasSnapshot() {
  const s = useStore.getState();
  const current = activeDesk(s);
  const lines = ['Canvas snapshot:'];
  for (const desk of s.desks) {
    lines.push(`Desktop ${JSON.stringify(desk.name)}${desk.id === current.id ? ' (current)' : ''}:`);
    if (desk.windows.length === 0) lines.push('  (no windows)');
    desk.windows.slice(0, 60).forEach((w) => lines.push(describeWindow(w, desk)));
  }
  const list = (label: string, items: string[]) => lines.push(`${label}: ${items.length ? items.join(', ') : 'none'}`);
  list('Last Claude folder', s.lastClaudeDir ? [s.lastClaudeDir] : []);
  list('Recent folders', s.recentClaudeDirs);
  list('Saved folders', s.savedClaudeDirs);
  list('Saved workspaces', s.claudeWorkspaces.map((w) => `${JSON.stringify(w.name)} (${w.dirs.join(', ')})`));
  list('Saved army layouts', s.armyLayouts.map((l) => JSON.stringify(l.name)));
  list('Custom agents', s.customAgents.map((a) => `${JSON.stringify(a.name)} (${a.kind}, role ${a.role})`));
  list('Custom roles', s.customRoles.map((r) => JSON.stringify(r.label)));
  return lines.join('\n');
}

export async function askSnuggetHelper(
  request: string,
  history: HelperTurn[]
): Promise<{ reply: string; results: string[] } | { error: string }> {
  const past = history.slice(-8).map((t) => `${t.role === 'user' ? 'User' : 'Helper'}: ${t.text}`);
  const prompt = [
    canvasSnapshot(),
    past.length ? `Conversation so far:\n${past.join('\n')}` : '',
    `Request: ${request}`
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await snugget.askHelper({
    systemPrompt: SYSTEM_PROMPT,
    prompt,
    schema: SCHEMA,
    accountId: useStore.getState().defaultClaudeAccountId ?? undefined
  });
  if (!res.ok) return { error: res.error };
  const data = res.data as { reply?: unknown; actions?: unknown };
  const actions = Array.isArray(data.actions) ? (data.actions as HelperAction[]) : [];
  const results: string[] = [];
  for (const action of actions) {
    try {
      const result = runAction(action, res.home);
      if (result) results.push(result);
    } catch (err) {
      results.push(`Couldn't ${action.type.replace(/_/g, ' ')}: ${String(err)}`);
    }
  }
  return { reply: typeof data.reply === 'string' ? data.reply : '', results };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function findWindow(id: string) {
  for (const desk of useStore.getState().desks) {
    const win = desk.windows.find((w) => w.id === id);
    if (win) return { desk, win };
  }
  return null;
}

function armySpecs(agents: NonNullable<HelperAction['agents']>): ArmyMemberSpec[] {
  const s = useStore.getState();
  const builtIn: AgentKind[] = ['claude', 'codex', 'gemini', 'opencode'];
  const roleOf = (raw: string): ArmyRole =>
    ARMY_ROLES.find((r) => sameName(r.role, raw) || sameName(r.label, raw))?.role ??
    s.customRoles.find((r) => sameName(r.label, raw) || r.id === raw)?.id ??
    'soldier';

  const specs: ArmyMemberSpec[] = [];
  for (const agent of agents) {
    const count = Math.min(8, Math.max(1, Math.round(agent.count ?? 1)));
    const custom = s.customAgents.find((c) => sameName(c.name, agent.name ?? '') || sameName(c.name, agent.kind));
    for (let i = 0; i < count; i++) {
      if (custom) {
        specs.push({
          role: agent.role ? roleOf(agent.role) : custom.role,
          kind: custom.kind,
          command: custom.kind === 'custom' ? custom.command : undefined,
          cwd: custom.cwd,
          handle: custom.name
        });
      } else {
        const kind = builtIn.find((k) => sameName(k, agent.kind)) ?? 'claude';
        specs.push({ role: roleOf(agent.role), kind, handle: agent.name });
      }
    }
  }
  return specs.slice(0, 12);
}

// Carries out one action; returns a short line for the helper's log.
function runAction(a: HelperAction, home: string): string {
  const s = useStore.getState();
  const expand = (p: string) => p.trim().replace(/^~(?=\/|$)/, home);
  const folders = (a.folders ?? []).map(expand).filter(Boolean);

  switch (a.type) {
    case 'open_websites': {
      const urls = (a.urls ?? []).filter((u) => u.trim());
      if (urls.length === 0) return 'No websites to open.';
      openWebsites(urls, a.group_name?.trim() || undefined);
      return `Opened ${plural(urls.length, 'website')}${a.group_name ? ` in "${a.group_name}"` : ''}.`;
    }
    case 'open_app': {
      const folder = folders[0];
      switch (a.app) {
        case 'terminal':
          if (folder) openTerminalAt(folder);
          else openNativeTerminal();
          return folder ? `Opened a terminal in ${folder}.` : 'Opened a terminal.';
        case 'browser':
          openBlankPage();
          return 'Opened a browser window.';
        case 'code_viewer': {
          const id = requestCodeViewer();
          if (id && folder) startCodeViewerAt(activeDesk(useStore.getState()).id, id, folder);
          return folder ? `Opened the code viewer on ${folder}.` : 'Opened the code viewer.';
        }
        case 'text':
          openTextBox();
          return 'Added a text box.';
        case 'opencode':
        case 'codex':
        case 'gemini':
          requestStandaloneAgent(a.app);
          return `Opened ${a.app === 'opencode' ? 'OpenCode' : a.app === 'codex' ? 'Codex' : 'Gemini'}.`;
        default:
          return `Don't know how to open "${a.app ?? 'that'}".`;
      }
    }
    case 'open_claude': {
      const workspace = a.name ? s.claudeWorkspaces.find((w) => sameName(w.name, a.name!)) : undefined;
      if (a.name && !workspace && folders.length === 0) return `No saved workspace called "${a.name}".`;
      const dirs = workspace?.dirs ?? folders;
      const id = requestClaudeTerminal();
      if (!id) return 'Couldn\'t open Claude Code.';
      if (dirs.length === 0) return 'Opened Claude Code — pick a folder to start in.';
      const after = useStore.getState();
      after.setLastClaudeDir(dirs[0]);
      after.addRecentClaudeDir(dirs[0]);
      const deskId = activeDesk(after).id;
      if (dirs.length === 1) {
        after.updateWindow(deskId, id, { cwd: dirs[0], pendingCwd: false });
        return `Started Claude Code in ${dirs[0]}.`;
      }
      after.updateWindow(deskId, id, {
        cwd: dirs[0],
        claudeAddDirs: dirs,
        initialCommand: claudeLaunchCommand({ claudeAddDirs: dirs }),
        pendingCwd: false
      });
      return workspace
        ? `Started Claude Code with the "${workspace.name}" workspace.`
        : `Started Claude Code with ${plural(dirs.length, 'folder')}.`;
    }
    case 'create_army': {
      const specs = armySpecs(a.agents ?? []);
      if (specs.length === 0) return 'No agents given for the army.';
      const cwd = folders[0] ?? s.lastClaudeDir;
      createAgentArmy(a.name ?? '', cwd, specs);
      return `Created an army of ${plural(specs.length, 'agent')}${cwd ? ` in ${cwd}` : ''}.`;
    }
    case 'apply_army_layout': {
      const layout = s.armyLayouts.find((l) => sameName(l.name, a.name ?? ''));
      if (!layout) return `No saved army layout called "${a.name ?? ''}".`;
      applyArmyLayout(layout);
      return `Opened the "${layout.name}" army.`;
    }
    case 'new_desktop': {
      s.addDesk();
      const created = useStore.getState().activeDeskId;
      if (a.name?.trim()) useStore.getState().renameDesk(created, a.name.trim());
      return `Created desktop "${activeDesk(useStore.getState()).name}".`;
    }
    case 'switch_desktop': {
      const desk = s.desks.find((d) => sameName(d.name, a.name ?? ''));
      if (!desk) return `No desktop called "${a.name ?? ''}".`;
      s.setActiveDesk(desk.id);
      return `Switched to "${desk.name}".`;
    }
    case 'focus_window': {
      const found = findWindow(a.window_ids?.[0] ?? '');
      if (!found) return 'Couldn\'t find that window.';
      s.setActiveDesk(found.desk.id);
      canvasController.current?.jumpToWindow(found.win.id);
      return `Showing "${found.win.title || found.win.url}".`;
    }
    case 'send_prompt': {
      const text = a.text?.trim();
      if (!text) return 'No prompt to send.';
      const targets = (a.window_ids ?? [])
        .map(findWindow)
        .filter((f): f is NonNullable<typeof f> => !!f && (!!f.win.isClaude || !!f.win.agentKind));
      if (targets.length === 0) return 'None of those windows can take a prompt.';
      targets.forEach(({ desk, win }) => s.addChainPrompt(desk.id, win.id, text));
      return `Sent the prompt to ${targets.map(({ win }) => (win.agentName ? `@${win.agentName}` : `"${win.title}"`)).join(', ')}.`;
    }
    case 'close_windows': {
      const targets = (a.window_ids ?? []).map(findWindow).filter((f): f is NonNullable<typeof f> => !!f);
      if (targets.length === 0) return 'Couldn\'t find those windows.';
      const names = targets.map(({ win }) => `• ${win.title || win.url || win.kind}`).join('\n');
      if (!window.confirm(`Close ${plural(targets.length, 'window')}?\n\n${names}`)) return 'Left the windows open.';
      for (const { desk, win } of targets) {
        const now = useStore.getState().desks.find((d) => d.id === desk.id);
        if (!now?.windows.some((w) => w.id === win.id)) continue; // went with its army
        const group = win.groupId ? now.groups.find((g) => g.id === win.groupId) : undefined;
        if (!closeArmyWindow(desk.id, win, group)) useStore.getState().removeWindow(desk.id, win.id);
      }
      return `Closed ${plural(targets.length, 'window')}.`;
    }
    case 'zoom_to_fit':
      canvasController.current?.zoomToFit();
      return 'Zoomed to fit.';
    default:
      return '';
  }
}
