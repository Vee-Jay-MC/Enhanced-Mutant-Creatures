import { counterReady, berserk, rageHit, rageLabel, forgetRage, pruneRage, lastStand, grudge, heat, pounce, shield, isRageDamage, desperate } from "./berserker.js";
import { infection } from "./infection.js";
import { clinch } from "./boss_grapple.js";
import { falseDeath } from "./false_death.js";
import { flow, flowStats } from "./fight_flow.js";
import { combat } from "./battle_sense.js";
import { cameraShake, loadedBosses, blockAt, terrainRay, warnOnce, isPosing, strikePose } from "./runtime.js";
import { archerStats, archers, archerLabel, marrow } from "./archer.js";
import { damagedParts, golemStats, golems, golemLabel } from "./golem.js";
import { endermanStats, endermen, endermanLabel } from "./enderman.js";
import { world, system, EntityDamageCause, GameMode } from "@minecraft/server";
import { updateSlam, interruptSlam, isSlamDamage, isSlamActive, scheduleRoarSlams } from "./slam.js";
import { updateVortex, cancelVortex, isVortexDamage, isVortexActive } from "./vortex.js";
import { updateBarrage, cancelBarrage, isBarrageActive } from "./barrage.js";
import { purgeCheeseEffects, findBossTarget, chooseMoveOrder, recordMove, getActiveMoveLabel, clearBrainState } from "./boss_brain.js";
import { updateSkyDunk, cancelSkyDunk, isSkyDunkDamage, isSkyDunkActive } from "./skydunk.js";
import { checkOverdrive, triggerOverdrive, isOverdriveDamage, triggerDeathImplosion, resetOverdrive, getCooldownScale, getDamageScale, getKnockbackScale } from "./overdrive.js";
import { isNudge, arenaState, getDuelPartner, handleDuelDeath, maintainActiveDuels, applyBossScaling, updateSpectatorHud, registerBattleToolEvents } from "./battle_tools.js";

const BOSS_ID = "infected:mutant_zombie";
const PROJ_ID = "infected:crystal_projectile";

// Crystal Hide dynamic armor (stacks with damage_sensor multipliers in mutant_zombie.json)
const RESISTANCE = {
    enragedAmp: 0,       // Resistance I (+20% DR) throughout Phase 2
    channelingAmp: 1,    // Resistance II (+40% DR) while channeling Roar, Vortex, or Barrage
    effectDuration: 30,  // 1.5s, refreshed every 10 ticks
    singleHitCap: 45,    // Max non-fire/non-void damage taken from a single hit (boss-vs-boss safeguard)
};
const UNCAP_DAMAGE_CAUSES = new Set(["fire", "fireTick", "lava", "void", "suicide"]);

function syncBossResistance(boss, forceChanneling = false) {
    try {
        if (!boss || !boss.isValid()) return;
        if (boss.getProperty("infected:dying") || boss.getProperty("infected:emerging")) return;
        const channeling =
            forceChanneling ||
            Boolean(
                boss.getProperty("infected:roaring") ||
                    boss.getProperty("infected:vortexing") ||
                    boss.getProperty("infected:barraging")
            );
        if (channeling) {
            boss.addEffect("resistance", RESISTANCE.effectDuration, {
                amplifier: RESISTANCE.channelingAmp,
                showParticles: false,
            });
        } else if (boss.getProperty("infected:enraged") && !lastStand(boss.id)) {
            boss.addEffect("resistance", RESISTANCE.effectDuration, {
                amplifier: RESISTANCE.enragedAmp,
                showParticles: false,
            });
        }
    } catch {}
}

// Cooldowns & active state keyed by entity ID
const throwCooldownUntil = new Map();
const teleportCooldownUntil = new Map();
const specialBreatherUntil = new Map();
const lastVariantFlipTick = new Map();
const activeThrows = new Set();
const activeTeleports = new Set();
const activeProjectiles = new Map();
const splashedProjectiles = new Map();
const recentMeleeStrike = new Map();
const crystalSplashTargets = new Map();
const lastFoe = new Map(); // boss id -> whoever hurt it last
const pendingMeleeHits = [];
let meleeFlushScheduled = false;

function isValidTarget(entity) {
    try {
        if (!entity || !entity.isValid() || entity.getProperty?.("infected:dying")) return false;
        if (entity.typeId === BOSS_ID || entity.typeId === PROJ_ID) return false;
        if (entity.typeId === "minecraft:player") {
            const gm = entity.getGameMode?.();
            if (gm === GameMode.creative || gm === GameMode.spectator) return false;
            return true;
        }
        const tf = entity.getComponent("minecraft:type_family");
        if (!tf) return false;
        if (tf.hasTypeFamily("mutant_zombie") || tf.hasTypeFamily("inanimate")) return false;
        // Many add-on bosses are only "monster" or have families of their own.
        return tf.hasTypeFamily("mob") || Boolean(entity.getComponent("minecraft:health"));
    } catch {
        return false;
    }
}

