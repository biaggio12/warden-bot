<?php

namespace App\MessageHandler;

use App\Message\BossExpiredEvent;
use App\Message\ExpireBossSpawns;
use App\Repository\BossSpawnRepository;
use Psr\Clock\ClockInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Messenger\MessageBusInterface;

#[AsMessageHandler]
final readonly class ExpireBossSpawnsHandler
{
    public function __construct(
        private BossSpawnRepository $spawns,
        private MessageBusInterface $bus,
        private ClockInterface $clock,
        private LoggerInterface $logger,
    ) {
    }

    /** @return int number of reports expired */
    public function __invoke(ExpireBossSpawns $message): int
    {
        $expired = $this->spawns->expireOverdue($this->clock->now());
        foreach ($expired as $row) {
            $this->bus->dispatch(new BossExpiredEvent($row['id'], $row['server_name']));
        }
        if ([] !== $expired) {
            $this->logger->info('Expired {count} boss report(s).', ['count' => \count($expired)]);
        }

        return \count($expired);
    }
}
