import { combat } from "./battle_sense.js";
import { cameraShake, blockAt, supportsFeet } from "./runtime.js";
import { system, EntityDamageCause, GameMode } from "@minecraft/server";

// Anti-Air Boss Killer: Sky-Dunk Intercept.
// Vanishes in a rift, warps directly above an airborne boss (Wither, Ender Dragon, Blaze, flying modded bosses),
// slams them straight into the ground with a 360-degree meteor crater shockwave, and pins their lift for 2.0s.
export const SKYDUNK = {
    minHeightAbove: 3.5,
    maxHeightAbove: 26.0,
    maxHorizRange: 28.0,
    warpTick: 14,          // 0.70s vanished midpoint of teleport clip -> warp above flyer & slam
    impactDelay: 16,       // fist contact, relative to the slam handoff
    recoveryTick: 50,      // warp + 36 ticks of slam
    pinTicks: 40,          // 2.0s anti-air grounding suppression on the dunked target
    pinStep: 4,            // downward pulse every 0.20s
    craterRadius: 8.5,
    craterCoreRadius: 4.2,
    craterHeight: 4.5,
    coreDamage: 18,
    edgeDamage: 12,
    pushCore: 5.8,
    liftCore: 0.82,
    pushEdge: 4.2,
    liftEdge: 0.65,
    cooldown: 220,         // 11.0s normal
    rageCooldown: 150,     // 7.5s enraged
};

const active = new Map();
const cooldown = new Map();
const hits = new Map();

export function isSkyDunkDamage(boss, target, tick) {
    const hit = hits.get(target.id);
    return hit?.boss === boss.id && hit.tick === tick;
}

function eligible(target,boss) {
    if (!combat.allowed(boss,target) || target?.getProperty?.("infected:dying")) return false;
    if (combat.mirror(boss,target)) return true;
    if (!target || target.typeId === "infected:mutant_zombie" || target.typeId === "infected:crystal_projectile") {
        return false;
    }
    if (target.typeId === "minecraft:player") {
        const mode = target.getGameMode?.();
        return mode !== GameMode.creative && mode !== GameMode.spectator;
    }
    const tf = target.getComponent?.("minecraft:type_family");
    if (tf) {
        if (tf.hasTypeFamily("mutant_zombie") || tf.hasTypeFamily("inanimate")) return false;
        if (tf.hasTypeFamily("mob")) return true;
    }
    return Boolean(target.getComponent?.("minecraft:health"));
}

function safeKnockback(entity, dx, dz, horiz, vert, impulseHorizScale = 0.28, impulseVertScale = 0.95) {
    if (combat.hold(entity, () => safeKnockback(entity, dx, dz, horiz, vert, impulseHorizScale, impulseVertScale))) return; // hit-stop: it flies once the freeze is over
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
    if (entity.typeId !== "minecraft:player" && typeof entity.applyImpulse === "function") {
        try {
            if (typeof entity.clearVelocity === "function") entity.clearVelocity();
            entity.applyImpulse({
                x: nx * horiz * impulseHorizScale,
                y: vert * impulseVertScale,
                z: nz * horiz * impulseHorizScale,
            });
            return;
        } catch {}
    }
    try {
        entity.applyKnockback(nx, nz, horiz, vert);
    } catch {
        try {
            entity.applyKnockback({ x: nx * horiz, z: nz * horiz }, vert);
        } catch {}
    }
}

function findAirWarpSpot(dim, targetLoc) {
    const tx = Math.floor(targetLoc.x);
    const ty = Math.floor(targetLoc.y);
    const tz = Math.floor(targetLoc.z);
    for (const dy of [2, 1, 0, 3]) {
        let clear = true;
        try {
            for (let h = 0; h < 4; h++) {
                const blk = blockAt(dim,{ x: tx, y: ty + dy + h, z: tz });
                if (!blk?.isAir) {
                    clear = false;
                    break;
                }
            }
        } catch { clear=false; }
        if (clear) {
            return { x: targetLoc.x, y: targetLoc.y + dy, z: targetLoc.z };
        }
    }
    return null;
}

function findGroundUnder(dim, loc) {
    const bx = Math.floor(loc.x);
    const bz = Math.floor(loc.z);
    const startY = Math.floor(loc.y);
    try {
        for (let y = startY; y >= startY - 28; y--) {
            const below = blockAt(dim,{ x: bx, y: y - 1, z: bz });
            const at = blockAt(dim,{ x: bx, y, z: bz });
            if (supportsFeet(below) && at?.isAir) {
                return { x: loc.x, y, z: loc.z };
            }
        }
    } catch {}
    return { x: loc.x, y: loc.y, z: loc.z };
}

