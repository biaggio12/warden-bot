<?php

namespace App\MessageHandler;

use App\Message\FollowUpLoot;
use App\Message\LootReminderEvent;
use App\Repository\LootRequestRepository;
use App\Service\BossRoleKeeper;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Clock\ClockInterface;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Messenger\MessageBusInterface;

#[AsMessageHandler]
final readonly class FollowUpLootHandler
{
    private const REMIND_AFTER_HOURS = 24;

    public function __construct(
        private LootRequestRepository $requests,
        private BossRoleKeeper $roles,
        private EntityManagerInterface $em,
        private MessageBusInterface $bus,
        private ClockInterface $clock,
    ) {
    }

    /** @return int number of requests the players are reminded about */
    public function __invoke(FollowUpLoot $message): int
    {
        $now = $this->clock->now();
        $due = $this->requests->findToRemind($now->modify(\sprintf('-%d hours', self::REMIND_AFTER_HOURS)), $now);
        foreach ($due as $request) {
            $request->reminderQueued($now);
        }
        $this->em->flush();
        foreach ($due as $request) {
            $this->bus->dispatch(new LootReminderEvent($request->getSpawn()->getId()->toRfc4122(), $request->getSpawn()->getServerName(), null));
        }
        $this->roles->settleAll();

        return \count($due);
    }
}
