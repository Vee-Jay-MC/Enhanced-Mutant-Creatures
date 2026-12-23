# Four-arm Mutant Enderman rig

Limb bones follow the limb at rest, so **X is always the hinge**, Y twists and Z swings sideways.
Angles below are what you type in Blockbench.

| Joint | Bones | Use |
|---|---|---|
| Body | `Root > Pelvis > Spine > Chest > Neck > Head` | -X leans forward, +X leans back |
| Mouth | `Jaw`, `MouthInterior` | Clenched snarl at rest. Animate both together as described below. |
| Eyes | `EyeL/R` | scale Y to blink |
| Arms (`Upper`/`Lower` + `L`/`R`) | `Clavicle* > Arm* > Forearm* > Hand*` | +X swings forward and bends the elbow |
| Shoulder armor | `PauldronUpperL/R` | counter-rotate when an arm is raised |
| Fingers | `Finger<arm><1-3> > ...Mid > ...Tip` | -X curls into a fist, Z on the first bone spreads |
| Thumbs | `Thumb<arm> > ...Tip` | -X curls |
| Legs | `Thigh* > Shin* > Foot* > Toe*` | +X lifts the thigh, -X bends the knee |
| Loose armor | `ApronFront/Back`, `FauldL/R`, `TassetL/R`, `KneeguardL/R` | swing or counter-rotate |

`rig_test` holds one extreme pose per second (rest, fists, claws, crouch, stride, roar). It is a check, not a game animation.

`python scripts/build.py` regenerates the model and overwrites the `.bbmodel`, including animations added by hand,
so keep new clips in their own animation file. `python scripts/flicker.py` audits for overlapping faces.

## Idle and locomotion library

Run `python scripts/animate.py --save` from this model folder after rebuilding geometry.
It replaces the 30 named clips, keeps unrelated animations and uses NumPy and SciPy.
Save edits to generated clips separately before regenerating. Run
`python scripts/check_motion.py` to test the saved keyframes. The checker samples
25 times per clip for ground clearance and reports cross-limb penetration in model
units. It excludes the buried shoulder sockets and their covering plates. A positive
depth is a geometric intersection, which can include hand contact with armor.
It does not test all possible blends or detect in-game flicker.

The animations are authored at 30 samples per second. All movement is in place.
Use the entity controller for travel, vertical jump motion and yaw. Drive the
gait clock by actual distance traveled to keep the supporting foot planted.

| Loop | Seconds | Travel per cycle at scale 1 |
|---|---:|---:|
| walk | 1.6 | 1.75 blocks |
| run | 0.8 | 3 blocks |
| combat_walk | 1.2 | 1.5 blocks |
| walk_backward | 1.6 | 1.375 blocks |
| strafe_left / strafe_right | 1.4 | 0.875 blocks |

Scale travel distances with the rendered model. For left and right turns, ease
the entity through 90 degrees over 1.2 seconds. For turn_180, ease through two
successive left turns of 90 degrees over one second each. Use smoothstep for
each quarter turn. The root does not turn on its own.

- `python scripts/spawn.py --save` rebuilds the entrance; run it after animate.py. spawn starts with the body below the
  ground, claws its way out and ends in a crouch where spawn_roar begins. spawn_roar ends on idle; the roar is at 0.60 s.
- Start idle variations at the idle loop boundary. Aggro ends at combat_idle.
  Disengage returns to idle.
- Play walk_start or run_start into phase zero of the corresponding loop.
  Enter walk_stop or run_stop at that same boundary.
- Jump ends at the fall loop boundary. Either landing returns to idle.
- One-shots hold their final pose. Transition out in the controller.
- The preview reel shows selected clips at 20 fps. It uses a fixed camera
  within each shot and contains cuts between actions.

## Mouth controls

The resting snarl uses zero rotation and translation. A narrow violet seam remains visible between the fangs. In Blockbench, a full roar
moves Jaw by [0, -4.3, 0] and MouthInterior by [0, -4.9, -0.85] while rotating
Jaw about -26 degrees on X. Interpolate both translations with the same
opening fraction and return them to zero as the jaw shuts. Copy the tracks
from aggro or use offsets() in scripts/mouth.py. Aggro, spawn_roar and
the melee clips open the mouth.

## Basic melee library

Left and right are the boss's own sides, matching the other bosses (`R` is +X in Blockbench).