function safeKnockback(entity, dx, dz, horiz, vert, impulseHorizScale = 0.28, impulseVertScale = 0.92, clearFirst = true) {
    if (combat.hold(entity, () => safeKnockback(entity, dx, dz, horiz, vert, impulseHorizScale, impulseVertScale, clearFirst))) return; // hit-stop: it flies once the freeze is over
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    if (combat.push(entity, nx * horiz * impulseHorizScale, nz * horiz * impulseHorizScale, vert * impulseVertScale)) return;
    combat.fling(entity, nx, nz, horiz * impulseHorizScale * 5); // watched for walls
    // The Mutant Iron Golem is too heavy to launch: it only rocks, and keeps its own momentum.
    if (entity.typeId === "infected:mutant_iron_golem") {
        try {
            entity.applyImpulse({ x: nx * horiz * impulseHorizScale * 0.08, y: 0, z: nz * horiz * impulseHorizScale * 0.08 });
        } catch {}
        return;
    }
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
        const hit = terrainRay(dim,origin, dir, {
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
            excludeFamilies: ["inanimate"],
        });
    } catch {
        return null;
    }

    let bestTarget = null;
    let bestScore = Infinity;

    for (const e of candidates) {
        if (!combat.allowed(boss,e) || (!combat.mirror(boss,e) && !isValidTarget(e))) continue;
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

// extra: more claw work after a crystal move, so those stay special.
function setSpecialBreather(boss, tick, durationTicks, extra = 0) {
    const enraged = Boolean(boss.getProperty?.("infected:enraged"));
    const gap = (enraged ? 32 : 42) + extra; // 1.6s–2.1s melee breather after a special so Cleave & Uppercut land reliably
    specialBreatherUntil.set(boss.id, Math.max(specialBreatherUntil.get(boss.id) ?? 0, tick + durationTicks + Math.round(gap * (1 - 0.4 * heat(boss.id)))));
}

function rotateMeleeVariant(boss, currentVariant, tick) {
    const lastFlip = lastVariantFlipTick.get(boss.id) ?? -999;
    if (tick - lastFlip <= 4) return;
    lastVariantFlipTick.set(boss.id, tick);
    system.runTimeout(() => {
        try {
            if (!boss.isValid() || boss.getProperty("infected:dying")) return;
            const nextVariant = currentVariant === 1 ? 2 : 1;
            boss.setProperty("infected:attack_variant", nextVariant);
        } catch {}
    }, 2);
}

function startCrystalThrow(boss, initialTarget, tick) {
    const bossId = boss.id;
    if (
        ["dying", "emerging", "roaring", "vortexing", "barraging", "slamming", "teleporting", "throwing"].some((s) =>
            boss.getProperty("infected:" + s)
        )
    ) {
        return;
    }
    const enraged = Boolean(boss.getProperty("infected:enraged"));
    const baseCd = enraged ? 70 : 110; // 3.5s enraged, 5.5s normal
    const cooldownTicks = Math.max(30, Math.round(baseCd * getCooldownScale(boss)));

    activeThrows.add(bossId);
    throwCooldownUntil.set(bossId, tick + cooldownTicks);
    setSpecialBreather(boss, tick, 31);
    recordMove(bossId, "throw", "Obsidian Spike Throw");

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
                const blk = blockAt(dim,spawnLoc);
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
                x: dx / flightTicks + (target.getVelocity?.().x ?? 0),
                y: Math.max(-1.1, Math.min(1.85, dy / flightTicks + 0.5 * gravity * flightTicks)),
                z: dz / flightTicks + (target.getVelocity?.().z ?? 0),
            };

            const flyYaw = (-Math.atan2(velocity.x, velocity.z) * 180) / Math.PI;
            const proj = dim.spawnEntity((combat.teams.has(boss.id) || combat.pairs.has(boss.id))?"infected:arena_spike":PROJ_ID, spawnLoc);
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
                dim.playSound("item.trident.throw", spawnLoc, { volume: 2.1, pitch: 0.74 });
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
        dim.playSound("infected.mutant.fracture", hitLoc, { volume: 1.0, pitch: 0.55 });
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
            excludeFamilies: ["inanimate"],
        });
    } catch {
        return;
    }

    if (owner && (combat.teams.has(owner.id) || combat.pairs.has(owner.id)) && directHitEntityId) {
        const direct=world.getEntity(directHitEntityId);
        if (direct?.isValid() && combat.allowed(owner,direct)) {
            // Bedrock infers the projectile cause from damagingProjectile and rejects an explicit one.
            const spike=world.getEntity(projId);
            crystalSplashTargets.set(direct.id,system.currentTick);
            infection.infect(owner,direct);
            combat.strike(owner,direct,11*combatHelpers.getDamageScale(owner),spike?.isValid() ? {damagingEntity:owner,damagingProjectile:spike}
                : {cause:EntityDamageCause.entityAttack,damagingEntity:owner});
        }
    }
    const baseSplash = meta?.enraged ? 7 : 5;
    const splashDmg = Math.max(1, Math.round(baseSplash * (arenaState?.damageMultiplier ?? 1.0)));
    const pushQueue = [];
    for (const e of nearby) {
        if (!combat.allowed(owner,e) || (!combat.mirror(owner,e) && !isValidTarget(e))) continue;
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
                combat.strike(owner,e,splashDmg,dmgOpts);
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
        const ground = blockAt(dim,{ x: bx, y: by - 1, z: bz });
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
                const blk = blockAt(dim,{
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
            excludeFamilies: ["inanimate"],
        });
    } catch {
        return null;
    }

    let best = null;
    let bestScore = Infinity;

    for (const e of candidates) {
        if (!combat.allowed(boss,e) || (!combat.mirror(boss,e) && !isValidTarget(e))) continue;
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
    if (
        ["dying", "emerging", "roaring", "vortexing", "barraging", "slamming", "teleporting", "throwing"].some((s) =>
            boss.getProperty("infected:" + s)
        )
    ) {
        return;
    }
    const enraged = Boolean(boss.getProperty("infected:enraged"));
    const baseCd = enraged ? 160 : 300; // 8s enraged, 15s normal
    // A rival that keeps its distance is hunted down: shorter waits, and a blow right after the blink.
    const hunt = combat.contest(boss,target) && Math.hypot(boss.location.x-target.location.x,boss.location.z-target.location.z)>=12;
    const cooldownTicks = Math.max(50, Math.round(baseCd * getCooldownScale(boss) * (hunt ? 0.35 : 1)));

    activeTeleports.add(bossId);
    teleportCooldownUntil.set(bossId, tick + cooldownTicks);
    if (hunt) specialBreatherUntil.set(bossId, tick + 29);
    else setSpecialBreather(boss, tick, 29);
    recordMove(bossId, "teleport", "Ambush Blink");
    // Short breather so it doesn't immediately throw right after blinking
    throwCooldownUntil.set(bossId, Math.max(throwCooldownUntil.get(bossId) ?? 0, tick + 60));

    const dim = boss.dimension;
    faceTarget(boss, target.location);
    try {
        boss.setProperty?.("infected:blink_intent",0);
        boss.triggerEvent("infected:start_teleport");
    } catch {
        activeTeleports.delete(bossId);
        return;
    }

    // Departure crouch/vanish rift + afterimage silhouette
    try {
        spawnRiftBurst(dim, boss.location, 3.0);
        dim.spawnParticle("infected:teleport_afterimage", { x: boss.location.x, y: boss.location.y + 0.1, z: boss.location.z });
        dim.playSound("mob.endermen.portal", boss.location, { volume: 2.2, pitch: 0.6 });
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
            dim.spawnParticle("infected:teleport_afterimage", { x: departLoc.x, y: departLoc.y + 0.1, z: departLoc.z });
            const moved = boss.tryTeleport(dest, {
                checkForBlocks: true,
                keepVelocity: false,
            });

            if (moved) {
                if (target.isValid()) faceTarget(boss, target.location);
                spawnRiftBurst(dim, dest, 3.2);
                dim.playSound("mob.endermen.portal", dest, { volume: 2.4, pitch: 0.55 });
                dim.playSound("infected.mutant.tinkle", dest, { volume: 1.8, pitch: 0.55 });
                try {
                    cameraShake(boss,"camerashake add @a[r=10] 0.22 0.45 positional");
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
                if (hunt) pounce(boss);
            }
        } catch {}
    }, 29);
}

