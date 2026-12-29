<?php

namespace App\Message;

/** Published when a player's boss role was taken or given back; the bot tells them in private. */
final readonly class BossRoleChangedEvent
{
    /** @param list<array{spawn_id: string, boss: string, killed_at: string}> $owed the screenshots that bring it back */
    public function __construct(
        public string $guildId,
        public string $serverName,
        public string $discordUserId,
        public bool $taken,
        public array $owed,
    ) {
    }
}
