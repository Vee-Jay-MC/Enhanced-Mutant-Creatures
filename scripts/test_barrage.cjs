const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = ["battle_sense.js","runtime.js","barrage.js"].map(f=>fs.readFileSync(path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts",f),"utf8")).join("\n").replace(/^import .*;/gm,"");
const jobs = [];
const sounds = [];
const particles = [];
const spawnedProjectiles = [];
const registeredProjectiles = [];

const system = {
    currentTick: 0,
    runTimeout(fn, delay) {
        jobs.push({ fn, at: system.currentTick + delay });
    },
    run(fn) {
        this.runTimeout(fn, 1);
    },
};

function advance(to) {
    while (system.currentTick < to) {
        system.currentTick++;
        for (const job of jobs.filter((j) => j.at === system.currentTick)) job.fn();
    }
}

const { updateBarrage, cancelBarrage, BARRAGE } = Function(
    "system",
    "GameMode",
    source
        .replace(/^import .*;/, "")
        .replaceAll("export const", "const")
        .replaceAll("export function", "function") + "\nreturn { updateBarrage, cancelBarrage, BARRAGE };"
)(system, { creative: "creative", spectator: "spectator" });

const state = {
    "infected:chasing": true,
    "infected:enraged": false,
    "infected:teleporting": false,
    "infected:barraging": false,
    "infected:dying": false,
};

let projSeq = 0;
const player = {
    id: "player1",
    typeId: "minecraft:player",
    location: { x: 0, y: 0, z: 0 },
    isValid: () => true,
    getGameMode: () => "survival",
    getViewDirection: () => ({ x: 0, y: 0, z: 1 }),
};

const boss = {
    id: "boss1",
    typeId: "infected:mutant_zombie",
    location: { x: 0, y: 0, z: 4 }, // 4 blocks south of player (+Z)
    rot: { x: 0, y: 0 },
    isValid: () => true,
    getProperty: (k) => state[k],
    setRotation(r) {
        this.rot = r;
    },
    triggerEvent(name) {
        if (name === "infected:start_teleport") {
            state["infected:teleporting"] = true;
            state["infected:barraging"] = false;
        } else if (name === "infected:finish_teleport") {
            state["infected:teleporting"] = false;
        } else if (name === "infected:start_barrage") {
            state["infected:teleporting"] = false;
            state["infected:barraging"] = true;
        } else if (name === "infected:finish_barrage") {
            state["infected:barraging"] = false;
        }
    },
    tryTeleport(dest) {
        this.location = { ...dest };
        return true;
    },
    runCommandAsync() {},
    dimension: {
        getEntities() {
            return [boss, player];
        },
        getBlock() {
            return { isAir: true };
        },
        playSound(name, loc, opts) {
            sounds.push({ tick: system.currentTick, name, loc, opts });
        },
        spawnParticle(name, loc) {
            particles.push({ tick: system.currentTick, name, loc });
        },
        spawnEntity(typeId, loc) {
            const id = `proj_${++projSeq}`;
            const rec = { id, typeId, spawnLoc: { ...loc }, tick: system.currentTick, velocity: null, flyYaw: null };
            spawnedProjectiles.push(rec);
            return {
                id,
                setRotation() {},
                setProperty(k, v) {
                    if (k === "infected:fly_yaw") rec.flyYaw = v;
                },
                getComponent(name) {
                    if (name === "minecraft:projectile") {
                        return {
                            shoot(v) {
                                rec.velocity = { ...v };
                            },
                        };
                    }
                    return null;
                },
            };
        },
    },
};

const helpers = {
    rng: () => 0.1, // always pass triggerChance
    faceTarget(b, loc) {
        const dx = loc.x - b.location.x;
        const dz = loc.z - b.location.z;
        b.setRotation({ x: 0, y: (-Math.atan2(dx, dz) * 180) / Math.PI });
    },
    isSpotClearForBoss: () => true,
    hasClearThrowLine: () => true,
    spawnRiftBurst(dim, loc) {
        particles.push({ tick: system.currentTick, name: "rift_burst", loc });
    },
    registerProjectile(projId, ownerId, enraged) {
        registeredProjectiles.push({ projId, ownerId, enraged });
    },
    onBarrageStarted() {},
};

// 1. Must NOT trigger in Phase 1 (enraged = false)
assert.equal(updateBarrage(boss, 0, helpers), false);
assert.equal(state["infected:teleporting"], false);
assert.equal(state["infected:barraging"], false);

// 2. Phase 2 enraged -> starts Retreat Teleport
state["infected:enraged"] = true;
assert.equal(updateBarrage(boss, 0, helpers), true);
assert.equal(state["infected:teleporting"], true);
assert.equal(state["infected:barraging"], false);

// At tick 15, boss teleports AWAY from player (player at z=0, boss was at z=4 -> retreats to ~z=+26.5)
advance(15);
assert(boss.location.z >= 25, `Expected boss to retreat far away (~26 blocks +Z), got z=${boss.location.z}`);
assert.equal(spawnedProjectiles.length, 0, "No spikes before barrage animation starts");

// At tick 28, seamless handoff from teleporting -> barraging
advance(28);
assert.equal(state["infected:teleporting"], false);
assert.equal(state["infected:barraging"], true);

// Advance through the full 85-tick (4.25s) throw_barrage clip
advance(112);
assert.equal(state["infected:barraging"], true);
advance(113);
assert.equal(state["infected:barraging"], false, "Barrage must finish cleanly at tick 28+85=113");
assert.equal(spawnedProjectiles.length, 6, "Must launch exactly 6 alternating obsidian spikes");
assert.equal(registeredProjectiles.length, 6, "All 6 spikes must register with activeProjectiles");

// Verify exact release ticks (28 + releaseTick) and strictly alternating Right -> Left hands!
const expectedTicks = [16, 26, 36, 46, 56, 69].map(t => 28 + t);
assert.deepEqual(
    spawnedProjectiles.map((p) => p.tick),
    expectedTicks
);
spawnedProjectiles.forEach((p, idx) => {
    // Project onto the boss's local axes after the off-center retreat.
    const { x, z } = boss.location;
    const dx = p.spawnLoc.x - x, dz = p.spawnLoc.z - z;
    const side = (dx * z - dz * x) / Math.hypot(x, z);
    const forward = -(dx * x + dz * z) / Math.hypot(x, z);
    const expectedSide = [0.55, -0.55, 0.55, -0.55, 0.55, -1.27][idx];
    assert(Math.abs(side - expectedSide) < 0.001, 'Wrong release hand or offset');
    assert(Math.abs(forward - (idx === 5 ? 3.36 : 3.5)) < 0.001);
    assert(p.velocity && p.velocity.z < 0, `Shot #${idx + 1} must fly toward player (-Z)`);
});

// Verify back-pluck shard particles, anchor stomp, and finisher roar fired
assert(particles.filter((p) => p.name === "infected:slam_wave_shards").length === 6);
assert(sounds.some((s) => s.tick === 28 + BARRAGE.stompTick && s.name === "mob.ravager.step"));
assert(sounds.some((s) => s.tick === 28 + 69 && s.name === "mob.ravager.roar"));

// 3. Death cancellation mid-barrage stops remaining spikes
const countBefore = spawnedProjectiles.length;
boss.location = { x: 0, y: 0, z: 4 };
advance(260);
assert.equal(updateBarrage(boss, 260, helpers), true);
advance(260 + 28 + 27); // Two spikes fired at +16 and +26
assert.equal(spawnedProjectiles.length, countBefore + 2);
state["infected:dying"] = true;
cancelBarrage(boss);
advance(260 + 120);
assert.equal(spawnedProjectiles.length, countBefore + 2, "No more spikes may fire after death cancel");

// 4. World-reload recovery unstucks barraging state
state["infected:dying"] = false;
state["infected:barraging"] = true;
assert.equal(updateBarrage(boss, 500, helpers), true);
assert.equal(state["infected:barraging"], false);

console.log("PASS: Phase 2 gating, retreat teleport, 6 alternating R/L spikes, timing, finisher roar, death cancel, and reload recovery");
