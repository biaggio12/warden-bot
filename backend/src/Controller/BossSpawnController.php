<?php

namespace App\Controller;

use App\Dto\CreateBossSpawnRequest;
use App\Entity\BossSpawn;
use App\Entity\User;
use App\Enum\AlertKind;
use App\Http\DateWindow;
use App\Http\Json;
use App\Http\Problem;
use App\Message\BossKilledEvent;
use App\Message\LootReminderEvent;
use App\Repository\BossRepository;
use App\Repository\BossSpawnRepository;
use App\Repository\LootRequestRepository;
use App\Security\AdminPolicy;
use App\Service\BossAccess;
use App\Service\BossReports;
use App\Service\BossStats;
use App\Service\DiscordGuildDirectory;
use App\Service\ReporterInfo;
use App\Service\SpawnHistory;
use App\Service\StatsWindow;
use App\Service\WorldRegistry;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Clock\ClockInterface;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Attribute\MapQueryParameter;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\CurrentUser;
use Symfony\Component\Uid\Uuid;

/**
 * Reports of Nemesis bosses. Unlike Wardens they earn no points and ping a Discord role.
 * Any player may report one (on Discord also without an account, see InternalBossController); seeing them takes a role on Discord (BossAccess).
 */
#[Route('/api/v1/boss-spawns')]
final class BossSpawnController extends AbstractController
{
    public function __construct(
        private readonly BossSpawnRepository $spawns,
        private readonly ClockInterface $clock,
        private readonly ReporterInfo $reporters,
        private readonly EntityManagerInterface $em,
        private readonly MessageBusInterface $bus,
        private readonly LoggerInterface $logger,
        private readonly BossAccess $access,
    ) {
    }

