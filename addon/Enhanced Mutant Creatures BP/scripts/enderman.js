import { combat } from "./battle_sense.js";
import { cameraShake, loadedBosses, blockAt, terrainRay, warnOnce, decorativeFx, cheers, CHEER_WAIT } from "./runtime.js";
import { world, system, GameMode, EntityDamageCause } from "@minecraft/server";
import { arenaState, applyBossScaling, getDuelPartner, handleDuelDeath, held } from "./battle_tools.js";
import { ticks, POSES, LOOPS, CONTACTS, BLOWS, WARPS, GRIPS, PALM, TOSSES, LOOKS, CASTS, BEATS } from "./enderman_clips.js";
import { readRival } from "./rival_tells.js";
import { SENSE, away, meet, follow, feel, signs, incoming } from "./foe_sense.js";
import { flow } from "./fight_flow.js";

// Mutant Enderman. One full-body pose at a time (infected:pose). enderman_clips.js is generated
// from the model, so contact ticks and fist positions always follow the animations.
// Built for mob battles first: it hunts rival mobs before players, jumps between them and
// picks sweeping moves when it is surrounded. It also snatches
// smaller mobs and uses them as ammunition against its rivals, and tears
// blocks out of the ground to throw from afar. Spells answer crowds and distance. Enough
// damage makes it flinch, stagger, guard or fall stunned, and it cannot stand water. It
// transforms at two health thresholds. A fatal hit starts its death scene (entity event infected:start_dying).
const ENDERMAN="infected:mutant_enderman";

// --- balance -------------------------------------------------------------------------------
// power, radius around the contact point, blocks of knockback, lift. A list of these has one entry per blow.
export const MELEE={ jab_lower:[9,1.5,2,.2], punch_upper:[18,1.8,7,.4], double_punch:[24,1.8,9,.5], backhand:[18,1.8,8,.4],
    uppercut:[20,1.9,4,.95], claw_swipe:[17,1.8,5,.35], hammer_fist:[30,2.8,8,.65], stomp:[16,2.8,5,.5], kick:[20,1.8,10,.45],
    quad_barrage_start:[5,1.6,.5,.08], quad_barrage_loop:[5,1.6,.5,.08], quad_barrage_finish:[[5,1.6,.5,.08],[30,2.1,11,.55]],
    cross_slash:[26,2.2,8,.5], four_arm_slam:[38,4.2,9,.8], spinning_lariat:[[12,2,1.2,.15],[18,2,10,.55]],
    rising_combo:[[9,1.6,1,.12],[9,1.6,1,.12],[24,2.2,3,1.15]], crusher_clap:[32,2.2,4,.4],
    ground_pummel:[[12,2.6,1,.15],[12,2.6,1,.15],[16,3,1,.2],[24,3.4,8,.6]], combo_finisher:[36,2.2,14,.6],
    teleport_strike:[22,1.9,7,.4], teleport_uppercut:[22,2,3,1.1], teleport_slam:[34,4,9,.7],
    teleport_chain:[[16,1.9,1.5,.2],[16,1.9,1.5,.2],[28,3.2,9,.6]], teleport_fakeout:[24,2.1,8,.45] };
// It opens from START blocks away and steps in during the windup until STAND blocks away.
export const REACH={ start:5.5, stand:3.6, drop:9, lunge:.32, run:10 };
export const COMBOS=[["punch_upper_right"],["punch_upper_left"],["kick"],["hammer_fist"],["double_punch"],
    ["jab_lower_right","jab_lower_left","punch_upper_right"],["jab_lower_left","jab_lower_right","uppercut_left"],
    ["claw_swipe_right","claw_swipe_left"],["backhand_left","backhand_right"],["backhand_right","kick"],
    ["stomp_left","hammer_fist"],["stomp_right","double_punch"],["jab_lower_left","uppercut_right"],["teleport_fakeout"]];
// Four-arm signature moves. "quad_barrage_loop" is repeated BARRAGE times.
export const SIGNATURES=[["quad_barrage_start","quad_barrage_loop","quad_barrage_finish"],["cross_slash"],["four_arm_slam"],["spinning_lariat"],
    ["rising_combo"],["crusher_clap"],["ground_pummel"],["jab_lower_right","cross_slash","combo_finisher"],
    ["claw_swipe_right","claw_swipe_left","combo_finisher"],["crusher_clap","four_arm_slam"]];
// Signature moves never come twice in a row.
const BARRAGE=[2,4];
// Signature moves that clear a crowd, and how likely it is to pick one with CROWD fighters around it.
const SWEEPS=/^(spinning_lariat|four_arm_slam|ground_pummel|cross_slash|crusher_clap)$/, CROWD=3, SWEEP=.65;
// What follows teleport_out. The chain visits a different enemy with each of its three blows.
export const BLINKS=[["teleport_strike"],["teleport_uppercut"],["teleport_slam"],["teleport_chain","teleport_recover"],
    ["teleport_behind","cross_slash"],["teleport_behind","backhand_left","backhand_right"]];
// The director: rounds of close combat and rounds from afar take turns, and each begins with a teleport to where it wants to be.
// melee/ranged: attacks per round (least, most), time: ticks after which the turn passes anyway. stale: how much rarer an attack
// gets each time it was shown, so a fight works its way through everything it can do. from: distance at which it opens from afar.
export const SHOW={ melee:[4,5], ranged:[2,2], time:360, stale:3, from:14, strafe:.1 };
// Ticks between teleports, chance to dodge a hit and its cooldown.
// range: how far it hops between enemies. counter: how far away a shooter can be for it to blink over and strike back.
export const WARP={ rest:40, dodge:.18, dodgeRest:140, range:28, counter:46 };
// Blocks from the target that each clip appears at.
const ARRIVE={ teleport_strike:3.6, teleport_uppercut:3, teleport_slam:3, teleport_chain:3.4, teleport_behind:4, teleport_in:8 };
// Arriving with an attack in mind, it does not finish these clips: ticks until it is solid again and moves on.
const QUICK={ teleport_behind:8, teleport_in:10 };
// Grabs. maxHp: anything tougher is too big to hold. range: how close prey must be. A held victim is only worn down
// to its last health point, so there is always somebody left to throw. burden: damage that makes it let go.
export const GRAB={ chance:.3, snatch:.3, rest:160, range:6.5, maxHp:150, catch:1.6, burden:70, crush:8, punch:12, slam:[14,30], dirt:16, fling:16 };
// The flying victim: blocks per tick, how far it can be thrown, damage to whoever it hits, to those around them and to itself.
export const THROW={ speed:1.15, from:7, range:28, hit:30, splash:16, radius:2.6, self:20, travel:7, lift:.55, drop:24, rise:1.3 };
// Torn-out blocks. range: how far it throws. shard: crushed block, a short shotgun blast.
// sore: damage taken while loading that makes it raise the blocks as a shield; shatter: damage that breaks the shield.
// Choose a visual replica from the surface under each hand.
export const BLOCK={ range:28, single:30, volley:15, splash:8, radius:1.8, speed:1.5, gravity:.05,
    shard:22, cone:8, bash:12, sore:20, shatter:45 };
// Ender and void spells. range: how far away a target can be.
export const VOID={ range:26,
    blast:{ power:36, splash:14, radius:3, speed:1.25, turn:.05 }, bolt:{ power:9, splash:0, radius:0, speed:1.5, turn:.12 },
    beam:{ power:6, every:5, reach:28, width:.7, turn:2.4 },             // pierces everyone in line
    pull:{ reach:16, angle:42, step:.5, stop:3.2 }, push:{ power:14, radius:8, travel:12, lift:.6 },
    vortex:{ radius:8, step:.34, power:3, every:10, collapse:28, core:5, loops:3 },
    scream:{ power:9, radius:11, slow:50 }, nova:{ power:46, radius:9, travel:12, lift:.75 },
    minions:{ each:3, most:4 }, boss:.4 };                               // boss: how strongly pulls move rival bosses
// Damage reactions. Damage fills poise, which drains by decay per tick; weak hits (below small) count less, so a pack of
// zombies cannot keep it staggered. rest: ticks before it can be staggered again. Filling it again within relapse ticks
// escalates: light stagger, heavy stagger, stun. One huge blow (heavy) skips the first step. spell/nova: damage that breaks a spell while it is being prepared.
export const POISE={ decay:.2, small:6, light:55, heavy:110, rest:140, flinch:8, flinchRest:60, blast:10, spell:60, nova:80, relapse:900, stunRest:900, loops:2 };
// Extra damage taken while it is open.
export const WEAK={ stun_start:1.5, stun_loop:1.5, guard_break:1.35, stagger_heavy:1.25, spell_break:1.25 };
// from: poise at which it may raise its arms. shatter: damage (after the guard's own reduction) that breaks through.
export const GUARD={ chance:.35, from:22, rest:280, rounds:[2,4], shatter:45, power:22, reach:6.5, travel:9, angle:75 };
// Reading opponents: foe_sense.js works on any mob of any add-on, rival_tells.js knows more about our own bosses. big: health
// from which a mob gets watched (its target always is). Per phase: notice: chance to see through an attack, late: reaction ticks,
// worthy: damage of an attack it takes fully seriously and breaks off its own blow for. rest: ticks between two evasions, shotRest: of projectiles, safe: blocks it backs off from a blast. punish: chance to use an opening, least: shortest
// one worth it, spell: one long enough for a spell, strike: ticks between two blinks into an opening.
export const READ={ sight:46, big:80, late:[4,3,2], notice:[.45,.6,.75], rest:[90,70,50], shotRest:[45,38,30], safe:13, worthy:25, punish:[.6,.8,.95], least:10, strike:120 };
// Choosing a blow: it weighs damage against time and how often each clip has landed lately. top: how many good options it
// still picks from at random, sharp: how strongly it prefers the best, stale: weight of a recently used one, learn/forget: how fast it adapts.
export const PICK={ top:14, sharp:1.5, stale:.35, recent:4, odds:.8, learn:.35, forget:.04, quick:12 };
// Blows of other bosses shove it back but rarely lift it: cap is the upward speed it lets through. A blow of at least
// toss sends it flying for real, at most every rest ticks, and with chance blink it teleports out of the fall to strike back.
export const BRACE={ cap:.12, toss:.55, rest:420, blink:.6 };
// It hits rival bosses harder the bigger they are: up to 1+bonus times against anything with "to" health or more.
export const GIANT={ from:500, to:1800, bonus:.65 };
// It plays with a rival boss it is clearly beating: once its health fraction leads by this much, its blows deal power times
// their damage, so that the fight lasts long enough to show everything. Players and small mobs never get this.
export const TOY={ lead:.12, power:.6 };
export const WATER={ power:5, spare:100, rest:100 };  // damage per second, never below spare health
// Phases: health fractions at which it transforms, then per phase: damage, cooldown factor, ticks between attacks, chance
// of a signature move and resistance to staggers. follow: chance in the last phase to blink straight into another attack.
export const RAGE={ at:[.6,.3], damage:[1,1.2,1.4], rest:[.9,.7,.5], beat:[5,4,3], tough:[1,1.1,1.25], follow:.4, followRest:80,
    roar:{ power:16, radius:9, travel:9, lift:.5 }, awaken:{ power:30, radius:11, travel:11, lift:.7 } };
const rest=(s,n)=>Math.round(n*RAGE.rest[s.phase]);
// Between combo hits the victim is only knocked as far as the next lunge covers.
const LINK={ travel:2.5, lift:.22 };
const FLURRY={ creep:.14, turn:4 }; // blocks and degrees per tick while blows are already landing
const RECOVER=.3;    // chance that a combo ends in the long opening for the player
const SIGHT={ see:48, chase:64, lose:96 }; // blocks: notice anyone, follow whoever hurt it, give up on whoever it is fighting
const FOE={ player:60, fauna:120, grudge:-12, keep:-5, memory:200 };

// --- pose sets -----------------------------------------------------------------------------
const loops=new Set(LOOPS);
const FIDGETS=POSES.filter(p=>p.startsWith("idle_"));
const CALM=new Set(["idle",...FIDGETS,"walk","walk_start","walk_stop"]);
const AIR=new Set(["jump","fall"]);
// blocks per tick, and blocks per gait cycle for footfalls
const GAIT={ walk:[.055,1.75], walk_start:[.03,1.75], walk_stop:[.02,1.75], run:[.27,3], run_start:[.16,3], run_stop:[.07,3],
    combat_walk:[.1,1.5], walk_backward:[-.08,1.375], strafe_left:[.06,.875], strafe_right:[.06,.875] };
const statsOf=clip=>MELEE[clip.replace(/_(left|right)$/,"")];
// Attacks that pound the ground, with the strength of their camera shake.
const QUAKES={ hammer_fist:.4, stomp_left:.25, stomp_right:.25, four_arm_slam:.65, ground_pummel:.3, teleport_slam:.6, teleport_chain:.45 };
const CRIES={ quad_barrage_start:9, four_arm_slam:12, spinning_lariat:9, combo_finisher:12, teleport_in:5, teleport_slam:3 };
const HIDDEN=new Set(["teleport_out","teleport_dodge"]);
const REACT=/^(hurt_|stagger_|knockback|stun_|guard_|spell_break|water_hurt)/;
const DODGEABLE=/^(combat_idle|combat_walk|walk_backward|strafe_left|strafe_right|run|run_start)$/;
const states=new Map(), launches=new Map(), thrown=new Map(), rocks=new Map(), bolts=new Map(), pools=new Map();

