<?php

namespace App\Service;

use App\Enum\LootStatus;
use App\Repository\LootRequestRepository;
use Psr\Clock\ClockInterface;

/**
 * How reliably players add their loot screenshots. Counted are the bosses with an answer
 * (a screenshot, or "no loot" from when that was still offered) and those whose time ran out without one.
 */
final readonly class LootStats
{
    public const DAYS = 30;

    public function __construct(private LootRequestRepository $requests, private ClockInterface $clock)
    {
    }

    /** @return list<array{discord_user_id: string, name: ?string, bosses: int, sent: int, missed: int}> most missed first */
    public function players(): array
    {
        $now = $this->clock->now();
        $players = [];
        // Newest first, so the name is the latest one.
        foreach ($this->requests->findAskedBetween($now->modify(\sprintf('-%d days', self::DAYS)), $now) as $request) {
            foreach ($request->getPlayers() as $id => $p) {
                $sent = LootStatus::Sent->value === $p['status'];
                $missed = LootStatus::Waiting->value === $p['status'] && !$request->isOpen($now);
                if (!$sent && !$missed && LootStatus::NoLoot->value !== $p['status']) {
                    continue;
                }
                $players[$id] ??= ['discord_user_id' => (string) $id, 'name' => null, 'bosses' => 0, 'sent' => 0, 'missed' => 0];
                $players[$id]['name'] ??= $p['name'];
                ++$players[$id]['bosses'];
                $players[$id]['sent'] += (int) $sent;
                $players[$id]['missed'] += (int) $missed;
            }
        }
        usort($players, static fn (array $a, array $b): int => [$b['missed'], $b['bosses']] <=> [$a['missed'], $a['bosses']]);

        return $players;
    }
}
