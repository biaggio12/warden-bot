<?php

namespace App\Controller;

use App\Entity\LootRequest;
use App\Entity\User;
use App\Enum\LootStatus;
use App\Http\Json;
use App\Http\Problem;
use App\Repository\LootRequestRepository;
use App\Security\AdminPolicy;
use App\Service\ReporterInfo;
use Psr\Clock\ClockInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\CurrentUser;

/** Admins: who has still not added the loot screenshot they were asked for. */
#[Route('/api/v1/admin/missing-loot')]
final class AdminLootController extends AbstractController
{
    /** Players get this long before they are listed. */
    private const AFTER_HOURS = 24;
    /** Older requests are no longer listed. */
    private const DAYS = 7;

    #[Route('', name: 'api_admin_missing_loot', methods: ['GET'])]
    public function list(#[CurrentUser] User $user, AdminPolicy $admins, LootRequestRepository $requests, ReporterInfo $reporters, ClockInterface $clock): JsonResponse
    {
        if (!$admins->isAdmin($user)) {
            return Problem::response(403, 'Admins only.');
        }
        $now = $clock->now();
        $late = array_filter(
            $requests->findAskedBetween($now->modify(\sprintf('-%d days', self::DAYS)), $now->modify(\sprintf('-%d hours', self::AFTER_HOURS))),
            static fn (LootRequest $r): bool => \in_array(LootStatus::Waiting->value, array_column($r->getPlayers(), 'status'), true),
        );

        return $this->json(['reports' => array_map(static function (LootRequest $request) use ($reporters, $now): array {
            $spawn = $request->getSpawn();

            return [
                'id' => $spawn->getId()->toRfc4122(),
                'boss' => $spawn->getBoss()->getName(),
                'server_name' => $spawn->getServerName(),
                'reported_by' => $reporters->ofPlayer($spawn->getReportedBy(), $spawn->getServerName()),
                'loot' => Json::loot($request, $now),
            ];
        }, array_values($late))]);
    }
}
