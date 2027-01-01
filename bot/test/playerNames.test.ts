import { describe, expect, it, vi } from 'vitest';
import { PlayerNames } from '../src/playerNames.js';

const discord = (names: Record<string, string>) => ({ users: { fetch: vi.fn(async (id: string) => (names[id] ? { displayName: names[id] } : Promise.reject(new Error('Unknown User')))) } }) as never;

describe('PlayerNames', () => {
  it('takes the name from the website, else the one on Discord, and remembers both', async () => {
    const getPlayerNames = vi.fn(async () => ({ '1': 'Site' }));
    const names = new PlayerNames({ getPlayerNames }, discord({ '1': 'Nick', '2': 'Guest' }));

    expect(await names.of(['1', '2', '3'])).toEqual({ '1': 'Site', '2': 'Guest' });
    expect(await names.of(['1', '2'])).toEqual({ '1': 'Site', '2': 'Guest' });
    expect(getPlayerNames).toHaveBeenCalledTimes(1);
  });

  it('uses Discord while the website does not answer, and asks it again next time', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const getPlayerNames = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue({ '1': 'Site' });
    const names = new PlayerNames({ getPlayerNames }, discord({ '1': 'Nick' }));

    expect(await names.of(['1'])).toEqual({ '1': 'Nick' });
    expect(await names.of(['1'])).toEqual({ '1': 'Site' });
  });

  it('names a reporter and a killer only when the event does not', async () => {
    const names = new PlayerNames({ getPlayerNames: async () => ({}) }, discord({ '1': 'Nick' }));

    expect(await names.nameReporter({ reported_by_discord_user_id: '1', reported_by_name: null })).toMatchObject({ reported_by_name: 'Nick' });
    expect(await names.nameReporter({ reported_by_discord_user_id: '1', reported_by_name: 'Site' })).toMatchObject({ reported_by_name: 'Site' });
    expect(await names.nameKiller({ killed_by_discord_user_id: '1', killed_by_name: null })).toMatchObject({ killed_by_name: 'Nick' });
    expect(await names.nameKiller({ killed_by_discord_user_id: null, killed_by_name: null })).toMatchObject({ killed_by_name: null });
  });
});
