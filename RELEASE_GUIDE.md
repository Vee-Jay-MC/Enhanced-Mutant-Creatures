# Infected Mutants release guide

## Mob battles

Hit two living mobs with the Duel Wand in the same dimension. The hit costs them no health. You can pair two copies of the same mutant. Use the wand while sneaking to clear a pending selection. Keep both fighters loaded. Leaving a dimension or unloading a fighter ends the pairing.

Enable `/scriptevent infected:hud on` to follow the nearest fighter. The result appears in chat when a duel ends in a death. Damage, peak hit, hit count and the most frequent move come from observed damage events. A move name reflects the attacker's state when the damage landed. Delayed projectiles, custom health bars and transformations can make the report incomplete.

- A clash happens when opponents trade substantial close-range melee hits within three ticks. It has a two-second cooldown. Both hits still count.
- A dodge counts when a tracked evasive move avoids damage for 12 ticks. A counter counts when a follow-up hits during the response window. External moves without matching events cannot be measured.
- A finisher is a low-health attack attempt. It can miss, be interrupted or fail against armor. The victory display uses existing animations. It never forces an enemy death.
- The Enderman can abandon a charge to flank mobile or ranged opponents. Its short-lived echo has no collision or damage. External AI may ignore it.
- The Golem can lose its cannon barrel, saw chain, shoulder armor, hydraulic hardware, furnace shutters and optical feed. Attack direction and exposed hardware determine which system takes damage. The HUD lists damaged parts. Use `/scriptevent infected:heal all` for a rematch. This resets all loaded bosses.

For cross-add-on fights, place the opponents within sight and within 32 blocks of each other. Infected Mutants observes movement, health changes, range and resistance to displacement. A foreign boss controls its own targeting, damage rules and phase transitions. A wand pairing cannot guarantee retaliation. Keep spectators and other fights clear of explosions and native area effects.

Paired bosses ignore bystanders with their scripted attacks. The Zombie's own targeting follows the pairing too. Real TNT blasts from the Skeleton still hurt anything nearby during a wand duel. If two paired bosses drift more than 64 blocks apart, one of ours is brought back near its rival. Foreign mobs are never moved. Keep separate fights that include a Zombie more than 48 blocks apart, or it may pick a target from the other fight.

### Boss tactics

The Zombie's rage moves trigger against any mob but never against players. Its rage percentage appears in the HUD. Ricochets, proximity charges and most shot reactions need a wand duel, a team battle or an opponent from another add-on.

- **Zombie:** gains rage by hitting and being hit, and loses it all after eight seconds without a fight. Its moves are Crystal Counter, Crystal Eruption when surrounded, Berserker Rush, Seismic Pursuit and Brutal Grapple on small mobs. Full rage below 18 percent health starts Last Stand, which trades its phase armor for speed. It also blinks after opponents that stay far away.
- **Skeleton:** arrows can ricochet once off a surface they hit at a shallow angle. It drops proximity charges when rushed. Only a valid opponent can set them off, and they expire after about three seconds. Its bolts stay stuck in our own bosses and move with their animations. Other mobs get a circling bone shard for each hit instead. At eight it snaps its fingers, and the bolts are ripped out or the shards slam in. Every 15 seconds a close blow of 12 or more can scatter it into bones, which halves the damage, and it reassembles behind its attacker.
- **Incoming shots:** all four bosses track projectiles from other add-ons and from each other. They dodge, guard or counter when a shot will hit.

### Team battles

| Command | Behavior |
| --- | --- |
| `/scriptevent infected:team red` | Turns your Duel Wand into a team brush. Hit mobs to add them. Also `blue`, `green` and `gold`. |
| `/scriptevent infected:team remove` | The wand removes mobs from the roster. |
| `/scriptevent infected:team duel` | Returns the wand to normal pairing. |
| `/scriptevent infected:team start` | Everyone fights at once until one side is left. |
| `/scriptevent infected:team gauntlet` | One fighter per side at a time. The next one enters after a knockout. |
| `/scriptevent infected:team tournament` | Random one-on-one bracket that ignores sides. Winners heal between bouts. |
| `/scriptevent infected:team stats` | Prints the scoreboard: knockouts, damage dealt and taken, hits, peak hit, dodges, counters and favorite move. |
| `/scriptevent infected:team clear` | Ends the battle and empties the roster. |

Command blocks can assign sides without a wand: `/execute as @e[type=infected:mutant_zombie] run scriptevent infected:team blue`.

