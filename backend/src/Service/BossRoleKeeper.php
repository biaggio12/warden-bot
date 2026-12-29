<?php

namespace App\Service;

use App\Entity\AdminAction;
use App\Entity\BossRoleBan;
use App\Entity\LootRequest;
use App\Entity\User;
use App\Http\Json;
use App\Http\Problem;
use App\Message\BossRoleChangedEvent;
use App\Repository\BossRoleBanRepository;
use App\Repository\BossRoleRepository;
use App\Repository\LootRequestRepository;
use Doctrine\DBAL\LockMode;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Clock\ClockInterface;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Contracts\HttpClient\Exception\ExceptionInterface;

/**
 * Takes the boss role of players who owe a loot screenshot, always on an admin's word, and
 * gives it back by itself once they owe none on that world.
 */
final readonly class BossRoleKeeper
{
    public function __construct(
        private BossRoleRepository $roles,
        private BossRoleBanRepository $bans,
        private LootRequestRepository $requests,
        private DiscordRoles $discord,
        private EntityManagerInterface $em,
        private MessageBusInterface $bus,
        private ClockInterface $clock,
    ) {
    }

    /** @return JsonResponse|null why not */
    public function take(LootRequest $request, string $player, User $admin): ?JsonResponse
    {
        $guild = $request->getGuildId();
        $world = $request->getSpawn()->getServerName();
        $refusal = $this->em->wrapInTransaction(function () use ($request, $player, $admin, $guild, $world): ?JsonResponse {
            // A screenshot sent at this very moment waits here, or is seen.
            $request = $this->requests->findLocked($request->getSpawn());
            $now = $this->clock->now();
            if (null === $request || !$request->isWaitingFor($player)) {
                return Problem::response(409, 'This player no longer owes a screenshot.');
            }
            if ($request->isOpen($now)) {
                return Problem::response(409, 'There is still time to add this screenshot.');
            }
            $role = $this->roles->of($guild, $world)?->getRoleId();
            if (null === $role) {
                return Problem::response(409, \sprintf('Choose the boss role of %s first (Discord boss roles).', $world));
            }
            if (null !== $this->bans->of($guild, $world, $player)) {
                return Problem::response(409, 'The role of this player was already taken.');
            }
            try {
                $has = $this->discord->has($guild, $player, $role);
            } catch (ExceptionInterface) {
                return Problem::response(502, 'Could not reach Discord. Try again in a moment.');
            }
            // Never take what they do not have: it would be "given back" later.
            if (true !== $has) {
                return Problem::response(409, null === $has ? 'This player is no longer on the Discord server.' : 'This player does not have the boss role.');
            }
            if (!$this->discord->take($guild, $player, $role)) {
                return Problem::response(502, 'Discord refused. The bot needs Manage Roles, and its own role must be above the boss role.');
            }
            $name = $request->getPlayers()[$player]['name'];
            $this->em->persist(new BossRoleBan($guild, $world, $player, $name, $role, $now));
            $this->em->persist(new AdminAction($admin, null, 'take_boss_role', \sprintf('%s, for %s', $world, $request->getSpawn()->getBoss()->getName()), $now, target: $name ?? $player));

            return null;
        });
        if (null === $refusal) {
            $ban = $this->bans->of($guild, $world, $player);
            $this->bus->dispatch(new BossRoleChangedEvent($guild, $world, $player, true, null === $ban ? [] : $this->owed($ban)));
        }

        return $refusal;
    }

    /**
     * Gives the role back when nothing is owed any more.
     *
     * @return bool false when Discord could not be told: settleAll() tries again
     */
    public function settle(string $guild, string $world, string $player, ?User $admin = null): bool
    {
        $returned = $this->em->wrapInTransaction(function () use ($guild, $world, $player, $admin): ?bool {
            $ban = $this->bans->of($guild, $world, $player, LockMode::PESSIMISTIC_WRITE);
            if (null === $ban || [] !== $this->owed($ban)) {
                return null;
            }
            if (!$this->discord->give($guild, $player, $ban->getRoleId())) {
                return false;
            }
            $this->em->persist(new AdminAction($admin, null, 'return_boss_role', $world, $this->clock->now(), target: $ban->getPlayerName() ?? $player));
            $this->em->remove($ban);

            return true;
        });
        if (true === $returned) {
            $this->bus->dispatch(new BossRoleChangedEvent($guild, $world, $player, false, []));
        }

        return false !== $returned;
    }

    public function settleAll(): void
    {
        foreach ($this->bans->findAll() as $ban) {
            $this->settle($ban->getGuildId(), $ban->getServerName(), $ban->getDiscordUserId());
        }
    }

    /** @return list<array{spawn_id: string, boss: string, killed_at: string}> the screenshots that would bring the role back */
    public function owed(BossRoleBan $ban): array
    {
        return array_map(static fn (LootRequest $r): array => [
            'spawn_id' => $r->getSpawn()->getId()->toRfc4122(),
            'boss' => $r->getSpawn()->getBoss()->getName(),
            'killed_at' => Json::date($r->getSpawn()->getKilledAt() ?? $r->getSpawn()->getCreatedAt()),
        ], $this->requests->findOwed($ban, $this->clock->now()));
    }
}
