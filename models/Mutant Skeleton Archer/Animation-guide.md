# Mutant Skeleton Archer animation guide

The Blockbench project contains 63 editable clips. The matching Bedrock animation file goes in the resource pack's animations folder. Register the full animation names in the client entity. Each short name below uses the prefix `animation.mutant_skeleton_archer.`. Times below are local to the clip in seconds.

## Controller plan

- Play one full-body pose at a time. Blend over about 0.10 to 0.18 seconds for movement transitions. The attack clips already include their own preparation and recovery. For moving attacks, mask the leg and pelvis tracks from the attack layer before combining with locomotion.
- Enter combat with aggro, then combat_idle. For a regular shot use aim, aim_hold, shoot, reload, then combat_idle. Use short or zero blends at the shot and reload handoff to keep the bolt hidden until loading. Charged_shot, multi_shot and arrow_rain start in combat stance and end unloaded. Follow each with reload.
- Use stagger followed by recover. Choose either death or death_explode, and keep the entity visible through the final frame. The falling weapon and scattered pieces belong to the animated mesh. No item entities are created.
- Walk, run, strafe and turns are in place. Drive travel, facing, jumps, swimming, knockback and backward leaps with entity movement. Use jump, fall and land at takeoff, descent and ground contact. Spawn starts below the surface.
- Look_at_target uses the Bedrock target pitch and yaw queries. The preview substitutes a moving target. Reduce this layer during authored head turns. Use the final seven clips as optional layers. Avoid stacking a layer on a bone already animated by the active action. Crossbow_string is a standalone demonstration of the string cycle. The attack clips already move the string.
- The video repeats short actions for visibility. Each attack plays once in the model. The preview uses the archer mesh only. The separate projectile, AI, sounds, hit detection, effects and despawn timer belong in the future add-on.

## Motion and rebuild

- Combat clips use a split stance: left foot ahead, right foot braced. Feet are planted in world space and solved against the moving pelvis, so hips can shift and rotate without sliding. Pelvis rotation is keyed in most clips.
- Attacks read as anticipation, a two or three frame snap, overshoot and settle. Shots leave on the level, aimed pose. Recoil peaks about 0.04 s later, so gameplay cues are unchanged.
- Curves are baked to linear keys. Edit the poses in scripts and rebuild instead of adding easing in Blockbench.
- Run `sh scripts/build_all.sh` to regenerate all 63 clips and validate them. Run `python scripts/rail_table.py` for the harpoon rail table, then `scripts/export_skeleton.py` from the workspace. Shared poses, leg solving and recoil live in `scripts/kit.py`.
- The preview videos were rendered from the earlier set of motions.

## Gameplay timing

| Clip | Seconds | Suggested behavior |
| --- | --- | --- |
| shoot | 0.10 | Launch one arrow |
| charged_shot | 1.97 | Launch a charged arrow |
| multi_shot | 0.54, 0.85, 1.16 | Launch three arrows |
| arrow_rain | 1.14, 1.48, 1.82, 2.16, 2.50 | Launch five arrows upward |
| reload | 0.88, 1.31 | Quiver handoff, then bolt seated |
| melee_punch | 0.31 | Check fist hit |
| crossbow_bash | 0.45 | Check weapon hit |
| kick | 0.36 | Check kick and push target |
| leap_backward | 0.24 | Apply backward impulse |
| death_explode | 0.58 | Start debris effect |

Trigger the projectile from the behavior pack once per release. Align events to the nearest server tick. Start the planned five-second cleanup timer when the separate arrow embeds in a block. These timings are cues for integration, not executable events.

## Bolt Storm

Watch [the separate preview](renders/Bolt-storm.mp4) for four cycles, eight releases and the recovery. The attached bolt is hidden throughout firing and recovery. Projectile spawning and effects are handled separately in gameplay.

| Clip | Seconds | Playback | Cue |
| --- | --- | --- | --- |
| `bolt_storm_start` | 0.90 | hold_on_last_frame | Brace and raise from combat_idle, no release |
| `bolt_storm_loop` | 0.30 | loop | Release at 0.00 and 0.15 s, ticks 0 and 3 of each six-tick cycle |
| `bolt_storm_end` | 1.00 | hold_on_last_frame | Final kick and shudder, no extra release, then reload |

Start the first projectile at tick 18 from windup. For N cycles spawn 2N shots spaced three ticks apart. Switch to recovery at tick 18 + 6N before firing another shot. Avoid a crossfade at the shot boundaries. The hand feeds once per pair. The independent torso sway is gated to zero at release.

In the firing pose the right-hand rail exit is 12.77 units right, 35.16 up and 43.73 forward from Root. The loaded tip would extend 51.80 forward. Use a clear spawn anchor 12.77 right, 35.16 up and 53.80 forward (Blockbench +12.77, +35.16, -53.80 or Bedrock geometry -12.77, +35.16, -53.80). Divide by 16, multiply by render scale and rotate with actor facing. Check the path to avoid spawning through walls. The projectile pivot is just behind its tip. Use the full actor sweep in gameplay.