const combatHelpers = {
    faceTarget,
    getCooldownScale: (boss) => getCooldownScale(boss),
    getDamageScale: (boss) => getDamageScale(boss, arenaState?.damageMultiplier ?? 1.0),
    getKnockbackScale: (boss) => getKnockbackScale(boss),
};

const barrageHelpers = {
    ...combatHelpers,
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
    onRetreat(boss,tick) { setSpecialBreather(boss,tick,113,24); },
    onBarrageStarted(bossId, tick) {
        recordMove(bossId, "barrage", "6-Spike Barrage");
        teleportCooldownUntil.set(bossId, Math.max(teleportCooldownUntil.get(bossId) ?? 0, tick + 150));
        throwCooldownUntil.set(bossId, Math.max(throwCooldownUntil.get(bossId) ?? 0, tick + 120));
    },
};

registerBattleToolEvents({
    moveLabel:e=>e.typeId===BOSS_ID?getActiveMoveLabel(e.id):
        e.typeId==="infected:mutant_skeleton_archer"?archerLabel(e.id):
        e.typeId==="infected:mutant_iron_golem"?golemLabel(e.id):
        e.typeId==="infected:mutant_enderman"?endermanLabel(e.id):undefined,
    diagnostics:()=>`crystals ${activeProjectiles.size}, ${archerStats()}, ${golemStats()}, ${endermanStats()}, ${flowStats()}`,
    triggerOverdrive: (boss) => triggerOverdrive(boss, combatHelpers),
    resetCombat(boss) {
        flow.forget(boss.id);
        clinch.reset(boss.id);
        infection.cure(boss.id);
        marrow.clear(boss.id);
    },
    resetBossState(boss) {
        forgetRage(boss.id);
        letGo(boss);
        resetOverdrive(boss.id);
        clearBrainState(boss.id);
        throwCooldownUntil.delete(boss.id);
        teleportCooldownUntil.delete(boss.id);
        specialBreatherUntil.delete(boss.id);
        lastVariantFlipTick.delete(boss.id);
        cancelSkyDunk(boss);
        cancelVortex(boss);
        cancelBarrage(boss);
    },
});

