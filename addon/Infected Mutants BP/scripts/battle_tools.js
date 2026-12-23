import { world, system, EntityDamageCause, GameMode, EquipmentSlot } from "@minecraft/server";

import { loadedBosses, blockAt, terrainRay, supportsFeet, setEffectPreset, warnOnce } from "./runtime.js";

// Victims in some boss's hand: victim id -> boss id. Shared, so two bosses never hold the same one.
export const held = new Map();
export const DUEL_WAND_ID = "infected:duel_wand";
export const CATALYST_ID = "infected:mutant_catalyst";
const BOSS_ID = "infected:mutant_zombie";
const ARCHER = "infected:mutant_skeleton_archer";
const GOLEM = "infected:mutant_iron_golem";
const ENDERMAN = "infected:mutant_enderman";
const BASE_HP = { [BOSS_ID]: 640, [ARCHER]: 480, [GOLEM]: 1800, [ENDERMAN]: 1600 };
const BOSS_NAMES = { [BOSS_ID]: "Enhanced Mutant Zombie", [ARCHER]: "Enhanced Mutant Skeleton", [GOLEM]: "Enhanced Mutant Iron Golem", [ENDERMAN]: "Enhanced Mutant Enderman" };
const catalysts = {
    [CATALYST_ID]: BOSS_ID,
    "infected:marrow_catalyst": ARCHER,
    "infected:forged_catalyst": GOLEM,
    "infected:void_catalyst": ENDERMAN,
};
const options = {hpMultiplier:1, damageMultiplier:1, griefingEnabled:false, hudEnabled:false, effects:"balanced", cap:2};
export const arenaState = {
    get hpMultiplier() { return options.hpMultiplier; },
    get damageMultiplier() { return options.damageMultiplier; },
    get hudEnabled() { return options.hudEnabled; },
    get effects() { return options.effects; },
    get griefingEnabled() { return options.griefingEnabled && world.gameRules.mobGriefing === true; },
};
function restoreSettings() {
    for (const key of Object.keys(options)) {
        const value = world.getDynamicProperty("infected:"+key);
        if (typeof value === typeof options[key]) options[key]=value;
    }
    setEffectPreset(options.effects);
}
function configure(key,value) {
    world.setDynamicProperty("infected:"+key,value);
    options[key]=value;
    if (key==="effects") setEffectPreset(value);
}
function syncTerrain(b) {
    if (b.typeId!==BOSS_ID || b.getProperty("infected:dying")) return;
    const enabled=arenaState.griefingEnabled;
    if (b.getProperty("infected:griefing")!==enabled)
        b.triggerEvent(enabled ? "infected:enable_griefing" : "infected:disable_griefing");
}

// Only spawn-rule encounters participate in the cap. Named, summoned and
// duelling bosses are protected. Recent combat gets two minutes of grace.
const graceKey = "infected:combat_until";
function natural(b) {
    return b?.isValid() && b.typeId!==ENDERMAN && BASE_HP[b.typeId] && b.getProperty("infected:natural");
}
function protectCombat(b) {
    if (!natural(b) || b.getProperty("infected:dying")) return;
    const now=world.getAbsoluteTime();
    if ((b.getDynamicProperty(graceKey) ?? 0)<now+2200) b.setDynamicProperty(graceKey,now+2400);
    if (!b.getProperty("infected:persistent_locked")) b.triggerEvent("infected:lock_persistence");
}
function maintainBosses() {
    const now=world.getAbsoluteTime();
    for (const b of getAllLoadedBosses()) {
        try {
            syncTerrain(b);
            if (!natural(b) || b.getProperty("infected:dying")) continue;
            const lock=!!b.nameTag || duelPartners.has(b.id) || (b.getDynamicProperty(graceKey) ?? 0)>now;
            if (lock!==b.getProperty("infected:persistent_locked"))
                b.triggerEvent(lock ? "infected:lock_persistence" : "infected:allow_despawn");
        } catch (error) { warnOnce("Boss persistence",error); }
    }
}
function checkNewBoss(b) {
    if (!b.isValid()) return;
    syncTerrain(b);
    if (!natural(b) || b.nameTag || duelPartners.has(b.id) || b.getDynamicProperty(graceKey)) return;
    const p=b.location;
    let nearby=0;
    for (const other of getAllLoadedBosses()) {
        if (other.id===b.id || other.dimension.id!==b.dimension.id || !natural(other) || other.getProperty("infected:dying")) continue;
        const q=other.location;
        if (Math.hypot(p.x-q.x,p.z-q.z)<=96 && ++nearby>=options.cap) { b.remove(); return; }
    }
}

