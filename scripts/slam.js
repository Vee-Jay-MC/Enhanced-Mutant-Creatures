import { system, EntityDamageCause, GameMode } from "@minecraft/server";

// 20 ticks/s. The attack clip runs at 0.75x, with fists down at clip time 0.60.
const SLAM = {
    damage: 14, range: 12, halfAngle: 45, height: 1.5, falloffStart: 3, edgeScale: 0.6,
    push: 3.6, lift: 0.68, tell: 8, contact: 16, recoveryEnd: 36, waveTicks: 8,
    cooldown: 180, rageCooldown: 130,
};
const active = new Map();
const cooldown = new Map();
const hits = new Map();
const radians = Math.PI / 180;

export function isSlamDamage(boss, target, tick) {
    const hit = hits.get(target.id);
    return hit?.boss === boss.id && hit.tick === tick;
}

function eligible(target) {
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

function safeKnockback(entity, dx, dz, horiz, vert, impulseHorizScale = 0.32, impulseVertScale = 0.95) {
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    // Non-player mobs (including 100% knockback-resistant Iron Golems, Wardens, Ravagers)
    // use clearVelocity() + applyImpulse() so Ground Slam always blasts them cleanly.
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

function inWedge(origin, yaw, point) {
    const dx = point.x - origin.x, dz = point.z - origin.z;
    const distance = Math.hypot(dx, dz);
    if (!distance || distance > SLAM.range || Math.abs(point.y - origin.y) > SLAM.height) return false;
    const forward = dz * Math.cos(yaw) - dx * Math.sin(yaw);
    return forward + 1e-9 >= distance * Math.cos(SLAM.halfAngle * radians);
}

function spawnGround(dim, origin, yaw, radius, side = 0, particleId = "minecraft:dust_plume") {
    const x = origin.x - Math.sin(yaw) * radius + Math.cos(yaw) * side;
    const z = origin.z + Math.cos(yaw) * radius + Math.sin(yaw) * side;
    try {
        let y = origin.y;
        for (const dy of [0, 1, -1]) {
            const floor = Math.floor(origin.y) + dy;
            if (dim.getBlock({x, y: floor - 1, z})?.isSolid && dim.getBlock({x, y: floor, z})?.isAir) {
                y = floor;
                break;
            }
        }
        dim.spawnParticle(particleId, {x, y: y + 0.08, z});
    } catch {} // A wave can reach an unloaded chunk.
}

function impact(boss) {
    const dim = boss.dimension, origin = boss.location;
    const yaw = boss.getRotation().y * radians;
    // Ground projections of the two wrists at clip time 0.60, including the 1.05 render scale.
    for (const [side, forward] of [[-1.8, 2.92], [1.83, 2.72]]) {
        for (const offset of [-0.15, 0.1, 0.35]) spawnGround(dim, origin, yaw, forward + offset, side);
        spawnGround(dim, origin, yaw, forward + 0.1, side, "infected:slam_fist_impact");
    }
    for (const [sound, pitch] of [["mace.heavy_smash_ground", 0.72], ["random.explode", 0.62]]) {
        try { dim.playSound(sound, origin, {volume: 2, pitch}); } catch {}
    }
    // Freeze the wave at the contact transform. It cannot follow the boss or deal extra hits.
    for (let step = 0; step <= SLAM.waveTicks; step++) {
        const radius = 0.55 + (SLAM.range - 0.55) * step / SLAM.waveTicks;
        const draw = () => {
            const segments = Math.ceil(radius * 2);
            for (let i = 0; i <= segments; i++) {
                const angle = (2 * i / segments - 1) * SLAM.halfAngle * radians;
                spawnGround(dim, origin, yaw + angle, radius);
                if (i % 2 === 0 || i === segments) {
                    spawnGround(dim, origin, yaw + angle, radius, 0, "infected:slam_wave_shards");
                }
            }
        };
        if (step) system.runTimeout(draw, step);
        else draw();
    }

    const seen = new Set([boss.id]);
    const pushQueue = [];
    const maxDistance = Math.hypot(SLAM.range, SLAM.height) + 0.1;
    for (const target of dim.getEntities({location: origin, maxDistance})) {
        try {
            if (seen.has(target.id) || !eligible(target)) continue;
            const p = target.location;
            if (!inWedge(origin, yaw, p)) continue;
            seen.add(target.id);
            const dx = p.x - origin.x, dz = p.z - origin.z, d = Math.hypot(dx, dz);
            if (target.typeId === "minecraft:player") {
                try { target.runCommand("camerashake add @s 0.28 0.3 positional"); } catch {}
            }
            const scale = d > SLAM.falloffStart ? SLAM.edgeScale : 1;
            const id = target.id;
            hits.set(id, {boss: boss.id, tick: system.currentTick});
            system.runTimeout(() => hits.delete(id), 2);
            if (target.applyDamage(Math.round(SLAM.damage * scale), {
                cause: EntityDamageCause.entityAttack, damagingEntity: boss,
            })) {
                pushQueue.push({target, dx, dz, push: SLAM.push * scale, lift: SLAM.lift});
            }
        } catch {} // A killed or unloaded target must not cancel the rest of the wedge.
    }
    if (pushQueue.length > 0) {
        system.run(() => {
            for (const item of pushQueue) {
                try {
                    if (item.target.isValid && !item.target.isValid()) continue;
                    safeKnockback(item.target, item.dx, item.dz, item.push, item.lift, 0.36, 1.0);
                } catch {}
            }
        });
    }
}

function ownsPose(boss) {
    return boss.isValid() && boss.getProperty("infected:slamming") &&
        !["dying", "roaring", "throwing", "teleporting", "emerging", "vortexing", "barraging"].some(
            state => boss.getProperty("infected:" + state));
}

function finish(boss, id, swing) {
    if (active.get(id) !== swing) return;
    active.delete(id);
    if (ownsPose(boss)) boss.triggerEvent("infected:finish_slam");
}

export function interruptSlam(boss) {
    const id = boss.id, swing = active.get(id);
    if (!swing || swing.landed) return;
    swing.cancelled = true;
    // Allow death/enrage to take ownership before restoring any melee goals.
    system.run(() => finish(boss, id, swing));
}

// Called by the existing boss AI scan. Only the one-shot contact callback can deal damage.
export function updateSlam(boss, tick) {
    const id = boss.id;
    if (active.has(id)) return true;
    if (ownsPose(boss)) { // Script reload during windup. Never replay a pending hit.
        boss.triggerEvent("infected:finish_slam");
        return true;
    }
    if (!boss.getProperty("infected:chasing") || !boss.getProperty("infected:in_melee_range") ||
        ["roaring", "throwing", "teleporting", "emerging", "dying", "vortexing", "barraging", "roar_ready"].some(
            state => boss.getProperty("infected:" + state)) || tick < (cooldown.get(id) ?? 0)) return false;
    const origin = boss.location, yaw = boss.getRotation().y * radians;
    if (!boss.dimension.getEntities({location: origin, maxDistance: Math.hypot(SLAM.range, SLAM.height) + 0.1}).some(
        t => eligible(t) && inWedge(origin, yaw, t.location))) return false;

    const swing = {cancelled: false, landed: false};
    boss.triggerEvent("infected:start_slam");
    active.set(id, swing);
    const delay = boss.getProperty("infected:enraged") ? SLAM.rageCooldown : SLAM.cooldown;
    cooldown.set(id, tick + delay);
    system.runTimeout(() => { if (cooldown.get(id) === tick + delay) cooldown.delete(id); }, delay);
    const ready = () => active.get(id) === swing && !swing.cancelled && ownsPose(boss);
    system.runTimeout(() => {
        if (ready()) boss.dimension.playSound("mob.zoglin.angry", boss.location, {volume: 1.4, pitch: 0.65});
    }, SLAM.tell);
    system.runTimeout(() => {
        if (!ready() || swing.landed) return;
        swing.landed = true;
        impact(boss);
    }, SLAM.contact);
    system.runTimeout(() => finish(boss, id, swing), SLAM.recoveryEnd);
    return true;
}
