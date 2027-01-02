import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { endpoints } from '../api/endpoints';
import type { Stats } from '../api/types';
import StatsPage from './StatsPage';

vi.mock('../api/endpoints', () => ({ endpoints: { stats: vi.fn(), myReports: vi.fn() } }));

const stats: Stats = {
  period: '30d',
  totals: { reports: 12, reporters: 3, monsters: 5, active_now: 2 },
  reports_per_day: [
    { date: '2026-10-28', count: 4 },
    { date: '2026-10-29', count: 8 },
  ],
  top_monsters: [{ label: 'Dragon', count: 6 }],
  rarest_monsters: { rows: [{ label: 'Hydra', count: 1, unclaimed: true }, { label: 'Yeti', count: 2, unclaimed: false }], never_reported: ['Behemoth', 'Dragon Lord'] },
  top_cities: [{ label: 'Venore', count: 5 }],
  leaderboard: [
    { rank: 1, player: 'Rival', reports: 7, is_you: false },
    { rank: 2, player: 'de…', reports: 4, is_you: true },
  ],
  points_leaderboard: [
    { rank: 1, player: 'de…', points: 3, is_you: true },
    { rank: 2, player: 'Rival', points: 1, is_you: false },
  ],
  bestiary_leaderboard: [
    { rank: 1, character: 'Old Druid', server_name: 'Secura', killed: 412, total: 833, is_you: false },
    { rank: 2, character: 'Demo Knight', server_name: 'Monza', killed: 83, total: 833, is_you: true },
  ],
  you: { reports: 4, rank: 2, reporters: 3, reports_all_time: 9, points: 3, points_rank: 1, characters: [{ name: 'Demo Knight', server_name: 'Monza', killed: 83, total: 833 }] },
};

