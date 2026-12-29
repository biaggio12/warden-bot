<?php

declare(strict_types=1);

namespace App\Migrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261224180000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Who clicked [OMW] / [On site] on the Discord alerts of boss reports.';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE boss_spawn_presence (spawn_id UUID NOT NULL, message_id VARCHAR(20) NOT NULL, on_my_way JSON NOT NULL, on_site JSON NOT NULL, names JSON NOT NULL, updated_at TIMESTAMP(0) WITHOUT TIME ZONE NOT NULL, PRIMARY KEY (spawn_id, message_id))');
        $this->addSql('CREATE INDEX IDX_E991A38C6136E503 ON boss_spawn_presence (spawn_id)');
        $this->addSql('ALTER TABLE boss_spawn_presence ADD CONSTRAINT fk_boss_spawn_presence_spawn FOREIGN KEY (spawn_id) REFERENCES boss_spawns (id) ON DELETE CASCADE');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE boss_spawn_presence');
    }
}