let nextMaintenance=0;
// 1. Periodic scanner: Boss Brain director, Phase 3 Overdrive, Sky-Dunk, Barrage, Vortex, Slam, Blink, Throw, HUD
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
        if (tick - strike.tick >= 20) recentMeleeStrike.delete(id);
    }
    for (const [id, splashTick] of crystalSplashTargets) {
        if (tick - splashTick > 10) crystalSplashTargets.delete(id);
    }

    if (tick%100===0) pruneRage(tick);
    const maintenance=tick>=nextMaintenance;
    if (maintenance) { nextMaintenance=tick+10; maintainActiveDuels(tick); }
    const liveBosses = [];

    for (const boss of loadedBosses(BOSS_ID)) {
        try {
            if (!boss.isValid()) continue;
            if (boss.getProperty("infected:dying") || boss.getProperty("infected:emerging")) continue;

            liveBosses.push(boss);
            purgeCheeseEffects(boss);
            syncBossResistance(boss);
            if (tick % 60 === 0 && (boss.getProperty("infected:enraged") || boss.getProperty("infected:overdrive"))) {
                try {
                    boss.dimension.playSound("infected.mutant.tinkle", boss.location, {
                        volume: boss.getProperty("infected:overdrive") ? 0.9 : 0.55,
                        pitch: boss.getProperty("infected:overdrive") ? 0.42 : 0.52,
                    });
                } catch {}
            }
            if (checkOverdrive(boss, combatHelpers)) {
                recordMove(boss.id, "overdrive", "Crystal Cataclysm!");
            }

            if (boss.getProperty("infected:feigning")) continue; // rising from its false death

            // If ANY scripted special is currently running, NEVER interrupt or abort it!
            if (
                isSkyDunkActive(boss.id) ||
                isBarrageActive(boss.id) ||
                isVortexActive(boss.id) ||
                isSlamActive(boss.id)
            ) {
                continue;
            }

            // Contact is tick 12 of a 32-tick melee clip in both phases.
            const recent=recentMeleeStrike.get(boss.id);
            if (recent && tick-recent.tick<20) {
                const foe=zombieTargets.get(boss.id);
                if (recent.variant===2 && foe?.isValid() && !isPosing(boss) && updateSkyDunk(boss,tick,foe,combatHelpers)) {
                    recordMove(boss.id,"skydunk","Sky-Dunk Intercept");
                    setSpecialBreather(boss,tick,50);
                    flow.swing(boss,foe,2);
                }
                continue;
            }

            if (isPosing(boss)) continue; // a rage move owns the whole body
            const health=boss.getComponent("minecraft:health");
            if (health && !boss.getProperty("infected:enraged") && !boss.getProperty("infected:gripping") &&
                health.currentValue<=health.effectiveMax*Math.min(1,arenaState.hpMultiplier??1)*.5 && !busy(boss)) {
                boss.triggerEvent("infected:enrage");
                continue;
            }

            // Safety recovery if world reloaded mid-throw, mid-teleport, mid-vortex, mid-slam, or mid-barrage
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
            if (boss.getProperty("infected:vortexing")) {
                boss.triggerEvent("infected:finish_vortex");
                continue;
            }
            if (boss.getProperty("infected:barraging")) {
                boss.triggerEvent("infected:finish_barrage");
                continue;
            }
            if (boss.getProperty("infected:slamming")) {
                boss.triggerEvent("infected:finish_slam");
                continue;
            }

            if (boss.getProperty("infected:roaring")) {
                recordMove(boss.id, null, "Rampage Roar");
                continue;
            }
            if (!boss.getProperty("infected:chasing") && !combat.teams.has(boss.id) && !getDuelPartner(boss.id)) {
                recordMove(boss.id, null, "Stalking");
                continue;
            }
            if (activeThrows.has(boss.id) || activeTeleports.has(boss.id)) continue;

            // Priority target selection (Duel partner > high-HP rival bosses > players > mobs)
            const partnerId = getDuelPartner(boss.id);
            const priorityTarget = partnerId ? world.getEntity(partnerId) : combat.teams.has(boss.id) ? combat.rival(boss) : findBossTarget(boss, 48.0, grudge(boss.id));
            if (combat.teams.has(boss.id) && !priorityTarget) continue;
            if (partnerId && priorityTarget?.getProperty?.("infected:dying")) { zombieTargets.delete(boss.id); letGo(boss); continue; } // down, for now at least
            if (partnerId && (!priorityTarget?.isValid() || priorityTarget.dimension.id!==boss.dimension.id)) continue;
            const profile=combat.observe(boss,priorityTarget);
            const inBreather = tick < (specialBreatherUntil.get(boss.id) ?? 0);
            if (priorityTarget) zombieTargets.set(boss.id,priorityTarget); else zombieTargets.delete(boss.id);
            if (["reel", "pinned"].includes(holding.get(boss.id)?.mode)) continue; // knocked out of rhythm for a moment
            const cue=flow.plan(boss,priorityTarget);
            if (cue && heed(boss,priorityTarget,cue,tick)) continue;
            if (!cue) letGo(boss);
            // Up close it would rather get its hands on a boss, special breather or not.
            const grip = priorityTarget && !cue && !holding.has(boss.id) && clinch.attempt(boss, priorityTarget, combatHelpers.getDamageScale(boss));
            if (grip) {
                recordMove(boss.id, grip, grip);
                setSpecialBreather(boss, tick, 40);
                continue;
            }
            const moveOrder = inBreather ? ["skydunk"] : chooseMoveOrder(boss, priorityTarget);
            // Organised rivals flung out of its own sight range: only the blink closes that gap.
            if (priorityTarget && (partnerId || combat.teams.has(boss.id)) &&
                Math.hypot(boss.location.x-priorityTarget.location.x,boss.location.z-priorityTarget.location.z)>32) moveOrder.unshift("teleport");

            let started = false;
            if (profile && !inBreather) {
                const preferred=profile.flying ? (profile.anchored?"throw":"skydunk") :
                    profile.ranged?"teleport":profile.mobile?"vortex":profile.armor || profile.healing?"barrage":"slam";
                if (moveOrder.includes(preferred)) moveOrder.unshift(...moveOrder.splice(moveOrder.indexOf(preferred),1));
            }
            if (!inBreather && priorityTarget && combat.finishable(boss,priorityTarget)) {
                const close=Math.hypot(boss.location.x-priorityTarget.location.x,boss.location.z-priorityTarget.location.z)<10;
                moveOrder.unshift(close && !profile?.flying?"slam":"throw");
            }
            if (priorityTarget && !inBreather && (counterReady(boss) || !combat.own(priorityTarget))) moveOrder.unshift("berserk");
            for (const move of new Set(moveOrder)) {
                if (move==="berserk") {
                    const label=berserk(boss,priorityTarget,tick,combatHelpers.getDamageScale(boss));
                    if (!label) continue;
                    recordMove(boss.id,"berserk",label);
                    specialBreatherUntil.set(boss.id,tick+30);
                    started=true;
                    break;
                }
                if (move === "skydunk") {
                    if (updateSkyDunk(boss, tick, priorityTarget, combatHelpers)) {
                        recordMove(boss.id, "skydunk", "Sky-Dunk Intercept");
                        setSpecialBreather(boss, tick, 50);
                        started = true;
                        break;
                    }
                } else if (move === "barrage") {
                    if (updateBarrage(boss, tick, barrageHelpers, priorityTarget)) {
                        started = true;
                        break;
                    }
                } else if (move === "vortex") {
                    if (updateVortex(boss, tick, combatHelpers)) {
                        recordMove(boss.id, "vortex", "Crystal Vortex");
                        setSpecialBreather(boss, tick, 52, 24);
                        started = true;
                        break;
                    }
                } else if (move === "slam") {
                    if (updateSlam(boss, tick, combatHelpers, priorityTarget)) {
                        recordMove(boss.id, "slam", "Ground Slam");
                        setSpecialBreather(boss, tick, 36, 16);
                        started = true;
                        break;
                    }
                } else if (move === "teleport") {
                    const nextTp = teleportCooldownUntil.get(boss.id) ?? 0;
                    if (tick >= nextTp) {
                        const tpCandidate = priorityTarget
                            ? (() => {
                                  const spot = findBehindTargetSpot(boss.dimension, boss, priorityTarget);
                                  return spot ? { target: priorityTarget, spot } : findTeleportCandidate(boss);
                              })()
                            : findTeleportCandidate(boss);
                        if (tpCandidate) {
                            startBehindTeleport(boss, tpCandidate.target, tpCandidate.spot, tick);
                            started = true;
                            break;
                        }
                    }
                } else if (move === "throw") {
                    const nextThrow = throwCooldownUntil.get(boss.id) ?? 0;
                    if (tick >= nextThrow) {
                        const target =
                            priorityTarget &&
                            hasClearThrowLine(
                                boss.dimension,
                                { x: boss.location.x, y: boss.location.y + 3.1, z: boss.location.z },
                                { x: priorityTarget.location.x, y: priorityTarget.location.y + 1.15, z: priorityTarget.location.z }
                            )
                                ? priorityTarget
                                : findThrowTarget(boss);
                        if (target) {
                            startCrystalThrow(boss, target, tick);
                            started = true;
                            break;
                        }
                    }
                }
            }
            if (!started) {
                recordMove(boss.id, null, "Melee Assault");
            } else if (priorityTarget) flow.swing(boss, priorityTarget, 2);
        } catch (error) {
            warnOnce("Mutant Zombie",error);
        }
    }

    if (maintenance && arenaState.hudEnabled) updateSpectatorHud(liveBosses.concat(archers(), golems(), endermen()), { getActiveMoveLabel, archerLabel, golemLabel, endermanLabel, damagedParts, rageLabel: (id) => [rageLabel(id), infection.label(id), marrow.label(id), infection.stacks(id) && "Infected "+infection.stacks(id), marrow.stacks(id) && "Marked "+marrow.stacks(id)].filter(Boolean).join(", ") });
}, 2);