function spawnCraterRing(dim, origin, radius, points, particleId) {
    for (let i = 0; i < points; i++) {
        const angle = (2 * Math.PI * i) / points;
        const x = origin.x + Math.cos(angle) * radius;
        const z = origin.z + Math.sin(angle) * radius;
        try {
            dim.spawnParticle(particleId, { x, y: origin.y + 0.12, z });
        } catch {}
    }
}

function ownsSkyDunk(boss) {
    return (
        boss.isValid() &&
        Boolean(boss.getProperty("infected:teleporting") || boss.getProperty("infected:slamming")) &&
        !["dying", "roaring", "throwing", "emerging", "vortexing", "barraging"].some((s) =>
            boss.getProperty("infected:" + s)
        )
    );
}

function finish(boss, id, state) {
    if (active.get(id) !== state) return;
    active.delete(id);
    if (!boss.isValid()) return;
    try {
        if (boss.getProperty("infected:slamming")) {
            boss.triggerEvent("infected:finish_slam");
        } else if (boss.getProperty("infected:teleporting")) {
            boss.triggerEvent("infected:finish_teleport");
        }
    } catch {}
}

export function cancelSkyDunk(boss) {
    const id = boss.id;
    const state = active.get(id);
    if (!state) return;
    state.cancelled = true;
    active.delete(id);
}

export function isSkyDunkActive(bossId) {
    return active.has(bossId);
}

