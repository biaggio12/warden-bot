<?php

namespace App\Entity;

use App\Repository\BossRoleBanRepository;
use Doctrine\ORM\Mapping as ORM;

/**
 * A player whose boss role (BossRole) was taken over a missing loot screenshot. Deleted once
 * they have it back. The role is copied: that very one is given back, even if another was chosen since.
 */
#[ORM\Entity(repositoryClass: BossRoleBanRepository::class)]
#[ORM\Table(name: 'boss_role_bans')]
class BossRoleBan
{
    /** Older screenshots than this before the role was taken are forgiven. */
    private const OWED_DAYS = 30;

    #[ORM\Column]
    private \DateTimeImmutable $takenAt;

    public function __construct(
        #[ORM\Id]
        #[ORM\Column(length: 20)]
        private string $guildId,
        #[ORM\Id]
        #[ORM\Column(length: 64)]
        private string $serverName,
        #[ORM\Id]
        #[ORM\Column(length: 32)]
        private string $discordUserId,
        #[ORM\Column(length: 64, nullable: true)]
        private ?string $playerName,
        #[ORM\Column(length: 20)]
        private string $roleId,
        \DateTimeImmutable $now,
    ) {
        $this->takenAt = $now->setMicrosecond(0);
    }

    public function getGuildId(): string
    {
        return $this->guildId;
    }

    public function getServerName(): string
    {
        return $this->serverName;
    }

    public function getDiscordUserId(): string
    {
        return $this->discordUserId;
    }

    public function getPlayerName(): ?string
    {
        return $this->playerName;
    }

    public function getRoleId(): string
    {
        return $this->roleId;
    }

    public function getTakenAt(): \DateTimeImmutable
    {
        return $this->takenAt;
    }

    public function owesSince(): \DateTimeImmutable
    {
        return $this->takenAt->modify(\sprintf('-%d days', self::OWED_DAYS));
    }
}
