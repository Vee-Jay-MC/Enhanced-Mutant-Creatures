import { combat } from "./battle_sense.js";
import { flow } from "./fight_flow.js";
import { world, system, EntityDamageCause, GameMode, EquipmentSlot } from "@minecraft/server";

import { loadedBosses, blockAt, terrainRay, supportsFeet, setEffectPreset, strikePose, cheers, warnOnce } from "./runtime.js";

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
            if (!teams.has(b.id) && !duelPartners.has(b.id) && b.getProperty("infected:mirror")) b.setProperty("infected:mirror",false);
            if (!natural(b) || b.getProperty("infected:dying")) continue;
            const lock=!!b.nameTag || duelPartners.has(b.id) || teams.has(b.id) || (b.getDynamicProperty(graceKey) ?? 0)>now;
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
const duelPartners = combat.pairs;    // entityId -> partnerEntityId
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
    const old=activeDuels.get(pairKey(entityId,partnerId));
    if (old) for (const e of [old.a,old.b]) {
        combat.reset(e.id);
        flow.forget(e.id);
        clearColors(e);
        if (e.isValid() && combat.own(e)) e.setProperty?.("infected:mirror",false);
    }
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

const nudges=new Map();
export function isNudge(victim,attacker) {
    const n=nudges.get(victim.id);
    return n?.tick===system.currentTick && n.by===attacker?.id;
}
function nudge(victim, attacker) {
    if (combat.own(victim) && combat.own(attacker)) return;
    try {
        const health = victim.getComponent?.("minecraft:health");
        const before = Number(health?.currentValue ?? 0);
        if (health && before <= 2) return; // Don't accidentally kill a 1-HP mob during aggro nudge
        nudges.set(victim.id,{by:attacker.id,tick:system.currentTick});
        victim.applyDamage(1, {
            cause: EntityDamageCause.entityAttack,
            damagingEntity: attacker,
        });
        if (health && before > 0) {
            const maxHp = Number(health.effectiveMax ?? before);
            health.setCurrentValue(Math.min(maxHp, before));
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

    if (!combat.external(entityA)) nudge(entityA, entityB);
    if (!combat.external(entityB)) nudge(entityB, entityA);
    return true;
}

// Launches and long chases can carry two fighters out of each other's sight for good. Bring one of ours back into the ring.
const APART=64, regrouped=new Map(); // fighter id -> tick
function regroup(e, foe) {
    if (!combat.own(e) || !e.isValid() || !foe?.isValid() || held.has(e.id) || e.dimension.id!==foe.dimension.id || [e,foe].some(o=>o.getProperty?.("infected:dying"))) return false;
    if (e.isOnGround===false || flow.locked(e)) return false;
    const p=e.location, q=foe.location, dim=e.dimension, now=system.currentTick, gap=Math.hypot(p.x-q.x,p.z-q.z);
    if (gap<=APART || now-(regrouped.get(e.id) ?? -1e4)<60) return false;
    regrouped.set(e.id,now);
    const heading=Math.atan2(p.z-q.z,p.x-q.x);
    for (const turn of [0,.6,-.6,1.2,-1.2,2.2,-2.2,3.1]) for (const up of [0,1,-1,2,-2]) {
        const spot={x:q.x+Math.cos(heading+turn)*16,y:Math.floor(q.y)+up,z:q.z+Math.sin(heading+turn)*16};
        try {
            if (!supportsFeet(blockAt(dim,{...spot,y:spot.y-1})) || !e.tryTeleport(spot,{checkForBlocks:true})) continue;
            dim.spawnParticle(e.typeId===GOLEM?"infected:golem_steam_burst":"infected:teleport_afterimage",p);
            dim.playSound(e.typeId===GOLEM?"infected.mutant.golem_steam":"mob.endermen.portal",spot,{volume:1.6,pitch:.7});
            return true;
        } catch {} // unloaded ground: try the next spot
    }
    return false;
}

// One world-wide roster. Selection belongs to each referee, not to the wand item.
const brushes=new Map(), colors=["red","blue","green","gold"];
const {teams,match}=combat;
const lanes=Array.from({length:16},(_,i)=>"im_duel_"+i);
const badges=[...colors,"bench","duel"].map(name=>"im_"+name).concat(lanes); // the Zombie's own targeting reads these tags
const TEAM_HELP="Team options: red, blue, green, gold, remove, duel, start, gauntlet, tournament, stats, clear";
let restore=null; // set by registerBattleToolEvents
function clearColors(e) {
    if (!e?.isValid()) return;
    for (const tag of badges) if (e.hasTag?.(tag)) e.removeTag(tag);
    if (combat.own(e) && !duelPartners.has(e.id)) e.setProperty?.("infected:mirror",false);
}
const tally=()=>({damage:0,taken:0,kills:0,peak:0,hits:0,moves:new Map()});
function removeMember(e) {
    clearColors(e);
    combat.reset(e.id);
    teams.delete(e.id);
}
// Waiting fighters neither attack nor can be attacked by our bosses.
function bench(row) {
    row.bench=true;
    clearColors(row.entity);
    if (row.entity.isValid()) row.entity.addTag("im_bench");
}
function enter(row) {
    const e=row.entity;
    clearColors(e);
    row.bench=false; row.last=null; row.lastSwing=-1e4;
    e.addTag("im_"+row.side);
    if (combat.own(e)) e.setProperty("infected:mirror",true);
}
function enroll(e,side) {
    if (match.running || !e?.isValid() || e.typeId==="minecraft:player" || !e.getComponent("minecraft:health")) return false;
    if (side==="remove") { removeMember(e); return true; }
    if (!colors.includes(side)) return false;
    clearDuelFor(e.id);
    removeMember(e);
    const row={entity:e,side,name:formatMobName(e),out:false,...tally()};
    teams.set(e.id,row);
    bench(row);
    return true;
}
function scoreboard() {
    const lines=[...teams.values()].sort((a,b)=>b.damage-a.damage).map(r=>{
        const best=[...r.moves].sort((a,b)=>b[1]-a[1])[0];
        const stats=combat.result(r.entity);
        return `[${r.side}] ${r.name}${r.out?" (out)":""} | ${r.kills} KO | ${Math.round(r.damage)} dealt / ${Math.round(r.taken)} taken | ${r.hits} hits | peak ${Math.round(r.peak)} | ${stats.dodges} dodges / ${stats.counters} counters${best?" | "+best[0]:""}`;
    });
    return [match.running?`${((system.currentTick-match.started)/20).toFixed(1)}s | ${match.clashes} clashes`:"Team roster",...lines].join("\n");
}
// Survivors stay on the roster and stand down, so teammates do not turn on each other after a win.
function endTeams(reason,winners=[]) {
    notifyAllPlayers(reason+"\n"+scoreboard());
    Object.assign(match,{running:false,mode:null,queue:[],bout:null});
    match.focus.clear();
    for (const row of [...teams.values()]) {
        if (row.out || !row.entity.isValid()) removeMember(row.entity);
        else bench(row);
    }
    for (const {entity:e} of winners) try { celebrate(e); } catch (error) { warnOnce("Victory",error); }
}
function clearTeams() {
    for (const {entity} of [...teams.values()]) removeMember(entity);
    Object.assign(match,{running:false,mode:null,queue:[],bout:null});
    match.focus.clear();
    brushes.clear();
}
// Bracket order: winners rest, then wait behind everyone who has not fought yet.
function nextBout() {
    match.queue=match.queue.filter(r=>!r.out);
    if (match.queue.length<2) return endTeams(match.queue.length?match.queue[0].name+" wins the tournament!":"Draw",match.queue);
    match.bout=match.queue.splice(0,2);
    match.bout.forEach((row,i)=>{ row.side=colors[i]; enter(row); });
    notifyAllPlayers(match.bout.map(r=>r.name).join(" vs "));
}
function tickBracket() {
    if (!match.bout) { if (system.currentTick>=match.next) nextBout(); return; }
    if (!match.bout.some(r=>r.out)) return;
    for (const row of match.bout) if (!row.out) {
        bench(row);
        match.queue.push(row);
        if (match.queue.length>1) try { restore?.(row.entity); } catch (error) { warnOnce("Tournament",error); }
    }
    match.bout=null;
    match.next=system.currentTick+120;
}
function teamCommand(source,msg) {
    const reply=text=>source?.typeId==="minecraft:player"?source.sendMessage(text):notifyAllPlayers(text);
    if (msg==="stats") { reply(scoreboard()); return true; }
    if (msg==="clear") { clearTeams(); reply("Team battle cleared"); return true; }
    if (msg==="duel" && source) { brushes.delete(source.id); reply("Duel Wand restored"); return true; }
    if (match.running) { reply("Finish the current battle or use team clear."); return false; }
    if (["start","gauntlet","tournament"].includes(msg)) {
        const list=[...teams.values()], bracket=msg==="tournament", sides=new Set(list.map(r=>r.side));
        if ((bracket?list.length:sides.size)<2 || list.some(r=>!r.entity.isValid() || r.entity.dimension.id!==list[0].entity.dimension.id)) {
            reply(bracket?"Select two or more fighters in the same dimension.":"Select two or more sides in the same dimension."); return false;
        }
        Object.assign(match,{running:true,mode:msg,started:system.currentTick,clashes:0,dimension:list[0].entity.dimension.id,queue:[],bout:null,next:0});
        for (const row of list) { Object.assign(row,tally()); combat.reset(row.entity.id); }
        brushes.clear();
        if (bracket) {
            for (let i=list.length-1;i>0;i--) { const k=Math.floor(Math.random()*(i+1)); [list[i],list[k]]=[list[k],list[i]]; }
            match.queue=list;
            nextBout();
            return true;
        }
        for (const side of sides) for (const row of list.filter(r=>r.side===side).slice(0,msg==="gauntlet"?1:undefined)) enter(row);
        notifyAllPlayers("Team battle started with "+list.length+" fighters.");
        return true;
    }
    if (!source || ![...colors,"remove"].includes(msg)) { reply(TEAM_HELP); return false; }
    if (source.typeId!=="minecraft:player") return enroll(source,msg);
    pendingFighter.delete(source.id);
    brushes.set(source.id,msg);
    reply("Duel Wand selection: "+msg);
    return true;
}
function maintainTeams() {
    if (!teams.size) return;
    const now=system.currentTick;
    for (const r of [...teams.values()]) {
        if (r.out) continue;
        const e=r.entity;
        if (!e.isValid() || match.running && e.dimension.id!==match.dimension) {
            if (match.running) return endTeams("Battle stopped: fighter unloaded or changed dimension.");
            removeMember(e);
        } else if (combat.own(e)) {
            if (e.getProperty("infected:feigning")) continue; // it only looks dead
            if (e.getProperty("infected:dying")) eliminate(e);
            else if (match.running && !r.bench) regroup(e,combat.rival(e,1e4));
        }
        else if (match.running && !r.bench && !combat.external(e) && now-r.lastSwing>=80 && now-(r.nudgeAt??-1e4)>=80) {
            const foe=combat.rival(e); // vanilla mobs only fight back once something hurts them
            if (foe) { r.nudgeAt=now; nudge(e,foe); }
        }
    }
    if (!match.running) return;
    if (match.mode==="tournament") return tickBracket();
    const sides=new Set([...teams.values()].filter(r=>!r.out).map(r=>r.side));
    if (sides.size<=1) endTeams(sides.size?[...sides][0]+" wins!":"Draw",[...teams.values()].filter(r=>!r.out));
}
function eliminate(e) {
    creditLethal(e);
    const row=teams.get(e.id);
    if (!row || row.out) return;
    if (!match.running) return removeMember(e);
    row.out=true;
    const killer=teams.get(row.last);
    if (killer) killer.kills++; // whoever hurt it last: the fatal blow itself raises no hurt event
    const next=match.mode==="gauntlet" && [...teams.values()].find(r=>r.side===row.side && r.bench && !r.out && r.entity.isValid());
    if (next) { enter(next); notifyAllPlayers(`[${next.side}] ${next.name} enters`); }
}

const holdsWand = player => player?.typeId === "minecraft:player" &&
    player.getComponent?.("minecraft:equippable")?.getEquipment?.(EquipmentSlot.Mainhand)?.typeId === DUEL_WAND_ID;
// The wand only picks fighters. A swing cannot be cancelled in this API version, so its damage is given straight back.
function refundWandHit({hurtEntity:e,damage,damageSource:source}) {
    try {
        if (source?.cause!=="entityAttack" || source.damagingProjectile || !holdsWand(source.damagingEntity)) return false;
        const health=e.isValid() && e.getComponent("minecraft:health");
        if (health && health.currentValue>0 && damage>0) health.setCurrentValue(Math.min(health.effectiveMax,health.currentValue+damage));
        return true;
    } catch { return false; }
}
export function handleDuelWandHit(player, target) {
    if (!player || !target?.isValid() || !target.getComponent?.("minecraft:health") || target.typeId === "minecraft:player") return false;
    const tf = target.getComponent?.("minecraft:type_family");
    if (tf?.hasTypeFamily("inanimate")) return false;

    const pId = player.id;
    const side=brushes.get(pId);
    if (side) {
        const ok=enroll(target,side);
        player.sendMessage?.(ok?formatMobName(target)+" / "+side:"Team assignment unavailable.");
        return ok;
    }
    if (teams.has(target.id)) return false;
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
    if (fighterA.dimension.id!==fighterB.dimension.id) {
        player.sendMessage?.("Both fighters must be in the same dimension.");
        return false;
    }
    clearDuelFor(fighterA.id);
    clearDuelFor(fighterB.id);

    for (const e of [fighterA,fighterB]) {
        combat.reset(e.id);
        if (combat.own(e)) e.setProperty?.("infected:mirror",fighterA.typeId===fighterB.typeId);
    }
    // Opposite sides, so the Zombie's own targeting stays on its rival instead of the nearest animal or spectator.
    // Vanilla Zombie targeting also needs the pair boundary. Other bosses use combat.allowed.
    const lane=lanes.find(tag=>![...activeDuels.values()].some(d=>d.lane===tag && d.a.dimension.id===fighterA.dimension.id));
    for (const e of [fighterA,fighterB]) {
        e.addTag?.("im_duel");
        if (lane) e.addTag?.(lane);
    }
    fighterA.addTag?.("im_red");
    fighterB.addTag?.("im_blue");
    duelPartners.set(fighterA.id, fighterB.id);
    duelPartners.set(fighterB.id, fighterA.id);
    activeDuels.set(pairKey(fighterA.id, fighterB.id), {
        lane, a: fighterA,
        b: fighterB,
        nameA: prev.name,
        nameB: targetName,
        lastNudgeTick: system.currentTick, started:system.currentTick, clashes:0,
        scores:new Map([fighterA,fighterB].map(e=>[e.id,{damage:0,peak:0,hits:0,moves:new Map()}])),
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

let nextPrune=0;
export function maintainActiveDuels(tick) {
    maintainTeams();
    if (tick>=nextPrune) {
        nextPrune=tick+100;
        combat.prune();
        for (const [id,n] of nudges) if (n.tick<tick) nudges.delete(id);
        for (const [id,at] of regrouped) if (tick-at>200) regrouped.delete(id);
    }
    for (const [key, duel] of activeDuels) {
        const aValid = duel.a && (typeof duel.a.isValid !== "function" || duel.a.isValid());
        const bValid = duel.b && (typeof duel.b.isValid !== "function" || duel.b.isValid());
        if (!aValid || !bValid || duel.a.dimension?.id!==duel.b.dimension?.id) {
            clearDuelFor(duel.a.id);
            continue;
        }
        if (tick - duel.lastNudgeTick >= 80) {
            try {
                const aLoc = duel.a.location;
                const bLoc = duel.b.location;
                const dist = Math.hypot(aLoc.x - bLoc.x, aLoc.y - bLoc.y, aLoc.z - bLoc.z);
                if (dist > APART) regroup(duel.a, duel.b) || regroup(duel.b, duel.a);
                if (dist <= 64 && ![duel.a,duel.b].some(e=>e.getProperty?.("infected:dying"))) {
                    duel.lastNudgeTick = tick;
                    provokeMutualAggro(duel.a, duel.b);
                }
            } catch {}
        }
    }
}

const displays={
    [BOSS_ID]:["infected:crystal_nova_ring","mob.ravager.roar"],
    [ARCHER]:["infected:bolt_impact","infected.mutant.cackle"],
    [GOLEM]:["infected:golem_steam_burst","infected.mutant.golem_steam"],
    [ENDERMAN]:["infected:ender_warp","infected.mutant.ender_roar"],
};
function celebrate(winner,at,finisher) {
    const show=displays[winner.typeId];
    if (!show || !winner.isValid() || winner.getProperty("infected:dying")) return;
    const [particle,sound]=show,dim=winner.dimension;
    if (finisher && at) {
        dim.spawnParticle(particle,at);
        dim.playSound(sound,at,{volume:1.5,pitch:.7});
    }
    const pose=tries=>system.runTimeout(()=>{
        if (!winner.isValid() || duelPartners.has(winner.id) || winner.getProperty("infected:dying")) return;
        winner.dimension.spawnParticle(particle,winner.location);
        // Never playAnimation(): it would add the clip on top of the current pose. These clips bring their own sound.
        if (winner.typeId!==BOSS_ID) return cheers.get(winner.typeId)?.(winner);
        // The Zombie finishes a slam or throw first.
        if (["slamming","throwing","teleporting","vortexing","barraging","roaring"].some(k=>winner.getProperty("infected:"+k))) {
            if (tries) pose(tries-1);
            return;
        }
        strikePose(winner,"victory");
        winner.dimension.playSound(sound,winner.location,{volume:1.6,pitch:1});
    },12);
    pose(8);
}
const lethal=new Map();
function creditLethal(b) {
    const hit=lethal.get(b.id);
    lethal.delete(b.id);
    if (!hit || system.currentTick-hit.tick>3 || !b.getProperty?.("infected:dying") || b.getProperty("infected:feigning")) return;
    scoreHit(hit,hit.helpers,true);
}
function scoreHit(ev,helpers,fatal=false) {
    const b=ev.hurtEntity, source=ev.damageSource, a=source?.damagingEntity;
    if (!a?.isValid() || !b?.isValid() || ev.damage<=0) return;
    const duel=activeDuels.size ? activeDuels.get(pairKey(a.id,b.id)) : null;
    if (isNudge(b,a)) return;
    if (!fatal) lethal.delete(b.id);
    const clash=!fatal && combat.contact(a,b,ev.damage,source);
    if (clash) flow.clash(a,b);
    if (match.running && teams.has(a.id) && teams.has(b.id) && combat.allowed(a,b)) {
        const row=teams.get(a.id), victim=teams.get(b.id);
        row.damage+=ev.damage; row.hits++; row.lastSwing=system.currentTick; row.peak=Math.max(row.peak,ev.damage);
        victim.taken+=ev.damage; victim.last=a.id;
        match.focus.set(victim.side,{id:a.id,until:system.currentTick+60});
        const move=helpers.moveLabel?.(a) ?? source.cause ?? "hit";
        row.moves.set(move,(row.moves.get(move)??0)+1);
        if (clash) match.clashes++;
    }
    if (!duel) return;
    if (clash) duel.clashes++;
    const score=duel.scores.get(a.id);
    score.damage+=ev.damage; score.hits++;
    score.peak=Math.max(score.peak,ev.damage);
    const move=helpers.moveLabel?.(a) ?? source.cause ?? "hit";
    score.moves.set(move,(score.moves.get(move)??0)+1);
    duel.lastHit={id:a.id,tick:system.currentTick,move};
}
export function handleDuelDeath(deadEntity) {
    if (!deadEntity) return;
    eliminate(deadEntity);
    const partnerId = duelPartners.get(deadEntity.id);
    if (!partnerId) return;
    const key = pairKey(deadEntity.id, partnerId);
    const duel = activeDuels.get(key);
    const results=new Map();
    if (duel) for (const e of [duel.a,duel.b]) results.set(e.id,combat.result(e));
    clearDuelFor(deadEntity.id);
    if (!duel) return;
    const loserName = deadEntity.id === duel.a?.id ? duel.nameA : duel.nameB;
    const winnerName = deadEntity.id === duel.a?.id ? duel.nameB : duel.nameA;
    const winner=duel.a.id===partnerId?duel.a:duel.b;
    if (!winner.isValid()) return;
    const hp=winner.getComponent("minecraft:health")?.currentValue;
    const summary=(e,name)=>{
        const r=duel.scores.get(e.id);
        const tracked=results.get(e.id);
        const top=[...r.moves].sort((a,b)=>b[1]-a[1])[0];
        return name+" "+Math.round(r.damage)+" damage, "+r.hits+" hits, peak "+Math.round(r.peak)+(top?" / "+top[0]:"")+
            (combat.own(e)?" / "+tracked.dodges+" dodges, "+tracked.counters+" counters":"");
    };
    const final=results.get(partnerId).finishing && duel.lastHit?.id===partnerId && system.currentTick-duel.lastHit.tick<=20 && combat.finisher(winner);
    notifyAllPlayers(`[Mob Battle] ${winnerName} defeated ${loserName} / ${Math.round(hp??0)} HP / ${((system.currentTick-duel.started)/20).toFixed(1)}s / ${duel.clashes} clashes`+
        (final?" / "+final:"")+"\n"+summary(duel.a,duel.nameA)+"\n"+summary(duel.b,duel.nameB));
    try { celebrate(winner,deadEntity.location,final); } catch (error) { warnOnce("Victory",error); }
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

    if (id === "infected:duel") {
        if (msg==="clear") {
            for (const duel of [...activeDuels.values()]) clearDuelFor(duel.a.id);
            pendingFighter.clear();
            notifyAllPlayers("Duels cleared.");
        } else if (msg==="stats") {
            const lines=[...activeDuels.values()].map(d=>d.nameA+" vs "+d.nameB+" / "+d.clashes+" clashes / "+[...d.scores.values()].map(r=>Math.round(r.damage)).join(" vs ")+" damage");
            const message=lines.join("\n") || "No active duels.";
            if (ev.sourceEntity?.sendMessage) ev.sourceEntity.sendMessage(message); else console.warn(message);
        } else return false;
        return true;
    }
    if (id === "infected:team") return teamCommand(ev.sourceEntity,msg.toLowerCase());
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
            combat.reset(b.id);
            try {
                if (b.getProperty("infected:dying")) continue;
                helpers.resetCombat?.(b);
                if (b.typeId===BOSS_ID) helpers.resetBossState?.(b);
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
                if (!b || b.dimension?.id !== player.dimension?.id || teams.get(b.id)?.bench) continue;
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

            const rage=helpers.rageLabel?.(nearest.id);
            const parts=golem ? helpers.damagedParts?.(nearest.id) : null;
            let rivalText = parts?.length ? " | Damaged "+parts.length+": "+parts.join(", ") : "";
            if (rage) rivalText+=" | "+rage;
            const state=flow.peek().fighters.get(nearest.id);
            if (flow.locked(nearest)) rivalText+=" | LOCKED!";
            else if (state?.winded>system.currentTick) rivalText+=" | WINDED";
            else if (state?.wind==="roared") rivalText+=" | 2ND WIND";
            const row=teams.get(nearest.id);
            const partnerId = getDuelPartner(nearest.id) ?? (row && match.running ? combat.rival(nearest,64)?.id : null);
            if (row && match.running) {
                const bench=[...teams.values()].filter(r=>r.bench && !r.out).length;
                const color={red:"\u00a7c",blue:"\u00a79",green:"\u00a7a",gold:"\u00a76"}[row.side] ?? "";
                rivalText+=" | "+color+row.side+" \u00a7r"+match.mode+" | "+bench+" waiting | "+match.clashes+" clashes";
            } else if (partnerId) {
                const duel=activeDuels.get(pairKey(nearest.id,partnerId));
                if (duel) rivalText+=" | "+duel.clashes+" clashes";
            }
            if (partnerId) {
                try {
                    const rival = world.getEntity?.(partnerId);
                    if (rival && (!rival.isValid || rival.isValid())) {
                        const rh = rival.getComponent?.("minecraft:health");
                        const rCur = Math.max(0, Math.round(rh?.currentValue ?? 0));
                        const rMax = Math.max(1, Math.round(rh?.effectiveMax ?? rCur));
                        rivalText += ` §8| §bvs ${formatMobName(rival)} §c${rCur}/${rMax}`;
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
    combat.pendingKill=(a,b,damage,source)=>{
        const hit={tick:system.currentTick,hurtEntity:b,damage,damageSource:source,helpers};
        lethal.set(b.id,hit);
        system.runTimeout(()=>{ if (lethal.get(b.id)===hit) lethal.delete(b.id); },4);
    };
    combat.bonusDamage=(a,b,amount)=>{
        if (!a || amount<=0) return;
        const score=activeDuels.get(pairKey(a.id,b.id))?.scores.get(a.id);
        if (score) score.damage+=amount;
        if (match.running && teams.has(a.id) && teams.has(b.id) && combat.allowed(a,b)) {
            teams.get(a.id).damage+=amount;
            teams.get(b.id).taken+=amount;
        }
    };
    restore=e=>{
        if (!e.isValid()) return;
        if (!combat.own(e)) { const h=e.getComponent("minecraft:health"); h.setCurrentValue(h.effectiveMax); return; }
        combat.reset(e.id);
        helpers.resetCombat?.(e);
        if (e.typeId===BOSS_ID) helpers.resetBossState?.(e);
        e.triggerEvent("infected:reset_boss");
        applyBossScaling(e);
    };
    system.run(()=>{
        restoreSettings();
        for (const name of ["overworld","nether","the_end"]) for (const tag of badges)
            for (const e of world.getDimension(name).getEntities({tags:[tag]})) if (!teams.has(e.id) && !duelPartners.has(e.id)) clearColors(e);
        maintainBosses();
    });
    system.runInterval(maintainBosses,20);
    world.afterEvents.gameRuleChange.subscribe(()=>{ for (const b of loadedBosses(BOSS_ID)) syncTerrain(b); });
    world.afterEvents.entityLoad.subscribe(({entity})=>{
        if (entity.isValid() && !teams.has(entity.id) && !duelPartners.has(entity.id) && entity.getTags?.().some(tag=>badges.includes(tag))) clearColors(entity);
        if (entity.isValid() && combat.own(entity) && !teams.has(entity.id) && !duelPartners.has(entity.id) && entity.getProperty("infected:mirror"))
            entity.setProperty("infected:mirror",false);
    });
    world.afterEvents.entitySpawn.subscribe(({entity})=>{
        if (entity.isValid() && BASE_HP[entity.typeId]) system.run(()=>checkNewBoss(entity));
    });
    world.afterEvents.entityHurt.subscribe(ev=>{
        const {hurtEntity,damageSource}=ev;
        if (refundWandHit(ev)) return;
        scoreHit(ev,helpers);
        protectCombat(hurtEntity);
        protectCombat(damageSource.damagingEntity);
    });
    world.afterEvents.playerLeave.subscribe(({playerId})=>{
        brushes.delete(playerId);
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
                if (holdsWand(attacker)) {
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
                    if (brushes.has(player.id)) { player.sendMessage?.("Cleared "+brushes.get(player.id)+" Team Brush. Duel Wand restored."); brushes.delete(player.id); }
                    else if (pendingFighter.delete(player.id)) {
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
