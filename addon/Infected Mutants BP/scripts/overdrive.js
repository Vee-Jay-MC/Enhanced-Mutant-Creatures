import { combat } from "./battle_sense.js";
import { cameraShake } from "./runtime.js";
import { system, EntityDamageCause, GameMode } from "@minecraft/server";

// Phase 3 "Crystal Cataclysm" Last Stand (<= 15% HP, once per fight) + Non-Griefing Death Implosion.
export const OVERDRIVE = {
    hpThresholdRatio: 0.15,  // Triggers at <= 15% max HP (~96 HP on 640 HP base)
    healRatio: 0.25,         // Comeback burst heal (+160 HP on 640 HP base)
    surgeResistanceAmp: 4,   // Brief uninterruptible surge during the 1.5s cataclysm
    surgeResistanceTicks: 30,
    shockwaveRadius: 14.0,
    shockwaveHeight: 6.0,
    shockwaveDamage: 14,
    shockwavePush: 7.5,
    shockwaveLift: 0.95,
    cooldownScale: 0.80,     // 20% faster special attack cadence in Phase 3
    damageScale: 1.15,       // +15% special damage in Phase 3
    knockbackScale: 1.18,    // +18% knockback in Phase 3
};

const triggered = new Set();
const hits = new Map();

export function isOverdriveDamage(boss, target, tick) {
    const hit = hits.get(target.id);
    return hit?.boss === boss.id && hit.tick === tick;
}

export function resetOverdrive(bossId) {
    triggered.delete(bossId);
}

export function getCooldownScale(boss) {
    try {
        return boss?.getProperty?.("infected:overdrive") ? OVERDRIVE.cooldownScale : 1.0;
    } catch {
        return 1.0;
    }
}

export function getDamageScale(boss, arenaDamageMultiplier = 1.0) {
    let scale = Number(arenaDamageMultiplier) || 1.0;
    try {
        if (boss?.getProperty?.("infected:overdrive")) scale *= OVERDRIVE.damageScale;
    } catch {}
    return scale;
}