const pendingFighter = new Map();  // playerId -> { entity, id, name }
const duelPartners = new Map();    // entityId -> partnerEntityId
const activeDuels = new Map();     // pairKey -> { a, b, nameA, nameB, lastNudgeTick }

function formatMobName(entity) {
    try {
        if (entity?.nameTag) return entity.nameTag;
        const raw = String(entity?.typeId ?? "Mob").split(":").pop() ?? "Mob";
        return raw
            .split("_")
            .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
            .join(" ");
    } catch {
        return "Mob";
    }
}

function pairKey(idA, idB) {
    return idA < idB ? `${idA}|${idB}` : `${idB}|${idA}`;
}

export function getDuelPartner(entityId) {
    return duelPartners.get(entityId) ?? null;
}

export function clearDuelFor(entityId) {
    const partnerId = duelPartners.get(entityId);
    duelPartners.delete(entityId);
    if (partnerId) {
        if (duelPartners.get(partnerId) === entityId) duelPartners.delete(partnerId);
        activeDuels.delete(pairKey(entityId, partnerId));
    }
}

function getAllLoadedBosses() {
    return Object.keys(BASE_HP).flatMap(type=>[...loadedBosses(type)]);
}

function notifyAllPlayers(message) {
    try {
        world.sendMessage?.(message);
    } catch {
        try {
            for (const p of world.getAllPlayers?.() ?? []) {
                p.sendMessage?.(message);
            }
        } catch {}
    }
}

export function applyBossScaling(boss) {
    if (!boss || (typeof boss.isValid === "function" && !boss.isValid())) return;
    if (boss.getProperty?.("infected:dying")) return;

    const baseHp = BASE_HP[boss.typeId] ?? 640;
    syncTerrain(boss);
    try {
        const mult = arenaState.hpMultiplier;
        if (mult > 1.0) {
            const extraHp = Math.round(baseHp * (mult - 1.0));
            const amp = Math.min(255, Math.max(0, Math.round(extraHp / 4) - 1));
            boss.addEffect("health_boost", 20000000, { amplifier: amp, showParticles: false });
        } else {
            boss.removeEffect?.("health_boost");
        }
        const health = boss.getComponent?.("minecraft:health");
        if (health) {
            const maxHp = Number(health.effectiveMax ?? health.defaultValue ?? baseHp);
            const targetHp = mult < 1.0 ? Math.max(20, Math.round(baseHp * mult)) : maxHp;
            health.setCurrentValue(Math.min(maxHp, targetHp));
        }
    } catch {}
}

export function provokeMutualAggro(entityA, entityB) {
    if (!entityA || !entityB) return false;
    if (entityA.id === entityB.id) return false;
    if ((typeof entityA.isValid === "function" && !entityA.isValid()) ||
        (typeof entityB.isValid === "function" && !entityB.isValid())) {
        return false;
    }

    const nudge = (victim, attacker) => {
        try {
            const health = victim.getComponent?.("minecraft:health");
            const before = Number(health?.currentValue ?? 0);
            if (health && before <= 2) return; // Don't accidentally kill a 1-HP mob during aggro nudge
            victim.applyDamage(1, {
                cause: EntityDamageCause.entityAttack,
                damagingEntity: attacker,
            });
            if (health && before > 0) {
                const maxHp = Number(health.effectiveMax ?? before);
                health.setCurrentValue(Math.min(maxHp, before));
            }
        } catch {}
    };

    nudge(entityA, entityB);
    nudge(entityB, entityA);
    return true;
}

