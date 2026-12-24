import { readRival } from "./rival_tells.js";
import { combat } from "./battle_sense.js";
import { cameraShake, loadedBosses, blockAt, terrainRay, warnOnce, decorativeFx, cheers, CHEER_WAIT } from "./runtime.js";
import { world, system, GameMode, EntityDamageCause } from "@minecraft/server";
import { arenaState, applyBossScaling, getDuelPartner, handleDuelDeath } from "./battle_tools.js";
import { scoreTarget } from "./boss_brain.js";
import { ticks, UPPER, upperTicks } from "./archer_clips.js";
import { flow } from "./fight_flow.js";

const ARCHER = "infected:mutant_skeleton_archer";
const ARROW = "infected:mutant_skeleton_arrow", MARROW_RING = "infected:marrow_ring";
const HARPOON = "infected:mutant_skeleton_harpoon";
const CHAIN = "infected:mutant_skeleton_chain";
const TNT = "infected:mutant_charge";
// Harpoon Bomb: after the slam, inert charges pop out around the pinned rival and
// the Skeleton leaps clear. Each charge is detonated as a true TNT explosion (power 4)
// using an inert, self-expiring charge.
// Charges keep burning if the Skeleton dies.
export const BOMB = { charges:2, ragedCharges:3, spread:1.3, hop:8, fuse:50, gap:3, hold:50, power:4 };
// Real explosion; the Skeleton's damage_sensor ignores blasts it sourced itself.
function tntBlast(owner,dim,at,power) {
    if (combat.teams.has(owner.id) || combat.pairs.has(owner.id)) return explode(owner,dim,at,{radius:power+2,core:power*11,edge:5,push:2,lift:.38});
    const opts={breaksBlocks:arenaState.griefingEnabled,causesFire:false,allowUnderwater:true};
    try { if (owner.isValid()) opts.source=owner; } catch {}
    dim.createExplosion(at,power,opts);
}
const charges = new Set();
// Harpoon Chain: hook a rival (flyers especially), reel it in, then slam it down.
// Zip branch: harpoon a far wall when cornered and get pulled out.
// Points are Entity Maker's Root-relative (right, up, forward) in model units.
export const HARPOON_CFG = { release:13, speed:3.0, gravity:.02, range:28, hookPower:10, slamPower:22,
    reelMax:60, reelStop:6, pull:.85, slamTick:11, liftTick:6, zipFrom:2, zipUntil:15, zipSpeed:1.15,
    cooldown:240, ragedCooldown:180, zipCooldown:280, minZip:8, maxZip:22, eyelet:30/16, link:.5, maxLinks:64,
    spawn:[4.19,34.41,47.86], rail:[4.19,34.41,39.3], slam:[17.65,11.08,47.17], zip:[13.57,44.86,56.87],
    // Rail exit per clip tick, from scripts/rail_table.py. `shot` starts at the release tick.
    shot:[[4.19,34.41,39.3],[11.92,61.7,8.08],[12.14,55.74,21.27],[8.99,43.64,33.82],[4.29,31.6,39.84],[3.47,30.14,40.32],[3.31,30.89,40.26],[3.3,33.61,39.74]],
    reel:[[3.3,33.61,39.74],[6.8,37.04,36.9],[10.6,42.35,30.21],[11.54,46.24,21.7],[9.95,48.01,15.23],[8.24,48.54,12.82],[8.21,48.33,15.62],[8.79,46.68,22.24],[8.03,42.65,30.6],[5.27,37.12,37.08]],
    yank:[[3.3,33.61,39.74],[7.29,39.95,31.96],[8.92,45.54,16.38],[10.23,66.79,7.77],[9.08,77.73,-4.98],[8.89,78.43,-6.59],[9.07,77.14,-3.72],[8.57,77.29,-5.79],[7.83,77.48,-9.01],[8.98,76.92,-1.64],[13.5,64.5,26.81],[17.65,11.08,47.17]] };
const EMBED_TICKS = 100;
// Bolt Storm: windup 18 ticks, then a 6-tick loop that releases at ticks 0 and 3.
export const STORM = { cycles:12, ragedCycles:18, power:7, embed:40, speed:3.4,
    cooldown:420, ragedCooldown:300, minRange:8, maxRange:30, sweep:9, walk:1.6, spread:.9 };
const states = new Map(), bolts = new Map(), stormHits = new Map(), pinned = new Map(), pinReady = new Map();
// TNT arrows: direct hits detonate, block hits stick and blow after a short fuse. Never breaks blocks.
export const BLAST = { radius:3.6, core:24, edge:8, push:1.05, fuse:20, cooldown:180, ragedCooldown:130 };
// Pinning: arrows landing at a target's feet root it briefly (per-target cooldown).
export const PIN = { radius:1.6, ticks:24, cooldown:70 };
// Charged shot pierces a line of mobs; heavy targets take extra.
export const PIERCE = { targets:4, heavyHp:150, heavyBonus:1.35 };
// Death Ring: a rain volley lands as a cage of arrows around the target. Caged
// mobs are shoved back from the edge, then the ring chain-detonates and the core blows.
// Blasts are real TNT-strength explosions: power 2 per ring arrow, power 4 for the core.
export const RING = { arrows:15, radius:4.5, perRelease:3, settle:110, armDelay:40, fuseWarn:20, chainGap:2,
    edgePower:2, corePower:4,
    capture:1.5, shove:.55, cooldown:520, ragedCooldown:360, minRange:8, maxRange:28 };
const rings = new Set();
// Anti-air: fast, flat shots at targets hovering above the ground.
export const ANTI_AIR = { height:3.5, speed:5.2, maxLead:30 };
// Marrow Marks: every bolt that hits leaves a mark. Our own bosses carry them as bolts stuck in their model
// (infected:marrow, art by scripts/marrow_bolts.py), other mobs as bone shards circling them. Once a rival carries
// enough of them the Skeleton snaps its fingers and rips them out or slams them home. gap/stream: ticks between two marks from single shots / from a stream of bolts.
export const MARROW = { stacks:8, gap:8, stream:16, fade:140, ripe:320, rest:200, snap:9, near:5, range:44,
    damage:14, share:.01, cap:32, lift:.32, fly:9, slam:4 };
// Scatter: a solid close hit, even one that catches it staggered or mid-volley, only knocks it into a heap of bones. The heap rolls past its attacker, it puts itself back
// together there and shoots it in the back.
export const SCATTER = { hit:12, reach:12, from:4, past:4.8, spared:.5, power:18, cooldown:300 };
const poses = Object.keys(ticks);
// Standing reloads use the snappier reload_fast (handoff tick 10, seated tick 15).
const RELOAD = "reload_fast";
// Moving fire: an upper-body layer (infected:upper) over masked gait loops.
// Rail exits are Entity Maker's Root-relative (right, up, forward) model units.
export const MOVE_FIRE = { shoot:[11.01,42.889,44.457], rapid:[13.055,36.519,38.185], quick:[9.283,36.744,43.33],
    runDrop:1.8, walkDrop:1.3, shootRelease:2, rapidReleases:[3,8,13], handoff:10, seat:15,
    power:29, rapidPower:16, rapidChance:.4, ragedRapidChance:.6 };
const releases = { shoot_quick:[5], shoot:[2], charged_shot:[39], multi_shot:[11,17,23], arrow_rain:[23,30,36,43,50] };
const melee = { melee_punch:[6,19,.55], crossbow_bash:[9,24,.95], kick:[7,16,1.6] };
const movement = ["walk_backward","strafe_left","strafe_right","run","walk"];
// Kiting: wall-aware leaps, threat dodges and the kick -> leap -> shot combo.
// Leaps are driven for leapUntil-leapFrom ticks at leapSpeed (~11 blocks) and stop at walls.
// Anything inside closeRange makes it disengage with a leap and a shot on landing.
export const KITE = { leapReach:12, clearMin:3, backClear:3, leapSpeed:1.0, leapFrom:5, leapUntil:16, leapLift:.5,
    closeRange:7, closeCooldown:24,
    // Sprint escape: turn tail and run flat out, then wheel round for a snap shot.
    fleeChance:.5, fleeSpeed:.36, fleeTicks:[22,32], fleeClear:6, fleeUntil:18, leapAngle:45,
    // Tempo: keep drifting while aiming/reloading.
    drift:.075, stepTicks:8, ragedStepTicks:5, dodgeCooldown:60, ragedDodgeCooldown:44,
    rushSpeed:.45, rushRange:12, threatRange:14 };
// Pests: in a free-for-all, whatever bites it from close by while its rival is farther off (summoned Endermen,
// a third boss) gets dealt with first. It goes back to the rival once the pest is dead or left behind.
// Small ones (max health under `small`) get quick shots and melee, not the signature moves.
export const PEST = { memory:60, reach:6, margin:3, drop:20, small:60, sweep:4 };
const ZOMBIE = "infected:mutant_zombie";
const ZOMBIE_THREATS = ["infected:slamming","infected:roaring","infected:vortexing","infected:teleporting"];
const DRIFTING = new Set(["aim","aim_hold","combat_idle","land"]);
const DODGEABLE = new Set(["walk_backward","strafe_left","strafe_right","run","walk","combat_idle","aim","aim_hold",RELOAD,"idle_bone_crack"]);
const SWAT = new Set([...DODGEABLE,"aggro","land","shoot_quick","shoot","charged_shot","multi_shot","bolt_storm_loop"]); // see pests()
// Personality: it cackles at its own handiwork and taunts rivals it is out-ranging.
const VOICE = {cackle:{ticks:25,pitch:1},chuckle:{ticks:12,pitch:1.05},gap:70,
    tauntChance:.14,tauntRange:16,tauntMax:24,tauntCooldown:500,ragedTauntCooldown:360};
