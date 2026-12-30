import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { endpoints } from '../api/endpoints';
import type { BossRoleSettings } from '../api/types';
import BossAccessSection from './BossAccessSection';
import { ToastProvider } from './Toast';

vi.mock('../api/endpoints', () => ({ endpoints: { admin: { bossRoles: vi.fn(), setBossViewRoles: vi.fn() } } }));

const settings = (...roles: string[]): BossRoleSettings => ({
  enabled: true,
  worlds: ['Monza'],
  servers: [
    {
      id: 'g1',
      name: 'Guild',
      can_manage: false,
      roles: [
        { id: 'r2', name: 'Leader', assignable: false },
        { id: 'r1', name: 'Boss Monza', assignable: true },
      ],
    },
  ],
  assignments: [],
  view_roles: roles.map((role_id) => ({ guild_id: 'g1', role_id })),
});
const show = () =>
  render(
    <ToastProvider>
      <BossAccessSection />
    </ToastProvider>,
  );

describe('BossAccessSection', () => {
  beforeEach(() => vi.resetAllMocks());

  it('adds several roles, also those above the bot, and removes them', async () => {
    const user = userEvent.setup();
    vi.mocked(endpoints.admin.bossRoles).mockResolvedValue(settings());
    vi.mocked(endpoints.admin.setBossViewRoles).mockImplementation(async (_, roles) => settings(...roles));
    show();
    expect(await screen.findByText(/only admins and moderators see the bosses now/)).toBeInTheDocument();

    for (const role of ['Boss Monza', 'Leader']) {
      await user.selectOptions(screen.getByRole('combobox', { name: 'Role to add on Guild' }), role);
      await user.click(screen.getByRole('button', { name: 'Add' }));
    }
    expect(endpoints.admin.setBossViewRoles).toHaveBeenLastCalledWith('g1', ['r1', 'r2']);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove Boss Monza' }));
    expect(endpoints.admin.setBossViewRoles).toHaveBeenLastCalledWith('g1', ['r2']);
  });

  it('lets a role deleted on Discord be removed', async () => {
    vi.mocked(endpoints.admin.bossRoles).mockResolvedValue(settings('gone'));
    vi.mocked(endpoints.admin.setBossViewRoles).mockResolvedValue(settings());
    show();
    expect(await screen.findByText('Role deleted on Discord')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Remove the deleted role' }));
    expect(endpoints.admin.setBossViewRoles).toHaveBeenCalledWith('g1', []);
  });
});
