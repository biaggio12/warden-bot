<?php

namespace App\Controller;

use App\Entity\AdminAction;
use App\Entity\BossRoleBan;
use App\Entity\LootRequest;
use App\Entity\User;
use App\Http\Json;
use App\Http\Problem;
use App\Repository\BossRoleBanRepository;
use App\Repository\BossRoleRepository;
use App\Repository\BossSpawnRepository;
use App\Repository\LootRequestRepository;
use App\Security\AdminPolicy;
use App\Service\BossRoleKeeper;
use App\Service\LootStats;
use App\Service\ReporterInfo;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Clock\ClockInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\CurrentUser;

/**
 * Staff: who has still not added the loot screenshot they were asked for, and what to do
 * about it: excuse them, or take their boss role until they add it. Each action answers
 * with the whole list again.
 */
#[Route('/api/v1/admin/missing-loot')]
final class AdminLootController extends AbstractController
{
    /** Players get this long before they are listed. */
    private const AFTER_HOURS = 24;
    /** Older requests are no longer listed. */
    private const DAYS = 7;

    public function __construct(
        private readonly AdminPolicy $admins,
        private readonly LootRequestRepository $requests,
        private readonly BossRoleRepository $roles,
        private readonly BossRoleBanRepository $bans,
        private readonly BossRoleKeeper $keeper,
        private readonly LootStats $stats,
        private readonly ReporterInfo $reporters,
        private readonly EntityManagerInterface $em,
        private readonly ClockInterface $clock,
    ) {
    }

    #[Route('', name: 'api_admin_missing_loot', methods: ['GET'])]
    public function list(#[CurrentUser] User $admin): JsonResponse
    {
        return $this->notStaff($admin) ?? $this->state();
    }

    /** They had a reason: no longer missing, and not counted. */
    #[Route('/{id}/players/{player<\d{5,32}>}/excuse', name: 'api_admin_missing_loot_excuse', methods: ['POST'])]
    public function excuse(string $id, string $player, #[CurrentUser] User $admin, BossSpawnRepository $spawns): JsonResponse
    {
        if ($denied = $this->notStaff($admin)) {
            return $denied;
        }
        $request = $this->request($id, $spawns);
        $excused = $this->em->wrapInTransaction(function () use ($request, $player, $admin): bool {
            $request = $this->requests->findLocked($request->getSpawn());
            if (null === $request || !$request->excuse($player)) {
                return false;
            }
            $this->em->persist(new AdminAction($admin, null, 'excuse_loot', $this->describe($request), $this->clock->now(), target: $request->getPlayers()[$player]['name'] ?? $player));

            return true;
        });
        if (!$excused) {
            return Problem::response(409, 'This player no longer owes a screenshot.');
        }
        $this->keeper->settle($request->getGuildId(), $request->getSpawn()->getServerName(), $player, $admin);

        return $this->state();
    }

    #[Route('/{id}/players/{player<\d{5,32}>}/take-role', name: 'api_admin_missing_loot_take_role', methods: ['POST'])]
    public function takeRole(string $id, string $player, #[CurrentUser] User $admin, BossSpawnRepository $spawns): JsonResponse
    {
        return $this->notStaff($admin) ?? $this->keeper->take($this->request($id, $spawns), $player, $admin) ?? $this->state();
    }

    /** Excuses everything the player owes on that world, which brings the role back. */
    #[Route('/taken-roles/{guildId<\d{17,20}>}/{world}/{player<\d{5,32}>}/give-back', name: 'api_admin_missing_loot_give_back', methods: ['POST'])]
    public function giveBack(string $guildId, string $world, string $player, #[CurrentUser] User $admin): JsonResponse
    {
        if ($denied = $this->notStaff($admin)) {
            return $denied;
        }
        $ban = $this->bans->of($guildId, $world, $player);
        if (null === $ban) {
            return Problem::response(404, 'This player already has the role back.');
        }
        $this->em->wrapInTransaction(function () use ($ban, $player): void {
            foreach ($this->requests->findOwed($ban, $this->clock->now()) as $request) {
                $this->requests->findLocked($request->getSpawn())?->excuse($player);
            }
        });
        if (!$this->keeper->settle($guildId, $world, $player, $admin)) {
            return Problem::response(502, 'Discord did not take it now. The role is given back as soon as it does.');
        }

        return $this->state();
    }

    private function state(): JsonResponse
    {
        $now = $this->clock->now();
        $late = array_values(array_filter(
            $this->requests->findAskedBetween($now->modify(\sprintf('-%d days', self::DAYS)), $now->modify(\sprintf('-%d hours', self::AFTER_HOURS))),
            static fn (LootRequest $r): bool => $r->isIncomplete(),
        ));

        return $this->json([
            'reports' => array_map(function (LootRequest $request) use ($now): array {
                $spawn = $request->getSpawn();

                return [
                    'id' => $spawn->getId()->toRfc4122(),
                    'boss' => $spawn->getBoss()->getName(),
                    'server_name' => $spawn->getServerName(),
                    'reported_by' => $this->reporters->ofPlayer($spawn->getReportedBy(), $spawn->getServerName()),
                    'has_role' => null !== $this->roles->of($request->getGuildId(), $spawn->getServerName()),
                    'loot' => Json::loot($request, $now),
                ];
            }, $late),
            'taken_roles' => array_map(fn (BossRoleBan $ban): array => [
                'guild_id' => $ban->getGuildId(),
                'server_name' => $ban->getServerName(),
                'discord_user_id' => $ban->getDiscordUserId(),
                'name' => $ban->getPlayerName(),
                'taken_at' => Json::date($ban->getTakenAt()),
                'owed' => array_column($this->keeper->owed($ban), 'boss'),
            ], $this->bans->findBy([], ['takenAt' => 'DESC'])),
            'players' => $this->stats->players(),
        ]);
    }

    private function request(string $id, BossSpawnRepository $spawns): LootRequest
    {
        $spawn = $spawns->findByIdString($id);

        return (null === $spawn ? null : $this->requests->find($spawn->getId())) ?? throw $this->createNotFoundException('Nobody has asked for this loot.');
    }

    private function describe(LootRequest $request): string
    {
        return \sprintf('%s on %s', $request->getSpawn()->getBoss()->getName(), $request->getSpawn()->getServerName());
    }

    private function notStaff(User $user): ?JsonResponse
    {
        return $this->admins->isStaff($user) ? null : Problem::response(403, 'Admins and moderators only.');
    }
}
