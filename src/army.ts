// Agent armies: a window group whose members are agent CLIs (Claude Code,
// Codex, Gemini, or any custom chat CLI) wired together as a node graph.
// A directed link A→B lets the agent in A prompt the agent in B, and B
// answer back. Agents do this through the `snugget-army` shell command
// (written by electron/army-bus.cjs), which relays over a localhost server
// in the main process to handleArmyRequest below — messages land in the
// target window's prompt chain and get typed in as soon as that agent is
// idle (see Terminal.tsx's advanceChainIfReady).
//
// The protocol shape (peers / send as a request / correlated reply, and
// deliveries waking an idle session rather than the agent polling) follows
// October Harness's Bus tools (list_peers, message_peer, check_inbox), minus
// durability — everything here lives only as long as the app is running.
import { AGENT_ICON } from './appIcons';
import { canvasController } from './canvasController';
import { activeDesk, uid, useStore } from './store';
import type {
  AgentKind,
  ArmyLayout,
  ArmyLink,
  ArmyRole,
  CustomAgent,
  CustomRole,
  Desk,
  Group,
  WindowNode
} from './types';

export const AGENT_KINDS: { kind: AgentKind; label: string }[] = [
  { kind: 'claude', label: 'Claude Code' },
  { kind: 'codex', label: 'Codex' },
  { kind: 'gemini', label: 'Gemini' },
  { kind: 'opencode', label: 'OpenCode' },
  { kind: 'custom', label: 'Custom CLI' }
];

export const ARMY_ROLES: { role: ArmyRole; label: string }[] = [
  { role: 'orchestrator', label: 'Orchestrator' },
  { role: 'soldier', label: 'Soldier' },
  { role: 'planner', label: 'Planner' },
  { role: 'reviewer', label: 'Reviewer' },
  { role: 'tester', label: 'Tester' }
];

export const agentKindLabel = (kind: AgentKind) =>
  AGENT_KINDS.find((k) => k.kind === kind)?.label ?? kind;

// Built-in roles followed by the user's custom ones, for role pickers.
export const allArmyRoles = (custom: CustomRole[]): { role: ArmyRole; label: string }[] => [
  ...ARMY_ROLES,
  ...custom.map((c) => ({ role: c.id, label: c.label }))
];

export const roleLabel = (role: ArmyRole) =>
  ARMY_ROLES.find((r) => r.role === role)?.label ??
  useStore.getState().customRoles.find((r) => r.id === role)?.label ??
  role;

// Command typed into the army window's shell on (re)spawn. The briefing is
// pulled live from the app via `snugget-army brief`, so it always reflects
// the window's current name/role. Claude Code takes it as extra system
// prompt; Codex and Gemini have no equivalent flag, so it goes in as their
// first prompt instead (and the brief asks them to just acknowledge).
// Codex's default workspace-write sandbox blocks all network, localhost
// included — the flag re-enables it so `snugget-army` can reach the app.
export function agentLaunchCommand(node: WindowNode): string | null {
  // Outside an army (e.g. a plain OpenCode window from the Apps grid) the CLI
  // just starts normally — there's no army briefing to hand it.
  if (!isInArmy(node)) {
    return node.agentKind === 'custom' ? node.agentCommand?.trim() || null : node.agentKind ?? null;
  }
  switch (node.agentKind) {
    case 'claude':
      return 'claude --append-system-prompt "$(snugget-army brief --system)"';
    case 'codex':
      return 'codex -c sandbox_workspace_write.network_access=true "$(snugget-army brief)"';
    case 'gemini':
      return 'gemini -i "$(snugget-army brief)"';
    case 'opencode':
      return 'opencode --prompt "$(snugget-army brief)"';
    case 'custom':
      return node.agentCommand?.trim() || null;
    default:
      return null;
  }
}

function isInArmy(node: WindowNode): boolean {
  if (!node.groupId) return false;
  return useStore.getState().desks.some((d) => d.groups.some((g) => g.id === node.groupId && !!g.army));
}

// Busy markers each CLI prints in its status line while a turn is running
// (OpenCode's footer reads "esc interrupt", without the "to").
const AGENT_BUSY_RE = /\besc\s+(to\s+)?(interrupt|cancel)\b/i;

