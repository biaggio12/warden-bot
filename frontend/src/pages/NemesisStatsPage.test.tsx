import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { endpoints } from '../api/endpoints';
import NemesisStatsPage from './NemesisStatsPage';

vi.mock('../api/endpoints', () => ({ endpoints: { bossStats: vi.fn() } }));

it('shows the boss reports of the chosen period', async () => {
  localStorage.clear();
  vi.mocked(endpoints.bossStats).mockResolvedValue({
    period: '30d',
    totals: { reports: 5, killed: 3, active_now: 1 },
    reports_per_day: [{ date: '2026-12-24', count: 5 }],
    top_bosses: [{ label: 'Tyrn', count: 4 }],
    top_worlds: [{ label: 'Monza', count: 5 }],
    leaderboard: [{ rank: 1, player: 'Rival', reports: 3, is_you: false }],
    you: { reports: 2, rank: 2, reporters: 2 },
  });
  render(<NemesisStatsPage />);

  expect(await screen.findByText('Tyrn')).toBeInTheDocument();
  expect(screen.getByText('of 2, 2 reports')).toBeInTheDocument();
  expect(screen.getByText('Rival')).toBeInTheDocument();
  expect(screen.queryByText('Points')).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('radio', { name: '7 days' }));
  expect(vi.mocked(endpoints.bossStats).mock.lastCall?.[0]).toBe('7d');
});

it('loads the custom range chosen on the Warden side', async () => {
  localStorage.setItem('warden-tracker.stats-period', 'custom');
  localStorage.setItem('warden-tracker.stats-range', JSON.stringify({ from: '2026-12-01', to: '2026-12-10' }));
  render(<NemesisStatsPage />);

  expect(await screen.findByText('Tyrn')).toBeInTheDocument();
  expect(screen.getByLabelText('From')).toHaveValue('2026-12-01');
  expect(endpoints.bossStats).toHaveBeenLastCalledWith('custom', { from: '2026-12-01', to: '2026-12-10' });
});

it('tells a player without the role why there are no stats', async () => {
  vi.mocked(endpoints.bossStats).mockRejectedValue(new ApiError(403, { code: 'boss_role_required' }));
  render(<NemesisStatsPage />);
  expect(await screen.findByText('You need a Nemesis role to see this')).toBeInTheDocument();
});