// Shots cross the arena faster than the director looks, so it watches for them on its own clock.
system.runInterval(() => {
    for (const boss of loadedBosses(BOSS_ID)) {
        try {
            if (boss.isValid() && !boss.getProperty("infected:dying") && !boss.getProperty("infected:emerging")) shield(boss);
        } catch (error) {
            warnOnce("Mutant Zombie guard",error);
        }
    }
}, 3);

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

// 3. Duel death tracking + Berserker "feeding" momentum: killing any mob heals + surges speed & strength
world.afterEvents.entityDie.subscribe((ev) => {
    try {
        if (ev.deadEntity) {
            handleDuelDeath(ev.deadEntity);
            if (ev.deadEntity.typeId === BOSS_ID) {
                clearBrainState(ev.deadEntity.id);
                resetOverdrive(ev.deadEntity.id);
            }
        }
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
        dim.playSound("infected.mutant.tinkle", kLoc, { volume: 1.2, pitch: 0.55 });

        const deadLoc = ev.deadEntity?.location;
        if (deadLoc) {
            dim.spawnParticle("minecraft:mob_portal", { x: deadLoc.x, y: deadLoc.y + 0.8, z: deadLoc.z });
        }
    } catch {
        // Ignore cleanup races
    }
});

// --- the fight director (fight_flow.js) ----------------------------------------------------
// Its walk and swing belong to the engine, so while it holds back the script takes both away (the rage group: no
// melee, no stride) and moves it itself. It has no sidestep clip: it stalks at range instead of strafing.
const zombieTargets = new Map(), holding = new Map(); // boss id -> {until, mode, foe, cue}
const SPECIALS = ["infected:throwing","infected:teleporting","infected:vortexing","infected:barraging","infected:slamming","infected:roaring","infected:dying","infected:emerging","infected:feigning"];
const busy = (b) => SPECIALS.some((k) => b.getProperty(k)) || isPosing(b) || activeThrows.has(b.id) || activeTeleports.has(b.id) ||
    isSkyDunkActive(b.id) || isBarrageActive(b.id) || isVortexActive(b.id) || isSlamActive(b.id);
