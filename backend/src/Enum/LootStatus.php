<?php

namespace App\Enum;

/** Where a player stands with the screenshot of their loot, see LootRequest. */
enum LootStatus: string
{
    case Waiting = 'WAITING';
    case Sent = 'SENT';
    /** The player said they got nothing worth a picture. No longer offered: kept for older requests. */
    case NoLoot = 'NO_LOOT';
    /** The player said they were not there. No longer offered, like NoLoot. */
    case Absent = 'ABSENT';
    /** Let off by an admin. */
    case Excused = 'EXCUSED';
    /** Taken off by the reporter; kept, so putting them back does not message them again. */
    case Removed = 'REMOVED';
}
