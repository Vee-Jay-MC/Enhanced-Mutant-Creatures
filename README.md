<h1 align="center">Enhanced Mutant Creatures</h1>

<p align="center">
  A Minecraft Bedrock Edition add-on featuring four multi-phase mutant bosses, summoning catalysts, and a Mob Battle Arena system.
</p>

---

## Requirements & Installation

- **Minecraft Bedrock Edition:** `1.21.40` or newer (`@minecraft/server` `1.15.0`)

### How to Install
1. Download the latest `Enhanced Mutant Creatures.mcaddon` from the **Releases** page on GitHub (or build it from source with `python scripts/build_addon.py`).
2. Double-click the downloaded `.mcaddon` file (or import it into Minecraft Bedrock).
3. Create or edit a world and enable both packs:
   - **Behavior Pack:** `Enhanced Mutant Creatures BP`
   - **Resource Pack:** `Enhanced Mutant Creatures RP`
4. Start the world — bosses spawn naturally (except the Enderman, which is summoned via catalyst or command) and all items, catalysts, and arena commands are immediately available.

---

## Featured Mobs

| Boss | Entity ID | Base HP | Knockback Res. | Size (W × H) | Natural Spawn |
| --- | --- | ---: | ---: | :---: | --- |
| **Enhanced Mutant Zombie** | `infected:mutant_zombie` | 640 | 85% | 2.1 × 3.9 | Surface (night) & Underground (`Y -58..48`) |
| **Enhanced Mutant Skeleton** | `infected:mutant_skeleton_archer` | 480 | 45% | 1.35 × 3.5 | Surface (night) & Underground (`Y -58..48`) |
| **Enhanced Mutant Iron Golem** | `infected:mutant_iron_golem` | 1800 | 100% | 2.4 × 4.9 | Surface (night, rare) |
| **Enhanced Mutant Enderman** | `infected:mutant_enderman` | 1600 | 100% | 1.9 × 5.2 | Catalyst / Command only |

---

### 1. Enhanced Mutant Zombie

<p align="center">
  <img src="docs/renders/mutant_zombie.png" alt="Enhanced Mutant Zombie" width="340" />
</p>

A hulking, crystal-corrupted juggernaut that escalates through **three combat phases** — Normal, Enraged, and **Phase 3 Overdrive** — combining brutal melee swings with obsidian crystal abilities.

- **Signature Abilities:**
  - **Crystal Hide:** Dynamic resistance while enraged (+20% DR) and channeling (+40% DR), plus a single-hit damage cap against non-fire/non-void bursts.
  - **Roar Slams & Cleave:** Heavy ground-shattering single and double-fist slams with 360° shockwaves and wide melee cleaves.
  - **Crystal Vortex & Obsidian Spike Barrage:** Pulls nearby foes inward before detonating a crystal nova, or retreats and fires alternating crystal spike volleys.
  - **Sky-Dunk:** Warps onto airborne enemies and slams them into a crater below.
  - **Infection & False Death:** Stacks infection on targets until it bursts, and can feign death once per fight before surging back.
  - **Phase 3 Overdrive:** Triggers a one-time heal, cataclysm shockwave, boosted attack tempo, and a final death implosion.
  - **Mob-Battle Rage Tactics:** Builds rage in mob fights for *Crystal Counter*, *Crystal Eruption*, *Berserker Rush*, *Seismic Pursuit*, *Brutal Grapple*, and *Last Stand* (below 18% HP at full rage).
- **Drops:** Rotten Flesh, Bones, and a chance for **Infected Crystal Shards**.

---

### 2. Enhanced Mutant Skeleton

<p align="center">
  <img src="docs/renders/mutant_skeleton.png" alt="Enhanced Mutant Skeleton" width="340" />
</p>

An agile, heavily armored skeletal marksman wielding a massive bone-and-wood heavy crossbow, built around precision volleys, tactical kiting, and punishing traps.

- **Signature Abilities:**
  - **Bolt Storm:** Anchors in place and sweeps a rapid 24–36 bolt barrage across the battlefield.
  - **Mutant Harpoon:** Fires a chained harpoon to hook, reel in, lift, and slam distant opponents.
  - **Deadeye:** Locks onto a target with high-velocity piercing shots and kick-escape close-quarters counters.
  - **Death Ring:** Surrounds targets with a 15-bolt explosive cage that detonates in chained blasts.
  - **Marrow Shards & Finger Snap:** Bolts stay embedded in mutant bosses (or orbit other mobs as bone shards); at 8 stacks, the Skeleton snaps its fingers to rip them out / slam them in for burst damage.
  - **Tactical Mobility & Survival:** Wall-aware leaps, high-ground seeking, backpedal strafing, ricocheting bolts, proximity charges when rushed, and a **Bone Scatter** defense (every 15s, heavy close hits of 12+ damage can scatter it into bones, halving damage and reassembling behind the attacker).
