import { world, system, EntityDamageCause, GameMode } from "@minecraft/server";

import { updateSlam, interruptSlam, isSlamDamage } from "./slam.js";
import { updateVortex, cancelVortex, isVortexDamage } from "./vortex.js";
import { updateBarrage, cancelBarrage } from "./barrage.js";

const BOSS_ID = "infected:mutant_zombie";
const PROJ_ID = "infected:crystal_projectile";
const DIMENSIONS = ["overworld", "nether", "the_end"];

// Cooldowns & active state keyed by entity ID
const throwCooldownUntil = new Map();
const teleportCooldownUntil = new Map();
const activeThrows = new Set();
const activeTeleports = new Set();
const activeProjectiles = new Map();
const splashedProjectiles = new Map();
const recentMeleeStrike = new Map();
const crystalSplashTargets = new Map();
const pendingMeleeHits = [];
let meleeFlushScheduled = false;

function isValidTarget(entity) {
    try {
        if (!entity || !entity.isValid()) return false;
        if (entity.typeId === BOSS_ID || entity.typeId === PROJ_ID) return false;
        if (entity.typeId === "minecraft:player") {
            const gm = entity.getGameMode?.();
            if (gm === GameMode.creative || gm === GameMode.spectator) return false;
            return true;
        }
        const tf = entity.getComponent("minecraft:type_family");
        if (!tf) return false;
        if (tf.hasTypeFamily("mutant_zombie") || tf.hasTypeFamily("inanimate")) return false;
        return tf.hasTypeFamily("mob");
    } catch {
        return false;
    }
}

function safeKnockback(entity, dx, dz, horiz, vert, impulseHorizScale = 0.28, impulseVertScale = 0.92, clearFirst = true) {
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    // Players cannot use applyImpulse() in Bedrock; use applyKnockback().
    // Non-player mobs (including 100% knockback-resistant Iron Golems, Wardens, Ravagers)
    // use clearVelocity() + applyImpulse() so boss hits always launch them cleanly.
    if (entity.typeId !== "minecraft:player" && typeof entity.applyImpulse === "function") {
        try {
            if (clearFirst && typeof entity.clearVelocity === "function") {
                entity.clearVelocity();
            }
            entity.applyImpulse({
                x: nx * horiz * impulseHorizScale,
                y: vert * impulseVertScale,
                z: nz * horiz * impulseHorizScale,
            });
            return;
        } catch {
            // Fall through to applyKnockback if entity rejects applyImpulse
        }
    }
    try {
        entity.applyKnockback(nx, nz, horiz, vert);
    } catch {
        try {
            entity.applyKnockback({ x: nx * horiz, z: nz * horiz }, vert);
        } catch {
            // Ignore entities that cannot receive knockback
        }
    }
}

function faceTarget(boss, targetLoc) {
    try {
        const loc = boss.location;
        const dx = targetLoc.x - loc.x;
        const dz = targetLoc.z - loc.z;
        const yaw = (-Math.atan2(dx, dz) * 180) / Math.PI;
        boss.setRotation({ x: 0, y: yaw });
    } catch {
        // Ignore if entity became invalid
    }
}

function hasClearThrowLine(dim, origin, targetPos) {
    const dx = targetPos.x - origin.x;
    const dy = targetPos.y - origin.y;
    const dz = targetPos.z - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1.2) return true;
    const dir = { x: dx / dist, y: dy / dist, z: dz / dist };
    try {
        const hit = dim.getBlockFromRay(origin, dir, {
            maxDistance: Math.max(1, dist - 1.0),
            includePassableBlocks: false,
            includeLiquidBlocks: false,
        });
        return !hit;
    } catch {
        return true;
    }
}