export function handleDuelWandHit(player, target) {
    if (!player || !target || target.typeId === "minecraft:player") return false;
    const tf = target.getComponent?.("minecraft:type_family");
    if (tf?.hasTypeFamily("inanimate")) return false;

    const pId = player.id;
    const targetName = formatMobName(target);
    const prev = pendingFighter.get(pId);

    if (!prev || prev.id === target.id || (typeof prev.entity?.isValid === "function" && !prev.entity.isValid())) {
        pendingFighter.set(pId, { entity: target, id: target.id, name: targetName });
        try {
            const loc = target.location;
            target.dimension?.spawnParticle?.("infected:crystal_guard_flare", { x: loc.x, y: loc.y + 1.2, z: loc.z });
            target.dimension?.playSound?.("infected.mutant.tinkle", loc, { volume: 1.5, pitch: 1.2 });
            player.sendMessage?.(`§d[Duel Wand] §fSelected §e${targetName}§f — hit a second mob to start the battle!`);
        } catch {}
        return true;
    }

    pendingFighter.delete(pId);
    const fighterA = prev.entity;
    const fighterB = target;
    clearDuelFor(fighterA.id);
    clearDuelFor(fighterB.id);

    duelPartners.set(fighterA.id, fighterB.id);
    duelPartners.set(fighterB.id, fighterA.id);
    activeDuels.set(pairKey(fighterA.id, fighterB.id), {
        a: fighterA,
        b: fighterB,
        nameA: prev.name,
        nameB: targetName,
        lastNudgeTick: system.currentTick,
    });

    provokeMutualAggro(fighterA, fighterB);

    try {
        const locA = fighterA.location;
        const locB = fighterB.location;
        fighterA.dimension?.spawnParticle?.("infected:crystal_guard_flare", { x: locA.x, y: locA.y + 1.5, z: locA.z });
        fighterB.dimension?.spawnParticle?.("infected:crystal_guard_flare", { x: locB.x, y: locB.y + 1.5, z: locB.z });
        fighterB.dimension?.playSound?.("mob.ravager.roar", locB, { volume: 2.2, pitch: 0.9 });
    } catch {}
    notifyAllPlayers(`§d[Mob Battle] §e${prev.name} §7vs §e${targetName} §a— FIGHT!`);
    return true;
}

export function maintainActiveDuels(tick) {
    for (const [key, duel] of activeDuels) {
        const aValid = duel.a && (typeof duel.a.isValid !== "function" || duel.a.isValid());
        const bValid = duel.b && (typeof duel.b.isValid !== "function" || duel.b.isValid());
        if (!aValid || !bValid || duel.a.dimension?.id!==duel.b.dimension?.id) {
            duelPartners.delete(duel.a?.id);
            duelPartners.delete(duel.b?.id);
            activeDuels.delete(key);
            continue;
        }
        if (tick - duel.lastNudgeTick >= 80) {
            try {
                const aLoc = duel.a.location;
                const bLoc = duel.b.location;
                const dist = Math.hypot(aLoc.x - bLoc.x, aLoc.y - bLoc.y, aLoc.z - bLoc.z);
                if (dist <= 64) {
                    duel.lastNudgeTick = tick;
                    provokeMutualAggro(duel.a, duel.b);
                }
            } catch {}
        }
    }
}

export function handleDuelDeath(deadEntity) {
    if (!deadEntity) return;
    const partnerId = duelPartners.get(deadEntity.id);
    if (!partnerId) return;
    const key = pairKey(deadEntity.id, partnerId);
    const duel = activeDuels.get(key);
    clearDuelFor(deadEntity.id);
    if (!duel) return;
    const loserName = deadEntity.id === duel.a?.id ? duel.nameA : duel.nameB;
    const winnerName = deadEntity.id === duel.a?.id ? duel.nameB : duel.nameA;
    notifyAllPlayers(`§d[Mob Battle] §a${winnerName} §fdefeated §c${loserName}§f!`);
}

