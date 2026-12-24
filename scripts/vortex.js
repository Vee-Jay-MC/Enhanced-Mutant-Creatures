import { combat } from "./battle_sense.js";
import { cameraShake, blockAt, supportsFeet } from "./runtime.js";
import { system, EntityDamageCause, GameMode } from "@minecraft/server";

// Phase 2 signature attack: Crystal Vortex Pull -> 360-degree Crystal Nova.
// Timings are in 20Hz ticks synced 1:1 to animation.mutant_zombie.vortex (2.60s = 52 ticks).
export const VORTEX = {
    triggerMinRange: 4.5,
    triggerMaxRange: 32.0,
    pullRange: 78.0,        // 6x larger gravitational radius
    pullHeight: 24.0,
    pullStopRadius: 2.2,
    pullBrakeRadius: 6.0,
    pullStrengthMin: 1.05,  // strong pull even at the 78-block rim
    pullStrengthMax: 1.85,  // violent high-speed yank across mid-range
    pullStrengthClose: 0.48,
    pullLift: 0.16,         // slight lift so pulled mobs clear 1-block hills/ledges
    pullStart: 9,       // 0.45s
    pullEnd: 33,        // 1.65s
    pullStep: 2,        // every 0.10s
    crunchTick: 33,     // 1.65s final compression tell
    novaTick: 36,       // 1.80s exact 360-degree detonation
    recoveryEnd: 52,    // 2.60s
    novaRange: 12.0,      // full 360-degree 12-block blast around the boss
    novaCoreRange: 6.0,   // inner lethal core
    novaHeight: 6.0,      // catches airborne / hillside pulled targets too
    novaDamage: 16,
    novaEdgeScale: 0.625, // 10 dmg at 6.0-12.0 blocks
    novaPushCore: 8.5,    // massive outward shockwave launch
    novaLiftCore: 0.92,
    novaPushEdge: 6.5,    // strong outward launch across the full 12-block radius
    novaLiftEdge: 0.78,
    cooldown: 280,      // 14.0s
};

const active = new Map();
const cooldown = new Map();
const hits = new Map();