function detonateCrater(boss, primaryTarget, groundLoc, helpers) {
    const dim = boss.dimension;
    const dmgScale = helpers?.getDamageScale?.(boss) ?? 1.0;
    const kbScale = helpers?.getKnockbackScale?.(boss) ?? 1.0;

    // Land boss cleanly on ground impact spot
    try {
        boss.tryTeleport(groundLoc, { checkForBlocks: true, keepVelocity: false });
    } catch {}

    // Spectator-audible meteor crater visuals & audio
    try {
        dim.spawnParticle("infected:crystal_nova_ring", { x: groundLoc.x, y: groundLoc.y + 0.15, z: groundLoc.z });
        dim.spawnParticle("infected:enrage_burst", { x: groundLoc.x, y: groundLoc.y + 1.2, z: groundLoc.z });
        dim.spawnParticle("infected:slam_fist_impact", { x: groundLoc.x, y: groundLoc.y + 0.2, z: groundLoc.z });
        dim.playSound("mace.heavy_smash_ground", groundLoc, { volume: 3.0, pitch: 0.52 });
        dim.playSound("random.explode", groundLoc, { volume: 2.8, pitch: 0.48 });
        dim.playSound("infected.mutant.fracture", groundLoc, { volume: 2.4, pitch: 0.5 });
    } catch {}

    spawnCraterRing(dim, groundLoc, 3.0, 10, "infected:slam_wave_shards");
    spawnCraterRing(dim, groundLoc, 3.0, 10, "minecraft:dust_plume");
    system.runTimeout(() => {
        spawnCraterRing(dim, groundLoc, 6.0, 14, "infected:slam_wave_shards");
        spawnCraterRing(dim, groundLoc, 6.0, 14, "minecraft:dust_plume");
    }, 2);
    system.runTimeout(() => {
        spawnCraterRing(dim, groundLoc, 8.5, 18, "infected:slam_wave_shards");
        spawnCraterRing(dim, groundLoc, 8.5, 18, "minecraft:dust_plume");
    }, 4);

    // Slam the dunked flyer into the dirt first so it's inside the crater
    const inCrater=()=>primaryTarget?.isValid() && primaryTarget.dimension?.id===dim.id &&
        Math.hypot(primaryTarget.location.x-groundLoc.x,primaryTarget.location.z-groundLoc.z)<=SKYDUNK.craterCoreRadius;
    if (!inCrater()) primaryTarget=null;
    if (primaryTarget) {
        try {
            primaryTarget.tryTeleport(
                { x: groundLoc.x + 1.2, y: groundLoc.y + 0.2, z: groundLoc.z },
                { checkForBlocks: true, keepVelocity: false }
            );
            if (primaryTarget.typeId !== "minecraft:player" && typeof primaryTarget.applyImpulse === "function") {
                primaryTarget.clearVelocity?.();
                primaryTarget.applyImpulse({ x: 0, y: -1.6, z: 0 });
            }
        } catch {}
    }

    const seen = new Set([boss.id]);
    const pushQueue = [];
    const maxDistance = Math.hypot(SKYDUNK.craterRadius, SKYDUNK.craterHeight) + 0.5;
    let candidates = [];
    try {
        candidates = dim.getEntities({ location: groundLoc, maxDistance });
    } catch {}

    for (const target of candidates) {
        try {
            if (!target || seen.has(target.id) || !eligible(target,boss)) continue;
            const p = target.location;
            const dx = p.x - groundLoc.x;
            const dz = p.z - groundLoc.z;
            const dy = p.y - groundLoc.y;
            const horiz = Math.hypot(dx, dz);
            if (horiz > SKYDUNK.craterRadius || Math.abs(dy) > SKYDUNK.craterHeight) continue;

            seen.add(target.id);
            const isCore = horiz <= SKYDUNK.craterCoreRadius || target.id === primaryTarget?.id;
            const dmg = Math.max(1, Math.round((isCore ? SKYDUNK.coreDamage : SKYDUNK.edgeDamage) * dmgScale));
            const tid = target.id;
            hits.set(tid, { boss: boss.id, tick: system.currentTick });
            system.runTimeout(() => hits.delete(tid), 2);

            const dealt = combat.strike(boss,target,dmg, {
                cause: EntityDamageCause.entityAttack,
                damagingEntity: boss,
            });
            if (dealt) {
                const outX = horiz > 0.05 ? dx : Math.cos(seen.size * 1.9);
                const outZ = horiz > 0.05 ? dz : Math.sin(seen.size * 1.9);
                // Keep the primary dunked flyer pinned low (small horizontal stagger, no sky-lift!)
                if (target.id === primaryTarget?.id) {
                    pushQueue.push({ target, dx: outX, dz: outZ, push: 1.8 * kbScale, lift: 0.12 });
                } else {
                    pushQueue.push({
                        target,
                        dx: outX,
                        dz: outZ,
                        push: (isCore ? SKYDUNK.pushCore : SKYDUNK.pushEdge) * kbScale,
                        lift: isCore ? SKYDUNK.liftCore : SKYDUNK.liftEdge,
                    });
                }
            }
        } catch {}
    }

    if (pushQueue.length > 0) {
        system.run(() => {
            for (const item of pushQueue) {
                try {
                    if (item.target.isValid && !item.target.isValid()) continue;
                    safeKnockback(item.target, item.dx, item.dz, item.push, item.lift);
                } catch {}
            }
        });
    }

    // 2.0s anti-air grounding suppression so flying bosses (Wither, Blaze, etc.) stay in melee reach
    if (primaryTarget && primaryTarget.typeId !== "minecraft:player") {
        const ceilingY = groundLoc.y + 1.8;
        for (let t = SKYDUNK.pinStep; t <= SKYDUNK.pinTicks; t += SKYDUNK.pinStep) {
            system.runTimeout(() => {
                try {
                    if (!boss.isValid() || boss.getProperty("infected:dying")) return;
                    if (!inCrater()) return;
                    if (primaryTarget.location.y > ceilingY) {
                        primaryTarget.clearVelocity?.();
                        primaryTarget.applyImpulse?.({ x: 0, y: -0.75, z: 0 });
                        dim.spawnParticle("infected:slam_wave_shards", primaryTarget.location);
                    }
                } catch {}
            }, t);
        }
    }

    // Camera shake for nearby spectators/players
    try {
        for (const p of dim.getEntities({ location: groundLoc, maxDistance: 24, type: "minecraft:player" })) {
            try {
                cameraShake(p,"camerashake add @s 0.42 0.45 positional");
            } catch {}
        }
    } catch {}
}