`python scripts/melee.py --save` rebuilds the 16 clips below and keeps the others. Run it after
`animate.py`. Every clip starts and ends on the first frame of combat_idle, so attacks chain in any order.
They are full-body clips and move the Pelvis: stop locomotion while one plays.

| Clip | Seconds | Deal damage at |
|---|---:|---:|
| punch_upper_left / _right | 1.70 | 0.70 |
| jab_lower_left / _right | 0.93 | 0.30 |
| double_punch | 1.90 | 0.83 |
| backhand_left / _right | 1.73 | 0.73 to 0.83 |
| uppercut_left / _right | 1.80 | 0.77 to 0.87 |
| claw_swipe_left / _right | 1.60 | 0.70 to 0.80 |
| hammer_fist | 2.20 | 1.00 |
| stomp_left / _right | 1.70 | 0.80 |
| kick | 1.70 | 0.67 |
| melee_recover | 2.40 | none (opening for the player) |

The striking forearm or shin grows up to 1.5x at impact through a uniform scale track, then shrinks back.
Edit the `k=` values in `melee.py` to change it. Some fast arm swings use split keyframes (a pre and a post
value) where the rotation notation flips; an exporter must keep both values.
`check_melee.py` tests ends, ground and limb contact. `check_melee_flicker.py` lists overlapping faces.

## Four-arm signature library

`python scripts/combos.py --save` rebuilds these 11 clips with the solver in `melee.py`. Run it after `melee.py`.

| Clip | Seconds | Deal damage at |
|---|---:|---:|
| quad_barrage_start | 1.10 | 1.00 |
| quad_barrage_loop | 0.80 | 0.10, 0.30, 0.50, 0.70 |
| quad_barrage_finish | 2.20 | 0.10, 0.80 |
| cross_slash | 2.00 | 0.90 to 1.00 |
| four_arm_slam | 2.70 | 1.13 |
| spinning_lariat | 2.80 | 0.73 to 1.70, two turns |
| rising_combo | 2.60 | 0.30, 0.80, 1.47 to 1.57 |
| crusher_clap | 2.10 | 0.93 |
| ground_pummel | 3.30 | 0.80, 1.30, 1.80, 2.30 |
| combo_finisher | 2.60 | 1.03 |
| combo_recover | 3.60 | none (long opening for the player) |

All start and end on combat_idle except the barrage: start ends, loop begins and ends, and finish begins on one
shared frame. Repeat the loop any whole number of times. `spinning_lariat` turns the Root bone 720 degrees and
resets it with a split key, so the entity itself should not spin. Check with `python scripts/check_melee.py combos`
and `python scripts/check_melee_flicker.py combos`.

## Teleport library

`python scripts/teleport.py --save` rebuilds these 10 clips. Run it after `melee.py`.
The Root bone squeezes into a thin streak and closes on the chest. Move the entity only while it is invisible.

| Clip | Seconds | Invisible | Deal damage at |
|---|---:|---|---:|
| teleport_out | 0.50 | at the end | |
| teleport_dodge | 0.30 | at the end | |
| teleport_in | 1.20 | at the start | |
| teleport_behind | 1.30 | at the start | |
| teleport_strike | 1.50 | at the start | 0.37 |
| teleport_uppercut | 1.73 | at the start | 0.43 to 0.53 |
| teleport_slam | 2.30 | at the start, then drops 5.5 blocks | 0.60 |
| teleport_chain | 2.90 | at the start, 0.62 to 0.74, 1.29 to 1.41 | 0.33, 1.00, 1.70 |
| teleport_recover | 2.40 | flickers only | none (opening) |
| teleport_fakeout | 1.90 | never fully | 0.67 to 0.77 |

teleport_slam's height comes from the Root bone, so place the entity on the ground where it should land.
Do not blend out of teleport_out or teleport_dodge. Mid-clip teleport moments are in `WARPS` in the exporter.
Check with `python scripts/check_melee.py teleport`. The flicker checker also lists squeezed faces, which are harmless.

## Grab library

`python scripts/grab.py --save` rebuilds these 11 clips. Run it after `melee.py`. The upper right hand holds the victim.

