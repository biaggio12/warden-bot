<?php

namespace App\Message;

/** Published when a boss report ran out without anyone closing it; the bot takes its alerts down. */
final readonly class BossExpiredEvent
{
    public function __construct(
        public string $spawnId,
        public string $serverName,
    ) {
    }
}
