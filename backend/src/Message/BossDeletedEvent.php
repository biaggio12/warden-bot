<?php

namespace App\Message;

/** Published when staff delete a boss report; the bot deletes its alerts. */
final readonly class BossDeletedEvent
{
    public function __construct(
        public string $spawnId,
        public string $serverName,
    ) {
    }
}
