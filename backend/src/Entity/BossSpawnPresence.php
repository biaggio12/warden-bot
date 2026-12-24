<?php

namespace App\Entity;

use App\Repository\BossSpawnPresenceRepository;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\Mapping as ORM;

/**
 * The [OMW] / [On site] lists of one Discord alert of a boss report, kept after it ends so
 * the History tab can tell who was there. Like WardenSpawnPresence, plus the players'
 * Discord names: many who click have no account here.
 */
#[ORM\Entity(repositoryClass: BossSpawnPresenceRepository::class)]
#[ORM\Table(name: 'boss_spawn_presence')]
class BossSpawnPresence
{
    #[ORM\Id]
    #[ORM\ManyToOne]
    #[ORM\JoinColumn(nullable: false, onDelete: 'CASCADE')]
    private BossSpawn $spawn;

    /** Discord message id of the alert. */
    #[ORM\Id]
    #[ORM\Column(length: 20)]
    private string $messageId;

    /** @var list<string> Discord user ids */
    #[ORM\Column(type: Types::JSON)]
    private array $onMyWay = [];

    /** @var list<string> Discord user ids */
    #[ORM\Column(type: Types::JSON)]
    private array $onSite = [];

    /** @var array<int|string, string> Discord user id => name, for the players on the lists */
    #[ORM\Column(type: Types::JSON)]
    private array $names = [];

    #[ORM\Column]
    private \DateTimeImmutable $updatedAt;

    public function __construct(BossSpawn $spawn, string $messageId, \DateTimeImmutable $now)
    {
        $this->spawn = $spawn;
        $this->messageId = $messageId;
        $this->updatedAt = $now;
    }

    /**
     * @param list<string>              $onMyWay
     * @param list<string>              $onSite
     * @param array<int|string, string> $names   those the bot knows right now; earlier ones are kept
     */
    public function replace(array $onMyWay, array $onSite, array $names, \DateTimeImmutable $now): void
    {
        $this->onMyWay = array_values(array_unique($onMyWay));
        // A player is on one list at most.
        $this->onSite = array_values(array_diff(array_unique($onSite), $this->onMyWay));
        $this->names = array_intersect_key($names + $this->names, array_flip([...$this->onMyWay, ...$this->onSite]));
        $this->updatedAt = $now;
    }

    /** @return list<string> */
    public function getOnMyWay(): array
    {
        return $this->onMyWay;
    }

    /** @return array<int|string, string> Discord user id => name */
    public function getNames(): array
    {
        return $this->names;
    }

    /** @return list<string> */
    public function getOnSite(): array
    {
        return $this->onSite;
    }
}
