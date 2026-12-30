import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { endpoints } from '../api/endpoints';
import type { BossSpawn } from '../api/types';
import { ToastProvider } from '../components/Toast';
import NemesisPage from './NemesisPage';

vi.mock('../api/endpoints', () => ({
  endpoints: {
    characters: vi.fn(),
    me: vi.fn(),
    bosses: vi.fn(),
    activeBosses: vi.fn(),
    reportBoss: vi.fn(),
    killBoss: vi.fn(),
    discordGuilds: vi.fn(),
    discordConfig: vi.fn(),
  },
}));

const mocked = vi.mocked(endpoints);
const FERUMBRAS = { id: 24, name: 'Ferumbras', spots: ['Ferumbras Citadel, Kharos'], image_url: null };
const TYRN = { id: 57, name: 'Tyrn', spots: ['Drefia Wyrm Lair', 'Vandura Wyrm Cave'], image_url: null };

const active = (): BossSpawn => ({
  id: 's1',
  boss: FERUMBRAS,
  server_name: 'Monza',
  location: 'Ferumbras Citadel, Kharos',
  additional_info: null,
  reported_by: { characters: ['Sir Tester'], discord_name: null },
  status: 'ACTIVE',
  created_at: new Date(Date.now() - 60_000).toISOString(),
  expires_at: new Date(Date.now() + 29 * 60_000).toISOString(),
});

function renderPage() {
  render(
    <ToastProvider>
      <NemesisPage />
    </ToastProvider>,
  );
}

async function pickBoss(user: ReturnType<typeof userEvent.setup>, name = 'Ferumbras') {
  await user.type(await screen.findByRole('combobox'), name);
  await user.click(await screen.findByRole('option', { name }));
}

describe('NemesisPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.characters.mockResolvedValue([{ id: 'c1', name: 'Sir Tester', server_name: 'Monza' }]);
    mocked.me.mockResolvedValue({ id: 1, email: null, display_name: 'x', discord_linked: true, discord_username: 'x' });
    mocked.bosses.mockResolvedValue([FERUMBRAS, TYRN]);
    mocked.activeBosses.mockResolvedValue([]);
    mocked.discordGuilds.mockResolvedValue([]);
  });

  it('reports a boss on the home world', async () => {
    const user = userEvent.setup();
    mocked.reportBoss.mockResolvedValue(active());
    renderPage();
    expect(await screen.findByRole('button', { name: 'Report' })).toBeDisabled();

    await pickBoss(user);
    await user.click(screen.getByRole('button', { name: 'Report' }));

    expect(mocked.reportBoss).toHaveBeenCalledWith({
      boss_id: 24,
      server_name: 'Monza',
      location_description: null,
      additional_info: null,
      discord_guild_id: null,
    });
    expect(await screen.findByText('Ferumbras reported.')).toBeInTheDocument();
    expect(mocked.discordGuilds).toHaveBeenCalledWith('Monza', 'boss');
  });

  it('asks where a boss with several spots is', async () => {
    const user = userEvent.setup();
    mocked.reportBoss.mockResolvedValue(active());
    renderPage();
    await pickBoss(user, 'Tyrn');
    await user.click(screen.getByRole('button', { name: 'Report' }));

    expect(screen.getByRole('dialog', { name: 'Where is Tyrn?' })).toBeInTheDocument();
    expect(mocked.reportBoss).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Vandura Wyrm Cave' }));

    expect(mocked.reportBoss).toHaveBeenCalledWith(expect.objectContaining({ boss_id: 57, location_description: 'Vandura Wyrm Cave' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not ask when the place was typed in', async () => {
    const user = userEvent.setup();
    mocked.reportBoss.mockResolvedValue(active());
    renderPage();
    await pickBoss(user, 'Tyrn');
    await user.type(screen.getByRole('textbox', { name: 'Location' }), 'by the ladder');
    await user.click(screen.getByRole('button', { name: 'Report' }));

    expect(mocked.reportBoss).toHaveBeenCalledWith(expect.objectContaining({ location_description: 'by the ladder' }));
  });

  it('asks before pinging everyone about the same boss again', async () => {
    const user = userEvent.setup();
    mocked.activeBosses.mockResolvedValue([active()]);
    mocked.reportBoss.mockResolvedValue(active());
    renderPage();
    await screen.findByRole('button', { name: 'Boss is dead' });

    await pickBoss(user);
    await user.click(screen.getByRole('button', { name: 'Report' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Ferumbras is already reported on Monza');
    expect(mocked.reportBoss).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Report it anyway' }));
    expect(mocked.reportBoss).toHaveBeenCalledTimes(1);
  });

  it('closes a report on the second click', async () => {
    const user = userEvent.setup();
    mocked.activeBosses.mockResolvedValue([active()]);
    mocked.killBoss.mockResolvedValue({ ...active(), status: 'KILLED' });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Boss is dead' }));
    expect(mocked.killBoss).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: "Yes, it's dead" }));

    expect(mocked.killBoss).toHaveBeenCalledWith('s1');
    await waitFor(() => expect(screen.getByText('No active boss reports.')).toBeInTheDocument());
  });

  it('lets a player without the role report, but shows no bosses', async () => {
    const user = userEvent.setup();
    mocked.activeBosses.mockRejectedValue(new ApiError(403, { code: 'boss_role_required' }));
    mocked.reportBoss.mockResolvedValue(active());
    renderPage();
    expect(await screen.findByText('You need a Nemesis role to see this')).toBeInTheDocument();
    expect(screen.queryByText('No active boss reports.')).not.toBeInTheDocument();

    await pickBoss(user);
    await user.click(screen.getByRole('button', { name: 'Report' }));
    expect(await screen.findByText('Ferumbras reported.')).toBeInTheDocument();
  });
});
