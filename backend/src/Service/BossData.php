<?php

namespace App\Service;

/** Reads data/nemesis.json: the bosses of the Bosstiary's Nemesis class with where they appear and their TibiaWiki GIF. */
final class BossData
{
    private const PATH = __DIR__.'/../../data/nemesis.json';

    /** @return list<array{name: string, spots: list<string>, image: ?string}> */
    public static function load(): array
    {
        return json_decode((string) file_get_contents(self::PATH), true, 512, \JSON_THROW_ON_ERROR);
    }
}
