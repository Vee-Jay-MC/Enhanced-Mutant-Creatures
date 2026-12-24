const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = ["battle_sense.js","runtime.js","overdrive.js"].map(f=>fs.readFileSync(path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts",f),"utf8")).join("\n").replace(/^import .*;/gm,"");
const jobs = [];
const sounds = [];
const particles = [];

const system = {
    currentTick: 10,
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

const {
    OVERDRIVE,
    checkOverdrive,
    triggerDeathImplosion,
    isOverdriveDamage,
    resetOverdrive,
    getCooldownScale,
    getDamageScale,
    getKnockbackScale,
} = Function(
    "system",
    "GameMode",
    "EntityDamageCause",
    source
        .replace(/^import .*;/, "")
        .replaceAll("export const", "const")
        .replaceAll("export function", "function") +
        "\nreturn { OVERDRIVE, checkOverdrive, triggerDeathImplosion, isOverdriveDamage, resetOverdrive, getCooldownScale, getDamageScale, getKnockbackScale };"
)(system, { creative: "creative", spectator: "spectator" }, { entityAttack: "attack" });

let hp = 300;
const props = { "infected:dying": false, "infected:emerging": false, "infected:overdrive": false, "infected:enraged": true };
const effects = [];

function makeTarget(id, x, z, typeId = "minecraft:warden") {
    return {
        id,
        typeId,
        location: { x, y: 0, z },
        damage: [],
        impulses: [],
        isValid: () => true,
        getGameMode: () => "survival",
        getComponent: () => ({
            hasTypeFamily: (f) => (typeId === "infected:mutant_zombie" ? f === "mutant_zombie" || f === "mob" : f === "mob"),
        }),
        applyDamage(n, opts) {
            assert.equal(opts.damagingEntity, boss);
            this.damage.push(n);
            return true;
        },
        clearVelocity() {},
        applyImpulse(v) {
            this.impulses.push(v);
        },
    };
}

const warden = makeTarget("warden1", 5, 0, "minecraft:warden");
const otherBoss = makeTarget("otherBoss", 3, 0, "infected:mutant_zombie");
const entities = [warden, otherBoss];

const boss = {
    id: "boss1",
    typeId: "infected:mutant_zombie",
    location: { x: 0, y: 0, z: 0 },
    isValid: () => true,
    getProperty: (k) => props[k],
    triggerEvent(name) {
        if (name === "infected:enter_overdrive") {
            props["infected:overdrive"] = true;
            props["infected:enraged"] = true;
        }
    },
    addEffect(name, duration, opts) {
        effects.push({ name, duration, ...opts });
    },
    getComponent(name) {
        if (name === "minecraft:health") {
            return {
                effectiveMax: 640,
                get currentValue() {
                    return hp;
                },
                setCurrentValue(v) {
                    hp = v;
                },
            };
        }
        return undefined;
    },
    dimension: {
        getEntities: ({ type }) => (type ? [] : entities),
        spawnParticle: (name, loc) => particles.push({ tick: system.currentTick, name, loc }),
        playSound: (name, loc, opts) => sounds.push({ tick: system.currentTick, name, loc, opts }),
    },
};

// 1. Above 15% HP (300 > 96): must not trigger
assert.equal(checkOverdrive(boss), false);
assert.equal(props["infected:overdrive"], false);
assert.equal(getCooldownScale(boss), 1.0);

// 2. Drop to <= 15% HP (90 <= 96): triggers Phase 3 once, heals +25% (+160 -> 250 HP), blasts Warden
hp = 90;
assert.equal(checkOverdrive(boss), true);
assert.equal(props["infected:overdrive"], true);
assert.equal(hp, 250, "Must heal +25% max HP (+160) on Phase 3 Second Wind");
assert(effects.some((e) => e.name === "resistance" && e.amplifier === OVERDRIVE.surgeResistanceAmp));
assert.equal(warden.damage.length, 1);
assert.equal(otherBoss.damage.length, 0);
assert(isOverdriveDamage(boss, warden, 10));
assert(particles.some((p) => p.name === "infected:overdrive_cataclysm"));
assert(sounds.some((s) => s.name === "ambient.weather.thunder"));

advance(11);
assert(warden.impulses.length === 1 && warden.impulses[0].x > 1.2, "Warden must be blasted outward");

// Overdrive perks active
assert.equal(getCooldownScale(boss), OVERDRIVE.cooldownScale);
assert(getDamageScale(boss, 2.0) > 2.2);
assert.equal(getKnockbackScale(boss), OVERDRIVE.knockbackScale);

// 3. Does NOT re-trigger a second time when HP drops again
hp = 50;
assert.equal(checkOverdrive(boss), false);
assert.equal(hp, 50);

// 4. Death implosion fires non-griefing cataclysm burst & resets state
const pBefore = particles.length;
triggerDeathImplosion(boss);
assert(particles.length > pBefore);
assert(particles.some((p) => p.tick === system.currentTick && p.name === "minecraft:dragon_death_explosion_emitter"));

// 5. Reset allows rematch trigger
resetOverdrive(boss.id);
props["infected:overdrive"] = false;
hp = 80;
assert.equal(checkOverdrive(boss), true);

console.log("PASS: Phase 3 Overdrive threshold, one-time heal, cataclysm shockwave, perks, death implosion, and reset");
