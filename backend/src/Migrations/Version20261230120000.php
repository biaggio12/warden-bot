<?php

declare(strict_types=1);

namespace App\Migrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261230120000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Discord roles whose members see the bosses on the website.';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE boss_view_roles (guild_id VARCHAR(20) NOT NULL, role_id VARCHAR(20) NOT NULL, PRIMARY KEY (guild_id, role_id))');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE boss_view_roles');
    }
}
