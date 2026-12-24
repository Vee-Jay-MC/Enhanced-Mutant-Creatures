const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = ["battle_sense.js","runtime.js","vortex.js"].map(f=>fs.readFileSync(path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts",f),"utf8")).join("\n").replace(/^import .*;/gm,"");
const jobs = [];
const sounds = [];
const particles = [];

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

const { updateVortex, cancelVortex } = Function(
    "system",
    "GameMode",
    "EntityDamageCause",
    source
        .replace(/^import .*;/, "")
        .replaceAll("export const", "const")
        .replaceAll("export function", "function") + "\nreturn { updateVortex, cancelVortex };"
)(system, { creative: "creative", spectator: "spectator" }, { entityAttack: "attack" });

function makeEntity(id, x, z, y = 0, typeId = "minecraft:player") {
    return {
        id,
        typeId,
        location: { x, y, z },
        damage: [],
        pushes: [],
        impulses: [],
        cleared: 0,
        effects: [],
        shakes: [],
        getGameMode: () => (id === "creative" ? "creative" : "survival"),
        getComponent: () => ({
            hasTypeFamily: (f) => {
                if (typeId === "infected:mutant_zombie") return f === "mutant_zombie" || f === "mob";
                return f === "mob";
            },
        }),
        applyDamage(n, opts) {
            assert.equal(opts.damagingEntity, boss);
            this.damage.push({ tick: system.currentTick, amount: n });
            return id !== "blocked";
        },
        applyKnockback(nx, nz, h, v) {
            this.pushes.push({ tick: system.currentTick, nx, nz, h, v });
        },
        clearVelocity() {
            this.cleared++;
        },
        applyImpulse(vec) {
            this.impulses.push({ tick: system.currentTick, ...vec });
        },
        addEffect(name, dur) {
            this.effects.push({ tick: system.currentTick, name, dur });
        },
        runCommand(cmd) {
            assert.match(cmd, /camerashake add @s/);
            this.shakes.push(system.currentTick);
        },
    };
}

const state = {
    "infected:chasing": true,
    "infected:enraged": false,
    "infected:vortexing": false,
};

let entities = [];
const boss = Object.assign(makeEntity("boss", 0, 0, 0, "infected:mutant_zombie"), {
    getRotation: () => ({ y: 0 }),
    isValid: () => true,
    getProperty: (k) => state[k],
    triggerEvent(name) {
        if (name === "infected:start_vortex") state["infected:vortexing"] = true;
        if (name === "infected:finish_vortex") state["infected:vortexing"] = false;
    },
    dimension: {
        getEntities({ maxDistance, type }) {
            return entities.filter((e) => {
                if (type && e.typeId !== type) return false;
                const d = Math.hypot(e.location.x, e.location.y, e.location.z);
                return d <= maxDistance;
            });
        },
        getBlock: () => undefined,
        playSound(name) {
            sounds.push([system.currentTick, name]);
        },
        spawnParticle(name) {
            particles.push([system.currentTick, name]);
        },
    },
});

const kiter = makeEntity("kiter", 15, 0);         // 15 blocks east -> pulled fast inward, outside 12-block nova
const farMob = makeEntity("farMob", 60, 0, 0, "minecraft:iron_golem"); // 60 blocks east -> Iron Golem pulled via applyImpulse
const coreEast = makeEntity("coreEast", 3, 0);    // 3 blocks east -> core nova (16 dmg + wither + blast)
const coreSouth = makeEntity("coreSouth", 0, 5);  // 5 blocks south -> 360-degree core nova (<=6 blocks)
const edgeWest = makeEntity("edgeWest", -10, 0);  // 10 blocks west -> outer 12-block nova (10 dmg + blast, no wither)
const golemNorth = makeEntity("golemNorth", 0, -4, 0, "minecraft:iron_golem"); // 4 blocks north -> Iron Golem core nova via applyImpulse
const otherBoss = makeEntity("otherBoss", 2, 0, 0, "infected:mutant_zombie");
const creative = makeEntity("creative", 2, 0);
const tooFar = makeEntity("tooFar", 82, 0);       // outside 78-block pull radius
const tooHigh = makeEntity("tooHigh", 2, 0, 26);  // outside 24-block vertical tolerance

entities = [boss, kiter, farMob, coreEast, coreEast, coreSouth, edgeWest, golemNorth, otherBoss, creative, tooFar, tooHigh];

// 1. Must NOT trigger in Phase 1 (not enraged)
assert.equal(updateVortex(boss, 0), false);
assert.equal(state["infected:vortexing"], false);

// 2. Enable Phase 2 (enraged) -> triggers immediately
state["infected:enraged"] = true;
assert.equal(updateVortex(boss, 0), true);
assert.equal(state["infected:vortexing"], true);

// Pull ticks happen 9..33; no nova damage before tick 36
advance(35);
assert.equal(particles.filter(([t, n]) => t === 6 && n === "infected:slam_fist_impact").length, 2);
assert.equal(coreEast.damage.length, 0);
assert(kiter.pushes.length >= 10, "kiter should be pulled multiple times during 1.2s channel");
assert(farMob.impulses.length >= 10, "60-block Iron Golem should be pulled via applyImpulse inside 78-block radius");
assert.equal(farMob.pushes.length, 0, "Iron Golem must bypass applyKnockback");
// Every pull push on east kiter (x=+15) and far Iron Golem (x=+60) must point WEST (-X) with high speed!
for (const p of kiter.pushes) {
    assert(p.nx < -0.99 && Math.abs(p.nz) < 1e-6 && p.h >= 1.5, `Expected strong inward pull, got (${p.nx}, ${p.nz}, h=${p.h})`);
}
for (const imp of farMob.impulses) {
    assert(imp.x <= -0.5 && Math.abs(imp.z) < 1e-6 && imp.y > 0.1, `Expected strong inward impulse on Iron Golem, got (${imp.x}, ${imp.y}, ${imp.z})`);
}
assert(particles.some(([t, n]) => t >= 9 && t <= 33 && n === "infected:vortex_pull_swirl"));
assert(particles.some(([t, n]) => t >= 9 && t <= 33 && n === "infected:vortex_pull_far"));
assert(particles.some(([t, n]) => t >= 9 && t <= 33 && n === "infected:vortex_core_charge"));

// Tick 36: 360-degree 12-block Crystal Nova deals damage; tick 37 applies un-overwritten outward blast!
advance(37);
assert.equal(coreEast.damage.length, 1);
assert.equal(coreEast.damage[0].amount, 16);
assert.equal(coreEast.effects.length, 1);
assert.equal(coreEast.effects[0].name, "wither");
// Outward blast on east core target must push EAST (nx = +1) with ~6-block strength
assert(coreEast.pushes.at(-1).tick === 37 && coreEast.pushes.at(-1).nx > 0.99 && coreEast.pushes.at(-1).h >= 4.5);

// All 4 cardinal directions around the boss take AoE damage + strong outward knockback!
assert.equal(coreSouth.damage.length, 1);
assert.equal(coreSouth.damage[0].amount, 16);
assert(coreSouth.pushes.at(-1).tick === 37 && coreSouth.pushes.at(-1).nz > 0.99 && coreSouth.pushes.at(-1).h >= 4.5);

assert.equal(edgeWest.damage.length, 1);
assert.equal(edgeWest.damage[0].amount, 10);
assert.equal(edgeWest.effects.length, 0); // outer ring does not apply wither
assert(edgeWest.pushes.at(-1).tick === 37 && edgeWest.pushes.at(-1).nx < -0.99 && edgeWest.pushes.at(-1).h >= 3.8);

assert.equal(golemNorth.damage.length, 1);
assert.equal(golemNorth.damage[0].amount, 16);
// Iron Golem at (0, -4) blasted NORTH (-Z) ~6 blocks via applyImpulse!
assert(golemNorth.impulses.at(-1).tick === 37 && golemNorth.impulses.at(-1).z <= -0.8 && golemNorth.impulses.at(-1).y >= 0.5);
assert.equal(golemNorth.pushes.length, 0);

assert.equal(kiter.damage.length, 0); // 15 blocks is outside 12-block nova

// Immune/excluded targets never pulled or damaged
for (const ex of [otherBoss, creative, tooFar, tooHigh]) {
    assert.equal(ex.damage.length, 0, ex.id);
    assert.equal(ex.pushes.length, 0, ex.id);
    assert.equal(ex.impulses.length, 0, ex.id);
}

assert(particles.filter(([t, n]) => t === 36 && n === "infected:crystal_nova_ring").length >= 2);
assert(particles.some(([t, n]) => t === 36 && n === "infected:overdrive_cataclysm"));
assert(particles.some(([t, n]) => t === 36 && n === "infected:enrage_burst"));
assert(particles.some(([t, n]) => t === 36 && n === "minecraft:knockback_roar_particle"));
assert(particles.some(([t, n]) => t === 36 && n === "infected:slam_dirt_debris"));
assert(sounds.some(([t, n]) => t === 36 && n === "random.explode"));

// Expanding secondary ground shard rings at ticks 38 & 40, finish at tick 52
advance(52);
assert(particles.some(([t, n]) => t === 38 && n === "infected:slam_wave_shards"));
assert(particles.some(([t, n]) => t === 40 && n === "infected:slam_wave_shards"));
assert.equal(state["infected:vortexing"], false);

// 3. Death cancellation before nova prevents detonation
advance(280);
assert.equal(updateVortex(boss, 280), true);
advance(310);
state["infected:dying"] = true;
cancelVortex(boss);
advance(340);
assert.equal(coreEast.damage.length, 1, "Cancelled vortex must not detonate");

console.log("PASS: Phase 2 gating, inward pull, 360-degree core/edge nova, exclusions, particles, and death cancel");
