<?php

namespace App\Controller;

use App\Dto\LootActorRequest;
use App\Dto\LootDeclineRequest;
use App\Dto\LootPlayersRequest;
use App\Dto\LootScreenshotRequest;
use App\Dto\LootUnreachableRequest;
use App\Entity\BossSpawn;
use App\Entity\LootRequest;
use App\Entity\User;
use App\Enum\LootStatus;
use App\Http\DateWindow;
use App\Http\Json;
use App\Http\Problem;
use App\Repository\BossRoleRepository;
use App\Repository\BossSpawnPresenceRepository;
use App\Repository\BossSpawnRepository;
use App\Repository\LootRequestRepository;
use App\Repository\UserRepository;
use App\Security\AdminPolicy;
use App\Service\BossRoleKeeper;
use Doctrine\DBAL\LockMode;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Clock\ClockInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Attribute\MapQueryParameter;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Loot screenshots of Nemesis bosses, for the Discord bot only (ROLE_BOT, see
 * security.yaml): it messages the players and posts the pictures, so asking makes no sense
 * without it. The players may have no account; the reporter always has one.
 */
#[Route('/api/v1/internal/boss-loot')]
final class InternalLootController extends AbstractController
{
    public function __construct(
        private readonly BossSpawnRepository $spawns,
        private readonly LootRequestRepository $requests,
        private readonly UserRepository $users,
        private readonly EntityManagerInterface $em,
        private readonly ClockInterface $clock,
        private readonly AdminPolicy $admins,
        private readonly BossRoleRepository $roles,
        private readonly BossRoleKeeper $keeper,
    ) {
    }

    /** As many reports as a Discord menu holds. */
    private const MENU = 25;

