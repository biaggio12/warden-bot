<?php

namespace App\Entity;

use App\Enum\WardenSpawnStatus;
use App\Repository\BossSpawnRepository;
use Doctrine\ORM\Mapping as ORM;
use Symfony\Component\Uid\Uuid;

/**
 * A reported Nemesis boss. In its own table, so boss reports never count towards the
 * Wardens' points, stats and duels; the History and Stats tabs show them on their own.
 */
#[ORM\Entity(repositoryClass: BossSpawnRepository::class)]
#[ORM\Table(name: 'boss_spawns')]
#[ORM\Index(name: 'idx_boss_spawns_status_expires_at', columns: ['status', 'expires_at'])]
#[ORM\Index(name: 'idx_boss_spawns_server_name', columns: ['server_name'])]
class BossSpawn
{
    /** A boss stays until it is killed; a report nobody closed is dropped after this long. */
    public const TTL_MINUTES = 30;

    #[ORM\Id]
    #[ORM\Column(type: 'uuid', unique: true)]
    private Uuid $id;

    #[ORM\ManyToOne]
    #[ORM\JoinColumn(nullable: false)]
    private Boss $boss;

    #[ORM\Column(length: 30)]
    private string $serverName;

    /** null when the reporter did not say: the boss's known spots tell then. */
    #[ORM\Column(length: 255, nullable: true)]
    private ?string $locationDescription;

    #[ORM\Column(length: 500, nullable: true)]
    private ?string $additionalInfo;

    /** null once the reporter's account was deleted, and for a player without one (see the guest fields). */
    #[ORM\ManyToOne]
    #[ORM\JoinColumn(name: 'reported_by_user_id', nullable: true, onDelete: 'SET NULL')]
    private ?User $reportedBy;

    /** Who reported it on Discord without an account here; linking one takes the report over. */
    #[ORM\Column(length: 32, nullable: true)]
    private ?string $guestDiscordUserId;

    #[ORM\Column(length: 64, nullable: true)]
    private ?string $guestDiscordName;

    /** The only Discord server that gets the alert; null = every server the reporter is on. */
    #[ORM\Column(length: 20, nullable: true)]
    private ?string $discordGuildId;

    #[ORM\Column]
    private \DateTimeImmutable $createdAt;

    #[ORM\Column]
    private \DateTimeImmutable $expiresAt;

    #[ORM\Column(length: 10, enumType: WardenSpawnStatus::class)]
    private WardenSpawnStatus $status = WardenSpawnStatus::Active;

    /** Who said it is dead. null once that account is deleted. */
    #[ORM\ManyToOne]
    #[ORM\JoinColumn(name: 'killed_by_user_id', nullable: true, onDelete: 'SET NULL')]
    private ?User $killedBy = null;

    #[ORM\Column(nullable: true)]
    private ?\DateTimeImmutable $killedAt = null;

    public function __construct(
        Boss $boss,
        string $serverName,
        ?string $locationDescription,
        ?User $reportedBy,
        \DateTimeImmutable $createdAt = new \DateTimeImmutable(),
        ?string $additionalInfo = null,
        ?string $discordGuildId = null,
        ?string $guestDiscordUserId = null,
        ?string $guestDiscordName = null,
    ) {
        $this->id = Uuid::v7();
        $this->boss = $boss;
        $this->serverName = $serverName;
        $this->locationDescription = $locationDescription;
        $this->reportedBy = $reportedBy;
        $this->guestDiscordUserId = $guestDiscordUserId;
        $this->guestDiscordName = $guestDiscordName;
        $this->additionalInfo = $additionalInfo;
        $this->discordGuildId = $discordGuildId;
        // The database keeps whole seconds; drop microseconds so the API echoes what is stored.
        $this->createdAt = $createdAt->setMicrosecond(0);
        $this->expiresAt = $this->createdAt->modify(\sprintf('+%d minutes', self::TTL_MINUTES));
    }

    public function getId(): Uuid
    {
        return $this->id;
    }

    public function getBoss(): Boss
    {
        return $this->boss;
    }

    public function getServerName(): string
    {
        return $this->serverName;
    }

    /** Where to go: as reported, else the boss's only spot, else all it can be at. */
    public function getLocation(): ?string
    {
        $spots = $this->boss->getSpots();

        return $this->locationDescription ?? match (\count($spots)) {
            0 => null,
            1 => $spots[0],
            default => 'One of: '.implode(' / ', $spots),
        };
    }

    public function getAdditionalInfo(): ?string
    {
        return $this->additionalInfo;
    }

    public function getReportedBy(): ?User
    {
        return $this->reportedBy;
    }

    /** The reporter on Discord, with an account here or without. */
    public function getReporterDiscordUserId(): ?string
    {
        return $this->reportedBy?->getDiscordUserId() ?? $this->guestDiscordUserId;
    }

    public function getGuestDiscordName(): ?string
    {
        return $this->guestDiscordName;
    }

    public function getDiscordGuildId(): ?string
    {
        return $this->discordGuildId;
    }

    public function getCreatedAt(): \DateTimeImmutable
    {
        return $this->createdAt;
    }

    public function getExpiresAt(): \DateTimeImmutable
    {
        return $this->expiresAt;
    }

    public function getStatus(): WardenSpawnStatus
    {
        return $this->status;
    }

    public function isActive(\DateTimeImmutable $now): bool
    {
        return WardenSpawnStatus::Active === $this->status && $this->expiresAt > $now;
    }

    public function markKilled(User $by, \DateTimeImmutable $at): void
    {
        $this->status = WardenSpawnStatus::Killed;
        $this->killedBy = $by;
        $this->killedAt = $at->setMicrosecond(0);
    }

    public function getKilledBy(): ?User
    {
        return $this->killedBy;
    }

    public function getKilledAt(): ?\DateTimeImmutable
    {
        return $this->killedAt;
    }
}
