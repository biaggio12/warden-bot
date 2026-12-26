<?php

namespace App\Message;

/**
 * Published when a reporter (or an admin) asks on the website to remind the players whose loot screenshots
 * are missing. The bot does what [Remind] in /loot does: only then do they count as reminded.
 */
final readonly class LootReminderEvent
{
    public function __construct(
        public string $spawnId,
        public string $serverName,
        public string $requestedByDiscordUserId,
    ) {
    }
}
