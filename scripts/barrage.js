import { system, GameMode } from "@minecraft/server";

// Phase 2 signature combo: Retreat Teleport (1.45s) -> 6-Spike Back-Pluck Barrage (3.20s).
// Timings are in 20Hz ticks synced 1:1 to animation.mutant_zombie.teleport (1.45s) and
// animation.mutant_zombie.throw_barrage (3.20s = 64 ticks).
export const BARRAGE = {
    triggerMaxRange: 16.0,
    triggerMaxHeight: 5.0,
    retreatDistances: [26, 22, 30, 19],
    retreatAnglesDeg: [0, 25, -25, 55, -55, 85, -85, 115, -115],
    retreatYOffsets: [0, 1, -1, 2, -2, 3, -3],
    teleportWarnTick: 7,     // 0.35s warning rift at retreat spot
    teleportBlinkTick: 15,   // 0.75s exact vanished midpoint of teleport clip
    barrageStartTick: 28,    // 1.40s seamless handoff into throw_barrage
    stompTick: 5,            // 0.25s right foot anchor stomp into wide stance
    recoveryEnd: 64,         // 3.20s exact end of throw_barrage
    cooldown: 260,           // 13.0s between retreat barrages
    triggerChance: 0.45,     // keeps Phase 2 cycling naturally between Vortex, Barrage, Slam & Blink
    // Exact release (+0.02s finger open) and pluck-jolt (+0.07s) frames from Entity Maker
    throws: [
        { hand: "right", joltTick: 7,  releaseTick: 11, speed: 2.45, spread: 0.45, finisher: false },
        { hand: "left",  joltTick: 12, releaseTick: 19, speed: 2.50, spread: -0.45, finisher: false },
        { hand: "right", joltTick: 20, releaseTick: 27, speed: 2.55, spread: 0.50, finisher: false },
        { hand: "left",  joltTick: 28, releaseTick: 35, speed: 2.60, spread: -0.50, finisher: false },
        { hand: "right", joltTick: 36, releaseTick: 43, speed: 2.70, spread: 0.35, finisher: false },
        { hand: "left",  joltTick: 44, releaseTick: 52, speed: 3.00, spread: 0.0,  finisher: true },
    ],
};

const PROJ_ID = "infected:crystal_projectile";
const active = new Map();
const cooldown = new Map();

