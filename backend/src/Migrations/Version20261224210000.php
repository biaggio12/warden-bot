<?php

declare(strict_types=1);

namespace App\Migrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261224210000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Loot screenshots the reporter of a boss asked for.';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE loot_requests (spawn_id UUID NOT NULL, guild_id VARCHAR(20) NOT NULL, asked_at TIMESTAMP(0) WITHOUT TIME ZONE NOT NULL, expires_at TIMESTAMP(0) WITHOUT TIME ZONE NOT NULL, players JSON NOT NULL, PRIMARY KEY (spawn_id))');
        $this->addSql('ALTER TABLE loot_requests ADD CONSTRAINT fk_loot_requests_spawn FOREIGN KEY (spawn_id) REFERENCES boss_spawns (id) ON DELETE CASCADE');
    }

    public function down(Schema $schema): void
    {
        $this->addSql("DELETE FROM alert_channels WHERE kind = 'loot'");
        $this->addSql('DROP TABLE loot_requests');
    }
}
