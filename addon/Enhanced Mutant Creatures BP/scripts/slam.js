import { combat } from "./battle_sense.js";
import { cameraShake, blockAt, supportsFeet } from "./runtime.js";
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

function safeKnockback(entity, dx, dz, horiz, vert, impulseHorizScale = 0.32, impulseVertScale = 0.95) {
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

function spawnGround(dim, origin, yaw, radius, side = 0, particleId = "infected:slam_dirt_debris") {
    const x = origin.x - Math.sin(yaw) * radius + Math.cos(yaw) * side;
    const z = origin.z + Math.cos(yaw) * radius + Math.sin(yaw) * side;
    try {
        let y = origin.y;
        for (const dy of [0, 1, -1]) {
            const floor = Math.floor(origin.y) + dy;
            if (supportsFeet(blockAt(dim,{x, y: floor - 1, z})) && blockAt(dim,{x, y: floor, z})?.isAir) {
                y = floor;
                break;
            }
        }
        dim.spawnParticle(particleId, {x, y: y + 0.08, z});
    } catch {} // A wave can reach an unloaded chunk.
}

// Collision-checked heavy launch assist: guarantees heavy/knockback-resistant bosses
// (Iron Golems, Wardens, modded bosses) still travel the full knockback distance.
const heavyLaunches = new Map();
function launchHeavy(target, dx, dz, horiz, vert, travelBlocks) {
    const dist = Math.hypot(dx, dz);
    const nx = dist > 0.01 ? dx / dist : 0;
    const nz = dist > 0.01 ? dz / dist : 1;
    safeKnockback(target, nx, nz, horiz, vert, 0.30, 1.0);
    if (target.typeId === "infected:mutant_iron_golem") return;
    travelBlocks *= combat.weight(target);
    if (!travelBlocks || travelBlocks <= 0 || typeof target.tryTeleport !== "function") return;

    const start = target.location;
    const dimId = target.dimension?.id;
    const id = target.id;
    const token = {};
    heavyLaunches.set(id, token);
    const steps = Math.max(10, Math.min(18, Math.round(travelBlocks * 1.35)));
    const stride = travelBlocks / steps;
    let step = 0;

    function assist() {
        if (heavyLaunches.get(id) !== token) return;
        heavyLaunches.delete(id);
        try {
            if ((typeof target.isValid === "function" && !target.isValid()) || target.dimension?.id !== dimId) return;
            const p = target.location;
            const rx = p.x - start.x;
            const rz = p.z - start.z;
            const ry = p.y - start.y;
            const progress = rx * nx + rz * nz;
            if (Math.hypot(rx, ry, rz) > travelBlocks + 5 || progress < -1.5) return;
            const gap = ++step * stride - progress;
            if (gap > 0.05) {
                const d = Math.min(stride * 1.25, gap);
                const liftStep = step <= 3 ? 0.14 : 0;
                const dest = { x: p.x + nx * d, y: p.y + liftStep, z: p.z + nz * d };
                if (!target.tryTeleport(dest, { checkForBlocks: true, keepVelocity: true })) {
                    // Try pure horizontal step if ceiling blocked the tiny lift
                    if (!liftStep || !target.tryTeleport({ x: p.x + nx * d, y: p.y, z: p.z + nz * d }, { checkForBlocks: true, keepVelocity: true })) {
                        return;
                    }
                }
            }
            if (step < steps && progress < travelBlocks - 0.15) {
                heavyLaunches.set(id, token);
                system.runTimeout(assist, 1);
            }
        } catch {}
    }
    system.runTimeout(assist, 1);
}

// Roar contacts at 1.00, 1.70 and 2.55 seconds. Side offsets are positive to the boss's right.
const roarContacts = [
    { tick: 20, sides: [3.12], forward: 1.62, radius: 6, damage: 6, push: 7.2, lift: 0.72, travel: 8.5 },
    { tick: 34, sides: [-3.22], forward: 1.42, radius: 6, damage: 6, push: 7.2, lift: 0.72, travel: 8.5 },
    { tick: 51, sides: [-2, 2], forward: 3.22, radius: 9, damage: 10, push: 10.0, lift: 0.85, travel: 12.0 },
];

export function scheduleRoarSlams(boss, helpers = {}) {
    const dmgScale = helpers?.getDamageScale?.(boss) ?? 1.0;
    const kbScale = helpers?.getKnockbackScale?.(boss) ?? 1.0;
    for (const contact of roarContacts) {
        system.runTimeout(() => {
            if (!boss.isValid() || !boss.getProperty("infected:roaring") || boss.getProperty("infected:dying")) return;
            const dim = boss.dimension, origin = boss.location, yaw = boss.getRotation().y * radians;
            const { sides, forward, radius, damage, push, lift, travel } = contact;
            for (const side of sides) {
                spawnGround(dim, origin, yaw, forward, -side, "infected:slam_dirt_impact");
                spawnGround(dim, origin, yaw, forward, -side, "infected:slam_dirt_crumble");
            }
            try {
                dim.playSound("mace.heavy_smash_ground", origin, { volume: 2.6, pitch: radius >= 9 ? 0.56 : 0.72 });
                dim.playSound("dig.gravel", origin, { volume: 2.4, pitch: 0.65 });
            } catch {}
            // Both fists share one boss-centered ring and one damage pass.
            for (let i = 0; i < radius * 4; i++) {
                const angle = yaw + i * Math.PI / (radius * 2);
                spawnGround(dim, origin, angle, radius, 0, i % 3 ? "infected:slam_dirt_debris" : "infected:slam_dirt_crumble");
            }
            const seen = new Set([boss.id]);
            const scaledDmg = Math.max(1, Math.round(damage * dmgScale));
            const pushQueue = [];
            for (const target of dim.getEntities({location: origin, maxDistance: Math.hypot(radius, 2)})) {
                try {
                    if (seen.has(target.id) || !eligible(target,boss)) continue;
                    const p = target.location;
                    const dx = p.x - origin.x, dz = p.z - origin.z;
                    if (Math.abs(p.y - origin.y) > 2 || Math.hypot(dx, dz) > radius) continue;
                    seen.add(target.id);
                    applySlamDamage(boss, target, scaledDmg);
                    const outX = Math.hypot(dx, dz) > 0.05 ? dx : Math.cos(seen.size * 2.1);
                    const outZ = Math.hypot(dx, dz) > 0.05 ? dz : Math.sin(seen.size * 2.1);
                    pushQueue.push({ target, outX, outZ });
                } catch {} // A despawning target must not cancel the other hits.
            }
            if (pushQueue.length > 0) {
                system.run(() => {
                    for (const item of pushQueue) {
                        try {
                            if (item.target.isValid && !item.target.isValid()) continue;
                            launchHeavy(item.target, item.outX, item.outZ, push * kbScale, lift, travel * kbScale);
                        } catch {}
                    }
                });
            }
        }, contact.tick);
    }

    // Roar shockwave scream peak (3.30s = tick 66): blasts any opponent within 12 blocks ~12 blocks away
    system.runTimeout(() => {
        if (!boss.isValid() || !boss.getProperty("infected:roaring") || boss.getProperty("infected:dying")) return;
        const dim = boss.dimension, origin = boss.location;
        const screamRadius = 12;
        try {
            dim.spawnParticle("minecraft:knockback_roar_particle", { x: origin.x, y: origin.y + 1.8, z: origin.z });
            dim.playSound("mob.warden.roar", origin, { volume: 3.0, pitch: 0.72 });
            dim.playSound("mob.ravager.roar", origin, { volume: 1.3, pitch: 0.72 });
        } catch {}
        const seen = new Set([boss.id]);
        for (const target of dim.getEntities({ location: origin, maxDistance: Math.hypot(screamRadius, 4) })) {
            try {
                if (seen.has(target.id) || !eligible(target,boss)) continue;
                const p = target.location;
                const dx = p.x - origin.x, dz = p.z - origin.z;
                if (Math.abs(p.y - origin.y) > 4 || Math.hypot(dx, dz) > screamRadius) continue;
                seen.add(target.id);
                const outX = Math.hypot(dx, dz) > 0.05 ? dx : Math.cos(seen.size * 2.1);
                const outZ = Math.hypot(dx, dz) > 0.05 ? dz : Math.sin(seen.size * 2.1);
                launchHeavy(target, outX, outZ, 10.0 * kbScale, 0.78, 12.0 * kbScale);
            } catch {}
        }
    }, 66);
}

function applySlamDamage(boss, target, amount) {
    const id = target.id;
    const hit = {boss: boss.id, tick: system.currentTick};
    hits.set(id, hit);
    system.runTimeout(() => { if (hits.get(id) === hit) hits.delete(id); }, 2);
    return combat.strike(boss,target,amount, {cause: EntityDamageCause.entityAttack, damagingEntity: boss});
}

function impact(boss, helpers = {}) {
    const dim = boss.dimension, origin = boss.location;
    const yaw = boss.getRotation().y * radians;
    const dmgScale = helpers?.getDamageScale?.(boss) ?? 1.0;
    const kbScale = helpers?.getKnockbackScale?.(boss) ?? 1.0;
    // Ground projections of the two wrists at clip time 0.60, including the 1.05 render scale.
    for (const [side, forward] of [[-2.03, 2.97], [2.03, 2.97]]) {
        for (const offset of [-0.15, 0.1, 0.35]) spawnGround(dim, origin, yaw, forward + offset, side);
        spawnGround(dim, origin, yaw, forward + 0.1, side, "infected:slam_dirt_impact");
    }
    for (const [sound, pitch] of [["mace.heavy_smash_ground", 0.72], ["random.explode", 0.62], ["dig.gravel", 0.65]]) {
        try { dim.playSound(sound, origin, {volume: 2.8, pitch}); } catch {}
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
                    spawnGround(dim, origin, yaw + angle, radius, 0, "infected:slam_dirt_crumble");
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
            if (seen.has(target.id) || !eligible(target,boss)) continue;
            const p = target.location;
            if (!inWedge(origin, yaw, p)) continue;
            seen.add(target.id);
            const dx = p.x - origin.x, dz = p.z - origin.z, d = Math.hypot(dx, dz);
            if (target.typeId === "minecraft:player") {
                try { cameraShake(target,"camerashake add @s 0.28 0.3 positional"); } catch {}
            }
            const scale = d > SLAM.falloffStart ? SLAM.edgeScale : 1;
            if (applySlamDamage(boss, target, Math.max(1, Math.round(SLAM.damage * scale * dmgScale)))) {
                pushQueue.push({target, dx, dz, push: SLAM.push * scale * kbScale, lift: SLAM.lift});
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

export function isSlamActive(bossId) {
    return active.has(bossId);
}

export function interruptSlam(boss,immediate=false) {
    const id = boss.id, swing = active.get(id);
    if (!swing || swing.landed) return;
    swing.cancelled = true;
    // Allow death/enrage to take ownership before restoring any melee goals.
    if (immediate) finish(boss,id,swing);
    else system.run(() => finish(boss, id, swing));
}

// Called by the existing boss AI scan. Only the one-shot contact callback can deal damage.
export function updateSlam(boss, tick, helpers = {}, target) {
    const id = boss.id;
    if (active.has(id)) return true;
    if (ownsPose(boss)) { // Script reload during windup. Never replay a pending hit.
        boss.triggerEvent("infected:finish_slam");
        return true;
    }
    if ((!boss.getProperty("infected:chasing") || !boss.getProperty("infected:in_melee_range")) && !combat.pairs.has(id) && !combat.teams.has(id) ||
        ["roaring", "throwing", "teleporting", "emerging", "dying", "vortexing", "barraging", "roar_ready"].some(
            state => boss.getProperty("infected:" + state)) || tick < (cooldown.get(id) ?? 0)) return false;
    if (target && eligible(target,boss) && Math.hypot(target.location.x-boss.location.x,target.location.z-boss.location.z)<=SLAM.range) helpers.faceTarget?.(boss,target.location);
    const origin = boss.location, yaw = boss.getRotation().y * radians;
    if (!boss.dimension.getEntities({location: origin, maxDistance: Math.hypot(SLAM.range, SLAM.height) + 0.1}).some(
        t => eligible(t,boss) && inWedge(origin, yaw, t.location))) return false;

    const swing = {cancelled: false, landed: false};
    boss.triggerEvent("infected:start_slam");
    active.set(id, swing);
    const baseDelay = boss.getProperty("infected:enraged") ? SLAM.rageCooldown : SLAM.cooldown;
    const delay = Math.max(40, Math.round(baseDelay * (helpers?.getCooldownScale?.(boss) ?? 1.0)));
    cooldown.set(id, tick + delay);
    system.runTimeout(() => { if (cooldown.get(id) === tick + delay) cooldown.delete(id); }, delay);
    const ready = () => active.get(id) === swing && !swing.cancelled && ownsPose(boss);
    system.runTimeout(() => {
        if (ready()) boss.dimension.playSound("mob.zoglin.angry", boss.location, {volume: 2.2, pitch: 0.65});
    }, SLAM.tell);
    system.runTimeout(() => {
        if (!ready() || swing.landed) return;
        swing.landed = true;
        impact(boss, helpers);
    }, SLAM.contact);
    system.runTimeout(() => finish(boss, id, swing), SLAM.recoveryEnd);
    return true;
}
