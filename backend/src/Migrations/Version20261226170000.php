<?php

declare(strict_types=1);

namespace App\Migrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261226170000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Roles that give access to the bosses, and who lost theirs over missing loot screenshots.';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE boss_roles (guild_id VARCHAR(20) NOT NULL, server_name VARCHAR(64) NOT NULL, role_id VARCHAR(20) NOT NULL, PRIMARY KEY (guild_id, server_name))');
        $this->addSql('CREATE TABLE boss_role_bans (guild_id VARCHAR(20) NOT NULL, server_name VARCHAR(64) NOT NULL, discord_user_id VARCHAR(32) NOT NULL, player_name VARCHAR(64) DEFAULT NULL, role_id VARCHAR(20) NOT NULL, taken_at TIMESTAMP(0) WITHOUT TIME ZONE NOT NULL, PRIMARY KEY (guild_id, server_name, discord_user_id))');
        $this->addSql('ALTER TABLE loot_requests ADD reminder_queued_at TIMESTAMP(0) WITHOUT TIME ZONE DEFAULT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE loot_requests DROP reminder_queued_at');
        $this->addSql('DROP TABLE boss_role_bans');
        $this->addSql('DROP TABLE boss_roles');
    }
}
