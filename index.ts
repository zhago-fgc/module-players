import type { ModuleContext } from '@zhago/types';

interface Player {
  name: string;
  aliases: string[];
  team: string;
  country: string;
  startggId: number | null;
  source: 'manual' | 'startgg';
}

interface HistoryParticipant {
  player: string;
  team: string;
  country: string;
  characters: string[];
}

interface HistorySide {
  id: string;
  score: number;
  participants: HistoryParticipant[];
  won: boolean;
}

interface HistoryRecord {
  id: string;
  timestamp: number;
  game: string;
  round: string;
  sides: [HistorySide, HistorySide];
}

interface PlayerProfile extends Player {
  id: string;
  wins: number;
  losses: number;
  games: string[];
  // game -> character -> times played. Grouped by game because characters
  // aren't comparable across games — a flat count would mix SF6's Ryu with
  // 2XKO's Ahri into one meaningless ranking.
  characterUsage: Record<string, Record<string, number>>;
}

// Matched by name/alias against match-history's free-text participant.player
// field — history isn't linked to a roster id, it only has whatever the TO
// typed into match's cockpit at the time. A typo or an unlisted alias just
// won't match; that's a data-entry gap, not a bug to solve here.
function isSamePlayer(participant: HistoryParticipant, player: Player): boolean {
  const name = participant.player?.trim().toLowerCase();
  if (!name) return false;
  return (
    name === player.name.trim().toLowerCase() ||
    player.aliases.some((a) => a.trim().toLowerCase() === name)
  );
}

function computeProfile(id: string, player: Player, history: HistoryRecord[]): PlayerProfile {
  let wins = 0;
  let losses = 0;
  const games = new Set<string>();
  const characterUsage: Record<string, Record<string, number>> = {};

  for (const record of history) {
    for (const side of record.sides) {
      const participant = side.participants.find((p) => isSamePlayer(p, player));
      if (!participant) continue;

      const game = record.game || 'unknown';
      games.add(game);
      if (side.won) wins++;
      else losses++;

      characterUsage[game] ??= {};
      for (const character of participant.characters) {
        characterUsage[game][character] = (characterUsage[game][character] ?? 0) + 1;
      }
    }
  }

  return { id, ...player, wins, losses, games: [...games], characterUsage };
}

function normalize(payload: Partial<Player>): Player {
  return {
    name: payload.name ?? '',
    aliases: payload.aliases ?? [],
    team: payload.team ?? '',
    country: payload.country ?? '',
    startggId: payload.startggId ?? null,
    source: payload.source ?? 'manual',
  };
}

export default function init(ctx: ModuleContext) {
  // Profiles are recomputed from match-history every time, never stored as
  // running counters — the same "recompute from source of truth" call made
  // for match-history itself. The bus only lets a module push via 'update'
  // broadcasts (there's no request/reply bridge from a browser to a module),
  // so "recompute on read" becomes "recompute eagerly whenever the roster or
  // match-history changes, then broadcast" — same correctness guarantee,
  // just event-triggered instead of render-triggered.
  async function broadcast() {
    const roster = ctx.storage.query('roster', { limit: 1000 }) as (Player & { id: string })[];
    const history = (await ctx.request('match-history', 'list', { limit: 1000 })) as HistoryRecord[];
    const profiles = roster.map((p) => computeProfile(p.id, p, history));
    ctx.emit('players', 'update', profiles);
  }

  ctx.on('players', 'get-current', async ({ replyTopic }: { replyTopic: string }) => {
    const roster = ctx.storage.query('roster', { limit: 1000 }) as (Player & { id: string })[];
    const history = (await ctx.request('match-history', 'list', { limit: 1000 })) as HistoryRecord[];
    ctx.emit(
      'reply',
      replyTopic,
      roster.map((p) => computeProfile(p.id, p, history)),
    );
  });

  ctx.on('players', 'create', (payload: Partial<Player>) => {
    if (!payload.name) return ctx.log.warn('players create missing name');
    ctx.storage.insert('roster', normalize(payload));
    broadcast();
  });

  ctx.on('players', 'edit', (payload: Partial<Player> & { id: string }) => {
    if (!payload.id || !payload.name) return ctx.log.warn('players edit missing id/name');
    ctx.storage.insert('roster', normalize(payload), payload.id);
    broadcast();
  });

  ctx.on('players', 'delete', ({ id }: { id: string }) => {
    ctx.storage.remove('roster', id);
    broadcast();
  });

  // A player's own record didn't change, but a new match might now count
  // toward their profile — recompute whenever match-history logs one.
  ctx.on('match-history', 'recorded', () => broadcast());

  ctx.log.info('ready');
}
