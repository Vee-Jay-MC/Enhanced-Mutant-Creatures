# Mutant Iron Golem motion library

Open the model in Blockbench's Animate tab. Clip names use the prefix `animation.mutant_iron_golem.`. The 144 clips replace the old combined mechanisms preview. Times below are source times. The pack applies playback rates from scripts/export_golem.py and generates matching gameplay cues.

## Body

Use one body clip at a time. Play spawn into idle. The three idle variations start and end at idle's first frame. Aggro ends at combat_idle's first frame. Disengage returns to idle. For idle_vent, open the shutters and trigger exhaust_pressure at 0.42 seconds. For spawn, hold furnace_close until ignition and open the shutters as the head rises.

Walk and run each have start and stop clips matching phase zero. Advance the entity as the gait plays. Each stride covers four times the authored half-step in model units. At 16 units per block and normal scale, use the following speeds or scale playback to distance traveled.

| Clip | Seconds per cycle | Blocks per cycle |
| --- | ---: | ---: |
| walk | 1.60 | 1.75 |
| run | 0.90 | 2.50 |
| combat_walk | 1.30 | 1.50 |
| walk_backward | 1.60 | 1.25 |
| strafe_left / strafe_right | 1.30 | 0.875 |

For turn_left and turn_right drive entity yaw uniformly through 90 degrees in 0.65 seconds. Turn_180 pivots left in one second. The feet counter-rotate against that motion. Blend fall into land_light or land_heavy on contact. Start with 0.10–0.15 second blends between unmatched body poses and shorten the landing blend to preserve impact.

## Machinery

Layer mechanisms over the body. Use one clip at a time per shared bone and channel.

- Choose engine_idle or engine_combat. Use exhaust_pressure in place of exhaust_idle during a release.
- Trigger pistons on arm effort and shoulder_suspension on impacts. The piston stroke is authored, with no live elbow constraint.
- Furnace shutters rest open. Use furnace_open, furnace_close or furnace_pulse exclusively. Pulse changes the visible aperture. Emissive brightness requires a material or texture effect.
- Saw_start accelerates from rest into saw_active. Saw_stop decelerates from active to rest. Saw_idle runs slower. Switch at lap boundaries to keep link positions continuous. Avoid crossfading link transforms at unrelated phases.
- Cannon_recoil and cannon_reload share the barrel. Turret_scan and turret_track share yaw and pitch. Tracking is an authored forward aim pose. Replace the fixed target angles with live aim values during integration. Trigger turret_recoil and ammo_feed together per shot.
- Hand_open and hand_close hold their final poses. The resting hand is closed.

The shoulder gun recoils at TurretBase so live yaw and pitch remain independent. The barrel slides back 3.3 model units. Rounds travel 4.2 blocks per tick.

The exported rampage_kick holds the knee through 0.25 seconds, strikes at tick 7 and returns to guard at tick 17. The boot trail and hit point follow the exported right foot.

## Basic melee

Each attack starts at the first combat_idle pose. Play one full-body attack, then melee_recover (0.40 s) to return to combat_idle. To chain attacks, blend from guard into the next windup over roughly 0.08 seconds and skip the standalone recovery. Keep the hand closed. The fist attacks fold the saw mount away from the contact path.

| Clip | Duration (s) | Contact (s) | Tick at 20 Hz |
| --- | ---: | ---: | ---: |
| punch_left | 1.05 | 0.50 | 10 |
| punch_heavy | 1.50 | 0.80 | 16 |
| backhand | 1.10 | 0.50 | 10 |
| uppercut | 1.30 | 0.65 | 13 |
| cannon_bash | 1.15 | 0.55 | 11 |
| shoulder_bash | 0.95 | 0.45 | 9 |
| stomp_left | 1.20 | 0.65 | 13 |
| stomp_right | 1.20 | 0.65 | 13 |
| ground_slam | 1.80 | 1.05 | 21 |

Each attack coils, accelerates into contact with the hips ahead of the arm, then overshoots. Never ease to zero speed at the contact key; that is what makes a hit look weak. Contact times are measured from the start of each clip at normal speed; the add-on plays melee about twice as fast (RATE in scripts/export_golem.py). Trigger damage once per strike. The slam leaps and holds the fists down through 1.20 seconds. Use the contact times in scripts/melee.py when integrating hit detection, sound and particles.

## Chainsaw

Start from combat_idle with saw_rev. Chain any combination of saw_slash_horizontal, saw_slash_reverse, saw_slash_vertical, saw_thrust and saw_spin. They all return to the same raised guard. The saw bar slides out of its mount for the whole sequence, furthest on the thrust, and retracts in saw_recover. For sustained cutting, run saw_grind_start, repeat saw_grind_loop and finish with saw_grind_end. Exit the guard with saw_recover.