function eligible(target) {
    if (!target || target.typeId === "infected:mutant_zombie" || target.typeId === PROJ_ID) {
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

function ownsTeleportPhase(boss) {
    return (
        boss.isValid() &&
        Boolean(boss.getProperty("infected:teleporting")) &&
        !["dying", "roaring", "vortexing", "emerging"].some((s) => boss.getProperty("infected:" + s))
    );
}

function ownsBarragePhase(boss) {
    return (
        boss.isValid() &&
        Boolean(boss.getProperty("infected:barraging")) &&
        !["dying", "roaring", "vortexing", "emerging"].some((s) => boss.getProperty("infected:" + s))
    );
}

function findRetreatSpot(dim, boss, target, helpers) {
    const bLoc = boss.location;
    const tLoc = target.location;
    const dx = bLoc.x - tLoc.x;
    const dz = bLoc.z - tLoc.z;
    const len = Math.hypot(dx, dz);
    let awayX = 0;
    let awayZ = 1;
    if (len > 0.1) {
        awayX = dx / len;
        awayZ = dz / len;
    } else {
        try {
            const vd = target.getViewDirection();
            const vLen = Math.hypot(vd.x, vd.z) || 1;
            awayX = vd.x / vLen;
            awayZ = vd.z / vLen;
        } catch {}
    }

    const baseY = Math.floor(tLoc.y);
    const targetAim = { x: tLoc.x, y: tLoc.y + 1.15, z: tLoc.z };

    for (const deg of BARRAGE.retreatAnglesDeg) {
        const rad = (deg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const dirX = awayX * cos - awayZ * sin;
        const dirZ = awayX * sin + awayZ * cos;

        for (const dist of BARRAGE.retreatDistances) {
            const bx = Math.floor(tLoc.x + dirX * dist);
            const bz = Math.floor(tLoc.z + dirZ * dist);
            for (const dy of BARRAGE.retreatYOffsets) {
                const by = baseY + dy;
                if (!helpers.isSpotClearForBoss(dim, bx, by, bz)) continue;
                const spot = { x: bx + 0.5, y: by, z: bz + 0.5 };
                const eye = { x: spot.x, y: spot.y + 3.1, z: spot.z };
                if (helpers.hasClearThrowLine(dim, eye, targetAim)) {
                    return spot;
                }
            }
        }
    }
    return null;
}

function findBarrageTarget(boss, maxRange) {
    const dim = boss.dimension;
    const bLoc = boss.location;
    let candidates;
    try {
        candidates = dim.getEntities({
            location: bLoc,
            maxDistance: maxRange,
            excludeFamilies: ["mutant_zombie", "inanimate"],
        });
    } catch {
        return null;
    }

    let best = null;
    let bestScore = Infinity;
    for (const e of candidates) {
        if (!e || e.id === boss.id || !eligible(e)) continue;
        const p = e.location;
        const dy = Math.abs(p.y - bLoc.y);
        if (dy > BARRAGE.triggerMaxHeight + 3.0) continue;
        const dist = Math.hypot(p.x - bLoc.x, p.y - bLoc.y, p.z - bLoc.z);
        if (dist > maxRange) continue;
        let score = dist;
        if (e.typeId === "minecraft:player") score -= 8;
        if (score < bestScore) {
            bestScore = score;
            best = e;
        }
    }
    return best;
}

function spawnPluckFeedback(boss, target, hand, index, helpers) {
    try {
        const dim = boss.dimension;
        const bLoc = boss.location;
        if (target && target.isValid()) helpers.faceTarget(boss, target.location);

        let fwdX = 0;
        let fwdZ = 1;
        if (target && target.isValid()) {
            const dx = target.location.x - bLoc.x;
            const dz = target.location.z - bLoc.z;
            const len = Math.hypot(dx, dz) || 1;
            fwdX = dx / len;
            fwdZ = dz / len;
        }
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const sideSign = hand === "right" ? 1 : -1;

        // Back-shoulder spine pluck position (matches Entity Maker's spine recoil side)
        const pluckLoc = {
            x: bLoc.x - fwdX * 0.45 + rightX * (0.7 * sideSign),
            y: bLoc.y + 3.05,
            z: bLoc.z - fwdZ * 0.45 + rightZ * (0.7 * sideSign),
        };
        dim.spawnParticle("infected:slam_wave_shards", pluckLoc);
        dim.spawnParticle("minecraft:mob_portal", pluckLoc);
        dim.playSound("block.amethyst_cluster.break", pluckLoc, {
            volume: 1.0,
            pitch: 0.72 + index * 0.08,
        });
    } catch {}
}

function fireBarrageSpike(boss, primaryTarget, shot, index, helpers) {
    try {
        const target =
            primaryTarget && primaryTarget.isValid() && eligible(primaryTarget)
                ? primaryTarget
                : findBarrageTarget(boss, 40.0);
        if (!target || !target.isValid()) return;

        const dim = boss.dimension;
        const bLoc = boss.location;
        const tLoc = target.location;
        helpers.faceTarget(boss, tLoc);

        const dx0 = tLoc.x - bLoc.x;
        const dz0 = tLoc.z - bLoc.z;
        const horizLen = Math.hypot(dx0, dz0) || 1;
        const fwdX = dx0 / horizLen;
        const fwdZ = dz0 / horizLen;
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const sideSign = shot.hand === "right" ? 1 : -1;

        // Spawn out of the exact throwing hand (right or left) in front of the shoulder
        let spawnLoc = {
            x: bLoc.x + fwdX * 1.65 + rightX * (0.95 * sideSign),
            y: bLoc.y + 3.15,
            z: bLoc.z + fwdZ * 1.65 + rightZ * (0.95 * sideSign),
        };
        try {
            const blk = dim.getBlock(spawnLoc);
            if (blk && !blk.isAir) {
                spawnLoc = { x: bLoc.x, y: bLoc.y + 3.2, z: bLoc.z };
            }
        } catch {}

        // Slight alternating left/right spread on shots 1-5; dead-center lethal strike on finisher #6
        const aimX = tLoc.x + rightX * shot.spread;
        const aimY = tLoc.y + 1.35;
        const aimZ = tLoc.z + rightZ * shot.spread;

        const dx = aimX - spawnLoc.x;
        const dy = aimY - spawnLoc.y;
        const dz = aimZ - spawnLoc.z;
        const dist = Math.hypot(dx, dy, dz);

        const flightTicks = Math.max(4, Math.min(36, dist / shot.speed));
        // Matches crystal_projectile.json (gravity=0.025, inertia=1.0, physics.has_gravity=false) with slight lift margin
        const gravity = 0.029;
        const velocity = {
            x: dx / flightTicks,
            y: Math.max(-1.1, Math.min(2.2, dy / flightTicks + 0.5 * gravity * flightTicks)),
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
            projComp.shoot(velocity, { uncertainty: shot.finisher ? 0.02 : 0.06 });
        }

        helpers.registerProjectile(proj.id, boss.id, true);

        try {
            dim.playSound("mob.irongolem.throw", spawnLoc, {
                volume: shot.finisher ? 2.4 : 1.7,
                pitch: shot.finisher ? 0.58 : 0.78 + index * 0.05,
            });
            dim.spawnParticle("minecraft:mob_portal", spawnLoc);
            if (shot.finisher) {
                dim.playSound("mob.ravager.roar", bLoc, { volume: 2.6, pitch: 0.72 });
                dim.spawnParticle("infected:enrage_burst", { x: bLoc.x, y: bLoc.y + 2.6, z: bLoc.z });
                try {
                    boss.runCommandAsync?.("camerashake add @a[r=36] 0.28 0.45 positional");
                } catch {}
            }
        } catch {}
    } catch {}
}

function finish(boss, id, state) {
    if (active.get(id) !== state) return;
    active.delete(id);
    if (!boss.isValid()) return;
    try {
        if (boss.getProperty("infected:barraging")) {
            boss.triggerEvent("infected:finish_barrage");
        } else if (boss.getProperty("infected:teleporting")) {
            boss.triggerEvent("infected:finish_teleport");
        }
    } catch {}
}

export function cancelBarrage(boss) {
    const id = boss.id;
    const state = active.get(id);
    if (!state) return;
    state.cancelled = true;
    active.delete(id);
}

export function updateBarrage(boss, tick, helpers) {
    const id = boss.id;
    if (active.has(id)) return true;

    // World-reload recovery if stuck in barraging
    if (ownsBarragePhase(boss)) {
        try {
            boss.triggerEvent("infected:finish_barrage");
        } catch {}
        return true;
    }

    // Phase 2 enraged signature combo only
    if (!boss.getProperty("infected:enraged") || !boss.getProperty("infected:chasing")) return false;
    if (
        ["roaring", "throwing", "teleporting", "emerging", "dying", "slamming", "vortexing", "roar_ready", "barraging"].some(
            (s) => boss.getProperty("infected:" + s)
        )
    ) {
        return false;
    }
    if (tick < (cooldown.get(id) ?? 0)) return false;

    const rng = helpers.rng ?? Math.random;
    if (rng() > BARRAGE.triggerChance) return false;

    const target = findBarrageTarget(boss, BARRAGE.triggerMaxRange);
    if (!target) return false;

    const dim = boss.dimension;
    const initialSpot = findRetreatSpot(dim, boss, target, helpers);
    if (!initialSpot) return false;

    const state = { cancelled: false, teleported: false, spot: initialSpot };
    try {
        helpers.faceTarget(boss, target.location);
        boss.triggerEvent("infected:start_teleport");
    } catch {
        return false;
    }

    active.set(id, state);
    cooldown.set(id, tick + BARRAGE.cooldown);
    system.runTimeout(() => {
        if (cooldown.get(id) === tick + BARRAGE.cooldown) cooldown.delete(id);
    }, BARRAGE.cooldown);
    helpers.onBarrageStarted?.(id, tick);

    // Departure rift effects
    try {
        helpers.spawnRiftBurst(dim, boss.location, 3.0);
        dim.playSound("mob.endermen.portal", boss.location, { volume: 1.3, pitch: 0.58 });
    } catch {}

    const teleportReady = () => active.get(id) === state && !state.cancelled && ownsTeleportPhase(boss);
    const barrageReady = () => active.get(id) === state && !state.cancelled && ownsBarragePhase(boss);

    // Phase A.1: Warning rift at retreat spot (0.35s)
    system.runTimeout(() => {
        if (!teleportReady()) return;
        try {
            if (target.isValid()) {
                const fresh = findRetreatSpot(dim, boss, target, helpers);
                if (fresh) state.spot = fresh;
            }
            if (state.spot) {
                helpers.spawnRiftBurst(dim, state.spot, 2.8);
                dim.playSound("mob.endermen.portal", state.spot, { volume: 0.85, pitch: 1.2 });
            }
        } catch {}
    }, BARRAGE.teleportWarnTick);

    // Phase A.2: Blink away at exact vanished midpoint (0.75s)
    system.runTimeout(() => {
        if (!teleportReady()) return;
        try {
            const departLoc = boss.location;
            let dest = state.spot;
            if (target.isValid()) {
                const fresh = findRetreatSpot(dim, boss, target, helpers);
                if (fresh) dest = fresh;
            }
            if (!dest) return;

            helpers.spawnRiftBurst(dim, departLoc, 2.8);
            const moved = boss.tryTeleport(dest, {
                checkForBlocks: true,
                keepVelocity: false,
            });
            if (moved) {
                state.teleported = true;
                if (target.isValid()) helpers.faceTarget(boss, target.location);
                helpers.spawnRiftBurst(dim, dest, 3.2);
                dim.spawnParticle("infected:enrage_burst", { x: dest.x, y: dest.y + 2.2, z: dest.z });
                dim.playSound("mob.endermen.portal", dest, { volume: 2.4, pitch: 0.52 });
                dim.playSound("block.amethyst_block.chime", dest, { volume: 2.0, pitch: 0.65 });
                try {
                    boss.runCommandAsync?.("camerashake add @a[r=36] 0.22 0.45 positional");
                } catch {}
            }
        } catch {}
    }, BARRAGE.teleportBlinkTick);

    // Phase B: Seamless handoff into 6-Spike Back-Pluck Barrage (t = 28 ticks)
    system.runTimeout(() => {
        if (!teleportReady()) {
            finish(boss, id, state);
            return;
        }
        if (!state.teleported) {
            finish(boss, id, state);
            return;
        }
        try {
            if (target.isValid()) helpers.faceTarget(boss, target.location);
            boss.triggerEvent("infected:start_barrage");
        } catch {
            finish(boss, id, state);
            return;
        }

        // Anchor stomp into wide barrage stance (0.25s into throw_barrage)
        system.runTimeout(() => {
            if (!barrageReady()) return;
            try {
                const loc = boss.location;
                dim.playSound("mob.ravager.step", loc, { volume: 1.4, pitch: 0.65 });
                dim.spawnParticle("minecraft:dust_plume", { x: loc.x, y: loc.y + 0.1, z: loc.z });
            } catch {}
        }, BARRAGE.stompTick);

        // Schedule all 6 alternating back-pluck jolts + Right/Left spike launches
        BARRAGE.throws.forEach((shot, index) => {
            system.runTimeout(() => {
                if (barrageReady()) spawnPluckFeedback(boss, target, shot.hand, index, helpers);
            }, shot.joltTick);

            system.runTimeout(() => {
                if (barrageReady()) fireBarrageSpike(boss, target, shot, index, helpers);
            }, shot.releaseTick);
        });

        // Clean finish at exact 3.20s end of throw_barrage
        system.runTimeout(() => finish(boss, id, state), BARRAGE.recoveryEnd);
    }, BARRAGE.barrageStartTick);

    return true;
}
