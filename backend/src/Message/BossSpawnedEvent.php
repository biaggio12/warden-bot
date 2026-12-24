<?php

namespace App\Message;

use App\Entity\BossSpawn;

/** Published when a player reports a Nemesis boss; the bot posts the alert and pings the role. */
final readonly class BossSpawnedEvent
{
    public function __construct(
        public string $spawnId,
        public string $bossName,
        public ?string $bossImageUrl,
        public string $serverName,
        public ?string $location,
        public ?string $additionalInfo,
        public ?string $reportedByDiscordUserId,
        /** @var list<string> the reporter's characters on that world */
        public array $reportedByCharacters,
        public ?string $reportedByName,
        /** Post the alert in this Discord server only; null = every server the reporter is on. */
        public ?string $discordGuildId,
        public \DateTimeImmutable $createdAt,
        public \DateTimeImmutable $expiresAt,
        /** Reported by tagging the boss's role: the alert pings nobody. */
        public bool $roleTagged = false,
    ) {
    }

    /** @param array{characters: list<string>, discord_name: ?string} $reportedBy see ReporterInfo */
    public static function fromSpawn(BossSpawn $spawn, array $reportedBy, bool $roleTagged = false): self
    {
        return new self(
            spawnId: $spawn->getId()->toRfc4122(),
            bossName: $spawn->getBoss()->getName(),
            bossImageUrl: $spawn->getBoss()->getImageUrl(),
            serverName: $spawn->getServerName(),
            location: $spawn->getLocation(),
            additionalInfo: $spawn->getAdditionalInfo(),
            reportedByDiscordUserId: $spawn->getReportedBy()?->getDiscordUserId(),
            reportedByCharacters: $reportedBy['characters'],
            reportedByName: $reportedBy['discord_name'],
            discordGuildId: $spawn->getDiscordGuildId(),
            createdAt: $spawn->getCreatedAt(),
            expiresAt: $spawn->getExpiresAt(),
            roleTagged: $roleTagged,
        );
    }
}
