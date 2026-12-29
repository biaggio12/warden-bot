import { useState } from 'react';
import { endpoints } from '../api/endpoints';
import type { LootList } from '../api/types';

/** For the boss's reporter and admins: [Remind], while anyone is left to remind. The bot sends the reminders a moment later, so the list itself changes only when loaded again. */
export default function RemindLoot({ spawnId, loot }: { spawnId: string; loot: LootList }) {
  const count = loot.players.filter((p) => p.status === 'WAITING' && !p.reminded).length;
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function remind() {
    setState('busy');
    setError(null);
    try {
      await endpoints.remindAboutLoot(spawnId);
      setState('done');
    } catch (err) {
      setError((err as Error).message);
      setState('idle');
    }
  }

  if (!loot.open || count === 0) return null;
  return (
    <div className="text-right" aria-live="polite">
      {state === 'done' ? (
        <p className="text-muted">The bot is messaging them on Discord.</p>
      ) : (
        <button type="button" className="btn" disabled={state === 'busy'} title="The bot messages everyone whose loot screenshot is missing, each once" onClick={() => void remind()}>
          Remind ({count})
        </button>
      )}
      {error && <p className="text-hp">{error}</p>}
    </div>
  );
}