function findThrowTarget(boss) {
    const dim = boss.dimension;
    const bLoc = boss.location;
    const eyeOrigin = { x: bLoc.x, y: bLoc.y + 3.1, z: bLoc.z };

    let candidates;
    try {
        candidates = dim.getEntities({
            location: bLoc,
            maxDistance: 22,
            excludeFamilies: ["mutant_zombie", "inanimate"],
        });
    } catch {
        return null;
    }

    let bestTarget = null;
    let bestScore = Infinity;

    for (const e of candidates) {
        if (!isValidTarget(e)) continue;
        const tLoc = e.location;
        const dx = tLoc.x - bLoc.x;
        const dy = tLoc.y - bLoc.y;
        const dz = tLoc.z - bLoc.z;
        const horiz = Math.hypot(dx, dz);
        const dist = Math.hypot(dx, dy, dz);

        // Trigger on pillared/elevated targets (anti-tower) OR mid/long-range targets outside slam range
        const isTowering = dy >= 2.2 && dist <= 19;
        const isRanged = horiz >= 7.0 && dist <= 22;
        if (!isTowering && !isRanged) continue;

        const aimPos = { x: tLoc.x, y: tLoc.y + 1.15, z: tLoc.z };
        if (!hasClearThrowLine(dim, eyeOrigin, aimPos)) continue;

        // Prioritize players and towering targets
        let score = dist;
        if (e.typeId === "minecraft:player") score -= 6;
        if (isTowering) score -= 5;
        if (score < bestScore) {
            bestScore = score;
            bestTarget = e;
        }
    }
    return bestTarget;
}

function startCrystalThrow(boss, initialTarget, tick) {
    const bossId = boss.id;
    const enraged = Boolean(boss.getProperty("infected:enraged"));
    const cooldownTicks = enraged ? 70 : 110; // 3.5s enraged, 5.5s normal

    activeThrows.add(bossId);
    throwCooldownUntil.set(bossId, tick + cooldownTicks);

    faceTarget(boss, initialTarget.location);
    try {
        boss.triggerEvent("infected:start_throw");
    } catch {
        activeThrows.delete(bossId);
        return;
    }

    // Keep tracking target during step-back and coil hold (0.40s & 0.65s)
    system.runTimeout(() => {
        try {
            if (!boss.isValid() || !boss.getProperty("infected:throwing")) return;
            if (initialTarget.isValid()) faceTarget(boss, initialTarget.location);
        } catch {}
    }, 8);
    system.runTimeout(() => {
        try {
            if (!boss.isValid() || !boss.getProperty("infected:throwing")) return;
            if (initialTarget.isValid()) faceTarget(boss, initialTarget.location);
        } catch {}
    }, 13);

    // Release frame at t = 0.82s (16 ticks) synced to animation.mutant_zombie.throw
    system.runTimeout(() => {
        try {
            if (!boss.isValid()) return;
            if (boss.getProperty("infected:dying") || boss.getProperty("infected:roaring")) return;
            if (!boss.getProperty("infected:throwing")) return;

            const target = initialTarget.isValid() ? initialTarget : findThrowTarget(boss);
            if (!target || !target.isValid()) return;

            const dim = boss.dimension;
            const bLoc = boss.location;
            const tLoc = target.location;
            faceTarget(boss, tLoc);

            const dx0 = tLoc.x - bLoc.x;
            const dz0 = tLoc.z - bLoc.z;
            const horizLen = Math.hypot(dx0, dz0) || 1;
            const fwdX = dx0 / horizLen;
            const fwdZ = dz0 / horizLen;
            // Right-hand side perpendicular vector
            const rightX = -fwdZ;
            const rightZ = fwdX;

            // Spawn crystal out of the Mutant Zombie's right throwing hand
            let spawnLoc = {
                x: bLoc.x + fwdX * 1.25 + rightX * 0.55,
                y: bLoc.y + 3.15,
                z: bLoc.z + fwdZ * 1.25 + rightZ * 0.55,
            };
            try {
                const blk = dim.getBlock(spawnLoc);
                if (blk && !blk.isAir) {
                    spawnLoc = { x: bLoc.x, y: bLoc.y + 3.2, z: bLoc.z };
                }
            } catch {}

            const aimY = tLoc.y + 1.25;
            const dx = tLoc.x - spawnLoc.x;
            const dy = aimY - spawnLoc.y;
            const dz = tLoc.z - spawnLoc.z;
            const dist = Math.hypot(dx, dy, dz);

            const speed = enraged ? 2.25 : 1.85;
            const flightTicks = Math.max(4, Math.min(30, dist / speed));
            const gravity = 0.028;
            const velocity = {
                x: dx / flightTicks,
                y: Math.max(-1.1, Math.min(1.85, dy / flightTicks + 0.5 * gravity * flightTicks)),
                z: dz / flightTicks,
            };

            const flyYaw = (-Math.atan2(velocity.x, velocity.z) * 180) / Math.PI;
            const proj = dim.spawnEntity(PROJ_ID, spawnLoc);
            try {
                proj.setRotation({ x: 0, y: flyYaw });
                proj.setProperty("infected:fly_yaw", Math.max(-180, Math.min(180, flyYaw)));
            } catch {}
            const projComp = proj.getComponent("minecraft:projectile");
            if (projComp) {
                try {
                    projComp.owner = boss;
                } catch {}
                projComp.shoot(velocity, { uncertainty: 0.06 });
            }

            activeProjectiles.set(proj.id, {
                ownerId: bossId,
                enraged,
                expiresTick: system.currentTick + 140,
            });

            try {
                dim.playSound("block.amethyst_cluster.break", spawnLoc, { volume: 1.1, pitch: 0.65 });
                dim.playSound("mob.irongolem.throw", spawnLoc, { volume: 1.0, pitch: 0.75 });
                dim.spawnParticle("minecraft:mob_portal", spawnLoc);
            } catch {}
        } catch {
            // Entity removed or chunk unloaded
        }
    }, 16);

    // Finish animation at t = 1.55s (31 ticks)
    system.runTimeout(() => {
        activeThrows.delete(bossId);
        try {
            if (!boss.isValid()) return;
            if (boss.getProperty("infected:throwing")) {
                boss.triggerEvent("infected:finish_throw");
            }
        } catch {}
    }, 31);
}

