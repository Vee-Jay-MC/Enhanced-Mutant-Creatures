# Infected Mutants release guide

## Summon a boss

Craft the Mutant Summoning Catalyst with a diamond in the center, four obsidian blocks in the corners and four Infected Crystal Shards along the edges. Use it directly for the Zombie or put it in the center of a crafting table with four matching ingredients above, below, left and right.

| Center item | Four surrounding items | Result | Boss | Clear height |
| --- | --- | --- | --- | --- |
| Diamond | Shards, plus obsidian in the corners | Mutant Summoning Catalyst | Zombie | 4 |
| Mutant Summoning Catalyst | Bone blocks | Marrow Catalyst | Skeleton | 4 |
| Mutant Summoning Catalyst | Iron blocks | Forged Catalyst | Iron Golem | 5 |
| Mutant Summoning Catalyst | Ender pearls | Void Catalyst | Enderman | 6 |

Use the catalyst on solid ground. Leave a 3 ? 3 space above the block and step away from the center. A failed placement keeps your catalyst. Creative players keep it after a successful summon too.

## World settings

Operators can use the following commands. Settings persist across world reloads.

| Command | Behavior |
| --- | --- |
| `/scriptevent infected:griefing off` | Default. Protects blocks from Skeleton explosions and Zombie foliage and crop breaking. |
| `/scriptevent infected:griefing on` | Allows block damage only when the world?s mobGriefing rule also permits it. Enderman throws always use copies. |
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
- Compare four simultaneous bosses and eight simultaneous bosses on the target mobile device and multiplayer host. Verify attack warnings remain readable under every effects preset.