function holdBack(b, ticks, mode, foe = null, cue = null) {
    const old = holding.get(b.id);
    if (old?.mode!==mode) b.setProperty("infected:posture",({taunt:1,rest:2,reel:3,circle:4})[mode] ?? 0);
    holding.set(b.id, { boss: b, until: system.currentTick + ticks, mode, foe, cue, since: old?.mode === mode ? old.since : system.currentTick });
    if (!old && !isPosing(b)) b.triggerEvent("infected:start_rage");
}
function letGo(b) {
    const mode=holding.get(b.id)?.mode;
    if (!holding.delete(b.id)) return;
    if (b.isValid()) b.setProperty("infected:posture",0);
    if (mode==="lock" && b.isValid()) b.setProperty("infected:gripping",false);
    try { if (b.isValid() && !isPosing(b) && !b.getProperty("infected:dying")) b.triggerEvent("infected:finish_rage"); } catch {}
}
function heed(b, foe, cue, tick) {
    const at = b.location, dim = b.dimension;
    switch (cue.do) {
        case "circle": holdBack(b, 12, "circle", foe, cue); recordMove(b.id, null, "Stalking"); return true;
        case "rest":
            if (holding.get(b.id)?.mode !== "rest") dim.playSound("mob.zombie.ambient", at, { volume: 1.6, pitch: 0.5 });
            holdBack(b, flow.FLOW.rest, "rest", foe); recordMove(b.id, null, "Winded"); return true;
        case "taunt":
            holdBack(b, 30, "taunt", foe);
            dim.spawnParticle("minecraft:knockback_roar_particle", { x: at.x, y: at.y + 2.4, z: at.z });
            dim.playSound("mob.ravager.roar", at, { volume: 2, pitch: 0.8 });
            recordMove(b.id, null, "Rampage Roar"); return true;
        case "wind": letGo(b); strikePose(b, "rage_eruption"); flow.roared(b); recordMove(b.id, null, "Second Wind"); return true;
        case "desperate": letGo(b); desperate(b); return false; // straight into a berserk burst
        case "lock": return true;
    }
    return false;
}
system.runInterval(() => {
    const now = system.currentTick;
    for (const [id, h] of holding) {
        const b = h.boss;
        try {
            if (!b?.isValid()) { holding.delete(id); continue; }
            if (now > h.until || b.getProperty("infected:dying")) { letGo(b); continue; }
            if (combat.stopped(b)) continue;
            const foe = h.foe?.isValid() ? h.foe : null;
            if (h.mode === "lock") { if (!isPosing(b) || (now-h.since)%24===0) strikePose(b, "rage_grapple"); continue; }
            if (!foe) continue;
            faceTarget(b, foe.location);
            if (h.mode === "rest" && (now - h.since) % 10 === 0) b.dimension.spawnParticle("minecraft:basic_smoke_particle", b.getHeadLocation());
            if (h.mode !== "circle" || !b.isOnGround) continue;
            const dx = foe.location.x - b.location.x, dz = foe.location.z - b.location.z, d = Math.hypot(dx, dz) || 1, v = b.getVelocity();
            // It closes in when the rival drifts away but never backs off: its gait follows its speed, so a retreat would run backwards.
            const want = d > h.cue.far ? 0.15 : 0;
            if (!want && d>=4) {
                const side=h.cue.side ?? 1;
                b.applyImpulse({x:side*dz/d*.06-v.x*.45,y:0,z:-side*dx/d*.06-v.z*.45});
            }
            if (want) b.applyImpulse({ x: dx / d * want - v.x * 0.5, y: 0, z: dz / d * want - v.z * 0.5 });
        } catch (error) { warnOnce("Zombie hold", error); }
    }
}, 1);
flow.moves.set(BOSS_ID, {
    target: (b) => zombieTargets.get(b.id),
    free: (b) => !busy(b) && (!holding.has(b.id) || holding.get(b.id).mode === "circle"),
    // A hold saved with the world: give it back its swing (once per load).
    adopt: (b) => { if (!holding.has(b.id) && !busy(b)) b.triggerEvent("infected:finish_rage"); },
    // No knockdown clip: it reels where it stands, out of the fight for a moment.
    react(b, tier) {
        if (busy(b) || holding.get(b.id)?.mode === "pinned") return false;
        holdBack(b, tier === "down" ? 30 : tier === "break" ? 20 : 12, "reel");
        b.dimension.spawnParticle("infected:crystal_guard_flare", b.getHeadLocation());
        return true;
    },
    // In another Zombie's hands: whatever it was about to do is off.
    pin(b, left) {
        if (holding.get(b.id)?.mode === "pinned") return true;
        if (isSlamActive(b.id) && !isSkyDunkActive(b.id)) interruptSlam(b,true);
        if (SPECIALS.some((k) => b.getProperty(k)) || isSkyDunkActive(b.id)) return false;
        for (const h of clinch.holds.values()) if (h.b.id === b.id) clinch.drop(b.id);
        if (isPosing(b)) b.triggerEvent("infected:finish_rage");
        holdBack(b, left + 2, "pinned");
        b.setProperty("infected:gripping", true); // no roar either
        return true;
    },
    unpin(b) { letGo(b); if (b.isValid()) b.setProperty("infected:gripping", false); },
    lock(b, foe, ticks) { b.setProperty("infected:gripping",true); holdBack(b, ticks + 4, "lock", foe); strikePose(b, "rage_grapple"); },
    // Out of a struggle at once, grapple pose and all: a thrown loser has to be free to reel.
    unlock(b) {
        holding.delete(b.id);
        if (b.isValid()) b.setProperty("infected:gripping",false);
        try { if (b.isValid() && !b.getProperty("infected:dying")) b.triggerEvent("infected:finish_rage"); } catch {}
    },
    throw(b) { letGo(b); strikePose(b, "rage_counter"); return 6; },
});

