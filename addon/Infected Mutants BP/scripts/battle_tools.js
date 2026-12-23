import { world, system, EntityDamageCause, GameMode, EquipmentSlot } from "@minecraft/server";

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
const DIMENSIONS = ["overworld", "nether", "the_end"];

export const arenaState = {
    hpMultiplier: 1.0,
    damageMultiplier: 1.0,
    griefingEnabled: true,
    hudEnabled: false,
};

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
    const out = [];
    for (const dimName of DIMENSIONS) {
        try {
            const dim = world.getDimension(dimName);
            const list = [...dim.getEntities({ type: BOSS_ID }), ...dim.getEntities({ type: ARCHER }), ...dim.getEntities({ type: GOLEM }), ...dim.getEntities({ type: ENDERMAN })];
            for (const b of list) {
                if (b && (!b.isValid || b.isValid())) out.push(b);
            }
        } catch {}
    }
    return out;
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
    if (boss.typeId === BOSS_ID) try {
        if (arenaState.griefingEnabled && boss.getProperty?.("infected:griefing") === false) {
            boss.triggerEvent("infected:enable_griefing");
        } else if (!arenaState.griefingEnabled && boss.getProperty?.("infected:griefing") !== false) {
            boss.triggerEvent("infected:disable_griefing");
        }
    } catch {}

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
        if (!aValid || !bValid) {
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

export function handleCatalystUse(player, helpers = {}) {
    if (!player) return false;
    const dim = player.dimension;
    let spawnLoc = null;
    try {
        const hit = player.getBlockFromViewDirection?.({ maxDistance: 10 });
        if (hit?.block) {
            const b = hit.block.location;
            spawnLoc = { x: b.x + 0.5, y: b.y + 1, z: b.z + 0.5 };
        }
    } catch {}
    if (!spawnLoc) {
        try {
            const pLoc = player.location;
            const vd = player.getViewDirection?.() ?? { x: 0, y: 0, z: 1 };
            const len = Math.hypot(vd.x, vd.z) || 1;
            spawnLoc = {
                x: pLoc.x + (vd.x / len) * 4.0,
                y: pLoc.y,
                z: pLoc.z + (vd.z / len) * 4.0,
            };
        } catch {
            return false;
        }
    }

    let boss = null;
    try {
        boss = dim.spawnEntity(BOSS_ID, spawnLoc);
    } catch {
        return false;
    }
    if (!boss) return false;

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

    // Consume 1 catalyst in survival/adventure mode
    try {
        const gm = player.getGameMode?.();
        if (gm !== GameMode.creative) {
            const equip = player.getComponent?.("minecraft:equippable");
            const held = equip?.getEquipment?.(EquipmentSlot.Mainhand);
            if (held && held.typeId === CATALYST_ID) {
                if (held.amount > 1) {
                    held.amount -= 1;
                    equip.setEquipment(EquipmentSlot.Mainhand, held);
                } else {
                    equip.setEquipment(EquipmentSlot.Mainhand, undefined);
                }
            }
        }
    } catch {}

    helpers.onBossSummoned?.(boss, player);
    return true;
}

export function handleScriptEvent(ev, helpers = {}) {
    const id = String(ev?.id ?? "");
    const msg = String(ev?.message ?? "").trim();
    if (!id.startsWith("infected:")) return false;

    const bosses = getAllLoadedBosses();
    if (id === "infected:scale") {
        const parts = msg.split(/\s+/).filter(Boolean);
        const hpMult = Math.max(0.25, Math.min(10.0, Number(parts[0] ?? 1.0) || 1.0));
        const dmgMult = Math.max(0.25, Math.min(10.0, Number(parts[1] ?? hpMult) || 1.0));
        arenaState.hpMultiplier = hpMult;
        arenaState.damageMultiplier = dmgMult;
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
        arenaState.griefingEnabled = enable;
        for (const b of bosses) {
            try {
                b.triggerEvent(enable ? "infected:enable_griefing" : "infected:disable_griefing");
            } catch {}
        }
        notifyAllPlayers(`§d[Infected Arena] §fFoliage breaking: ${enable ? "§aON" : "§cOFF"}`);
        return true;
    }

    if (id === "infected:hud") {
        const lower = msg.toLowerCase();
        const enable = lower === "on" || lower === "true" || lower === "1" || (lower === "" && !arenaState.hudEnabled);
        arenaState.hudEnabled = enable;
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
                if (item.typeId === CATALYST_ID) {
                    handleCatalystUse(player, helpers);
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