- **Drops:** Arrows, Bones, and a chance for **Infected Crystal Shards**.

---

### 3. Enhanced Mutant Iron Golem

<p align="center">
  <img src="docs/renders/mutant_iron_golem.png" alt="Enhanced Mutant Iron Golem" width="340" />
</p>

A towering, mossy siege mech armed with a **right-arm heavy artillery cannon**, **left-arm circular buzzsaw**, **shoulder-mounted autonomous turret**, and an internal **furnace core** that pushes into **Critical Core** overload.

- **Signature Abilities:**
  - **Heavy Artillery & Autonomous Turret:** Fires explosive cannon shells (with kneeling aim/recoil), red-sight standoff barrages, and rapid turret rounds independently of melee attacks.
  - **Buzzsaw & Crusher Arsenal:** Sweeping buzzsaw motor laps, uppercut pursuits, cyclone crowd launches, rampage charges, fissure waves, and grab-and-slam holds.
  - **Furnace Death Ray & Magnetic Execution:** Unleashes a searing core beam or magnetically pulls enemies in for an execution strike.
  - **Destructible Hardware:** Takes directional part damage across its *cannon barrel*, *saw chain*, *shoulder armor*, *hydraulic hardware*, *furnace shutters*, and *optical feed* (tracked on the Spectator HUD; reset with `/scriptevent infected:heal all`).
  - **Immovable Frame:** 100% knockback resistance — heavy boss blows only rock it without launching it.
- **Drops:** Iron Ingots, Redstone, Gunpowder, and a chance for **Infected Crystal Shards**.

---

### 4. Enhanced Mutant Enderman

<p align="center">
  <img src="docs/renders/mutant_enderman.png" alt="Enhanced Mutant Enderman" width="340" />
</p>

An apex, four-armed horned void titan clad in dark bronze-plated armor, featuring **110+ combat poses**, adaptive AI, and three phases culminating in **Void Awakening**.

- **Signature Abilities:**
  - **Four-Arm Combo Mastery:** Alternates upper and lower limbs for *Quad Barrage*, *Four-Arm Slam*, *Cross Slash*, *Spinning Lariat*, *Crusher Clap*, and *Ground Pummel*.
  - **Teleportation & Void Echoes:** Chains teleports behind targets, dodges incoming attacks, fakes out charges to flank mobile/ranged rivals, and leaves behind short-lived *Void Echoes*.
  - **Terrain Manipulation:** Rips up copies of surrounding blocks (single or quad pickup) to hurl in barrages, crush, or form a shield — without griefing your world.
  - **Void Sorcery & Summons:** Channels *Void Beam*, *Void Vortex*, *Gravity Pull/Push*, *Ender Blast*, *Ender Scream*, and summons **Infected Endermen** (`infected:ender_minion`).
  - **Adaptive Defense:** Tracks incoming projectiles from both vanilla and foreign add-on bosses to dodge, guard, or counter.
- **Drops:** Ender Pearls, Obsidian, Netherite Scrap, and a chance for **Infected Crystal Shards**.

---

## Items & Boss Summoning

### Custom Items
- **Infected Crystal Shard** (`infected:infected_shard`) — Dropped by defeated mutants; used to craft summoning catalysts.
- **Mob Battle Duel Wand** (`infected:duel_wand`) — Pairs any two living mobs into a 1v1 duel or assigns team rosters.
- **Summoning Catalysts:**
  - **Mutant Summoning Catalyst (Zombie)** (`infected:mutant_catalyst`)
  - **Marrow Catalyst (Skeleton)** (`infected:marrow_catalyst`)
  - **Forged Catalyst (Iron Golem)** (`infected:forged_catalyst`)
  - **Void Catalyst (Enderman)** (`infected:void_catalyst`)

### Crafting Recipes

First craft the **Mutant Summoning Catalyst** (Diamond in the center, 4 Obsidian in the corners, 4 Infected Crystal Shards on the edges). Use it directly to summon the Zombie, or surround it with 4 matching ingredients (top, bottom, left, right) for the other bosses:

| Center Item | 4 Surrounding Items | Result | Boss Summoned | Required Clear Height |
| --- | --- | --- | --- | :---: |
| Diamond | 4× Infected Crystal Shards (+ 4× Obsidian corners) | **Mutant Summoning Catalyst** | Enhanced Mutant Zombie | 4 blocks |
| Mutant Summoning Catalyst | 4× Bone Blocks | **Marrow Catalyst** | Enhanced Mutant Skeleton | 4 blocks |
| Mutant Summoning Catalyst | 4× Iron Blocks | **Forged Catalyst** | Enhanced Mutant Iron Golem | 5 blocks |
| Mutant Summoning Catalyst | 4× Ender Pearls | **Void Catalyst** | Enhanced Mutant Enderman | 6 blocks |