// Some bosses accept an impulse but reset velocity on their next AI update.
// Only assist the missing travel, in short collision-checked steps.
const meleeLaunches = new Map();
function launchMelee(target, dx, dz, uppercut, enraged) {
    if (combat.hold(target, () => launchMelee(target, dx, dz, uppercut, enraged))) return; // hit-stop first
    const distance = Math.hypot(dx, dz);
    const nx = distance ? dx / distance : 0, nz = distance ? dz / distance : 1;
    const start = target.location, dimension = target.dimension.id, id = target.id;
    const steps = uppercut ? 10 : 16;
    const stride = (uppercut ? (enraged ? 0.5 : 0.42) : (enraged ? 0.8 : 0.72)) * combat.weight(target); // Cleave travels ~11.5-12.8 blocks
    const maxTravel = steps * stride;
    if (uppercut) {
        safeKnockback(target, nx, nz, enraged ? 1.3 : 1, enraged ? 2 : 1.65, 0.38, 1);
    } else {
        safeKnockback(target, nx, nz, enraged ? 10.5 : 9.0, enraged ? 0.82 : 0.72, 0.30, 1.0);
    }
    if (target.typeId === "infected:mutant_iron_golem") return;
    const token = {};
    meleeLaunches.set(id, token);
    let step = 0;
    function assist() {
        if (meleeLaunches.get(id) !== token) return;
        meleeLaunches.delete(id);
        try {
            if (!target.isValid() || target.dimension.id !== dimension) return;
            const p = target.location;
            const x = p.x - start.x, z = p.z - start.z, y = p.y - start.y;
            const progress = uppercut ? y : x * nx + z * nz;
            if (Math.hypot(x, y, z) > maxTravel + 5 || progress < -1.5) return;
            const gap = ++step * stride - progress;
            if (gap > 0.02) {
                const d = Math.min(stride * 1.2, gap);
                const dest = uppercut ? {x: p.x, y: p.y + d, z: p.z}
                    : {x: p.x + nx * d, y: p.y, z: p.z + nz * d};
                if (!target.tryTeleport(dest, {checkForBlocks: true, keepVelocity: true})) return;
            }
            if (step < steps && progress < maxTravel - 0.05) {
                meleeLaunches.set(id, token);
                system.runTimeout(assist, 1);
            }
        } catch {} // Removed or immovable entities end the assist.
    }
    system.runTimeout(assist, 1);
}

