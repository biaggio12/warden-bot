<?php

namespace App\Service;

use App\Dto\BossReporterRequest;
use App\Dto\CreateBossSpawnRequest;
use App\Entity\Boss;
use App\Entity\BossSpawn;
use App\Entity\User;
use App\Http\Problem;
use App\Message\BossSpawnedEvent;
use App\Repository\BossSpawnRepository;
use Doctrine\DBAL\LockMode;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Clock\ClockInterface;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Messenger\MessageBusInterface;

/** Saves a boss report, from the website or from Discord, and announces it. */
final readonly class BossReports
{
    /** Every report may ping a whole role, so a player may send only a few at a time. */
    public const LIMIT = 5;
    public const WINDOW_SECONDS = 300;

    public function __construct(
        private BossSpawnRepository $spawns,
        private ReporterInfo $reporters,
        private EntityManagerInterface $em,
        private MessageBusInterface $bus,
        private ClockInterface $clock,
    ) {
    }

    /**
     * @param User|BossReporterRequest $reporter the latter for a Discord player without an account
     *
     * @return BossSpawn|JsonResponse the report, or why it was refused
     */
    public function create(User|BossReporterRequest $reporter, Boss $boss, string $world, CreateBossSpawnRequest $payload): BossSpawn|JsonResponse
    {
        // The check and the insert run under a lock on the player, so parallel requests
        // cannot all slip under the limit.
        $spawn = $this->em->wrapInTransaction(function () use ($reporter, $boss, $world, $payload): ?BossSpawn {
            $user = $reporter instanceof User ? $reporter : null;
            $guest = $reporter instanceof User ? null : $reporter;
            if (null !== $user) {
                $this->em->lock($user, LockMode::PESSIMISTIC_WRITE);
            } else {
                // There is no row to lock.
                $this->em->getConnection()->executeQuery('SELECT pg_advisory_xact_lock(hashtext(:player))', ['player' => $guest->discordUserId]);
            }
            $now = $this->clock->now();
            $since = $now->modify(\sprintf('-%d seconds', self::WINDOW_SECONDS));
            if ($this->spawns->countSince($user ?? (string) $guest->discordUserId, $since) >= self::LIMIT) {
                return null;
            }
            $spawn = new BossSpawn(
                boss: $boss,
                serverName: $world,
                locationDescription: $payload->locationDescription,
                reportedBy: $user,
                createdAt: $now,
                additionalInfo: $payload->additionalInfo,
                discordGuildId: $payload->discordGuildId,
                guestDiscordUserId: $guest?->discordUserId,
                guestDiscordName: $guest?->discordName,
            );
            $this->em->persist($spawn);

            return $spawn;
        });
        if (null === $spawn) {
            return Problem::response(429, \sprintf('You can send at most %d boss reports in %d minutes.', self::LIMIT, intdiv(self::WINDOW_SECONDS, 60)), ['code' => 'report_limit']);
        }

        // Only after the commit: a click on the alert must find the report.
        $this->bus->dispatch(BossSpawnedEvent::fromSpawn($spawn, $this->reporters->ofBoss($spawn), $payload->roleTagged));

        return $spawn;
    }
}
