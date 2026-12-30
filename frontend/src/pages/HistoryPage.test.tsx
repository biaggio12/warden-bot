import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { endpoints } from '../api/endpoints';
import type { HistoryEntry } from '../api/types';
import HistoryPage from './HistoryPage';

vi.mock('../api/endpoints', () => ({ endpoints: { history: vi.fn(), worlds: vi.fn(), monsters: vi.fn(), reporters: vi.fn(), bossHistory: vi.fn(), bosses: vi.fn(), bossReporters: vi.fn(), remindAboutLoot: vi.fn() } }));
const mocked = vi.mocked(endpoints);

const entry = (id: string, overrides: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id,
  monster: { id: 7, name: 'Hydra' },
  server_name: 'Monza',
  city: 'Thais',
  location_description: 'Hydra cave',
  reported_by: { characters: ['Sir Tester'], discord_name: 'lukasz' },
  status: 'KILLED',
  responded: 3,
  created_at: '2026-11-03T09:00:00Z',
  expires_at: '2026-11-03T09:08:00Z',
  ...overrides,
});

describe('HistoryPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocked.worlds.mockResolvedValue(['Antica', 'Monza']);
    mocked.monsters.mockResolvedValue([]);
    mocked.reporters.mockResolvedValue([{ id: 4, name: 'lukasz' }, { id: 9, name: 'Rival' }]);
  });

  it('lists past reports and loads older ones', async () => {
    const user = userEvent.setup();
    mocked.history
      .mockResolvedValueOnce({ warden_spawns: [entry('a')], next_before: 'a' })
      .mockResolvedValueOnce({ warden_spawns: [entry('b', { monster: { id: 8, name: 'Dragon' }, status: 'EXPIRED', responded: 0, reported_by: { characters: [], discord_name: null } })], next_before: null });
    render(<HistoryPage />);

    expect(await screen.findByText('Hydra')).toBeInTheDocument();
    expect(screen.getByText('Sir Tester (lukasz)')).toBeInTheDocument();
    expect(screen.getByText(/3 players went/)).toBeInTheDocument();
    expect(screen.getByText('Killed')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show older' }));

    expect(await screen.findByText('Dragon')).toBeInTheDocument();
    expect(screen.getByText('a deleted account')).toBeInTheDocument();
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(mocked.history).toHaveBeenLastCalledWith({ serverName: undefined, monsterId: undefined, reporterId: undefined, before: 'a' });
    expect(screen.queryByRole('button', { name: 'Show older' })).not.toBeInTheDocument();
  });

  it('filters by world', async () => {
    const user = userEvent.setup();
    mocked.history.mockResolvedValue({ warden_spawns: [], next_before: null });
    render(<HistoryPage />);
    await screen.findByText('No reports yet.');

    await user.selectOptions(await screen.findByRole('combobox', { name: 'World' }), 'Antica');

    expect(await screen.findByText('No reports on Antica yet.')).toBeInTheDocument();
    expect(mocked.history).toHaveBeenLastCalledWith({ serverName: 'Antica', monsterId: undefined, reporterId: undefined, before: undefined });
  });

  it('filters by reporter and dates, both days included', async () => {
    const user = userEvent.setup();
    mocked.history.mockResolvedValue({ warden_spawns: [], next_before: null });
    render(<HistoryPage />);
    await screen.findByText('No reports yet.');

    const reporter = screen.getByRole('combobox', { name: 'Reported by' });
    await screen.findByRole('option', { name: 'Rival' });
    await user.selectOptions(reporter, 'Rival');
    expect(await screen.findByText('No reports by Rival yet.')).toBeInTheDocument();
    expect(mocked.history).toHaveBeenLastCalledWith({ serverName: undefined, monsterId: undefined, reporterId: 9, before: undefined });

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-03' } });
    expect(await screen.findByText('No reports by Rival in these dates.')).toBeInTheDocument();
    expect(mocked.history).toHaveBeenLastCalledWith({
      serverName: undefined,
      monsterId: undefined,
      reporterId: 9,
      from: new Date(2026, 10, 1).toISOString(),
      until: new Date(2026, 10, 4).toISOString(),
      before: undefined,
    });

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-05' } });
    expect(await screen.findByText('Pick a start date on or before the end date.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('No reports yet.')).toBeInTheDocument();
    expect(mocked.history).toHaveBeenLastCalledWith({ serverName: undefined, monsterId: undefined, reporterId: undefined, before: undefined });
  });

  it('lists Nemesis bosses on their own', async () => {
    const user = userEvent.setup();
    mocked.bosses.mockResolvedValue([{ id: 24, name: 'Dracola', spots: [], image_url: null }]);
    mocked.bossReporters.mockResolvedValue([]);
    mocked.bossHistory.mockResolvedValue({ warden_spawns: [entry('a', {
      monster: { id: 25, name: 'Tyrn' }, city: null, responded: 0,
      on_site: [{ characters: ['Burk'], discord_name: 'lukasz' }, { characters: [], discord_name: null }], on_my_way: [],
    })], next_before: null });
    render(<HistoryPage kind="boss" />);

    expect(await screen.findByText('Tyrn')).toBeInTheDocument();
    // Who was there is folded until asked for.
    expect(screen.getByText('Burk (lukasz)')).not.toBeVisible();
    await user.click(screen.getByText('On site (2)'));
    expect(screen.getByText('Burk (lukasz)')).toBeVisible();
    expect(screen.getByText('unknown player')).toBeVisible();
    expect(screen.queryByText(/On my way/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Nemesis history' })).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Start typing, e.g. Dracola…'), 'Drac');
    await user.click(await screen.findByRole('option', { name: 'Dracola' }));

    expect(mocked.bossHistory).toHaveBeenLastCalledWith({ serverName: undefined, monsterId: 24, reporterId: undefined, before: undefined });
    expect(mocked.history).not.toHaveBeenCalled();
    expect(mocked.monsters).not.toHaveBeenCalled();
  });

  it('shows the reporter whose loot screenshots are missing', async () => {
    mocked.bosses.mockResolvedValue([]);
    mocked.bossReporters.mockResolvedValue([]);
    const player = { status: 'WAITING' as const, dm_failed: false, reminded: false, message_url: null };
    mocked.bossHistory.mockResolvedValue({
      warden_spawns: [
        entry('a', {
          loot: {
            is_yours: false,
            open: true,
            expires_at: '2026-11-05T09:00:00Z',
            players: [
              { ...player, discord_user_id: '1', name: 'Anna', dm_failed: true },
              { ...player, discord_user_id: '2', name: 'Bob', status: 'SENT', message_url: 'https://discord.com/channels/1/2/3' },
              { ...player, discord_user_id: '3', name: null },
              { ...player, discord_user_id: '4', name: 'Carl', status: 'NO_LOOT' },
            ],
          },
        }),
        entry('b'),
      ],
      next_before: null,
    });
    render(<HistoryPage kind="boss" />);

    expect(await screen.findByText(/Loot screenshots \(1\/3\)/)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Missing screenshots', hidden: true })).toHaveTextContent('Anna (reminder DM not delivered)unknown player');
    expect(screen.getByText('Bob').closest('a')).toHaveAttribute('href', 'https://discord.com/channels/1/2/3');
    expect(screen.getByRole('list', { name: 'No screenshot needed', hidden: true })).toHaveTextContent('Carl (no loot)');
    expect(screen.getByRole('button', { name: 'Remind (2)' })).toBeInTheDocument(); // an admin, on another player's report
  });

  it('lets the reporter remind those not reminded yet', async () => {
    const user = userEvent.setup();
    mocked.bosses.mockResolvedValue([]);
    mocked.bossReporters.mockResolvedValue([]);
    const player = { status: 'WAITING' as const, dm_failed: false, reminded: false, message_url: null };
    const loot = { is_yours: true, open: true, expires_at: '2026-11-05T09:00:00Z' };
    mocked.bossHistory.mockResolvedValue({
      warden_spawns: [
        entry('a', { loot: { ...loot, players: [{ ...player, discord_user_id: '1', name: 'Anna' }, { ...player, discord_user_id: '2', name: 'Bob', reminded: true }] } }),
        entry('b', { loot: { ...loot, players: [{ ...player, discord_user_id: '2', name: 'Bob', reminded: true }] } }),
        entry('c', { loot: { ...loot, open: false, players: [{ ...player, discord_user_id: '1', name: 'Anna' }] } }),
      ],
      next_before: null,
    });
    render(<HistoryPage kind="boss" />);
    // Next to the status, without unfolding the list.
    expect(await screen.findAllByRole('button', { name: /Remind/ })).toHaveLength(1);
    mocked.remindAboutLoot.mockRejectedValueOnce(new Error('No connection')).mockResolvedValueOnce({ players: 1 });
    await user.click(screen.getByRole('button', { name: 'Remind (1)' }));
    expect(await screen.findByText('No connection')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remind (1)' }));
    expect(await screen.findByText('The bot is messaging them on Discord.')).toBeInTheDocument();
    expect(mocked.remindAboutLoot).toHaveBeenLastCalledWith('a');
  });

  it('tells a player without the role why there is no boss history', async () => {
    mocked.bosses.mockResolvedValue([]);
    mocked.worlds.mockResolvedValue([]);
    mocked.bossHistory.mockRejectedValue(new ApiError(403, { code: 'boss_role_required' }));
    mocked.bossReporters.mockRejectedValue(new ApiError(403, { code: 'boss_role_required' }));
    render(<HistoryPage kind="boss" />);

    expect(await screen.findByText('You need a Nemesis role to see this')).toBeInTheDocument();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
  });
});
