const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// Part A: Boss Brain tests (priority targeting, cheese-effect purge, context-aware anti-spam move director)
const brainSrc = fs.readFileSync(path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts/boss_brain.js"), "utf8");
const brain = Function(
    "GameMode",
    brainSrc
        .replace(/^import .*;/, "")
        .replaceAll("export const", "const")
        .replaceAll("export function", "function") +
        "\nreturn { BRAIN, purgeCheeseEffects, selectPriorityTarget, chooseMoveOrder, recordMove, getActiveMoveLabel, clearBrainState };"
)({ creative: "creative", spectator: "spectator" });

const removedEffects = [];
const brainBoss = {
    id: "mz1",
    typeId: "infected:mutant_zombie",
    location: { x: 0, y: 0, z: 0 },
    getProperty: (k) => (k === "infected:enraged" ? true : false),
    removeEffect(e) {
        removedEffects.push(e);
        return true;
    },
};

assert.equal(brain.purgeCheeseEffects(brainBoss), 4);
assert.deepEqual(removedEffects, ["levitation", "wither", "poison", "weakness"]);

const pig = {
    id: "pig",
    typeId: "minecraft:pig",
    location: { x: 4, y: 0, z: 0 },
    getComponent: (c) => (c === "minecraft:health" ? { effectiveMax: 10 } : { hasTypeFamily: (f) => f === "mob" }),
};
const warden = {
    id: "warden",
    typeId: "minecraft:warden",
    location: { x: 18, y: 0, z: 0 },
    getComponent: (c) => (c === "minecraft:health" ? { effectiveMax: 500 } : { hasTypeFamily: (f) => f === "mob" }),
};
const ironGolem = {
    id: "golem",
    typeId: "minecraft:iron_golem",
    location: { x: 25, y: 0, z: 0 },
    getComponent: (c) => (c === "minecraft:health" ? { effectiveMax: 100 } : { hasTypeFamily: (f) => f === "mob" }),
};

// High-HP Warden beats closer pig!
assert.equal(brain.selectPriorityTarget(brainBoss, [pig, warden, ironGolem]).id, "warden");
assert.equal(brain.selectPriorityTarget(brainBoss, [pig, { ...warden, getProperty: (k) => k === "infected:dying" }, ironGolem]).id, "golem", "ignores a dying rival");
// Duel partner beats everyone!
assert.equal(brain.selectPriorityTarget(brainBoss, [pig, warden, ironGolem], "golem").id, "golem");

// Airborne target prioritizes skydunk first
const flyer = { id: "wither", location: { x: 12, y: 8, z: 0 } };
const airMoves = brain.chooseMoveOrder(brainBoss, flyer, () => 0.01);
assert.equal(airMoves[0], "skydunk");

// Close grounded target (<6 blocks) excludes vortex, includes slam & barrage
const closeTarget = { id: "close", location: { x: 3, y: 0, z: 0 } };
const closeMoves = brain.chooseMoveOrder(brainBoss, closeTarget, () => 0.01);
assert(!closeMoves.includes("vortex"), "Should not waste Vortex on a target already in melee (<6 blocks)");
assert(closeMoves.includes("slam"));

// Part B: Battle Tools tests (Duel Wand, /scriptevent Arena Controls, Catalyst Summon, Spectator HUD)
const toolsSrc = ["battle_sense.js","runtime.js","fight_flow.js","battle_tools.js"].map(f=>fs.readFileSync(path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts",f),"utf8")).join("\n").replace(/^import .*;/gm,"");
const messages = [];
const actionBars = [];
const spawned = [];
const eventsFired = [];

let bossHp = 640;
let bossMaxHp = 640;
const bossProps = { "infected:dying": false, "infected:emerging": false, "infected:enraged": false, "infected:overdrive": false, "infected:griefing": true };
const toolBoss = {
    id: "boss_a",
    typeId: "infected:mutant_zombie",
    location: { x: 0, y: 0, z: 0 },
    dimension: { id: "overworld", spawnParticle() {}, playSound() {} },
    isValid: () => true,
    getProperty: (k) => bossProps[k],
    triggerEvent(ev) {
        eventsFired.push(ev);
        if (ev === "infected:enrage") bossProps["infected:enraged"] = true;
        if (ev === "infected:disable_griefing") bossProps["infected:griefing"] = false;
        if (ev === "infected:enable_griefing") bossProps["infected:griefing"] = true;
        if (ev === "infected:reset_boss") {
            bossProps["infected:enraged"] = false;
            bossProps["infected:overdrive"] = false;
        }
    },
    addEffect(name, _dur, opts) {
        if (name === "health_boost") bossMaxHp = 640 + 4 * ((opts?.amplifier ?? 0) + 1);
    },
    removeEffect(name) {
        if (name === "health_boost") bossMaxHp = 640;
    },
    getComponent(name) {
        if (name === "minecraft:health") {
            return {
                get effectiveMax() {
                    return bossMaxHp;
                },
                get currentValue() {
                    return bossHp;
                },
                setCurrentValue(v) {
                    bossHp = v;
                },
            };
        }
        return { hasTypeFamily: (f) => f === "mob" };
    },
    applyDamage(dmg) {
        bossHp -= dmg;
    },
};

let rivalHp = 500;
const rival = {
    id: "warden_b",
    typeId: "minecraft:warden",
    location: { x: 8, y: 0, z: 0 },
    dimension: { id: "overworld", spawnParticle() {}, playSound() {} },
    isValid: () => true,
    getComponent(name) {
        if (name === "minecraft:health") {
            return {
                effectiveMax: 500,
                get currentValue() {
                    return rivalHp;
                },
                setCurrentValue(v) {
                    rivalHp = v;
                },
            };
        }
        return { hasTypeFamily: (f) => f === "mob" };
    },
    applyDamage(dmg) {
        rivalHp -= dmg;
    },
};

let heldCatalyst = { typeId: "infected:mutant_catalyst", amount: 2 };
const player = {
    id: "player1",
    typeId: "minecraft:player",
    location: { x: 2, y: 0, z: 2 },
    dimension: {
        id: "overworld",
        getBlockFromRay: ()=>({block:{location:{y:0}}}),
        getBlock: ({y})=>({isSolid:y===0,isAir:y>0}),
        getEntities: ()=>[],
        spawnEntity(id, loc) {
            const e = { id: "summoned_1", typeId: id, location: loc, isValid: () => true, getProperty: () => true, triggerEvent() {} };
            spawned.push(e);
            return e;
        },
        spawnParticle() {},
        playSound() {},
    },
    isValid: () => true,
    getGameMode: () => "survival",
    getViewDirection: () => ({ x: 1, y: 0, z: 0 }),
    getBlockFromViewDirection: () => ({ block: { location: { x: 6, y: 0, z: 2 } } }),
    getComponent(name) {
        if (name === "minecraft:equippable") {
            return {
                getEquipment: () => heldCatalyst,
                setEquipment: (_slot, item) => (heldCatalyst = item),
            };
        }
        return undefined;
    },
    sendMessage: (m) => messages.push(m),
    onScreenDisplay: { setActionBar: (t) => actionBars.push(t) },
};

const world = {
    setDynamicProperty() {}, gameRules:{mobGriefing:true},
    sendMessage: (m) => messages.push(m),
    getAllPlayers: () => [player],
    getEntity: (id) => (id === "warden_b" ? rival : id === "boss_a" ? toolBoss : null),
    getDimension: (name) => ({
        getEntities: ({ type }) => (name === "overworld" && type === "infected:mutant_zombie" ? [toolBoss] : []),
    }),
    afterEvents: {},
};
const system = { currentTick: 0, runTimeout(fn) { fn(); }, runInterval() {}, afterEvents: {} };

const tools = Function(
    "world",
    "system",
    "EntityDamageCause",
    "GameMode",
    "EquipmentSlot",
    toolsSrc
        .replace(/^import .*;/, "")
        .replaceAll("export const", "const")
        .replaceAll("export function", "function") +
        "\nreturn { arenaState, getDuelPartner, handleDuelWandHit, handleDuelDeath, handleCatalystUse, handleScriptEvent, updateSpectatorHud };"
)(world, system, { entityAttack: "attack" }, { creative: "creative" }, { Mainhand: "Mainhand" });

// 1. Duel Wand selects Fighter 1 -> Fighter 2 -> pairs mutually & preserves HP
assert.equal(tools.handleDuelWandHit(player, toolBoss), true);
assert.equal(tools.getDuelPartner("boss_a"), null);
assert.equal(tools.handleDuelWandHit(player, rival), true);
assert.equal(tools.getDuelPartner("boss_a"), "warden_b");
assert.equal(tools.getDuelPartner("warden_b"), "boss_a");
assert.equal(bossHp, 640, "Aggro nudge must restore HP");
assert.equal(rivalHp, 500, "Aggro nudge must restore rival HP");

// 2. /scriptevent scale, griefing, enrage, hud, heal
assert.equal(tools.handleScriptEvent({ id: "infected:scale", message: "2 1.5" }), true);
assert.equal(tools.arenaState.hpMultiplier, 2);
assert.equal(tools.arenaState.damageMultiplier, 1.5);
assert.equal(bossMaxHp, 1280);
assert.equal(bossHp, 1280);

assert.equal(tools.handleScriptEvent({ id: "infected:griefing", message: "off" }), true);
assert.equal(tools.arenaState.griefingEnabled, false);
assert.equal(bossProps["infected:griefing"], false);

assert.equal(tools.handleScriptEvent({ id: "infected:enrage", message: "" }), true);
assert.equal(bossProps["infected:enraged"], true);

assert.equal(tools.handleScriptEvent({ id: "infected:hud", message: "on" }), true);
tools.updateSpectatorHud([toolBoss], { getActiveMoveLabel: () => "Crystal Vortex" });
assert(actionBars.length === 1 && actionBars[0].includes("P2 ENRAGED") && actionBars[0].includes("Crystal Vortex") && actionBars[0].includes("Warden"));

// 3. Duel death announces winner and clears pair
tools.handleDuelDeath(rival);
assert.equal(tools.getDuelPartner("boss_a"), null);
assert(messages.some((m) => m.includes("defeated") && m.includes("Warden")));

// 4. Mutant Summoning Catalyst spawns boss and consumes 1 item in survival
assert.equal(tools.handleCatalystUse(player), true);
assert.equal(spawned.length, 1);
assert.equal(spawned[0].typeId, "infected:mutant_zombie");
assert.equal(heldCatalyst.amount, 1);

console.log("PASS: Boss Brain priority/anti-spam/purge, Duel Wand, /scriptevent Arena Controls, HUD, and Catalyst Summon");
