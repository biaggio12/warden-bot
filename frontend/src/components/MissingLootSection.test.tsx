import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MissingLoot } from '../api/types';
import MissingLootSection from './MissingLootSection';

vi.mock('../api/endpoints', () => ({ endpoints: { remindAboutLoot: vi.fn() } }));

const player = { status: 'WAITING' as const, dm_failed: false, reminded: false, message_url: null };
const report = (id: string, open: boolean, players: MissingLoot['loot']['players']): MissingLoot => ({
  id,
  boss: 'Dracola',
  server_name: 'Monza',
  reported_by: { characters: ['Burk'], discord_name: null },
  loot: { open, asked_at: '2026-12-24T12:00:00Z', expires_at: '2026-12-26T12:00:00Z', players },
});

describe('MissingLootSection', () => {
  it('names who is late, and offers a reminder while it is open', () => {
    const anna = { ...player, discord_user_id: '1', name: 'Anna' };
    render(
      <MissingLootSection
        reports={[
          report('a', true, [anna, { ...player, discord_user_id: '2', name: 'Bob', status: 'SENT' }, { ...player, discord_user_id: '3', name: null, reminded: true }]),
          report('b', false, [anna]),
        ]}
      />,
    );

    const [open, closed] = within(screen.getByRole('list', { name: 'Missing loot screenshots' })).getAllByRole('listitem');
    expect(open).toHaveTextContent('Missing: Anna, unknown player (3) (reminded)');
    expect(open).not.toHaveTextContent('Bob');
    expect(open).toHaveTextContent('1/3 sent');
    expect(within(open!).getByRole('button', { name: 'Remind (1)' })).toBeInTheDocument();
    expect(closed).toHaveTextContent('Closed');
    expect(within(closed!).queryByRole('button')).not.toBeInTheDocument();
  });

  it('says so when nobody is late', () => {
    render(<MissingLootSection reports={[]} />);
    expect(screen.getByText('Nobody is late with a screenshot.')).toBeInTheDocument();
  });
});