    #[Route('', name: 'api_boss_spawns_list', methods: ['GET'])]
    public function list(#[CurrentUser] User $user, #[MapQueryParameter('server_name')] ?string $serverName = null): JsonResponse
    {
        if (null !== $refusal = $this->access->refusal($user)) {
            return $refusal;
        }

        return $this->json(['boss_spawns' => array_map($this->view(...), $this->spawns->findActive($serverName, $this->clock->now()))]);
    }

    /**
     * Past reports for the Nemesis side of the History tab, newest first; `before` pages on.
     * Where loot screenshots were asked for, the reporter and admins also get `loot`.
     */
    #[Route('/history', name: 'api_boss_spawns_history', methods: ['GET'])]
    public function history(
        #[CurrentUser] User $user,
        SpawnHistory $history,
        LootRequestRepository $loot,
        AdminPolicy $admins,
        #[MapQueryParameter('server_name')] ?string $serverName = null,
        #[MapQueryParameter('boss_id')] ?int $bossId = null,
        #[MapQueryParameter] ?string $before = null,
        #[MapQueryParameter('reporter_id')] ?int $reporterId = null,
        #[MapQueryParameter] ?string $from = null,
        #[MapQueryParameter] ?string $until = null,
    ): JsonResponse {
        if (null !== $refusal = $this->access->refusal($user)) {
            return $refusal;
        }
        if (null !== $before && !Uuid::isValid($before)) {
            return Problem::response(400, 'before must be the id of a report.');
        }
        $window = DateWindow::parse($from, $until);
        if ($window instanceof JsonResponse) {
            return $window;
        }

        $page = $history->page('' === $serverName ? null : $serverName, $bossId, $before, $reporterId, $window, kind: AlertKind::Boss);
        $now = $this->clock->now();
        $requests = $loot->findOfReports(array_column($page['boss_spawns'], 'id'), $admins->isAdmin($user) ? null : $user);
        foreach ($page['boss_spawns'] as $i => $entry) {
            if (isset($requests[$entry['id']])) {
                $page['boss_spawns'][$i]['loot'] = Json::loot($requests[$entry['id']], $now) + ['is_yours' => $requests[$entry['id']]->getSpawn()->getReportedBy() === $user];
            }
        }

        return $this->json($page);
    }

    /** Everyone who has reported a boss, for the History tab's player filter. */
    #[Route('/reporters', name: 'api_boss_spawns_reporters', methods: ['GET'])]
    public function reporters(#[CurrentUser] User $user, SpawnHistory $history): JsonResponse
    {
        if (null !== $refusal = $this->access->refusal($user)) {
            return $refusal;
        }

        return $this->json(['reporters' => $history->reporters(AlertKind::Boss)]);
    }

    /** The same periods as /stats, a custom range included. */
    #[Route('/stats', name: 'api_boss_spawns_stats', methods: ['GET'])]
    public function stats(
        #[CurrentUser] User $user,
        BossStats $stats,
        #[MapQueryParameter] string $period = '30d',
        #[MapQueryParameter] ?string $from = null,
        #[MapQueryParameter] ?string $to = null,
    ): JsonResponse {
        if (null !== $refusal = $this->access->refusal($user)) {
            return $refusal;
        }
        try {
            $window = StatsWindow::resolve($period, $from, $to, $this->clock->now());
        } catch (\InvalidArgumentException $e) {
            return Problem::response(400, $e->getMessage());
        }

        return $this->json($stats->build($window, $user));
    }

    #[Route('', name: 'api_boss_spawns_create', methods: ['POST'])]
    public function create(
        #[CurrentUser] User $user,
        #[MapRequestPayload] CreateBossSpawnRequest $payload,
        BossRepository $bosses,
        WorldRegistry $worlds,
        DiscordGuildDirectory $guilds,
        BossReports $reports,
    ): JsonResponse {
        // Without Discord the bot cannot tell which servers are the reporter's.
        $discordUserId = $user->getDiscordUserId();
        if (null === $discordUserId) {
            return Problem::response(403, 'Link your Discord account to report bosses (Characters tab).', ['code' => 'discord_required']);
        }
        $boss = $bosses->find((int) $payload->bossId);
        if (null === $boss) {
            return $this->invalid('boss_id', 'There is no such boss.');
        }
        // Unknown (null) when Discord is unreachable: the bot checks the channel anyway.
        if (null !== $payload->discordGuildId && false === $guilds->isMember($payload->discordGuildId, $discordUserId)) {
            return $this->invalid('discord_guild_id', 'You are not a member of this Discord server.');
        }

        // The website warns those who see the active bosses before they ping everyone again. The
        // others cannot be shown the report, so it is refused.
        $world = $worlds->canonicalize((string) $payload->serverName);
        if (false === $this->access->canSee($user)) {
            foreach ($this->spawns->findActive($world, $this->clock->now()) as $active) {
                if ($active->getBoss() === $boss) {
                    return Problem::response(409, \sprintf('%s is already reported on %s. Its alert is already out on Discord.', $boss->getName(), $world), ['code' => 'already_reported']);
                }
            }
        }

        $spawn = $reports->create($user, $boss, $world, $payload);

        return $spawn instanceof JsonResponse ? $spawn : $this->json($this->view($spawn), 201);
    }

    /**
     * The boss is dead: closes the report for everyone. Any player may say so, as a boss
     * takes a whole team and the reporter may be long gone.
     */
    #[Route('/{id}/kill', name: 'api_boss_spawns_kill', methods: ['POST'])]
    public function kill(string $id, #[CurrentUser] User $user): JsonResponse
    {
        $spawn = $this->spawns->findByIdString($id) ?? throw $this->createNotFoundException('Report not found.');
        $now = $this->clock->now();
        if (!$spawn->isActive($now)) {
            return Problem::response(409, 'This report is no longer active.');
        }
        $spawn->markKilled($user, $now);
        $this->em->flush();

        $this->bus->dispatch(new BossKilledEvent($spawn->getId()->toRfc4122(), $spawn->getServerName(), $user->getDiscordUserId(), $user->getDiscordUsername()));
        $this->logger->info('{user} closed the {boss} report on {world} as killed.', [
            'user' => $user->getDisplayName(),
            'boss' => $spawn->getBoss()->getName(),
            'world' => $spawn->getServerName(),
        ]);

        return $this->json($this->view($spawn));
    }

    /**
     * The reporter, or staff for them, reminds the players whose loot screenshots are
     * missing, like [Remind] in /loot. The bot sends the messages and marks the players, so nothing changes here yet.
     */
    #[Route('/{id}/loot/remind', name: 'api_boss_spawns_loot_remind', methods: ['POST'])]
    public function remindAboutLoot(string $id, #[CurrentUser] User $user, LootRequestRepository $requests, AdminPolicy $admins): JsonResponse
    {
        $spawn = $this->spawns->findByIdString($id) ?? throw $this->createNotFoundException('Report not found.');
        $discordUserId = $user->getDiscordUserId();
        if (null === $discordUserId || ($spawn->getReportedBy() !== $user && !$admins->isStaff($user))) {
            return Problem::response(403, 'Only the player who reported this boss, an admin or a moderator can remind the others.');
        }
        $request = $requests->find($spawn->getId());
        if (null === $request) {
            return Problem::response(404, 'Nobody has asked for this loot.');
        }
        if (!$request->isOpen($this->clock->now())) {
            return Problem::response(409, 'The time for these screenshots is over.');
        }
        $players = \count($request->toRemind());
        if (0 === $players) {
            return Problem::response(409, 'Everyone has already been reminded.');
        }
        $this->bus->dispatch(new LootReminderEvent($spawn->getId()->toRfc4122(), $spawn->getServerName(), $discordUserId));

        return $this->json(['players' => $players], 202);
    }

    /** @return array<string, mixed> */
    private function view(BossSpawn $spawn): array
    {
        return Json::bossSpawn($spawn, $this->reporters->ofBoss($spawn));
    }

    private function invalid(string $field, string $message): JsonResponse
    {
        return Problem::response(422, 'The submitted data is invalid.', [
            'type' => 'https://datatracker.ietf.org/doc/html/rfc4918#section-11.2',
            'violations' => [['property_path' => $field, 'title' => $message]],
        ]);
    }
}