## Original 46-clip reel index

| Start | Clip | Length | Playback |
| --- | --- | --- | --- |
| 00:00.00 | `idle` | 4 s | loop |
| 00:04.04 | `walk` | 1.2 s | loop |
| 00:06.54 | `run` | 0.8 s | loop |
| 00:09.04 | `walk_backward` | 1.35 s | loop |
| 00:11.79 | `strafe_left` | 1 s | loop |
| 00:13.88 | `strafe_right` | 1 s | loop |
| 00:15.96 | `turn_left` | 0.9 s | loop |
| 00:17.88 | `turn_right` | 0.9 s | loop |
| 00:19.79 | `jump` | 0.6 s | hold |
| 00:21.67 | `fall` | 0.85 s | loop |
| 00:24.29 | `land` | 0.58 s | once |
| 00:26.17 | `swim` | 1.55 s | loop |
| 00:29.33 | `look_at_target` | 1 s | loop |
| 00:32.54 | `aggro` | 1.2 s | hold |
| 00:35.04 | `combat_idle` | 2.5 s | loop |
| 00:37.58 | `aim` | 0.7 s | hold |
| 00:39.83 | `aim_hold` | 1 s | loop |
| 00:41.92 | `shoot` | 0.4 s | hold |
| 00:43.29 | `reload` | 1.8 s | hold |
| 00:45.12 | `charged_shot` | 2.5 s | hold |
| 00:47.67 | `multi_shot` | 1.5 s | hold |
| 00:50.75 | `arrow_rain` | 3 s | hold |
| 00:53.79 | `melee_punch` | 0.7 s | once |
| 00:56.04 | `crossbow_bash` | 0.9 s | once |
| 00:57.96 | `kick` | 0.8 s | once |
| 01:00.46 | `leap_backward` | 1.05 s | once |
| 01:02.62 | `hurt` | 0.35 s | once |
| 01:03.75 | `knockback` | 0.75 s | once |
| 01:06.12 | `stagger` | 1.5 s | hold |
| 01:09.21 | `recover` | 0.8 s | once |
| 01:11.71 | `spawn` | 3 s | once |
| 01:14.75 | `roar` | 1.85 s | once |
| 01:16.62 | `idle_look_around` | 4.8 s | once |
| 01:21.46 | `idle_adjust_crossbow` | 2.7 s | once |
| 01:24.21 | `idle_bone_crack` | 2.3 s | once |
| 01:26.54 | `enrage` | 2.25 s | once |
| 01:28.83 | `victory` | 2.6 s | once |
| 01:31.46 | `death` | 2.5 s | hold |
| 01:34.00 | `death_explode` | 2.05 s | hold |
| 01:36.08 | `quiver_sway` | 1.2 s | loop |
| 01:38.58 | `armor_sway` | 1.2 s | loop |
| 01:41.08 | `rib_movement` | 3.6 s | loop |
| 01:44.71 | `jaw_movement` | 1.4 s | loop |
| 01:47.62 | `finger_movement` | 3.2 s | loop |
| 01:50.88 | `crossbow_string` | 0.65 s | once |
| 01:53.00 | `weapon_sway` | 3 s | loop |

## Harpoon Chain

[Preview with simulated target and wall anchor](renders/Harpoon-chain.mp4). The archer stays in place in the source clips. Gameplay supplies the projectile, chain, target pull, slam damage and zip movement. The rig uses its existing Bolt for the windup. Use the separate heavier model on release.

| Clip | Seconds | Playback | Cue |
| --- | --- | --- | --- |
| `harpoon_shot` | 1.00 | hold_on_last_frame | From combat_idle, seat at 0.33, fire once at 0.65 (tick 13). Hide Bolt from release. |
| `harpoon_reel` | 0.50 | loop | Ten ticks per haul. Pull hardest near 0.25. No projectile releases. |
| `harpoon_yank` | 0.80 | hold_on_last_frame | Lift at 0.32, slam at 0.55 (tick 11), release line and transition to reload. |
| `harpoon_zip` | 0.90 | hold_on_last_frame | Alternate wall branch. Launch at 0.12, release line near 0.73, brace at 0.75, then reload. |

Use right, up, forward relative to Root. Divide by 16 and apply entity scale and facing. Negate forward for Blockbench Z. Negate right as well for Bedrock geometry X. Rail exit at release is (4.19, 34.41, 39.30). Spawn the harpoon's tip pivot at (4.19, 34.41, 47.86) to clear the visible bolt tip, with a wall obstruction test. The rear travels through the rail during launch. For dynamic attachment transform the rest-space point (15.2, 5.47, -5.2) by the Crossbow bone and its ancestors in Blockbench space.