const lastSummon = new Map();
export function handleCatalystUse(player, helpers = {}, selected, expected) {
    if (!player?.isValid() || player.getGameMode()===GameMode.spectator || system.currentTick-(lastSummon.get(player.id) ?? -100)<10) return false;
    const dim=player.dimension;
    const equip=player.getComponent("minecraft:equippable");
    const item=equip?.getEquipment(EquipmentSlot.Mainhand);
    const type=catalysts[item?.typeId];
    if (!type || (expected && item.typeId!==expected)) return false;
    const base=selected ?? player.getBlockFromViewDirection({maxDistance:10})?.block?.location;
    const fail=()=>{ player.sendMessage("Choose solid ground with a clear 3 by 3 space and enough headroom."); return false; };
    if (!base || Math.hypot(base.x-player.location.x,base.y-player.location.y,base.z-player.location.z)>12) return fail();
    const height=type===ENDERMAN?6:type===GOLEM?5:4;
    let boss;
    try {
        if (!supportsFeet(blockAt(dim,base))) return fail();
        const floor=terrainRay(dim,{x:base.x+.5,y:base.y+1.25,z:base.z+.5},{x:0,y:-1,z:0},{maxDistance:1.25,includePassableBlocks:false});
        if (floor?.block.location.y!==base.y) return fail();
        for (let dx=-1;dx<=1;dx++) for (let dz=-1;dz<=1;dz++) for (let dy=1;dy<=height;dy++) {
            if (!blockAt(dim,{x:base.x+dx,y:base.y+dy,z:base.z+dz})?.isAir) return fail();
        }
        const spawnLoc={x:base.x+.5,y:base.y+1,z:base.z+.5};
        if (dim.getEntities({location:spawnLoc,maxDistance:2,excludeFamilies:["inanimate"]}).some(e=>e.getComponent("minecraft:health"))) return fail();
        boss=dim.spawnEntity(type,spawnLoc);
        if (!boss) return fail();
        if (type!==ENDERMAN) boss.triggerEvent("infected:lock_persistence");
        if (player.getGameMode()!==GameMode.creative) {
            const remaining=item.amount>1 ? item : undefined;
            if (remaining) remaining.amount--;
            if (equip.setEquipment(EquipmentSlot.Mainhand,remaining)===false) throw new Error("Failed to consume catalyst");
        }
        lastSummon.set(player.id,system.currentTick);
    } catch (error) {
        if (boss?.isValid()) boss.remove();
        warnOnce("Catalyst",error);
        return fail();
    }
    const spawnLoc=boss.location;
    player.sendMessage(BOSS_NAMES[type]+" is emerging!");
    try {
        dim.spawnParticle("infected:overdrive_cataclysm", { x: spawnLoc.x, y: spawnLoc.y + 0.3, z: spawnLoc.z });
        dim.spawnParticle("infected:crystal_nova_ring", { x: spawnLoc.x, y: spawnLoc.y + 0.15, z: spawnLoc.z });
        dim.playSound("mob.warden.emerge", spawnLoc, { volume: 2.6, pitch: 0.72 });
        dim.playSound("infected.mutant.fracture", spawnLoc, { volume: 2.0, pitch: 0.55 });
    } catch {}

    // Apply current arena config (griefing / HP scale) once emerged or immediately
    system.runTimeout(() => {
        try {
            applyBossScaling(boss);
        } catch {}
    }, 2);

    helpers.onBossSummoned?.(boss, player);
    return true;
}