function handleCrystalImpact(dim, hitLoc, projId, directHitEntityId) {
    if (projId && splashedProjectiles.has(projId)) return;
    if (projId) splashedProjectiles.set(projId, system.currentTick + 1400);

    const meta = activeProjectiles.get(projId);
    if (meta) activeProjectiles.delete(projId);

    try {
        dim.playSound("item.trident.hit_ground", hitLoc, { volume: 1.1, pitch: 0.72 });
        dim.playSound("block.amethyst_cluster.break", hitLoc, { volume: 1.0, pitch: 0.55 });
        dim.spawnParticle("minecraft:dust_plume", { x: hitLoc.x, y: hitLoc.y + 0.15, z: hitLoc.z });
        dim.spawnParticle("infected:slam_fist_impact", { x: hitLoc.x, y: hitLoc.y + 0.15, z: hitLoc.z });
        dim.spawnParticle("minecraft:mob_portal", { x: hitLoc.x, y: hitLoc.y + 0.3, z: hitLoc.z });
    } catch {}

    let owner = null;
    if (meta?.ownerId) {
        try {
            owner = world.getEntity(meta.ownerId);
        } catch {}
    }

    let nearby;
    try {
        nearby = dim.getEntities({
            location: hitLoc,
            maxDistance: 3.0,
            excludeFamilies: ["mutant_zombie", "inanimate"],
        });
    } catch {
        return;
    }

    const splashDmg = meta?.enraged ? 7 : 5;
    const pushQueue = [];
    for (const e of nearby) {
        if (!isValidTarget(e)) continue;
        const eLoc = e.location;
        const dx = eLoc.x - hitLoc.x;
        const dz = eLoc.z - hitLoc.z;

        try {
            e.addEffect(meta?.enraged ? "wither" : "poison", 70, { amplifier: 0, showParticles: true });
        } catch {}

        // Apply splash chip damage to nearby targets (avoid double-hitting the direct impact target)
        if (e.id !== directHitEntityId) {
            try {
                crystalSplashTargets.set(e.id, system.currentTick);
                const dmgOpts =
                    owner && owner.isValid()
                        ? { cause: EntityDamageCause.entityAttack, damagingEntity: owner }
                        : { cause: EntityDamageCause.magic };
                e.applyDamage(splashDmg, dmgOpts);
            } catch {}
        }

        // Queue knockback 1 tick after hit/splash damage so vanilla attack knockback never overwrites it
        pushQueue.push({ target: e, dx, dz });
    }
    if (pushQueue.length > 0) {
        system.run(() => {
            for (const item of pushQueue) {
                try {
                    if (!item.target.isValid()) continue;
                    safeKnockback(item.target, item.dx, item.dz, 2.6, 0.65, 0.36, 0.98, true);
                } catch {}
            }
        });
    }
}

