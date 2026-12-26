import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { endpoints } from '../api/endpoints';
import type { MissingLoot, MissingLootState } from '../api/types';
import MissingLootSection from './MissingLootSection';
import { ToastProvider } from './Toast';

vi.mock('../api/endpoints', () => ({ endpoints: { remindAboutLoot: vi.fn(), admin: { excuseLoot: vi.fn(), takeBossRole: vi.fn(), giveBossRoleBack: vi.fn() } } }));

const player = { status: 'WAITING' as const, dm_failed: false, reminded: false, message_url: null };
const anna = { ...player, discord_user_id: '1', name: 'Anna' };
const report = (id: string, open: boolean, players: MissingLoot['loot']['players'], over: Partial<MissingLoot> = {}): MissingLoot => ({
  id,
  boss: 'Dracola',
  server_name: 'Monza',
  reported_by: { characters: ['Burk'], discord_name: null },
  has_role: true,
  loot: { guild_id: 'g1', open, asked_at: '2026-12-24T12:00:00Z', expires_at: '2026-12-26T12:00:00Z', players },
  ...over,
});
const taken = { guild_id: 'g1', server_name: 'Monza', discord_user_id: '1', name: 'Anna', taken_at: '2026-12-26T13:00:00Z', owed: ['Dracola'] };
const EMPTY: MissingLootState = { reports: [], taken_roles: [], players: [] };

function show(state: Partial<MissingLootState>) {
  const onChange = vi.fn();
  render(
    <ToastProvider>
      <MissingLootSection state={{ ...EMPTY, ...state }} onChange={onChange} />
    </ToastProvider>,
  );
  return onChange;
}

describe('MissingLootSection', () => {
  beforeEach(() => vi.resetAllMocks());

  it('names who is late, how often, and offers a reminder while it is open', () => {
    show({
      reports: [
        report('a', true, [anna, { ...player, discord_user_id: '2', name: 'Bob', status: 'SENT' }, { ...player, discord_user_id: '3', name: null, reminded: true }, { ...player, discord_user_id: '4', name: 'Carl', status: 'NO_LOOT' }]),
      ],
      players: [{ discord_user_id: '1', name: 'Anna', bosses: 5, sent: 3, missed: 2 }],
    });

    const list = screen.getByRole('list', { name: 'Missing loot screenshots' });
    expect(within(list).getAllByRole('listitem').slice(1).map((li) => li.textContent)).toEqual(['Anna · missed 2 of 5 in 30 daysExcuse', 'unknown player (3) (reminded)Excuse']);
    expect(list).toHaveTextContent('1/3 sent');
    expect(within(list).getByRole('button', { name: 'Remind (1)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Take the boss role/ })).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: 'Anna 5 3 2' })).toBeInTheDocument();
  });

  it('takes the role once it is closed, after asking', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    const next = { ...EMPTY, taken_roles: [taken] };
    vi.mocked(endpoints.admin.takeBossRole).mockRejectedValueOnce(new Error('Discord refused.')).mockResolvedValueOnce(next);
    const onChange = show({ reports: [report('a', false, [anna])] });
    const button = screen.getByRole('button', { name: 'Take the boss role of Anna' });

    await user.click(button);
    expect(endpoints.admin.takeBossRole).not.toHaveBeenCalled();
    await user.click(button);
    expect(await screen.findByText('Discord refused.')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    await user.click(button);
    expect(endpoints.admin.takeBossRole).toHaveBeenLastCalledWith('a', '1');
    expect(onChange).toHaveBeenCalledWith(next);
    confirm.mockRestore();
  });

  it('excuses players and gives roles back', async () => {
    const user = userEvent.setup();
    vi.mocked(endpoints.admin.excuseLoot).mockResolvedValue(EMPTY);
    vi.mocked(endpoints.admin.giveBossRoleBack).mockResolvedValue(EMPTY);
    show({ reports: [report('a', false, [anna])], taken_roles: [taken] });

    expect(screen.getByText('Role taken')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Take the boss role/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Excuse Anna' }));
    expect(endpoints.admin.excuseLoot).toHaveBeenCalledWith('a', '1');
    await user.click(screen.getByRole('button', { name: 'Give the boss role back to Anna' }));
    expect(endpoints.admin.giveBossRoleBack).toHaveBeenCalledWith('g1', 'Monza', '1');
  });

  it('says what is missing to take a role, and when nobody is late', () => {
    show({ reports: [report('a', false, [anna], { has_role: false })] });
    expect(screen.getByText(/Choose the boss role of Monza/)).toBeInTheDocument();
    show({});
    expect(screen.getByText('Nobody is late with a screenshot.')).toBeInTheDocument();
  });
});
