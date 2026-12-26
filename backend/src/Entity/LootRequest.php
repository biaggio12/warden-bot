<?php

namespace App\Entity;

use App\Enum\LootStatus;
use App\Repository\LootRequestRepository;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\Mapping as ORM;

/**
 * The reporter of a boss asked the players who were there for screenshots of their loot.
 * At most one per report. The pictures live on Discord, in the loot channel; here is only
 * who still owes one, so the players need no account.
 *
 * @phpstan-type Player array{name: ?string, status: string, dm_failed: bool, reminded: bool, channel_id: ?string, message_id: ?string}
 */
#[ORM\Entity(repositoryClass: LootRequestRepository::class)]
#[ORM\Table(name: 'loot_requests')]
class LootRequest
{
    /** How long after the report it may be made, and how long it then takes screenshots. */
    public const HOURS = 48;
    /** Each is pinged and may get a private reminder, so there is a limit. */
    public const MAX_PLAYERS = 50;

    #[ORM\Id]
    #[ORM\OneToOne]
    #[ORM\JoinColumn(nullable: false, onDelete: 'CASCADE')]
    private BossSpawn $spawn;

    /** The Discord server whose loot channel gets the screenshots. */
    #[ORM\Column(length: 20)]
    private string $guildId;

    #[ORM\Column]
    private \DateTimeImmutable $askedAt;

    #[ORM\Column]
    private \DateTimeImmutable $expiresAt;

    /** When the automatic reminder was handed to the bot; it is sent once. */
    #[ORM\Column(nullable: true)]
    private ?\DateTimeImmutable $reminderQueuedAt = null;

    /** @var array<int|string, Player> by Discord user id */
    #[ORM\Column(type: Types::JSON)]
    private array $players = [];

    public function __construct(BossSpawn $spawn, string $guildId, \DateTimeImmutable $now)
    {
        $this->spawn = $spawn;
        $this->guildId = $guildId;
        $this->askedAt = $now->setMicrosecond(0);
        $this->expiresAt = $this->askedAt->modify(\sprintf('+%d hours', self::HOURS));
    }

    public function getSpawn(): BossSpawn
    {
        return $this->spawn;
    }

    public function getGuildId(): string
    {
        return $this->guildId;
    }

    public function getAskedAt(): \DateTimeImmutable
    {
        return $this->askedAt;
    }

    public function getExpiresAt(): \DateTimeImmutable
    {
        return $this->expiresAt;
    }

    public function isOpen(\DateTimeImmutable $now): bool
    {
        return $this->expiresAt > $now;
    }

    /** @return array<int|string, Player> those on the list, without the removed ones */
    public function getPlayers(): array
    {
        return array_filter($this->players, static fn (array $p): bool => LootStatus::Removed->value !== $p['status']);
    }

    public function hasRoomFor(string $discordUserId): bool
    {
        return isset($this->players[$discordUserId]) || \count($this->players) < self::MAX_PLAYERS;
    }

    /** @return bool whether they are new here, so have to be asked */
    public function add(string $discordUserId, ?string $name): bool
    {
        $known = $this->players[$discordUserId] ?? null;
        if (null === $known) {
            $this->players[$discordUserId] = ['name' => $name, 'status' => LootStatus::Waiting->value, 'dm_failed' => false, 'reminded' => false, 'channel_id' => null, 'message_id' => null];

            return true;
        }
        if (LootStatus::Removed->value === $known['status']) {
            $this->players[$discordUserId]['status'] = LootStatus::Waiting->value;
        }
        // The reporter knows better: ask again.
        if (\in_array($known['status'], [LootStatus::NoLoot->value, LootStatus::Absent->value], true)) {
            $this->players[$discordUserId]['status'] = LootStatus::Waiting->value;

            return true;
        }

        return false;
    }

    public function isWaitingFor(string $discordUserId): bool
    {
        return LootStatus::Waiting->value === ($this->players[$discordUserId]['status'] ?? null);
    }

    /** Whether anyone still owes a screenshot. */
    public function isIncomplete(): bool
    {
        return \in_array(LootStatus::Waiting->value, array_column($this->players, 'status'), true);
    }

    /** @return bool false when there was nothing to answer: not listed, sent already or excused */
    public function decline(string $discordUserId, LootStatus $answer): bool
    {
        if (!\in_array($this->players[$discordUserId]['status'] ?? null, [LootStatus::Waiting->value, LootStatus::NoLoot->value, LootStatus::Absent->value], true)) {
            return false;
        }
        $this->players[$discordUserId]['status'] = $answer->value;

        return true;
    }

    public function excuse(string $discordUserId): bool
    {
        if (!$this->isWaitingFor($discordUserId)) {
            return false;
        }
        $this->players[$discordUserId]['status'] = LootStatus::Excused->value;

        return true;
    }

    public function reminderQueued(\DateTimeImmutable $now): void
    {
        $this->reminderQueuedAt = $now->setMicrosecond(0);
    }

    /** Whoever already sent a screenshot stays. */
    public function remove(string $discordUserId): void
    {
        if (LootStatus::Waiting->value === ($this->players[$discordUserId]['status'] ?? null)) {
            $this->players[$discordUserId]['status'] = LootStatus::Removed->value;
        }
    }

    /** @param list<string> $discordUserIds whom the bot could not message */
    public function markUnreachable(array $discordUserIds): void
    {
        foreach ($discordUserIds as $id) {
            if (isset($this->players[$id])) {
                $this->players[$id]['dm_failed'] = true;
            }
        }
    }

    /**
     * Each player is reminded once.
     *
     * @return list<string> whom to remind now
     */
    public function remind(): array
    {
        $ids = $this->toRemind();
        foreach ($ids as $id) {
            $this->players[$id]['reminded'] = true;
        }

        return $ids;
    }

    /** @return list<string> who still owes a screenshot and was not reminded yet */
    public function toRemind(): array
    {
        $waiting = array_filter($this->players, static fn (array $p): bool => LootStatus::Waiting->value === $p['status'] && !$p['reminded']);

        return array_map(strval(...), array_keys($waiting));
    }

    /**
     * Also for a player nobody listed: whoever sends one was there.
     *
     * @return array{channel_id: string, message_id: string}|null the earlier screenshot this one replaces
     */
    public function submit(string $discordUserId, ?string $name, string $channelId, string $messageId): ?array
    {
        $this->add($discordUserId, $name);
        $before = $this->players[$discordUserId];
        $this->players[$discordUserId] = ['name' => $name ?? $before['name'], 'status' => LootStatus::Sent->value, 'channel_id' => $channelId, 'message_id' => $messageId] + $before;

        return null === $before['channel_id'] || null === $before['message_id'] ? null : ['channel_id' => $before['channel_id'], 'message_id' => $before['message_id']];
    }
}