function spawnRiftBurst(dim, loc, height = 2.0) {
    try {
        dim.spawnParticle("minecraft:mob_portal", { x: loc.x, y: loc.y + 0.5, z: loc.z });
        dim.spawnParticle("minecraft:mob_portal", { x: loc.x, y: loc.y + height * 0.65, z: loc.z });
        dim.spawnParticle("minecraft:dragon_breath_trail", { x: loc.x, y: loc.y + height * 0.5, z: loc.z });
    } catch {}
}

function isSpotClearForBoss(dim, bx, by, bz) {
    try {
        const ground = dim.getBlock({ x: bx, y: by - 1, z: bz });
        if (!ground || ground.isAir || ground.isLiquid) return false;

        // Check full 4-block vertical headroom across center + corners matching 2.1x3.9 collider
        const offsets = [
            [0, 0],
            [0.85, 0],
            [-0.85, 0],
            [0, 0.85],
            [0, -0.85],
        ];
        for (let dy = 0; dy < 4; dy++) {
            for (const [ox, oz] of offsets) {
                const blk = dim.getBlock({
                    x: Math.floor(bx + 0.5 + ox),
                    y: by + dy,
                    z: Math.floor(bz + 0.5 + oz),
                });
                if (!blk) return false;
                if (!blk.isAir) return false;
            }
        }
        return true;
    } catch {
        return false;
    }
}