export function isVortexDamage(boss, target, tick) {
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

function safeKnockback(entity, dx, dz, horiz, vert, impulseHorizScale = 0.20, impulseVertScale = 0.92, clearFirst = true) {
    if (combat.hold(entity, () => safeKnockback(entity, dx, dz, horiz, vert, impulseHorizScale, impulseVertScale, clearFirst))) return; // hit-stop: it flies once the freeze is over
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    if (combat.push(entity, nx * horiz * impulseHorizScale, nz * horiz * impulseHorizScale, vert * impulseVertScale)) return;
    // The Mutant Iron Golem is too heavy to launch: it only rocks, and keeps its own momentum.
    if (entity.typeId === "infected:mutant_iron_golem") {
        try {
            entity.applyImpulse({ x: nx * horiz * impulseHorizScale * 0.08, y: 0, z: nz * horiz * impulseHorizScale * 0.08 });
        } catch {}
        return;
    }
    // Players cannot use applyImpulse() in Bedrock; use applyKnockback().
    // Non-player mobs (including 100% knockback-resistant Iron Golems, Wardens, Ravagers)
    // use clearVelocity() + applyImpulse() so Vortex Pull & Crystal Nova always move them cleanly.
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

function ownsPose(boss) {
    return (
        boss.isValid() &&
        Boolean(boss.getProperty("infected:vortexing")) &&
        !["dying", "roaring", "throwing", "teleporting", "emerging", "slamming", "barraging"].some((state) =>
            boss.getProperty("infected:" + state)
        )
    );
}

function finish(boss, id, state) {
    if (active.get(id) !== state) return;
    active.delete(id);
    if (ownsPose(boss)) {
        try {
            boss.triggerEvent("infected:finish_vortex");
        } catch {}
    }
}

export function cancelVortex(boss) {
    const id = boss.id;
    const state = active.get(id);
    if (!state) return;
    state.cancelled = true;
    active.delete(id);
}

export function isVortexActive(bossId) {
    return active.has(bossId);
}

function spawnRingParticles(dim, origin, radius, points, particleId) {
    for (let i = 0; i < points; i++) {
        const angle = (2 * Math.PI * i) / points;
        const x = origin.x + Math.cos(angle) * radius;
        const z = origin.z + Math.sin(angle) * radius;
        let y = origin.y;
        try {
            for (const dy of [0, 1, -1]) {
                const floor = Math.floor(origin.y) + dy;
                if (supportsFeet(blockAt(dim,{ x, y: floor - 1, z })) && blockAt(dim,{ x, y: floor, z })?.isAir) {
                    y = floor;
                    break;
                }
            }
            dim.spawnParticle(particleId, { x, y: y + 0.1, z });
        } catch {}
    }
}

function pullPulse(boss, stepIndex) {
    const dim = boss.dimension;
    const origin = boss.location;

    if (stepIndex % 2 === 0) {
        try {
            dim.spawnParticle("infected:vortex_pull_swirl", { x: origin.x, y: origin.y + 0.35, z: origin.z });
            dim.spawnParticle("infected:vortex_pull_far", { x: origin.x, y: origin.y + 0.6, z: origin.z });
            dim.spawnParticle("infected:vortex_core_charge", { x: origin.x, y: origin.y + 0.1, z: origin.z });
        } catch {}
    }

    if (stepIndex === 0 || stepIndex === 4 || stepIndex === 8) {
        const pitch = 0.62 + stepIndex * 0.065;
        try {
            dim.playSound("infected.mutant.tinkle", origin, { volume: 2.2, pitch: pitch + 0.15 });
        } catch {}
    }

    const maxDistance = Math.hypot(VORTEX.pullRange, VORTEX.pullHeight) + 0.2;
    let candidates;
    try {
        candidates = dim.getEntities({ location: origin, maxDistance });
    } catch {
        return;
    }

    const shakeOnThisPulse = stepIndex === 2 || stepIndex === 6 || stepIndex === 10;
    let streamsDrawn = 0;
    for (const target of candidates) {
        try {
            if (!target || target.id === boss.id || !eligible(target,boss)) continue;
            const p = target.location;
            const dx = origin.x - p.x;
            const dz = origin.z - p.z;
            const dy = p.y - origin.y;
            const horiz = Math.hypot(dx, dz);
            if (horiz > VORTEX.pullRange || Math.abs(dy) > VORTEX.pullHeight) continue;

            if (horiz > VORTEX.pullStopRadius) {
                let strength;
                if (horiz < VORTEX.pullBrakeRadius) {
                    // Taper inside 6 blocks so entities yank right into the boss without overshooting past him
                    const b = (horiz - VORTEX.pullStopRadius) / (VORTEX.pullBrakeRadius - VORTEX.pullStopRadius);
                    strength = VORTEX.pullStrengthClose + (VORTEX.pullStrengthMax - VORTEX.pullStrengthClose) * b;
                } else {
                    const t = 1 - Math.min(1, (horiz - VORTEX.pullBrakeRadius) / (VORTEX.pullRange - VORTEX.pullBrakeRadius));
                    strength = VORTEX.pullStrengthMin + (VORTEX.pullStrengthMax - VORTEX.pullStrengthMin) * t;
                }
                const lift = dy > 1.5 ? 0 : horiz < VORTEX.pullBrakeRadius ? 0.08 : VORTEX.pullLift;
                safeKnockback(target, dx, dz, strength, lift, 0.48, 0.95, true);

                // Spectator-visible gravity tether stream particles pulling toward the boss's chest
                if (streamsDrawn < 4 && stepIndex % 2 === 0 && horiz >= 3.5) {
                    streamsDrawn++;
                    const chestY = origin.y + 2.2;
                    for (const frac of [0.25, 0.55, 0.8]) {
                        try {
                            dim.spawnParticle(
                                frac === 0.55 ? "infected:slam_wave_shards" : "minecraft:mob_portal",
                                {
                                    x: p.x + dx * frac,
                                    y: p.y + 1.0 + (chestY - (p.y + 1.0)) * frac,
                                    z: p.z + dz * frac,
                                }
                            );
                        } catch {}
                    }
                }
            }

            if (shakeOnThisPulse && target.typeId === "minecraft:player") {
                try {
                    cameraShake(target,"camerashake add @s 0.10 0.22 positional");
                } catch {}
            }
        } catch {}
    }
}

function detonateNova(boss, helpers = {}) {
    const dim = boss.dimension;
    const origin = boss.location;
    const dmgScale = helpers?.getDamageScale?.(boss) ?? 1.0;
    const kbScale = helpers?.getKnockbackScale?.(boss) ?? 1.0;

    try {
        // Multi-layered outward violet nova release burst (readable from spectator height)
        dim.spawnParticle("infected:crystal_nova_ring", { x: origin.x, y: origin.y + 0.15, z: origin.z });
        dim.spawnParticle("infected:crystal_nova_ring", { x: origin.x, y: origin.y + 1.6, z: origin.z });
        dim.spawnParticle("infected:overdrive_cataclysm", { x: origin.x, y: origin.y + 0.4, z: origin.z });
        dim.spawnParticle("infected:enrage_burst", { x: origin.x, y: origin.y + 2.0, z: origin.z });
        dim.spawnParticle("minecraft:knockback_roar_particle", { x: origin.x, y: origin.y + 1.2, z: origin.z });
        dim.playSound("random.explode", origin, { volume: 2.8, pitch: 0.55 });
        dim.playSound("mace.heavy_smash_ground", origin, { volume: 2.8, pitch: 0.65 });
        dim.playSound("infected.mutant.fracture", origin, { volume: 2.4, pitch: 0.5 });
    } catch {}

    // Expanding 360-degree crystal shard, dirt debris & dust shockwave rings out to 12 blocks
    spawnRingParticles(dim, origin, 3.5, 12, "infected:slam_wave_shards");
    spawnRingParticles(dim, origin, 3.5, 10, "infected:slam_dirt_debris");
    spawnRingParticles(dim, origin, 3.5, 8, "minecraft:dust_plume");
    system.runTimeout(() => {
        spawnRingParticles(dim, origin, 7.5, 18, "infected:slam_wave_shards");
        spawnRingParticles(dim, origin, 7.5, 14, "infected:slam_dirt_debris");
        spawnRingParticles(dim, origin, 7.5, 10, "minecraft:dust_plume");
    }, 2);
    system.runTimeout(() => {
        spawnRingParticles(dim, origin, 11.5, 22, "infected:slam_wave_shards");
        spawnRingParticles(dim, origin, 11.5, 16, "infected:slam_dirt_debris");
        spawnRingParticles(dim, origin, 11.5, 12, "minecraft:dust_plume");
    }, 4);

    const seen = new Set([boss.id]);
    const maxDistance = Math.hypot(VORTEX.novaRange, VORTEX.novaHeight) + 0.5;
    let candidates;
    try {
        candidates = dim.getEntities({ location: origin, maxDistance });
    } catch {
        candidates = [];
    }

    const blastQueue = [];
    for (const target of candidates) {
        try {
            if (!target || seen.has(target.id) || !eligible(target,boss)) continue;
            const p = target.location;
            const dx = p.x - origin.x;
            const dz = p.z - origin.z;
            const dy = p.y - origin.y;
            const horiz = Math.hypot(dx, dz);
            if (horiz > VORTEX.novaRange || Math.abs(dy) > VORTEX.novaHeight) continue;

            seen.add(target.id);
            const isCore = horiz <= VORTEX.novaCoreRange;
            const dmg = Math.max(1, Math.round(VORTEX.novaDamage * (isCore ? 1 : VORTEX.novaEdgeScale) * dmgScale));
            const push = (isCore ? VORTEX.novaPushCore : VORTEX.novaPushEdge) * kbScale;
            const lift = isCore ? VORTEX.novaLiftCore : VORTEX.novaLiftEdge;
            const outX = horiz > 0.01 ? dx : Math.cos(seen.size * 2.1);
            const outZ = horiz > 0.01 ? dz : Math.sin(seen.size * 2.1);

            const tid = target.id;
            hits.set(tid, { boss: boss.id, tick: system.currentTick });
            system.runTimeout(() => hits.delete(tid), 2);

            const dealt = combat.strike(boss,target,dmg, {
                cause: EntityDamageCause.entityAttack,
                damagingEntity: boss,
            });
            // Queue outward blast 1 tick after applyDamage so vanilla attack knockback never overwrites it
            blastQueue.push({ target, outX, outZ, push, lift });
            if (dealt && isCore) {
                try {
                    target.addEffect("wither", 80, { amplifier: 0, showParticles: true });
                } catch {}
            }
        } catch {}
    }

    if (blastQueue.length > 0) {
        system.run(() => {
            for (const item of blastQueue) {
                try {
                    if (item.target.isValid && !item.target.isValid()) continue;
                    // Players get applyKnockback; mobs (including Iron Golems) get clearVelocity + applyImpulse
                    combat.fling(item.target,item.outX,item.outZ,item.push);
                    safeKnockback(item.target, item.outX, item.outZ, item.push, item.lift, 0.24, 0.98, true);
                } catch {}
            }
        });
    }

    // Impact camera shake for all nearby players within 18 blocks
    try {
        for (const p of dim.getEntities({ location: origin, maxDistance: 18, type: "minecraft:player" })) {
            try {
                cameraShake(p,"camerashake add @s 0.45 0.5 positional");
            } catch {}
        }
    } catch {}
}

export function updateVortex(boss, tick, helpers = {}) {
    const id = boss.id;
    if (active.has(id)) return true;
    if (ownsPose(boss)) {
        // World reload mid-vortex: cleanly restore movement without firing a stale nova
        try {
            boss.triggerEvent("infected:finish_vortex");
        } catch {}
        return true;
    }

    // Phase 2 signature attack only
    if (!boss.getProperty("infected:enraged") || (!boss.getProperty("infected:chasing") && !combat.pairs.has(boss.id) && !combat.teams.has(boss.id))) return false;
    if (
        ["roaring", "throwing", "teleporting", "emerging", "dying", "slamming", "barraging", "roar_ready"].some((s) =>
            boss.getProperty("infected:" + s)
        )
    ) {
        return false;
    }
    if (tick < (cooldown.get(id) ?? 0)) return false;

    const origin = boss.location;
    const maxDist = Math.hypot(VORTEX.triggerMaxRange, VORTEX.pullHeight) + 0.2;
    let hasKiter = false;
    try {
        hasKiter = boss.dimension.getEntities({ location: origin, maxDistance: maxDist }).some((t) => {
            if (!t || t.id === id || !eligible(t,boss)) return false;
            const p = t.location;
            const horiz = Math.hypot(p.x - origin.x, p.z - origin.z);
            if (horiz>12 && !combat.mass(t)) return false;
            return (
                horiz >= VORTEX.triggerMinRange &&
                horiz <= VORTEX.triggerMaxRange &&
                Math.abs(p.y - origin.y) <= VORTEX.pullHeight
            );
        });
    } catch {
        return false;
    }
    if (!hasKiter) return false;

    const state = { cancelled: false, detonated: false };
    try {
        boss.triggerEvent("infected:start_vortex");
    } catch {
        return false;
    }
    active.set(id, state);
    const cd = Math.max(40, Math.round(VORTEX.cooldown * (helpers?.getCooldownScale?.(boss) ?? 1.0)));
    cooldown.set(id, tick + cd);
    system.runTimeout(() => {
        if (cooldown.get(id) === tick + cd) cooldown.delete(id);
    }, cd);

    try {
        boss.dimension.playSound("infected.mutant.tinkle", origin, { volume: 1.4, pitch: 0.45 });
        boss.dimension.playSound("mob.endermen.portal", origin, { volume: 1.2, pitch: 0.55 });
    } catch {}

    const ready = () => active.get(id) === state && !state.cancelled && ownsPose(boss);

    // Both fists plant before the pull begins.
    system.runTimeout(() => {
        if (!ready()) return;
        try {
            const { x, y, z } = boss.location;
            const yaw = boss.getRotation().y * Math.PI / 180;
            for (const side of [-2.23, 2.23]) {
                const fx = x - Math.sin(yaw) * 1.64 + Math.cos(yaw) * side;
                const fz = z + Math.cos(yaw) * 1.64 + Math.sin(yaw) * side;
                boss.dimension.spawnParticle("infected:slam_dirt_impact", { x: fx, y: y + 0.08, z: fz });
                boss.dimension.spawnParticle("infected:slam_fist_impact", { x: fx, y: y + 0.08, z: fz });
            }
            boss.dimension.playSound("mace.heavy_smash_ground", boss.location, { volume: 2.4, pitch: 0.65 });
            boss.dimension.playSound("dig.gravel", boss.location, { volume: 2.2, pitch: 0.65 });
        } catch {}
    }, 6);

    // 1.20s gravity pull channel (t = 9..33 ticks, every 2 ticks)
    let stepIndex = 0;
    for (let t = VORTEX.pullStart; t <= VORTEX.pullEnd; t += VORTEX.pullStep) {
        const idx = stepIndex++;
        system.runTimeout(() => {
            if (ready()) pullPulse(boss, idx);
        }, t);
    }

    // Final compression flash right before nova
    system.runTimeout(() => {
        if (!ready()) return;
        try {
            boss.dimension.spawnParticle("infected:vortex_core_charge", boss.location);
            boss.dimension.playSound("mob.endermen.portal", boss.location, { volume: 1.3, pitch: 1.45 });
        } catch {}
    }, VORTEX.crunchTick);

    // 360-degree Crystal Nova detonation
    system.runTimeout(() => {
        if (!ready() || state.detonated) return;
        state.detonated = true;
        detonateNova(boss, helpers);
    }, VORTEX.novaTick);

    // End animation & resume Phase 2 combat
    system.runTimeout(() => finish(boss, id, state), VORTEX.recoveryEnd);
    return true;
}