| Clip | Seconds | Starts / ends on | Victim is affected at |
|---|---:|---|---:|
| grab_reach | 0.60 | stance / reach | caught at the end |
| grab_miss | 1.50 | reach / stance | |
| grab_lift | 0.90 | reach / hold | 0.10 |
| grab_hold | 0.80 loop | hold / hold | |
| grab_crush | 1.70 | hold / hold | 0.40, 0.95 |
| grab_punch | 1.90 | hold / hold | 0.43, 0.97 |
| grab_slam | 2.40 | hold / stance | 0.50, 1.15 (lets go) |
| grab_throw | 2.10 | hold / stance | 0.62 (lets go) |
| grab_throw_up | 2.00 | hold / stance | 0.58 (lets go) |
| grab_release | 1.40 | hold / stance | 0.36 (lets go) |
| grab_escape | 1.70 | hold / stance | 0.10 (breaks free) |

These times live in `GRIPS` in the exporter, which also solves the palm position on every tick (`PALM`).
Check with `python scripts/check_melee.py grab` (it also compares the shared seams).

## Block library

`python scripts/block.py --save` rebuilds these 10 clips. Run it after `melee.py`. The model itself has no blocks: the
exporter hangs one on each hand, and the game shows them with `infected:blocks` (one bit per hand: upper right, upper left,
lower right, lower left) and `infected:block_look`.

| Clip | Seconds | Starts / ends on | Blocks at |
|---|---:|---|---|
| block_pickup | 1.30 | stance / one | torn out 0.74 (upper right) |
| block_hold | 0.80 loop | one / one | |
| block_throw | 1.70 | one / stance | let go 0.47 |
| block_crush | 1.90 | one / stance | crushed 0.63 |
| block_pickup_quad | 1.60 | stance / four | torn out 0.88 |
| block_hold_quad | 1.00 loop | four / four | |
| block_throw_barrage | 2.80 | four / stance | 0.40, 0.90, 1.40, 1.90 |
| block_throw_all | 2.20 | four / stance | all at 0.67 |
| block_shield | 1.80 | four / four | guard from 0.20, thrust at 1.27 |
| block_release | 1.50 | four / stance | dropped 0.13 |

These times live in `TOSSES` in the exporter, block looks in `LOOKS`. Check with `python scripts/check_melee.py block`.
Saving leaves out keyframe ids, which Blockbench recreates, to stay under Blocksmith's file size limit.

## Ender and void library

`python scripts/void.py --save` rebuilds these 15 clips. Run it after `melee.py`. Effects are particles; the clips only pose.

| Clip | Seconds | Starts / ends on | Effect at |
|---|---:|---|---|
| ender_charge_start | 0.90 | stance / charge | gathers from 0.40 |
| ender_charge_loop | 0.60 loop | charge / charge | |
| ender_blast | 1.80 | charge / stance | orb leaves at 0.37 |
| ender_barrage | 2.50 | charge / stance | 8 bolts, every 0.20 from 0.30 |
| void_beam_start | 1.20 | stance / beam | mouth open and aimed at 1.07 |
| void_beam_loop | 1.00 loop | beam / beam | beam all the time |
| void_beam_end | 1.90 | beam / stance | none (opening) |
| gravity_pull | 2.10 | stance / stance | drags 0.47 to 1.37 |
| gravity_push | 1.80 | stance / stance | 0.57 |
| void_vortex_start | 1.20 | stance / vortex | opens at 0.83 |
| void_vortex_loop | 1.20 loop | vortex / vortex | drags all the time |
| void_vortex_end | 1.90 | vortex / stance | collapses at 0.43 |
| summon_minions | 2.30 | stance / stance | 1.10 |
| ender_scream | 2.40 | stance / stance | 0.70, 1.20, 1.70 |
| void_explosion | 3.00 | stance / stance | 1.50 |

These times and the energy points live in `CASTS` in the exporter. Check with `python scripts/check_melee.py void`.

## Damage reaction library

`python scripts/react.py --save` rebuilds these 17 clips. Run it after `melee.py`.

| Clip | Seconds | Starts / ends on | Moment |
|---|---:|---|---|
| hurt_front, hurt_back, hurt_left, hurt_right | 0.70 | stance / stance | named after the side that was hit |
| knockback | 1.40 | stance / stance | lands 0.33 |
| stagger_light | 1.30 | stance / stance | |
| stagger_heavy | 2.30 | stance / stance | hands hit the ground 0.67 |
| stun_start | 1.30 | stance / stun | drops 0.93 |
| stun_loop | 1.80 loop | stun / stun | |
| stun_end | 1.60 | stun / stance | roars 0.87 |
| guard_start | 0.40 | stance / guard | |
| guard_loop | 1.00 loop | guard / guard | |
| guard_hit | 0.40 | guard / guard | |
| guard_counter | 1.50 | guard / stance | shove 0.30 |
| guard_break | 1.40 | guard / stun | drops 0.97, continue with stun_loop |
| spell_break | 1.60 | stance / stance | bursts 0.17 |
| water_hurt | 1.40 | stance / stance | stamps 0.13, 0.37, 0.60 |

