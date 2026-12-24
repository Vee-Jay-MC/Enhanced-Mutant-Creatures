const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// 1. Validate damage_sensor trigger order and multipliers in mutant_zombie.json
const entityJson = JSON.parse(
    fs.readFileSync(path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/entities/mutant_zombie.json"), "utf8")
);
const triggers = entityJson["minecraft:entity"].component_groups["infected:alive"]["minecraft:damage_sensor"].triggers;
assert.equal(triggers[0].on_damage.event, "infected:play_dead", "the first fatal blow only seems to land");
assert.equal(triggers[1].on_damage.event, "infected:start_dying", "fatal guard must stay before every damage rule");
assert.equal(triggers[0].deals_damage, "no");

const VALID_BEDROCK_CAUSES = new Set([
    "all", "anvil", "block_explosion", "charging", "contact", "drowning", "entity_attack",
    "entity_explosion", "fall", "falling_block", "fire", "fire_tick", "fireworks", "fly_into_wall",
    "freezing", "lava", "lightning", "mace_smash", "magic", "magma", "none", "override", "piston",
    "projectile", "ram_attack", "SelfDestruct", "self_destruct", "sonic_boom", "soul_campfire",
    "stalactite", "stalagmite", "starve", "suffocation", "temperature", "thorns", "void", "wither",
]);
for (const t of triggers) {
    if (t.cause !== undefined) {
        assert(VALID_BEDROCK_CAUSES.has(t.cause), `Invalid Bedrock damage_sensor cause '${t.cause}' (would fallback to matching all damage!)`);
    }
}
const byCause = new Map(triggers.filter((t) => t.cause).map((t) => [t.cause, t]));
assert.equal(byCause.get("fall").deals_damage, "no");
assert.equal(byCause.get("wither").deals_damage, "no");
assert(!byCause.has("poison"), "poison is not a valid Bedrock damage_sensor cause");
assert.equal(byCause.get("fire").damage_multiplier, 1.5);
assert.equal(byCause.get("fire_tick").damage_multiplier, 1.5);
assert.equal(byCause.get("lava").damage_multiplier, 1.5);
assert.equal(byCause.get("projectile").damage_multiplier, 0.6);
assert.equal(byCause.get("entity_explosion").damage_multiplier, 0.55);
assert.equal(byCause.get("block_explosion").damage_multiplier, 0.55);
assert.equal(byCause.get("sonic_boom").damage_multiplier, 0.7);
assert.equal(triggers.at(-1).cause, "all", "catch-all multiplier must be last trigger");
assert.equal(triggers.at(-1).damage_multiplier, 0.75);

// 2. Test dynamic Resistance I/II and single-hit damage cap in main.js
const source = ["battle_sense.js","runtime.js","fight_flow.js","berserker.js","infection.js","boss_grapple.js","false_death.js","main.js"].map(f=>fs.readFileSync(path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts",f),"utf8")).join("\n").replaceAll("export ","");
const handlers = {};
const intervals = [];
const effects = [];
const particles = [];
const sounds = [];
let slamInterrupted = 0;

const props = {
    "infected:dying": false,
    "infected:emerging": false,
    "infected:enraged": false,
    "infected:roaring": false,
    "infected:vortexing": false,
    "infected:barraging": false,
    "infected:chasing": false,
    "infected:persistent_locked": false,
};

let hp = 640;
let barrageRunning = false;
let vortexRunning = false;
const eventsTriggered = [];
const boss = {
    id: "boss1",
    typeId: "infected:mutant_zombie",
    location: { x: 0, y: 0, z: 0 },
    isValid: () => true,
    getProperty: (k) => props[k],
    setProperty: (k, v) => (props[k] = v),
    triggerEvent(ev) {
        eventsTriggered.push(ev);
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
        spawnParticle(name, loc) {
            particles.push({ name, loc });
        },
        playSound(name, loc, opts) {
            sounds.push({ name, loc, opts });
        },
    },
};

const world = {
    afterEvents: new Proxy({}, { get: (_, event) => ({ subscribe: (fn) => (handlers[event] = fn) }) }),
    getDimension(name) {
        return {
            getEntities: ({ type }) => (name === "overworld" && type === "infected:mutant_zombie" ? [boss] : []),
        };
    },
};

const system = {
    currentTick: 0,
    runInterval(fn) {
        intervals.push(fn);
    },
    runTimeout() {},
    run() {},
};

const mocks = {
    isNudge:()=>false,
    world,
    system,
    EntityDamageCause: { entityAttack: "entityAttack" },
    GameMode: { creative: "creative", spectator: "spectator" },
    updateSlam: () => false,
    interruptSlam: () => slamInterrupted++,
    isSlamDamage: () => false,
    isSlamActive: () => false,
    scheduleRoarSlams: () => {},
    updateVortex: () => false,
    cancelVortex: () => {},
    isVortexDamage: () => false,
    isVortexActive: () => vortexRunning,
    updateBarrage: () => false,
    cancelBarrage: () => {},
    isBarrageActive: () => barrageRunning,
    purgeCheeseEffects: () => 0,
    findBossTarget: () => null,
    chooseMoveOrder: () => [],
    recordMove: () => {},
    getActiveMoveLabel: () => "",
    clearBrainState: () => {},
    updateSkyDunk: () => false,
    cancelSkyDunk: () => {},
    isSkyDunkDamage: () => false,
    isSkyDunkActive: () => false,
    checkOverdrive: () => false,
    triggerOverdrive: () => false,
    isOverdriveDamage: () => false,
    triggerDeathImplosion: () => {},
    resetOverdrive: () => {},
    getCooldownScale: () => 1,
    getDamageScale: () => 1,
    getKnockbackScale: () => 1,
    arenaState: { hpMultiplier: 1, damageMultiplier: 1, griefingEnabled: true, hudEnabled: false },
    getDuelPartner: () => null,
    handleDuelDeath: () => {},
    maintainActiveDuels: () => {},
    applyBossScaling: () => {},
    updateSpectatorHud: () => {},
    registerBattleToolEvents: () => {},
};

Function(...Object.keys(mocks), source.replace(/^import[\s\S]*?;\s*$/gm, ""))(...Object.values(mocks));
const scan = intervals.find(f=>String(f).includes("liveBosses")); // main.js's scanner, not fight_flow's loop
assert.equal(typeof scan, "function");

// Phase 1 idle: no status resistance effect
scan();
assert.equal(effects.length, 0);

// Immediate Resistance II on start_roar / enrage / start_vortex / start_barrage
handlers.dataDrivenEntityTrigger({ entity: boss, eventId: "infected:start_roar" });
assert.equal(effects.at(-1).name, "resistance");
assert.equal(effects.at(-1).amplifier, 1);
assert.equal(effects.at(-1).showParticles, false);

effects.length = 0;
handlers.dataDrivenEntityTrigger({ entity: boss, eventId: "infected:start_vortex" });
assert.equal(effects.at(-1).amplifier, 1);

effects.length = 0;
handlers.dataDrivenEntityTrigger({ entity: boss, eventId: "infected:start_barrage" });
assert.equal(effects.at(-1).amplifier, 1);

// Scanner maintains Resistance II during vortexing, drops to Resistance I when enraged & not channeling
effects.length = 0;
props["infected:enraged"] = true;
props["infected:vortexing"] = true;
scan();
assert.equal(effects.at(-1).amplifier, 1);

effects.length = 0;
props["infected:vortexing"] = false;
scan();
assert.equal(effects.at(-1).amplifier, 0);

// Emerging / dying never receive Resistance
effects.length = 0;
props["infected:dying"] = true;
scan();
assert.equal(effects.length, 0);
props["infected:dying"] = false;

// Single-hit burst cap: 120-damage non-fire boss hit is capped at 45 (refunds 75 HP)
hp = 640 - 120; // 520 after engine applies 120 dmg
handlers.entityHurt({
    hurtEntity: boss,
    damage: 120,
    damageSource: { cause: "entityAttack", damagingEntity: { typeId: "minecraft:warden" } },
});
assert.equal(hp, 595, "120 dmg hit must cap at 45 effective loss");
assert.equal(slamInterrupted, 1, "hurt must still interrupt ground slam");
assert(particles.some((p) => p.name === "infected:slam_fist_impact"));
assert(particles.some((p) => p.name === "infected:crystal_guard_flare"));
assert.equal(sounds.at(-1).name, "infected.mutant.fracture");

// Normal 30-damage hit below cap: no refund
hp = 500;
const pCount = particles.length;
handlers.entityHurt({
    hurtEntity: boss,
    damage: 30,
    damageSource: { cause: "entityAttack", damagingEntity: { typeId: "minecraft:iron_golem" } },
});
assert.equal(hp, 500);
assert.equal(particles.length, pCount);

// Fire, lava, void, and suicide bypass the single-hit cap
for (const cause of ["fire", "fireTick", "lava", "void", "suicide"]) {
    hp = 400;
    handlers.entityHurt({
        hurtEntity: boss,
        damage: 95,
        damageSource: { cause },
    });
    assert.equal(hp, 400, `${cause} must not be capped`);
}

// Never resurrect at 0 HP or while dying
hp = 0;
handlers.entityHurt({
    hurtEntity: boss,
    damage: 120,
    damageSource: { cause: "entityAttack" },
});
assert.equal(hp, 0, "0 HP boss must never be resurrected");

// Regression: scanner must NEVER abort an active Barrage or active Vortex!
eventsTriggered.length = 0;
barrageRunning = true;
props["infected:teleporting"] = true;
scan();
assert(!eventsTriggered.includes("infected:finish_teleport"), "Active barrage must not be aborted by teleport recovery");
barrageRunning = false;
props["infected:teleporting"] = false;

vortexRunning = true;
props["infected:vortexing"] = true;
scan();
assert(!eventsTriggered.includes("infected:finish_vortex"), "Active vortex must not be aborted before nova release");
vortexRunning = false;
props["infected:vortexing"] = false;

console.log("PASS: Crystal Hide damage_sensor, Phase 2 & channeling Resistance I/II, single-hit cap, and fire/void exclusions");