function flushPendingMeleeHits() {
    meleeFlushScheduled = false;
    while (pendingMeleeHits.length > 0) {
        const hit = pendingMeleeHits.shift();
        try {
            const { boss, target, tick } = hit;
            if (!boss || !boss.isValid() || !target || !target.isValid()) continue;

            const recent = recentMeleeStrike.get(boss.id);
            const strike = recent && Math.abs(recent.tick - tick) <= 1 ? recent : hit;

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
            // It cannot launch a colossus, so the blow leaves shards in the armor that burst once the hit has settled.
            if (combat.contest(boss,target) && combat.mass(target) === 0) system.runTimeout(() => {
                try {
                    if (!boss.isValid() || !target.isValid() || target.dimension.id !== boss.dimension.id) return;
                    const at = target.location;
                    crystalSplashTargets.set(target.id, system.currentTick);
                    dim.spawnParticle("infected:slam_fist_impact", { x: at.x, y: at.y + 2, z: at.z });
                    combat.strike(boss, target, 12 * combatHelpers.getDamageScale(boss), { cause: EntityDamageCause.entityAttack, damagingEntity: boss });
                } catch {}
            }, 11);
            // Ensure melee variant alternates cleanly (Cleave <-> Uppercut) even if on_melee_hit arrived late
            rotateMeleeVariant(boss, strike.variant, tick);
            combat.impact(boss, target, (strike.enraged ? 17 : 14) * combatHelpers.getDamageScale(boss));
            flow.swing(boss, target, 1);
            if (strike.variant === 1) {
                // Cleave haymaker: massive horizontal knockback sending targets (even Iron Golems) sailing back
                recordMove(boss.id, null, "Right Cleave");
                launchMelee(target, dx, dz, false, strike.enraged);
                try {
                    dim.spawnParticle("minecraft:knockback_roar_particle", {
                        x: tLoc.x,
                        y: tLoc.y + 1.0,
                        z: tLoc.z,
                    });
                    dim.playSound?.("mob.ravager.bite", tLoc, { volume: 2.3, pitch: 0.72 });
                    dim.playSound?.("mace.heavy_smash_ground", tLoc, { volume: 1.8, pitch: 0.85 });
                } catch {}
            } else if (strike.variant === 2) {
                // Rising uppercut: catapults the opponent (even Iron Golems) way up into the sky
                recordMove(boss.id, null, "Rising Uppercut");
                launchMelee(target, dx, dz, true, strike.enraged);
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
                    dim.playSound?.("mob.irongolem.throw", tLoc, { volume: 2.4, pitch: 0.65 });
                    dim.playSound?.("dig.stone", tLoc, { volume: 1.8, pitch: 0.68 });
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
        if (ev.eventId === "infected:play_dead") {
            const foe = lastFoe.get(boss.id) ?? zombieTargets.get(boss.id);
            cancelSkyDunk(boss);
            cancelVortex(boss);
            cancelBarrage(boss);
            clinch.drop(boss.id);
            holding.delete(boss.id);
            clearBrainState(boss.id);
            falseDeath.play(boss, foe, (b) => combat.pairs.has(b.id) || combat.teams.has(b.id) ? combat.rival(b) : findBossTarget(b, 13), combatHelpers);
            return;
        }
        if (ev.eventId === "infected:finish_feign") {
            falseDeath.finished(boss, combatHelpers);
            recordMove(boss.id, null, "Back from the Dead");
            return;
        }
        if (ev.eventId === "infected:start_dying") {
            clinch.reset(boss.id);
            infection.cure(boss.id);
            lastFoe.delete(boss.id);
            handleDuelDeath(boss);
            cancelSkyDunk(boss);
            cancelVortex(boss);
            cancelBarrage(boss);
            clearBrainState(boss.id);
            return;
        }
        if (ev.eventId === "infected:die") {
            triggerDeathImplosion(boss);
            return;
        }
        if (ev.eventId === "infected:emerged") {
            applyBossScaling(boss);
            return;
        }
        if (ev.eventId === "infected:enrage" || ev.eventId === "infected:start_roar") {
            const rage=ev.eventId==="infected:enrage";
            for (const e of boss.dimension?.getEntities?.({location:boss.location,maxDistance:rage?14:12}) ?? []) {
                if (combat.own(e) && e.id!==boss.id && combat.allowed(boss,e)) e.addEffect("weakness",rage?160:120,{amplifier:0});
            }
        }
        if (ev.eventId === "infected:enrage") {
            letGo(boss);
            activeThrows.delete(boss.id); activeTeleports.delete(boss.id);
            cancelSkyDunk(boss); cancelBarrage(boss); cancelVortex(boss); interruptSlam(boss);
            syncBossResistance(boss, true);
            scheduleRoarSlams(boss, combatHelpers);
            setSpecialBreather(boss, system.currentTick, 102);
            return;
        }
        if (ev.eventId === "infected:start_vortex" || ev.eventId === "infected:start_barrage") {
            syncBossResistance(boss, true);
            return;
        }
        // Keep the existing spawn and roar effects tied to visible animation cues.
        if (ev.eventId === "minecraft:entity_spawned" || ev.eventId === "infected:start_roar") {
            const emerging = ev.eventId === "minecraft:entity_spawned";
            if (!emerging) {
                syncBossResistance(boss, true);
                scheduleRoarSlams(boss, combatHelpers);
                setSpecialBreather(boss, system.currentTick, 102);
            }
            const pose = emerging ? "infected:emerging" : "infected:roaring";
            const cue = emerging ? "infected:emerge_break" : "infected:roar_release";
            system.runTimeout(() => {
                try {
                    if (boss.isValid() && boss.getProperty(pose) && !boss.getProperty("infected:dying")) {
                        boss.triggerEvent(cue);
                    }
                } catch {}
            }, emerging ? 14 : 63);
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
        rotateMeleeVariant(boss, currentVariant, system.currentTick);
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
        if (isNudge(hurt,attacker)) return;

        if (attacker?.isValid?.()) {
            if (hurt.typeId===BOSS_ID) { rageHit(hurt,attacker,ev.damage,true); clinch.hurt(hurt,ev.damage); lastFoe.set(hurt.id,attacker); }
            if (attacker.typeId===BOSS_ID) rageHit(attacker,hurt,ev.damage,false);
        }
        // Mid-fight persistence lock + Crystal Hide single-hit burst cap + Phase 3 check
        if (hurt.typeId === BOSS_ID) {
            if (!isSkyDunkActive(hurt.id) && combat.interrupt(hurt)) interruptSlam(hurt);
            if (!hurt.getProperty("infected:dying")) {
                const cause = ev.damageSource?.cause;
                const dmg = Number(ev.damage ?? 0);
                if (dmg > RESISTANCE.singleHitCap && !UNCAP_DAMAGE_CAUSES.has(cause)) {
                    try {
                        const health = hurt.getComponent("minecraft:health");
                        if (health && health.currentValue > 0) {
                            const refund = dmg - RESISTANCE.singleHitCap;
                            health.setCurrentValue(Math.min(health.effectiveMax, health.currentValue + refund));
                            const loc = hurt.location;
                            hurt.dimension?.spawnParticle?.("infected:slam_fist_impact", {
                                x: loc.x,
                                y: loc.y + 2.2,
                                z: loc.z,
                            });
                            hurt.dimension?.spawnParticle?.("infected:crystal_guard_flare", {
                                x: loc.x,
                                y: loc.y + 2.2,
                                z: loc.z,
                            });
                            hurt.dimension?.playSound?.("infected.mutant.fracture", loc, {
                                volume: 2.2,
                                pitch: 0.55,
                            });
                        }
                    } catch {}
                }
                checkOverdrive(hurt, combatHelpers);
            }
            if (!combat.mirror(attacker,hurt)) return;
        }

        // Variant-specific melee launch effects (excludes projectiles & crystal splash)
        if (!attacker || !attacker.isValid() || attacker.typeId !== BOSS_ID) return;
        if (ev.damageSource?.cause !== EntityDamageCause.entityAttack) return;
        if (ev.damageSource?.damagingProjectile) return;

        const tick = system.currentTick;
        if (infection.isBurst(hurt)) return;
        if (isRageDamage(attacker, hurt, tick) || combat.own(hurt) && (isSlamDamage(attacker,hurt,tick) || isVortexDamage(attacker,hurt,tick))) infection.infect(attacker, hurt);
        if (
            isSlamDamage(attacker, hurt, tick) ||
            isVortexDamage(attacker, hurt, tick) ||
            isSkyDunkDamage(attacker, hurt, tick) ||
            isOverdriveDamage(attacker, hurt, tick) ||
            isRageDamage(attacker, hurt, tick) ||
            crystalSplashTargets.get(hurt.id) === tick
        ) {
            return;
        }

        infection.infect(attacker, hurt);
        // Snapshot the variant in case the data-driven event arrives late.
        pendingMeleeHits.push({
            boss: attacker, target: hurt, tick,
            variant: Number(attacker.getProperty("infected:attack_variant")),
            enraged: Boolean(attacker.getProperty("infected:enraged")),
        });
        if (!meleeFlushScheduled) {
            meleeFlushScheduled = true;
            system.run(flushPendingMeleeHits);
        }
    } catch {
        // Ignore invalid entity
    }
});
