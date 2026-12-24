const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = ["battle_sense.js","runtime.js","skydunk.js"].map(f=>fs.readFileSync(path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts",f),"utf8")).join("\n").replace(/^import .*;/gm,"");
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

const { updateSkyDunk, cancelSkyDunk, isSkyDunkDamage, isSkyDunkActive, SKYDUNK } = Function(
    "system",
    "GameMode",
    "EntityDamageCause",
    source
        .replace(/^import .*;/, "")
        .replaceAll("export const", "const")
        .replaceAll("export function", "function") +
        "\nreturn { updateSkyDunk, cancelSkyDunk, isSkyDunkDamage, isSkyDunkActive, SKYDUNK };"
)(system, { creative: "creative", spectator: "spectator" }, { entityAttack: "attack" });

function makeMob(id, x, y, z, typeId = "minecraft:wither") {
    return {
        id,
        typeId,
        location: { x, y, z },
        damage: [],
        impulses: [],
        pushes: [],
        teleports: [],
        isValid: () => true,
        getGameMode: () => "survival",
        getComponent: () => ({
            hasTypeFamily: (f) => {
                if (typeId === "infected:mutant_zombie") return f === "mutant_zombie" || f === "mob";
                return f === "mob";
            },
        }),
        tryTeleport(dest) {
            this.teleports.push({ tick: system.currentTick, ...dest });
            this.location = { ...dest };
            return true;
        },
        clearVelocity() {},
        applyImpulse(v) {
            this.impulses.push({ tick: system.currentTick, ...v });
        },
        applyKnockback(nx, nz, h, v) {
            this.pushes.push({ tick: system.currentTick, nx, nz, h, v });
        },
        applyDamage(n, opts) {
            assert.equal(opts.damagingEntity, boss);
            this.damage.push({ tick: system.currentTick, amount: n });
            return true;
        },
        runCommand() {},
    };
}

const state = {
    "infected:chasing": true,
    "infected:enraged": false,
    "infected:teleporting": false,
    "infected:slamming": false,
    "infected:dying": false,
};

let entities = [];
const boss = Object.assign(makeMob("boss1", 0, 0, 0, "infected:mutant_zombie"), {
    getProperty: (k) => state[k],
    triggerEvent(name) {
        if (name === "infected:start_teleport") {
            state["infected:teleporting"] = true;
            state["infected:slamming"] = false;
        } else if (name === "infected:finish_teleport") {
            state["infected:teleporting"] = false;
        } else if (name === "infected:start_slam") {
            state["infected:teleporting"] = false;
            state["infected:slamming"] = true;
        } else if (name === "infected:finish_slam") {
            state["infected:slamming"] = false;
        }
    },
    dimension: {
        getEntities({ maxDistance, type }) {
            return entities.filter((e) => {
                if (type && e.typeId !== type) return false;
                const d = Math.hypot(e.location.x - 10, e.location.y, e.location.z);
                return d <= maxDistance;
            });
        },
        getBlock({ y }) {
            return y < 0 ? { isSolid: true, isAir: false } : { isSolid: false, isAir: true };
        },
        playSound(name, loc, opts) {
            sounds.push({ tick: system.currentTick, name, loc, opts });
        },
        spawnParticle(name, loc) {
            particles.push({ tick: system.currentTick, name, loc });
        },
    },
});

const grounded = makeMob("grounded", 5, 1, 0, "minecraft:iron_golem");
const wither = makeMob("wither", 10, 8, 0, "minecraft:wither");
const bystander = makeMob("bystander", 16, 0, 0, "minecraft:ravager");
const otherBoss = makeMob("otherBoss", 11, 0, 0, "infected:mutant_zombie");
entities = [boss, grounded, wither, bystander, otherBoss];

// 1. Must NOT trigger on grounded target (< 3.5 blocks up)
assert.equal(updateSkyDunk(boss, 0, grounded), false);
assert.equal(isSkyDunkActive(boss.id), false);

// 2. Triggers immediately on airborne Wither (y=8 above boss y=0)
assert.equal(updateSkyDunk(boss, 0, wither), true);
assert.equal(isSkyDunkActive(boss.id), true);
assert.equal(state["infected:teleporting"], true);
assert(particles.some((p) => p.tick === 0 && p.name === "infected:teleport_afterimage"));

// Tick 14: warps above Wither and slams downward
advance(SKYDUNK.warpTick);
assert.equal(state["infected:slamming"], true);
assert(boss.location.y >= 8, `Boss must warp above flyer, got y=${boss.location.y}`);
assert(wither.impulses.some((i) => i.tick === SKYDUNK.warpTick && i.y < -1.5), "Flyer must receive downward slam impulse");

// Tick 30: meteor crater detonates at ground level (y=0)
advance(SKYDUNK.warpTick + SKYDUNK.impactDelay);
assert.equal(boss.location.y, 0);
assert.equal(wither.damage.length, 1);
assert.equal(wither.damage[0].amount, SKYDUNK.coreDamage);
assert.equal(bystander.damage.length, 1);
assert.equal(bystander.damage[0].amount, SKYDUNK.edgeDamage);
assert.equal(otherBoss.damage.length, 0, "Other Mutant Zombies must never be hurt");
assert(isSkyDunkDamage(boss, wither, SKYDUNK.warpTick + SKYDUNK.impactDelay));
assert(particles.some((p) => p.name === "infected:crystal_nova_ring"));
assert(sounds.some((s) => s.name === "mace.heavy_smash_ground"));

// Simulate Wither trying to fly back up -> pinning pulses force it down
wither.location.y = 5;
const impBefore = wither.impulses.length;
advance(SKYDUNK.warpTick + SKYDUNK.impactDelay + SKYDUNK.pinStep);
assert(wither.impulses.length > impBefore && wither.impulses.at(-1).y < -0.5, "Anti-air pin must push rising flyer down");

// Tick 50: clean recovery
advance(SKYDUNK.recoveryTick);
assert.equal(state["infected:slamming"], false);
assert.equal(isSkyDunkActive(boss.id), false);

// 3. Death cancellation mid-warp stops crater detonation
wither.location = { x: 10, y: 9, z: 0 };
boss.location = { x: 0, y: 0, z: 0 };
advance(300);
assert.equal(updateSkyDunk(boss, 300, wither), true);
advance(310);
state["infected:dying"] = true;
cancelSkyDunk(boss);
advance(360);
assert.equal(wither.damage.length, 1, "Cancelled Sky-Dunk must not detonate crater");

// A target that blinks out during the drop keeps its new position.
state["infected:dying"]=false;
state["infected:teleporting"]=false;
advance(700);
wither.location={x:10,y:9,z:0};
boss.location={x:0,y:0,z:0};
assert(updateSkyDunk(boss,700,wither));
advance(700+SKYDUNK.warpTick);
wither.location={x:35,y:9,z:0};
advance(700+SKYDUNK.recoveryTick);
assert.equal(wither.location.x,35);
assert.equal(wither.damage.length,1);

console.log("PASS: Sky-Dunk airborne gating, mid-air warp, downward pin, crater AoE, exclusions, and death cancel");
