<?php

namespace App\Service;

use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Contracts\HttpClient\Exception\ExceptionInterface;
use Symfony\Contracts\HttpClient\HttpClientInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The roles of a Discord server and its members, through the bot's token. The bot needs
 * Manage Roles and can only touch roles below its own highest one.
 */
final readonly class DiscordRoles
{
    private const ADMINISTRATOR = 1 << 3;
    private const MANAGE_ROLES = 1 << 28;

    public function __construct(
        #[Autowire(service: 'discord.client')]
        private HttpClientInterface $discord,
        private LoggerInterface $logger,
        #[Autowire('%env(default::DISCORD_TOKEN)%')]
        private ?string $botToken,
    ) {
    }

    /**
     * The roles an admin can choose from, highest first. `assignable`: the bot may give and take it.
     *
     * @return array{can_manage: bool, roles: list<array{id: string, name: string, assignable: bool}>}
     *
     * @throws ExceptionInterface
     */
    public function of(string $guildId): array
    {
        $roles = $this->request('GET', "guilds/$guildId/roles")->toArray();
        $bot = (string) $this->request('GET', 'users/@me')->toArray()['id'];
        $own = $this->request('GET', "guilds/$guildId/members/$bot")->toArray()['roles'];
        $highest = 0;
        $permissions = 0;
        foreach ($roles as $role) {
            // Everyone has the role with the server's own id.
            if ((string) $role['id'] === $guildId || \in_array((string) $role['id'], $own, true)) {
                $highest = max($highest, (int) $role['position']);
                $permissions |= (int) $role['permissions'];
            }
        }
        $canManage = 0 !== ($permissions & (self::ADMINISTRATOR | self::MANAGE_ROLES));
        // Managed ones belong to other bots and cannot be given to anyone.
        $roles = array_filter($roles, static fn (array $r): bool => (string) $r['id'] !== $guildId && !($r['managed'] ?? false));
        usort($roles, static fn (array $a, array $b): int => $b['position'] <=> $a['position']);

        return [
            'can_manage' => $canManage,
            'roles' => array_map(static fn (array $r): array => [
                'id' => (string) $r['id'],
                'name' => (string) $r['name'],
                'assignable' => $canManage && (int) $r['position'] < $highest,
            ], $roles),
        ];
    }

    /**
     * Whether the player has the role; null when they are not on the server.
     *
     * @throws ExceptionInterface
     */
    public function has(string $guildId, string $discordUserId, string $roleId): ?bool
    {
        $response = $this->request('GET', "guilds/$guildId/members/$discordUserId");

        return 404 === $response->getStatusCode() ? null : \in_array($roleId, $response->toArray()['roles'], true);
    }

    /**
     * The ids of the player's roles; none when they, or the bot, are not on the server.
     *
     * @return list<string>
     *
     * @throws ExceptionInterface
     */
    public function rolesOf(string $guildId, string $discordUserId): array
    {
        $response = $this->request('GET', "guilds/$guildId/members/$discordUserId");

        return \in_array($response->getStatusCode(), [403, 404], true) ? [] : array_map(strval(...), $response->toArray()['roles']);
    }

    public function take(string $guildId, string $discordUserId, string $roleId): bool
    {
        return $this->change('DELETE', $guildId, $discordUserId, $roleId, 'Loot screenshot missing') < 300;
    }

    /** False when it should be tried again; a player who left or a deleted role is not worth it. */
    public function give(string $guildId, string $discordUserId, string $roleId): bool
    {
        $status = $this->change('PUT', $guildId, $discordUserId, $roleId, 'Loot screenshots settled');

        return $status < 300 || 404 === $status;
    }

    private function change(string $method, string $guildId, string $discordUserId, string $roleId, string $reason): int
    {
        try {
            $status = $this->request($method, "guilds/$guildId/members/$discordUserId/roles/$roleId", ['X-Audit-Log-Reason' => rawurlencode($reason)])->getStatusCode();
        } catch (ExceptionInterface $e) {
            $this->logger->warning('Could not reach Discord to change a role: {error}', ['error' => $e->getMessage()]);

            return 599;
        }
        if ($status >= 300) {
            $this->logger->warning('Discord refused {method} of role {role} for {player} on {guild}: HTTP {status}.', ['method' => $method, 'role' => $roleId, 'player' => $discordUserId, 'guild' => $guildId, 'status' => $status]);
        }

        return $status;
    }

    /** @param array<string, string> $headers */
    private function request(string $method, string $path, array $headers = []): ResponseInterface
    {
        $token = (string) preg_replace('/^Bot\s+/i', '', trim((string) $this->botToken));

        return $this->discord->request($method, $path, ['headers' => ['Authorization' => 'Bot '.$token] + $headers]);
    }
}