// --- maths and world helpers ---------------------------------------------------------------
const choose=list=>list[Math.floor(Math.random()*list.length)];
const diff=(a,b)=>({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
const scale=(v,k)=>({x:v.x*k,y:v.y*k,z:v.z*k});
const add=(a,b)=>({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
const length=v=>Math.hypot(v.x,v.y,v.z);
const hdist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const wrap=a=>((a+540)%360+360)%360-180;
const DEG=180/Math.PI;
const yaw=v=>-Math.atan2(v.x,v.z)*DEG;
const heading=b=>{ const r=b.getRotation().y/DEG; return {x:-Math.sin(r),y:0,z:Math.cos(r)}; };
const rotate=(v,deg)=>{ const r=deg/DEG, c=Math.cos(r), n=Math.sin(r); return {x:v.x*c-v.z*n,y:0,z:v.x*n+v.z*c}; };
// [right, up, forward] model units to world
function bodyPoint(b,[r,u,fw]) {
    const f=heading(b);
    return {x:b.location.x+(f.x*fw-f.z*r)/16,y:b.location.y+u/16,z:b.location.z+(f.z*fw+f.x*r)/16};
}
const centre=e=>add(e.location,scale(diff(e.getHeadLocation(),e.location),.6));
// Sounds come from the bank in sounds/sound_definitions.json (see scripts/render_enderman_audio.py); a name with a dot is vanilla.
function noise(dim,name,at,pitch=1,volume=1) {
    try { dim.playSound(name.includes(".")?name:"infected.mutant."+name,at,{pitch:pitch*(.95+Math.random()*.1),volume}); } catch {}
}
const cry=(s,name,pitch,volume)=>noise(s.boss.dimension,name,s.boss.location,pitch,volume);
// It has one throat: rank and ticks of each voice. A weaker voice never cuts into a stronger one.
const VOICES={ ender_idle:[0,34], ender_growl:[1,26], ender_effort:[2,10], ender_hurt:[3,12], ender_pain:[4,22], ender_scream:[5,26], ender_roar:[6,50], ender_death:[7,72] };
const MURMUR=[160,200]; // ticks of silence before it murmurs: least, extra; halved in a fight
function voice(s,name,pitch,volume) {
    const [rank,length]=VOICES[name], now=system.currentTick;
    if (now<s.hush && (rank<s.rank || rank===s.rank && now<s.spoke+8)) return;
    Object.assign(s,{rank,spoke:now,hush:now+length,murmur:now+Math.floor((MURMUR[0]+Math.random()*MURMUR[1])*(s.engaged?.5:1))});
    cry(s,name,pitch,volume);
}
function fx(dim,name,at) { try { if (decorativeFx(arenaState.effects,dim,name,at)) dim.spawnParticle(name,at); } catch {} }
function shake(s,power,time) {
    const {dimension:dim,location}=s.boss;
    for (const p of dim.getEntities({type:"minecraft:player",location,maxDistance:14}))
        try { cameraShake(p,`camerashake add @s ${power} ${time} positional`); } catch {}
}
const chunkUnavailable=error=>error?.name==="LocationInUnloadedChunkError" || String(error).startsWith("LocationInUnloadedChunkError:");
function accessible(dim,p) {
    try { return blockAt(dim,p)!==undefined; }
    catch (error) { if (chunkUnavailable(error)) return false; throw error; }
}
function wall(dim,from,dir,reach) {
    const hit=terrainRay(dim,from,dir,{maxDistance:reach,includePassableBlocks:false});
    return hit ? length(diff(add(hit.block.location,hit.faceLocation),from)) : reach;
}
// Probed above a one-block step, which it walks straight over.
const clearance=(b,dir,reach)=>Math.min(...[1.6,3.4,4.8].map(h=>wall(b.dimension,add(b.location,{x:0,y:h,z:0}),dir,reach)));
// Height change of the standable surface at p (+1..-4), or null over a pit or lava.
function groundAt(dim,p) {
    const x=Math.floor(p.x), y=Math.floor(p.y), z=Math.floor(p.z);
    for (let dy=1;dy>=-4;dy--) {
        const below=blockAt(dim,{x,y:y+dy-1,z}), at=blockAt(dim,{x,y:y+dy,z});
        if (!below || !at || below.typeId?.includes("lava") || at.typeId?.includes("lava")) return null;
        if (below.isAir===false && below.isLiquid!==true && at.isAir!==false) return dy;
    }
    return null;
}

// --- targets -------------------------------------------------------------------------------
function hostile(e,owner) {
    if (!e?.isValid() || e.id===owner.id || !combat.allowed(owner,e) || (e.typeId===ENDERMAN && !combat.mirror(owner,e)) || e.typeId==="infected:ender_minion" || e.typeId==="minecraft:tnt" || e.getProperty?.("infected:dying")) return false;
    if (e.typeId==="minecraft:player" && [GameMode.creative,GameMode.spectator].includes(e.getGameMode())) return false;
    return !e.getComponent("minecraft:type_family")?.hasTypeFamily("inanimate") && e.getComponent("minecraft:health")?.currentValue>0;
}
const near=(b,r)=>b.dimension.getEntities({location:b.location,maxDistance:r,excludeFamilies:["inanimate"]}).filter(e=>hostile(e,b));
const fighter=e=>e.typeId==="minecraft:player" || e.getComponent("minecraft:health").effectiveMax>=60 || !!e.getComponent("minecraft:type_family")?.hasTypeFamily("monster");
const angry=(s,e)=>system.currentTick-(s.grudge.get(e.id) ?? -Infinity)<FOE.memory;
// Enemies worth teleporting to or sweeping: only the partner in a duel, and players only if they are part of the fight.
function fair(s,e) {
    const duel=getDuelPartner(s.boss.id);
    return duel?e.id===duel:e.typeId!=="minecraft:player" || e.id===s.target?.id || angry(s,e);
}
const rivals=(s,r)=>near(s.boss,r).filter(e=>fighter(e) && fair(s,e));
// Same taste as the other bosses: rival mobs first, then players, harmless animals last.
function appeal(s,e,duel) {
    if (e.id===duel) return -1000;
    const max=e.getComponent("minecraft:health").effectiveMax, grudge=angry(s,e);
    return length(diff(e.location,s.boss.location))-Math.min(10,max/60)+(e.typeId==="minecraft:player"?FOE.player:grudge || fighter(e)?0:FOE.fauna)
        +(grudge?FOE.grudge:0)+(e.id===s.target?.id?FOE.keep:0);
}
function acquire(s) {
    const b=s.boss, duel=getDuelPartner(b.id);
    if (combat.teams.has(b.id)) {
        const foe=combat.rival(b);
        return foe && accessible(b.dimension,foe.location)?foe:null;
    }
    const partner=duel && world.getEntity?.(duel);
    if (partner && hostile(partner,b) && partner.dimension.id===b.dimension.id && hdist(partner.location,b.location)<96 && accessible(b.dimension,partner.location)) return partner;
    let best=null, low=Infinity;
    const list=near(b,SIGHT.chase), now=s.engaged && s.target && !lost(s)?s.target:null; // two giants can fling each other a long way
    for (const e of now && !list.some(o=>o.id===now.id)?[...list,now]:list) {
        if (e.id!==now?.id && hdist(e.location,b.location)>SIGHT.see && e.id!==duel && !angry(s,e)) continue;
        const score=appeal(s,e,duel);
        if (score<low && accessible(b.dimension,e.location)) { low=score; best=e; }
    }
    return best;
}
const lost=s=>!hostile(s.target,s.boss) || s.target.dimension.id!==s.boss.dimension.id || hdist(s.target.location,s.boss.location)>combat.leash(s.boss,SIGHT.lose) ||
    !accessible(s.boss.dimension,s.target.location);

// --- damage --------------------------------------------------------------------------------
// Knockback lands one tick after the damage, or vanilla's own knockback would overwrite it.
// Rival mobs steer themselves and would cancel a single impulse, so they are also carried
// along the whole distance in collision-checked steps.
function launch(e,dir,travel,lift) {
    travel*=combat.weight(e); lift*=combat.weight(e);
    if (held.has(e.id) || thrown.has(e.id)) return;
    const old=launches.get(e.id);
    if (old && old.travel-old.step*old.stride>travel) return;
    const steps=Math.max(4,Math.round(travel*1.25));
    launches.set(e.id,{e,dir,travel,lift,steps,stride:travel/steps,step:0,due:system.currentTick+1,from:null});
    combat.fling(e,dir.x,dir.z,travel);
}
function carryLaunch(l) {
    const {e,dir,travel,lift}=l;
    if (!e.isValid()) return false;
    if (!l.from) {
        const wait=combat.stopped(e); // hit-stop: it flies once the freeze is over
        if (wait) { l.due=system.currentTick+wait; return true; }
        l.from={...e.location}; l.dim=e.dimension.id;
        if (e.typeId==="minecraft:player") {
            try { e.applyKnockback({x:dir.x*travel/6,z:dir.z*travel/6},lift); }
            catch { e.applyKnockback(dir.x,dir.z,travel/6,lift); }
            return false;
        }
        const v=Math.min(1.5,travel/8);
        e.clearVelocity();
        e.applyImpulse({x:dir.x*v,y:lift,z:dir.z*v});
        return travel>1;
    }
    const p=e.location, d=diff(p,l.from), gone=d.x*dir.x+d.z*dir.z;
    if (e.dimension.id!==l.dim || length(d)>travel+6 || gone<-1.5) return false; // it moved by other means
    const gap=++l.step*l.stride-gone;
    if (gap>.05) {
        const k=Math.min(l.stride*1.25,gap);
        if (!e.tryTeleport({x:p.x+dir.x*k,y:p.y,z:p.z+dir.z*k},{checkForBlocks:true,keepVelocity:true})) return false;
    }
    return l.step<l.steps;
}
function updateLaunches() {
    for (const [id,l] of launches) {
        if (system.currentTick<l.due) continue;
        try { if (carryLaunch(l)) continue; } catch {}
        if (launches.get(id)===l) launches.delete(id);
    }
}
// Bedrock drops weaker hits for ~10 ticks after damage, so barrage jabs are pooled per victim
// across that window. Every other blow lands at once and takes the pool along.
const WINDOW=10;
const vigour=e=>{ const h=e.getComponent("minecraft:health"); return h?h.currentValue/h.effectiveMax:0; };
const mercy=(b,e)=>e.typeId!=="minecraft:player" && huge(e) && vigour(b)-vigour(e)>TOY.lead?TOY.power:1;
function might(e) {
    const max=(e.getComponent("minecraft:health")?.effectiveMax ?? 0)/Math.max(1,arenaState.hpMultiplier);
    return e.typeId==="minecraft:player"?1:1+GIANT.bonus*clamp((max-GIANT.from)/(GIANT.to-GIANT.from),0,1);
}
function harm(b,e,power,light,feedback=true) {
    const key=b.id+"|"+e.id, pool=pools.get(key);
    if (pool && light) { pool.amount+=power; return; }
    pools.set(key,{b,e,amount:0,due:system.currentTick+WINDOW});
    combat.strike(b,e,(power+(pool?.amount ?? 0))*arenaState.damageMultiplier*RAGE.damage[states.get(b.id)?.phase ?? 0]*might(e)*mercy(b,e),{damagingEntity:b,cause:EntityDamageCause.entityAttack},feedback);
}
function flushPools() {
    for (const [id,{b,e,amount,due}] of pools) {
        if (system.currentTick<due) continue;
        pools.delete(id);
        try { if (amount>0 && e.isValid() && b.isValid()) harm(b,e,amount,false,false); } catch {}
    }
}
// Bosses of any add-on: tough enough to resist pulls, and as wide as their height suggests.
const huge=e=>e.typeId.startsWith("infected:mutant_") || e.typeId!=="minecraft:player" && e.getComponent("minecraft:health").effectiveMax>=GRAB.maxHp;
const girth=e=>{ if (e.typeId.startsWith("infected:")) return .9; const h=e.getHeadLocation().y-e.location.y; return h<2.2?.3:Math.min(1.8,h*.24); };
// Distance from a point to a victim's upright body.
function bodyGap(e,p) {
    const y=clamp(p.y,e.location.y,e.getHeadLocation().y);
    return Math.hypot(e.location.x-p.x,y-p.y,e.location.z-p.z)-girth(e);
}
// Sweep from the torso to each fist so point-blank victims are hit too. One hit per victim per blow.
function strike(s,points,[power,radius,travel,lift]) {
    const b=s.boss, f=heading(b), linked=!!s.queue[0] && !!statsOf(s.queue[0]), light=s.action.startsWith("quad_barrage") && power<10;
    if (linked) { travel=Math.min(travel,LINK.travel); lift=Math.min(lift,LINK.lift); }
    for (const e of near(b,10)) {
        if (s.struck.has(e.id)) continue;
        const reached=points.some(p=>{
            const to=bodyPoint(b,[p[0],Math.min(p[1],32),p[2]]), from={x:b.location.x,y:to.y,z:b.location.z};
            return [.35,.6,.8,1].some(k=>bodyGap(e,add(from,scale(diff(to,from),k)))<=radius);
        });
        if (!reached) continue;
        s.struck.add(e.id);
        s.tally[s.tally.length-1]=true;
        harm(b,e,power,light);
        const out={...diff(e.location,b.location),y:0}, n=length(out);
        launch(e,s.action==="spinning_lariat" && n>.1?scale(out,1/n):f,travel,lift);
        fx(b.dimension,"infected:slam_fist_impact",centre(e));
        cry(s,"ender_hit",1,1.3);
    }
}
function swing(s,t) {
    const stats=statsOf(s.action);
    if (!stats) return;
    const blows=BLOWS[s.action], quake=QUAKES[s.action];
    if (t===CRIES[s.action]) voice(s,"ender_scream",1.05,2);
    if (t===blows[0]-10) voice(s,"ender_effort",1,1.4);
    if (blows.some(n=>t===Math.max(1,n-3))) cry(s,"ender_swing",1,1.5);
    const row=CONTACTS[s.action].find(r=>r[0]===t);
    if (!row) return;
    const fresh=blows.includes(t), blow=blows.filter(n=>n<=t).length-1;
    if (fresh) { s.struck=new Set(); s.tally.push(false); }
    strike(s,row.slice(1),Array.isArray(stats[0])?stats[blow]:stats);
    if (!fresh) return;
    if (quake && !(s.action==="teleport_chain" && blow<2)) {
        for (const p of row.slice(1)) fx(s.boss.dimension,"infected:slam_dirt_impact",{...bodyPoint(s.boss,p),y:s.boss.location.y+.1});
        cry(s,"ender_slam",1,2);
        shake(s,quake,.35);
    } else if (s.action==="crusher_clap") { cry(s,"ender_guard",.7,2); cry(s,"ender_hit",.8,1.8); shake(s,.35,.3); }
    else if (s.struck.size) shake(s,s.action==="combo_finisher"?.5:.18,.2);
}

// --- movement ------------------------------------------------------------------------------
function drive(b,x,z,lift=0) {
    const v=b.getVelocity();
    b.applyImpulse({x:x-v.x,y:lift,z:z-v.z});
}
function face(b,want,rate) {
    const from=b.getRotation().y;
    b.setRotation({x:0,y:wrap(from+clamp(wrap(want-from),-rate,rate))});
}
// Pick an open lane toward the goal; impulses do not pathfind.
function lane(b,dir) {
    let best=null, top=-Infinity;
    for (const angle of [0,28,-28,55,-55,85,-85]) {
        const v=rotate(dir,angle), free=clearance(b,v,4);
        if (free<1.7 || groundAt(b.dimension,add(b.location,scale(v,1.8)))===null) continue;
        const score=free-Math.abs(angle)/30;
        if (score>top) { top=score; best=v; }
    }
    return best;
}
function walkOn(s,dir,speed) {
    const b=s.boss;
    if (!b.isOnGround && !b.isInWater) return;
    if (s.age%4===1 || s.way===undefined) s.way=lane(b,dir);
    if (!s.way) {
        if (CALM.has(s.action)) s.duration=s.age;
        return drive(b,0,0);
    }
    const step=wall(b.dimension,add(b.location,{x:0,y:.5,z:0}),s.way,1.9)<1.9 && groundAt(b.dimension,add(b.location,scale(s.way,1.8)))===1;
    if (step) s.hop=system.currentTick;
    drive(b,s.way.x*speed,s.way.z*speed,step?.42:0);
}
function footfalls(s,stride) {
    const at=s.boss.location, last=s.last ?? at;
    s.last={...at};
    s.walked+=Math.min(1.5,hdist(at,last));
    if (s.walked<stride/2) return;
    s.walked=0;
    cry(s,"ender_step",1,1.1);
    fx(s.boss.dimension,"infected:slam_dirt_crumble",at);
}
const smooth=u=>u*u*(3-2*u);
function moveBody(s,d) {
    const a=s.action, b=s.boss, t=s.age, gait=GAIT[a];
    if (a.startsWith("turn_")) { // the clip's feet counter-rotate against exactly this yaw
        const parts=a==="turn_180"?2:1, side=a==="turn_right"?90:-90, at=k=>{ const u=k/ticks[a]*parts, n=Math.min(parts-1,Math.floor(u)); return side*(n+smooth(Math.min(1,u-n))); };
        return b.setRotation({x:0,y:wrap(b.getRotation().y+at(Math.min(t,ticks[a]))-at(Math.min(t-1,ticks[a])))});
    }
    const f=s.target && d>.05 ? scale({...diff(s.target.location,b.location),y:0},1/d) : heading(b);
    if (gait) {
        const dir=CALM.has(a)?s.wander ?? heading(b):f, side=a==="strafe_left"?1:a==="strafe_right"?-1:0;
        const go=side?{x:f.z*side,y:0,z:-f.x*side}:gait[0]<0?scale(dir,-1):dir;
        walkOn(s,go,Math.abs(gait[0]));
        if (a==="run" || a==="combat_walk") { // counts how long the chase has made no headway
            if (d<s.closest-.5) { s.closest=d; s.jam=0; } else s.jam++;
        }
        face(b,yaw(side || gait[0]<0 || a==="combat_walk" ? f : s.way || dir),9);
        return footfalls(s,gait[1]);
    }
    if (REACT.test(a)) {
        if (s.shove && t<=8) { // pushed back, but never off a ledge or into a wall
            const v=s.shove, k=v.power*(1-t/9);
            if (b.isOnGround && clearance(b,v,2.4)>2 && groundAt(b.dimension,add(b.location,scale(v,1.8)))!==null) drive(b,v.x*k,v.z*k);
        }
        if (t>=8) s.shove=null; // the clips that follow stay put
        if (s.target && a.startsWith("guard_") && a!=="guard_break" && !(a==="guard_counter" && t>=BEATS[a][0])) face(b,yaw(f),9);
        return;
    }
    if (!s.target) return;
    if (a==="grab_reach") { // lunge until the prey is where the hand will be
        const e=s.prey;
        if (!e?.isValid() || t>10) return;
        const to={...diff(e.location,b.location),y:0}, n=length(to)||1, v=scale(to,1/n);
        face(b,yaw(v),14);
        if (b.isOnGround && n>4.6 && clearance(b,v,2.4)>2 && groundAt(b.dimension,add(b.location,scale(v,1.8)))!==null) { const go=Math.min(.34,n-4.6); drive(b,v.x*go,v.z*go); }
        return;
    }
    if (s.grab) { // turn the captive toward whoever is next
        const foe=[s.mark,s.target].find(e=>e?.isValid() && e.id!==s.grab.victim.id);
        if (foe && (a==="grab_lift"?t>6:!/slam|throw/.test(a) || t<GRIPS[a][0])) face(b,yaw(diff(foe.location,b.location)),12);
        return;
    }
    if (a.startsWith("block_")) {
        const foe=s.aim ?? s.target, last=TOSSES[a]?.[TOSSES[a].length-1][0] ?? Infinity;
        if (foe?.isValid() && t<last && a!=="block_release") face(b,yaw(diff(foe.location,b.location)),12);
        return;
    }
    if (SPELL.test(a)) {
        const rows=CASTS[a], at=s.well ?? (s.aim ?? s.target)?.location, beam=a==="void_beam_loop";
        if (at && (beam || a.endsWith("_loop") || t<(rows?.[rows.length-1][0] ?? 0))) face(b,yaw(diff(at,b.location)),beam?VOID.beam.turn:10);
        return;
    }
    if (a==="combat_idle" || a==="aggro") return face(b,yaw(f),7);
    const blows=BLOWS[a];
    if (!blows) return;
    // Track and step in during each windup, then commit just before contact.
    // Barrages and the lariat keep creeping after the target while they hit.
    const started=t>=blows[0]-2, flurry=started && (/^quad_barrage_(start|loop)$/.test(a) || a==="spinning_lariat" && t<CONTACTS[a][CONTACTS[a].length-1][0]);
    if (!flurry && !blows.some(n=>t<n-2)) return;
    face(b,yaw(f),started?FLURRY.turn:9);
    if (b.isOnGround && d>REACH.stand && d<REACH.drop && clearance(b,f,2.4)>2 && groundAt(b.dimension,add(b.location,scale(f,1.8)))!==null) {
        const go=Math.min(started?FLURRY.creep:REACH.lunge,d-REACH.stand);
        drive(b,f.x*go,f.z*go);
    }
}

// --- teleports -----------------------------------------------------------------------------
// A dry standing spot around e with headroom and nothing solid in between, behind it if possible.
function landing(s,e,clip,away=ARRIVE[clip]) {
    const dim=s.boss.dimension, foe=e.location, room=clip==="teleport_slam"?12:4.2, dist=away+(girth(e)>.3?girth(e):0), back=scale(heading(e),-1);
    for (const angle of [0,35,-35,70,-70,110,-110,150,-150,180]) {
        const v=rotate(back,angle), p={x:foe.x+v.x*dist,y:foe.y+2.5,z:foe.z+v.z*dist};
        if (!accessible(dim,p) || wall(dim,{...foe,y:foe.y+1.2},v,dist)<dist) continue;
        const spot=foothold(dim,p,7,room);
        if (spot) return spot;
    }
    return null;
}
// Dry ground with headroom below p.
function foothold(dim,p,depth,room) {
    const floor=terrainRay(dim,p,{x:0,y:-1,z:0},{maxDistance:depth,includePassableBlocks:false});
    if (!floor) return null;
    const spot={x:p.x,y:floor.block.location.y+1,z:p.z};
    if (spot.y>p.y || blockAt(dim,spot)?.isLiquid!==false) return null;
    return [[0,0],[.9,.9],[.9,-.9],[-.9,.9],[-.9,-.9]].every(([x,z])=>wall(dim,{x:spot.x+x,y:spot.y+1.05,z:spot.z+z},{x:0,y:1,z:0},room)>=room)?spot:null;
}
// Nearest way out of the water.
function shore(b) {
    const dim=b.dimension, o=b.location;
    for (const r of [4,7,10,14,18,23]) for (let i=0;i<12;i++) {
        const p={x:o.x+r*Math.cos(i*Math.PI/6),y:o.y+9,z:o.z+r*Math.sin(i*Math.PI/6)};
        if (!accessible(dim,p) || blockAt(dim,p)?.isAir===false) continue;
        const spot=foothold(dim,p,14,4.2);
        if (spot && blockAt(dim,{...spot,y:spot.y-1})?.typeId?.includes("lava")!==true) return spot;
    }
    return null;
}
// Move while the body is invisible. Without a free spot it reappears where it was.
function warp(s,clip,e) {
    const b=s.boss, dim=b.dimension, from={...b.location}, spot=s.flee ?? (e && landing(s,e,clip));
    s.flee=null;
    fx(dim,"infected:ender_warp",from);
    s.warpReady=system.currentTick+rest(s,WARP.rest);
    if (!spot) { cry(s,"ender_warp_in",1,1.8); return false; }
    const path=diff(spot,from), n=Math.min(8,Math.floor(length(path)/2.5));
    for (let i=1;i<=n;i++) fx(dim,"infected:ender_trail",add(from,scale(path,i/(n+1))));
    if (e && !s.demo && system.currentTick>=(s.echoReady??0) &&
        (s.phase>0 || combat.observe(b,e)?.ranged) && length(path)>3) {
        // A false tell at the old position masks the real flank. The echo
        // cannot hit, be targeted by our AI, or persist after the short timer.
        s.echoReady=system.currentTick+160;
        try {
            const echo=dim.spawnEntity("infected:ender_echo",from);
            echo.setRotation(b.getRotation());
            echo.setProperty("infected:phase",s.phase);
            system.runTimeout(()=>{ try { if (echo.isValid()) fx(dim,"infected:ender_warp",echo.location); } catch {} },12);
            noise(dim,"ender_effort",from,1.15,.9);
        } catch (error) { if (!chunkUnavailable(error)) warnOnce("Ender echo",error); }
    }
    b.teleport(spot);
    b.clearVelocity();
    if (e) b.setRotation({x:0,y:yaw(diff(e.location,spot))});
    s.last=undefined; s.way=undefined; s.air=0; s.jam=0; s.closest=Infinity;
    fx(dim,"infected:ender_warp",spot);
    cry(s,"ender_warp_in",1,2);
    return true;
}
// Where a slam lands: on whoever has the most enemies huddled around them.
function thickest(s) {
    const foes=rivals(s,WARP.range);
    let best=s.target, most=1;
    for (const e of foes) {
        const n=foes.filter(o=>length(diff(o.location,e.location))<4.5).length;
        if (n>most) { most=n; best=e; }
    }
    return best;
}
function nextVictim(s) {
    s.visited.add(s.target?.id);
    const duel=getDuelPartner(s.boss.id), list=rivals(s,WARP.range).filter(e=>!s.visited.has(e.id));
    return list.sort((a,b)=>appeal(s,a,duel)-appeal(s,b,duel))[0] ?? s.target;
}
// Hit while on its feet between attacks: slip away, then answer the attacker or make some room.
function dodge(s,foe) {
    const now=system.currentTick;
    if (s.demo || now<s.dodgeReady || !DODGEABLE.test(s.action) || !hostile(foe,s.boss) || Math.random()>=WARP.dodge) return;
    if (hdist(foe.location,s.boss.location)>WARP.counter) return;
    s.dodgeReady=now+rest(s,WARP.dodgeRest);
    if (!getDuelPartner(s.boss.id)) s.target=foe;
    s.engaged=true;
    if (!s.target || !reply(s,s.target,"teleport_dodge")) run(s,"teleport_dodge","teleport_in");
}

// --- grabs and living ammunition -----------------------------------------------------------
function grabbable(e) {
    if (combat.external(e) && combat.mass(e)<1) return false;
    if (held.has(e.id) || thrown.has(e.id) || /wither$|dragon|warden|ravager|golem|elder_guardian|ghast|shulker|creaking|^infected:/.test(e.typeId)) return false;
    try { if (e.getComponent("minecraft:riding")) return false; } catch {}
    return e.typeId==="minecraft:player" || e.getComponent("minecraft:health").effectiveMax<=GRAB.maxHp;
}
// Somebody else to throw a victim at: the current target first, then whoever it dislikes most.
function pickMark(s,victim) {
    const b=s.boss, duel=getDuelPartner(b.id), eye=add(b.location,{x:0,y:4,z:0});
    return rivals(s,THROW.range).filter(e=>{
        if (e.id===victim?.id || held.has(e.id) || thrown.has(e.id) || hdist(e.location,b.location)<THROW.from) return false;
        const to=diff(centre(e),eye), n=length(to);
        return accessible(b.dimension,e.location) && wall(b.dimension,eye,scale(to,1/n),n)>=n-.6;
    }).sort((x,y)=>(y.id===s.target?.id)-(x.id===s.target?.id) || appeal(s,x,duel)-appeal(s,y,duel))[0] ?? null;
}
// Reach for the target if it is small enough, or else for a smaller enemy standing around.
function snatch(s,needMark=false) {
    const b=s.boss, now=system.currentTick;
    if (now<s.grabReady) return false;
    const close=e=>grabbable(e) && fair(s,e) && hdist(e.location,b.location)<GRAB.range && Math.abs(e.location.y-b.location.y)<2 &&
        Math.abs(wrap(yaw(diff(e.location,b.location))-b.getRotation().y))<100;
    const prey=[s.target,...rivals(s,GRAB.range+1)].find(e=>e && close(e) && (!needMark || pickMark(s,e)));
    if (!prey) return false;
    s.grabReady=now+rest(s,GRAB.rest); s.prey=prey; s.jam=0; s.closest=Infinity;
    run(s,"grab_reach");
    return true;
}
// End of the reach: whoever is along the arm is caught.
function clutch(s) {
    const b=s.boss, palm=PALM.grab_reach[PALM.grab_reach.length-1], hand=bodyPoint(b,palm), from={x:b.location.x,y:hand.y,z:b.location.z};
    const gap=e=>Math.min(...[.3,.5,.7,.85,1].map(k=>bodyGap(e,add(from,scale(diff(hand,from),k)))));
    const victim=near(b,10).filter(e=>grabbable(e) && fair(s,e) && gap(e)<=GRAB.catch).sort((x,y)=>(y.id===s.prey?.id)-(x.id===s.prey?.id) || gap(x)-gap(y))[0];
    s.prey=null;
    if (!victim) return start(s,"grab_miss");
    s.grab={victim,from:{...victim.location}};
    s.burden=0;
    held.set(victim.id,b.id); launches.delete(victim.id);
    s.mark=pickMark(s,victim);
    run(s,"grab_lift","grab_hold",...choose([["grab_crush"],["grab_punch"],[]]),"finish");
}
// Decided at the last moment, because fighters move: beat a rival next to it with the victim, or throw it at one further away.
function finisher(s) {
    const b=s.boss, victim=s.grab?.victim, foes=rivals(s,6).filter(e=>e.id!==victim?.id);
    const beside=foes.find(e=>e.id===s.target?.id) ?? foes.sort((x,y)=>hdist(x.location,b.location)-hdist(y.location,b.location))[0];
    s.mark=pickMark(s,victim);
    if (beside && (!s.mark || s.mark.id!==s.target?.id || Math.random()<.5)) { s.mark=beside; return "grab_slam"; }
    return s.mark?"grab_throw":choose(["grab_slam","grab_throw_up","grab_throw"]);
}
const clearSpot=(dim,p)=>[0,1].every(dy=>{ const c=blockAt(dim,{x:Math.floor(p.x),y:Math.floor(p.y)+dy,z:Math.floor(p.z)}); return !!c && c.isAir!==false; });
// The only way a victim leaves the hand. Always puts them somewhere they fit.
function release(s) {
    const g=s.grab;
    s.grab=null;
    if (!g) return null;
    held.delete(g.victim.id);
    try {
        const e=g.victim;
        if (!e.isValid()) return null;
        const dim=e.dimension, b=s.boss.isValid() && s.boss.dimension.id===dim.id ? s.boss : null, f=b && heading(b);
        const spot=[e.location,...(b?[3,2,-2].map(k=>add(b.location,scale(f,k))):[]),g.from].find(p=>{ try { return clearSpot(dim,p); } catch { return false; } });
        if (spot && spot!==e.location) e.teleport(spot);
        if (e.typeId!=="minecraft:player") e.clearVelocity();
        return e;
    } catch { return null; }
}
// Hurts a held victim without ever killing it.
function squeeze(s,power) {
    const e=s.grab.victim, left=(e.getComponent("minecraft:health").currentValue-1)/arenaState.damageMultiplier;
    if (left>0) harm(s.boss,e,Math.min(power,left));
}
function splash(s,dim,at,radius,power,travel,lift,skip,light) {
    const b=s.boss;
    for (const e of dim.getEntities({location:at,maxDistance:radius+3,excludeFamilies:["inanimate"]})) {
        if (skip.has(e.id) || !hostile(e,b) || !fair(s,e) || bodyGap(e,at)>radius) continue;
        skip.add(e.id);
        const out={...diff(e.location,at),y:0}, n=length(out);
        harm(b,e,power,light);
        launch(e,n>.1?scale(out,1/n):heading(b),travel,lift);
    }
}
function gripBeat(s,t) {
    const b=s.boss, a=s.action, n=GRIPS[a]?.indexOf(t) ?? -1;
    if (t===GRIPS[a]?.[0]-8 && /slam|throw/.test(a)) voice(s,"ender_effort",.9,1.6);
    if (n<0 || !s.grab) return;
    const e=s.grab.victim, dim=b.dimension;
    if (a==="grab_lift") { cry(s,"ender_hit",1.15,1.4); fx(dim,"infected:slam_fist_impact",centre(e)); }
    else if (a==="grab_crush" || a==="grab_punch") {
        squeeze(s,a==="grab_crush"?GRAB.crush:GRAB.punch);
        fx(dim,"infected:slam_fist_impact",centre(e)); cry(s,"ender_hit",a==="grab_crush"?.75:1,1.6); shake(s,.2,.2);
    } else if (a==="grab_slam") {
        const at={...bodyPoint(b,PALM[a][t]),y:b.location.y+.1}, last=n===1;
        if (last) { if (release(s)) { harm(b,e,GRAB.slam[1]); launch(e,heading(b),4,.5); } } else squeeze(s,GRAB.slam[0]);
        splash(s,dim,at,3,GRAB.dirt,5,.45,new Set([e.id]));
        fx(dim,"infected:slam_dirt_impact",at); cry(s,"ender_slam",last?.9:1.1,2.2); shake(s,last?.6:.4,.35);
    } else if (a==="grab_throw" || a==="grab_throw_up") { if (release(s)) hurl(s,e,a==="grab_throw_up"); }
    else release(s);
}
function hurl(s,e,up) {
    const b=s.boss, dim=b.dimension, f=heading(b), player=e.typeId==="minecraft:player";
    cry(s,"ender_swing",.8,2);
    if (up) {
        thrown.set(e.id,{s,e,up,dim:dim.id,step:0,dir:f,player});
        return;
    }
    const ahead=m=>m && hostile(m,b) && m.dimension.id===dim.id && Math.abs(wrap(yaw(diff(m.location,b.location))-b.getRotation().y))<=35;
    if (!ahead(s.mark)) { s.mark=pickMark(s,e); if (!ahead(s.mark)) s.mark=null; }
    const from={...e.location};
    // The mark charged in under the outstretched arm: it takes the victim head on.
    if (s.mark && hdist(s.mark.location,b.location)<=hdist(from,b.location)+.5) return crash({s,e,dir:f,first:s.mark});
    const to=s.mark?{...s.mark.location}:add(b.location,scale(f,GRAB.fling)), n=clamp(Math.round(hdist(from,to)/THROW.speed),5,26);
    const path=diff(to,from), flat=Math.hypot(path.x,path.z) || 1, dir={x:path.x/flat,y:0,z:path.z/flat};
    if (player) { const k=clamp(flat/6,1,3.2); try { e.applyKnockback({x:dir.x*k,z:dir.z*k},.5); } catch { e.applyKnockback(dir.x,dir.z,k,.5); } }
    thrown.set(e.id,{s,e,mark:s.mark,dim:dim.id,step:0,from,to,n,arc:.5+flat*.06,dir,player});
}
// Something stopped the flight: hurt everybody there and the victim itself.
function crash(l) {
    const {s,e,dir}=l, b=s.boss, dim=e.dimension, at={...e.location};
    thrown.delete(e.id);
    if (!b.isValid()) return;
    harm(b,e,l.up?THROW.drop:THROW.self);
    if (l.first) { harm(b,l.first,THROW.hit); launch(l.first,dir,THROW.travel,THROW.lift); }
    splash(s,dim,at,THROW.radius,THROW.splash,4,.45,new Set([e.id,l.first?.id]));
    if (e.isValid() && !l.up) launch(e,dir,2,.35);
    fx(dim,"infected:slam_dirt_impact",at); fx(dim,"infected:slam_fist_impact",add(at,{x:0,y:1,z:0}));
    noise(dim,"ender_slam",at,1.15,2);
}
// True while the victim is still flying.
function fly(l) {
    const {s,e}=l, b=s.boss;
    if (!e.isValid() || e.dimension.id!==l.dim || !b.isValid() || held.has(e.id)) return false; // another boss may catch it
    l.step++;
    if (l.up) {
        if (l.step===2) { // a push in the same tick as the last carry teleport could be lost
            if (!l.player) e.applyImpulse({x:0,y:THROW.rise,z:0});
            else { try { e.applyKnockback({x:0,z:0},THROW.rise); } catch { e.applyKnockback(0,0,0,THROW.rise); } }
        }
        if (l.step>8 && (e.isOnGround || e.isInWater) || l.step>90) { crash(l); return false; }
        return true;
    }
    const dim=e.dimension, k=Math.min(1,l.step/l.n), body=centre(e);
    // Fighters reposition; the throw follows its mark during the first part of the flight.
    if (l.mark && k<.6 && hostile(l.mark,b) && l.mark.dimension.id===l.dim && length(diff(l.mark.location,l.to))<6) l.to={...l.mark.location};
    l.first=dim.getEntities({location:body,maxDistance:4,excludeFamilies:["inanimate"]})
        .filter(o=>o.id!==e.id && !held.has(o.id) && !thrown.has(o.id) && hostile(o,b) && fair(s,o) && bodyGap(o,body)<=.95)[0];
    if (l.first) { crash(l); return false; }
    if (l.player) { // players keep their own physics
        if (l.step>5 && (e.isOnGround || e.isInWater) || l.step>40) { crash(l); return false; }
        return true;
    }
    if (l.step>l.n) { crash(l); return false; }
    const next=add(add(l.from,scale(diff(l.to,l.from),k)),{x:0,y:4*l.arc*k*(1-k)+.02,z:0}), step=diff(next,e.location), n=length(step);
    if (!accessible(dim,next)) return false;
    if (n>.01 && wall(dim,body,scale(step,1/n),n+.4)<n+.4 || !clearSpot(dim,next)) { crash(l); return false; }
    e.teleport(next);
    return true;
}
function updateThrown() {
    for (const [id,l] of thrown) {
        try { if (fly(l)) continue; } catch (error) { if (!chunkUnavailable(error)) warnOnce("Mutant Enderman throw",error); }
        thrown.delete(id);
    }
}
function carry(s) {
    const g=s.grab, b=s.boss;
    if (!g) return;
    const e=g.victim, a=s.action;
    if (!hostile(e,b) || e.dimension.id!==b.dimension.id) { // died or got away: drop what is left, finish a swing already begun
        release(s);
        s.queue=[];
        return /^grab_(lift|hold|crush|punch)$/.test(a) ? start(s,"grab_release") : undefined;
    }
    if (s.burden>=GRAB.burden && !/^grab_(slam|throw|throw_up|release)$/.test(a)) {
        release(s); s.queue=[];
        launch(e,heading(b),2,.3);
        voice(s,"ender_pain",1.05,1.8);
        return start(s,"grab_escape");
    }
    const track=PALM[a], palm=bodyPoint(b,track[Math.min(s.age,track.length-1)]), chest=add(b.location,{x:0,y:3,z:0});
    const to=diff(palm,chest), n=length(to), free=wall(b.dimension,chest,scale(to,1/n),n+.5)-.5, hand=free<n?add(chest,scale(to,Math.max(0,free)/n)):palm;
    const tall=e.getHeadLocation().y-e.location.y, over=tall*.4+.4, low=over-wall(b.dimension,hand,{x:0,y:1,z:0},over); // keep its head out of the ceiling
    const at={x:hand.x,y:Math.max(b.location.y,hand.y-tall*.6-low),z:hand.z};
    // Pulled into the hand over the first ticks instead of snapping there.
    const u=a==="grab_lift"?Math.min(1,s.age/4):1, spot=add(e.location,scale(diff(at,e.location),u));
    if (accessible(b.dimension,spot)) {
        if (!combat.external(e)) e.teleport(spot);
        else if (!e.tryTeleport(spot,{checkForBlocks:true})) {
            release(s); s.queue=[]; start(s,"grab_release");
        }
    }
}

// --- blocks --------------------------------------------------------------------------------
const looks=LOOKS.map(([,ids])=>new RegExp(ids));
function setBlocks(s,mask) {
    if (mask===s.blocks) return;
    s.blocks=mask;
    s.boss.setProperty("infected:blocks",mask);
}
// Copy the surface appearance without changing terrain.
function sampleTerrain(s,row) {
    const b=s.boss, dim=b.dimension;
    let look=-1;
    for (const [,at] of row.slice(1)) {
        const p=bodyPoint(b,at), hit=terrainRay(dim,{x:p.x,y:b.location.y+1.9,z:p.z},{x:0,y:-1,z:0},{maxDistance:6,includePassableBlocks:false});
        if (!hit) continue;
        const cell={...hit.block.location};
        let block=blockAt(dim,cell);
        if (/snow_layer|carpet|leaf_litter|petals/.test(block?.typeId)) block=blockAt(dim,{...cell,y:--cell.y});
        if (!block || block.isAir) continue;
        const id=block.typeId.replace(/^.*:/,"");
        const kind=looks.findIndex(r=>r.test(id)), top={x:cell.x+.5,y:cell.y+1,z:cell.z+.5};
        if (look<0) look=kind;
        fx(dim,"infected:slam_dirt_impact",top);
    }
    return Math.max(0,look);
}
// Let go of the block in one hand. Without a power it just drops.
function toss(s,[hand,at],power,foe,side=0) {
    if (!(s.blocks & 1<<hand)) return;
    setBlocks(s,s.blocks & ~(1<<hand));
    const b=s.boss, dim=b.dimension, chest=add(b.location,{x:0,y:3,z:0}), out=diff(bodyPoint(b,at),chest), n=length(out);
    const p=add(chest,scale(out,Math.min(1,Math.max(0,wall(dim,chest,scale(out,1/n),n+.6)-.6)/n))), f=heading(b);
    let v={x:0,y:0,z:0};
    if (power) {
        let to=foe?centre(foe):add(add(b.location,scale(f,14)),{x:0,y:1,z:0});
        const t=clamp(Math.round(length(diff(to,p))/BLOCK.speed),4,26);
        if (foe) { const w=foe.getVelocity(), k=Math.min(t*.6,3/(Math.hypot(w.x,w.z)||1)); to=add(to,{x:w.x*k-f.z*side,y:0,z:w.z*k+f.x*side}); } // lead it a little
        v=scale(diff(to,p),1/t); v.y+=BLOCK.gravity*(t-1)/2;
        cry(s,"ender_swing",.85,1.8);
    }
    const body=combat.fired(dim.spawnEntity("infected:mutant_enderman_block",p),b);
    body.setProperty("infected:block_look",s.look);
    rocks.set(body.id,{s,body,p,v,power,age:0});
}
function scatter(s) { // whatever is still in its hands falls down
    for (const hand of [0,1,2,3]) try { toss(s,[hand,[hand%2?-30:30,hand<2?70:45,8]],0); } catch {}
    s.blocks=0;
}
// First enemy a projectile touches on its way from p along v.
function inPath(s,dim,p,v,width) {
    const list=dim.getEntities({location:add(p,v),maxDistance:6,excludeFamilies:["inanimate"]}).filter(e=>!held.has(e.id) && hostile(e,s.boss) && fair(s,e));
    for (const u of [.25,.5,.75,1]) {
        const at=add(p,scale(v,u)), e=list.find(o=>bodyGap(o,at)<=width);
        if (e) return {e,at};
    }
    return null;
}
// True while the block is still flying.
function advance(r) {
    const {s,body,p,v,power}=r;
    if (!body.isValid() || ++r.age>90) return false;
    const dim=body.dimension;
    if (!accessible(dim,add(p,v))) return false;
    const n=length(v), free=n>.01?wall(dim,p,scale(v,1/n),n+.4)-.4:0, stop=n>.01 && free<n, k=stop?Math.max(0,free)/n:1, next=add(p,scale(v,k));
    if (power && s.boss.isValid()) {
        const hit=inPath(s,dim,p,scale(v,k),.75);
        if (hit) {
            const {e,at}=hit;
            harm(s.boss,e,power,true);
            launch(e,scale({x:v.x,y:0,z:v.z},1/(Math.hypot(v.x,v.z)||1)),power>BLOCK.volley?8:4,.4);
            shatter(r,at,e);
            return false;
        }
    }
    if (stop) { shatter(r,next); return false; }
    r.p=next; v.y-=BLOCK.gravity;
    body.teleport(next);
    return true;
}
function shatter({s,body,power},at,victim) {
    const dim=body.dimension;
    fx(dim,"infected:slam_dirt_impact",at); fx(dim,"infected:slam_dirt_debris",at);
    noise(dim,"dig.stone",at,.7,1.6); noise(dim,"ender_hit",at,.8,1.4);
    if (power && s.boss.isValid()) splash(s,dim,at,BLOCK.radius,BLOCK.splash,3,.35,new Set([victim?.id]),true);
}
function updateRocks() {
    for (const [id,r] of rocks) {
        try { if (advance(r)) continue; } catch (error) { if (!chunkUnavailable(error)) warnOnce("Mutant Enderman block",error); }
        rocks.delete(id);
        try { r.body.remove(); } catch {}
    }
}
const inView=(s,e)=>{ const eye=add(s.boss.location,{x:0,y:4.5,z:0}), to=diff(centre(e),eye), n=length(to); return wall(s.boss.dimension,eye,scale(to,1/n),n)>=n-.6; };
const marks=s=>[s.target,...rivals(s,BLOCK.range).filter(e=>e.id!==s.target?.id)].filter(e=>e && hostile(e,s.boss) && inView(s,e));
// Decided at the last moment, because fighters move.
function volley(s) {
    const list=marks(s), foe=list[0], d=foe?hdist(foe.location,s.boss.location):0;
    if (!s.blocks) return "combat_idle";
    if (!foe) return "block_release";
    s.target=foe; // the old one may be out of sight
    if (s.blocks===1) return d<BLOCK.cone-2?"block_crush":"block_throw";
    if (!s.braced && s.sore>=BLOCK.sore) { s.braced=true; s.sore=0; s.queue=["volley"]; return "block_shield"; }
    return s.toss ?? (list.length>1?"block_throw_barrage":"block_throw_all");
}
function blockBeat(s,t) {
    const a=s.action, rows=TOSSES[a];
    if (!rows) return;
    const b=s.boss, dim=b.dimension, i=rows.findIndex(r=>r[0]===t), row=rows[i];
    if (a==="block_throw_barrage" && (t===1 || i>=0 && i<3)) { // each block picks its own victim
        const list=marks(s), n=t===1?0:i+1;
        if (row) toss(s,row[1],BLOCK.volley,s.aim);
        s.aim=list.length?list[n%list.length]:null;
        return;
    }
    if (a==="block_shield" && s.blocks && s.sore>=BLOCK.shatter) { // too much for the blocks
        fx(dim,"infected:slam_dirt_impact",add(b.location,add(scale(heading(b),3),{x:0,y:3,z:0}))); cry(s,"dig.stone",.5,2.5);
        s.queue=[];
        b.removeEffect("resistance");
        return start(s,"block_release");
    }
    if (i<0) return;
    if (a.startsWith("block_pickup")) {
        s.look=sampleTerrain(s,row); s.sore=0; s.braced=false;
        b.setProperty("infected:block_look",s.look);
        setBlocks(s,row.length>2?15:1);
        cry(s,"dig.stone",.5,2.5); cry(s,"ender_slam",1.2,1.6); shake(s,row.length>2?.4:.2,.3);
    } else if (a==="block_throw") toss(s,row[1],BLOCK.single,s.target);
    else if (a==="block_throw_barrage") toss(s,row[1],BLOCK.volley,s.aim);
    else if (a==="block_throw_all") { row.slice(1).forEach((h,k)=>toss(s,h,BLOCK.volley,s.target,k%2?-.8:.8)); shake(s,.35,.3); }
    else if (a==="block_release") { for (const h of row.slice(1)) toss(s,h,0); }
    else if (a==="block_shield") {
        if (i===0) {
            s.sore=0;
            try { b.addEffect("resistance",rows[1][0]-t,{amplifier:2,showParticles:false}); } catch {}
            return cry(s,"ender_guard",.8,1.6);
        }
        blast(s,5,BLOCK.bash,7);
        voice(s,"ender_effort",.9,1.8);
    } else if (a==="block_crush") {
        setBlocks(s,0);
        const at=bodyPoint(b,row[1][1]), f=heading(b);
        for (let k=0;k<4;k++) fx(dim,k?"infected:slam_dirt_debris":"infected:slam_dirt_impact",add(at,scale(f,k*1.6)));
        blast(s,BLOCK.cone,BLOCK.shard,6);
        cry(s,"dig.stone",.6,2.5); shake(s,.3,.25);
    }
}
// Everyone in front of it, weaker with distance.
function blast(s,reach,power,travel,angle=38) {
    const b=s.boss;
    for (const e of near(b,reach+2)) {
        const to=diff(e.location,b.location), n=Math.hypot(to.x,to.z);
        if (!fair(s,e) || n>reach || Math.abs(to.y)>4 || n>1.5 && Math.abs(wrap(yaw(to)-b.getRotation().y))>angle || !inView(s,e)) continue;
        harm(b,e,Math.round(power*(1-.5*n/reach)));
        launch(e,n>.1?{x:to.x/n,y:0,z:to.z/n}:heading(b),travel,.45);
        fx(b.dimension,"infected:slam_fist_impact",centre(e));
    }
}

// --- ender and void spells -----------------------------------------------------------------
const SPELL=/^(ender_|void_|gravity_|summon_)/;
// Move somebody a little toward a point. Rival bosses resist.
function drag(e,to,step,stop) {
    const d={...diff(to,e.location),y:0}, n=length(d);
    if (n<=stop || held.has(e.id) || thrown.has(e.id)) return;
    const u=scale(d,1/n);
    launches.delete(e.id);
    if (e.typeId==="minecraft:player") {
        if (system.currentTick%3===0) try { e.applyKnockback({x:u.x*step*1.6,z:u.z*step*1.6},.04); } catch { e.applyKnockback(u.x,u.z,step*1.6,.04); }
        return;
    }
    const k=Math.min(n-stop,step*(huge(e)?VOID.boss:1)*combat.weight(e)), p=e.location;
    for (const lift of [0,1.05]) // over one-block steps
        if (e.tryTeleport({x:p.x+u.x*k,y:p.y+lift,z:p.z+u.z*k},{checkForBlocks:true,keepVelocity:true})) return;
}
// Everybody around a point, not through walls: damage and knockback away from it.
function burst(s,at,radius,power,travel,lift,{light,least=.5}={}) {
    const b=s.boss, eye=add(at,{x:0,y:1.5,z:0});
    for (const e of b.dimension.getEntities({location:at,maxDistance:radius+1,excludeFamilies:["inanimate"]})) {
        const out={...diff(e.location,at),y:0}, n=length(out), to=diff(centre(e),eye), far=length(to);
        if (!hostile(e,b) || !fair(s,e) || held.has(e.id) || n>radius || far>.5 && wall(b.dimension,eye,scale(to,1/far),far)<far-.6) continue;
        harm(b,e,Math.max(1,Math.round(power*(1-(1-least)*n/radius))),light);
        if (travel) launch(e,n>.1?scale(out,1/n):heading(b),travel,lift);
        fx(b.dimension,"infected:ender_spark",centre(e));
    }
}
function shoot(s,point,foe,kind) {
    const b=s.boss, dim=b.dimension, stats=VOID[kind], chest=add(b.location,{x:0,y:3.4,z:0}), out=diff(bodyPoint(b,point),chest), n=length(out);
    const p=add(chest,scale(out,Math.min(1,Math.max(0,wall(dim,chest,scale(out,1/n),n+.4)-.4)/n)));
    const to=foe?diff(centre(foe),p):add(scale(heading(b),10),{x:0,y:-1,z:0});
    bolts.set(++shotId,{s,dim,p,v:scale(to,stats.speed/(length(to)||1)),foe,kind,age:0});
    if (kind==="blast") cry(s,"ender_blast",1,2.2); else cry(s,"ender_bolt",1,1.3);
}
let shotId=0;
// True while the bolt is still flying.
function glide(m) {
    const {s,dim,kind}=m, stats=VOID[kind], b=s.boss;
    if (!b.isValid() || b.dimension.id!==dim.id || ++m.age>60) return false;
    if (m.foe && m.age<25 && hostile(m.foe,b) && m.foe.dimension.id===dim.id) { // bends after its victim
        const to=diff(centre(m.foe),m.p), v=add(m.v,scale(to,stats.speed*stats.turn/(length(to)||1)));
        m.v=scale(v,stats.speed/length(v));
    }
    if (!accessible(dim,add(m.p,m.v))) return false;
    const n=length(m.v), free=wall(dim,m.p,scale(m.v,1/n),n), v=scale(m.v,Math.min(1,free/n)), hit=inPath(s,dim,m.p,v,kind==="blast"?1.1:.7);
    const name=kind==="blast"?"infected:ender_orb":"infected:ender_bolt";
    for (const u of [0,.5]) fx(dim,name,add(m.p,scale(v,u)));
    if (!hit && free>=n) { m.p=add(m.p,v); if (kind==="blast" || m.age%2) fx(dim,"infected:ender_spark",m.p); return true; }
    const at=hit?.at ?? add(m.p,scale(v,.8)), dir=scale({x:v.x,y:0,z:v.z},1/(Math.hypot(v.x,v.z)||1));
    if (hit) { harm(b,hit.e,stats.power,kind==="bolt"); launch(hit.e,dir,kind==="blast"?8:1.5,kind==="blast"?.5:.12); }
    if (stats.radius) {
        splash(s,dim,at,stats.radius,stats.splash,5,.4,new Set([hit?.e.id]));
        fx(dim,"infected:ender_burst",at);
        noise(dim,"ender_burst",at,1,2);
    } else for (let i=0;i<2;i++) fx(dim,"infected:ender_spark",at);
    return false;
}
function updateBolts() {
    for (const [id,m] of bolts) {
        try { if (glide(m)) continue; } catch (error) { if (!chunkUnavailable(error)) warnOnce("Mutant Enderman bolt",error); }
        bolts.delete(id);
    }
}
function beam(s,t) {
    const b=s.boss, dim=b.dimension, {power,every,reach,width}=VOID.beam, from=bodyPoint(b,CASTS.void_beam_loop[0][1]), f=heading(b);
    // The boss is tall: one fixed angle would only graze the first of a row, so it rakes from the nearest to the farthest.
    const slopes=(s.target?[s.target,...rivals(s,reach)]:[]).filter(e=>{ const to=diff(e.location,from), ahead=dot(to,f); return e.id===s.target.id || ahead>1 && Math.hypot(to.x-f.x*ahead,to.z-f.z*ahead)<2; })
        .map(e=>clamp((centre(e).y-from.y)/Math.max(1.5,hdist(e.location,from)),-1.2,.7));
    const low=Math.min(...slopes), slope=slopes.length?low+(Math.max(...slopes)-low)*(1-Math.cos(t*Math.PI/10))/2:-.15, dir=scale({x:f.x,y:slope,z:f.z},1/Math.hypot(1,slope));
    const far=wall(dim,from,dir,reach), end=add(from,scale(dir,far));
    for (let i=0;i<far;i+=.75) fx(dim,"infected:ender_beam",add(from,scale(dir,i)));
    fx(dim,"infected:ender_spark",end);
    if (far<reach && t%4===0) fx(dim,"infected:slam_dirt_crumble",end);
    if (t===1) cry(s,"ender_beam",1,2.2);
    for (const e of near(b,reach+4)) {
        if (!fair(s,e) || held.has(e.id) || system.currentTick<(s.burnt.get(e.id) ?? 0)) continue;
        const at=add(from,scale(dir,clamp(dot(diff(centre(e),from),dir),0,far)));
        if (bodyGap(e,at)<=width) { s.burnt.set(e.id,system.currentTick+every); harm(b,e,power,true); fx(dim,"infected:ender_spark",at); }
    }
}
const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
function dismiss(s) {
    for (const m of s.minions) try { if (m.isValid()) { fx(m.dimension,"infected:ender_trail",m.location); m.remove(); } } catch {}
    s.minions=[];
}
const alive=s=>s.minions=s.minions.filter(m=>{ try { return m.isValid(); } catch { return false; } });
function summon(s) {
    if (combat.teams.has(s.boss.id)) return;
    const b=s.boss, dim=b.dimension, f=heading(b);
    let n=Math.min(VOID.minions.each,VOID.minions.most-alive(s).length);
    for (const angle of [40,-40,90,-90,140,-140,0,180]) {
        if (n<=0) break;
        const v=rotate(f,angle), p=add(b.location,scale(v,3)), dy=wall(dim,add(b.location,{x:0,y:1.6,z:0}),v,3.4)<3.4?null:groundAt(dim,p);
        if (dy===null) continue;
        const spot={x:p.x,y:Math.floor(b.location.y)+dy,z:p.z};
        if (wall(dim,add(spot,{x:0,y:.2,z:0}),{x:0,y:1,z:0},2.2)<2.2) continue;
        const m=dim.spawnEntity("infected:ender_minion",spot);
        if (s.target?.typeId==="minecraft:player") m.triggerEvent("infected:hunt_players");
        s.minions.push(m); n--;
        fx(dim,"infected:ender_trail",spot); fx(dim,"infected:ender_burst",add(spot,{x:0,y:1,z:0}));
    }
}
function castBeat(s,t) {
    const a=s.action;
    if (!SPELL.test(a)) return;
    const b=s.boss, dim=b.dimension, rows=CASTS[a] ?? [], i=rows.findIndex(r=>r[0]===t), point=rows[Math.max(0,i)]?.[1], here=point && bodyPoint(b,point);
    if (/^ender_charge/.test(a)) {
        if (a==="ender_charge_loop" || t>=8) { if (t%2) fx(dim,"infected:ender_bolt",here); if (t%3===0) fx(dim,"infected:ender_charge",here); }
        if (a==="ender_charge_start" && t===2) cry(s,"ender_charge",1.15,1.8);
    } else if (a==="ender_blast") {
        if (t<rows[0][0]) fx(dim,"infected:ender_orb",bodyPoint(b,CASTS.ender_charge_loop[0][1]));
        else if (i===0) { shoot(s,point,s.target,"blast"); shake(s,.3,.25); }
    } else if (a==="ender_barrage") {
        if (i<0) return;
        const list=marks(s);
        s.aim=list.length?list[i%list.length]:null;
        shoot(s,point,s.aim,"bolt");
    } else if (a==="void_beam_start") {
        if (t===1) s.burnt.clear();
        if (t===1) cry(s,"ender_charge",1.2,2);
        if (t>8 && t%3===0) fx(dim,"infected:ender_charge",add(b.location,{x:0,y:5,z:0}));
        if (i===0) { cry(s,"ender_beam_start",1,2.5); shake(s,.4,.5); }
    } else if (a==="void_beam_loop") beam(s,t);
    else if (a==="gravity_pull") {
        const {reach,angle,step,stop}=VOID.pull;
        if (t===rows[0][0]) cry(s,"ender_pull",1.2,2.4);
        if (t<rows[0][0] || t>rows[1][0]) return;
        for (const e of near(b,reach)) {
            const to=diff(e.location,b.location);
            if (!fair(s,e) || !fighter(e) || Math.abs(to.y)>5 || Math.abs(wrap(yaw(to)-b.getRotation().y))>angle) continue;
            drag(e,b.location,step,stop);
            if (t%4===0) fx(dim,"infected:ender_spark",centre(e));
        }
        if (t%3===0) fx(dim,"infected:ender_charge",here);
    } else if (a==="gravity_push") {
        if (i!==0) return;
        const {power,radius,travel,lift}=VOID.push;
        burst(s,b.location,radius,power,travel,lift);
        fx(dim,"infected:ender_ring",add(b.location,{x:0,y:.6,z:0})); fx(dim,"infected:ender_ring",add(b.location,{x:0,y:2.2,z:0}));
        cry(s,"ender_push",1,2.4); shake(s,.45,.35);
    } else if (a.startsWith("void_vortex")) vortex(s,t,i);
    else if (a==="summon_minions") {
        if (t===4) voice(s,"ender_growl",.9,2);
        if (t<rows[0][0] && t%3===0) fx(dim,"infected:ender_vortex",b.location);
        if (i===0) { if (!getDuelPartner(b.id)) summon(s); voice(s,"ender_scream",.9,2.4); }
    } else if (a==="ender_scream") {
        if (t===2) cry(s,"ender_pull",1.8,1.4);
        if (i<0) return;
        const {power,radius,slow}=VOID.scream;
        burst(s,b.location,radius,power,i===2?6:0,.35,{light:true});
        for (const e of near(b,radius)) if (fair(s,e) && !huge(e)) try { e.addEffect("slowness",slow,{amplifier:2,showParticles:false}); } catch {}
        fx(dim,"infected:ender_ring",add(b.location,{x:0,y:3.6,z:0})); fx(dim,"infected:ender_ring",add(b.location,{x:0,y:1.2,z:0}));
        voice(s,"ender_scream",.88+.1*i,3); shake(s,.4,.4);
    } else if (a==="void_explosion") {
        if (t===4) cry(s,"ender_charge",1,2.6); // peaks as it goes off
        if (t>10 && t<rows[0][0] && t%2===0) fx(dim,"infected:ender_charge",add(b.location,{x:0,y:2.6,z:0}));
        if (i!==0) return;
        const {power,radius,travel,lift}=VOID.nova;
        burst(s,b.location,radius,power,travel,lift);
        fx(dim,"infected:ender_nova",b.location); for (const y of [.4,2,3.6]) fx(dim,"infected:ender_ring",add(b.location,{x:0,y,z:0}));
        cry(s,"ender_nova",1,3); shake(s,.8,.7);
    }
}
function vortex(s,t,i) {
    const b=s.boss, dim=b.dimension, a=s.action, {radius,step,power,every,collapse,core}=VOID.vortex;
    if (!s.well) {
        const foe=s.target && thickest(s);
        s.well=foe && hdist(foe.location,b.location)<VOID.range?{...foe.location}:add(b.location,scale(heading(b),9));
    }
    if (a==="void_vortex_start") {
        if (t>6 && t%4===0) fx(dim,"infected:ender_vortex",s.well);
        if (i===0) { noise(dim,"ender_push",s.well,.85,2.4); fx(dim,"infected:ender_burst",add(s.well,{x:0,y:1,z:0})); }
        return;
    }
    const foes=dim.getEntities({location:s.well,maxDistance:radius,excludeFamilies:["inanimate"]}).filter(e=>hostile(e,b) && fair(s,e) && fighter(e));
    if (a==="void_vortex_loop") {
        if (t%3===0) fx(dim,"infected:ender_vortex",s.well);
        if (t%2===0) fx(dim,"infected:ender_orb",add(s.well,{x:0,y:1.2,z:0}));
        if (t===1) noise(dim,"ender_vortex",s.well,1,2.4);
        for (const e of foes) { drag(e,s.well,step,.7); if (t%every===0) harm(b,e,power,true); }
    } else if (t<(CASTS[a][0][0])) { for (const e of foes) drag(e,s.well,step,.7); }
    else if (i===0) {
        burst(s,s.well,core,collapse,3,.95);
        fx(dim,"infected:ender_burst",add(s.well,{x:0,y:1,z:0})); fx(dim,"infected:ender_ring",s.well);
        noise(dim,"ender_burst",s.well,.8,2.6);
        shake(s,.5,.4);
    }
}

// --- damage reactions ----------------------------------------------------------------------
const CHANNEL=/^(ender_charge_|void_beam_(start|loop)|void_vortex_(start|loop)|summon_minions|void_explosion)/;
// Break off whatever it was doing. start() lets go of victims and blocks.
function reel(s,clip,{dir,power=0,then=[]}={}) {
    s.queue=then;
    s.shove=dir && power?{...dir,power}:null;
    try { if (s.action.startsWith("guard_")) s.boss.removeEffect("resistance"); } catch {}
    start(s,clip);
}
function stun(s,first="stun_start",push) {
    if (!combat.interrupt(s.boss)) return;
    const now=system.currentTick;
    s.poise=0; s.level=0; s.stunReady=now+POISE.stunRest;
    s.steady=now+POISE.rest+ticks.stun_start+POISE.loops*ticks.stun_loop+ticks.stun_end;
    reel(s,first,{...push,then:[...Array(POISE.loops).fill("stun_loop"),"stun_end"]});
    voice(s,"ender_pain",.85,2.2); shake(s,.4,.4);
}
function buckle(s,dir) {
    const now=system.currentTick;
    s.level=Math.max(now-s.felled<POISE.relapse?s.level+1:1,s.poise>=POISE.heavy?2:1);
    s.felled=now;
    if (s.level>2 && now>=s.stunReady) return stun(s,"stun_start",{dir,power:.3});
    const heavy=s.level>1;
    s.poise=0; s.steady=now+POISE.rest;
    if (heavy) voice(s,"ender_pain",.95,2.2); else voice(s,"ender_hurt",.85,2.2);
    reel(s,heavy?"stagger_heavy":"stagger_light",{dir,power:heavy?.32:.25});
}
function react(s,amount,source) {
    const b=s.boss, a=s.action, now=system.currentTick, foe=source?.damagingEntity, blown=/explosion/i.test(source?.cause ?? "");
    if (s.demo || !foe && !blown || amount<=0 || !(b.getComponent("minecraft:health")?.currentValue>0) || a==="spawn" || a==="spawn_roar") return;
    const weight=(amount<POISE.small?amount*.4:amount)/RAGE.tough[s.phase], from=foe?.isValid()?{...diff(b.location,foe.location),y:0}:null, n=from?length(from):0;
    const dir=n>.1?scale(from,1/n):scale(heading(b),-1);
    if (/^guard_(start|loop|hit)$/.test(a)) {
        if (s.lock) return;
        fx(b.dimension,"infected:ender_spark",add(b.location,{x:-dir.x*2,y:3.4,z:-dir.z*2}));
        if (s.sore>=GUARD.shatter) { cry(s,"ender_shatter",1,2.6); return stun(s,"guard_break",{dir,power:.3}); }
        cry(s,"ender_guard",1,1.7);
        if (a==="guard_loop") start(s,"guard_hit");
        return;
    }
    if (CHANNEL.test(a)) {
        if (/^(summon|void_explosion)/.test(a) && s.age>=CASTS[a][0][0]) return;
        s.spoil+=weight;
        if (s.spoil<(a==="void_explosion"?POISE.nova:POISE.spell)) return;
        fx(b.dimension,"infected:ender_burst",add(b.location,{x:0,y:3,z:0})); cry(s,"ender_burst",1.25,2);
        if (a==="void_explosion") return stun(s,"stun_start",{dir,power:.3}); // it blows up in its own hands
        s.poise=0; s.steady=now+POISE.rest;
        voice(s,"ender_pain",1,2);
        return reel(s,"spell_break",{dir,power:.3});
    }
    if (REACT.test(a)) return;
    if (now>=s.steady) { s.poise+=weight; s.bruise={dir,tick:now}; }
    if (!DODGEABLE.test(a) && !CALM.has(a)) return; // blows, throws and teleports, once started, go through
    if (blown && amount>=POISE.blast && now>=s.steady) {
        s.steady=now+POISE.rest;
        voice(s,"ender_pain",.95,2.2);
        return reel(s,"knockback",{dir,power:.6});
    }
    if (s.poise>=POISE.light) return buckle(s,dir);
    if (now>=s.guardReady && s.target && s.poise>=GUARD.from && Math.random()<GUARD.chance) return guard(s);
    if (amount<POISE.flinch || now<s.flinchReady) return;
    s.flinchReady=now+POISE.flinchRest;
    const side=wrap(yaw(scale(dir,-1))-b.getRotation().y);
    voice(s,"ender_hurt",1,1.7);
    reel(s,Math.abs(side)<50?"hurt_front":Math.abs(side)>130?"hurt_back":side>0?"hurt_right":"hurt_left",{dir,power:.14});
}
// parry: up just long enough for one attack it saw coming.
function guard(s,parry) {
    const [lo,hi]=parry?[1,1]:GUARD.rounds;
    s.guardReady=system.currentTick+GUARD.rest; s.sore=0; s.shove=null; s.engaged=true;
    run(s,"guard_start",...Array(lo+Math.floor(Math.random()*(hi-lo+1))).fill("guard_loop"),"guard_counter");
}
function reactBeat(s,t) {
    const a=s.action, b=s.boss, dim=b.dimension;
    if (!REACT.test(a)) return;
    const beat=BEATS[a]?.includes(t);
    if (/^guard_(start|loop|hit)$/.test(a)) {
        if (s.lock) return;
        if (t===1) try { b.addEffect("resistance",ticks[a]+3,{amplifier:2,showParticles:false}); } catch {}
    } else if (a==="guard_counter") {
        if (!beat) return;
        combat.reaction(b,"counter");
        blast(s,GUARD.reach,GUARD.power,GUARD.travel,GUARD.angle);
        fx(dim,"infected:ender_burst",add(b.location,add(scale(heading(b),2.5),{x:0,y:3,z:0})));
        voice(s,"ender_effort",.9,2); cry(s,"ender_push",1.2,2); shake(s,.3,.25);
    } else if (a==="stun_end") { if (beat) { voice(s,"ender_scream",.95,2); shake(s,.25,.4); } }
    else if (a==="water_hurt") {
        if (t===1) voice(s,"ender_pain",1.15,2);
        if (t%3===0) fx(dim,"infected:ender_steam",b.location);
    } else {
        if (beat) { cry(s,"ender_slam",1.1,2); fx(dim,"infected:slam_dirt_impact",b.location); shake(s,.25,.25); }
        if (a.startsWith("stun_") && t%5===0) fx(dim,"infected:ender_spark",add(b.getHeadLocation(),{x:Math.cos(t)*.9,y:.6,z:Math.sin(t)*.9}));
    }
}
// Water burns it: it thrashes, then blinks to the nearest dry spot.
function soak(s) {
    const b=s.boss, now=system.currentTick;
    fx(b.dimension,"infected:ender_steam",b.location);
    cry(s,"ender_sizzle",1,1.5);
    if (b.getComponent("minecraft:health").currentValue>WATER.spare+WATER.power) b.applyDamage(WATER.power);
    if (now<s.wetReady || AIR.has(s.action) || CHANGE.test(s.action) || /^(teleport_|stun_|guard_break|stagger_heavy)/.test(s.action)) return;
    s.wetReady=now+WATER.rest;
    s.flee=shore(b);
    if (s.flee) { s.mode="ranged"; s.moves=2; s.until=now+SHOW.time; s.opened=false; }
    reel(s,"water_hurt",{then:s.flee?["teleport_out","teleport_in"]:[]});
}

// --- phases and death ----------------------------------------------------------------------
const CHANGE=/^(enrage|awaken)$/;
// The scaled starting health: arena multipliers below 1 lower current health, not the maximum.
const fullHealth=h=>h.effectiveMax*Math.min(1,arenaState.hpMultiplier ?? 1);
function watchHealth(s) {
    const b=s.boss, h=b.getComponent("minecraft:health"), left=h.currentValue/fullHealth(h);
    if (left<=RAGE.at[0] && !b.getProperty("infected:enraged")) b.setProperty("infected:enraged",true);
    if (left<=RAGE.at[1] && !b.getProperty("infected:critical")) b.setProperty("infected:critical",true);
}
const phaseOf=b=>b.getProperty("infected:critical")?2:b.getProperty("infected:enraged")?1:0;
// Between two actions: change phase if its health calls for it.
function transform(s) {
    const phase=phaseOf(s.boss), clip=phase===2?"awaken":"enrage";
    if (phase<=s.phase) return false;
    Object.assign(s,{phase,poise:0,voidReady:0,warpReady:0,steady:system.currentTick+ticks[clip]+60});
    run(s,clip);
    try { s.boss.addEffect("resistance",ticks[clip],{amplifier:3,showParticles:false}); } catch {}
    return true;
}
function changeBeat(s,t) {
    const a=s.action, b=s.boss, dim=b.dimension;
    if (!CHANGE.test(a)) return;
    const i=BEATS[a].indexOf(t), chest=add(b.location,{x:0,y:3,z:0});
    if (t===BEATS[a][0]-(a==="awaken"?26:18)) cry(s,"ender_charge",a==="awaken"?1:1.4,2.4);
    if (t===4 && a==="awaken") voice(s,"ender_pain",.8,2.4);
    if (t<BEATS[a][0] && t>5 && t%3===0) { fx(dim,"infected:ender_charge",chest); if (a==="awaken" && t>24) fx(dim,"infected:ender_vortex",b.location); }
    if (i===0) {
        const {power,radius,travel,lift}=a==="awaken"?RAGE.awaken:RAGE.roar;
        burst(s,b.location,radius,power,travel,lift);
        fx(dim,a==="awaken"?"infected:ender_nova":"infected:ender_burst",a==="awaken"?b.location:chest);
        for (const y of [.5,2.5]) fx(dim,"infected:ender_ring",add(b.location,{x:0,y,z:0}));
        voice(s,"ender_roar",a==="awaken"?.88:1,3); if (a==="awaken") cry(s,"ender_nova",1,2.6); else cry(s,"ender_burst",.8,2.6); shake(s,.6,.8);
        if (a==="awaken" && s.target && !getDuelPartner(b.id)) { alive(s); summon(s); }
    } else if (i===1) { cry(s,"ender_slam",.9,2.4); fx(dim,"infected:slam_dirt_impact",b.location); shake(s,.4,.3); }
}
const XP={ amount:100, memory:100 }; // for the player who hit it last, like experience_reward does when a death skips the scene
const RAYS=[[.9,.5,.2],[-.7,.8,.4],[.2,.9,-.8],[-.9,.3,-.5],[.5,-.1,.9],[-.2,1,.1],[.8,.2,-.7],[-.5,.1,.9]].map(([x,y,z])=>scale({x,y,z},1/Math.hypot(x,y,z)));
function deathBeat(s,t) {
    const b=s.boss, dim=b.dimension, beats=BEATS.death, i=beats.indexOf(t), chest=add(b.location,{x:0,y:3,z:0}), [,,,,,,light,gone]=beats;
    if (t>=light && t<gone && t%2===0) RAYS.slice(0,1+Math.floor((t-light)/3)).forEach((ray,k)=>{ for (let r=1;r<=Math.min(6,1+(t-light-k*3)*.35);r+=.8) fx(dim,"infected:ender_bolt",add(chest,scale(ray,r))); });
    if (t>=gone-10 && t<gone) fx(dim,"infected:ender_charge",{...chest,y:b.location.y+2.2});
    if (t<light && t%6===0) fx(dim,"infected:ender_spark",chest);
    if (i<0) return;
    if (i===0) { voice(s,"ender_pain",.8,3); fx(dim,"infected:ender_burst",chest); shake(s,.5,.5); }
    else if (i===2) { voice(s,"ender_pain",.7,2.4); fx(dim,"infected:ender_burst",chest); }
    else if (i===4) { cry(s,"ender_slam",.85,2.6); fx(dim,"infected:slam_dirt_impact",b.location); shake(s,.4,.4); }
    else if (i===6) { voice(s,"ender_death",1,3); shake(s,.4,1.2); }
    else if (i===7) {
        fx(dim,"infected:ender_nova",b.location); fx(dim,"infected:ender_warp",b.location);
        for (const y of [.4,2]) fx(dim,"infected:ender_ring",add(b.location,{x:0,y,z:0}));
        for (let y=0;y<14;y+=.75) fx(dim,"infected:ender_beam",add(b.location,{x:0,y,z:0}));
        cry(s,"ender_nova",.9,3); shake(s,.7,.7);
        if (s.dead && s.slayer?.player.isValid()) try { s.slayer.player.runCommand(`xp ${XP.amount} @s`); } catch {}
        if (s.dead) for (const e of dim.getEntities({location:b.location,maxDistance:7,excludeFamilies:["inanimate"]})) { // a last shove, no damage
            const out={...diff(e.location,b.location),y:0}, n=length(out);
            if (hostile(e,b) && n>.1) launch(e,scale(out,1/n),5,.4);
        }
    } else { fx(dim,"infected:ender_trail",b.location); cry(s,"ender_warp_out",.8,1.8); } // it slips between places
}
function tickDeath(s) {
    if (s.dead) { s.age++; return s.action==="death" && deathBeat(s,s.age); }
    s.boss.setProperty("infected:hitstop",false);
    if (s.slayer && system.currentTick-s.slayer.tick>XP.memory) s.slayer=null;
    Object.assign(s,{dead:true,demo:null,queue:[],target:null,shove:null});
    release(s); dismiss(s);
    s.action=""; s.hush=0; // it may be previewing this very clip, or be in the middle of a scream
    start(s,"death");
    s.boss.getComponent("minecraft:health")?.setCurrentValue(1); // the fatal hit itself was refused, so empty the boss bar
    s.boss.clearVelocity();
    handleDuelDeath(s.boss);
}

// --- reading rivals and choosing blows ------------------------------------------------------
// Remembers what share of each clip's blows landed; old lessons fade.
function learn(s) {
    if (s.tally.length && !s.demo) {
        for (const [clip,p] of s.odds) s.odds.set(clip,p+(PICK.odds-p)*PICK.forget);
        const old=s.odds.get(s.action) ?? PICK.odds;
        s.odds.set(s.action,old+(s.tally.filter(Boolean).length/s.tally.length-old)*PICK.learn);
    }
    s.tally=[];
}
// Watches its target and everybody big nearby: their movement, their rhythm and, for our own bosses, their pose.
const habits=new Map(), stings=new Map([["infected:mutant_iron_golem_round",4]]); // what each kind of opponent and projectile has done so far
function observe(s) {
    const now=system.currentTick, b=s.boss, me=b.location;
    if (now%5===0) s.watched=near(b,READ.sight).filter(e=>fair(s,e) && e.getComponent("minecraft:health").effectiveMax>=READ.big);
    const seen=new Map();
    for (const e of s.target && !s.watched.includes(s.target)?[...s.watched,s.target]:s.watched) {
        if (!e.isValid() || seen.has(e.id)) continue;
        const m=s.minds.get(e.id) ?? meet(e,now), pose=readRival(e);
        m.e=e;
        follow(m,me,now,launches.has(e.id) || held.has(e.id),habits);
        if (pose && m.pose!==pose.key) { m.pose=pose.key; m.since=now; }
        const age=now-m.since, tell=pose?.tell(age);
        m.signs=signs(m,habits,me,now);
        if (tell && tell.kind!=="guard") m.signs.unshift({id:tell.name+m.since+tell.kind,kind:tell.kind,left:tell.kind==="open"?Math.max(0,tell.ticks-age)+tell.tail:tell.hit-age,reach:tell.reach ?? READ.sight,last:tell.last,since:m.since});
        for (const sign of m.signs) { // when it first saw this coming
            const j=m.judged.get(sign.id) ?? {since:now};
            j.now=now; sign.j=j; m.judged.set(sign.id,j);
        }
        if (now%40===0) for (const [id,j] of m.judged) if (j.now<now-20) m.judged.delete(id);
        seen.set(e.id,m);
    }
    s.minds=seen;
    s.shots=[];
    if (now%2===0 && s.engaged) {
        const list=b.dimension.getEntities({location:me,maxDistance:SENSE.shot[1]}).filter(e=>e.typeId!=="infected:mutant_enderman_block" && e.id!==b.id && (e.hasComponent?.("minecraft:projectile") || !e.getComponent("minecraft:health")));
        s.shots=incoming(list,s.flights,me,now,stings);
    }
}
// Who sent this projectile? Failing that, whoever it is fighting.
function shooter(s,e) {
    let by; try { by=e.getComponent("minecraft:projectile")?.owner ?? combat.sender(e); } catch {}
    return by && hostile(by,s.boss) && fair(s,by)?by:by?null:s.target;
}
// Ticks the target stays open, 0 if it is not or if this opening was missed. The chance is rolled once per opening.
function opening(s,d) {
    const m=s.target && s.minds.get(s.target.id), now=system.currentTick;
    let best=null;
    for (const sign of m?.signs ?? []) {
        const {j}=sign;
        if (sign.kind!=="open" || j.used || sign.left<READ.least || d>sign.reach || now-j.since<READ.late[s.phase]) continue;
        j.go??=/^reload/.test(sign.id) && s.target.typeId==="infected:mutant_skeleton_archer" || Math.random()<READ.punish[s.phase];
        if (j.go && !(best?.left>=sign.left)) best=sign;
    }
    return best;
}
function punish(s,d) {
    if (s.demo || !s.engaged || s.grab || s.blocks || !s.target || s.mode==="ranged") return false; // from afar it just goes on
    const now=system.currentTick, b=s.boss, sign=opening(s,d), left=sign?.left ?? 0;
    if (!left || Math.abs(s.target.location.y-b.location.y)>4) return false;
    const off=Math.abs(wrap(yaw(diff(s.target.location,b.location))-b.getRotation().y));
    if (d<=REACH.start && off<70) { sign.j.used=sign.since===undefined; attack(s,left); return true; } // a known helpless pose is used to the end
    if (left>=ticks.teleport_out+BLOWS.teleport_strike[0]+2 && now>=s.strikeReady && d<=WARP.counter) {
        if (engage(s,left-ticks.teleport_out)) { s.strikeReady=now+rest(s,READ.strike); s.locked=true; sign.j.used=true; return true; }
    }
    return false;
}
// Something comes down on this spot: a place well away from it, to either side or beyond the attacker.
function aside(s,e) {
    const b=s.boss, at=b.location, d={...diff(at,e.location),y:0}, n=length(d), out=n>.1?scale(d,1/n):scale(heading(b),-1), turn=Math.random()<.5?1:-1;
    for (const angle of [90*turn,-90*turn,60*turn,-60*turn,130*turn,-130*turn,0]) {
        const v=rotate(out,angle), p={x:at.x+v.x*READ.safe*.8,y:at.y+2.5,z:at.z+v.z*READ.safe*.8};
        if (!accessible(b.dimension,p) || wall(b.dimension,{...at,y:at.y+2},v,READ.safe*.8)<READ.safe*.8) continue;
        const spot=foothold(b.dimension,p,7,4.2);
        if (spot) return spot;
    }
    return null;
}
// An attack is coming at it: be somewhere else, or at least cover up. It may still call off its own blow or spell early on.
const CANCEL=/^(ender_charge_|void_beam_start|block_hold)/;
function evade(s) {
    const b=s.boss, now=system.currentTick, a=s.action, blows=statsOf(a) && !/^quad/.test(a) && BLOWS[a];
    // Once the last blow has landed it is free to go, and early in a windup it can still break off.
    const free=DODGEABLE.test(a) || a==="aggro" || blows && s.age>blows[blows.length-1]+4, windup=blows && !a.startsWith("teleport_") && s.age<blows[0]-5 || CANCEL.test(a);
    if (s.demo || !s.engaged || s.grab || !free && !windup) return false;
    const list=s.shots.map(sign=>({sign,e:shooter(s,sign.e)}));
    for (const {e,signs} of s.minds.values()) for (const sign of signs) if (sign.kind!=="open") list.push({sign,e});
    for (const {sign,e} of list) {
        if (!e?.isValid() || sign.j?.tried || sign.j && now-sign.j.since<READ.late[s.phase]) continue;
        const {kind,left,reach}=sign, d=hdist(e.location,b.location), off=Math.abs(wrap(yaw(diff(b.location,e.location))-e.getRotation().y));
        const shot=s.shots.includes(sign), ready=shot?"shotReady":"evadeReady";
        if (now<s[ready] || left>sign.last) continue;
        if (left<1 || d>reach || !shot && kind!=="blast" && off>(kind==="blow"?75:30)) continue;
        if (!free && (sign.power ?? READ.worthy)<READ.worthy) continue;
        const blink=left>=ticks.teleport_dodge+1 && d<=WARP.counter;
        if (!blink && !(kind!=="blast" && left<9 && now>=s.guardReady)) continue;
        if (sign.j) sign.j.tried=true;
        s[ready]=now+READ[shot?"shotRest":"rest"][s.phase];
        if (Math.random()>=READ.notice[s.phase]*clamp((sign.power ?? READ.worthy)/READ.worthy,.25,1)) { s[ready]=now+12; return false; } // fooled
        if (!blink) { guard(s,true); return true; }
        if (kind==="blast" || kind==="leap") {
            const spot=kind==="leap"?aside(s,e):landing(s,e,"teleport_in",READ.safe);
            if (!spot) return false;
            run(s,"teleport_dodge","teleport_in");
            s.flee=spot;
            return true;
        }
        if (reply(s,e,"teleport_dodge")) { s.locked=true; return true; }
        if (now<s.guardReady) return false;
        guard(s,true);
        return true;
    }
    return false;
}
// Expected damage per tick of a combo against the target. left: how long the target stays open, if it does.
function worth(s,combo,left,crowd) {
    const health=s.target?.getComponent("minecraft:health")?.currentValue ?? 1e9;
    let value=0, time=0;
    combo.forEach((clip,k)=>{
        if (!BLOWS[clip]) return void (time+=QUICK[clip] ?? ticks[clip]);
        const stats=statsOf(clip), many=Array.isArray(stats[0]), odds=s.odds.get(clip) ?? PICK.odds, loops=clip==="quad_barrage_loop"?3:1;
        for (let n=0;n<loops;n++) {
            BLOWS[clip].forEach((t,i)=>{
                const at=time+t, late=k===0?Math.max(0,t-PICK.quick)*.02:0;
                value+=(many?stats[i]:stats)[0]*(left?(at<=left?Math.max(.95,odds):odds*.5):odds*Math.max(.6,1-late));
            });
            time+=ticks[clip];
        }
    });
    if (crowd>1 && combo.some(c=>SWEEPS.test(c))) value*=1+.35*(crowd-1);
    return Math.min(value,health*1.3)/(time+12)*(s.recent.includes(combo)?PICK.stale:1);
}

// --- actions -------------------------------------------------------------------------------
function start(s,pose,duration=ticks[pose]) {
    if (pose===s.action && !loops.has(pose)) { // a repeated value would not replay the clip
        s.queue.unshift(pose);
        pose="combat_idle"; duration=2;
    }
    if (pose!==s.action) s.way=undefined;
    learn(s);
    if (s.grab && !GRIPS[pose]) release(s);
    if (s.demo && pose.startsWith("block_")) setBlocks(s,/pickup/.test(pose)?0:/^block_(hold|throw|crush)$/.test(pose)?1:15); // previews come loaded
    else if (s.blocks && !pose.startsWith("block_")) scatter(s);
    s.aim=null;
    if (!pose.startsWith("void_vortex")) s.well=null;
    if (!/^(water_hurt|teleport_out)$/.test(pose)) s.flee=null;
    s.action=pose; s.age=0; s.duration=duration; s.struck=new Set();
    s.boss.setProperty("infected:pose",POSES.indexOf(pose));
    if (pose==="teleport_chain") s.visited=new Set();
    if (pose==="aggro") voice(s,"ender_growl",1,1.8);
    if (pose==="teleport_dodge") combat.reaction(s.boss,"dodge");
    if (HIDDEN.has(pose)) cry(s,"ender_warp_out",pose==="teleport_dodge"?1.3:1,1.8);
}
function run(s,...list) { s.queue=list; start(s,s.queue.shift()); }
// --- the director --------------------------------------------------------------------------
// The tick at which an attack has really been seen: its first blow, or whatever it lets fly.
const DISPLAY=/^(ender_(blast|barrage|scream)|void_(beam_start|vortex_start|explosion)|gravity_|summon_|block_(throw|crush)|grab_(crush|punch|slam|throw))/;
const climax=clip=>/^quad_barrage_(loop|finish)$/.test(clip)?undefined:BLOWS[clip]?.[0] ?? (DISPLAY.test(clip)?(CASTS[clip] ?? TOSSES[clip])?.[0][0] ?? GRIPS[clip]?.[0]:undefined);
const title=clip=>clip.replace(/_(left|right|start)$/,"");
const count=(map,key)=>map.set(key,(map.get(key) ?? 0)+1);
// 1 for a combo with something never shown in it, falling quickly with every use. One failed attempt is forgiven, further ones count as uses.
function fresh(s,clips) {
    const list=[...new Set(clips.filter(c=>climax(c)!==undefined).map(title))];
    return Math.max(...list.map(k=>1/(1+SHOW.stale*Math.max(s.shown.get(k) ?? 0,(s.tried.get(k) ?? 0)-1))**2));
}
function roll(list) {
    let at=Math.random()*list.reduce((n,o)=>n+o.w,0);
    return list.find(o=>(at-=o.w)<0) ?? list[0];
}
// Remember a choice and count it against the round.
function commit(s,clips) {
    if (clips.some(c=>SPELL.test(c))) s.voidReady=system.currentTick+80;
    if (clips.some(c=>c.startsWith("block_pickup"))) s.blockReady=system.currentTick+72;
    flow.swing(s.boss,s.target,clips.some(c=>SPELL.test(c) || SIGNATURES.some(l=>l.includes(c))) || clips.length>3?2:1);
    for (const k of new Set(clips.filter(c=>climax(c)!==undefined).map(title))) count(s.tried,k);
    s.moves--; s.opened=true; s.jam=0; s.closest=Infinity; s.spoil=0;
}
// Weighs combos by worth and novelty. extra: other close attacks, their weight relative to the average combo.
function pickBlow(s,pool,left,extra=[]) {
    const crowd=rivals(s,7).length, raw=pool.map(combo=>({combo,w:worth(s,combo,left,crowd)**PICK.sharp})), mean=raw.reduce((n,o)=>n+o.w,0)/raw.length;
    const list=[...raw,...extra.map(({combo,k})=>({combo,w:k*mean}))].map(o=>({...o,w:o.w*fresh(s,o.combo)})).sort((a,b)=>b.w-a.w).slice(0,left?3:PICK.top);
    const {combo}=roll(list);
    s.recent=[combo,...s.recent].slice(0,PICK.recent);
    return combo;
}
// What it can do right after appearing next to somebody: the teleport strikes, or any combo it knows,
// and by themselves the blows that otherwise only end a combo.
const ENTRIES=[...["combo_finisher","uppercut_left","uppercut_right","teleport_fakeout"].map(c=>["teleport_behind",c]),...BLINKS.filter(l=>l[0]!=="teleport_behind"),...[...COMBOS,...SIGNATURES].filter(l=>!l[0].startsWith("teleport_")).map(l=>["teleport_behind",...l])];
// A barrage goes on for a random while, and long chains always end in the big opening.
function unfold(s,combo) {
    const n=BARRAGE[0]+Math.floor(Math.random()*(BARRAGE[1]-BARRAGE[0]+1)), end=combo[combo.length-1], big=/^(combo_finisher|quad_barrage_finish)$/.test(end);
    const long=combo.filter(c=>statsOf(c)).length>1 || SIGNATURES.some(l=>l[l.length-1]===end);
    return [...combo.flatMap(c=>c==="quad_barrage_loop"?Array(n).fill(c):[c]),...(!end.startsWith("teleport_") && (big || long && Math.random()<RECOVER)?[SIGNATURES.some(l=>l[l.length-1]===end)?"combo_recover":"melee_recover"]:[])];
}
// Close attacks that are no combos, k: weight relative to the average combo.
function tricks(s,close) {
    const now=system.currentTick, last=s.combo?.find(c=>!c.startsWith("teleport_"));
    return [...(now>=s.voidReady?[["gravity_push",close>1?3:1.5],["ender_scream",close>1?3:1.5],["void_explosion",close>2?3:s.phase?2:1]]:[]),
        ...(now>=s.blockReady && s.boss.isOnGround?[["block_pickup",1.5,"volley"]]:[])].filter(o=>o[0]!==last).map(([clip,k,...then])=>({combo:[clip,...then],k}));
}
// Teleport in and strike. left: ticks its target stays open after it vanished, if it does.
function engage(s,left=0,first="teleport_out") {
    let move=pickBlow(s,ENTRIES.filter(l=>l!==s.combo && l!==s.signature),left,left?[]:tricks(s,rivals(s,WARP.range).length>1?2:1).map(o=>({...o,combo:["teleport_behind",...o.combo]})));
    if (move[0]==="teleport_slam" && !landing(s,s.target,move[0])) move=["teleport_strike"];
    if (!landing(s,s.target,move[0])) { s.warpReady=Math.max(s.warpReady,system.currentTick+20); return false; }
    if (!move[0].startsWith("teleport_behind")) s.blink=move; else if (SIGNATURES.some(l=>l[0]===move[1])) s.signature=move;
    s.combo=move;
    commit(s,move);
    run(s,first,...unfold(s,move));
    return true;
}
// Close combat with whoever is in front of it.
function attack(s,left=0) {
    if (!left && Math.random()<GRAB.chance && snatch(s)) return void s.moves--;
    const crowd=rivals(s,7).length>=CROWD && Math.random()<SWEEP;
    const pool=(crowd?SIGNATURES.filter(c=>c.every(m=>SWEEPS.test(m))):[...COMBOS,...SIGNATURES]).filter(c=>c!==s.combo && c!==s.signature);
    const combo=pickBlow(s,pool,left,left?[]:tricks(s,rivals(s,6.5).length));
    s.combo=combo;
    if (SIGNATURES.includes(combo)) s.signature=combo;
    commit(s,combo);
    run(s,...(statsOf(combo[0])?unfold(s,combo):combo));
}
// Everything it does from afar. at: preferred distance, from/to: distances it works at.
function offers(s) {
    const now=system.currentTick, b=s.boss, big=huge(s.target), many=rivals(s,VOID.range).length>1, list=[];
    const offer=(key,w,at,from,to,clips,toss=null)=>{ if (key!==s.spell) list.push({key,at,from,to,clips,toss,w:w*fresh(s,[key])}); };
    if (now>=s.voidReady) {
        offer("ender_blast",2,20,8,VOID.range,["ender_charge_start","ender_charge_loop","ender_charge_loop","ender_blast"]);
        offer("ender_barrage",many?3:2,20,8,VOID.range,["ender_charge_start","ender_charge_loop","ender_barrage"]);
        offer("void_beam_start",many?3:2,19,8,VOID.range,["void_beam_start","void_beam_loop","void_beam_loop","void_beam_loop","void_beam_end"]);
        offer("gravity_pull",2,big?9:12,6.5,big?12:VOID.pull.reach-1,["gravity_pull",choose(["four_arm_slam","spinning_lariat","ground_pummel"])]);
        offer("void_vortex_start",many?3:1.5,18,9,VOID.range,["void_vortex_start",...Array(VOID.vortex.loops).fill("void_vortex_loop"),"void_vortex_end"]);
        if (!combat.teams.has(b.id) && !getDuelPartner(b.id) && !alive(s).length) offer("summon_minions",2,18,8,VOID.range,["summon_minions"]); // never in a duel
    }
    if (now>=s.blockReady && b.isOnGround) {
        offer("block_throw",1.5,20,8,BLOCK.range,["block_pickup","block_hold","volley"]);
        offer("block_throw_barrage",many?3:2,21,9,BLOCK.range,["block_pickup_quad","block_hold_quad","volley"],"block_throw_barrage");
        offer("block_throw_all",2,19,8,BLOCK.range,["block_pickup_quad","block_hold_quad","volley"],"block_throw_all");
    }
    const profile=combat.observe(b,s.target);
    if (profile) for (const m of list) {
        if ((profile.anchored || profile.flying) && /gravity|vortex/.test(m.key)) m.w*=.05;
        if ((profile.mobile || profile.flying || profile.healing) && m.key==="ender_barrage") m.w*=6;
        if ((profile.armor || profile.finish) && m.key==="ender_blast") m.w*=6;
    }
    return list;
}
// Choose an attack from afar, teleport to where it works best, and let go. It stays put if it already stands well.
function fire(s,first=null) {
    const b=s.boss, e=s.target, list=offers(s);
    if (!list.length) return false;
    const move=roll(list), d=hdist(e.location,b.location), clear=!first && d<=move.to && inView(s,e) && (Math.abs(e.location.y-b.location.y)<4 || combat.observe(b,e)?.flying);
    let spot=null;
    if (!clear || d<Math.min(SHOW.from,move.at-1)) {
        if (first || system.currentTick>=s.warpReady) for (let at=move.at;at>=move.from && !spot;at-=3) spot=landing(s,e,"teleport_in",at);
        if (!spot && !(clear && d>=move.from)) return false;
    }
    s.toss=move.toss; s.spell=move.key;
    commit(s,[move.key]);
    if (!spot) run(s,...move.clips);
    else { run(s,first ?? "teleport_out","teleport_in",...move.clips); s.flee=spot; }
    return true;
}
// Vanish from an attack and answer it the way this round is going.
function reply(s,e,first) {
    const before=s.target;
    s.target=e;
    if (s.mode==="ranged" && fire(s,first) || engage(s,0,first)) return true;
    s.target=before;
    return false;
}
function nextRound(s,d) {
    s.mode=s.rounds++?s.mode==="melee"?"ranged":"melee":d>SHOW.from?"ranged":"melee";
    const [lo,hi]=SHOW[s.mode];
    s.moves=lo+Math.floor(Math.random()*(hi-lo+1)); s.until=system.currentTick+SHOW.time; s.opened=false;
}
function direct(s,d) {
    const b=s.boss, a=s.action, now=system.currentTick, dy=s.target.location.y-b.location.y, free=a!=="run_start";
    if (s.moves<=0 || now>=s.until) nextRound(s,d);
    const profile=combat.observe(b,s.target);
    if (free && !s.demo && (profile?.ranged || profile?.mobile) && !profile.flying &&
        d>7 && d<22 && now>=s.warpReady && now>=(s.feintReady??0) && landing(s,s.target,"teleport_behind")) {
        s.feintReady=now+260;
        // Show a charge, abandon it before release, then punish from behind.
        return run(s,"ender_charge_start","teleport_out","teleport_behind","cross_slash");
    }
    if (free && profile?.flying && now>=s.voidReady && inView(s,s.target) && d<=VOID.range) {
        s.spell="ender_barrage";
        return run(s,"ender_charge_start","ender_charge_loop","ender_barrage");
    }
    if (free && s.mode==="ranged") {
        // Somebody small within reach and a rival out of it: ammunition.
        if (d>THROW.from && Math.random()<GRAB.snatch && snatch(s,true)) return void s.moves--;
        if (fire(s)) return;
        if (now>=s.warpReady) nextRound(s,d); // no room for it here
    }
    if (free && s.mode==="melee" && now>=s.warpReady && (!s.opened || s.jam>25 || Math.abs(dy)>3 || d>REACH.run) && engage(s)) return;
    // Stuck behind something it cannot step over: jump at it.
    if (s.jam>45) {
        s.jam=0; s.closest=Infinity;
        const f=scale({...diff(s.target.location,b.location),y:0},1/(d||1));
        if (b.isOnGround && wall(b.dimension,add(b.location,{x:0,y:1.6,z:0}),f,5)<5) { b.setRotation({x:0,y:yaw(f)}); return start(s,"jump"); }
    }
    if (d>REACH.run || a==="run_start" || a==="run" && d>REACH.start) return start(s,a==="run_start" || a==="run"?"run":"run_start",a==="run_start" || a==="run"?16:undefined);
    if (d>REACH.start || Math.abs(dy)>4) return start(s,"combat_walk",12);
    if (combat.finishable(b,s.target)) {
        return run(s,"cross_slash","four_arm_slam");
    }
    // Shift around now and then instead of swinging nonstop.
    if (a==="combat_idle" && Math.random()<SHOW.strafe*(d<3?2:1)) return start(s,d<3?"walk_backward":choose(["strafe_left","strafe_right"]),24);
    attack(s);
}
function calm(s) {
    const a=s.action;
    if (a==="walk_start") { s.wander=rotate(heading(s.boss),Math.random()*160-80); return start(s,"walk",50+Math.floor(Math.random()*50)); }
    if (a==="walk") return start(s,"walk_stop");
    if (a!=="idle") return start(s,"idle");
    start(s,Math.random()<.4?"walk_start":choose(FIDGETS));
}
// A won duel: roars once the current move is over.
function cheer(s) {
    s.cheerBy=0;
    start(s,"spawn_roar");
}
cheers.set(ENDERMAN,(b,wait=CHEER_WAIT)=>{
    const s=states.get(b.id);
    if (!s || s.dead || s.demo) return;
    s.cheerBy=system.currentTick+wait;
    if (!HIDDEN.has(s.action) && !s.grab) s.queue=[];
    if (!s.queue.length && s.air===0 && (CALM.has(s.action) || s.action==="combat_idle")) cheer(s);
});
function decide(s,d) {
    const b=s.boss, a=s.action;
    if (a==="spawn" && b.getProperty("infected:emerging")) { b.setProperty("infected:emerging",false); return start(s,"spawn_roar"); }
    if (a==="jump" || a==="fall") return start(s,"fall");
    if (s.demo) return start(s,s.demo);
    if (a==="grab_reach") return clutch(s);
    if (HIDDEN.has(a)) { // reappear, whatever happened to the target meanwhile
        const next=s.target && s.queue.shift() || "teleport_in";
        if (!s.target) s.queue=[];
        if (next==="teleport_slam" && !s.locked) s.target=thickest(s);
        s.locked=false;
        if (!warp(s,next,s.target) && d>REACH.drop) {
            s.queue=[];
            return start(s,"teleport_in");
        }
        return start(s,next,s.queue.length && QUICK[next] || ticks[next]);
    }
    if (s.queue.length) {
        const step=s.queue.shift(), next=step==="finish"?finisher(s):step==="volley"?volley(s):step, there=s.target && d<=REACH.drop;
        // Drop the rest of a combo that has nobody left in front of it. A barrage still has to wind down.
        if (!statsOf(next) || there) return start(s,next);
        if (/^quad_barrage_(start|loop)$/.test(a)) { s.queue=[]; return start(s,"quad_barrage_finish"); }
        s.queue=[];
    }
    if (transform(s)) return;
    if (s.cheerBy>system.currentTick && !(s.target && getDuelPartner(b.id))) return cheer(s);
    if (!s.target && a==="run") return start(s,"run_stop");
    if (!s.target) return s.engaged ? (s.engaged=false,start(s,"disengage")) : calm(s);
    const off=wrap(yaw(diff(s.target.location,b.location))-b.getRotation().y);
    if (Math.abs(off)>70 && d>1.5) return start(s,Math.abs(off)>135?"turn_180":off>0?"turn_right":"turn_left");
    if (!s.engaged) { s.engaged=true; return start(s,"aggro"); }
    if (s.phase===2 && system.currentTick>=s.followReady && (statsOf(a) && !a.startsWith("teleport_") || SPELL.test(a)) && Math.random()<RAGE.follow) {
        s.followReady=system.currentTick+RAGE.followRest;
        if (s.moves>0 && system.currentTick>=s.warpReady && (s.mode==="ranged"?fire(s):engage(s))) return;
    }
    if (punish(s,d)) return;
    if (statsOf(a) || CHANGE.test(a) || /^(grab|block)_/.test(a) || SPELL.test(a) || REACT.test(a)) return start(s,"combat_idle",RAGE.beat[s.phase]);
    const cue=flow.plan(b,s.target);
    if (cue && heed(s,cue,d)) return;
    direct(s,d);
}
// --- the fight director (fight_flow.js) ----------------------------------------------------
function heed(s,cue,d) {
    const b=s.boss;
    switch (cue.do) {
        case "circle": start(s,d<cue.near?"walk_backward":d>cue.far?(d>REACH.run?"run_start":"combat_walk"):cue.side>0?"strafe_left":"strafe_right",d>cue.far?16:24); return true;
        case "rest": start(s,"combo_recover",FLOW_REST); return true; // winded: all four arms hang
        case "taunt": start(s,"aggro"); return true;
        case "wind": s.secondWind=true; start(s,"spawn_roar"); return true;
        case "desperate": commit(s,["void_explosion"]); s.spell="void_explosion"; if (d>8 && landing(s,s.target,"teleport_behind")) run(s,"teleport_out","teleport_behind","void_explosion");
            else run(s,"void_explosion"); return true;
        case "lock": return true;
    }
    return false;
}
const FLOW_REST=48;
const steady=s=>!s.queue.length && s.air===0 && !s.grab && !s.blocks && !s.demo && (DODGEABLE.test(s.action) || CALM.has(s.action) || s.action.endsWith("_recover"));
flow.moves.set(ENDERMAN,{
    hidden:b=>HIDDEN.has(states.get(b.id)?.action),
    target:b=>states.get(b.id)?.target,
    free:b=>{ const s=states.get(b.id); return !!s && !s.dead && steady(s); },
    // Forearms stacked against the rival's shove, round after round, until one of them gives.
    lock(b,foe,time) { const s=states.get(b.id); s.sore=0; b.removeEffect("resistance"); s.lock=foe; run(s,"guard_start",...Array(Math.max(1,Math.ceil(time/ticks.guard_loop))).fill("guard_loop")); voice(s,"ender_effort",.9,2); },
    unlock(b) { const s=states.get(b.id); if (!s || s.dead) return; s.sore=0; b.removeEffect("resistance"); s.lock=null; if (/^guard_(start|loop|hit)$/.test(s.action)) { s.queue=[]; start(s,"combat_idle",4); } },
    throw(b) { const s=states.get(b.id); s.lock=null; run(s,"guard_counter"); return -1; }, // its counter-shove throws
    // In the Zombie's arms it can only shove back: no warp takes it out.
    pin(b,left,by) {
        const s=states.get(b.id);
        if (!s || s.dead || s.demo || s.grab || /^spawn/.test(s.action) || HIDDEN.has(s.action)) return false;
        if (s.lock===by && /^guard_/.test(s.action) && s.action!=="guard_counter") return true;
        s.sore=0; b.removeEffect("resistance"); s.lock=by;
        run(s,...Array(Math.max(1,1+Math.ceil(left/ticks.guard_loop))).fill("guard_loop"));
        voice(s,"ender_pain",.9,2);
        return true;
    },
    unpin(b) { flow.moves.get(ENDERMAN).unlock(b); },
    react(b,tier,from) {
        const s=states.get(b.id);
        if (!s || s.dead || s.demo || s.action==="spawn" || s.action==="spawn_roar" || AIR.has(s.action) || s.grab || HIDDEN.has(s.action)) return false;
        const at=from?.isValid?.() ? diff(b.location,from.location) : scale(heading(b),-1), n=Math.hypot(at.x,at.z)||1, dir={x:at.x/n,y:0,z:at.z/n};
        if (tier==="stagger") { if (!DODGEABLE.test(s.action) && !CALM.has(s.action) && !s.action.endsWith("_recover")) return false; buckle(s,dir); return true; }
        if (REACT.test(s.action) && !/^(hurt_|stagger_light)/.test(s.action) || !combat.interrupt(b)) return false;
        s.poise=0; s.steady=system.currentTick+POISE.rest;
        reel(s,"stun_start",{dir,power:.45,then:["stun_end"]}); // thrown flat, then back up
        voice(s,"ender_pain",.9,2.2); shake(s,.35,.35);
        return true;
    },
});

// --- per tick ------------------------------------------------------------------------------
function brace(s) {
    const b=s.boss, now=system.currentTick, v=b.getVelocity();
    if (v.y<=BRACE.cap || b.isInWater || now<s.hop+8 || now<s.tossed+20) return;
    if (v.y>=BRACE.toss && now>=s.tossed+BRACE.rest) { s.tossed=now; return; }
    b.applyImpulse({x:0,y:BRACE.cap-v.y,z:0});
}
// The zombie boss is already on its way to slam it out of the air: that one connects.
const dunked=s=>near(s.boss,28).some(e=>e.typeId==="infected:mutant_zombie" && (e.getProperty("infected:teleporting") || e.getProperty("infected:slamming")));
function airborne(s) {
    const b=s.boss;
    if (s.action!=="jump") brace(s);
    if (s.action==="jump") {
        if (s.age===4) { const f=heading(b); b.applyImpulse({x:f.x*.35,y:.85,z:f.z*.35}); }
        s.drop=Math.max(s.drop,b.location.y);
        return;
    }
    s.air=b.isOnGround || b.isInWater ? 0 : s.air+1;
    if (s.action==="fall") {
        s.drop=Math.max(s.drop,b.location.y);
        if (s.air>0) {
            if (s.age!==4 || !s.target || dunked(s) || system.currentTick>s.tossed+30 || system.currentTick<s.warpReady || Math.random()>=BRACE.blink) return;
            if (reply(s,s.target,"teleport_out")) s.air=-ticks.teleport_out-2;
            return;
        }
        const heavy=s.drop-b.location.y>5;
        start(s,heavy?"land_heavy":"land_light");
        if (heavy) cry(s,"ender_slam",.9,2); else cry(s,"ender_step",.8,1.8);
        fx(b.dimension,"infected:slam_dirt_impact",b.location);
        if (heavy) shake(s,.35,.35);
    } else if (s.air>7) { s.queue=[]; s.drop=b.location.y+1; start(s,"fall"); }
}
function tickBoss(s) {
    const b=s.boss, now=system.currentTick;
    if (b.getProperty("infected:dying")) return tickDeath(s);
    if (combat.stopped(b)) return; // hit-stop: pose and script stand still together
    if (b.getProperty("infected:reset")) {
        for (const p of ["reset","enraged","critical"]) b.setProperty("infected:"+p,false);
        flow.forget(b.id);
        for (const k of Object.keys(s)) if (k.endsWith("Ready")) s[k]=0;
        s.grudge.clear(); s.odds.clear(); s.minds.clear();
        s.blockReady=now+80; // let the old blocks settle before loading another volley
        Object.assign(s,{sore:0,burden:0,recent:[],lock:null,secondWind:false,cheerBy:0,target:null,engaged:false,queue:[],demo:null,jam:0,closest:Infinity,poise:0,flee:null,phase:0,level:0,mode:"melee",rounds:0,moves:0,shown:new Map(),tried:new Map()});
        dismiss(s);
        start(s,"idle");
    }
    if (s.minions.length && (getDuelPartner(b.id) || combat.teams.has(b.id))) dismiss(s);
    const intro=s.action==="spawn" || s.action==="spawn_roar";
    // Hit too hard during an attack: the attack goes through, then it buckles.
    // Hurt a little less, it may raise its guard before the next attack.
    if (s.bruise && now-s.bruise.tick<40 && DODGEABLE.test(s.action) && !s.demo && !b.getProperty("infected:emerging")) {
        if (s.poise>=POISE.light) buckle(s,s.bruise.dir);
        else if (s.action==="combat_idle" && s.age===0 && s.poise>=GUARD.from && now>=s.guardReady && s.target && hdist(s.target.location,b.location)<GUARD.reach+4 && Math.random()<GUARD.chance) guard(s);
    }
    s.poise=Math.max(0,s.poise-POISE.decay);
    if (!intro) watchHealth(s);
    if (s.phase && now%(s.phase===2?5:12)===0) fx(b.dimension,"infected:ender_spark",add(b.location,{x:Math.random()*2-1,y:2.5+Math.random()*2.5,z:Math.random()*2-1}));
    if (b.isInWater && !s.demo && !intro && now%20===0) soak(s);
    if (s.target && lost(s)) s.target=SPELL.test(s.action) && !s.demo?acquire(s):null; // a spell goes on with the next victim
    if (!s.demo && !intro && !s.action.startsWith("teleport_") && now%(s.target?20:6)===0) {
        s.target=acquire(s);
        if (s.target && !s.engaged && CALM.has(s.action)) { s.queue=[]; s.duration=s.age; }
    }
    if (!s.target && s.engaged && loops.has(s.action) && !AIR.has(s.action) && !statsOf(s.action) && !SPELL.test(s.action) && !REACT.test(s.action)) s.duration=s.age;
    const d=s.target?hdist(s.target.location,b.location):0;
    if (/^(run|run_start|combat_walk)$/.test(s.action) && s.target && d<REACH.start-.8) s.duration=s.age;
    if (!s.lock) airborne(s);
    if (now>=s.murmur) { // nothing else to say
        if (CALM.has(s.action)) voice(s,"ender_idle",1,1.1);
        else if (s.engaged && !HIDDEN.has(s.action) && !REACT.test(s.action) && !CHANGE.test(s.action)) voice(s,"ender_growl",1.1,1.2);
    }
    if (!intro && !s.demo) { // answers a rival before carrying on
        observe(s);
        if (s.age>0 && s.air===0 && !b.isInWater && (evade(s) || s.target && DODGEABLE.test(s.action) && punish(s,d))) return;
    }
    const t=++s.age;
    if (s.action==="spawn_roar" && t===12) { if (s.secondWind) { s.secondWind=false; flow.roared(b); } voice(s,"ender_roar",1.1,2.6); shake(s,.3,.8); }
    if (WARPS[s.action]?.includes(t)) {
        s.target=nextVictim(s);
        warp(s,s.action,s.target);
        return;
    }
    if (!s.demo && t===climax(s.action)) count(s.shown,title(s.action));
    moveBody(s,d);
    swing(s,t);
    carry(s);
    if (s.age===t) gripBeat(s,t);
    if (s.age===t) blockBeat(s,t);
    if (s.age===t) castBeat(s,t);
    if (s.age===t) reactBeat(s,t);
    if (s.age===t) changeBeat(s,t);
    if (s.action==="death") deathBeat(s,t); // preview
    if (t>=s.duration) decide(s,d);
}

export function endermen() { return Array.from(states.values(),s=>s.boss); }
export function endermanLabel(id) { return (states.get(id)?.action ?? "idle").replace(/_(left|right)$/,"").replace(/^(quad_barrage)_.*/,"$1").replace(/^stun_.*/,"stunned").replace(/^guard_(start|loop|hit)$/,"guarding").replace(/^hurt_.*/,"hurt").replace(/^death$/,"dying").replace(/^awaken$/,"void awakening").replaceAll("_"," "); }
function adopt(b) {
    const fresh=b.getProperty("infected:emerging");
    const s={boss:b,phase:phaseOf(b),dead:false,slayer:null,tally:[],odds:new Map(),recent:[],watched:[],minds:new Map(),shots:[],flights:new Map(),evadeReady:0,shotReady:0,strikeReady:0,locked:false,hop:-99,tossed:-999,bruise:null,rank:0,spoke:0,hush:0,murmur:system.currentTick+MURMUR[0],followReady:0,mode:"melee",rounds:0,moves:0,until:0,opened:false,shown:new Map(),tried:new Map(),toss:null,grudge:new Map(),action:"",age:0,duration:1,queue:[],struck:new Set(),target:null,engaged:false,demo:null,jam:0,closest:Infinity,air:0,drop:-Infinity,walked:0,warpReady:0,dodgeReady:0,grabReady:0,blockReady:0,voidReady:0,poise:0,steady:0,felled:-Infinity,level:0,stunReady:0,guardReady:0,flinchReady:0,wetReady:0,spoil:0,flee:null,shove:null,spell:null,well:null,minions:[],burnt:new Map(),blocks:0,look:0,sore:0,braced:false,aim:null,burden:0,grab:null,prey:null,mark:null,visited:new Set()};
    states.set(b.id,s);
    if (b.getProperty("infected:dying")) { // reloaded during its death scene: the entity timer removes it
        Object.assign(s,{dead:true,action:"death",age:ticks.death});
        return s;
    }
    b.setProperty("infected:blocks",0); // a reload can catch it with full hands
    if (fresh) applyBossScaling(b);
    start(s,fresh?"spawn":"idle");
    return s;
}
world.afterEvents.entityHurt.subscribe(({hurtEntity:b,damage,damageSource:source})=>{
    const s=states.get(b?.id);
    if (!b?.isValid()) return;
    if (s?.dead || b.typeId===ENDERMAN && b.getProperty("infected:dying")) return;
    if (s?.grab) s.burden+=damage;
    if (s && !s.lock) s.sore+=damage;
    if (s && source?.damagingEntity?.isValid()) {
        const foe=source.damagingEntity;
        s.grudge.set(foe.id,system.currentTick);
        const bolt=source.damagingProjectile, d=hdist(foe.location,b.location), mind=s.minds.get(foe.id);
        if (mind) mind.hurtAt=system.currentTick;
        if (bolt) try { stings.set(bolt.typeId,damage); } catch {} // it may be gone already
        else if (!/projectile/i.test(source.cause ?? "")) {
            // Many add-ons script their projectiles and report the thrower only: blame whatever was flying right here.
            const near=d>6 && [...s.flights.values()].find(f=>hdist(f,b.location)<4 && system.currentTick-f.now<4);
            if (near) stings.set(near.type,damage);
            else feel(habits,mind,foe.typeId,damage,d,system.currentTick,/explosion/i.test(source.cause ?? "") || away(foe,b.location)>75);
        }
        s.slayer=foe.typeId==="minecraft:player"?{player:foe,tick:system.currentTick}:null;
        dodge(s,source.damagingEntity);
    }
    if (!s || !b.isValid()) return;
    const weak=s.demo?1:WEAK[s.action] ?? 1, health=b.getComponent("minecraft:health");
    if (weak>1 && health?.currentValue>1) { health.setCurrentValue(Math.max(1,health.currentValue-damage*(weak-1))); fx(b.dimension,"infected:ender_spark",centre(b)); }
    if (!combat.protectedNow(b)) react(s,damage,source);
});
world.afterEvents.entityDie.subscribe(({deadEntity:b})=>{
    const s=states.get(b?.id);
    if (!s) return;
    release(s); dismiss(s);
    states.delete(b.id);
    if (!s.dead) handleDuelDeath(b);
});
// Preview any clip in game: /scriptevent infected:enderman_play hammer_fist   ("off" resumes the fight)
system.afterEvents.scriptEventReceive.subscribe(({id,message})=>{
    if (id!=="infected:enderman_play") return;
    const clip=message.trim();
    if (clip!=="off" && !POSES.includes(clip)) return world.sendMessage("§cUnknown clip. Try: §7"+POSES.join(", "));
    for (const s of states.values()) {
        if (s.dead) continue;
        s.boss.setProperty("infected:emerging",false);
        Object.assign(s,{demo:clip==="off"?null:clip,target:null,engaged:false,queue:[]});
        start(s,clip==="off"?"idle":clip);
    }
});
system.runInterval(()=>{
    const seen=new Set();
    for (const b of loadedBosses(ENDERMAN)) {
        seen.add(b.id);
        try {
            const dim=b.dimension;
            if (!(b.getComponent("minecraft:health")?.currentValue>0)) continue;
            const s=states.get(b.id) ?? adopt(b);
            s.boss=b;
            if (accessible(dim,b.location)) tickBoss(s);
        } catch (error) {
            if (!chunkUnavailable(error)) warnOnce("Mutant Enderman",error);
        }
    }
    for (const [id,s] of states) {
        if (!seen.has(id)) { release(s); dismiss(s); states.delete(id); }
        else if (system.currentTick%200===0) for (const [foe,t] of s.grudge) if (system.currentTick-t>FOE.memory) s.grudge.delete(foe);
    }
    updateLaunches();
    updateThrown();
    updateRocks();
    updateBolts();
    flushPools();
},1);

export function endermanStats() { return `rocks ${rocks.size}, void bolts ${bolts.size}, throws ${thrown.size}`; }