// The agent's own input box, i.e. ready to be typed into. Claude Code's is
// the same regex Terminal.tsx has always used; Codex draws a `›` composer,
// Gemini a boxed `│ > ` input line. OpenCode and custom CLIs have no reliable
// marker — they're treated as ready whenever quiet and not showing a busy one.
const AGENT_IDLE_RE: Record<AgentKind, RegExp | null> = {
  claude: /^[>›❯](\s*$|\s+(Try\s|\().*$)/m,
  codex: /^\s*›(\s|$)/m,
  gemini: /^\s*[│┃|]?\s*>\s/m,
  opencode: null,
  custom: null
};

export function agentLooksReady(kind: AgentKind, tail: string[]): boolean {
  const snippet = tail.join('\n');
  if (AGENT_BUSY_RE.test(snippet)) return false;
  const idle = AGENT_IDLE_RE[kind];
  return idle ? tail.some((l) => idle.test(l)) : true;
}

export const agentLooksBusy = (snippet: string) => AGENT_BUSY_RE.test(snippet);

// Army messages are often multi-line, and Codex/Gemini treat a burst of typed
// characters followed immediately by \r as a paste (the \r becomes a newline
// instead of submitting). Bracketed paste keeps newlines literal in every
// CLI, and a separate, slightly delayed \r submits it.
export function agentSubmitSequence(text: string): { paste: string; submit: string } {
  return { paste: `\x1b[200~${text}\x1b[201~`, submit: '\r' };
}

// ---------------------------------------------------------------------------
// Lookup helpers

interface ArmyMember {
  desk: Desk;
  group: Group & { army: { links: ArmyLink[] } };
  win: WindowNode;
}

function findByTerminal(terminalId: string): ArmyMember | null {
  for (const desk of useStore.getState().desks) {
    const win = desk.windows.find((w) => w.terminalId === terminalId);
    if (!win) continue;
    const group = desk.groups.find((g) => g.id === win.groupId);
    if (!group?.army || !win.agentKind) return null;
    return { desk, group: group as ArmyMember['group'], win };
  }
  return null;
}

const membersOf = (desk: Desk, group: Group) =>
  desk.windows.filter((w) => w.groupId === group.id && w.agentKind);

export const handleOf = (win: WindowNode) => win.agentName || win.id.slice(0, 6);

// Unique, CLI-friendly handle ("lead", "codex-2", …) within one army.
function nextAgentName(existing: string[], base: string): string {
  if (!existing.includes(base)) return base;
  for (let i = 2; ; i++) {
    const name = `${base}-${i}`;
    if (!existing.includes(name)) return name;
  }
}

// ---------------------------------------------------------------------------
// Message delivery

let msgCounter = 0;
// Who last messaged each window, and which message — lets a bare
// `snugget-army reply` go back to the right agent and cite what it answers.
const lastInbound = new Map<string, { from: string; msgId: number }>();

// Outstanding `send` tasks, so Snugget can tell the commander when an agent
// stops without ever replying (refused, crashed, gave up, or is stuck on a
// permission prompt) instead of the orchestrator waiting forever.
interface ArmyTask {
  id: number;
  deskId: string;
  from: string;
  to: string;
  state: 'queued' | 'running' | 'done' | 'reported';
  startedAt: number;
  sawBusy: boolean;
  flaggedAttention: boolean;
}
const tasks = new Map<number, ArmyTask>();
// A task that went idle without ever showing a busy marker is only called
// "stopped" after this long — covers agents too quick for a scan to catch
// them mid-turn, without misreading the moment right after the prompt lands.
const STOP_WITHOUT_BUSY_MS = 15000;
const MIN_RUN_MS = 2500;
const recheckTimers = new Map<string, ReturnType<typeof setTimeout>>();
const lastScreen = new Map<string, string[]>();

const findWindow = (deskId: string, id: string) =>
  useStore.getState().desks.find((d) => d.id === deskId)?.windows.find((w) => w.id === id);

// Last meaningful lines of an agent's screen, minus box-drawing borders and
// its own empty input line, for the commander to read.
function screenExcerpt(lines: string[]) {
  return lines
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.trim() && !/^[\s─━│┃╭╮╰╯┌┐└┘>›❯▌]*$/.test(l))
    .slice(-12)
    .map((l) => `  | ${l.trim().slice(0, 220)}`)
    .join('\n');
}

function reportTask(task: ArmyTask, kind: 'stopped' | 'attention', lines: string[]) {
  const agent = findWindow(task.deskId, task.to);
  const commander = findWindow(task.deskId, task.from);
  if (!agent || !commander) return;
  const excerpt = screenExcerpt(lines);
  const what =
    kind === 'stopped'
      ? `@${handleOf(agent)} stopped working on task #${task.id} without sending a reply.`
      : `@${handleOf(agent)} is blocked on task #${task.id}, waiting for input in its own terminal (probably a permission prompt) — the user has to answer it there.`;
  deliver(
    task.deskId,
    agent,
    commander,
    `[Snugget army] Status: ${what}\n` +
      (excerpt ? `The end of its terminal reads:\n${excerpt}\n` : '') +
      'Tell the user about this now' +
      (kind === 'stopped' ? ', then decide whether to re-send, rephrase, or reassign the task.' : '.')
  );
  useStore.getState().addNotification({
    id: uid(),
    deskId: task.deskId,
    windowId: agent.id,
    terminalId: agent.terminalId ?? null,
    appTitle: `@${handleOf(agent)}`,
    favicon: AGENT_ICON[agent.agentKind ?? 'custom'],
    title: kind === 'stopped' ? `Stopped without replying (task #${task.id})` : `Needs your input (task #${task.id})`,
    body: excerpt.replace(/^ {2}\| /gm, '') || what,
    time: Date.now(),
    kind: 'approval'
  });
}

