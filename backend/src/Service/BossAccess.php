<?php

namespace App\Service;

use App\Entity\User;
use App\Http\Problem;
use App\Repository\BossViewRoleRepository;
use App\Security\AdminPolicy;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Contracts\Cache\CacheInterface;
use Symfony\Contracts\Cache\ItemInterface;
use Symfony\Contracts\HttpClient\Exception\ExceptionInterface;

/**
 * Who sees the reported bosses, their history and stats on the website: players with any of
 * the Discord roles the admins chose (BossViewRole), and staff. With no role chosen, only staff.
 */
final readonly class BossAccess
{
    /** Short, so a role given or taken on Discord counts almost at once. */
    private const TTL_SECONDS = 60;

    public function __construct(
        private BossViewRoleRepository $roles,
        private DiscordRoles $discord,
        private AdminPolicy $admins,
        private CacheInterface $cache,
        private LoggerInterface $logger,
    ) {
    }

    /** Null when Discord cannot be reached, so nobody knows. */
    public function canSee(User $user): ?bool
    {
        if ($this->admins->isStaff($user)) {
            return true;
        }
        $player = $user->getDiscordUserId();
        if (null === $player) {
            return false;
        }
        $unknown = false;
        foreach ($this->roles->byGuild() as $guild => $roles) {
            // Numeric array keys come back as integers.
            $guild = (string) $guild;
            try {
                $own = $this->cache->get("discord.member_roles.$guild.$player", function (ItemInterface $item) use ($guild, $player): array {
                    $item->expiresAfter(self::TTL_SECONDS);

                    return $this->discord->rolesOf($guild, $player);
                });
            } catch (ExceptionInterface $e) {
                $this->logger->warning('Could not read the Discord roles of a player: {error}', ['error' => $e->getMessage()]);
                $unknown = true;
                continue;
            }
            if ([] !== array_intersect($roles, $own)) {
                return true;
            }
        }

        return $unknown ? null : false;
    }

    /** @return JsonResponse|null why not */
    public function refusal(User $user): ?JsonResponse
    {
        return match ($this->canSee($user)) {
            true => null,
            false => Problem::response(403, 'Only players with a Nemesis role on Discord can see the bosses.', ['code' => 'boss_role_required']),
            null => Problem::response(503, 'Could not check your Discord roles. Try again in a moment.'),
        };
    }
}