    /**
     * The player's latest boss reports: those they asked about and those they still can.
     * Admins also get the open requests of others, to remind the players.
     */
    #[Route('', name: 'api_internal_loot_list', methods: ['GET'])]
    public function list(#[MapQueryParameter('discord_user_id')] string $discordUserId): JsonResponse
    {
        $reporter = $this->users->findOneByDiscordUserId($discordUserId);
        $now = $this->clock->now();
        $reports = null === $reporter ? [] : $this->reportsOf($reporter, $now);
        if ($this->mayRemindForOthers($discordUserId)) {
            foreach ($this->requests->findOpenOfOthers($reporter, $now, self::MENU) as $request) {
                $reports[] = $this->view($request->getSpawn(), $request);
            }
        }

        return $this->json(['reports' => \array_slice($reports, 0, self::MENU)]);
    }

    /** @return list<array<string, mixed>> */
    private function reportsOf(User $reporter, \DateTimeImmutable $now): array
    {
        $spawns = $this->spawns->findRecentOf($reporter, $now->modify('-7 days'));
        $requests = $this->requests->findOfReports(array_map(static fn (BossSpawn $s): string => $s->getId()->toRfc4122(), $spawns), $reporter);
        $reports = [];
        foreach ($spawns as $spawn) {
            $request = $requests[$spawn->getId()->toRfc4122()] ?? null;
            if (null !== $request || $this->mayAskAbout($spawn, $now)) {
                $reports[] = $this->view($spawn, $request);
            }
        }

        return $reports;
    }

    /** For the admins' daily message: the requests that ended in this time with a screenshot missing. */
    #[Route('/ended', name: 'api_internal_loot_ended', methods: ['GET'])]
    public function ended(#[MapQueryParameter] string $since, #[MapQueryParameter] string $until): JsonResponse
    {
        $window = DateWindow::parse($since, $until);
        if ($window instanceof JsonResponse || null === $window->from || null === $window->until) {
            return $window instanceof JsonResponse ? $window : Problem::response(400, 'since and until are required.');
        }

        return $this->json(['reports' => array_map(
            fn (LootRequest $r): array => $this->view($r->getSpawn(), $r),
            $this->requests->findEndedIncomplete($window->from, $window->until),
        )]);
    }

    #[Route('/{id}', name: 'api_internal_loot_get', methods: ['GET'])]
    public function show(string $id): JsonResponse
    {
        $spawn = $this->spawn($id);

        return $this->json($this->view($spawn, $this->requests->find($spawn->getId())));
    }

    /** Asks everyone who was on site, on any of the report's alerts. */
    #[Route('/{id}/ask', name: 'api_internal_loot_ask', methods: ['POST'])]
    public function ask(string $id, #[MapRequestPayload] LootActorRequest $payload, BossSpawnPresenceRepository $presences): JsonResponse
    {
        $spawn = $this->spawn($id);
        if ($denied = $this->notReporter($spawn, (string) $payload->discordUserId)) {
            return $denied;
        }
        if (null === $payload->guildId) {
            return Problem::response(422, 'Ask on a Discord server, not in private messages.');
        }
        $now = $this->clock->now();
        if ($spawn->isActive($now)) {
            return Problem::response(409, 'The boss is still alive: mark it as dead first.');
        }
        if (!$this->mayAskAbout($spawn, $now)) {
            return Problem::response(409, \sprintf('You can ask for loot only within %d hours of the report.', LootRequest::HOURS));
        }

        return $this->em->wrapInTransaction(function () use ($spawn, $payload, $presences, $now): JsonResponse {
            // Two clicks at once: the second one waits here and finds the first one's request.
            $this->em->lock($spawn, LockMode::PESSIMISTIC_WRITE);
            if (null !== $this->requests->findLocked($spawn)) {
                return Problem::response(409, 'You have already asked for this loot.', ['code' => 'already_asked']);
            }
            $request = new LootRequest($spawn, (string) $payload->guildId, $now);
            $notify = [];
            foreach ($presences->findBy(['spawn' => $spawn]) as $presence) {
                foreach ($presence->getOnSite() as $player) {
                    if ($player !== $payload->discordUserId && $request->hasRoomFor($player) && $request->add($player, $presence->getNames()[$player] ?? null)) {
                        $notify[] = $player;
                    }
                }
            }
            $this->em->persist($request);

            return $this->json($this->view($spawn, $request) + ['notify' => $notify], 201);
        });
    }

    #[Route('/{id}/players', name: 'api_internal_loot_players', methods: ['POST'])]
    public function players(string $id, #[MapRequestPayload] LootPlayersRequest $payload): JsonResponse
    {
        $spawn = $this->spawn($id);

        return $this->notReporter($spawn, (string) $payload->discordUserId) ?? $this->change($spawn, static function (LootRequest $request) use ($payload): array|JsonResponse {
            foreach ($payload->remove as $player) {
                $request->remove($player);
            }
            $notify = [];
            foreach ($payload->add as $player => $name) {
                $player = (string) $player;
                if (1 !== preg_match('/^\d{5,32}$/', $player) || $player === $payload->discordUserId) {
                    continue;
                }
                if (!$request->hasRoomFor($player)) {
                    return Problem::response(422, \sprintf('At most %d players can be asked.', LootRequest::MAX_PLAYERS));
                }
                if ($request->add($player, $name)) {
                    $notify[] = $player;
                }
            }

            return ['notify' => $notify];
        });
    }

    /** The reporter, or staff for them (moderators from the website). */
    #[Route('/{id}/remind', name: 'api_internal_loot_remind', methods: ['POST'])]
    public function remind(string $id, #[MapRequestPayload] LootActorRequest $payload): JsonResponse
    {
        $spawn = $this->spawn($id);

        $by = (string) $payload->discordUserId;

        $user = $this->users->findOneByDiscordUserId($by);
        $isModerator = null !== $user && $this->admins->isModerator($user) && !$user->isBlocked();

        return ($isModerator || $this->mayRemindForOthers($by) ? null : $this->notReporter($spawn, $by))
            ?? $this->change($spawn, static fn (LootRequest $request): array => ['notify' => $request->remind()]);
    }

    /** The automatic reminder (FollowUpLoot): nobody clicked anything. */
    #[Route('/{id}/auto-remind', name: 'api_internal_loot_auto_remind', methods: ['POST'])]
    public function autoRemind(string $id): JsonResponse
    {
        return $this->change($this->spawn($id), static fn (LootRequest $request): array => ['notify' => $request->remind()]);
    }

    /** A player has no screenshot to add: no loot, or they were not there. */
    #[Route('/{id}/decline', name: 'api_internal_loot_decline', methods: ['POST'])]
    public function decline(string $id, #[MapRequestPayload] LootDeclineRequest $payload): JsonResponse
    {
        return $this->change($this->spawn($id), static fn (LootRequest $request): array|JsonResponse => $request->decline((string) $payload->discordUserId, LootStatus::from((string) $payload->answer))
            ? []
            : Problem::response(409, 'Nobody is waiting for your screenshot of this boss.'));
    }

    #[Route('/{id}/unreachable', name: 'api_internal_loot_unreachable', methods: ['POST'])]
    public function unreachable(string $id, #[MapRequestPayload] LootUnreachableRequest $payload): JsonResponse
    {
        return $this->change($this->spawn($id), static function (LootRequest $request) use ($payload): array {
            $request->markUnreachable($payload->players);

            return [];
        });
    }

    /** The bot has posted a player's screenshots; `previous` is their earlier message, to be deleted. */
    #[Route('/{id}/screenshots', name: 'api_internal_loot_screenshots', methods: ['POST'])]
    public function screenshot(string $id, #[MapRequestPayload] LootScreenshotRequest $payload): JsonResponse
    {
        $spawn = $this->spawn($id);
        $response = $this->change($spawn, static function (LootRequest $request) use ($payload): array|JsonResponse {
            if (!$request->hasRoomFor((string) $payload->discordUserId)) {
                return Problem::response(409, 'The list of players for this loot is full.');
            }

            return ['previous' => $request->submit((string) $payload->discordUserId, $payload->name, (string) $payload->channelId, (string) $payload->messageId)];
        }, (string) $payload->discordUserId);
        // A late one may have been all that kept the player's boss role away.
        $request = $this->requests->find($spawn->getId());
        if ($response->isSuccessful() && null !== $request) {
            $this->keeper->settle($request->getGuildId(), $spawn->getServerName(), (string) $payload->discordUserId);
        }

        return $response;
    }

    /**
     * Applies a change to the open request, one at a time.
     *
     * @param callable(LootRequest): (array<string, mixed>|JsonResponse) $change what to add to the answer, or a refusal
     * @param ?string                                                    $debtor who may do so later too, while their screenshot is missing
     */
    private function change(BossSpawn $spawn, callable $change, ?string $debtor = null): JsonResponse
    {
        return $this->em->wrapInTransaction(function () use ($spawn, $change, $debtor): JsonResponse {
            $request = $this->requests->findLocked($spawn);
            if (null === $request) {
                return Problem::response(404, 'Nobody has asked for this loot.');
            }
            if (!$request->isOpen($this->clock->now()) && (null === $debtor || !$request->isWaitingFor($debtor))) {
                return Problem::response(409, 'The time for these screenshots is over.');
            }
            $result = $change($request);
            if ($result instanceof JsonResponse) {
                // Refused: nothing of it is kept.
                $this->em->detach($request);

                return $result;
            }

            return $this->json($this->view($spawn, $request) + $result);
        });
    }

    private function spawn(string $id): BossSpawn
    {
        return $this->spawns->findByIdString($id) ?? throw $this->createNotFoundException('Report not found.');
    }

    private function mayAskAbout(BossSpawn $spawn, \DateTimeImmutable $now): bool
    {
        return $spawn->getCreatedAt() > $now->modify(\sprintf('-%d hours', LootRequest::HOURS));
    }

    private function mayRemindForOthers(string $discordUserId): bool
    {
        return $this->admins->isDiscordIdAdmin($discordUserId) && true !== $this->users->findOneByDiscordUserId($discordUserId)?->isBlocked();
    }

    private function notReporter(BossSpawn $spawn, string $discordUserId): ?JsonResponse
    {
        $reporter = $spawn->getReportedBy();
        if (null === $reporter || $reporter->getDiscordUserId() !== $discordUserId) {
            return Problem::response(403, 'Only the player who reported this boss can ask for the loot.');
        }

        return $reporter->isBlocked() ? Problem::accountBlocked() : null;
    }

    /** @return array<string, mixed> */
    private function view(BossSpawn $spawn, ?LootRequest $request): array
    {
        return [
            'spawn_id' => $spawn->getId()->toRfc4122(),
            'boss' => $spawn->getBoss()->getName(),
            'server_name' => $spawn->getServerName(),
            'reported_by_discord_user_id' => $spawn->getReportedBy()?->getDiscordUserId(),
            'killed_at' => Json::date($spawn->getKilledAt() ?? $spawn->getCreatedAt()),
            'active' => $spawn->isActive($this->clock->now()),
            // Admins may take this world's boss role over a missing screenshot.
            'role_at_stake' => null !== $request && null !== $this->roles->of($request->getGuildId(), $spawn->getServerName()),
            'loot' => null === $request ? null : Json::loot($request, $this->clock->now()),
        ];
    }
}
