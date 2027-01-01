<?php

namespace App\Controller;

use App\Dto\BossReporterRequest;
use App\Dto\CreateBossSpawnRequest;
use App\Entity\BossSpawn;
use App\Http\Json;
use App\Http\Problem;
use App\Repository\BossRepository;
use App\Repository\BossSpawnRepository;
use App\Repository\UserRepository;
use App\Service\BossReports;
use App\Service\ReporterInfo;
use App\Service\WorldRegistry;
use Psr\Clock\ClockInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Attribute\MapQueryParameter;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Bosses reported on Discord by tagging their role, for the bot only (ROLE_BOT, see
 * security.yaml). The reporter needs no account: their Discord name is kept instead.
 */
#[Route('/api/v1/internal/boss-spawns')]
final class InternalBossController extends AbstractController
{
    public function __construct(private readonly ReporterInfo $reporters)
    {
    }

    /** The bot looks for a report already made before it sends another one. */
    #[Route('', name: 'api_internal_boss_spawns_list', methods: ['GET'])]
    public function list(BossSpawnRepository $spawns, ClockInterface $clock, #[MapQueryParameter('server_name')] ?string $serverName = null): JsonResponse
    {
        return $this->json(['boss_spawns' => array_map($this->view(...), $spawns->findActive($serverName, $clock->now()))]);
    }

    #[Route('', name: 'api_internal_boss_spawns_create', methods: ['POST'])]
    public function create(
        #[MapRequestPayload] BossReporterRequest $reporter,
        #[MapRequestPayload] CreateBossSpawnRequest $payload,
        UserRepository $users,
        BossRepository $bosses,
        WorldRegistry $worlds,
        BossReports $reports,
    ): JsonResponse {
        $user = $users->findOneByDiscordUserId((string) $reporter->discordUserId);
        if (true === $user?->isBlocked()) {
            return Problem::accountBlocked();
        }
        $boss = $bosses->find((int) $payload->bossId);
        if (null === $boss) {
            return Problem::response(422, 'There is no such boss.');
        }
        $spawn = $reports->create($user ?? $reporter, $boss, $worlds->canonicalize((string) $payload->serverName), $payload);

        return $spawn instanceof JsonResponse ? $spawn : $this->json($this->view($spawn), 201);
    }

    /** @return array<string, mixed> */
    private function view(BossSpawn $spawn): array
    {
        return Json::bossSpawn($spawn, $this->reporters->ofBoss($spawn));
    }
}