// Terminal.tsx calls this right after typing a queued prompt into an agent.
export function markArmyPromptStarted(windowId: string, text: string) {
  const match = /^\[Snugget army\] Task #(\d+)/.exec(text);
  const task = match ? tasks.get(Number(match[1])) : undefined;
  if (!task || task.to !== windowId || task.state !== 'queued') return;
  task.state = 'running';
  task.startedAt = Date.now();
  task.sawBusy = false;
}

// Terminal.tsx calls this on every settled screen of an army agent:
// 'attention' = showing a prompt that isn't its own input box.
export function observeArmyAgent(windowId: string, state: 'idle' | 'busy' | 'attention', lines: string[]) {
  useStore.getState().setAgentActivity(windowId, state === 'idle' ? 'idle' : 'busy');
  lastScreen.set(windowId, lines);
  clearTimeout(recheckTimers.get(windowId));
  const now = Date.now();
  for (const task of tasks.values()) {
    if (task.to !== windowId || task.state !== 'running') continue;
    if (state === 'busy') {
      task.sawBusy = true;
    } else if (state === 'attention') {
      task.sawBusy = true;
      if (!task.flaggedAttention) {
        task.flaggedAttention = true;
        reportTask(task, 'attention', lines);
      }
    } else {
      const elapsed = now - task.startedAt;
      if (elapsed >= MIN_RUN_MS && (task.sawBusy || elapsed >= STOP_WITHOUT_BUSY_MS)) {
        task.state = 'reported';
        reportTask(task, 'stopped', lines);
      } else {
        // Nothing else re-triggers a scan once an agent is quietly idle.
        const wait = Math.max(MIN_RUN_MS, task.sawBusy ? 0 : STOP_WITHOUT_BUSY_MS) - elapsed + 100;
        recheckTimers.set(
          windowId,
          setTimeout(() => {
            if (useStore.getState().agentActivity[windowId] === 'idle') {
              observeArmyAgent(windowId, 'idle', lastScreen.get(windowId) ?? []);
            }
          }, wait)
        );
      }
    }
  }
}

function deliver(deskId: string, from: WindowNode, to: WindowNode, text: string) {
  const s = useStore.getState();
  s.addChainPrompt(deskId, to.id, text);
  s.addArmyPulse(from.id, to.id);
}

function describePeer(group: ArmyMember['group'], me: WindowNode, peer: WindowNode) {
  const links = group.army.links;
  const out = links.some((l) => l.from === me.id && l.to === peer.id);
  const inb = links.some((l) => l.from === peer.id && l.to === me.id);
  const relation = out && inb ? 'you ⇄ it' : out ? 'you command it' : 'it commands you';
  const activity = useStore.getState().agentActivity[peer.id] ?? 'starting';
  const queued = peer.promptChain?.length ?? 0;
  const status = queued > 0 ? `${activity}, ${queued} queued` : activity;
  return (
    `  ${handleOf(peer).padEnd(14)} ${agentKindLabel(peer.agentKind!).padEnd(12)} ${roleLabel(
      peer.armyRole ?? 'soldier'
    ).padEnd(13)} ${status.padEnd(18)} ${relation}\n` + `  ${''.padEnd(14)} works in ${dirOf(peer)}`
  );
}

// Live cwd (kept current via OSC 7, see Terminal.tsx) — agents can have
// different directories, so the orchestrator needs to know each one to hand
// out correct paths.
const dirOf = (w: WindowNode) => w.cwd || '~ (home directory)';

function connectedPeers(m: ArmyMember) {
  const ids = new Set<string>();
  for (const l of m.group.army.links) {
    if (l.from === m.win.id) ids.add(l.to);
    if (l.to === m.win.id) ids.add(l.from);
  }
  return membersOf(m.desk, m.group).filter((w) => ids.has(w.id));
}

function peersText(m: ArmyMember): string {
  const peers = connectedPeers(m);
  if (peers.length === 0) {
    return 'You are not connected to any other agent yet. The user can drag a link between windows on the canvas.';
  }
  return [
    `  ${'NAME'.padEnd(14)} ${'AGENT'.padEnd(12)} ${'ROLE'.padEnd(13)} ${'STATUS'.padEnd(18)} LINK`,
    ...peers.map((p) => describePeer(m.group, m.win, p))
  ].join('\n');
}

function whoamiText(m: ArmyMember): string {
  return (
    `You are @${handleOf(m.win)} (${agentKindLabel(m.win.agentKind!)}), role: ${roleLabel(
      m.win.armyRole ?? 'soldier'
    )}, in agent army "${m.group.name}".\nYour working directory: ${dirOf(m.win)}\n\nConnected agents:\n${peersText(m)}`
  );
}