export function handleScriptEvent(ev, helpers = {}) {
    const id = String(ev?.id ?? "");
    const msg = String(ev?.message ?? "").trim();
    if (!id.startsWith("infected:")) return false;

    if (id === "infected:effects") {
        if (!["performance","balanced","cinematic"].includes(msg)) return false;
        configure("effects",msg);
        notifyAllPlayers("Mutant effects set to "+msg);
        return true;
    }
    if (id === "infected:cap") {
        const n=Number(msg);
        if (!Number.isInteger(n) || n<1 || n>16) return false;
        configure("cap",n);
        notifyAllPlayers("Natural mutant limit within 96 blocks set to "+n);
        return true;
    }
    const bosses = getAllLoadedBosses();
    if (id === "infected:stats") {
        const line=`Mutants ${bosses.length}, held ${held.size}, duels ${activeDuels.size}, ${helpers.diagnostics?.() ?? ""}`;
        if (ev.sourceEntity?.typeId==="minecraft:player") ev.sourceEntity.sendMessage(line);
        else console.warn(line);
        return true;
    }
    if (id === "infected:scale") {
        const parts = msg.split(/\s+/).filter(Boolean);
        const hpMult = Math.max(0.25, Math.min(10.0, Number(parts[0] ?? 1.0) || 1.0));
        const dmgMult = Math.max(0.25, Math.min(10.0, Number(parts[1] ?? hpMult) || 1.0));
        configure("hpMultiplier",hpMult);
        configure("damageMultiplier",dmgMult);
        for (const b of bosses) applyBossScaling(b);
        notifyAllPlayers(`§d[Infected Arena] §fScale set: §aHP ${hpMult}x§f, §cDMG ${dmgMult}x §7(${bosses.length} boss(es) updated)`);
        return true;
    }

    if (id === "infected:enrage") {
        let count = 0;
        for (const b of bosses) {
            try {
                if (b.getProperty("infected:dying") || b.getProperty("infected:emerging")) continue;
                if (!b.getProperty("infected:enraged")) {
                    b.triggerEvent("infected:enrage");
                    count++;
                }
            } catch {}
        }
        notifyAllPlayers(`§d[Infected Arena] §eForced Phase 2 Enrage on ${count} boss(es).`);
        return true;
    }

    if (id === "infected:overdrive") {
        let count = 0;
        for (const b of bosses) {
            if (b.typeId === GOLEM || b.typeId === ENDERMAN) { // critical core and void awakening
                try {
                    if (b.getProperty("infected:dying") || b.getProperty("infected:emerging") || b.getProperty("infected:critical")) continue;
                    b.triggerEvent("infected:enter_critical");
                    count++;
                } catch {}
            } else if (b.typeId === BOSS_ID && helpers.triggerOverdrive?.(b)) count++;
        }
        notifyAllPlayers(`§d[Infected Arena] §5Forced Phase 3 Overdrive on ${count} boss(es).`);
        return true;
    }

    if (id === "infected:heal") {
        for (const b of bosses) {
            try {
                if (b.getProperty("infected:dying")) continue;
                if (b.typeId === BOSS_ID) helpers.resetBossState?.(b);
                b.triggerEvent("infected:reset_boss");
                applyBossScaling(b);
            } catch {}
        }
        notifyAllPlayers(`§d[Infected Arena] §aReset & full-healed ${bosses.length} boss(es) for rematch.`);
        return true;
    }

    if (id === "infected:griefing") {
        const lower = msg.toLowerCase();
        const enable = lower === "on" || lower === "true" || lower === "1";
        configure("griefingEnabled",enable);
        for (const b of bosses) syncTerrain(b);
        notifyAllPlayers("Mutant block damage (explosions, crops and foliage) "+(arenaState.griefingEnabled?"ON":enable?"OFF (mobGriefing is disabled)":"OFF"));
        return true;
    }

    if (id === "infected:hud") {
        const lower = msg.toLowerCase();
        const enable = lower === "on" || lower === "true" || lower === "1" || (lower === "" && !arenaState.hudEnabled);
        configure("hudEnabled",enable);
        notifyAllPlayers(`§d[Infected Arena] §fSpectator Fight HUD: ${enable ? "§aON" : "§cOFF"}`);
        return true;
    }

    return false;
}

export function updateSpectatorHud(bosses, helpers = {}) {
    if (!arenaState.hudEnabled || !bosses || bosses.length === 0) return;

    let players = [];
    try {
        players = world.getAllPlayers?.() ?? [];
    } catch {
        return;
    }

    for (const player of players) {
        try {
            if (!player || (typeof player.isValid === "function" && !player.isValid())) continue;
            const pLoc = player.location;
            let nearest = null;
            let bestDist = 64.0;
            for (const b of bosses) {
                if (!b || b.dimension?.id !== player.dimension?.id) continue;
                const d = Math.hypot(b.location.x - pLoc.x, b.location.y - pLoc.y, b.location.z - pLoc.z);
                if (d < bestDist) {
                    bestDist = d;
                    nearest = b;
                }
            }
            if (!nearest) continue;

            const h = nearest.getComponent?.("minecraft:health");
            const cur = Math.max(0, Math.round(h?.currentValue ?? 0));
            const max = Math.max(1, Math.round(h?.effectiveMax ?? 640));
            const skeleton = nearest.typeId === ARCHER;
            const golem = nearest.typeId === GOLEM;
            const enderman = nearest.typeId === ENDERMAN;
            const phase = golem && nearest.getProperty?.("infected:critical")
                ? "§cP3 CRITICAL"
                : golem && nearest.getProperty?.("infected:enraged")
                ? "§6P2 OVERDRIVE"
                : enderman && nearest.getProperty?.("infected:critical")
                ? "§5P3 VOID"
                : nearest.typeId === BOSS_ID && nearest.getProperty?.("infected:overdrive")
                ? "§5P3 OVERDRIVE"
                : nearest.getProperty?.("infected:enraged")
                  ? "§eP2 ENRAGED"
                  : "§aP1";
            const move = skeleton ? helpers.archerLabel(nearest.id) : golem ? helpers.golemLabel(nearest.id) : enderman ? helpers.endermanLabel(nearest.id) : helpers.getActiveMoveLabel?.(nearest.id) ?? "Combat";

            let rivalText = "";
            const partnerId = getDuelPartner(nearest.id);
            if (partnerId) {
                try {
                    const rival = world.getEntity?.(partnerId);
                    if (rival && (!rival.isValid || rival.isValid())) {
                        const rh = rival.getComponent?.("minecraft:health");
                        const rCur = Math.max(0, Math.round(rh?.currentValue ?? 0));
                        const rMax = Math.max(1, Math.round(rh?.effectiveMax ?? rCur));
                        rivalText = ` §8| §bvs ${formatMobName(rival)} §c${rCur}/${rMax}`;
                    }
                } catch {}
            }

            player.onScreenDisplay?.setActionBar(
                `§5${BOSS_NAMES[nearest.typeId] ?? "Enhanced Mutant Zombie"} §7[${phase}§7] §c${cur}/${max} HP §8| §d${move}${rivalText}`
            );
        } catch {}
    }
}