const choose = list => list[Math.floor(Math.random()*list.length)];
const length = v => Math.hypot(v.x,v.y,v.z);
const diff = (a,b) => ({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
const scale = (v,k) => ({x:v.x*k,y:v.y*k,z:v.z*k});
const add = (a,b) => ({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
const yaw = v => -Math.atan2(v.x,v.z)*180/Math.PI;
export function archers() { return Array.from(states.values(), s=>s.boss); }
export function archerLabel(id) {
    const s=states.get(id), a=s?.action ?? "idle";
    if (s?.deadeye) return a==="deadeye_point"?"point-blank execution":"deadeye execution";
    if (s?.up) return ({aim_upper:"moving aim",shoot_upper:"moving shot",rapid_shot_upper:"rapid fire",reload_upper:"moving reload"})[s.up.clip];
    if (a.startsWith("scatter") || s?.ambush) return "scatter";
    if (a==="marrow_snap") return "marrow snap";
    if (a==="idle_bone_crack" && s?.target) return "taunt";
    if (a===RELOAD) return "reload";
    if (a==="shoot_quick") return "quick shot";
    if (s?.ammo==="ring" && a==="arrow_rain") return "death ring";
    if (a.startsWith("harpoon")) return s.harpoon?.mode==="zip" || a==="harpoon_zip" ? "harpoon zip" : "harpoon bomb";
    if (s?.ammo==="tnt" && ["aim","aim_hold","shoot","multi_shot"].includes(a)) return a==="multi_shot"?"tnt volley":"tnt shot";
    return a.startsWith("bolt_storm") ? "bolt storm" : a.replaceAll("_"," ");
}

const rotate = (v,deg) => {
    const r=deg*Math.PI/180, c=Math.cos(r), n=Math.sin(r);
    return {x:v.x*c-v.z*n,y:0,z:v.x*n+v.z*c};
};
function sound(e,name,pitch=1,volume=1) {
    try { e.dimension.playSound(name,e.location,{pitch:pitch*(.96+Math.random()*.08),volume}); } catch {}
}
// Laugh with jaw chatter. Rate-limited so it reads as character, not noise.
function laugh(s,kind="chuckle",chance=1,force=false) {
    const now=system.currentTick, v=VOICE[kind];
    if (!s?.boss?.isValid() || s.boss.getProperty("infected:dying")) return false;
    if (!force && (now<(s.laughAt??0) || Math.random()>=chance)) return false;
    s.laughAt=now+v.ticks+VOICE.gap;
    s.voiceUntil=now+v.ticks;
    s.boss.setProperty("infected:voice",1);
    sound(s.boss,"infected.mutant."+kind,v.pitch*(s.raged?.9:1),kind==="cackle"?1.6:1.2);
    return true;
}
const gloat = (owner,kind,chance) => laugh(states.get(owner?.id),kind,chance);
function fx(e,name) {
    try { if (decorativeFx(arenaState.effects,e.dimension,name,e.location)) e.dimension.spawnParticle(name.includes(":")?name:"infected:"+name,e.location); } catch {}
}
function fxAt(dim,name,p,warning=false) {
    try { if (warning || decorativeFx(arenaState.effects,dim,name,p)) dim.spawnParticle(name,p); } catch {}
}
function soundAt(dim,name,p,pitch=1,volume=1) {
    try { dim.playSound(name,p,{pitch:pitch*(.96+Math.random()*.08),volume}); } catch {}
}
// Entities can remain discoverable outside the simulation area. Probe the
// actual location before doing AI or ray queries, without forcing chunk loads.
function chunkUnavailable(error) {
    return error?.name==="LocationInUnloadedChunkError" ||
        String(error).startsWith("LocationInUnloadedChunkError:");
}
function accessible(dim,p) {
    try {
        return blockAt(dim,p) !== undefined;
    } catch (error) {
        if (chunkUnavailable(error)) return false;
        throw error;
    }
}
function hostile(e,owner) {
    if (!e?.isValid() || e.id===owner.id || !combat.allowed(owner,e) || (e.typeId===ARCHER && !combat.mirror(owner,e)) || e.typeId===ARROW ||
        e.typeId===HARPOON || e.typeId===CHAIN || e.typeId===TNT ||
        e.typeId==="infected:crystal_projectile" || e.getProperty("infected:dying")) return false;
    if (e.typeId==="minecraft:player" && [GameMode.creative,GameMode.spectator].includes(e.getGameMode())) return false;
    return !e.getComponent("minecraft:type_family")?.hasTypeFamily("inanimate") &&
        e.getComponent("minecraft:health")?.currentValue>0;
}
function acquire(b) {
    const duel = getDuelPartner(b.id);
    if (combat.teams.has(b.id)) {
        const foe=combat.rival(b);
        return foe && accessible(b.dimension,foe.location)?foe:null;
    }
    const partner=duel && world.getEntity?.(duel);
    if (partner && hostile(partner,b) && partner.dimension.id===b.dimension.id && hdist(partner.location,b.location)<96 && accessible(b.dimension,partner.location)) return partner;
    let best, low=Infinity;
    for (const e of b.dimension.getEntities({location:b.location,maxDistance:48,excludeFamilies:["inanimate"]})) {
        if (!hostile(e,b)) continue;
        const score = scoreTarget(b,e,duel);
        if (score<low && accessible(b.dimension,e.location)) { low=score; best=e; }
    }
    return best;
}
// Free distance along a horizontal direction, probed at knee and chest height.
function clearance(b,dir,reach) {
    let free=reach;
    for (const h of [1.2,2.6]) { // 1-block steps stay open: it can leap onto them
        const from=add(b.location,{x:0,y:h,z:0});
        const hit=terrainRay(b.dimension,from,dir,{maxDistance:reach,includePassableBlocks:false});
        if (hit) free=Math.min(free,length(diff(add(hit.block.location,hit.faceLocation),from)));
    }
    return free;
}
// Height change of the standable surface at p (+2..-4), or null over a pit or lava.
function groundAt(dim,p) {
    const x=Math.floor(p.x), z=Math.floor(p.z), y=Math.floor(p.y);
    for (let dy=2; dy>=-4; dy--) {
        const below=blockAt(dim,{x,y:y+dy-1,z}), at=blockAt(dim,{x,y:y+dy,z});
        if (!below || !at) return null;
        if (below.typeId?.includes("lava") || at.typeId?.includes("lava")) return null;
        if (below.isAir===false && below.isLiquid!==true && at.isAir!==false) return dy;
    }
    return null;
}
// Best leap direction away from the threat: open space first, a short climb
// onto high ground is a bonus, big drops and backing into walls are avoided.
function pickEscape(s,away,sideways=false,speed=KITE.leapSpeed) {
    const b=s.boss;
    let best, top=-Infinity;
    for (const angle of [0,25,-25,KITE.leapAngle,-KITE.leapAngle]) {
        const dir=rotate(away,angle), free=clearance(b,dir,KITE.leapReach);
        if (free<KITE.clearMin) continue;
        const land=add(b.location,scale(dir,Math.max(1,Math.min(free-.8,speed*(KITE.leapUntil-KITE.leapFrom)))));
        if (!accessible(b.dimension,land)) continue;
        const rise=groundAt(b.dimension,land);
        if (rise===null) continue;
        const turn=Math.abs(angle);
        const score=Math.min(free,8)*.8-turn/20+(rise>0?rise*1.6:rise<-2?-4:rise*.4)+Math.random()*.2;
        if (score>top) { top=score; best={dir,free,rise,speed}; }
    }
    return best;
}
function leap(s,escape) {
    s.leap=escape;
    start(s,"leap_backward");
}
// Open running lane away from the rival (sideways for dodges), with footing a few blocks out.
function pickRun(s,away,sideways=false) {
    const b=s.boss;
    let best, top=-Infinity;
    for (const angle of [0,30,-30,60,-60,90,-90,120,-120]) {
        const dir=rotate(away,angle), free=clearance(b,dir,10);
        if (free<KITE.fleeClear) continue;
        const rise=groundAt(b.dimension,add(b.location,scale(dir,4)));
        if (rise===null || rise<-1 || rise>1) continue;
        const turn=sideways?Math.abs(Math.abs(angle)-90):Math.abs(angle);
        const score=free*.5-turn/25+Math.random()*.4;
        if (score>top) { top=score; best=dir; }
    }
    return best;
}
function flee(s,dir) {
    if (s.up) setUpper(s,null);
    const [lo,hi]=KITE.fleeTicks;
    start(s,"run",lo+Math.floor(Math.random()*(hi-lo)));
    s.flee={dir};
    s.combo=true;
    sound(s.boss,"infected.mutant.effort",1.3,1.1);
}
// Close-range getaway: a long backflip or a flat-out sprint, picked at random.
function getaway(s,away) {
    const run=Math.random()<KITE.fleeChance && pickRun(s,away);
    if (run) { flee(s,run); return true; }
    const escape=pickEscape(s,away) ?? (!run && pickRun(s,away));
    if (!escape) return false;
    if (escape.dir) leap(s,escape); else flee(s,escape);
    return true;
}
function readThreat(s,d) {
    const e=s.target, prev=s.lastD;
    s.lastD=d;
    if (readRival(e)?.tell(0)?.name==="teleport_out") layMines(s);
    if (e.typeId===ZOMBIE) {
        const was=s.zombie ?? {};
        s.zombie={};
        let rising;
        for (const key of ZOMBIE_THREATS) {
            let on=false;
            try { on=!!e.getProperty(key); } catch {}
            s.zombie[key]=on;
            if (on && !was[key] && d<KITE.threatRange) rising ??= key;
        }
        if (rising) return rising;
    }
    if (prev!==undefined && d<KITE.rushRange && prev-d>=KITE.rushSpeed) return "rush";
}
function guardedPower(owner,target,power) {
    if (!flow.guarded(target,owner)) return power;
    fxAt(target.dimension,"infected:golem_sparks",target.getHeadLocation());
    soundAt(target.dimension,"random.anvil_land",target.location,1.6,1.2);
    return power*.15;
}
function damage(owner,target,power,arrow,cause=EntityDamageCause.entityAttack) {
    const live=owner.isValid();
    const amount=(arrow?guardedPower(owner,target,power):power)*arenaState.damageMultiplier*(live && owner.getProperty("infected:enraged")?1.25:1);
    // Bedrock infers projectile damage from damagingProjectile and rejects an explicit projectile cause.
    combat.strike(owner,target,amount,arrow
        ? {damagingEntity:owner,damagingProjectile:arrow}
        : live ? {damagingEntity:owner,cause} : {cause});
}
// The Mutant Iron Golem is too heavy to launch or haul: it only rocks.
function shove(e,x,z,lift) {
    if (combat.push(e,x,z,lift)) return;
    if (combat.hold(e,()=>shove(e,x,z,lift))) return; // hit-stop: it flies once the freeze is over
    combat.fling(e,x,z,Math.hypot(x,z)*5);
    try {
        if (e.typeId===HEAVY) return e.applyImpulse({x:x*.08,y:0,z:z*.08});
        if (e.typeId!=="minecraft:player") return e.applyImpulse({x,y:lift,z});
        try { e.applyKnockback({x,z},lift); }
        catch { const h=Math.hypot(x,z)||1; e.applyKnockback(x/h,z/h,h,lift); }
    } catch {}
}
function push(e,from,strength,lift) {
    const d=diff(e.location,from), h=Math.hypot(d.x,d.z)||1;
    shove(e,d.x/h*strength,d.z/h*strength,lift);
}
// Pooled so chained blasts are not swallowed by the hurt cooldown.
function explode(owner,dim,at,cfg={radius:BLAST.radius,core:BLAST.core,edge:BLAST.edge,push:BLAST.push,lift:.38},big=true) {
    fxAt(dim,big?"minecraft:huge_explosion_emitter":"minecraft:large_explosion",at);
    if (big) fxAt(dim,"minecraft:large_explosion",at);
    soundAt(dim,"random.explode",at,big?1.05:1.3,big?3:1.6);
    for (const e of dim.getEntities({location:at,maxDistance:cfg.radius})) {
        if (!hostile(e,owner)) continue;
        const k=1-Math.min(1,length(diff(e.location,at))/cfg.radius);
        try { stormDamage(owner,e,cfg.edge+(cfg.core-cfg.edge)*k,EntityDamageCause.entityExplosion,false); } catch {}
        push(e,at,cfg.push*(.45+.55*k),cfg.lift);
    }
}
const HEAVY="infected:mutant_iron_golem";
function hdist(a,b) { return Math.hypot(a.x-b.x,a.z-b.z); }
function ringVolley(s) {
    const {boss:b,target,ring}=s;
    if (!ring.center) {
        const vel=target.getVelocity?.() ?? {x:0,y:0,z:0};
        ring.center={x:target.location.x+vel.x*20,y:target.location.y,z:target.location.z+vel.z*20};
        ring.offset=Math.random()*Math.PI*2;
    }
    const p=add(b.location,{x:0,y:3.45,z:0});
    if (!accessible(b.dimension,p)) return;
    for (let k=0;k<RING.perRelease && ring.next<RING.arrows;k++) {
        const angle=ring.offset+ring.next++*Math.PI*2/RING.arrows;
        const point={x:ring.center.x+Math.cos(angle)*RING.radius,y:ring.center.y,z:ring.center.z+Math.sin(angle)*RING.radius};
        const bolt=combat.fired(b.dimension.spawnEntity(ARROW,p),b);
        const shot={created:system.currentTick,...trajectory(diff(point,p),true),bolt,owner:b,p,age:0,power:22,
            ring,angle,hitIds:new Set()};
        bolts.set(bolt.id,shot);
        ring.bolts.push(shot);
        orient(bolt,shot.v);
    }
    sound(b,"random.bow",1.05,1.8);
    sound(b,"crossbow.shoot",.8,1.2);
}
function endRing(ring) {
    ring.ended=true;
    rings.delete(ring);
}
function updateRings() {
    const now=system.currentTick;
    for (const ring of rings) {
        try {
            const {owner}=ring;
            if (!owner.isValid() || owner.getProperty("infected:dying")) { endRing(ring); continue; }
            const dim=owner.dimension;
            if (ring.formedAt===undefined) {
                const flying=ring.bolts.some(x=>bolts.has(x.bolt.id) && !x.remaining);
                if ((ring.next<RING.arrows || flying) && now-ring.castAt<RING.settle) continue;
                ring.order=ring.bolts.filter(x=>bolts.has(x.bolt.id) && x.remaining).sort((x,y)=>x.angle-y.angle);
                if (!ring.center || !ring.order.length) { endRing(ring); continue; }
                ring.formedAt=now;
                ring.caged=dim.getEntities({location:ring.center,maxDistance:RING.radius+RING.capture+4})
                    .filter(e=>hostile(e,owner) && hdist(e.location,ring.center)<=RING.radius+RING.capture &&
                        Math.abs(e.location.y-ring.center.y)<4);
                soundAt(dim,"crossbow.loading.end",ring.center,.6,2);
                fxAt(dim,"minecraft:knockback_roar_particle",ring.center);
            }
            const age=now-ring.formedAt, armed=age>=RING.armDelay-RING.fuseWarn;
            // Cage walls: caged mobs that reach the edge are shoved back and briefly rooted.
            for (const e of ring.caged) {
                if (!e.isValid() || e.dimension.id!==dim.id) continue;
                const r=hdist(e.location,ring.center);
                if (r<RING.radius-1 || r>RING.radius+RING.capture+1.5) continue;
                const k=RING.shove/(r||1);
                shove(e,(ring.center.x-e.location.x)*k,(ring.center.z-e.location.z)*k,.08);
                try { e.addEffect("slowness",8,{amplifier:4,showParticles:false}); } catch {}
                if (age%4===0) fxAt(dim,"minecraft:critical_hit_emitter",e.location);
            }
            if (age%4===0) for (const x of ring.order) {
                if (!x.detonated && x.bolt.isValid()) fxAt(dim,armed?"minecraft:basic_flame_particle":"infected:bolt_impact",x.bolt.location,true);
            }
            if (age===RING.armDelay-RING.fuseWarn) {
                soundAt(dim,"random.fuse",ring.center,.8,2.5);
                soundAt(dim,"infected.mutant.snarl",owner.location,1.25,1.4);
            }
            const i=(age-RING.armDelay)/RING.chainGap;
            if (Number.isInteger(i) && i>=0 && i<ring.order.length) {
                const x=ring.order[i];
                x.detonated=true;
                tntBlast(owner,dim,{...x.bolt.location},RING.edgePower);
            }
            if (age===RING.armDelay+ring.order.length*RING.chainGap+4) {
                tntBlast(owner,dim,ring.center,RING.corePower);
                fxAt(dim,"minecraft:knockback_roar_particle",ring.center);
                soundAt(dim,"random.explode",ring.center,.6,4);
                endRing(ring);
            }
        } catch (error) {
            if (!chunkUnavailable(error)) warnOnce("Death Ring",error);
            endRing(ring);
        }
    }
}
function pinNear(owner,dim,at) {
    const now=system.currentTick;
    for (const e of dim.getEntities({location:at,maxDistance:PIN.radius+1.6})) {
        if (!hostile(e,owner) || now<(pinReady.get(e.id)??0)) continue;
        if (Math.hypot(e.location.x-at.x,e.location.z-at.z)>PIN.radius || Math.abs(e.location.y-at.y)>1.6) continue;
        pinReady.set(e.id,now+PIN.cooldown);
        pinned.set(e.id,{e,until:now+PIN.ticks});
        try { e.addEffect("slowness",PIN.ticks,{amplifier:6,showParticles:false}); } catch {}
        fxAt(dim,"minecraft:critical_hit_emitter",e.location);
        soundAt(dim,"dig.gravel",e.location,.7,1.2);
        soundAt(dim,"random.bowhit",e.location,.55,1.1);
        gloat(owner,"chuckle",.5);
    }
}
// Hold pinned targets in place; impulses ignore knockback resistance.
function holdPinned() {
    for (const [id,pin] of pinned) {
        try {
            if (system.currentTick>=pin.until || !pin.e.isValid()) { pinned.delete(id); continue; }
            const v=pin.e.getVelocity();
            if (combat.mass(pin.e) && pin.e.typeId!=="minecraft:player") pin.e.applyImpulse({x:-v.x,y:0,z:-v.z});
        } catch { pinned.delete(id); }
    }
}
// Target hovering well above the shooter and off the ground.
function airborne(b,target) {
    return !!target && target.isOnGround===false && target.location.y-b.location.y>ANTI_AIR.height;
}

// Bedrock ignores a weaker hit for ~10 ticks after damage, which would drop
// most 3-tick storm bolts. Pool them per target and apply once per window.
const HURT_WINDOW = 10;
function stormDamage(owner,target,power,cause=EntityDamageCause.entityAttack,guardable=true) {
    // Decide guard at contact. Splash shares the hurt window but bypasses the arm.
    if (guardable) power=guardedPower(owner,target,power);
    const key=owner.id+"|"+target.id, pool=stormHits.get(key);
    if (pool) {
        pool.amount+=power;
        return;
    }
    damage(owner,target,power,false,cause);
    stormHits.set(key,{owner,target,cause,amount:0,due:system.currentTick+HURT_WINDOW});
}
function flushStormHits() {
    for (const [id,pool] of stormHits) {
        if (system.currentTick<pool.due) continue;
        try {
            if (pool.amount>0 && pool.target.isValid() && pool.owner.isValid()) {
                damage(pool.owner,pool.target,pool.amount,false,pool.cause);
                pool.amount=0;
                pool.due=system.currentTick+HURT_WINDOW;
                continue;
            }
        } catch {}
        stormHits.delete(id);
    }
}
// Discrete gravity: position advances before velocity changes each tick.
function trajectory(delta,rain,speed=2.65,gravity=rain?.12:.035) {
    const n = rain?32:Math.max(1,length(delta)/speed);
    const v = scale(delta,1/n);
    v.y += gravity*(n-1)/2;
    return {v,gravity};
}
function orient(e,v) {
    e.setProperty("infected:yaw",yaw(v));
    e.setProperty("infected:pitch",Math.atan2(-v.y,Math.hypot(v.x,v.z))*180/Math.PI);
}
// Clip the entire barrel against cover, including the gap between chest and rail.
function clearMuzzle(b,anchor) {
    const chest={x:b.location.x,y:anchor.y,z:b.location.z};
    const reach=diff(anchor,chest), span=length(reach);
    if (span<.001) return anchor;
    const wall=terrainRay(b.dimension,chest,scale(reach,1/span),{maxDistance:span,includePassableBlocks:false});
    if (!wall) return anchor;
    const hit=length(diff(add(wall.block.location,wall.faceLocation),chest));
    return add(chest,scale(reach,Math.max(0,Math.min(span,hit-.3))/span));
}
function launch(s,f,opts={}) {
    const {boss:b,target,action} = s;
    if (action==="arrow_rain" && s.ammo==="ring" && s.ring) return ringVolley(s);
    const rain=action==="arrow_rain", charged=action==="charged_shot", tnt=s.ammo==="tnt" && !rain;
    const flat=!rain && airborne(b,target);
    const anchor=opts.from ?? (s.ambush ? add(b.location,{x:f.x*.9,y:2.3,z:f.z*.9}) : action==="shoot_quick" ? bodyPoint(b,MOVE_FIRE.quick)
        : add(b.location,{x:f.x*.96-f.z*.58,y:rain?3.45:charged?2.23:2.41,z:f.z*.96+f.x*.58}));
    if (!accessible(b.dimension,anchor)) return;
    const p=clearMuzzle(b,anchor);
    const aim=add(target.location,scale(diff(target.getHeadLocation(),target.location),.64));
    if (rain) {
        aim.x+=Math.random()*2-1;
        aim.z+=Math.random()*2-1;
    }
    const speed=flat?ANTI_AIR.speed:charged?3.8:2.65, gravity=flat?0:undefined;
    // Lead the target by its velocity over the bolt's flight time (two passes).
    const vel=target.getVelocity?.() ?? {x:0,y:0,z:0};
    let lead=rain?32:length(diff(aim,p))/speed;
    for (let i=0;i<2;i++) {
        const k=Math.min(lead,ANTI_AIR.maxLead);
        const ahead={x:aim.x+vel.x*k,y:aim.y+(flat?vel.y*k:0),z:aim.z+vel.z*k};
        lead=rain?32:length(diff(ahead,p))/speed;
        if (i) Object.assign(aim,ahead);
    }
    const bolt=combat.fired(b.dimension.spawnEntity(ARROW,p),b);
    if (s.target?.typeId===HEAVY && s.action!=="arrow_rain") flow.moves.get(HEAVY)?.cover?.(s.target,b);
    const shot={bank:!tnt && !rain && !charged && combat.contest(b,s.target),created:system.currentTick,...trajectory(diff(aim,p),rain,speed,gravity),bolt,owner:b,p,age:0,
        power:opts.power ?? (s.ambush?SCATTER.power:charged?58:rain?22:action==="multi_shot"?16:29),
        tnt, pierce:charged?PIERCE.targets:0, pin:!tnt && !charged, hitIds:new Set()};
    if (tnt) shot.power*=.5; // The blast carries most of a TNT arrow's damage.
    bolts.set(bolt.id,shot);
    orient(bolt,shot.v);
    sound(b,"random.bow",charged ? 0.56:rain?1.15:.85,1.8);
    sound(b,"infected.mutant.sweep",charged ? 0.7:1.3,.7);
    if (charged) { sound(b,"crossbow.shoot",.6,1.6); fx(bolt,"minecraft:critical_hit_emitter"); }
    if (tnt) sound(b,"random.fuse",1.3,1.2);
}
// One Bolt Storm release from the crossbow rail exit (12.77 right, 35.16 up,
// 53.80 forward model units at render scale 1), led onto the moving target
// and swept across it so the stream walks over wide boss hitboxes.
function stormShot(s) {
    const {boss:b,target}=s;
    if (!target?.isValid()) return;
    const n=s.shots=(s.shots??0)+1;
    const r=b.getRotation().y*Math.PI/180, f={x:-Math.sin(r),y:0,z:Math.cos(r)};
    const reach=Math.min(3.3625,Math.max(.4,hdist(b.location,target.location)-.6));
    const anchor=add(b.location,{x:f.x*reach-f.z*.798,y:2.1976,z:f.z*reach+f.x*.798});
    if (!accessible(b.dimension,anchor)) return;
    const p=clearMuzzle(b,anchor);
    const aim=add(target.location,scale(diff(target.getHeadLocation(),target.location),.55));
    // Walk the stream across the target in step with the body sweep.
    const across=Math.sin(s.age*Math.PI/12)*STORM.walk;
    aim.x-=f.z*across;
    aim.z+=f.x*across;
    const lead=Math.min(20,length(diff(aim,p))/STORM.speed), vel=target.getVelocity?.() ?? {x:0,y:0,z:0};
    aim.x+=vel.x*lead+(Math.random()*2-1)*STORM.spread;
    aim.z+=vel.z*lead+(Math.random()*2-1)*STORM.spread;
    aim.y+=Math.random()*.8-.4;
    const bolt=combat.fired(b.dimension.spawnEntity(ARROW,p),b);
    if (s.target?.typeId===HEAVY && s.action!=="arrow_rain") flow.moves.get(HEAVY)?.cover?.(s.target,b);
    const shot={bank:combat.contest(b,s.target),created:system.currentTick,...trajectory(diff(aim,p),false,STORM.speed),bolt,owner:b,p,age:0,
        power:STORM.power,embed:STORM.embed,pin:true};
    bolts.set(bolt.id,shot);
    orient(bolt,shot.v);
    sound(b,"crossbow.shoot",1.25+Math.random()*.2,1.3);
    if (n%2) sound(b,"random.bow",1.5,.9);
    else sound(b,"random.click",1.4,.7);
    if (n%6===0) sound(b,"infected.mutant.sweep",1.45,.55);
}
export const DEADEYE={chance:.1,charge:40,lock:5,speed:8,power:60,ragedPower:82,cover:3,
    rail:[1.474,24.149,41.639],point:[-.409,36.953,61.761],escapeSpeed:1.2};

function beginDeadeye(s) {
    s.deadeye={age:0};
    s.ammo=null;
    s.combo=false;
    start(s,"deadeye_aim");
    sound(s.boss,"crossbow.loading.start",.6,1.8);
    laugh(s,"chuckle",1);
}
function sight(s,lock) {
    const b=s.boss, eye=s.deadeye;
    if (!eye.locked) {
        const aim=centre(s.target), v=s.target.getVelocity();
        const time=Math.min(14,length(diff(aim,b.location))/DEADEYE.speed+DEADEYE.lock);
        eye.aim=add(aim,scale({...v,y:Math.max(-.12,Math.min(.12,v.y))},time));
        eye.facing=yaw(diff(eye.aim,b.location));
        if (lock) {
            eye.locked=true;
            sound(b,"random.click",1.8,2);
        }
    }
    b.setRotation({x:0,y:eye.facing});
    const p=bodyPoint(b,DEADEYE.rail), ray=diff(eye.aim,p);
    const n=Math.min(64,Math.ceil(length(ray)*2));
    for (let i=0;i<=n;i++) fxAt(b.dimension,eye.locked?"infected:deadeye_lock":"infected:deadeye_track",add(p,scale(ray,i/(n||1))));
}
function fireDeadeye(s,point) {
    const b=s.boss, eye=s.deadeye, dim=b.dimension;
    s.unloaded=true;
    // Start inside the chest-to-rail span for point blank hits and close cover.
    const rail=bodyPoint(b,point?DEADEYE.point:DEADEYE.rail);
    const p=point?{...b.location,y:rail.y}:clearMuzzle(b,rail);
    const delta=diff(point?centre(s.target):eye.aim,p);
    const dir=length(delta)<.01?s.forward:scale(delta,1/length(delta));
    const bolt=combat.fired(dim.spawnEntity(ARROW,p),b), v=scale(dir,DEADEYE.speed);
    bolts.set(bolt.id,{bolt,owner:b,p,v,age:0,created:system.currentTick,deadeye:true,
        power:s.raged?DEADEYE.ragedPower:DEADEYE.power,through:new Set()});
    orient(bolt,v);
    sound(b,"crossbow.shoot",.55,3);
    sound(b,"random.explode",1.7,1.8);
    fxAt(dim,"minecraft:large_explosion",rail);
    if (point && clearance(b,scale(s.forward,-1),3)>=3) b.applyImpulse({x:-s.forward.x*1.45,z:-s.forward.z*1.45,y:.54});
}
// March voxel boundaries up to the first entity. Count a block only once across ticks.
function coverStop(shot,dir,limit) {
    const {p,bolt,through}=shot, axes=["x","y","z"];
    const cell={}, next={};
    for (const k of axes) {
        cell[k]=Math.floor(p[k]);
        next[k]=dir[k] ? (cell[k]+(dir[k]>0?1:0)-p[k])/dir[k] : Infinity;
    }
    for (let t=0;t<limit;) {
        const block=blockAt(bolt.dimension,{...cell});
        if (!block) return t;
        if (!block.isAir && !block.isLiquid) {
            const key=cell.x+","+cell.y+","+cell.z;
            if (!through.has(key)) {
                if (through.size>=DEADEYE.cover || !/^minecraft:(stone|cobblestone|dirt|coarse_dirt|grass_block|sand|gravel|sandstone|glass|bricks|stone_bricks|deepslate|clay|mud|snow|(?:[a-z_]+_)?(?:planks|log|leaves|wool|terracotta|concrete))$/.test(block.typeId)) return t;
                through.add(key);
                fxAt(bolt.dimension,"minecraft:critical_hit_emitter",add(p,scale(dir,t)));
            }
        }
        t=Math.min(next.x,next.y,next.z);
        for (const k of axes) if (next[k]<=t+1e-8) {
            cell[k]+=Math.sign(dir[k]);
            next[k]+=1/Math.abs(dir[k]);
        }
    }
}
function advanceDeadeye(shot,dir,distance,next) {
    const {bolt,owner,p}=shot, dim=bolt.dimension;
    let victim, limit=distance;
    for (const hit of dim.getEntitiesFromRay(p,dir,{maxDistance:distance,ignoreBlockCollision:true})) {
        if (hit.distance<=limit && hostile(hit.entity,owner)) { victim=hit.entity; limit=hit.distance; }
    }
    const stop=coverStop(shot,dir,limit), end=stop??limit;
    for (let i=0;i<end;i+=.45) fxAt(dim,"infected:deadeye_lock",add(p,scale(dir,i)));
    if (victim || stop!==undefined) {
        const at=add(p,scale(dir,end));
        fxAt(dim,"minecraft:huge_explosion_emitter",at);
        soundAt(dim,"random.explode",at,.75,3);
        if (victim && stop===undefined) {
            combat.strike(owner,victim,shot.power*arenaState.damageMultiplier,{damagingEntity:owner,damagingProjectile:bolt});
            const h=Math.hypot(dir.x,dir.z)||1;
            marrow.mark(owner,victim,null,null,2);
            shove(victim,dir.x/h*2,dir.z/h*2,.65);
            gloat(owner,"cackle",1);
        }
        return false;
    }
    shot.p=next;
    bolt.teleport(next);
    return shot.age<10;
}
function tickDeadeye(s,a,t,d) {
    const eye=s.deadeye,b=s.boss;
    if (a==="deadeye_fire" || a==="deadeye_point") {
        const point=a==="deadeye_point";
        if (!point) b.setRotation({x:0,y:eye.facing});
        if (t===(point?7:1)) fireDeadeye(s,point);
        if (t>=s.duration) start(s,RELOAD);
        return;
    }
    if (a==="deadeye_aim" && !eye.locked && d<8 && Math.abs(s.target.location.y-b.location.y)<4) {
        const escape=!eye.escaped && pickEscape(s,scale(s.forward,-1),false,DEADEYE.escapeSpeed);
        if (!escape) return start(s,"deadeye_point");
        eye.escaped=true;
        eye.escape=escape;
        return start(s,"kick");
    }
    if (a==="kick" && t===melee.kick[0] && length(diff(s.target.location,b.location))<5) {
        damage(b,s.target,melee.kick[1],false);
        shove(s.target,s.forward.x*1.6,s.forward.z*1.6,.34);
        sound(b,"infected.mutant.stomp",1.25);
    }
    const escaping=a==="kick" || a==="deadeye_escape";
    if (!escaping || eye.age<DEADEYE.charge-DEADEYE.lock) eye.age++;
    if (eye.age===20) sound(b,"crossbow.loading.middle",.75,1.5);
    if (a!=="kick") sight(s,eye.age>DEADEYE.charge-DEADEYE.lock);
    if (a==="kick" && t>=s.duration) {
        s.leap=eye.escape;
        start(s,"deadeye_escape");
        sound(b,"infected.mutant.sweep");
    } else if (a==="deadeye_escape" && t>=s.duration) {
        sound(b,"infected.mutant.landing");
        eye.age=Math.min(eye.age,DEADEYE.charge-12);
        start(s,"deadeye_aim");
    } else if (eye.age>=DEADEYE.charge) start(s,"deadeye_fire");
}

function advance(shot) {
    const {bolt,owner,v,p}=shot;
    if (!bolt.isValid()) return false;
    if (shot.created===system.currentTick) return true; // Render at the crossbow for the release tick.
    if (shot.ring && shot.remaining) return !shot.ring.ended && !shot.detonated;
    if (shot.remaining) {
        if (shot.tnt) {
            if (shot.remaining%4===0) fxAt(bolt.dimension,"minecraft:basic_flame_particle",bolt.location);
            if (shot.remaining%6===0) fxAt(bolt.dimension,"minecraft:basic_smoke_particle",bolt.location);
            if (shot.remaining===1) explode(owner,bolt.dimension,bolt.location);
        }
        return --shot.remaining>0;
    }
    if (++shot.age>90 || !owner.isValid() || owner.getProperty("infected:dying") ||
        owner.dimension.id!==bolt.dimension.id) return false;
    const dim=bolt.dimension, distance=length(v), dir=scale(v,1/distance);
    const next=add(p,v);
    if (!accessible(dim,p) || !accessible(dim,next)) return false;
    if (shot.deadeye) return advanceDeadeye(shot,dir,distance,next);
    const block=terrainRay(dim,p,dir,{maxDistance:distance,includePassableBlocks:false});
    const contact=block && add(block.block.location,block.faceLocation);
    let nearest=contact?length(diff(contact,p)):distance+.0001, victim;
    const rayHits=dim.getEntitiesFromRay(p,dir,{maxDistance:distance,ignoreBlockCollision:true});
    if (shot.pierce) {
        // Piercing: damage each mob along this tick's path once, nearest first.
        for (const hit of [...rayHits].sort((x,y)=>x.distance-y.distance)) {
            const e=hit.entity;
            if (hit.distance>=nearest || !hostile(e,owner) || shot.hitIds.has(e.id)) continue;
            shot.hitIds.add(e.id);
            const heavy=(e.getComponent("minecraft:health")?.effectiveMax ?? 0)>=PIERCE.heavyHp;
            damage(owner,e,shot.power*(heavy?PIERCE.heavyBonus:1),bolt);
            marrow.mark(owner,e);
            fxAt(dim,"minecraft:critical_hit_emitter",e.location);
            sound(e,"random.bowhit",.6,1.3);
            if (--shot.pierce<=0) return false;
        }
    } else for (const hit of rayHits) {
        if (hit.distance<nearest && hostile(hit.entity,owner)) {
            nearest=hit.distance;
            victim=hit.entity;
        }
    }
    orient(bolt,v);
    if (shot.hitIds?.size || shot.tnt) fxAt(dim,shot.tnt?"minecraft:basic_flame_particle":"infected:bolt_impact",p);
    else if (shot.pierce) fxAt(dim,"infected:bolt_impact",p);
    if (victim && shot.tnt) {
        // Impact and blast share one pool so the hurt cooldown can't eat the blast.
        stormDamage(owner,victim,shot.power,EntityDamageCause.entityExplosion);
        explode(owner,dim,add(p,scale(dir,nearest)));
        gloat(owner,"chuckle",.6);
        return false;
    }
    if (victim) {
        if (shot.embed) {
            stormDamage(owner,victim,shot.power);
            marrow.mark(owner,victim,shot,add(p,scale(dir,nearest+.3)));
            if (Math.random()<.35) sound(victim,"random.bowhit",.9,.8);
            return false;
        }
        damage(owner,victim,shot.power,bolt);
        marrow.mark(owner,victim,shot,add(p,scale(dir,nearest+.3)));
        sound(victim,"random.bowhit",.76);
        if (shot.pierce) gloat(owner,"chuckle",.55);
        return false;
    }
    if (contact && shot.bank && block.face) {
        const axis=({North:"z",South:"z",East:"x",West:"x",Up:"y",Down:"y"})[block.face];
        if (axis && Math.abs(dir[axis])<.82) {
            shot.bank=false;
            shot.power*=.78;
            v[axis]*=-1;
            shot.p=add(contact,scale(v,.06));
            bolt.teleport(shot.p);
            sound(bolt,"random.anvil_land",1.8,.6);
            fxAt(dim,"infected:bolt_impact",contact,true);
            return true;
        }
    }
    if (contact) {
        bolt.teleport(contact);
        if (shot.ring) {
            shot.remaining=1;
            if (Math.random()<.4) sound(bolt,"random.bowhit",.6);
            return true;
        }
        shot.remaining=shot.tnt ? BLAST.fuse : shot.embed ?? EMBED_TICKS;
        if (shot.tnt) sound(bolt,"random.fuse",1,1.4);
        if (shot.pin) pinNear(owner,dim,contact);
        // Storm bolts land in dense clusters; thin their impact audio.
        if (!shot.embed || Math.random()<.25) sound(bolt,"random.bowhit",.65);
        return true;
    }
    shot.p=next;
    bolt.teleport(shot.p);
    v.y-=shot.gravity;
    return true;
}

// Body-space point (model units, right/up/forward) to world, using current facing.
function bodyPoint(b,[r,u,fw]) {
    const y=b.getRotation().y*Math.PI/180, f={x:-Math.sin(y),z:Math.cos(y)};
    return {x:b.location.x+(f.x*fw-f.z*r)/16,y:b.location.y+u/16,z:b.location.z+(f.z*fw+f.x*r)/16};
}
const centre = e => add(e.location,scale(diff(e.getHeadLocation(),e.location),.5));
function zipAnchor(s) {
    const b=s.boss, chest=add(b.location,{x:0,y:2.5,z:0});
    let best, top=-Infinity;
    for (const angle of [0,30,-30,60,-60,90,-90]) {
        const flat=rotate(scale(s.forward,-1),angle), dir={x:flat.x*.96,y:.28,z:flat.z*.96};
        const hit=terrainRay(b.dimension,chest,dir,{maxDistance:HARPOON_CFG.maxZip,includePassableBlocks:false});
        if (!hit) continue;
        const at=add(hit.block.location,hit.faceLocation), d=length(diff(at,chest));
        if (d<HARPOON_CFG.minZip) continue;
        const score=d-Math.abs(angle)/30;
        if (score>top) { top=score; best=at; }
    }
    return best;
}
function lineTo(s,from) {
    const h=s.harpoon;
    if (!h?.chain?.isValid() || !h.bolt?.isValid()) return;
    const dir=h.dir, eye=add(h.bolt.location,scale(dir,-HARPOON_CFG.eyelet));
    const span=diff(eye,from), len=length(span);
    // Omit links until the eyelet clears the rail.
    const links=len<.01 || span.x*dir.x+span.y*dir.y+span.z*dir.z<=0 ? 0 :
        Math.min(HARPOON_CFG.maxLinks,Math.round(len/HARPOON_CFG.link));
    h.chain.teleport(from);
    if (links) orient(h.chain,span);
    h.chain.setProperty("infected:links",links);
}
function dropHarpoon(s) {
    const h=s.harpoon;
    if (!h) return;
    s.harpoon=null;
    for (const e of [h.bolt,h.chain]) try { e?.remove(); } catch {}
}
function fireHarpoon(s) {
    const b=s.boss, h=s.harpoon;
    const from=bodyPoint(b,HARPOON_CFG.rail);
    const [right,up,forward]=HARPOON_CFG.spawn;
    const reach=h.mode==="zip"?forward:Math.min(forward,16*Math.max(.4,hdist(b.location,s.target.location)-.6));
    let p=bodyPoint(b,[right,up,reach]);
    if (!accessible(b.dimension,p)) return;
    p=clearMuzzle(b,p);
    let aim;
    if (h.mode==="zip") aim=h.anchor;
    else {
        aim=centre(s.target);
        const vel=s.target.getVelocity?.() ?? {x:0,y:0,z:0}, k=Math.min(12,length(diff(aim,p))/HARPOON_CFG.speed);
        aim=add(aim,scale(vel,k));
    }
    const {v}=trajectory(diff(aim,p),false,HARPOON_CFG.speed,HARPOON_CFG.gravity);
    h.bolt=b.dimension.spawnEntity(HARPOON,p);
    h.chain=b.dimension.spawnEntity(CHAIN,from);
    h.v=v; h.p=p; h.dir=scale(v,1/length(v)); h.flying=true; h.travel=0; h.created=system.currentTick;
    orient(h.bolt,v);
    lineTo(s,from);
    sound(b,"crossbow.shoot",.55,1.8);
    sound(b,"random.bow",.5,1.4);
    sound(b,"armor.equip_chain",.8,1.4);
}
// Harpoon flight: hook the first hostile on the line (hook mode) or bite into a block.
function flyHarpoon(s) {
    const h=s.harpoon, b=s.boss, dim=b.dimension, v=h.v, distance=length(v), dir=scale(v,1/distance);
    const next=add(h.p,v);
    if (!accessible(dim,h.p) || !accessible(dim,next)) return dropHarpoon(s);
    const block=terrainRay(dim,h.p,dir,{maxDistance:distance,includePassableBlocks:false});
    const contact=block && add(block.block.location,block.faceLocation);
    let nearest=contact?length(diff(contact,h.p)):distance+.0001, victim;
    if (h.mode==="hook") for (const hit of dim.getEntitiesFromRay(h.p,dir,{maxDistance:distance,ignoreBlockCollision:true})) {
        if (hit.distance<nearest && hostile(hit.entity,b)) { nearest=hit.distance; victim=hit.entity; }
    }
    h.dir=dir;
    orient(h.bolt,v);
    if (victim) {
        h.flying=false;
        h.hooked=victim;
        h.offset=diff(add(h.p,scale(dir,nearest)),victim.location);
        damage(b,victim,HARPOON_CFG.hookPower,h.bolt);
        h.bolt.teleport(add(victim.location,h.offset));
        sound(victim,"random.anvil_land",1.6,.7);
        sound(victim,"random.bowhit",.6,1.4);
        fxAt(dim,"minecraft:critical_hit_emitter",victim.location);
        return;
    }
    if (contact) {
        h.flying=false;
        h.p=contact;
        h.bolt.teleport(contact);
        sound(h.bolt,"random.anvil_land",1.8,.6);
        if (h.mode==="zip") h.anchor=contact;
        else h.missed=true;
        return;
    }
    h.p=next;
    h.travel+=distance;
    h.bolt.teleport(next);
    v.y-=HARPOON_CFG.gravity;
    if (h.travel>HARPOON_CFG.range) { h.flying=false; h.missed=true; }
}
// Drive an entity's velocity toward a goal velocity; impulses ignore knockback resistance.
function steer(e,goal) {
    if (combat.push(e,goal.x,goal.z,goal.y)) return;
    if (e.typeId===HEAVY) return;
    if (e.typeId==="minecraft:player") return shove(e,goal.x,goal.z,Math.max(0,goal.y));
    const v=e.getVelocity();
    try { e.applyImpulse({x:goal.x-v.x,y:goal.y-v.y,z:goal.z-v.z}); } catch {}
}
function updateHarpoon(s,a,t) {
    const h=s.harpoon, b=s.boss;
    if (!h?.bolt) return;
    if (!h.bolt.isValid() || (h.hooked && (!h.hooked.isValid() || !combat.allowed(b,h.hooked) || h.hooked.dimension.id!==b.dimension.id))) return dropHarpoon(s);
    if (h.flying && h.created!==system.currentTick) flyHarpoon(s); // Render at the rail on the release tick.
    if (!s.harpoon) return;
    const {shot,reel,yank}=HARPOON_CFG;
    let from=bodyPoint(b,HARPOON_CFG.rail);
    if (a==="harpoon_shot") from=bodyPoint(b,shot[Math.max(0,Math.min(shot.length-1,t-HARPOON_CFG.release))]);
    if (a==="harpoon_reel") from=bodyPoint(b,reel[(t-1)%reel.length]);
    if (a==="harpoon_yank") from=bodyPoint(b,yank[Math.min(yank.length-1,t)]);
    if (a==="harpoon_zip") from=bodyPoint(b,HARPOON_CFG.zip);
    if (h.hooked) {
        const e=h.hooked;
        if (flow.moves.get(e.typeId)?.hidden?.(e) || !combat.mass(e)) {
            s.duration=t;
            s.unloaded=true;
            return dropHarpoon(s);
        }
        h.bolt.teleport(add(e.location,h.offset));
        const line=diff(h.bolt.location,from);
        h.dir=scale(line,1/(length(line)||1));
        orient(h.bolt,line);
        if (a==="harpoon_reel") {
            if (t%5===0) sound(b,"armor.equip_chain",.7,1.3);
            if (t%10===5) sound(b,"infected.mutant.effort",1.25,.9);
            const d=diff(b.location,e.location), flat=Math.hypot(d.x,d.z)||1;
            const surge=.65+.5*Math.exp(-(((t-1)%10-5)**2)/6); // hardest near 0.25 s of each haul
            const goal={x:d.x/flat*HARPOON_CFG.pull*surge,y:Math.max(-.9,Math.min(.25,(b.location.y+.5-e.location.y)*.18)),z:d.z/flat*HARPOON_CFG.pull*surge};
            steer(e,goal);
        }
    }
    lineTo(s,from);
}
function plantCharges(s,victim) {
    const b=s.boss, dim=b.dimension, now=system.currentTick, n=s.raged?BOMB.ragedCharges:BOMB.charges;
    const base=victim.location, turn=Math.random()*Math.PI*2;
    for (let i=0;i<n;i++) {
        const a=turn+i*Math.PI*2/n, to={x:base.x+Math.cos(a)*BOMB.spread,y:base.y,z:base.z+Math.sin(a)*BOMB.spread};
        if (!accessible(dim,to)) continue;
        const e=dim.spawnEntity(TNT,{...base,y:base.y+.4});
        try { e.clearVelocity(); } catch {}
        charges.add({e,owner:b,dim,from:{...base,y:base.y+.4},to,born:now,blowAt:now+BOMB.fuse+i*BOMB.gap});
    }
    // Keep the rival on the charges for the whole fuse.
    pinned.set(victim.id,{e:victim,until:now+BOMB.hold});
    try { victim.addEffect("slowness",BOMB.hold,{amplifier:5,showParticles:false}); } catch {}
    soundAt(dim,"random.fuse",base,1,2.2);
    s.bombed=true;
}
// Proximity charges expire harmlessly if the pursuit breaks off.
function layMines(s) {
    const b=s.boss, dim=b.dimension, f=s.forward, now=system.currentTick;
    if (now<(s.mineAt??0) || !b.isOnGround || !f) return;
    s.mineAt=now+360;
    for (const offset of [-1,1]) {
        const at=add(b.location,{x:f.x*2+f.z*offset,y:0,z:f.z*2-f.x*offset});
        if (!accessible(dim,at)) continue;
        const e=dim.spawnEntity(TNT,at);
        charges.add({mine:true,e,owner:b,dim,born:now});
        fxAt(dim,"infected:bolt_impact",at,true);
    }
    sound(b,"random.fuse",1.35,1.2);
}
function updateCharges() {
    const now=system.currentTick;
    for (const c of charges) {
        try {
            if (!c.e.isValid()) { charges.delete(c); continue; }
            const age=now-c.born;
            if (c.mine) {
                const at=c.e.location;
                if (age>66 || !c.owner.isValid() || c.owner.getProperty("infected:dying") || c.owner.dimension.id!==c.dim.id) {
                    charges.delete(c); c.e.remove(); continue;
                }
                if (age%5===0) fxAt(c.dim,"minecraft:basic_flame_particle",at,true);
                if (age>=10 && age%2===0 && c.dim.getEntities({location:at,maxDistance:2.1}).some(e=>hostile(e,c.owner))) {
                    charges.delete(c); c.e.remove();
                    explode(c.owner,c.dim,at,{radius:3.8,core:16,edge:5,push:1,lift:.3});
                }
                continue;
            }
            if (age<=BOMB.hop) {
                const k=age/BOMB.hop;
                c.e.teleport({x:c.from.x+(c.to.x-c.from.x)*k,y:c.to.y+(c.from.y-c.to.y)*(1-k)+Math.sin(k*Math.PI)*.9,z:c.from.z+(c.to.z-c.from.z)*k});
            }
            if (age%3===0) fxAt(c.dim,"minecraft:basic_flame_particle",add(c.e.location,{x:0,y:.7,z:0}));
            if (age%5===0) fxAt(c.dim,"minecraft:basic_smoke_particle",add(c.e.location,{x:0,y:.8,z:0}));
            if (now>=c.blowAt) {
                charges.delete(c);
                const at={...c.e.location};
                c.e.remove();
                tntBlast(c.owner,c.dim,at,BOMB.power);
            }
        } catch (error) {
            charges.delete(c);
            if (!chunkUnavailable(error)) warnOnce("TNT charge",error);
            try { c.e.remove(); } catch {}
        }
    }
}
function setUpper(s,clip) {
    s.up=clip ? {clip,age:0} : null;
    s.boss.setProperty("infected:upper",UPPER.indexOf(clip ?? "none"));
}
function moveShot(s,rapid) {
    const pt=[...(rapid?MOVE_FIRE.rapid:MOVE_FIRE.shoot)];
    pt[1]-=s.action==="run"?MOVE_FIRE.runDrop:MOVE_FIRE.walkDrop; // gait bob at release
    s.unloaded=true;
    launch(s,s.forward,{from:bodyPoint(s.boss,pt),power:rapid?MOVE_FIRE.rapidPower:MOVE_FIRE.power});
}
// aim_upper -> shoot_upper | rapid_shot_upper -> reload_upper, all while the legs keep moving.
function tickUpper(s) {
    const up=s.up, b=s.boss;
    if (!up) return;
    const t=++up.age;
    if (up.clip==="shoot_upper" && t===MOVE_FIRE.shootRelease) moveShot(s,false);
    if (up.clip==="rapid_shot_upper" && MOVE_FIRE.rapidReleases.includes(t)) moveShot(s,true);
    if (up.clip==="reload_upper") {
        if (t===MOVE_FIRE.handoff) sound(b,"crossbow.loading.middle",1.05,.9);
        if (t===MOVE_FIRE.seat) { sound(b,"random.click",.75,1.3); s.unloaded=false; }
    }
    if (t<upperTicks[up.clip]) return;
    if (up.clip==="aim_upper") return setUpper(s,s.rapid?"rapid_shot_upper":"shoot_upper");
    if (up.clip==="reload_upper") return setUpper(s,null);
    setUpper(s,"reload_upper");
}
function startMoveFire(s,d) {
    const b=s.boss, away=scale(s.forward,-1);
    const gait=d<12 && clearance(b,away,KITE.backClear)>=KITE.backClear ? "walk_backward" : d>22 ? (combat.own(s.target)?"run":"walk") : openSide(s);
    s.rapid=Math.random()<(s.raged?MOVE_FIRE.ragedRapidChance:MOVE_FIRE.rapidChance);
    setUpper(s,"aim_upper");
    sound(b,"infected.mutant.inhale",1.25,.7);
    const total=upperTicks.aim_upper+(s.rapid?upperTicks.rapid_shot_upper:upperTicks.shoot_upper)+upperTicks.reload_upper;
    return start(s,gait,combat.own(s.target)?total:total+1);
}
function start(s,action,duration=ticks[action]) {
    if (action===RELOAD && s.reloadCredit) { duration=Math.max(6,duration-s.reloadCredit); s.reloadCredit=0; }
    if (!action.startsWith("deadeye_") && action!=="kick") s.deadeye=null;
    if (action==="death" || action==="spawn" || (action==="idle" && !s.target)) {
        s.combo=s.dodged=s.bombed=false;
        s.leap=s.ammo=null;
    }
    if (action==="death" || action==="spawn") {
        s.voiceUntil=0;
        s.boss.setProperty("infected:voice",0);
    }
    if (!action.startsWith("scatter")) s.scatter=null;
    if (action!=="shoot_quick") { s.ambush=false; s.intercepted=false; }
    if (s.up && !movement.includes(action)) setUpper(s,null);
    if (action==="victory") s.cheerBy=0;
    s.drift=null;
    s.flee=null;
    s.visual=s.action=action;
    s.age=0;
    s.duration=duration;
    s.boss.setProperty("infected:pose",poses.indexOf(action));
    // Bone, body and crossbow sounds only: the Skeleton has no crystal element.
    const cue={aggro:"snarl",enrage:"hurl",roar:"hurl",victory:"snarl",spawn:"mob.skeleton.ambient",
        stagger:"effort",recover:"breath",aim:"inhale",charged_shot:"crossbow.loading.start",arrow_rain:"inhale",
        bolt_storm_start:"crossbow.loading.start",bolt_storm_end:"breath",
        leap_backward:"sweep",marrow_snap:"inhale",idle_bone_crack:"mob.skeleton.hurt",idle_adjust_crossbow:"crossbow.loading.middle",land:"landing"}[action];
    if (cue) sound(s.boss,cue.includes(".")?cue:"infected.mutant."+cue,cue.startsWith("mob.")?.6:1.16);
    if (action==="spawn" || action==="land") fx(s.boss,"slam_dirt_crumble");
    if (action==="victory" || action==="enrage") laugh(s,"cackle",1,true);
    if (action==="idle_bone_crack") sound(s.boss,"infected.mutant.rattle",1,1.2);
    if (action==="stagger") sound(s.boss,"infected.mutant.rattle",.85,1.4);
    if (action==="land" && s.dodged) { s.dodged=false; laugh(s,"chuckle",.7); }
    if (action==="enrage") fx(s.boss,"minecraft:knockback_roar_particle");
    if (action===RELOAD || action==="leap_backward" || action==="stagger") s.ammo=null;
    if (action==="aim" && s.ammo==="tnt") sound(s.boss,"random.fuse",.9,1.3);
    if (action===RELOAD || action==="leap_backward" || action==="stagger") s.ring=null;
    if (!action.startsWith("harpoon") && s.harpoon) dropHarpoon(s);
    if (action==="harpoon_shot") sound(s.boss,"crossbow.loading.start",.7,1.3);
    if (action==="harpoon_yank") sound(s.boss,"infected.mutant.snarl",1.2,1.3);
    if (action==="harpoon_zip") sound(s.boss,"infected.mutant.sweep",.9,1.4);
    if (action==="arrow_rain" && s.ammo==="ring") {
        s.ring={owner:s.boss,bolts:[],next:0,castAt:system.currentTick};
        rings.add(s.ring);
        sound(s.boss,"infected.mutant.snarl",1.1,1.3);
    }
    if (action==="bolt_storm_start") {
        s.shots=0;
        s.stormAt=system.currentTick+(s.raged?STORM.ragedCooldown:STORM.cooldown);
        sound(s.boss,"infected.mutant.snarl",1.3,1.2);
    }
    if (action==="bolt_storm_end") {
        sound(s.boss,"random.fizz",.7,1.1);
        fx(s.boss,"minecraft:basic_smoke_particle");
    }
}
function openSide(s) {
    const f=s.forward;
    const left=clearance(s.boss,{x:f.z,y:0,z:-f.x},KITE.backClear), right=clearance(s.boss,{x:-f.z,y:0,z:f.x},KITE.backClear);
    return left>=right?"strafe_left":"strafe_right";
}
function decide(s,d) {
    const b=s.boss;
    if (s.action==="bolt_storm_start") {
        if (!s.target) { s.unloaded=true; return start(s,"bolt_storm_end"); }
        start(s,"bolt_storm_loop",6*(s.raged?STORM.ragedCycles:STORM.cycles));
        s.unloaded=true;
        return stormShot(s);
    }
    if (s.action==="bolt_storm_loop") return start(s,"bolt_storm_end");
    if (s.action==="harpoon_shot" && s.harpoon) {
        const h=s.harpoon;
        if (h.flying && s.duration<ticks.harpoon_shot+12) { s.duration+=2; return; } // hold until it lands
        s.unloaded=true;
        if (h.hooked) return start(s,"harpoon_reel",HARPOON_CFG.reelMax);
        if (h.mode==="zip" && h.anchor && !h.missed) return start(s,"harpoon_zip");
        dropHarpoon(s);
        return start(s,RELOAD);
    }
    if (s.action==="harpoon_reel") return start(s,s.harpoon?.hooked?"harpoon_yank":RELOAD);
    if (s.action==="harpoon_yank" && s.bombed) {
        // Charges are lit: get clear first, reload on landing.
        s.bombed=false;
        s.combo=false;
        s.unloaded=true;
        const escape=pickEscape(s,scale(s.forward ?? {x:0,y:0,z:1},-1));
        if (escape) { sound(b,"infected.mutant.effort",1.3,1.2); return leap(s,escape); }
    }
    if (s.action==="stagger") return start(s,"recover");
    if (s.action==="knockback" && s.down) { s.down=false; return start(s,"recover"); } // back up off the floor
    if ((s.action==="leap_backward" || s.action==="fall") && !b.isOnGround) return start(s,"fall",2);
    if (s.action==="fall") return start(s,"land");
    if (s.up && movement.includes(s.action)) return start(s,s.action,6); // keep walking while the upper layer fires
    if (s.action==="run" && s.combo && !s.unloaded) { s.combo=false; return start(s,"shoot_quick"); }
    if (s.target && d<4.5 && swatting(s)) return beatOff(s); // melee needs no bolt: small fry in reach first
    if (s.unloaded) { s.combo=false; return start(s,RELOAD); }
    if (s.cheerBy>system.currentTick && !(s.target && getDuelPartner(b.id))) return start(s,"victory");
    if (!s.target) return start(s,choose(["idle","idle","idle_look_around","idle_adjust_crossbow","idle_bone_crack"].filter(a=>a!==s.action || a==="idle")));
    if (s.action.startsWith("turn_")) return start(s,"aggro");
    if (s.action==="aim" && s.quick) { s.quick=false; return start(s,"shoot"); }
    if (s.action==="aim") return s.raged ? start(s,"shoot") : start(s,"aim_hold",4);
    if (s.action==="aim_hold") return start(s,"shoot");
    const landed=s.action==="land" || s.action==="leap_backward";
    if (landed && s.combo) {
        s.combo=false;
        sound(b,"infected.mutant.snarl",1.3,.9);
        return start(s,"shoot_quick");
    }
    if (!s.raged && b.getProperty("infected:enraged")) {
        s.raged=true;
        return start(s,"enrage");
    }
    if (s.action==="enrage") return start(s,"roar");
    if (s.action==="aggro") return start(s,"combat_idle",3);
    const small=swatting(s); // small fry: quick shots and melee only
    if (d>=5 && d<=42 && combat.finishable(b,s.target)) { flow.swing(b,s.target,3); return beginDeadeye(s); }
    // Taunt: out of reach and nothing pressing, it cracks its neck and cackles.
    if (s.target && !small && !combat.external(s.target) && !combat.teams.has(b.id) && !s.unloaded && d>=VOICE.tauntRange && d<=VOICE.tauntMax && s.action!=="idle_bone_crack" &&
        system.currentTick>=(s.tauntAt??0) && Math.random()<VOICE.tauntChance) {
        s.tauntAt=system.currentTick+(s.raged?VOICE.ragedTauntCooldown:VOICE.tauntCooldown);
        start(s,"idle_bone_crack");
        laugh(s,"cackle",1,true);
        return;
    }
    if (!small && d>=MARROW.near && d<=MARROW.range && marrow.ripe(b,s.target)) { flow.swing(b,s.target,2); return start(s,"marrow_snap"); }
    const cue=flow.plan(b,s.target);
    if (cue && heed(s,cue,d)) return;
    // Independent roll on each fresh decision, even after another Deadeye.
    if (!small && !melee[s.action] && Math.random()<DEADEYE.chance) { flow.swing(b,s.target,3); return beginDeadeye(s); }
    // Reload flows straight into the next decision: no idle beat.
    const away=scale(s.forward,-1);
    if (d<KITE.closeRange && !small && !melee[s.action] && !landed) {
        // Close range: always disengage (leap or sprint) and fire after.
        s.combo=true;
        if (getaway(s,away)) return;
        s.combo=false;
    }
    if (small) { // and shot down before it gets close again
        const pick=d<10?"shoot_quick":choose(["shoot_quick","shoot_quick","multi_shot","move_fire"]);
        flow.swing(b,s.target,1);
        return pick==="move_fire"?startMoveFire(s,d):start(s,pick);
    }
    if (d<4.5 && !melee[s.action] && !landed) {
        // Boxed in: zip out on the harpoon, or kick to make room.
        const cornered=clearance(b,away,KITE.backClear)<KITE.backClear;
        if (cornered && system.currentTick>=(s.zipAt??0) && Math.random()<.5) {
            const anchor=zipAnchor(s);
            if (anchor) {
                s.zipAt=system.currentTick+HARPOON_CFG.zipCooldown;
                s.harpoon={mode:"zip",anchor};
                return start(s,"harpoon_shot");
            }
        }
        const pick=cornered?"kick":choose(["kick","kick","crossbow_bash","melee_punch","leap_backward"]);
        s.combo=pick==="kick";
        if (pick!=="leap_backward") flow.swing(b,s.target,1);
        if (pick==="leap_backward") {
            const escape=pickEscape(s,away);
            if (escape) return leap(s,escape);
            s.combo=true;
            return start(s,"kick");
        }
        return start(s,pick);
    }
    if (melee[s.action]) {
        const escape=pickEscape(s,away);
        if (escape) return leap(s,escape);
        s.combo=false;
        return start(s,d<4.5?(s.action==="crossbow_bash"?"kick":"crossbow_bash"):"combat_idle",d<4.5?undefined:4);
    }
    // Only spend time on a movement step when spacing is off (or now and then for variety).
    if (!movement.includes(s.action) && !landed && (d>19 || d<10 || Math.random()<.3)) {
        let move=d>24?"run":d>19?"walk":d<10?"walk_backward":choose(["strafe_left","strafe_right"]);
        if (move==="walk_backward" && clearance(b,away,KITE.backClear)<KITE.backClear) move=openSide(s);
        return start(s,move,s.raged?KITE.ragedStepTicks:KITE.stepTicks);
    }
    const profile=combat.observe(b,s.target), flyer=profile?.flying || airborne(b,s.target);
    // Flyers get fast flat shots; lobbed rain and the storm would miss them.
    // Basic shots: mostly fired on the move, sometimes a snap shot standing.
    const options=flyer ? ["move_fire","move_fire","shoot_quick","shoot_quick","multi_shot","multi_shot","charged_shot","charged_shot"]
        : ["move_fire","move_fire","shoot_quick","multi_shot","multi_shot","charged_shot","charged_shot","arrow_rain"];
    const blocked=terrainRay(b.dimension,b.getHeadLocation(),s.forward,{maxDistance:d,includePassableBlocks:false});
    if (!flyer && !blocked && d>=STORM.minRange && d<=STORM.maxRange && system.currentTick>=(s.stormAt??0)) {
        options.push("bolt_storm_start","bolt_storm_start","bolt_storm_start");
    }
    if (!blocked && d>=6 && system.currentTick>=(s.tntAt??0)) options.push("tnt","tnt");
    if (!flyer && d>=RING.minRange && d<=RING.maxRange && system.currentTick>=(s.ringAt??0)) options.push("death_ring","death_ring");
    // Harpoon: the answer to flyers, and a way to drag distant rivals into its kill zone.
    if (combat.mass(s.target) && !profile?.anchored && !blocked && d>=7 && d<=HARPOON_CFG.range-2 && system.currentTick>=(s.harpoonAt??0)) {
        options.push(...Array(flyer?7:4).fill("harpoon"));
    }
    const tell=readRival(s.target)?.tell(0);
    if (!blocked && tell?.kind==="open") options.push(...Array(6).fill("charged_shot"));
    if (!flyer && (tell?.kind==="guard" || flow.turtled(s.target))) {
        options.push("arrow_rain","arrow_rain","arrow_rain");
        if (options.includes("tnt")) options.push("tnt","tnt","tnt");
    }
    if (profile?.mobile || profile?.healing) options.push("multi_shot","move_fire","shoot_quick","multi_shot");
    if (profile?.armor || profile?.finish) options.push("charged_shot","charged_shot","charged_shot","charged_shot");
    if (profile?.armor && options.includes("tnt")) options.push("tnt","tnt","tnt");
    if (combat.contest(b,s.target)) {
        if (!blocked && d>=7 && system.currentTick>=(s.tntAt??0) &&
            b.dimension.getEntities({location:s.target.location,maxDistance:5}).filter(e=>hostile(e,b)).length>=3)
            options.push(...Array(12).fill("tnt"));
        if (profile?.anchored && !blocked) options.push("charged_shot","charged_shot");
        if (d>9 && d<19 && !movement.includes(s.action) && !blocked && !profile?.mobile && Math.random()<.28)
            return start(s,openSide(s),KITE.stepTicks);
    }
    const pick=blocked && d>6 && !flyer ? "arrow_rain" : choose(options);
    flow.swing(b,s.target,{charged_shot:2,arrow_rain:2,bolt_storm_start:3,harpoon:2,tnt:2,death_ring:2}[pick] ?? 1);
    if (pick==="move_fire") return startMoveFire(s,d);
    if (pick==="harpoon") {
        s.harpoonAt=system.currentTick+(s.raged?HARPOON_CFG.ragedCooldown:HARPOON_CFG.cooldown);
        s.harpoon={mode:"hook"};
        return start(s,"harpoon_shot");
    }
    if (pick==="death_ring") {
        s.ammo="ring";
        s.ringAt=system.currentTick+(s.raged?RING.ragedCooldown:RING.cooldown);
        return start(s,"arrow_rain");
    }
    if (pick==="tnt") {
        s.ammo="tnt";
        s.tntAt=system.currentTick+(s.raged?BLAST.ragedCooldown:BLAST.cooldown);
        return start(s,s.raged && Math.random()<.5 ? "multi_shot":"aim");
    }
    start(s,pick);
}

// --- the fight director (fight_flow.js) ----------------------------------------------------
// It keeps its own range while the rival has the initiative: well out of reach, strafing.
function heed(s,cue,d) {
    const b=s.boss;
    switch (cue.do) {
        case "circle": {
            if (d<KITE.closeRange || landedPose(s)) return false; // too close: its escapes come first
            let move=d<10?"walk_backward":d>19?"walk":cue.side>0?"strafe_left":"strafe_right";
            if (move==="walk_backward" && clearance(b,scale(s.forward,-1),KITE.backClear)<KITE.backClear) move=openSide(s);
            start(s,move,KITE.stepTicks); return true;
        }
        case "rest": start(s,"idle_bone_crack"); return true; // winded: it cracks its neck and catches its breath
        case "taunt": start(s,"idle_bone_crack"); laugh(s,"cackle",1,true); return true;
        case "wind": start(s,"roar"); flow.roared(b); return true;
        case "desperate": flow.swing(b,s.target,0); beginDeadeye(s); return true;
        case "lock": return true;
    }
    return false;
}
const landedPose=s=>s.action==="land" || s.action==="leap_backward";
// --- pests (see PEST) ------------------------------------------------------------------------
// Small fry in reach gets beaten off: bash, kick, punch, one after another.
function beatOff(s) {
    const a=s.action, pick=a==="crossbow_bash"?"kick":a==="kick"?choose(["crossbow_bash","melee_punch"]):choose(["crossbow_bash","crossbow_bash","kick","melee_punch"]);
    s.combo=false;
    flow.swing(s.boss,s.target,1);
    return start(s,pick);
}
// Busy with small fry it left its rival for: those rules only apply then (a fight with only small mobs keeps the full kit).
const swatting=s=>!!s.main && pestSized(s.target);
function pestSized(e) {
    try { return e?.typeId!=="minecraft:player" && (e.getComponent("minecraft:health")?.effectiveMax ?? 0)<PEST.small; } catch { return false; }
}
const stillThere=(s,e)=>{
    const b=s.boss;
    return hostile(e,b) && e.dimension.id===b.dimension.id && length(diff(e.location,b.location))<=combat.leash(b,60) && accessible(b.dimension,e.location);
};
function pests(s,a,t) {
    const b=s.boss, now=system.currentTick;
    // Between moves, or mid-shot (the shot goes at the new target); never through a harpoon, a lobbed volley or an execution.
    const free=!s.harpoon && (SWAT.has(a) || t>=s.duration && !/^(harpoon|bolt_storm|deadeye)/.test(a));
    if (s.main && !stillThere(s,s.main)) s.main=null; // the rival it left is gone: the pest is the fight now
    // Back to the rival once the pest is left behind, or at once if the rival closes in.
    if (s.main && (!s.harpoon && a!=="arrow_rain" && hdist(s.main.location,b.location)<KITE.closeRange || free && hdist(s.target.location,b.location)>PEST.drop)) {
        s.target=s.main; s.main=null; s.lastD=s.zombie=undefined;
        if (a==="bolt_storm_loop") { start(s,"bolt_storm_end"); return true; }
        return;
    }
    if (!s.grudge?.size || now%4 && t<s.duration) return;
    if (getDuelPartner(b.id) || combat.teams.has(b.id)) return s.grudge.clear(); // organised fights: only the rival can reach it
    if (!free) return;
    const far=hdist((s.main ?? s.target).location,b.location);
    if (far<KITE.closeRange+2) return; // the rival is right there: it comes first
    if (s.main && hdist(s.target.location,b.location)<=PEST.reach) return; // already busy with one in reach
    let pest=null, best=PEST.reach;
    for (const [id,at] of s.grudge) {
        if (now-at>PEST.memory) { s.grudge.delete(id); continue; }
        const e=id!==s.target.id && world.getEntity?.(id);
        if (!e || !hostile(e,b) || e.dimension.id!==b.dimension.id) continue;
        const gap=hdist(e.location,b.location);
        if (gap<=best && gap+PEST.margin<far) { best=gap; pest=e; }
    }
    if (!pest) return;
    s.main??=s.target;
    s.target=pest;
    s.lastD=s.zombie=undefined;
    if (a==="bolt_storm_loop") { start(s,"bolt_storm_end"); return true; } // cuts the storm short to turn on it
    if (best<4.5 && pestSized(pest) && DODGEABLE.has(a) && !s.up) { beatOff(s); return true; } // in reach: straight at it
}
flow.moves.set(ARCHER,{
    target:b=>states.get(b.id)?.target,
    free:()=>false, // it never grapples
    pin(b,left) {
        const s=states.get(b.id);
        if (!s || s.deadeye || /^(death|spawn|leap_backward|deadeye_escape|harpoon_zip|scatter_\w+)$/.test(s.action)) return false;
        if (s.action==="stagger" && s.pinned) return true;
        dropHarpoon(s);
        s.pinned=true; s.combo=false;
        start(s,"stagger",Math.max(4,left+2)); // the clip holds its last frame
        return true;
    },
    unpin(b) { const s=states.get(b.id); if (s?.pinned) { s.pinned=false; if (s.action==="stagger") s.duration=s.age+1; } },
    react(b,tier) {
        const s=states.get(b.id);
        if (!s || s.deadeye || /^(death|spawn|leap_backward|deadeye_escape|harpoon_zip|scatter_\w+)$/.test(s.action) || !b.isOnGround) return false;
        if (tier==="stagger") {
            if (!(movement.includes(s.action) || /^(combat_idle|idle_bone_crack|aim|aim_hold|reload|reload_fast)$/.test(s.action)) || !combat.interrupt(b)) return false;
            start(s,"stagger"); return true;
        }
        if (!combat.interrupt(b)) return false;
        s.down=true; s.combo=false;
        start(s,"knockback"); sound(b,"infected.mutant.rattle",.8,1.6);
        return true;
    },
});
// --- Marrow Marks (see MARROW) -----------------------------------------------------------------
export const marrow=(()=>{
    const cases=new Map(), loose=new Set(); // victim id -> {e, by, n, at, last, immune, ring, girth, slam}
    const alive=e=>!!e?.isValid() && !e.getProperty("infected:dying") && (e.getComponent("minecraft:health")?.currentValue ?? 0)>0;
    const discard=x=>{ try { x?.remove(); } catch {} };
    const wear=(e,n)=>{ if ((e.getProperty("infected:marrow") ?? 0)!==n) e.setProperty("infected:marrow",n); };
    // The marks of a case end. A corpse keeps the bolts it died with.
    function drop(c) {
        discard(c.ring); c.ring=null;
        try { if (combat.own(c.e) && alive(c.e)) wear(c.e,0); } catch {}
    }
    // As many bolts or shards as there are marks.
    function show(c) {
        const e=c.e;
        if (combat.own(e)) return wear(e,c.n);
        if (!c.n) { if (!c.slam) { discard(c.ring); c.ring=null; } return; }
        const tall=Math.max(.8,e.getHeadLocation().y-e.location.y), clamp=v=>Math.max(1.5,Math.min(8,v));
        if (!c.ring?.isValid()) {
            c.ring=e.dimension.spawnEntity(MARROW_RING,e.location);
            c.ring.setProperty("infected:height",Math.min(10,tall*.55));
            c.wide=c.marks=null;
        }
        const wide=clamp(Math.max(c.girth+.9,tall*.42)); // outside its hitbox, wherever the bolts found the edge of it
        if (wide!==c.wide) c.ring.setProperty("infected:radius",c.wide=wide);
        if (c.n!==c.marks) c.ring.setProperty("infected:marks",c.marks=c.n);
    }
    function mark(owner,e,shot=null,at=null,n=1) {
        try {
            if (!alive(owner) || !alive(e) || pestSized(e)) return false;
            const now=system.currentTick;
            let c=cases.get(e.id);
            if (c && c.by.id!==owner.id) { if (alive(c.by)) return false; drop(c); c=null; } // one archer's marks at a time
            if (c && (now<c.immune || now-c.last<(shot?.embed?MARROW.stream:MARROW.gap))) return false;
            if (!c) cases.set(e.id,c={e,by:owner,n:0,immune:0,girth:0});
            const full=c.n>=MARROW.stacks;
            Object.assign(c,{at:full?c.at:now,last:now,n:Math.min(MARROW.stacks,c.n+n)});
            if (at) c.girth=Math.max(c.girth,Math.min(6,hdist(at,e.location)));
            show(c);
            if (!full && c.n>=MARROW.stacks) {
                sound(e,"infected.mutant.rattle",1.3,1.8);
                fxAt(e.dimension,"minecraft:critical_hit_emitter",centre(e),true);
            }
            return true;
        } catch (error) { if (!chunkUnavailable(error)) warnOnce("Marrow Marks",error); return false; } // the hit itself goes on
    }
    const ripe=(owner,e)=>{ const c=cases.get(e?.id); return !!c && c.by.id===owner.id && c.n>=MARROW.stacks && alive(e); };
    // Just before the snap: the shards rush in, so that they arrive with it.
    function draw(owner,e) {
        const c=cases.get(e?.id);
        if (!c?.ring?.isValid() || !ripe(owner,e)) return;
        c.slam=system.currentTick+MARROW.slam+2;
        c.ring.setProperty("infected:slam",true);
    }
    function rip(owner,e) {
        const c=cases.get(e?.id), now=system.currentTick;
        sound(owner,"random.click",1.7,2.4);
        if (!ripe(owner,e) || e.dimension.id!==owner.dimension.id || !combat.allowed(owner,e)) return false;
        const dim=e.dimension, at=centre(e), max=e.getComponent("minecraft:health").effectiveMax;
        const count=c.n;
        Object.assign(c,{n:0,at:now,immune:now+MARROW.rest});
        show(c);
        if (combat.own(e)) for (let i=0;i<count;i++) { // the bolts it carried fly back to their owner
            const turn=i*Math.PI*.75, from=add(at,{x:Math.sin(turn)*.9,y:-.9+i*.3,z:Math.cos(turn)*.9});
            const bolt=dim.spawnEntity(ARROW,from);
            loose.add({bolt,to:owner,left:MARROW.fly});
            orient(bolt,diff(from,centre(owner)));
        }
        for (const y of [-.7,.1,.9]) fxAt(dim,"infected:marrow_burst",add(at,{x:0,y,z:0}),true);
        fxAt(dim,"minecraft:critical_hit_emitter",at,true);
        soundAt(dim,"infected.mutant.fracture",at,.75,2.4);
        soundAt(dim,"infected.mutant.rattle",at,1.2,2);
        cameraShake(owner,"camerashake add @a[r=26] 0.25 0.2 positional");
        damage(owner,e,Math.min(MARROW.cap,MARROW.damage+max*MARROW.share),false,EntityDamageCause.magic);
        if (count>=MARROW.stacks) flow.moves.get(e.typeId)?.fracture?.(e,owner);
        push(e,add(at,diff(at,owner.location)),.55,MARROW.lift); // it is dragged a step toward the archer
        if (alive(e)) flow.react(e,combat.own(e)?"stagger":"down",owner);
        gloat(owner,"cackle",1);
        return true;
    }
    function tick() {
        const now=system.currentTick;
        for (const l of loose) try {
            if (!l.bolt.isValid()) { loose.delete(l); continue; }
            if (!l.left || !l.to.isValid() || l.to.dimension.id!==l.bolt.dimension.id) { loose.delete(l); l.bolt.remove(); continue; }
            const p=l.bolt.location, way=diff(centre(l.to),p);
            orient(l.bolt,scale(way,-1)); // tail first
            l.bolt.teleport(add(p,scale(way,1/l.left--)));
        } catch { loose.delete(l); discard(l.bolt); }
        for (const [id,c] of cases) try {
            if (!alive(c.e) || !alive(c.by) || c.by.dimension.id!==c.e.dimension.id) { drop(c); cases.delete(id); continue; }
            if (c.n && now-c.at>=(c.n>=MARROW.stacks?MARROW.ripe:MARROW.fade)) { c.n--; c.at=now; } // left alone they work loose one by one
            if (c.slam && now>=c.slam) { // home, or the snap was interrupted and they swing back out
                c.slam=0;
                if (c.n && c.ring?.isValid()) c.ring.setProperty("infected:slam",false);
            }
            show(c);
            if (!c.n && now>=c.immune) { drop(c); cases.delete(id); continue; }
            if (c.ring?.isValid()) {
                if (c.ring.dimension.id!==c.e.dimension.id) { discard(c.ring); c.ring=null; } // next tick brings a new one
                else c.ring.teleport(c.e.location);
            }
            if (c.n>=MARROW.stacks && now%8===0) fxAt(c.e.dimension,"infected:bolt_impact",centre(c.e),true);
        } catch (error) { drop(c); cases.delete(id); if (!chunkUnavailable(error)) warnOnce("Marrow Marks",error); }
        // Marks are not saved but properties are: after a reload, or a false death, pull out what nobody owns any more.
        if (now%20===0) for (const type of combat.types) for (const b of loadedBosses(type)) try {
            if (!cases.has(b.id) && b.getProperty("infected:marrow")>0 && alive(b)) wear(b,0);
        } catch {}
    }
    // The heaviest load this Skeleton has put on anybody, for the battle display.
    function label(by) {
        let top=0;
        for (const c of cases.values()) if (c.by.id===by) top=Math.max(top,c.n);
        return top?`marrow ${top}/${MARROW.stacks}`:"";
    }
    function clear(id) { for (const [k,c] of cases) if (k===id || c.by.id===id) { drop(c); cases.delete(k); } }
    return {mark,ripe,draw,rip,tick,label,clear,stacks:id=>cases.get(id)?.n ?? 0,count:()=>cases.size,
        holds:id=>[...loose].some(l=>l.bolt.id===id)}; // on its way back, no flight of its own
})();

// --- Scatter (see SCATTER) ---------------------------------------------------------------------
const WHOLE=/^(death|spawn|enrage|roar|marrow_snap)$|^(deadeye|harpoon|scatter)/;
function scatter(s,by,amount) {
    const b=s.boss, now=system.currentTick;
    if (amount<SCATTER.hit || now<(s.scatterAt??0) || by?.id!==s.target?.id || s.pinned || WHOLE.test(s.action) || !b.isOnGround || b.isInWater) return false;
    if (!hostile(by,b) || hdist(by.location,b.location)>SCATTER.reach) return false;
    const h=b.getComponent("minecraft:health");
    if (h.currentValue<=0) return false;
    s.scatterAt=now+SCATTER.cooldown;
    h.setCurrentValue(Math.min(h.effectiveMax,h.currentValue+amount*SCATTER.spared)); // half the blow goes through loose bones
    try { b.addEffect("resistance",ticks.scatter_burst+ticks.scatter_form+4,{amplifier:4,showParticles:false}); } catch {}
    s.scatter={foe:by}; s.combo=s.quick=s.down=false; s.ammo=s.ring=null;
    start(s,"scatter_burst");
    fxAt(b.dimension,"infected:marrow_burst",centre(b),true);
    sound(b,"infected.mutant.rattle",.8,2.4); sound(b,"mob.skeleton.hurt",.6,1.6);
    combat.reaction(b,"dodge");
    return true;
}
// Open ground on the far side of the attacker, else wherever there is room around it.
function pastHim(b,e) {
    const d=diff(e.location,b.location), n=Math.hypot(d.x,d.z), y=b.getRotation().y*Math.PI/180;
    const way=n>.1?{x:d.x/n,y:0,z:d.z/n}:{x:-Math.sin(y),y:0,z:Math.cos(y)};
    for (const angle of [0,30,-30,60,-60,90,-90]) {
        const dir=rotate(way,angle), to=add(e.location,scale(dir,SCATTER.past));
        if (!accessible(b.dimension,to)) continue;
        if ([.6,2.6].some(h=>terrainRay(b.dimension,add(e.location,{x:0,y:h,z:0}),dir,{maxDistance:SCATTER.past+1,includePassableBlocks:false}))) continue;
        const rise=groundAt(b.dimension,to);
        if (rise!==null && Math.abs(rise)<=1) return {...to,y:Math.floor(to.y)+rise};
    }
    return null;
}
function tickScatter(s,a,t) {
    const b=s.boss, act=s.scatter, e=act.foe;
    combat.settle(b); // nothing to grab hold of
    const live=hostile(e,b) && e.dimension.id===b.dimension.id && accessible(b.dimension,e.location);
    if (a==="scatter_burst") {
        if (t===SCATTER.from) { act.start={...b.location}; act.to=live?pastHim(b,e):null; }
        if (act.to && t>SCATTER.from) {
            const k=Math.min(1,(t-SCATTER.from)/(s.duration-SCATTER.from)), way=diff(act.to,act.start);
            b.teleport(add(act.start,{x:way.x*k,y:way.y*k,z:way.z*k}));
            if (t%2===0) { sound(b,"infected.mutant.rattle",1.4,.8); fx(b,"slam_dirt_crumble"); }
        }
        if (t>=s.duration) { start(s,"scatter_form"); sound(b,"infected.mutant.rattle",1.1,2); }
        return;
    }
    if (live) {
        const d=diff(e.location,b.location), n=Math.hypot(d.x,d.z)||1;
        s.forward={x:d.x/n,y:0,z:d.z/n};
        b.setRotation({x:0,y:yaw(s.forward)});
    }
    if (t===9) { fxAt(b.dimension,"infected:marrow_burst",centre(b)); sound(b,"mob.skeleton.ambient",.7,1.6); }
    if (t<s.duration) return;
    s.unloaded=false; // it put itself back together with a bolt on the rail
    if (!live) return start(s,"combat_idle",3);
    start(s,"shoot_quick");
    s.ambush=true;
    laugh(s,"cackle",1);
}
function tickBoss(s) {
    const b=s.boss;
    if (s.voiceUntil && system.currentTick>=s.voiceUntil) { s.voiceUntil=0; b.setProperty("infected:voice",0); }
    if (b.getProperty("infected:dying")) {
        if (s.action!=="death") {
            start(s,"death");
            handleDuelDeath(b);
            sound(b,"mob.skeleton.death",.58,2);
        }
        return;
    }
    if (combat.stopped(b)) return; // hit-stop: pose and script stand still together
    if (b.getProperty("infected:reset")) {
        b.setProperty("infected:reset",false);
        flow.forget(b.id);
        marrow.clear(b.id);
        s.raged=false; s.pinned=false; s.reloadCredit=0; s.cheerBy=0;
        s.target=s.main=null;
        s.grudge?.clear();
        start(s,s.unloaded?RELOAD:"idle");
    }
    const t=++s.age, a=s.action;
    if (a==="spawn") {
        if (t<ticks.spawn) return;
        b.setProperty("infected:emerging",false);
        return start(s,"idle");
    }
    const hp=b.getComponent("minecraft:health");
    if (!s.raged && hp.currentValue<=hp.effectiveMax*.5) b.setProperty("infected:enraged",true);
    if (s.scatter) return tickScatter(s,a,t);
    // Finish the committed escape even when the slam kills the opponent.
    const leaping=a==="leap_backward" || a==="deadeye_escape";
    if (leaping && t>=KITE.leapFrom && t<KITE.leapUntil) {
        const L=s.leap ??= {dir:scale(s.forward ?? {x:0,y:0,z:1},-1),free:KITE.leapReach,rise:0};
        // Drive the whole airtime so the leap covers real distance, but stop short of walls.
        if (!L.blocked && clearance(b,L.dir,1.4)<1) L.blocked=true;
        const v=b.getVelocity(), go=L.blocked?0:L.speed ?? KITE.leapSpeed;
        const lift=t===KITE.leapFrom ? KITE.leapLift+Math.max(0,L.rise)*.13-v.y : 0;
        b.applyImpulse({x:L.dir.x*go-v.x,y:lift,z:L.dir.z*go-v.z});
    }
    if (leaping && t===KITE.leapUntil) s.leap=null;
    if (a==="leap_backward" && b.isOnGround && t===KITE.leapUntil+1) {
        fx(b,"slam_dirt_crumble");
        sound(b,"infected.mutant.landing",1.16);
        if (s.dodged) { s.dodged=false; laugh(s,"chuckle",.7); }
    }
    const committed=leaping || a==="land" || (a==="harpoon_yank" && s.bombed);
    const unavailable=s.target?.isValid() && b.dimension.id===s.target.dimension.id &&
        !accessible(b.dimension,s.target.location);
    if (s.target && (unavailable || !hostile(s.target,b) || b.dimension.id!==s.target.dimension.id ||
        length(diff(s.target.location,b.location))>combat.leash(b,60))) {
        const back=s.main;
        s.target=s.main=null;
        s.combo=false;
        s.ammo=null;
        s.lastD=s.zombie=undefined;
        if (back && stillThere(s,back)) { // a pest is down: straight back to the real fight, no victory pose
            s.target=back;
            if (!committed && a!==RELOAD) return start(s,s.unloaded?RELOAD:"combat_idle",s.unloaded?undefined:3);
        } else if (!committed && a!==RELOAD) return start(s,s.unloaded?RELOAD:unavailable?"idle":"victory");
    }
    if (committed && !s.target) {
        if (t>=s.duration) {
            if (a==="deadeye_escape") start(s,"land");
            else decide(s,0);
        }
        return;
    }
    if (!s.target && s.action!==RELOAD && s.action!=="victory" && system.currentTick%6===0) {
        s.target=acquire(b);
        if (s.target) {
            const delta=diff(s.target.location,b.location);
            const angle=(yaw(delta)-b.getRotation().y+540)%360-180;
            if (Math.abs(angle)>65) return start(s,angle>0?"turn_right":"turn_left");
            return start(s,"aggro");
        }
    }
    let d=0;
    if (s.target) {
        if (!s.deadeye && !committed && pests(s,a,t)) return;
        if (system.currentTick%12===0 && getDuelPartner(b.id) && getDuelPartner(b.id)!==s.target.id) s.target=acquire(b) ?? s.target;
        const delta=diff(s.target.location,b.location);
        d=Math.hypot(delta.x,delta.z);
        // Overlapping hitboxes (especially a flyer overhead) still need a unit escape vector.
        const heading=b.getRotation().y*Math.PI/180;
        const f=s.forward=d<.01 ? {x:-Math.sin(heading),y:0,z:Math.cos(heading)} : {x:delta.x/d,y:0,z:delta.z/d};
        if (s.deadeye) {
            b.setRotation({x:0,y:yaw(f)});
            return tickDeadeye(s,a,t,d);
        }
        const projectile=DODGEABLE.has(a) && combat.incoming(b,s.target);
        const threat=projectile?"projectile":readThreat(s,d) ?? (d<KITE.closeRange && !swatting(s) && system.currentTick>=(s.closeAt??0) ? "close" : undefined);
        const close=threat==="close";
        const sprinting=!!s.flee && (close || threat==="rush"); // already running away
        if (threat && !sprinting && DODGEABLE.has(a) && b.isOnGround && (close || system.currentTick>=(s.dodgeAt??0))) {
            const away=scale(f,-1), teleport=threat==="infected:teleporting" || !!projectile;
            if (projectile && projectile.eta<3 && !s.unloaded && !s.up) {
                s.dodgeAt=system.currentTick+65;
                const shot=projectile.shot;
                if (shot?.isValid() && ["infected:arena_spike","infected:crystal_projectile","infected:mutant_enderman_block"].includes(shot.typeId)) {
                    fxAt(b.dimension,"infected:marrow_burst",shot.location);
                    sound(b,"random.bowhit",1.3);
                    shot.remove();
                    s.intercepted=true;
                    combat.reaction(b,"counter");
                } else combat.brace(b,s.target,65);
                return start(s,"shoot_quick");
            }
            if (combat.contest(b,s.target) && (close || threat==="rush")) layMines(s);
            // Teleports are dodged by sprinting sideways; close rivals get a leap or a sprint.
            const run=(teleport || close && Math.random()<KITE.fleeChance) && pickRun(s,away,teleport);
            const escape=run ? null : pickEscape(s,away);
            if (close) s.closeAt=system.currentTick+KITE.closeCooldown;
            if (run || escape) {
                if (a===RELOAD && t>=10 && combat.own(s.target)) s.reloadCredit=t;
                if (!close) s.dodgeAt=system.currentTick+(s.raged?KITE.ragedDodgeCooldown:KITE.dodgeCooldown);
                s.combo=close;
                s.quick=false;
                s.dodged=!close || Math.random()<.35; // slipping a big move is worth a laugh
                if (!close) combat.reaction(b,"dodge");
                if (run) { flee(s,run); s.combo=close; return; }
                sound(b,"infected.mutant.effort",1.35,1.1);
                return leap(s,escape);
            }
        }
        let facing=yaw(f);
        if (a==="bolt_storm_loop") facing+=STORM.sweep*Math.sin(t*Math.PI/12);
        const zipTo=s.harpoon?.mode==="zip" && s.harpoon.anchor;
        if (zipTo && (a==="harpoon_shot" || a==="harpoon_zip")) facing=yaw(diff(zipTo,b.location));
        if (s.flee) facing=yaw(s.flee.dir);
        if (a==="leap_backward" && s.leap?.dir) facing=yaw(scale(s.leap.dir,-1));
        if (a.startsWith("turn_")) {
            const from=b.getRotation().y;
            facing=from+((facing-from+540)%360-180)/Math.max(1,s.duration-t+1);
        }
        b.setRotation({x:0,y:facing});
        if (movement.includes(a)) {
            const visual=s.up?a:b.isInWater?"swim":b.isOnGround?a:b.getVelocity().y>0?"jump":"fall";
            if (s.visual!==visual) {
                b.setProperty("infected:pose",poses.indexOf(visual));
                s.visual=visual;
            }
        }
        if (s.flee && b.isOnGround) {
            if (t%4===0 && clearance(b,s.flee.dir,2.5)<2) {
                const turn=pickRun(s,s.flee.dir);
                if (!turn) return decide(s,d);
                s.flee.dir=turn;
            }
            b.applyImpulse(scale(s.flee.dir,KITE.fleeSpeed));
            if (t%5===0) sound(b,"infected.mutant.step",1.3,.8);
            if (t%4===0) fx(b,"minecraft:basic_smoke_particle");
            if (t>8 && d>=KITE.fleeUntil) return decide(s,d);
        } else if (movement.includes(a) && b.isOnGround) {
            const side=a==="strafe_left"?1:a==="strafe_right"?-1:0;
            // A moving reload lasts long enough to reach a wall or the edge of a platform.
            // Change only the gait so the upper clip and its release ticks stay intact.
            if (side && (t-1)%4===0) {
                const dir={x:f.z*side,y:0,z:-f.x*side};
                const safe=v=>{
                    if (clearance(b,v,2)<1.6) return false;
                    const rise=groundAt(b.dimension,add(b.location,scale(v,2)));
                    return rise!==null && rise>=-1 && rise<=1;
                };
                s.holdSide=!safe(dir);
                if (s.holdSide && safe(scale(dir,-1))) {
                    s.holdSide=false;
                    start(s,side>0?"strafe_right":"strafe_left",Math.max(1,s.duration-t));
                    tickUpper(s);
                    return;
                }
            }
            const speed=a==="run" ? 0.22:a==="walk" ? 0.135:a==="walk_backward"?-.19:0;
            if (!side || !s.holdSide) b.applyImpulse({x:f.x*speed+side*f.z*.165,y:0,z:f.z*speed-side*f.x*.165});
            if ((t-1)%(a==="run"?8:10)===0) sound(b,"infected.mutant.step",1.22,.68);
        }
        if (movement.includes(a)) tickUpper(s);
        if (a==="walk_backward" && t%5===0 && clearance(b,scale(f,-1),2)<1.6) {
            return start(s,openSide(s),Math.max(4,s.duration-t));
        }
        // Keep moving while aiming and reloading: back off if close, otherwise strafe the open side.
        if (DRIFTING.has(a) && b.isOnGround) {
            if (!s.drift || t%5===0 && clearance(b,s.drift,1.6)<1.2) {
                const back=scale(f,-1), left={x:f.z,y:0,z:-f.x}, right={x:-f.z,y:0,z:f.x};
                const options=(d<12?[back,left,right]:[left,right]).map(v=>[v,clearance(b,v,3)]);
                const open=options.filter(([,c])=>c>=2.5);
                s.drift=(open.length ? (d<12?open[0]:open[Math.floor(Math.random()*open.length)]) : options.sort((x,y)=>y[1]-x[1])[0])[0];
            }
            b.applyImpulse(scale(s.drift,KITE.drift));
        }
        if (releases[a]?.includes(t)) {
            s.unloaded=true;
            if (s.intercepted && a==="shoot_quick") s.intercepted=false;
            else launch(s,f);
        }
        if (melee[a] && t===melee[a][0]) {
            sound(b,"infected.mutant.sweep");
            if (length(delta)<5) {
                damage(b,s.target,melee[a][1],false);
                shove(s.target,f.x*melee[a][2],f.z*melee[a][2],.34);
                sound(b,"infected.mutant.stomp",1.25);
            }
            // The swing also catches small fry crowding in front (a pack of summoned Endermen).
            for (const e of b.dimension.getEntities({location:b.location,maxDistance:PEST.sweep})) {
                if (e.id===s.target.id || !pestSized(e) || !hostile(e,b)) continue;
                const to=diff(e.location,b.location), n=Math.hypot(to.x,to.z) || 1;
                if ((to.x*f.x+to.z*f.z)/n<.3) continue;
                damage(b,e,melee[a][1],false);
                shove(e,to.x/n*melee[a][2],to.z/n*melee[a][2],.34);
            }
        }
    }
    if (a==="marrow_snap") {
        if (t===4) laugh(s,"chuckle",.6);
        if (t===MARROW.snap-MARROW.slam) marrow.draw(b,s.target);
        if (t===MARROW.snap && s.target) marrow.rip(b,s.target);
    }
    if (a==="bolt_storm_loop" && t%3===0 && t<s.duration) stormShot(s);
    if (a==="harpoon_shot" && t===7) sound(b,"crossbow.loading.middle",.6,1.3);
    if (a==="harpoon_shot" && t===HARPOON_CFG.release && s.harpoon && s.target) fireHarpoon(s);
    updateHarpoon(s,a,t);
    const hooked=s.harpoon?.hooked;
    if (a==="harpoon_reel" && hooked) {
        const gap=hdist(hooked.location,b.location);
        if (gap<=HARPOON_CFG.reelStop && t>=4) return start(s,"harpoon_yank");
        if (gap>HARPOON_CFG.range+4) { dropHarpoon(s); return start(s,RELOAD); }
    }
    if (a==="harpoon_yank" && hooked) {
        if (t===HARPOON_CFG.liftTick) { steer(hooked,{x:0,y:.7,z:0}); sound(b,"infected.mutant.hurl",1.2,1.2); }
        if (t===HARPOON_CFG.slamTick) {
            const dim=b.dimension, at=hooked.location;
            damage(b,hooked,HARPOON_CFG.slamPower,false);
            steer(hooked,{x:0,y:-1.6,z:0});
            try { hooked.addEffect("slowness",30,{amplifier:4,showParticles:false}); } catch {}
            fxAt(dim,"infected:slam_dirt_impact",at);
            fxAt(dim,"minecraft:critical_hit_emitter",at);
            soundAt(dim,"infected.mutant.stomp",at,1.1,2);
            soundAt(dim,"dig.gravel",at,.7,1.6);
            soundAt(dim,"random.explode",at,1.4,.8);
            dropHarpoon(s);
            plantCharges(s,hooked);
            laugh(s,"cackle",1,true); // it lights the fuse and leaves laughing
        }
    }
    if (a==="harpoon_zip" && s.harpoon?.anchor) {
        const goal=diff(s.harpoon.anchor,b.location), gap=length(goal);
        if (t>=HARPOON_CFG.zipFrom && t<HARPOON_CFG.zipUntil && gap>2.2) {
            const k=Math.min(HARPOON_CFG.zipSpeed,gap*.5)/gap;
            steer(b,{x:goal.x*k,y:Math.max(.05,goal.y*k+.08),z:goal.z*k});
            if (t%4===0) sound(b,"armor.equip_chain",1.1,1.2);
        }
        if (t===HARPOON_CFG.zipUntil) { dropHarpoon(s); sound(b,"infected.mutant.landing",1.2,1.2); }
    }
    if (a==="bolt_storm_start") {
        if (t===6) sound(b,"random.click",.7,1.2);
        if (t===10) sound(b,"crossbow.loading.middle",1.3,1.1);
        if (t===14) sound(b,"random.click",.9,1.2);
    }
    if (a==="bolt_storm_loop" && t%12===6) fx(b,"minecraft:basic_smoke_particle");
    if (a==="charged_shot" && t===28) { fx(b,"minecraft:critical_hit_emitter"); sound(b,"crossbow.loading.end",.7,1.3); }
    if ((a==="aim" || a==="aim_hold") && s.ammo==="tnt" && t%4===0) fx(b,"minecraft:basic_flame_particle");
    if (a==="multi_shot" && (t===15 || t===21)) sound(b,"random.click",1.1,.8);
    if (a===RELOAD) {
        if (t===MOVE_FIRE.handoff) sound(b,"crossbow.loading.middle",.85);
        if (t===Math.min(s.duration,MOVE_FIRE.seat)) { sound(b,"random.click",.62,1.6); s.unloaded=false; }
    }
    if (a==="shoot_quick" && t===1) sound(b,"crossbow.loading.end",1.2,.8);
    if (s.age>=s.duration) decide(s,d);
}

world.afterEvents.entityHurt.subscribe(({hurtEntity:b,damage:amount,damageSource:source})=>{
    const s=states.get(b.id), by=source?.damagingEntity;
    try { if (s && by?.isValid() && by.id!==b.id) (s.grudge??=new Map()).set(by.id,system.currentTick); } catch {}
    if (amount<=1 || !s || !b.isValid() || s.paused || b.getProperty("infected:dying")) return;
    if (s.scatter || scatter(s,by,amount)) return;
    if (combat.protectedNow(b) || /^(hurt|knockback|stagger|recover)$/.test(s.action)) return;
    // Only a heavy hit breaks the storm; it then reloads after stagger.
    if (s.action==="bolt_storm_loop" && amount>=30 && combat.interrupt(b)) return start(s,"stagger");
    if (s.unloaded) return;
    if (movement.includes(s.action) || s.action==="combat_idle" || s.action==="idle_bone_crack") if (combat.interrupt(b)) start(s,amount>=30?"stagger":amount>=16?"knockback":"hurt");
});
// A won duel. It usually celebrates by itself as soon as the target is gone; otherwise after the current move.
cheers.set(ARCHER,(b,wait=CHEER_WAIT)=>{
    const s=states.get(b.id);
    if (!s || s.action==="victory") return;
    s.cheerBy=system.currentTick+wait;
    if (!s.target && !s.unloaded && /^(idle|combat_idle)/.test(s.action)) start(s,"victory");
});
// Kills earn the big cackle (the victory pose follows once the target is gone).
world.afterEvents.entityDie?.subscribe(({deadEntity,damageSource})=>{
    const killer=damageSource?.damagingEntity;
    if (!killer?.isValid() || killer.typeId!==ARCHER || deadEntity?.typeId===ARCHER) return;
    laugh(states.get(killer.id),"cackle",1,true);
});
// A ray can still cross an unloaded chunk between two available endpoints.
// Discard the stale attack and wait before looking for another target.
const retryAt=new Map();
function pause(id) {
    retryAt.set(id,system.currentTick+20);
    const s=states.get(id);
    if (s) {
        s.target=s.main=null;
        s.paused=true;
    }
}
system.runInterval(()=>{
    const seen=new Set();
    for (const b of loadedBosses(ARCHER)) {
        seen.add(b.id);
        try {
            const dim=b.dimension;
            if (system.currentTick < retryAt.get(b.id)) continue;
            if (!accessible(dim,b.location)) {
                pause(b.id);
                continue;
            }
            retryAt.delete(b.id);
            let s=states.get(b.id);
            if (!s) {
                s={boss:b,unloaded:false};
                // Entity properties survive world reloads, JS animation timers do not.
                setUpper(s,null);
                b.setProperty("infected:voice",0);
                states.set(b.id,s);
                if (!b.getProperty("infected:dying")) {
                    const fresh=b.getProperty("infected:emerging");
                    if (fresh) applyBossScaling(b);
                    start(s,fresh?"spawn":"idle");
                }
            }
            if (s.paused) {
                s.boss=b;
                if (!b.getProperty("infected:dying") && s.action!=="spawn") {
                    start(s,s.unloaded?RELOAD:"idle");
                }
                s.paused=false;
            }
            tickBoss(s);
        } catch (error) {
            if (chunkUnavailable(error)) pause(b.id);
            else warnOnce("Mutant Skeleton",error);
        }
    }
    for (const id of retryAt.keys()) if (!seen.has(id)) retryAt.delete(id);
    for (const [id,s] of states) if (!seen.has(id)) {
        dropHarpoon(s);
        marrow.clear(id);
        states.delete(id);
    }
    updateRings();
    marrow.tick();
    updateCharges();
    flushStormHits();
    holdPinned();
    for (const [id,shot] of bolts) {
        try {
            if (advance(shot)) continue;
        } catch (error) {
            if (!chunkUnavailable(error)) warnOnce("Mutant bolt",error);
        }
        bolts.delete(id);
        try { shot.bolt.remove(); } catch {}
    }
},1);

export function archerStats() { return `bolts ${bolts.size}, charges ${charges.size}, pinned ${pinned.size}, marked ${marrow.count()}`; }