export function getKnockbackScale(boss) {
    try {
        return boss?.getProperty?.("infected:overdrive") ? OVERDRIVE.knockbackScale : 1.0;
    } catch {
        return 1.0;
    }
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

function safeKnockback(entity, dx, dz, horiz, vert, impulseHorizScale = 0.25, impulseVertScale = 0.98) {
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

function spawnRing(dim, origin, radius, points, particleId) {
    for (let i = 0; i < points; i++) {
        const angle = (2 * Math.PI * i) / points;
        const x = origin.x + Math.cos(angle) * radius;
        const z = origin.z + Math.sin(angle) * radius;
        try {
            dim.spawnParticle(particleId, { x, y: origin.y + 0.15, z });
        } catch {}
    }
}

// quiet: no shockwave, for when it rises straight into a grab.
export function triggerOverdrive(boss, helpers = {}, quiet = false) {
    if (!boss || (typeof boss.isValid === "function" && !boss.isValid())) return false;
    if (boss.getProperty?.("infected:dying") || boss.getProperty?.("infected:emerging")) return false;
    if (triggered.has(boss.id) || boss.getProperty?.("infected:overdrive")) return false;

    triggered.add(boss.id);
    try {
        boss.triggerEvent("infected:enter_overdrive");
    } catch {}

    // Brief surge protection + comeback second-wind heal
    try {
        boss.addEffect("resistance", OVERDRIVE.surgeResistanceTicks, {
            amplifier: OVERDRIVE.surgeResistanceAmp,
            showParticles: false,
        });
        boss.addEffect("speed", 200, { amplifier: 1, showParticles: false });
        boss.addEffect("strength", 200, { amplifier: 1, showParticles: false });
    } catch {}

    try {
        const health = boss.getComponent?.("minecraft:health");
        if (health && health.currentValue > 0) {
            const maxHp = Number(health.effectiveMax ?? health.defaultValue ?? 640);
            const healAmount = Math.round(maxHp * OVERDRIVE.healRatio);
            health.setCurrentValue(Math.min(maxHp, health.currentValue + healAmount));
        }
    } catch {}

    const dim = boss.dimension;
    const origin = boss.location;

    // Dramatic Phase 3 Cataclysm visuals & spectator-audible sound mix
    try {
        dim.spawnParticle("infected:overdrive_cataclysm", { x: origin.x, y: origin.y + 0.2, z: origin.z });
        dim.spawnParticle("infected:crystal_nova_ring", { x: origin.x, y: origin.y + 0.15, z: origin.z });
        dim.spawnParticle("infected:enrage_burst", { x: origin.x, y: origin.y + 2.2, z: origin.z });
        dim.playSound("mob.warden.roar", origin, { volume: 3.0, pitch: 0.65 });
        dim.playSound("random.explode", origin, { volume: 3.0, pitch: 0.48 });
        dim.playSound("ambient.weather.thunder", origin, { volume: 2.8, pitch: 0.85 });
        dim.playSound("infected.mutant.fracture", origin, { volume: 2.6, pitch: 0.45 });
    } catch {}

    spawnRing(dim, origin, 4.5, 12, "infected:slam_wave_shards");
    system.runTimeout(() => spawnRing(dim, origin, 9.0, 18, "infected:slam_wave_shards"), 2);
    system.runTimeout(() => spawnRing(dim, origin, 13.5, 22, "infected:slam_wave_shards"), 4);

    // 14-block 360-degree Cataclysm Shockwave
    const dmgScale = helpers?.getDamageScale?.(boss) ?? OVERDRIVE.damageScale;
    const dmg = Math.max(1, Math.round(OVERDRIVE.shockwaveDamage * dmgScale));
    const seen = new Set([boss.id]);
    const pushQueue = [];
    let candidates = [];
    try {
        if (!quiet) candidates = dim.getEntities({
            location: origin,
            maxDistance: Math.hypot(OVERDRIVE.shockwaveRadius, OVERDRIVE.shockwaveHeight) + 0.5,
        });
    } catch {}

    for (const target of candidates) {
        try {
            if (!target || seen.has(target.id) || !eligible(target,boss)) continue;
            const p = target.location;
            const dx = p.x - origin.x;
            const dz = p.z - origin.z;
            const dy = p.y - origin.y;
            const horiz = Math.hypot(dx, dz);
            if (horiz > OVERDRIVE.shockwaveRadius || Math.abs(dy) > OVERDRIVE.shockwaveHeight) continue;

            seen.add(target.id);
            const tid = target.id;
            hits.set(tid, { boss: boss.id, tick: system.currentTick });
            system.runTimeout(() => hits.delete(tid), 2);

            combat.strike(boss,target,dmg, {
                cause: EntityDamageCause.entityAttack,
                damagingEntity: boss,
            });
            const outX = horiz > 0.05 ? dx : Math.cos(seen.size * 2.1);
            const outZ = horiz > 0.05 ? dz : Math.sin(seen.size * 2.1);
            pushQueue.push({ target, outX, outZ });
        } catch {}
    }

    if (pushQueue.length > 0) {
        system.run(() => {
            for (const item of pushQueue) {
                try {
                    if (item.target.isValid && !item.target.isValid()) continue;
                    safeKnockback(item.target, item.outX, item.outZ, OVERDRIVE.shockwavePush, OVERDRIVE.shockwaveLift);
                } catch {}
            }
        });
    }

    try {
        for (const p of dim.getEntities({ location: origin, maxDistance: 28, type: "minecraft:player" })) {
            try {
                cameraShake(p,"camerashake add @s 0.55 0.7 positional");
            } catch {}
        }
    } catch {}

    return true;
}

export function checkOverdrive(boss, helpers = {}) {
    if (!boss || (typeof boss.isValid === "function" && !boss.isValid())) return false;
    if (boss.getProperty?.("infected:dying") || boss.getProperty?.("infected:emerging")) return false;
    if (triggered.has(boss.id) || boss.getProperty?.("infected:overdrive")) return false;

    if (boss.getProperty?.("infected:undying")) return false; // its comeback is the false death (false_death.js)

    try {
        const health = boss.getComponent?.("minecraft:health");
        if (!health || health.currentValue <= 0) return false;
        const maxHp = Number(health.effectiveMax ?? health.defaultValue ?? 640);
        if (health.currentValue <= maxHp * OVERDRIVE.hpThresholdRatio) {
            return triggerOverdrive(boss, helpers);
        }
    } catch {}
    return false;
}

export function triggerDeathImplosion(boss) {
    if (!boss || (typeof boss.isValid === "function" && !boss.isValid())) return;
    triggered.delete(boss.id);
    const dim = boss.dimension;
    const origin = boss.location;

    // Non-griefing cinematic Crystal Implosion burst on death
    try {
        dim.spawnParticle("infected:overdrive_cataclysm", { x: origin.x, y: origin.y + 0.5, z: origin.z });
        dim.spawnParticle("infected:crystal_nova_ring", { x: origin.x, y: origin.y + 0.2, z: origin.z });
        dim.spawnParticle("infected:enrage_burst", { x: origin.x, y: origin.y + 1.8, z: origin.z });
        dim.spawnParticle("minecraft:dragon_death_explosion_emitter", { x: origin.x, y: origin.y + 1.5, z: origin.z });
        dim.playSound("random.explode", origin, { volume: 3.0, pitch: 0.42 });
        dim.playSound("infected.mutant.fracture", origin, { volume: 2.8, pitch: 0.45 });
        dim.playSound("mace.heavy_smash_ground", origin, { volume: 2.8, pitch: 0.52 });
    } catch {}

    spawnRing(dim, origin, 5.0, 14, "infected:slam_wave_shards");
    system.runTimeout(() => spawnRing(dim, origin, 9.5, 18, "infected:slam_wave_shards"), 2);

    try {
        for (const p of dim.getEntities({ location: origin, maxDistance: 28, type: "minecraft:player" })) {
            try {
                cameraShake(p,"camerashake add @s 0.48 0.65 positional");
            } catch {}
        }
    } catch {}
}