export function registerBattleToolEvents(helpers = {}) {
    system.run(()=>{ restoreSettings(); maintainBosses(); });
    system.runInterval(maintainBosses,20);
    world.afterEvents.gameRuleChange.subscribe(()=>{ for (const b of loadedBosses(BOSS_ID)) syncTerrain(b); });
    world.afterEvents.entitySpawn.subscribe(({entity})=>{
        if (entity.isValid() && BASE_HP[entity.typeId]) system.run(()=>checkNewBoss(entity));
    });
    world.afterEvents.entityHurt.subscribe(({hurtEntity,damageSource})=>{
        protectCombat(hurtEntity);
        protectCombat(damageSource.damagingEntity);
    });
    world.afterEvents.playerLeave.subscribe(({playerId})=>{
        pendingFighter.delete(playerId);
        lastSummon.delete(playerId);
        held.delete(playerId);
        clearDuelFor(playerId);
    });
    world.beforeEvents.playerInteractWithBlock.subscribe(ev=>{
        const item=ev.itemStack?.typeId;
        if (!catalysts[item]) return;
        ev.cancel=true;
        if (ev.isFirstEvent===false) return;
        const player=ev.player, base=ev.block.location, dimension=player.dimension.id;
        system.run(()=>{
            if (player.isValid() && player.dimension.id===dimension) handleCatalystUse(player,helpers,base,item);
        });
    });
    try {
        world.afterEvents.entityHitEntity?.subscribe((ev) => {
            try {
                const attacker = ev.damagingEntity;
                const target = ev.hitEntity;
                if (!attacker || attacker.typeId !== "minecraft:player" || !target) return;
                const equip = attacker.getComponent?.("minecraft:equippable");
                const held = equip?.getEquipment?.(EquipmentSlot.Mainhand);
                if (held?.typeId === DUEL_WAND_ID) {
                    handleDuelWandHit(attacker, target);
                }
            } catch {}
        });
    } catch {}

    try {
        world.afterEvents.itemUse?.subscribe((ev) => {
            try {
                const player = ev.source;
                const item = ev.itemStack;
                if (!player || !item) return;
                if (catalysts[item.typeId]) {
                    handleCatalystUse(player, helpers, undefined, item.typeId);
                } else if (item.typeId === DUEL_WAND_ID && player.isSneaking) {
                    if (pendingFighter.delete(player.id)) {
                        player.sendMessage?.("§d[Duel Wand] §7Cleared pending Fighter 1 selection.");
                    } else {
                        player.sendMessage?.(`§d[Duel Wand] §7Active duels: §e${activeDuels.size}`);
                    }
                }
            } catch {}
        });
    } catch {}

    try {
        system.afterEvents?.scriptEventReceive?.subscribe((ev) => {
            try {
                handleScriptEvent(ev, helpers);
            } catch {}
        });
    } catch {}
}