> **Placement Notes:** Use the catalyst on solid ground with a clear `3 × 3` footprint and the required clear height above it, and step back from the center. Failed placements do not consume the catalyst, and Creative players always keep it. Catalyst-summoned and named bosses are protected from despawning.

---

## Mob Battles & Team Arena

### 1v1 Duels (Duel Wand)
- Hit any two living mobs in the same dimension with the **Mob Battle Duel Wand** to pair them (the tap deals zero damage). Mirror matches (two of the same mutant) are supported.
- **Sneak + Use** clears a pending first selection.
- Paired bosses ignore bystanders with scripted attacks and automatically relocate back near their rival if they drift more than 64 blocks apart.
- Tracks **clashes**, **dodges**, **counters**, **finishers**, peak hits, total damage, and favorite moves — printing a summary in chat when a duel ends.
- **Cross-Add-on Fights:** Place opponents within sight and 32 blocks of each other. All four bosses observe movement, range, knockback resistance, and incoming projectiles from foreign add-on mobs.

### Team Battles

| Command | Behavior |
| --- | --- |
| `/scriptevent infected:team red` | Turns the Duel Wand into a team brush (`red`, `blue`, `green`, or `gold`). Hit mobs to assign them. |
| `/scriptevent infected:team remove` | Wand removes mobs from the roster. |
| `/scriptevent infected:team duel` | Returns the wand to standard 1v1 pairing. |
| `/scriptevent infected:team start` | Starts an all-out team battle until one side remains. |
| `/scriptevent infected:team gauntlet` | 1v1 relay per side; the next fighter enters after each knockout. |
| `/scriptevent infected:team tournament` | Random 1v1 bracket ignoring teams; winners heal between bouts. |
| `/scriptevent infected:team stats` | Prints the scoreboard (knockouts, damage dealt/taken, hits, peak hit, dodges, counters, favorite move). |
| `/scriptevent infected:team clear` | Ends the active battle and clears the roster. |

Command blocks can assign teams without a wand:
```mcfunction
/execute as @e[type=infected:mutant_zombie] run scriptevent infected:team blue
```

---

## World & Operator Commands

All settings persist across world reloads:

| Command | Default / Options | Description |
| --- | --- | --- |
| `/scriptevent infected:griefing <on\|off>` | `off` | Controls block damage from Skeleton explosions and Zombie foliage/crop breaking (also respects the world's `mobGriefing` game rule). Enderman block throws always use copies. |
| `/scriptevent infected:effects <preset>` | `balanced` (`performance`, `balanced`, `cinematic`) | Adjusts decorative particle budgets and scripted camera shake. |
| `/scriptevent infected:cap <1-16>` | `2` | Maximum naturally spawned mutants within 96 horizontal blocks in the same dimension. |
| `/scriptevent infected:hud <on\|off>` | `off` | Toggles the Spectator Fight HUD showing the nearest boss's health, phase, current move, rage, or damaged parts. |
| `/scriptevent infected:scale <hp> [dmg]` | `1 1` (`0.25`–`10.0`) | Multiplies boss max health and damage, immediately updating loaded bosses. |
| `/scriptevent infected:heal all` | — | Resets and full-heals all loaded bosses (including Golem hardware parts) for a clean rematch. |
| `/scriptevent infected:enrage` | — | Forces Phase 2 Enrage on loaded bosses. |
| `/scriptevent infected:overdrive` | — | Forces Phase 3 Overdrive / Critical Core / Void Awakening on loaded bosses. |
| `/scriptevent infected:duel <stats\|clear>` | — | Displays active duel stats or clears all active duels. |
| `/scriptevent infected:stats show` | — | Prints loaded boss, grab, duel, projectile, and effect diagnostics. |

---

## Project Structure & Building

```text
├── addon/
│   ├── Enhanced Mutant Creatures BP/      # Behavior Pack (entities, items, recipes, loot, spawn rules, scripts)
│   └── Enhanced Mutant Creatures RP/      # Resource Pack (models, textures, animations, controllers, particles, sounds)
├── docs/renders/                 # Transparent mob portrait renders
└── scripts/                      # Build, export, audio & automated Node.js unit/simulation tests
```

To validate all JSON/assets, run the full Node.js test suite, sync into Minecraft Bedrock's `com.mojang` development packs, and package `addon/Enhanced Mutant Creatures.mcaddon`:

```bash
python scripts/build_addon.py
```

To run the six-way boss matchup balance simulation:

```bash
node scripts/test_matchups.cjs
```