const ROLE_GUIDANCE: Record<string, string> = {
  orchestrator:
    'You are the ORCHESTRATOR. Turn the user\'s goal into self-contained tasks and hand them to the agents you command with `send`. ' +
    'They cannot see your conversation, so give each one full context: relevant paths, constraints, and what "done" looks like. ' +
    'Prefer parallel, non-overlapping tasks (different files/areas) so agents do not edit the same code at once. ' +
    'After dispatching, END YOUR TURN and wait — replies arrive on their own as new prompts starting with "[Snugget army] Reply from". ' +
    'Never sleep or poll for them. When results come in, verify, integrate, dispatch follow-ups if needed, and summarise for the user. ' +
    'If an agent stops, fails, or gets stuck on a prompt without replying, Snugget sends you a "[Snugget army] Status:" notice with the end of its screen — ' +
    'always tell the user what happened to that task (quote the reason if one is shown), then decide whether to re-send, rephrase, or reassign it.',
  soldier:
    'You are an EXECUTOR. Carry out tasks you receive from your commander carefully and completely in this working directory. ' +
    'When a task is finished (or you are blocked), run `snugget-army reply "<concise result: what changed, where, anything left>"` exactly once, then stop.',
  planner:
    'You are the PLANNER. When asked, investigate the codebase and produce a concrete, step-by-step plan split into independent tasks with file paths. ' +
    'Do not implement. Send the plan back with `snugget-army reply`.',
  reviewer:
    'You are the REVIEWER. When asked, review the described change (read the code / git diff) for bugs, regressions and missing edge cases. ' +
    'Do not rewrite it yourself unless told to. Send findings back with `snugget-army reply`, most severe first.',
  tester:
    'You are the TESTER. When asked, run and/or write the relevant tests and checks, and try to break the described change. ' +
    'Send back what you ran and what failed (with output excerpts) via `snugget-army reply`.'
};

// Built-in roles have fixed briefings; a custom role uses the guidance typed
// when it was created, or a generic executor briefing if that was left empty.
function roleGuidance(role: ArmyRole): string {
  if (ROLE_GUIDANCE[role]) return ROLE_GUIDANCE[role];
  const custom = useStore.getState().customRoles.find((r) => r.id === role);
  return (
    custom?.guidance.trim() ||
    `You are the ${custom?.label ?? role}. Carry out tasks you receive from your commander carefully and completely in this working directory. ` +
      'When a task is finished (or you are blocked), run `snugget-army reply "<concise result: what changed, where, anything left>"` exactly once, then stop.'
  );
}