export function updateSkyDunk(boss, tick, target, helpers = {}) {
    const id = boss.id;
    if (active.has(id)) return true;

    if (!boss.getProperty("infected:chasing") && !combat.pairs.has(boss.id) && !combat.teams.has(boss.id)) return false;
    if (target?.typeId === "infected:mutant_iron_golem" || combat.external(target) && combat.mass(target)<=.22) return false; // too heavy to dunk out of its own leap
    if (
        ["roaring", "throwing", "teleporting", "emerging", "dying", "slamming", "vortexing", "barraging", "roar_ready"].some(
            (s) => boss.getProperty("infected:" + s)
        )
    ) {
        return false;
    }
    if (tick < (cooldown.get(id) ?? 0)) return false;
    if (!target || !eligible(target,boss)) return false;

    const bLoc = boss.location;
    const tLoc = target.location;
    const dy = tLoc.y - bLoc.y;
    const horiz = Math.hypot(tLoc.x - bLoc.x, tLoc.z - bLoc.z);
    if (dy < SKYDUNK.minHeightAbove || dy > SKYDUNK.maxHeightAbove || horiz > SKYDUNK.maxHorizRange) {
        return false;
    }

    const state = { cancelled: false, landed: false };
    try {
        helpers.faceTarget?.(boss, tLoc);
        boss.setProperty?.("infected:blink_intent",2);
        boss.triggerEvent("infected:start_teleport");
    } catch {
        return false;
    }

    active.set(id, state);
    const cdScale = helpers.getCooldownScale?.(boss) ?? 1.0;
    const baseCd = boss.getProperty("infected:enraged") ? SKYDUNK.rageCooldown : SKYDUNK.cooldown;
    const delay = Math.max(40, Math.round(baseCd * cdScale));
    cooldown.set(id, tick + delay);
    system.runTimeout(() => {
        if (cooldown.get(id) === tick + delay) cooldown.delete(id);
    }, delay);

    const dim = boss.dimension;
    // Departure afterimage & aerial target lock warning
    try {
        dim.spawnParticle("infected:teleport_afterimage", { x: bLoc.x, y: bLoc.y + 0.1, z: bLoc.z });
        dim.spawnParticle("infected:vortex_core_charge", { x: tLoc.x, y: tLoc.y + 0.5, z: tLoc.z });
        dim.playSound("mob.endermen.portal", bLoc, { volume: 2.2, pitch: 0.55 });
        dim.playSound("infected.mutant.tinkle", tLoc, { volume: 2.0, pitch: 1.35 });
    } catch {}

    const ready = () => active.get(id) === state && !state.cancelled && ownsSkyDunk(boss);

    // Tick 14: Warp directly above the airborne target and launch into meteor slam
    system.runTimeout(() => {
        if (!ready()) return;
        try {
            if (target.isValid && !target.isValid()) {
                finish(boss, id, state);
                return;
            }
            const curTLoc = target.location;
            const warpSpot = findAirWarpSpot(dim, curTLoc);
            if (!warpSpot || target.dimension?.id!==dim.id) return finish(boss,id,state);
            const departLoc = boss.location;

            dim.spawnParticle("infected:teleport_afterimage", { x: departLoc.x, y: departLoc.y + 0.1, z: departLoc.z });
            if (!boss.tryTeleport(warpSpot, { checkForBlocks: true, keepVelocity: false })) return finish(boss,id,state);
            helpers.faceTarget?.(boss, curTLoc);
            boss.triggerEvent("infected:start_slam");

            // Visual comet burst + downward momentum on both boss and airborne rival
            dim.spawnParticle("infected:enrage_burst", warpSpot);
            dim.spawnParticle("infected:slam_wave_shards", warpSpot);
            dim.playSound("mob.endermen.portal", warpSpot, { volume: 2.8, pitch: 0.45 });
            dim.playSound("mob.ravager.roar", warpSpot, { volume: 2.5, pitch: 0.78 });

            try {
                boss.clearVelocity?.();
                boss.applyImpulse?.({ x: 0, y: -1.8, z: 0 });
            } catch {}
            if (target.typeId !== "minecraft:player" && typeof target.applyImpulse === "function") {
                try {
                    target.clearVelocity?.();
                    target.applyImpulse({ x: 0, y: -2.2, z: 0 });
                } catch {}
            }

            const groundSpot = findGroundUnder(dim, curTLoc);

            // Meteor trail mid-drop
            system.runTimeout(() => {
                if (!ready() || state.landed) return;
                try {
                    const midY = (warpSpot.y + groundSpot.y) * 0.5;
                    dim.spawnParticle("infected:slam_wave_shards", { x: groundSpot.x, y: midY, z: groundSpot.z });
                    dim.spawnParticle("minecraft:dust_plume", { x: groundSpot.x, y: midY, z: groundSpot.z });
                } catch {}
            }, Math.floor(SKYDUNK.impactDelay / 2));

            // Meteor crater impact
            system.runTimeout(() => {
                if (!ready() || state.landed) return;
                state.landed = true;
                detonateCrater(boss, target, groundSpot, helpers);
            }, SKYDUNK.impactDelay);
        } catch {}
    }, SKYDUNK.warpTick);

    system.runTimeout(() => finish(boss, id, state), SKYDUNK.recoveryTick);
    return true;
}