describe('StatsPage', () => {
  beforeEach(() => {
    vi.mocked(endpoints.myReports).mockResolvedValue({
      period: '30d',
      points: 10,
      outcomes: { counted: 1, waiting: 0, unconfirmed: 1, duplicate: 0 },
      total: 2,
      reports: [
        { id: 'a', monster: 'Hard Warden', image_url: null, server_name: 'Monza', city: null, location: 'Cave', created_at: '2026-11-19T10:00:00Z', outcome: 'counted', points: 10 },
        { id: 'b', monster: 'Easy Warden', image_url: null, server_name: 'Monza', city: null, location: 'Hill', created_at: '2026-11-19T09:00:00Z', outcome: 'unconfirmed', points: 0 },
      ],
    });
    localStorage.clear();
    vi.mocked(endpoints.stats).mockResolvedValue(stats);
  });

  it('shows totals, the leaderboard with your row and your progress', async () => {
    render(<StatsPage />);

    expect(await screen.findByText('#2')).toBeInTheDocument();
    expect(screen.getByText('of 3')).toBeInTheDocument();
    const board = screen.getByRole('heading', { name: /Top reporters/ }).parentElement!;
    expect(within(board).getByText('Rival')).toBeInTheDocument();
    expect(within(board).getByText('you')).toBeInTheDocument();
    expect(screen.getByText('83/833, 10%')).toBeInTheDocument();
    expect(screen.getByRole('table')).toHaveTextContent('29 Oct8');
  });

  it('ranks characters by bestiary progress', async () => {
    render(<StatsPage />);

    const board = (await screen.findByRole('heading', { name: 'Bestiary leaders' })).closest('section')!;
    const rows = within(board).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Old Druid (Secura)412/833');
    expect(rows[1]).toHaveTextContent('you');
  });

  it('lists the rarest monsters and tags those nobody has', async () => {
    render(<StatsPage />);

    const rarest = (await screen.findByRole('heading', { name: 'Rarest monsters' })).closest('section')!;
    expect(rarest).toHaveTextContent('Fewest reports, all time.');
    const rows = within(rarest).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Hydranobody has it1');
    expect(rows[1]).toHaveTextContent('Yeti2');
    expect(screen.queryByText('Top cities')).not.toBeInTheDocument();
  });

  it('lists and filters the monsters nobody ever reported', async () => {
    const user = userEvent.setup();
    render(<StatsPage />);

    await user.click(await screen.findByText('2 monsters never reported'));
    const list = screen.getByRole('list', { name: 'Monsters never reported' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);

    const search = screen.getByRole('searchbox', { name: 'Search monsters never reported' });
    await user.type(search, 'lord');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Dragon Lord']);

    await user.type(search, 'x');
    expect(screen.getByText(/^No match/)).toBeInTheDocument();
  });

  it('ranks players by points for confirmed reports', async () => {
    render(<StatsPage />);

    const board = (await screen.findByRole('heading', { name: 'Points' })).closest('section')!;
    expect(within(board).getByText(/You: 3 points \(#1\)/)).toBeInTheDocument();
    const rows = within(board).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('de…you3');
    expect(rows[1]).toHaveTextContent('Rival1');
  });

  it('reloads for another period and remembers it', async () => {
    const user = userEvent.setup();
    render(<StatsPage />);
    await screen.findByText('#2');

    await user.click(screen.getByRole('radio', { name: '7 days' }));

    expect(vi.mocked(endpoints.stats).mock.lastCall?.[0]).toBe('7d');
    expect(localStorage.getItem('warden-tracker.stats-period')).toBe('7d');
  });

  it('explains which of my reports earned points and why', async () => {
    render(<StatsPage />);

    const section = await screen.findByRole('region', { name: 'Your reports and points' });
    expect(await within(section).findByText('10 points from 2 reports, 30 days. Duel stakes are not included.')).toBeInTheDocument();
    const rows = within(section).getAllByRole('listitem').filter((li) => li.closest('ol'));
    expect(rows[0]).toHaveTextContent('Hard Warden');
    expect(rows[0]).toHaveTextContent('Counted');
    expect(rows[0]).toHaveTextContent('+10');
    expect(rows[1]).toHaveTextContent('It ran out and nobody confirmed it.');
    expect(within(section).getByRole('list', { name: 'Reports by outcome' })).toHaveTextContent('Counted: 1Not confirmed: 1');
  });

  it('loads a custom date range picked by the player', async () => {
    const user = userEvent.setup();
    render(<StatsPage />);
    await screen.findByText('#2');

    await user.click(screen.getByRole('radio', { name: 'Custom' }));
    const from = screen.getByLabelText('From');
    const to = screen.getByLabelText('To');
    await user.clear(to);
    await user.type(to, '2026-10-31');
    await user.clear(from);
    await user.type(from, '2026-10-20');

    expect(endpoints.stats).toHaveBeenLastCalledWith('custom', { from: '2026-10-20', to: '2026-10-31' });
    expect(endpoints.myReports).toHaveBeenLastCalledWith('custom', { from: '2026-10-20', to: '2026-10-31' });
    expect(JSON.parse(localStorage.getItem('warden-tracker.stats-range')!)).toEqual({ from: '2026-10-20', to: '2026-10-31' });
    expect(await screen.findByText('Reports, 20 Oct – 31 Oct')).toBeInTheDocument();
  });

  it('does not load a range that ends before it starts', async () => {
    localStorage.setItem('warden-tracker.stats-period', 'custom');
    localStorage.setItem('warden-tracker.stats-range', JSON.stringify({ from: '2026-10-20', to: '2026-10-31' }));
    const user = userEvent.setup();
    render(<StatsPage />);
    await screen.findByText('#2');
    vi.mocked(endpoints.stats).mockClear();
    vi.mocked(endpoints.myReports).mockClear();

    const from = screen.getByLabelText('From');
    await user.clear(from);
    await user.type(from, '2026-11-05');

    expect(screen.getByRole('alert')).toHaveTextContent('The start date is after the end date.');
    expect(endpoints.stats).not.toHaveBeenCalled();
    expect(endpoints.myReports).not.toHaveBeenCalled();
  });

  it('folds every panel on its own and remembers it', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<StatsPage />);
    await screen.findByText('#2');
    const titles = ['Reports per day', 'Top reporters', 'Your stats', 'Points', 'Your reports and points', 'Bestiary leaders', 'Most reported monsters', 'Rarest monsters'];
    for (const name of titles) expect(screen.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByRole('button', { name: 'Rarest monsters' }));
    expect(screen.queryByText('Hydra')).not.toBeInTheDocument();
    expect(screen.getByText('Dragon')).toBeInTheDocument();

    unmount();
    render(<StatsPage />);
    expect(await screen.findByRole('button', { name: 'Rarest monsters' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Points' })).toHaveAttribute('aria-expanded', 'true');
  });
});