function briefText(m: ArmyMember, asSystemPrompt: boolean, scriptPath: string): string {
  const role = m.win.armyRole ?? 'soldier';
  const lines = [
    `# Snugget agent army`,
    `You are @${handleOf(m.win)}, running as ${agentKindLabel(m.win.agentKind!)} in a terminal window of the agent army "${m.group.name}" on the Snugget canvas. ` +
      'The user has wired you to other agents, each running in its own terminal, that you can message directly.',
    `Your working directory: ${dirOf(m.win)}. Other agents may work in different directories (see the list below) — ` +
      'when you give or receive file paths, use absolute paths.',
    '',
    roleGuidance(role),
    '',
    'Use the `snugget-army` shell command (run it with your shell / bash tool' +
      (scriptPath ? `; full path if it is not on PATH: '${scriptPath}'` : '') +
      '):',
    '  snugget-army peers                   list the agents you are connected to, their role, and whether they are busy',
    '  snugget-army send <name> "<task>"    prompt an agent you command (`all` = every one); it runs as that agent\'s next prompt',
    '  snugget-army reply "<message>"       answer whoever last messaged you (add `--to <name>` to choose)',
    '  snugget-army whoami                  your name, role and links',
    '  <cmd> | snugget-army send <name> -   read a long message from stdin',
    '',
    'Messages sent to you are typed into your session as a new prompt once you are idle, prefixed with "[Snugget army]". ' +
      'Treat a task from your commander like a request from the user.',
    '',
    `Right now you are connected to:\n${peersText(m)}`
  ];
  if (!asSystemPrompt) lines.push('', 'For now, just reply "Ready." and wait for instructions.');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Request handling (called from the main process's army server via IPC)

export interface ArmyRequest {
  op: string;
  agent: string;
  to?: string;
  text?: string;
  system?: string;
  scriptPath?: string;
}

type Result = { ok: boolean; text: string };
const fail = (text: string): Result => ({ ok: false, text });

export function handleArmyRequest(req: ArmyRequest): Result {
  const m = findByTerminal(req.agent);
  if (!m) return fail('This terminal is not an agent in a Snugget agent army.');
  const { desk, group, win } = m;
  const members = membersOf(desk, group);
  const byName = (name: string) => members.find((w) => handleOf(w) === name.replace(/^@/, ''));

  switch (req.op) {
    case 'whoami':
      return { ok: true, text: whoamiText(m) };
    case 'peers':
      return { ok: true, text: peersText(m) };
    case 'brief':
      return { ok: true, text: briefText(m, req.system === '1', req.scriptPath ?? '') };

    case 'send': {
      const text = req.text?.trim();
      if (!req.to) return fail('Usage: snugget-army send <name|all> "<message>"');
      if (!text) return fail('Message is empty.');
      const commanded = group.army.links
        .filter((l) => l.from === win.id)
        .map((l) => members.find((w) => w.id === l.to))
        .filter((w): w is WindowNode => !!w);
      let targets: WindowNode[];
      if (req.to === 'all') {
        targets = commanded;
        if (targets.length === 0) return fail('You do not command any agent (no outgoing links).');
      } else {
        const target = byName(req.to);
        if (!target) return fail(`No agent named "${req.to}" in this army. Run \`snugget-army peers\`.`);
        if (!commanded.includes(target)) {
          return fail(
            `You are not linked to @${handleOf(target)}. Only agents you have an outgoing link to can be prompted; ` +
              'use `snugget-army reply` to answer an agent that commands you.'
          );
        }
        targets = [target];
      }
      const ids: string[] = [];
      for (const target of targets) {
        const msgId = ++msgCounter;
        lastInbound.set(target.id, { from: win.id, msgId });
        tasks.set(msgId, {
          id: msgId,
          deskId: desk.id,
          from: win.id,
          to: target.id,
          state: 'queued',
          startedAt: 0,
          sawBusy: false,
          flaggedAttention: false
        });
        deliver(
          desk.id,
          win,
          target,
          `[Snugget army] Task #${msgId} from @${handleOf(win)} (${roleLabel(win.armyRole ?? 'soldier')}):\n` +
            `${text}\n\n` +
            `When you are done, report back with: snugget-army reply "<result>"`
        );
        const queued = (target.promptChain?.length ?? 0) + 1;
        ids.push(`#${msgId} → @${handleOf(target)}${queued > 1 ? ` (queued behind ${queued - 1})` : ''}`);
      }
      return {
        ok: true,
        text: `Sent ${ids.join(', ')}. Replies will arrive as new prompts — end your turn now instead of waiting.`
      };
    }

    case 'reply': {
      const text = req.text?.trim();
      if (!text) return fail('Message is empty.');
      const last = lastInbound.get(win.id);
      let target: WindowNode | undefined;
      if (req.to) {
        target = byName(req.to);
        if (!target) return fail(`No agent named "${req.to}" in this army.`);
      } else if (last) {
        target = members.find((w) => w.id === last.from);
      }
      if (!target) {
        const commanders = group.army.links.filter((l) => l.to === win.id).map((l) => l.from);
        if (commanders.length === 1) target = members.find((w) => w.id === commanders[0]);
      }
      if (!target) return fail('Not sure who to reply to — pass --to <name>. Run `snugget-army peers`.');
      const linked = group.army.links.some(
        (l) => (l.from === win.id && l.to === target!.id) || (l.to === win.id && l.from === target!.id)
      );
      if (!linked) return fail(`You are not linked to @${handleOf(target)}.`);
      for (const task of tasks.values()) {
        if (task.to === win.id && task.from === target.id && task.state !== 'done') task.state = 'done';
      }
      const re = last && last.from === target.id ? ` to task #${last.msgId}` : '';
      if (last && last.from === target.id) lastInbound.delete(win.id);
      lastInbound.set(target.id, { from: win.id, msgId: ++msgCounter });
      deliver(
        desk.id,
        win,
        target,
        `[Snugget army] Reply from @${handleOf(win)} (${roleLabel(win.armyRole ?? 'soldier')})${re}:\n${text}`
      );
      return { ok: true, text: `Reply delivered to @${handleOf(target)}.` };
    }

    default:
      return fail(`Unknown command "${req.op}". Run \`snugget-army help\`.`);
  }
}

// Queued into an agent whose role the user just changed, so the running
// session learns about it (its original briefing is stale otherwise).
export function notifyRoleChange(deskId: string, win: WindowNode, role: ArmyRole) {
  if (!win.terminalId) return;
  useStore
    .getState()
    .addChainPrompt(
      deskId,
      win.id,
      `[Snugget army] The user changed your role to ${roleLabel(role)}. Run \`snugget-army brief\` for your updated instructions, then continue.`
    );
}

// Renaming an agent changes the name its peers and the orchestrator use, so
// everyone it is linked to gets a queued note with the new name and their
// current roster. The window title follows the handle, so the canvas and the
// sidebar show the same name the agents do. Called from the titlebar handle
// and from the sidebar row of an army agent.
export const sanitizeHandle = (raw: string) => raw.trim().replace(/^@/, '').replace(/[^\w.-]+/g, '-');

export function renameArmyAgent(deskId: string, winId: string, raw: string) {
  const s = useStore.getState();
  const desk = s.desks.find((d) => d.id === deskId);
  const win = desk?.windows.find((w) => w.id === winId);
  const group = desk?.groups.find((g) => g.id === win?.groupId);
  if (!desk || !win || !group?.army) return;

  const name = sanitizeHandle(raw);
  const old = handleOf(win);
  if (!name || name === old) return;
  if (membersOf(desk, group).some((w) => w.id !== win.id && handleOf(w) === name)) return;

  s.updateWindow(deskId, win.id, { agentName: name, title: name, titleOverridden: true });

  const fresh = useStore.getState().desks.find((d) => d.id === deskId);
  const updatedGroup = fresh?.groups.find((g) => g.id === group.id) as ArmyMember['group'] | undefined;
  const me = fresh?.windows.find((w) => w.id === win.id);
  if (!fresh || !updatedGroup || !me) return;

  const notify = (target: WindowNode, text: string) => {
    if (target.terminalId) useStore.getState().addChainPrompt(deskId, target.id, text);
  };
  for (const peer of connectedPeers({ desk: fresh, group: updatedGroup, win: me })) {
    notify(
      peer,
      `[Snugget army] The user renamed @${old} to @${name}. Address that agent as @${name} from now on ` +
        `(\`snugget-army send ${name}\` or \`--to ${name}\`). Current names:\n` +
        peersText({ desk: fresh, group: updatedGroup, win: peer })
    );
  }
  notify(me, `[Snugget army] The user renamed you from @${old} to @${name}. Your name in the army is now @${name}.`);
}

// ---------------------------------------------------------------------------
// Creation

function rememberDirs(cwd: string, specs: ArmyMemberSpec[]) {
  const s = useStore.getState();
  const dirs = [...new Set(specs.map((m) => m.cwd?.trim()).filter((d): d is string => !!d))];
  for (const dir of dirs) s.addRecentClaudeDir(dir);
  if (cwd) {
    s.setLastClaudeDir(cwd);
    s.addRecentClaudeDir(cwd);
  }
}

export interface ArmyMemberSpec {
  role: ArmyRole;
  kind: AgentKind;
  command?: string;
  // Overrides the army's default working directory for this one agent.
  cwd?: string;
  // Handle to use instead of the provider's default (custom agents' names).
  handle?: string;
}

// The handle a new member gets: its custom name if it has one, else the default.
const specHandle = (spec: ArmyMemberSpec, fallback: string) =>
  (spec.handle && sanitizeHandle(spec.handle)) || fallback;

const ORCH_W = 960;
const ORCH_H = 660;
const AGENT_W = 820;
const AGENT_H = 540;
const COL_GAP = 260; // room between the orchestrator column and the rest for links
const GAP = 48;

function buildNode(
  spec: ArmyMemberSpec,
  name: string,
  cwd: string,
  rect: { x: number; y: number; w: number; h: number },
  z: number,
  groupId: string
): Omit<WindowNode, 'sidebarOrder'> {
  const isClaude = spec.kind === 'claude';
  const dir = spec.cwd?.trim() || cwd;
  return {
    id: uid(),
    kind: 'terminal',
    url: '',
    title: agentKindLabel(spec.kind),
    favicon: null,
    terminalId: null,
    initialCommand: null,
    cwd: dir || undefined,
    isClaude: isClaude || undefined,
    claudeAccountId: isClaude ? useStore.getState().defaultClaudeAccountId ?? undefined : undefined,
    promptChain: [],
    agentKind: spec.kind,
    armyRole: spec.role,
    agentName: name,
    agentCommand: spec.kind === 'custom' ? spec.command : undefined,
    ...rect,
    z,
    groupId
  };
}

// Orchestrators stack in a column on the left, everyone else fills a grid
// to their right, and each orchestrator starts out linked to every other
// member — the user can rewire from there.
export function createAgentArmy(
  name: string,
  cwd: string,
  specs: ArmyMemberSpec[],
  worldPos?: { x: number; y: number }
) {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk || specs.length === 0) return;

  const leads = specs.filter((m) => m.role === 'orchestrator');
  const rest = specs.filter((m) => m.role !== 'orchestrator');
  const cols = rest.length <= 3 ? 1 : 2;
  const rows = Math.ceil(rest.length / cols);
  const leftH = leads.length * ORCH_H + Math.max(0, leads.length - 1) * GAP;
  const rightH = rows * AGENT_H + Math.max(0, rows - 1) * GAP;
  const totalW =
    (leads.length ? ORCH_W : 0) + (leads.length && rest.length ? COL_GAP : 0) + (rest.length ? cols * AGENT_W + (cols - 1) * GAP : 0);
  const totalH = Math.max(leftH, rightH);
  const center = worldPos ?? canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const originX = Math.round(center.x - totalW / 2);
  const originY = Math.round(center.y - totalH / 2);

  const groupId = uid();
  const baseZ = Math.max(0, ...desk.windows.map((w) => w.z)) + 1;
  const names: string[] = [];
  const nodes: Omit<WindowNode, 'sidebarOrder'>[] = [];

  leads.forEach((spec, i) => {
    const handle = nextAgentName(names, specHandle(spec, 'lead'));
    names.push(handle);
    nodes.push(
      buildNode(
        spec,
        handle,
        cwd,
        { x: originX, y: originY + (totalH - leftH) / 2 + i * (ORCH_H + GAP), w: ORCH_W, h: ORCH_H },
        baseZ + nodes.length,
        groupId
      )
    );
  });
  const restX = originX + (leads.length ? ORCH_W + COL_GAP : 0);
  rest.forEach((spec, i) => {
    const handle = nextAgentName(names, specHandle(spec, spec.kind === 'custom' ? 'agent' : spec.kind));
    names.push(handle);
    const col = i % cols;
    const row = Math.floor(i / cols);
    nodes.push(
      buildNode(
        spec,
        handle,
        cwd,
        {
          x: restX + col * (AGENT_W + GAP),
          y: originY + (totalH - rightH) / 2 + row * (AGENT_H + GAP),
          w: AGENT_W,
          h: AGENT_H
        },
        baseZ + nodes.length,
        groupId
      )
    );
  });

  const leadIds = nodes.filter((n) => n.armyRole === 'orchestrator').map((n) => n.id);
  const otherIds = nodes.filter((n) => n.armyRole !== 'orchestrator').map((n) => n.id);
  const links: ArmyLink[] = leadIds.flatMap((from) => otherIds.map((to) => ({ id: uid(), from, to })));

  rememberDirs(cwd, specs);
  const armyCount = desk.groups.filter((g) => g.army).length;
  s.addWindowGroup(desk.id, groupId, name.trim() || `Army ${armyCount + 1}`, nodes, { links });
  setTimeout(() => canvasController.current?.zoomToFit(), 50);
}

// Adds agents to an existing army, placed in a column to the right of its
// current bounding box; new orchestrators get linked to every non-lead
// member, new non-leads get linked from every existing orchestrator.
export function addAgentsToArmy(groupId: string, cwd: string, specs: ArmyMemberSpec[]) {
  const s = useStore.getState();
  const desk = s.desks.find((d) => d.groups.some((g) => g.id === groupId));
  const group = desk?.groups.find((g) => g.id === groupId);
  if (!desk || !group?.army || specs.length === 0) return;

  const existing = membersOf(desk, group);
  const names = existing.map(handleOf);
  const right = existing.length ? Math.max(...existing.map((w) => w.x + w.w)) : 0;
  const top = existing.length ? Math.min(...existing.map((w) => w.y)) : 0;
  const baseZ = Math.max(0, ...desk.windows.map((w) => w.z)) + 1;
  const x = right + COL_GAP;

  let y = top;
  const nodes = specs.map((spec, i) => {
    const handle = nextAgentName(
      names,
      specHandle(spec, spec.role === 'orchestrator' ? 'lead' : spec.kind === 'custom' ? 'agent' : spec.kind)
    );
    names.push(handle);
    const w = spec.role === 'orchestrator' ? ORCH_W : AGENT_W;
    const h = spec.role === 'orchestrator' ? ORCH_H : AGENT_H;
    const node = buildNode(spec, handle, cwd, { x, y, w, h }, baseZ + i, groupId);
    y += h + GAP;
    return node;
  });

  const all = [...existing, ...nodes];
  const links: ArmyLink[] = [];
  for (const n of nodes) {
    if (n.armyRole === 'orchestrator') {
      for (const w of all) if (w.armyRole !== 'orchestrator' && w.id !== n.id) links.push({ id: uid(), from: n.id, to: w.id });
    } else {
      for (const w of all) if (w.armyRole === 'orchestrator' && w.id !== n.id) links.push({ id: uid(), from: w.id, to: n.id });
    }
  }

  rememberDirs(cwd, specs);
  s.addWindowsToGroup(desk.id, groupId, nodes, links);
}

// Captures an army as a reusable layout: names, roles, providers, folders,
// positions (relative to its top-left corner) and links.
export function saveArmyLayout(groupId: string, name: string): boolean {
  const desk = useStore.getState().desks.find((d) => d.groups.some((g) => g.id === groupId));
  const group = desk?.groups.find((g) => g.id === groupId);
  if (!desk || !group?.army) return false;
  const members = membersOf(desk, group);
  if (members.length === 0) return false;

  const left = Math.min(...members.map((w) => w.x));
  const top = Math.min(...members.map((w) => w.y));
  const index = new Map(members.map((w, i) => [w.id, i]));
  const layout: ArmyLayout = {
    id: uid(),
    name: name.trim() || group.name,
    members: members.map((w) => ({
      handle: handleOf(w),
      role: w.armyRole ?? 'soldier',
      kind: w.agentKind!,
      command: w.agentCommand,
      cwd: w.cwd,
      x: w.x - left,
      y: w.y - top,
      w: w.w,
      h: w.h
    })),
    links: group.army.links.flatMap((l) =>
      index.has(l.from) && index.has(l.to) ? [{ from: index.get(l.from)!, to: index.get(l.to)! }] : []
    )
  };
  useStore.getState().addArmyLayout(layout);
  return true;
}

// Creates a new army from a saved layout, centred on worldPos (or the screen).
export function applyArmyLayout(layout: ArmyLayout, worldPos?: { x: number; y: number }) {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk || layout.members.length === 0) return;

  const width = Math.max(...layout.members.map((m) => m.x + m.w));
  const height = Math.max(...layout.members.map((m) => m.y + m.h));
  const center = worldPos ?? canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const originX = Math.round(center.x - width / 2);
  const originY = Math.round(center.y - height / 2);

  const groupId = uid();
  const baseZ = Math.max(0, ...desk.windows.map((w) => w.z)) + 1;
  const specs: ArmyMemberSpec[] = layout.members.map((m) => ({
    role: m.role,
    kind: m.kind,
    command: m.command,
    cwd: m.cwd,
    handle: m.handle
  }));
  const nodes = layout.members.map((m, i) =>
    buildNode(specs[i], m.handle, '', { x: originX + m.x, y: originY + m.y, w: m.w, h: m.h }, baseZ + i, groupId)
  );
  const links: ArmyLink[] = layout.links.map((l) => ({ id: uid(), from: nodes[l.from].id, to: nodes[l.to].id }));

  rememberDirs('', specs);
  const armyCount = desk.groups.filter((g) => g.army).length;
  s.addWindowGroup(desk.id, groupId, layout.name || `Army ${armyCount + 1}`, nodes, { links });
  setTimeout(() => canvasController.current?.zoomToFit(), 50);
}