function findBehindTargetSpot(dim, boss, target) {
    const tLoc = target.location;
    let fwdX = 0;
    let fwdZ = 1;
    try {
        const vd = target.getViewDirection();
        const len = Math.hypot(vd.x, vd.z);
        if (len > 0.05) {
            fwdX = vd.x / len;
            fwdZ = vd.z / len;
        } else {
            const dx = tLoc.x - boss.location.x;
            const dz = tLoc.z - boss.location.z;
            const dLen = Math.hypot(dx, dz) || 1;
            fwdX = dx / dLen;
            fwdZ = dz / dLen;
        }
    } catch {}

    // Strictly behind target first, then narrow flanking arcs if a wall blocks straight behind
    const behindX = -fwdX;
    const behindZ = -fwdZ;
    const anglesDeg = [0, 25, -25, 55, -55, 90, -90];
    const distances = [3.2, 4.2, 2.5];
    const yOffsets = [0, 1, -1, 2, -2];
    const baseY = Math.floor(tLoc.y);

    for (const deg of anglesDeg) {
        const rad = (deg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const dirX = behindX * cos - behindZ * sin;
        const dirZ = behindX * sin + behindZ * cos;

        for (const dist of distances) {
            const bx = Math.floor(tLoc.x + dirX * dist);
            const bz = Math.floor(tLoc.z + dirZ * dist);
            for (const dy of yOffsets) {
                const by = baseY + dy;
                if (isSpotClearForBoss(dim, bx, by, bz)) {
                    return { x: bx + 0.5, y: by, z: bz + 0.5 };
                }
            }
        }
    }
    return null;
}

function findTeleportCandidate(boss) {
    const dim = boss.dimension;
    const bLoc = boss.location;
    const enraged = Boolean(boss.getProperty("infected:enraged"));
    const minDist = enraged ? 6.5 : 9.0;

    let candidates;
    try {
        candidates = dim.getEntities({
            location: bLoc,
            maxDistance: 24,
            excludeFamilies: ["mutant_zombie", "inanimate"],
        });
    } catch {
        return null;
    }

    let best = null;
    let bestScore = Infinity;

    for (const e of candidates) {
        if (!isValidTarget(e)) continue;
        const tLoc = e.location;
        const dx = tLoc.x - bLoc.x;
        const dy = tLoc.y - bLoc.y;
        const dz = tLoc.z - bLoc.z;
        const dist = Math.hypot(dx, dy, dz);

        if (dist < minDist || dist > 24) continue;
        // Skip targets high up on narrow 1x1 towers (Crystal Throw handles those)
        if (dy >= 4.0) continue;

        const spot = findBehindTargetSpot(dim, boss, e);
        if (!spot) continue;

        let score = dist;
        if (e.typeId === "minecraft:player") score -= 8;
        if (score < bestScore) {
            bestScore = score;
            best = { target: e, spot };
        }
    }
    return best;
}

function startBehindTeleport(boss, target, initialSpot, tick) {
    const bossId = boss.id;
    const enraged = Boolean(boss.getProperty("infected:enraged"));
    const cooldownTicks = enraged ? 160 : 300; // 8s enraged, 15s normal

    activeTeleports.add(bossId);
    teleportCooldownUntil.set(bossId, tick + cooldownTicks);
    // Short breather so it doesn't immediately throw right after blinking
    throwCooldownUntil.set(bossId, Math.max(throwCooldownUntil.get(bossId) ?? 0, tick + 60));

    const dim = boss.dimension;
    faceTarget(boss, target.location);
    try {
        boss.triggerEvent("infected:start_teleport");
    } catch {
        activeTeleports.delete(bossId);
        return;
    }

    // Departure crouch/vanish rift effects
    try {
        spawnRiftBurst(dim, boss.location, 3.0);
        dim.playSound("mob.endermen.portal", boss.location, { volume: 1.2, pitch: 0.6 });
    } catch {}

    let warningSpot = initialSpot;

    // t = 0.35s (7 ticks): warning swirl & portal hiss behind target before implode (0.56s)
    system.runTimeout(() => {
        try {
            if (!boss.isValid() || !boss.getProperty("infected:teleporting")) return;
            if (target.isValid()) {
                const fresh = findBehindTargetSpot(dim, boss, target);
                if (fresh) warningSpot = fresh;
            }
            if (warningSpot) {
                spawnRiftBurst(dim, warningSpot, 2.6);
                dim.playSound("mob.endermen.portal", warningSpot, { volume: 0.75, pitch: 1.15 });
            }
        } catch {}
    }, 7);

    // t = 0.75s (15 ticks): exact vanished midpoint (0.68-0.80s) of animation.mutant_zombie.teleport
    system.runTimeout(() => {
        try {
            if (!boss.isValid()) return;
            if (boss.getProperty("infected:dying") || boss.getProperty("infected:roaring")) return;
            if (!boss.getProperty("infected:teleporting")) return;

            const departLoc = boss.location;
            let dest = warningSpot;
            if (target.isValid()) {
                const fresh = findBehindTargetSpot(dim, boss, target);
                if (fresh) dest = fresh;
            }
            if (!dest) return;

            spawnRiftBurst(dim, departLoc, 2.8);
            const moved = boss.tryTeleport(dest, {
                checkForBlocks: true,
                keepVelocity: false,
            });

            if (moved) {
                if (target.isValid()) faceTarget(boss, target.location);
                spawnRiftBurst(dim, dest, 3.2);
                dim.playSound("mob.endermen.portal", dest, { volume: 1.4, pitch: 0.55 });
                dim.playSound("block.amethyst_block.chime", dest, { volume: 1.0, pitch: 0.55 });
                try {
                    boss.runCommandAsync("camerashake add @a[r=10] 0.22 0.45 positional");
                } catch {}
            }
        } catch {
            // Ignore unloaded chunk or invalid entity
        }
    }, 15);

    // t = 1.45s (29 ticks): finish teleport animation and resume combat
    system.runTimeout(() => {
        activeTeleports.delete(bossId);
        try {
            if (!boss.isValid()) return;
            if (boss.getProperty("infected:teleporting")) {
                boss.triggerEvent("infected:finish_teleport");
            }
        } catch {}
    }, 29);
}

const barrageHelpers = {
    faceTarget,
    isSpotClearForBoss,
    hasClearThrowLine,
    spawnRiftBurst,
    registerProjectile(projId, ownerId, enraged) {
        activeProjectiles.set(projId, {
            ownerId,
            enraged,
            expiresTick: system.currentTick + 140,
        });
    },
    onBarrageStarted(bossId, tick) {
        teleportCooldownUntil.set(bossId, Math.max(teleportCooldownUntil.get(bossId) ?? 0, tick + 150));
        throwCooldownUntil.set(bossId, Math.max(throwCooldownUntil.get(bossId) ?? 0, tick + 120));
    },
};

// 1. Periodic scanner: retreat-teleport barrage + vortex + slam + behind-target teleport + crystal throw + recovery
system.runInterval(() => {
    const tick = system.currentTick;

    // Prune expired projectile & transient melee records
    for (const [id, meta] of activeProjectiles) {
        if (tick > meta.expiresTick) activeProjectiles.delete(id);
    }
    for (const [id, exp] of splashedProjectiles) {
        if (tick > exp) splashedProjectiles.delete(id);
    }
    for (const [id, strike] of recentMeleeStrike) {
        if (tick - strike.tick > 10) recentMeleeStrike.delete(id);
    }
    for (const [id, splashTick] of crystalSplashTargets) {
        if (tick - splashTick > 10) crystalSplashTargets.delete(id);
    }

    for (const dimName of DIMENSIONS) {
        let dim;
        try {
            dim = world.getDimension(dimName);
        } catch {
            continue;
        }
        let bosses;
        try {
            bosses = dim.getEntities({ type: BOSS_ID });
        } catch {
            continue;
        }

        for (const boss of bosses) {
            try {
                if (!boss.isValid()) continue;
                if (boss.getProperty("infected:dying") || boss.getProperty("infected:emerging")) continue;

                if (updateBarrage(boss, tick, barrageHelpers)) continue;
                if (updateVortex(boss, tick)) continue;
                if (updateSlam(boss, tick)) continue;

                // Safety recovery if world reloaded mid-throw or mid-teleport
                if (boss.getProperty("infected:throwing")) {
                    if (!activeThrows.has(boss.id)) {
                        boss.triggerEvent("infected:finish_throw");
                    }
                    continue;
                }
                if (boss.getProperty("infected:teleporting")) {
                    if (!activeTeleports.has(boss.id)) {
                        boss.triggerEvent("infected:finish_teleport");
                    }
                    continue;
                }

                if (boss.getProperty("infected:roaring")) continue;
                if (!boss.getProperty("infected:chasing")) continue;
                if (activeThrows.has(boss.id) || activeTeleports.has(boss.id)) continue;

                // Try Enderman-style blink behind target when off cooldown
                const nextTp = teleportCooldownUntil.get(boss.id) ?? 0;
                if (tick >= nextTp) {
                    const tpCandidate = findTeleportCandidate(boss);
                    if (tpCandidate) {
                        startBehindTeleport(boss, tpCandidate.target, tpCandidate.spot, tick);
                        continue;
                    }
                }

                // Otherwise try anti-tower / ranged crystal throw
                const nextThrow = throwCooldownUntil.get(boss.id) ?? 0;
                if (tick < nextThrow) continue;

                const target = findThrowTarget(boss);
                if (target) {
                    startCrystalThrow(boss, target, tick);
                }
            } catch {
                // Skip invalid entity
            }
        }
    }
}, 10);

// 2. Obsidian spike projectile impact splash + embed in ground for 60s
world.afterEvents.projectileHitBlock.subscribe((ev) => {
    const proj = ev.projectile;
    const projId = proj?.id;
    let isCrystal = activeProjectiles.has(projId);
    if (!isCrystal) {
        try {
            isCrystal = proj?.typeId === PROJ_ID;
        } catch {}
    }
    if (!isCrystal) return;

    handleCrystalImpact(ev.dimension, ev.location, projId, null);

    try {
        if (!proj || !proj.isValid() || proj.getProperty("infected:stuck")) return;
        const hv = ev.hitVector;
        // Positive pitch in Bedrock bone space tilts the -Z spear tip DOWN into the ground
        let rawPitch = 72;
        if (hv) {
            const horiz = Math.hypot(hv.x ?? 0, hv.z ?? 0);
            rawPitch = (Math.atan2(-(hv.y ?? -1), horiz) * 180) / Math.PI;
            if (horiz > 0.05) {
                const hitYaw = (-Math.atan2(hv.x, hv.z) * 180) / Math.PI;
                proj.setProperty("infected:fly_yaw", Math.max(-180, Math.min(180, hitYaw)));
            }
        }
        let face = null;
        try {
            face = ev.getBlockHit?.()?.face ?? null;
        } catch {}

        let embedPitch = rawPitch;
        if (face === "Up" || (!face && rawPitch >= 0)) {
            // Floor hit: stab point-first steeply into the ground (like a planted spear)
            embedPitch = Math.max(58, Math.min(86, rawPitch));
        } else if (face === "Down") {
            // Ceiling hit: stab point-first upward into the ceiling
            embedPitch = Math.max(-86, Math.min(-58, rawPitch));
        } else {
            // Wall hit: bury point-first straight into the wall along its flight pitch
            embedPitch = Math.max(-35, Math.min(35, rawPitch));
        }

        proj.setProperty("infected:embed_pitch", embedPitch);
        proj.triggerEvent("infected:embed_in_ground");
    } catch {
        // Ignore if projectile already removed
    }
});

world.afterEvents.projectileHitEntity.subscribe((ev) => {
    const projId = ev.projectile?.id;
    let isCrystal = activeProjectiles.has(projId);
    if (!isCrystal) {
        try {
            isCrystal = ev.projectile?.typeId === PROJ_ID;
        } catch {}
    }
    if (!isCrystal) return;
    const hitEntity = ev.getEntityHit?.()?.entity;
    handleCrystalImpact(ev.dimension, ev.location, projId, hitEntity?.id ?? null);
});

// 3. Berserker "feeding" momentum: killing any mob heals + surges speed & strength
world.afterEvents.entityDie.subscribe((ev) => {
    try {
        const killer = ev.damageSource?.damagingEntity;
        if (!killer || !killer.isValid() || killer.typeId !== BOSS_ID) return;
        if (killer.getProperty("infected:dying")) return;

        const health = killer.getComponent("minecraft:health");
        if (health) {
            const healed = Math.min(health.effectiveMax, health.currentValue + 32);
            health.setCurrentValue(healed);
        }

        killer.addEffect("speed", 120, { amplifier: 0, showParticles: false });
        killer.addEffect("strength", 120, { amplifier: 0, showParticles: false });

        const kLoc = killer.location;
        const dim = killer.dimension;
        dim.spawnParticle("minecraft:mob_portal", { x: kLoc.x, y: kLoc.y + 2.4, z: kLoc.z });
        dim.spawnParticle("minecraft:dragon_breath_trail", { x: kLoc.x, y: kLoc.y + 1.8, z: kLoc.z });
        dim.playSound("block.amethyst_block.chime", kLoc, { volume: 1.2, pitch: 0.55 });

        const deadLoc = ev.deadEntity?.location;
        if (deadLoc) {
            dim.spawnParticle("minecraft:mob_portal", { x: deadLoc.x, y: deadLoc.y + 0.8, z: deadLoc.z });
        }
    } catch {
        // Ignore cleanup races
    }
});

function flushPendingMeleeHits() {
    meleeFlushScheduled = false;
    while (pendingMeleeHits.length > 0) {
        const hit = pendingMeleeHits.shift();
        try {
            const { boss, target, tick } = hit;
            if (!boss || !boss.isValid() || !target || !target.isValid()) continue;

            const strike = recentMeleeStrike.get(boss.id);
            if (!strike || Math.abs(strike.tick - tick) > 1) continue;

            // 1 = cleave, 2 = uppercut
            if (strike.variant !== 1 && strike.variant !== 2) continue;

            const bLoc = boss.location;
            const tLoc = target.location;
            let dx = tLoc.x - bLoc.x;
            let dz = tLoc.z - bLoc.z;
            if (Math.hypot(dx, dz) < 0.01) {
                try {
                    const vd = boss.getViewDirection();
                    dx = vd.x;
                    dz = vd.z;
                } catch {
                    dx = 0;
                    dz = 1;
                }
            }

            const dim = target.dimension;
            if (strike.variant === 1) {
                // Cleave haymaker: massive horizontal knockback sending targets (even Iron Golems) sailing back
                safeKnockback(target, dx, dz, strike.enraged ? 5.8 : 4.5, strike.enraged ? 0.72 : 0.62, 0.34, 0.98, true);
                try {
                    dim.spawnParticle("minecraft:knockback_roar_particle", {
                        x: tLoc.x,
                        y: tLoc.y + 1.0,
                        z: tLoc.z,
                    });
                } catch {}
            } else if (strike.variant === 2) {
                // Rising uppercut: catapults the opponent (even Iron Golems) way up into the sky
                safeKnockback(target, dx, dz, strike.enraged ? 1.3 : 1.0, strike.enraged ? 2.0 : 1.65, 0.38, 1.0, true);
                try {
                    dim.spawnParticle("minecraft:knockback_roar_particle", {
                        x: tLoc.x,
                        y: tLoc.y + 0.3,
                        z: tLoc.z,
                    });
                    dim.spawnParticle("minecraft:mob_portal", {
                        x: tLoc.x,
                        y: tLoc.y + 0.5,
                        z: tLoc.z,
                    });
                } catch {}
            }
        } catch {
            // Ignore entities removed between ticks
        }
    }
}

// 4. Track exact melee variant on strike & rotate non-repeating to next variant after impact settles
world.afterEvents.dataDrivenEntityTrigger.subscribe((ev) => {
    try {
        const boss = ev.entity;
        if (!boss || !boss.isValid() || boss.typeId !== BOSS_ID) return;
        if (ev.eventId === "infected:start_dying") {
            cancelVortex(boss);
            cancelBarrage(boss);
            return;
        }
        if (ev.eventId !== "infected:on_melee_hit") return;

        const currentVariant = Number(boss.getProperty("infected:attack_variant") ?? 0);
        const enraged = Boolean(boss.getProperty("infected:enraged"));
        recentMeleeStrike.set(boss.id, {
            tick: system.currentTick,
            variant: currentVariant,
            enraged,
        });

        // Rotate to the other melee animation after the hit tick settles (never repeats twice)
        system.runTimeout(() => {
            try {
                if (!boss.isValid() || boss.getProperty("infected:dying")) return;
                const nextVariant = currentVariant === 1 ? 2 : 1;
                boss.setProperty("infected:attack_variant", nextVariant);
            } catch {}
        }, 2);
    } catch {
        // Ignore invalid entity
    }
});

// 5. Persistence lock (when player hits boss) + Cleave knockback / Uppercut sky-launch (when boss hits target)
world.afterEvents.entityHurt.subscribe((ev) => {
    try {
        const hurt = ev.hurtEntity;
        if (!hurt || !hurt.isValid()) return;
        const attacker = ev.damageSource?.damagingEntity;

        // Mid-fight persistence lock: once a player damages the boss, it will never despawn
        if (hurt.typeId === BOSS_ID) {
            interruptSlam(hurt);
            if (!hurt.getProperty("infected:dying") && !hurt.getProperty("infected:persistent_locked")) {
                if (attacker && attacker.typeId === "minecraft:player") {
                    hurt.triggerEvent("infected:lock_persistence");
                }
            }
            return;
        }

        // Variant-specific melee launch effects (excludes projectiles & crystal splash)
        if (!attacker || !attacker.isValid() || attacker.typeId !== BOSS_ID) return;
        if (ev.damageSource?.cause !== EntityDamageCause.entityAttack) return;
        if (ev.damageSource?.damagingProjectile) return;

        const tick = system.currentTick;
        if (
            isSlamDamage(attacker, hurt, tick) ||
            isVortexDamage(attacker, hurt, tick) ||
            crystalSplashTargets.get(hurt.id) === tick
        ) {
            return;
        }

        pendingMeleeHits.push({ boss: attacker, target: hurt, tick });
        if (!meleeFlushScheduled) {
            meleeFlushScheduled = true;
            system.run(flushPendingMeleeHits);
        }
    } catch {
        // Ignore invalid entity
    }
});