The chain motor is independent. Run saw_active during cutting and switch motor states at a lap boundary. The 0.8 s grind cycle matches one active lap. The 1.8 s spin turns Root through a complete revolution. Keep entity yaw stable for this move. End at the equivalent zero yaw without blending Root through a reverse turn.

## Cannon and turret

All cannon clips are full-body kneeling poses: right knee down, left hand under the gun, barrel level. Play cannon_raise, cannon_aim, then cannon_fire, cannon_burst or the cannon_charge clips, and stand with cannon_lower or cannon_overheat. cannon_reload_body stays on the knee. Every shot kicks the barrel, both shoulders and torso; the charged shot throws the gun up and the body back. The add-on pitches both shoulders together (`infected:aim_pitch`) so the gun follows the target and the hand stays on it. scripts/brace.py solves the two-handed hold; its result is AIM in scripts/combat.py.

The turret moves from park through turret_activate and turret_lock. Use turret_fire or turret_burst over the locked pose. turret_reload and turret_overheat return to lock. turret_deactivate parks it. Stop the fixed lock pose when replacing it with live targeting. Firing clips already include kick and feed. Avoid stacking the duplicate mechanism tracks. Use cannon_reload with cannon_reload_body.

## Reactions

Use one hurt overlay per hit. Choose light, front, back, left, right, furnace, cannon or saw with the hurt_ prefix. Furnace hits control both shutters. stagger_light, stagger_heavy, knockback and attack_interrupt are full-body clips with combat stance endpoints. Blend from the interrupted action into the chosen response. Stun_start leads to stun_loop, then stun_end.

## Signature abilities

- Play rampage_windup and rampage_start before rampage_loop. Advance 2.5 blocks per 0.7 s loop at normal scale. Exit to rampage_impact or rampage_wall_crash, then rampage_recover. Blend into impact if the collision occurs between strides.
- Play crusher_crouch, crusher_launch, crusher_airborne, crusher_descend, crusher_impact and crusher_recover. Move the entity through the jump in gameplay. Time descent to finish at ground contact.
- Start grab_reach. On success, use grab_close, grab_lift and grab_hold. grab_crush returns to hold. Release with grab_throw or grab_slam. On failure, branch from reach to grab_miss. End either path with grab_recover. Grip clips own all finger tracks. Attach the victim to Hand_L during gameplay.
- Play overload_start, overload_charge, overload_release, overload_vent and overload_recover. Give this sequence exclusive shutter control.
- Play barrage_deploy, barrage_aim, barrage_fire_loop, barrage_finish and barrage_recover. The loop already includes both weapon mechanisms.

### Event cues

Times are seconds from each clip start. Event cues are integration notes. The model does not apply damage, spawn projectiles or move another entity.

| Clip | Cue | Seconds |
| --- | --- | --- |
| saw_slash_horizontal / saw_slash_reverse | Cut | 0.55 / 0.45 |
| saw_slash_vertical / saw_thrust | Cut | 0.85 / 0.50 |
| cannon_fire / cannon_charged_fire | Shell | 0.10 |
| cannon_burst | Shells | 0.10, 0.55, 1.00 |
| turret_fire / turret_burst | Shots | 0.00 / 0.00, 0.20, 0.40 |
| rampage_impact / crusher_impact | Impact | 0.10 / 0.15 |
| grab_close / grab_crush | Grip / squeeze | 0.15 / 0.40 |
| grab_throw / grab_slam | Release | 0.40 / 0.50 |
| overload_release | Blast | 0.15 |
| barrage_fire_loop | Cannon | 0.10, 0.90 |
| barrage_fire_loop | Turret | 0.48, 0.68, 1.28, 1.48 |

## Phases and shutdown

Use enrage_start, enrage_powerup and enrage_end to enter overdrive_idle. Blend into overdrive_run for pursuit. Use critical_transition to enter critical_idle. Both critical_malfunction and emergency_vent return to that idle. Phase thresholds, furnace lighting, sparks, steam and audio are gameplay or resource-pack work.

Fade out independent controllers as death_start takes priority. Follow with death_malfunction, death_kneel, death_shutdown, death_collapse, death_settle and death_hold. The first six clips total 5.35 seconds. Hold the last pose until removal. Keep the root height correction when exporting. It uses the cube geometry to place the wreck on a level floor.

## Rebuild and checks

From this model directory, run `python -B scripts/build.py` to regenerate the model and texture from source. This replaces manual edits. Refresh Blocksmith after rebuilding. Run `python -B scripts/verify.py` to validate the atlas, rig, tracks, loops, selected pose transitions, saw links and body floor clearance and refresh the comparison and mechanism sheets.

To look at chosen clips without rebuilding, run `python -B scripts/sheet.py out.png punch_heavy@35@0,.4,.8,1.2` (clip, view angle, times).