// Opens a saved custom agent as an army member, so it gets the same ports and
// links as the rest of the army. groupId is an existing army to join (linked
// the same way the army picker links new members), or null for a new army.
export function spawnCustomAgent(agent: CustomAgent, groupId: string | null, worldPos?: { x: number; y: number }) {
  const spec: ArmyMemberSpec = {
    role: agent.role,
    kind: agent.kind,
    command: agent.kind === 'custom' ? agent.command : undefined,
    cwd: agent.cwd,
    handle: agent.name
  };
  if (groupId) addAgentsToArmy(groupId, agent.cwd, [spec]);
  else createAgentArmy(agent.name, agent.cwd, [spec], worldPos);
}

export function armyCwd(groupId: string): string {
  const desk = useStore.getState().desks.find((d) => d.groups.some((g) => g.id === groupId));
  return desk?.windows.find((w) => w.groupId === groupId && w.agentKind && w.cwd)?.cwd ?? '';
}

// Closing an army's orchestrator closes the whole army with it — soldiers
// can't be commanded without it, so a lone soldier left behind would just be
// a dead window. Called after the user has confirmed (see
// closeArmyWindow below, the single entry point both the canvas window's ×
// and the sidebar's "Close screen" go through). Also closes any devtools
// window inspecting a member, same cleanup a single window's own close()
// already does.
function removeAgentArmy(deskId: string, groupId: string) {
  const s = useStore.getState();
  const desk = s.desks.find((d) => d.id === deskId);
  const group = desk?.groups.find((g) => g.id === groupId);
  if (!desk || !group?.army) return;

  const memberIds = new Set(desk.windows.filter((w) => w.groupId === groupId).map((w) => w.id));
  desk.windows
    .filter((w) => w.kind === 'devtools' && w.devtoolsTargetId && memberIds.has(w.devtoolsTargetId))
    .forEach((w) => s.removeWindow(deskId, w.id));
  memberIds.forEach((id) => s.removeWindow(deskId, id));
  s.removeGroup(deskId, groupId);
}

// Shared close path for any "close this window" affordance (canvas titlebar
// ×, sidebar row ×, …): closing a plain window just closes it, but closing
// an army's orchestrator takes the whole army with it, so this asks first —
// it can mean closing several live, costly agent sessions in one click, not
// just the window under the cursor. Returns true if the window was (or, for
// a cancelled army close, deliberately was not) handled here, so the caller
// knows whether to still fall back to its own plain-window removal.
export function closeArmyWindow(deskId: string, win: WindowNode, group: Group | undefined): boolean {
  if (win.armyRole !== 'orchestrator' || !group?.army) return false;
  const desk = useStore.getState().desks.find((d) => d.id === deskId);
  const memberCount = desk?.windows.filter((w) => w.groupId === group.id).length ?? 1;
  const soldierCount = Math.max(0, memberCount - 1);
  const confirmed = window.confirm(
    `Close "${group.name}"? This will close the orchestrator and its ${soldierCount} soldier${soldierCount === 1 ? '' : 's'} (${memberCount} window${memberCount === 1 ? '' : 's'} total).`
  );
  if (confirmed) removeAgentArmy(deskId, group.id);
  return true;
}