These times live in `BEATS` in the exporter. Check with `python scripts/check_melee.py react`.

## Phase and death library

`python scripts/phase.py --save` rebuilds these 3 clips. Run it after `react.py`.

| Clip | Seconds | Starts / ends on | Moments |
|---|---:|---|---|
| enrage | 2.80 | stance / stance | roar 1.00 (phase 2, 60% health) |
| awaken | 3.80 | stance / stance | rises, blast 2.30, lands 3.03 (phase 3, 30% health) |
| death | 5.80 | stance / folded into nothing | flickers 0.90, 1.88, 3.34; knees 2.37; light 3.70; gone 5.10 |

These times live in `BEATS` in the exporter, which also writes the death timer into the server entity and one texture
per phase (`skins()`: burning crystals, then void light in the armor). Check with `python scripts/check_melee.py phase`.

## Sounds and balance

`python scripts/render_enderman_audio.py` synthesizes every `infected.mutant.ender_*` sound (`BANK` lists length, variations
and level) and leaves the other bosses' samples alone; `--preview FILE.wav` also writes one of each into a single clip.
Samples are authored at their final pitch. A playing sound cannot be stopped, so `ender_beam` and `ender_vortex` are one
clip loop long and are retriggered per loop. In `enderman.js` the voice goes through `voice()`, which lets only a stronger
cry cut into a weaker one; everything else uses `cry()` or `noise()`. The build fails on missing and on unused sounds.

`scripts/test_enderman_balance.cjs` lets the real boss scripts fight each other. `COUNTS=100 ONLY=golem,archer node
scripts/test_enderman_balance.cjs` prints win rates, times and damage per second over 100 seeds. Fights: `golem`,
`golem_duel`, `archer`, `archer_duel`, `zombie_boss` (a stand-in), `zombies_12`, `iron_golems_3`, `iron_golems_6`. The target
is an even fight with the golem and a costly win over the smaller archer.

## Showing everything

A director in `enderman.js` (`SHOW`) alternates two kinds of rounds. A close round teleports in next to the target, with a
teleport strike or `teleport_behind` straight into a combo, and stays for 4-5 attacks. A round from afar picks an attack from
`offers()`, teleports to the distance that attack works best at, and makes 2 attacks. Dodges and phase-3 follow-ups continue
the current round. `s.shown` counts every attack when its first blow lands or its shot leaves; `fresh()` makes seen ones rarer,
so a fight works through the whole list. `TOY` weakens its blows on a rival boss it is clearly beating, so that short fights
last longer. `SHOW=1 node scripts/test_enderman_balance.cjs` prints the shares of screen time and the kinds of attack per fight.
Grabs only work on mobs with at most `GRAB.maxHp` health, summoning is off in duels.

## AI

`foe_sense.js` reads any opponent of any add-on from outside: charges, leaps, a turned back, standing still, projectiles on
their way, and the reach, power, rhythm, windup and recovery of its blows, learned per entity type from the hits it lands.
`rival_tells.js` adds what the poses of our own bosses mean; a new boss of ours only needs a table there.
`enderman.js` turns the resulting signs into `evade()` (blink, sidestep, parry) and `punish()` (blink in, heavy blows);
chances and reaction times are in `READ`. `pickBlow()` weighs damage against time, crowd, the opening and how often each
clip has landed lately (`PICK`). `BLIND=1` in front of the balance sweep switches the reading off for comparison.
`scripts/stranger_bosses.cjs` holds stand-ins for bosses of other add-ons, used by `scripts/test_enderman_ai.cjs`.

## Minecraft export

From the repository root, after changing the model or clips:

    python scripts/export_enderman.py
    python scripts/build_addon.py

The exporter skips `rig_test`, thins redundant keys (0.04 degrees), keeps both values of split keys, marks the
eyes and throat as glowing, and solves fist and foot contact points into `enderman_clips.js`.
Contact times live in `CUES` in the exporter: update them when a strike's timing changes.
Damage, reach, knockback and combos are at the top of `addon/Infected Mutants BP/scripts/enderman.js`.

In game, `/scriptevent infected:enderman_play hammer_fist` repeats any clip on every loaded Mutant Enderman.
`/scriptevent infected:enderman_play off` resumes the fight.
