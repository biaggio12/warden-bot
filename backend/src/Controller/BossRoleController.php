<?php

namespace App\Controller;

use App\Dto\SetBossRoleRequest;
use App\Entity\AdminAction;
use App\Entity\BossRole;
use App\Entity\User;
use App\Http\Problem;
use App\Repository\BossRoleRepository;
use App\Security\AdminPolicy;
use App\Service\DiscordGuildDirectory;
use App\Service\DiscordRoles;
use App\Service\WorldRegistry;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Clock\ClockInterface;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\CurrentUser;
use Symfony\Contracts\HttpClient\Exception\ExceptionInterface;

/** Admins pick, per Discord server and world, the role that opens the boss channels (see BossRoleKeeper). */
#[Route('/api/v1/admin/boss-roles')]
final class BossRoleController extends AbstractController
{
    public function __construct(
        private readonly AdminPolicy $admins,
        private readonly DiscordGuildDirectory $guilds,
        private readonly DiscordRoles $discord,
        private readonly BossRoleRepository $roles,
        private readonly WorldRegistry $worlds,
        private readonly EntityManagerInterface $em,
        private readonly ClockInterface $clock,
        private readonly LoggerInterface $logger,
    ) {
    }

    #[Route('', name: 'api_admin_boss_roles', methods: ['GET'])]
    public function list(#[CurrentUser] User $admin): JsonResponse
    {
        return $this->admins->isAdmin($admin) ? $this->state() : Problem::response(403, 'Admins only.');
    }

    #[Route('', name: 'api_admin_boss_roles_set', methods: ['PUT'])]
    public function set(#[CurrentUser] User $admin, #[MapRequestPayload] SetBossRoleRequest $payload): JsonResponse
    {
        if (!$this->admins->isAdmin($admin)) {
            return Problem::response(403, 'Admins only.');
        }
        if (!$this->worlds->isActive((string) $payload->serverName)) {
            return Problem::response(422, 'Unknown world.');
        }
        $guildId = (string) $payload->guildId;
        $world = $this->worlds->canonicalize((string) $payload->serverName);
        try {
            $server = array_column($this->guilds->serversWithChannels(), 'name', 'id')[$guildId] ?? null;
            if (null === $server) {
                return Problem::response(422, 'The bot is not on this Discord server.');
            }
            $role = null === $payload->roleId ? null : array_column($this->discord->of($guildId)['roles'], null, 'id')[$payload->roleId] ?? false;
        } catch (ExceptionInterface $e) {
            return $this->discordDown($e);
        }
        if (false === $role) {
            return Problem::response(422, 'No such role on this Discord server.');
        }
        if (null !== $role && !$role['assignable']) {
            return Problem::response(422, 'The bot cannot give or take this role. It needs Manage Roles, and its own role must be above this one.');
        }

        $current = $this->roles->of($guildId, $world);
        if (null === $role) {
            if (null !== $current) {
                $this->em->remove($current);
            }
        } elseif (null === $current) {
            $this->em->persist(new BossRole($guildId, $world, $role['id']));
        } else {
            $current->changeRole($role['id']);
        }
        $this->em->persist(new AdminAction($admin, null, 'set_boss_role', \sprintf('%s → %s', $world, $role['name'] ?? 'none'), $this->clock->now(), target: $server));
        $this->em->flush();

        return $this->state();
    }

    private function state(): JsonResponse
    {
        $state = [
            'enabled' => $this->guilds->isEnabled(),
            'worlds' => $this->worlds->all(),
            'assignments' => array_map(static fn (BossRole $r): array => $r->toArray(), $this->roles->findBy([], ['guildId' => 'ASC', 'serverName' => 'ASC'])),
            'servers' => [],
        ];
        if ($state['enabled']) {
            try {
                foreach ($this->guilds->serversWithChannels() as $server) {
                    $state['servers'][] = ['id' => $server['id'], 'name' => $server['name']] + $this->discord->of($server['id']);
                }
            } catch (ExceptionInterface $e) {
                return $this->discordDown($e);
            }
        }

        return $this->json($state);
    }

    private function discordDown(ExceptionInterface $e): JsonResponse
    {
        $this->logger->warning('Could not read the Discord roles: {error}', ['error' => $e->getMessage()]);

        return Problem::response(502, 'Could not read the Discord roles. Try again in a moment.');
    }
}