Fighters wait without attacking until the battle starts, and survivors stand down afterwards. Assign sides before starting. All fighters must be in the same dimension, and the battle stops if one unloads or leaves it. Infected Mutants cannot hurt their own teammates. Vanilla mobs and mobs from other add-ons control their own attacks, so their friendly fire cannot be blocked.

### Balance

`node scripts/test_matchups.cjs` simulates all six boss pairings and fails if one side always wins. Set `COUNTS=40` for a wider sweep and `PAIR=zombie-enderman` to run one pairing. The Zombie's walking and basic swings are approximated, so confirm its results in the game. The damage adjustments are in `edge` in `battle_sense.js` and only apply to organized fights and foreign rivals.

## Summon a boss

Craft the Mutant Summoning Catalyst with a diamond in the center, four obsidian blocks in the corners and four Infected Crystal Shards along the edges. Use it directly for the Zombie or put it in the center of a crafting table with four matching ingredients above, below, left and right.

| Center item | Four surrounding items | Result | Boss | Clear height |
| --- | --- | --- | --- | --- |
| Diamond | Shards, plus obsidian in the corners | Mutant Summoning Catalyst | Zombie | 4 |
| Mutant Summoning Catalyst | Bone blocks | Marrow Catalyst | Skeleton | 4 |
| Mutant Summoning Catalyst | Iron blocks | Forged Catalyst | Iron Golem | 5 |
| Mutant Summoning Catalyst | Ender pearls | Void Catalyst | Enderman | 6 |

Use the catalyst on solid ground. Leave a 3 x 3 space above the block and step away from the center. A failed placement keeps your catalyst. Creative players keep it after a successful summon too.

## World settings

Operators can use the following commands. Settings persist across world reloads.

| Command | Behavior |
| --- | --- |
| `/scriptevent infected:griefing off` | Default. Protects blocks from Skeleton explosions and Zombie foliage and crop breaking. |
| `/scriptevent infected:griefing on` | Allows block damage only when the world's mobGriefing rule also permits it. Enderman throws always use copies. |
| `/scriptevent infected:effects balanced` | Default. Adjusts decorative particles and scripted camera shake. Alternatives are `performance` and `cinematic`. Some Zombie animations trigger separate camera effects. |
| `/scriptevent infected:cap 2` | Default. Limits new natural encounters within 96 horizontal blocks of one another in the same dimension. Accepts 1 through 16. |
| `/scriptevent infected:hud on` | Shows nearby boss health and current moves. Use `off` to hide. |
| `/scriptevent infected:scale 1 1` | Restores default health and damage multipliers. Changing scale also refreshes loaded boss health. |
| `/scriptevent infected:stats show` | Prints current loaded boss, duel, grab, projectile and effect counts to the invoking player. |

The encounter cap applies to new natural spawns. It does not remove existing bosses on upgrade. Naturally spawned bosses can despawn at distance once combat protection expires. Named bosses, catalyst summons and active duels are protected.

## Bedrock release checks

Use a fresh world with only this add-on enabled, then repeat the relevant checks on a copy of an existing world.

- Craft each catalyst and use it on a clear site. Try a low ceiling, a crowded site, a held interaction and a stack of two.
- Fight near the world floor and ceiling. Check the content log for boundary, invalid entity and particle errors.
- Save while a charge is lit and while an Enderman holds terrain. Reload and verify blocks are intact with griefing disabled. Repeat with add-on griefing enabled and mobGriefing disabled.
- Test natural spawns, naming and the regional cap. Check that a catalyst summon survives unloading and reloading.
- Disconnect or change dimensions during a grab. Verify release and normal movement. Check diagnostics after combat and projectile expiry.
- Run a wand duel for each of the six pairings, then a two-against-two battle, a gauntlet and a tournament. Check that teammates take no damage and that scores match what you saw.
- Watch the Zombie use each rage move while running, idle and mid-swing, and its victory roar. The body must stay upright with both feet planted, and hits must land when the fists do.
- Let the Skeleton fight a boss in the open. Check that bolts stick in our bosses while they move and vanish after the snap, that shards circle other mobs outside their body and slam in, and that it never reassembles inside a wall after scattering.
- Win a wand duel with the Skeleton, Golem and Enderman. Each finishes its move, then celebrates once in a clean pose: crossbow raised, furnace vent, four-armed roar.
- Pair each boss with at least one large and one ranged boss from another add-on. Watch for stalled fights, missed dodges and content log errors.
- Compare four simultaneous bosses and eight simultaneous bosses on the target mobile device and multiplayer host. Verify attack warnings remain readable under every effects preset.
