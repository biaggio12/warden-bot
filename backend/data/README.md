# Bestiary data

`nemesis.json` lists the bosses of the Bosstiary's Nemesis class (TibiaWiki, Category:Nemesis Bosses, CC BY-SA)
with their GIF and the spots they appear at (shortened by hand from each infobox's `location`). The 15 bosses fought only inside a quest (such as World Devourer, Bakragore or the Dream Courts
bosses) are left out: nobody can join them from an alert. A migration loads it into existing databases, so a boss added to the file later needs a
migration of its own.

`bestiary.json` lists every creature in Tibia's bestiary that can spawn as an Echo Warden, with its
bestiary class and difficulty.
It is the source for the monster dictionary: `MonsterFixtures` loads it into an empty database and
`bin/console app:bestiary:sync` brings an existing database up to date (adds new creatures, fixes
classes, removes entries that left the bestiary unless someone already used them).

Source: [TibiaWiki](https://tibia.fandom.com/wiki/Category:Bestiary_Creatures) (CC BY-SA),
fields `name`, `bestiaryclass` and `bestiarylevel` of each creature's infobox; bosses excluded.

Creatures that cannot be an Echo Warden (event, quest and arena creatures such as Kollos, Yeti or
Midnight Panther) are left out, following the "Ward" column of
[tibiopedia.pl/monsters/mine](https://tibiopedia.pl/monsters/mine).

The twelve creatures from update 15.40 (Giant Rat, Greedcarrier Rat, Hoarder Rat, Greed Elemental,
Greater Greed, Greedweaver and the six Omega creatures) had no bestiary level on TibiaWiki yet when
they were added; their difficulty comes from tibiopedia.pl (from its charm points). Re-check them
against TibiaWiki once their infoboxes are filled in.

Migration `Version20261113120000` inserts these twelve into existing databases, so they appear on deploy
without running `app:bestiary:sync`.
