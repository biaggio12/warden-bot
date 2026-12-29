<?php

namespace App\Message;

/**
 * Published when a reporter (or an admin) asks on the website to remind the players whose loot screenshots
 * are missing, or by itself a day after they were asked for. The bot does what [Remind] in /loot does: only then do they count as reminded.
 */
final readonly class LootReminderEvent
{
    public function __construct(
        public string $spawnId,
        public string $serverName,
        /** Null: the automatic one. */
        public ?string $requestedByDiscordUserId,
    ) {
    }
}
