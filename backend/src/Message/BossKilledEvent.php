<?php

namespace App\Message;

/** Published when a player says a reported Nemesis boss is dead; the bot marks its alerts. */
final readonly class BossKilledEvent
{
    public function __construct(
        public string $spawnId,
        public string $serverName,
        public ?string $killedByDiscordUserId,
        /** Discord username only: the e-mail behind an account is never published. */
        public ?string $killedByName,
    ) {
    }
}
