import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { endpoints } from '../api/endpoints';
import type { BossRoleSettings } from '../api/types';
import BossRolesSection from './BossRolesSection';
import { ToastProvider } from './Toast';

vi.mock('../api/endpoints', () => ({ endpoints: { admin: { bossRoles: vi.fn(), setBossRole: vi.fn() } } }));

const settings: BossRoleSettings = {
  enabled: true,
  worlds: ['Antica', 'Monza'],
  servers: [{ id: 'g1', name: 'Guild', can_manage: true, roles: [{ id: 'r2', name: 'Leader', assignable: false }, { id: 'r1', name: 'Boss Monza', assignable: true }] }],
  assignments: [{ guild_id: 'g1', server_name: 'Monza', role_id: 'r1' }],
  view_roles: [],
};
const show = () =>
  render(
    <ToastProvider>
      <BossRolesSection />
    </ToastProvider>,
  );

describe('BossRolesSection', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(endpoints.admin.bossRoles).mockResolvedValue(settings);
    vi.mocked(endpoints.admin.setBossRole).mockResolvedValue(settings);
  });

  it('adds, changes and removes the role of a world', async () => {
    const user = userEvent.setup();
    show();
    const monza = await screen.findByRole('combobox', { name: 'Boss role for Monza on Guild' });
    expect(monza).toHaveValue('r1');

    await user.selectOptions(screen.getByRole('combobox', { name: 'World to add on Guild' }), 'Antica');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Boss role for the new world on Guild' }), 'r1');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(endpoints.admin.setBossRole).toHaveBeenLastCalledWith('g1', 'Antica', 'r1');
    expect(await screen.findByText('The boss role of Antica on Guild is now Boss Monza.')).toBeInTheDocument();

    await user.selectOptions(monza, '');
    expect(endpoints.admin.setBossRole).toHaveBeenLastCalledWith('g1', 'Monza', null);
  });

  it('greys out roles above the bot and says when it may not change any', async () => {
    vi.mocked(endpoints.admin.bossRoles).mockResolvedValue({ ...settings, servers: [{ ...settings.servers[0]!, can_manage: false }], assignments: [{ guild_id: 'g1', server_name: 'Monza', role_id: 'gone' }] });
    show();
    expect(await screen.findByText(/The bot cannot change roles here/)).toBeInTheDocument();
    expect(screen.getByText('The chosen role no longer exists.')).toBeInTheDocument();
    expect(screen.getAllByRole('option', { name: /Leader/ })[0]).toBeDisabled();
  });
});