| Reel time | Right | Up | Forward |
| --- | --- | --- | --- |
| 0.000 | 3.30 | 33.61 | 39.74 |
| 0.050 | 6.80 | 37.04 | 36.90 |
| 0.100 | 10.60 | 42.35 | 30.21 |
| 0.150 | 11.54 | 46.24 | 21.70 |
| 0.200 | 9.95 | 48.01 | 15.23 |
| 0.250 | 8.24 | 48.54 | 12.82 |
| 0.300 | 8.21 | 48.33 | 15.62 |
| 0.350 | 8.79 | 46.68 | 22.24 |
| 0.400 | 8.03 | 42.65 | 30.60 |
| 0.450 | 5.27 | 37.12 | 37.08 |
| 0.500 | 3.30 | 33.61 | 39.74 |

`HARPOON_CFG` in archer.js holds the rail for every tick of the shot recoil, reel and yank. At slam the rail is (17.65, 11.08, 47.17). In flight during zip it is (13.57, 44.86, 56.87). Both new models have one root bone. The harpoon faces local -Z. Its rear eyelet is at local (0, 0, +30). The chain tile extends from 0 to -8 on Z. Repeat at 8 model units (0.5 block at unit scale) with no extra alternating rotation. Clamp negative line lengths to zero and omit segments until the eye clears the rail.

## Moving and quick fire

[Strafe and run preview](renders/Moving-fire.mp4) and [standing preview](renders/Quick-fire.mp4). All six clips hold their last frame. The timing below starts at the beginning of each individual clip.

| Clip | Length | Cue in seconds |
| --- | --- | --- |
| aim_upper | 0.45 | Raise from the ready stance and hold level |
| shoot_upper | 0.30 | Release at 0.10 (tick 2), then reload_upper |
| rapid_shot_upper | 0.90 | From ready, release at 0.15, 0.40 and 0.65 (ticks 3, 8 and 13), then reload_upper |
| reload_upper | 1.00 | Bolt handoff 0.50, seated 0.75. The quiver arrows remain unkeyed. |
| shoot_quick | 0.45 | From combat_idle, release at 0.25 (tick 5), then reload_fast |
| reload_fast | 1.00 | Handoff 0.50, seated 0.75. Ends in combat_idle. |

Use the optional companion export `exports/moving_lower.animation.json` for the five masked movement loops. Their names use the same prefix followed by walk_lower, run_lower, walk_backward_lower, strafe_left_lower or strafe_right_lower. Swap the normal gait for its masked version during upper fire. Keep gait time continuous. Run the masked gait and upper action at weight 1 with additive blending. The masked gait retains the leg and pelvis curves, including pelvis rotation. A Spine track cancels that rotation so the aim stays level, and shoulder translation is added to cancel 35% of lateral sway and 55% of vertical bob. Do not play the original full-body gait simultaneously. Blend into the moving stance briefly before the first release. Do not crossfade across release or handoff. Suppress look_at_target and weapon_sway during firing for exact muzzle alignment. For target tracking, rotate the entity or apply head-only tracking after excluding Chest.

| Release | Right | Up | Forward |
| --- | --- | --- | --- |
| shoot_upper | 11.010 | 42.889 | 44.457 |
| rapid_shot_upper, all three | 13.055 | 36.519 | 38.185 |
| shoot_quick | 9.283 | 36.744 | 43.330 |

Rail exits are in model units relative to Root before gait. During moving fire add 0.65 times the current pelvis right offset and 0.45 times its up offset. The Bedrock pelvis position X has the opposite sign from right. If phase is unavailable, subtract 1.80 up for run or 1.30 up for other gaits. Divide by 16, apply render scale and facing. The attached Bolt disappears at the first release and stays hidden until the handoff. Gameplay supplies all projectiles.

## Deadeye Execution

All four clips hold their final frame. The escape follows kick. Gameplay supplies travel and jump height. Blend briefly when entering the kneeling aim directly from standing.

| Clip | Duration | Timing |
| --- | --- | --- |
| deadeye_escape | 1.10 s | Take off at tick 5 and land at tick 16, then enter deadeye_aim |
| deadeye_aim | 2.00 s | Kneeling charge into deadeye_fire |
| deadeye_fire | 0.65 s | Release at tick 1, then reload_fast |
| deadeye_point | 0.90 s | From combat_idle, release at tick 7, then reload_fast |

Rail exits relative to Root in right, up, forward model units are (1.474, 24.149, 41.639) for fire and (-0.409, 36.953, 61.761) for point. Both fire straight ahead. Check the path to the rail for close targets before spawning the projectile.

## Scatter and Marrow snap

`scripts/scatter.py` makes these three clips and runs last in `build_all.sh`. Gameplay moves the entity; the clips only pose it.

| Clip | Duration | Timing |
| --- | --- | --- |
| scatter_burst | 0.60 s | Falls into a heap by 0.33. The heap may slide from tick 4 |
| scatter_form | 0.70 s | Pieces fly back up, standing by 0.44, then shoot_quick |
| marrow_snap | 0.95 s | The fingers snap at tick 9. Shards around a rival start inward at tick 5 |

The bolts stuck in our bosses and the circling shards come from `scripts/marrow_bolts.py` in the project root. Run it again after a boss's model or the bolt changes.
