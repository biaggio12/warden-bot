<?php

namespace App\Enum;

/**
 * What a report is about. Wardens and Nemesis bosses go to separate Discord channels and
 * live in separate tables; the methods name those tables for the plain-SQL services.
 */
enum AlertKind: string
{
    case Warden = 'warden';
    case Boss = 'boss';
    /** Only a channel: where the screenshots of the bosses' loot go. No reports are of this kind. */
    case Loot = 'loot';

    public function reportsTable(): string
    {
        return self::Boss === $this ? 'boss_spawns' : 'warden_spawns';
    }

    /** What was reported, joined as `m` to the report `s`. */
    public function creatureJoin(): string
    {
        return self::Boss === $this ? 'JOIN bosses m ON m.id = s.boss_id' : 'JOIN monsters m ON m.id = s.monster_id';
    }

    /** The place of report `s`: as reported, else (bosses only) where `m` is known to appear, like BossSpawn::getLocation. */
    public function locationSql(): string
    {
        return self::Boss !== $this ? 's.location_description' : "COALESCE(s.location_description,
            CASE WHEN json_array_length(m.spots) > 1 THEN 'One of: ' ELSE '' END
            || (SELECT string_agg(spot, ' / ') FROM json_array_elements_text(m.spots) AS spot), '')";
    }

    /** Boss reports have no city. */
    public function citySql(): string
    {
        return self::Boss === $this ? 'NULL' : 's.city';
    }
}
