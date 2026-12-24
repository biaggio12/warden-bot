<?php

namespace App\Enum;

/** Where a player stands with the screenshot of their loot, see LootRequest. */
enum LootStatus: string
{
    case Waiting = 'WAITING';
    case Sent = 'SENT';
    /** Taken off by the reporter; kept, so putting them back does not message them again. */
    case Removed = 'REMOVED';
}
