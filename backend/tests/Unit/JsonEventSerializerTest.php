<?php

namespace App\Tests\Unit;

use App\Message\BossDeletedEvent;
use App\Message\BossExpiredEvent;
use App\Message\BossKilledEvent;
use App\Message\BossRoleChangedEvent;
use App\Message\BossSpawnedEvent;
use App\Message\BotBackOnlineEvent;
use App\Message\BotMaintenanceEvent;
use App\Message\LootReminderEvent;
use App\Message\WardenDeletedEvent;
use App\Message\WardenExpiredEvent;
use App\Message\WardenKilledEvent;
use App\Message\WardenSpawnedEvent;
use App\Messenger\JsonEventSerializer;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Messenger\Envelope;

final class JsonEventSerializerTest extends TestCase
{
    public function testSpawnedEventWireFormat(): void
    {
        $serializer = new JsonEventSerializer();
        $event = new WardenSpawnedEvent(
            spawnId: 'c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b',
            monsterId: 142,
            monsterName: 'Dragon Warden',
            monsterCategory: 'Dragons',
            monsterImageUrl: 'https://static.wikia.nocookie.net/tibia/images/e/e0/Dragon.gif',
            serverName: 'Monza',
            locationDescription: 'Dragon Lair -2',
            city: 'Venore',
            additionalInfo: "Przy bramce\nUważaj na PK",
            reportedByDiscordUserId: '',
            reportedByCharacters: ['Sir Tester'],
            reportedByName: null,
            discordGuildId: '1234567890123456789',
            createdAt: new \DateTimeImmutable('2026-10-29T12:00:00Z'),
            expiresAt: new \DateTimeImmutable('2026-10-29T12:07:00Z'),
        );

        $encoded = $serializer->encode(new Envelope($event));
        $body = json_decode($encoded['body'], true);

        self::assertSame('warden.spawned', $encoded['headers']['type']);
        self::assertSame('warden.spawned', $body['event']);
        self::assertSame(['id' => 142, 'name' => 'Dragon Warden', 'category' => 'Dragons', 'image_url' => 'https://static.wikia.nocookie.net/tibia/images/e/e0/Dragon.gif'], $body['data']['monster']);
        self::assertSame('2026-10-29T12:07:00Z', $body['data']['expires_at']);
        self::assertNull($body['data']['reported_by_discord_user_id']);
        self::assertSame(['Sir Tester'], $body['data']['reported_by_characters']);
        self::assertSame('1234567890123456789', $body['data']['discord_guild_id']);
        self::assertSame('Venore', $body['data']['city']);
        self::assertSame("Przy bramce\nUważaj na PK", $body['data']['additional_info']);

        self::assertEquals($event, $serializer->decode($encoded)->getMessage());
    }

    public function testExpiredEventRoundTrip(): void
    {
        $serializer = new JsonEventSerializer();
        $event = new WardenExpiredEvent('c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b', 142, 'Monza', new \DateTimeImmutable('2026-10-29T12:07:00Z'));

        $encoded = $serializer->encode(new Envelope($event));

        self::assertSame('warden.expired', json_decode($encoded['body'], true)['event']);
        self::assertEquals($event, $serializer->decode($encoded)->getMessage());
    }

    public function testKilledEventRoundTrip(): void
    {
        $serializer = new JsonEventSerializer();
        $event = new WardenKilledEvent('c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b', 142, 'Monza', '123456789012345678', 'Sir Tester');

        $encoded = $serializer->encode(new Envelope($event));

        self::assertSame('warden.killed', json_decode($encoded['body'], true)['event']);
        self::assertEquals($event, $serializer->decode($encoded)->getMessage());
    }

    public function testDeletedEventRoundTrip(): void
    {
        $serializer = new JsonEventSerializer();
        $event = new WardenDeletedEvent('c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b', 'Monza');

        $encoded = $serializer->encode(new Envelope($event));

        self::assertSame(['event' => 'warden.deleted', 'spawn_id' => $event->spawnId, 'server_name' => 'Monza'], ['event' => json_decode($encoded['body'], true)['event']] + json_decode($encoded['body'], true)['data']);
        self::assertEquals($event, $serializer->decode($encoded)->getMessage());
    }

    public function testMaintenanceEventRoundTrip(): void
    {
        $serializer = new JsonEventSerializer();
        $event = new BotMaintenanceEvent(new \DateTimeImmutable('2026-11-19T20:15:00Z'), 'New: element sensitivities', 'Admin');

        $encoded = $serializer->encode(new Envelope($event));
        $body = json_decode($encoded['body'], true);

        self::assertSame('bot.maintenance', $body['event']);
        self::assertSame(['back_at' => '2026-11-19T20:15:00Z', 'note' => 'New: element sensitivities', 'requested_by' => 'Admin'], $body['data']);
        self::assertEquals($event, $serializer->decode($encoded)->getMessage());
    }

    public function testBackOnlineEventRoundTrip(): void
    {
        $serializer = new JsonEventSerializer();
        $event = new BotBackOnlineEvent(null, 'Admin');

        $encoded = $serializer->encode(new Envelope($event));
        $body = json_decode($encoded['body'], true);

        self::assertSame(['bot.back_online', ['note' => null, 'requested_by' => 'Admin']], [$body['event'], $body['data']]);
        self::assertEquals($event, $serializer->decode($encoded)->getMessage());
    }

    public function testBossEventsRoundTrip(): void
    {
        $serializer = new JsonEventSerializer();
        $at = new \DateTimeImmutable('2026-12-24T12:00:00Z');
        $events = [
            'boss.spawned' => new BossSpawnedEvent('c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b', 'Ferumbras', null, 'Monza', 'Citadel', null, '123456789012345678', ['Sir Tester'], 'lukasz', null, $at, $at->modify('+30 minutes'), true),
            'boss.killed' => new BossKilledEvent('c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b', 'Monza', null, null),
            'boss.expired' => new BossExpiredEvent('c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b', 'Monza'),
            'boss.deleted' => new BossDeletedEvent('c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b', 'Monza'),
            'boss.loot_reminder' => new LootReminderEvent('c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b', 'Monza', '123456789012345678'),
            'boss.role_changed' => new BossRoleChangedEvent('100000000000000001', 'Monza', '123456789012345678', true, [['spawn_id' => 'c7a6e1d2-9f3b-4b1a-8e2a-1c2d3e4f5a6b', 'boss' => 'Ferumbras', 'killed_at' => '2026-12-24T12:00:00Z']]),
        ];
        foreach ($events as $type => $event) {
            $encoded = $serializer->encode(new Envelope($event));
            self::assertSame($type, $encoded['headers']['type']);
            self::assertEquals($event, $serializer->decode($encoded)->getMessage());
        }
    }
}
