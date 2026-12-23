import { world, system, GameMode, EntityDamageCause } from "@minecraft/server";
import { arenaState, applyBossScaling, getDuelPartner, handleDuelDeath } from "./battle_tools.js";
import { ticks, POSES, LOOPS, CONTACTS, BLOWS, WARPS } from "./enderman_clips.js";

// Mutant Enderman. One full-body pose at a time (infected:pose). enderman_clips.js is generated
// from the model, so contact ticks and fist positions always follow the animations.
// Built for mob battles first: it hunts rival mobs before players, jumps between them and
// picks sweeping moves when it is surrounded. Still to come: grabs, stagger, phases and its own death sequence.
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
const SPECIAL=.35;   // chance that an attack is a signature move; never two in a row
const BARRAGE=[2,4];
// Signature moves that clear a crowd, and how likely it is to pick one with CROWD fighters around it.
const SWEEPS=/^(spinning_lariat|four_arm_slam|ground_pummel|cross_slash|crusher_clap)$/, CROWD=3, SWEEP=.65;
// What follows teleport_out. The chain visits a different enemy with each of its three blows.
export const BLINKS=[["teleport_strike"],["teleport_uppercut"],["teleport_slam"],["teleport_chain","teleport_recover"],
    ["teleport_behind","cross_slash"],["teleport_behind","backhand_left","backhand_right"]];
// Ticks between teleports, chance per decision from afar and up close, chance to dodge a hit and its cooldown.
export const WARP={ rest:80, far:.5, near:.12, dodge:.3, dodgeRest:140, range:28 };
// Blocks from the target that each clip appears at.
const ARRIVE={ teleport_strike:3.6, teleport_uppercut:3, teleport_slam:3, teleport_chain:3.4, teleport_behind:4, teleport_in:8 };
// Between combo hits the victim is only knocked as far as the next lunge covers.
const LINK={ travel:2.5, lift:.22 };
const FLURRY={ creep:.14, turn:4 }; // blocks and degrees per tick while blows are already landing
const BEAT=8;        // breather between attacks
const RECOVER=.45;   // chance that a combo ends in the long opening for the player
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
const DODGEABLE=/^(combat_idle|combat_walk|walk_backward|strafe_left|strafe_right|run|run_start)$/;
const states=new Map(), launches=new Map(), pools=new Map();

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
function cry(s,name,pitch=1,volume=1) {
    try { s.boss.dimension.playSound(name.includes(".")?name:"infected.mutant."+name,s.boss.location,{pitch:pitch*(.95+Math.random()*.1),volume}); } catch {}
}
function fx(dim,name,at) { try { dim.spawnParticle(name,at); } catch {} }
function shake(s,power,time) {
    const {dimension:dim,location}=s.boss;
    for (const p of dim.getEntities({type:"minecraft:player",location,maxDistance:14}))
        try { p.runCommand(`camerashake add @s ${power} ${time} positional`); } catch {}
}
const chunkUnavailable=error=>error?.name==="LocationInUnloadedChunkError" || String(error).startsWith("LocationInUnloadedChunkError:");
function accessible(dim,p) {
    try { return dim.getBlock(p)!==undefined; }
    catch (error) { if (chunkUnavailable(error)) return false; throw error; }
}
function wall(dim,from,dir,reach) {
    const hit=dim.getBlockFromRay(from,dir,{maxDistance:reach,includePassableBlocks:false});
    return hit ? length(diff(add(hit.block.location,hit.faceLocation),from)) : reach;
}
// Probed above a one-block step, which it walks straight over.
const clearance=(b,dir,reach)=>Math.min(...[1.6,3.4,4.8].map(h=>wall(b.dimension,add(b.location,{x:0,y:h,z:0}),dir,reach)));
// Height change of the standable surface at p (+1..-4), or null over a pit or lava.
function groundAt(dim,p) {
    const x=Math.floor(p.x), y=Math.floor(p.y), z=Math.floor(p.z);
    for (let dy=1;dy>=-4;dy--) {
        const below=dim.getBlock({x,y:y+dy-1,z}), at=dim.getBlock({x,y:y+dy,z});
        if (!below || !at || below.typeId?.includes("lava") || at.typeId?.includes("lava")) return null;
        if (below.isAir===false && below.isLiquid!==true && at.isAir!==false) return dy;
    }
    return null;
}

// --- targets -------------------------------------------------------------------------------
function hostile(e,owner) {
    if (!e?.isValid() || e.id===owner.id || e.typeId===ENDERMAN || e.typeId==="minecraft:tnt" || e.getProperty?.("infected:dying")) return false;
    if (e.typeId==="minecraft:player" && [GameMode.creative,GameMode.spectator].includes(e.getGameMode())) return false;
    return !e.getComponent("minecraft:type_family")?.hasTypeFamily("inanimate") && e.getComponent("minecraft:health")?.currentValue>0;
}
const near=(b,r)=>b.dimension.getEntities({location:b.location,maxDistance:r,excludeFamilies:["inanimate","mutant_enderman"]}).filter(e=>hostile(e,b));
const fighter=e=>e.typeId==="minecraft:player" || e.getComponent("minecraft:health").effectiveMax>=60 || !!e.getComponent("minecraft:type_family")?.hasTypeFamily("monster");
const angry=(s,e)=>system.currentTick-(s.grudge.get(e.id) ?? -Infinity)<FOE.memory;
// Enemies worth teleporting to or sweeping: only the partner in a duel, and players only if they are part of the fight.
function rivals(s,r) {
    const duel=getDuelPartner(s.boss.id), list=near(s.boss,r).filter(fighter);
    return duel?list.filter(e=>e.id===duel):list.filter(e=>e.typeId!=="minecraft:player" || e.id===s.target?.id || angry(s,e));
}
// Same taste as the other bosses: rival mobs first, then players, harmless animals last.
function appeal(s,e,duel) {
    if (e.id===duel) return -1000;
    const max=e.getComponent("minecraft:health").effectiveMax, grudge=angry(s,e);
    return length(diff(e.location,s.boss.location))-Math.min(10,max/60)+(e.typeId==="minecraft:player"?FOE.player:grudge || fighter(e)?0:FOE.fauna)
        +(grudge?FOE.grudge:0)+(e.id===s.target?.id?FOE.keep:0);
}
function acquire(s) {
    const b=s.boss, duel=getDuelPartner(b.id);
    let best=null, low=Infinity;
    for (const e of near(b,48)) {
        const score=appeal(s,e,duel);
        if (score<low && accessible(b.dimension,e.location)) { low=score; best=e; }
    }
    return best;
}
const lost=s=>!hostile(s.target,s.boss) || s.target.dimension.id!==s.boss.dimension.id || hdist(s.target.location,s.boss.location)>60 ||
    !accessible(s.boss.dimension,s.target.location);

// --- damage --------------------------------------------------------------------------------
// Knockback lands one tick after the damage, or vanilla's own knockback would overwrite it.
// Rival mobs steer themselves and would cancel a single impulse, so they are also carried
// along the whole distance in collision-checked steps.
function launch(e,dir,travel,lift) {
    const old=launches.get(e.id);
    if (old && old.travel-old.step*old.stride>travel) return;
    const steps=Math.max(4,Math.round(travel*1.25));
    launches.set(e.id,{e,dir,travel,lift,steps,stride:travel/steps,step:0,due:system.currentTick+1,from:null});
}
function carryLaunch(l) {
    const {e,dir,travel,lift}=l;
    if (!e.isValid()) return false;
    if (!l.from) {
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
function harm(b,e,power,light) {
    const pool=pools.get(e.id);
    if (pool && light) { pool.amount+=power; return; }
    pools.set(e.id,{b,e,amount:0,due:system.currentTick+WINDOW});
    e.applyDamage((power+(pool?.amount ?? 0))*arenaState.damageMultiplier,{damagingEntity:b,cause:EntityDamageCause.entityAttack});
}
function flushPools() {
    for (const [id,{b,e,amount,due}] of pools) {
        if (system.currentTick<due) continue;
        pools.delete(id);
        try { if (amount>0 && e.isValid() && b.isValid()) harm(b,e,amount); } catch {}
    }
}
// Distance from a point to a victim's upright body.
function bodyGap(e,p) {
    const y=clamp(p.y,e.location.y,e.getHeadLocation().y);
    return Math.hypot(e.location.x-p.x,y-p.y,e.location.z-p.z)-(e.typeId.startsWith("infected:")?.9:.3);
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
        harm(b,e,power,light);
        const out={...diff(e.location,b.location),y:0}, n=length(out);
        launch(e,s.action==="spinning_lariat" && n>.1?scale(out,1/n):f,travel,lift);
        fx(b.dimension,"infected:slam_fist_impact",centre(e));
        cry(s,"stomp",1.25,1.2);
    }
}
function swing(s,t) {
    const stats=statsOf(s.action);
    if (!stats) return;
    const blows=BLOWS[s.action], quake=QUAKES[s.action];
    if (t===CRIES[s.action]) cry(s,"mob.endermen.scream",.55,2);
    if (t===blows[0]-10) cry(s,"effort",.75,1.2);
    if (blows.some(n=>t===Math.max(1,n-3))) cry(s,"sweep",.7,1.6);
    const row=CONTACTS[s.action].find(r=>r[0]===t);
    if (!row) return;
    const fresh=blows.includes(t), blow=blows.filter(n=>n<=t).length-1;
    if (fresh) s.struck=new Set();
    strike(s,row.slice(1),Array.isArray(stats[0])?stats[blow]:stats);
    if (!fresh) return;
    if (quake && !(s.action==="teleport_chain" && blow<2)) {
        for (const p of row.slice(1)) fx(s.boss.dimension,"infected:slam_dirt_impact",{...bodyPoint(s.boss,p),y:s.boss.location.y+.1});
        cry(s,"landing",.75,2);
        shake(s,quake,.35);
    } else if (s.action==="crusher_clap") { cry(s,"landing",1.2,1.8); shake(s,.35,.3); }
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
    drive(b,s.way.x*speed,s.way.z*speed,step?.42:0);
}
function footfalls(s,stride) {
    const at=s.boss.location, last=s.last ?? at;
    s.last={...at};
    s.walked+=Math.min(1.5,hdist(at,last));
    if (s.walked<stride/2) return;
    s.walked=0;
    cry(s,"step",.75,1.1);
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
    if (!s.target) return;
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
function landing(s,e,clip) {
    const dim=s.boss.dimension, foe=e.location, room=clip==="teleport_slam"?12:4.2, dist=ARRIVE[clip]+(e.typeId.startsWith("infected:")?.9:0), back=scale(heading(e),-1);
    for (const angle of [0,35,-35,70,-70,110,-110,150,-150,180]) {
        const v=rotate(back,angle), p={x:foe.x+v.x*dist,y:foe.y+2.5,z:foe.z+v.z*dist};
        if (!accessible(dim,p) || wall(dim,{...foe,y:foe.y+1.2},v,dist)<dist) continue;
        const floor=dim.getBlockFromRay(p,{x:0,y:-1,z:0},{maxDistance:7,includePassableBlocks:false});
        if (!floor) continue;
        const spot={x:p.x,y:floor.block.location.y+1,z:p.z};
        if (spot.y>p.y || dim.getBlock(spot)?.isLiquid!==false) continue;
        const roomy=[[0,0],[.9,.9],[.9,-.9],[-.9,.9],[-.9,-.9]].every(([x,z])=>wall(dim,{x:spot.x+x,y:spot.y+1.05,z:spot.z+z},{x:0,y:1,z:0},room)>=room);
        if (roomy) return spot;
    }
    return null;
}
// Move while the body is invisible. Without a free spot it reappears where it was.
function warp(s,clip,e) {
    const b=s.boss, dim=b.dimension, from={...b.location}, spot=e && landing(s,e,clip);
    fx(dim,"infected:ender_warp",from);
    cry(s,"mob.endermen.portal",.6,2);
    s.warpReady=system.currentTick+WARP.rest;
    if (!spot) return;
    const path=diff(spot,from), n=Math.min(8,Math.floor(length(path)/2.5));
    for (let i=1;i<=n;i++) fx(dim,"infected:ender_trail",add(from,scale(path,i/(n+1))));
    b.teleport(spot);
    b.clearVelocity();
    b.setRotation({x:0,y:yaw(diff(e.location,spot))});
    s.last=undefined; s.way=undefined; s.air=0; s.jam=0; s.closest=Infinity;
    fx(dim,"infected:ender_warp",spot);
    cry(s,"mob.endermen.portal",.75,2);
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
function blink(s) {
    const n=rivals(s,WARP.range).length, pick=name=>BLINKS.filter(l=>l[0]===name);
    const list=[...BLINKS,...(n>1?[...pick("teleport_chain"),...pick("teleport_chain")]:[]),...(n>=CROWD?[...pick("teleport_slam"),...pick("teleport_slam")]:[])];
    const move=choose(list.filter(l=>l!==s.blink));
    if (!landing(s,s.target,move[0])) { s.warpReady=system.currentTick+20; return false; }
    s.blink=move; s.combo=move;
    run(s,"teleport_out",...move);
    return true;
}
// Hit while on its feet between attacks: slip away, then answer the attacker or make some room.
function dodge(s,foe) {
    const now=system.currentTick;
    if (s.demo || now<s.dodgeReady || !DODGEABLE.test(s.action) || !hostile(foe,s.boss) || Math.random()>=WARP.dodge) return;
    if (hdist(foe.location,s.boss.location)>WARP.range) return;
    s.dodgeReady=now+WARP.dodgeRest;
    if (!getDuelPartner(s.boss.id)) s.target=foe;
    s.engaged=true;
    run(s,"teleport_dodge",choose(["teleport_strike","teleport_uppercut","teleport_in"]));
}

// --- actions -------------------------------------------------------------------------------
function start(s,pose,duration=ticks[pose]) {
    if (pose===s.action && !loops.has(pose)) { // a repeated value would not replay the clip
        s.queue.unshift(pose);
        pose="combat_idle"; duration=2;
    }
    if (pose!==s.action) s.way=undefined;
    s.action=pose; s.age=0; s.duration=duration; s.struck=new Set();
    s.boss.setProperty("infected:pose",POSES.indexOf(pose));
    if (pose==="teleport_chain") s.visited=new Set();
    if (pose==="aggro") cry(s,"mob.endermen.stare",.6,1.4);
}
function run(s,...list) { s.queue=list; start(s,s.queue.shift()); }
function attack(s) {
    const crowd=rivals(s,7).length>=CROWD && Math.random()<SWEEP;
    const special=!SIGNATURES.includes(s.combo) && (crowd || Math.random()<SPECIAL);
    const combo=choose((!special?COMBOS:crowd?SIGNATURES.filter(c=>c.every(m=>SWEEPS.test(m))):SIGNATURES).filter(c=>c!==s.combo && c!==s.signature));
    s.combo=combo; s.jam=0; s.closest=Infinity;
    if (!special) return run(s,...combo,...(combo.length>1 && Math.random()<RECOVER?["melee_recover"]:[]));
    s.signature=combo;
    const n=BARRAGE[0]+Math.floor(Math.random()*(BARRAGE[1]-BARRAGE[0]+1));
    // Its longest chains always end in the big opening.
    const spent=/^(combo_finisher|quad_barrage_finish)$/.test(combo[combo.length-1]) || Math.random()<RECOVER;
    run(s,...combo.flatMap(c=>c==="quad_barrage_loop"?Array(n).fill(c):[c]),...(spent?["combo_recover"]:[]));
}
function calm(s) {
    const a=s.action;
    if (a==="walk_start") { s.wander=rotate(heading(s.boss),Math.random()*160-80); return start(s,"walk",50+Math.floor(Math.random()*50)); }
    if (a==="walk") return start(s,"walk_stop");
    if (a!=="idle") return start(s,"idle");
    start(s,Math.random()<.4?"walk_start":choose(FIDGETS));
}
function decide(s,d) {
    const b=s.boss, a=s.action;
    if (a==="spawn" && b.getProperty("infected:emerging")) { b.setProperty("infected:emerging",false); return start(s,"spawn_roar"); }
    if (a==="jump" || a==="fall") return start(s,"fall");
    if (s.demo) return start(s,s.demo);
    if (HIDDEN.has(a)) { // reappear, whatever happened to the target meanwhile
        const next=s.target && s.queue.shift() || "teleport_in";
        if (!s.target) s.queue=[];
        if (next==="teleport_slam") s.target=thickest(s);
        warp(s,next,s.target);
        return start(s,next);
    }
    if (s.queue.length) {
        const next=s.queue.shift(), there=s.target && d<=REACH.drop;
        // Drop the rest of a combo that has nobody left in front of it. A barrage still has to wind down.
        if (!statsOf(next) || there) return start(s,next);
        if (/^quad_barrage_(start|loop)$/.test(a)) { s.queue=[]; return start(s,"quad_barrage_finish"); }
        s.queue=[];
    }
    if (!s.target && a==="run") return start(s,"run_stop");
    if (!s.target) return s.engaged ? (s.engaged=false,start(s,"disengage")) : calm(s);
    const off=wrap(yaw(diff(s.target.location,b.location))-b.getRotation().y);
    if (Math.abs(off)>70 && d>1.5) return start(s,Math.abs(off)>135?"turn_180":off>0?"turn_right":"turn_left");
    if (!s.engaged) { s.engaged=true; return start(s,"aggro"); }
    if (statsOf(a)) return start(s,"combat_idle",BEAT);
    const dy=s.target.location.y-b.location.y;
    if (system.currentTick>=s.warpReady && a!=="run_start" && (s.jam>25 || Math.abs(dy)>3 || Math.random()<(d>REACH.run?WARP.far:WARP.near)) && blink(s)) return;
    // Stuck behind something it cannot step over: jump at it.
    if (s.jam>45) {
        s.jam=0; s.closest=Infinity;
        const f=scale({...diff(s.target.location,b.location),y:0},1/(d||1));
        if (b.isOnGround && wall(b.dimension,add(b.location,{x:0,y:1.6,z:0}),f,5)<5) { b.setRotation({x:0,y:yaw(f)}); return start(s,"jump"); }
    }
    if (d>REACH.run || a==="run_start" || a==="run" && d>REACH.start) return start(s,a==="run_start" || a==="run"?"run":"run_start",a==="run_start" || a==="run"?16:undefined);
    if (d>REACH.start || Math.abs(dy)>4) return start(s,"combat_walk",12);
    // Shift around now and then instead of swinging nonstop.
    if (a==="combat_idle" && Math.random()<(d<3?.35:.18)) return start(s,d<3?"walk_backward":choose(["strafe_left","strafe_right"]),24);
    attack(s);
}

// --- per tick ------------------------------------------------------------------------------
function airborne(s) {
    const b=s.boss;
    if (s.action==="jump") {
        if (s.age===4) { const f=heading(b); b.applyImpulse({x:f.x*.35,y:.85,z:f.z*.35}); }
        s.drop=Math.max(s.drop,b.location.y);
        return;
    }
    s.air=b.isOnGround || b.isInWater ? 0 : s.air+1;
    if (s.action==="fall") {
        s.drop=Math.max(s.drop,b.location.y);
        if (s.air>0) return;
        const heavy=s.drop-b.location.y>5;
        start(s,heavy?"land_heavy":"land_light");
        cry(s,"landing",heavy?.7:.95,heavy?2:1);
        fx(b.dimension,"infected:slam_dirt_impact",b.location);
        if (heavy) shake(s,.35,.35);
    } else if (s.air>7) { s.queue=[]; s.drop=b.location.y+1; start(s,"fall"); }
}
function tickBoss(s) {
    const b=s.boss, now=system.currentTick;
    if (b.getProperty("infected:reset")) {
        b.setProperty("infected:reset",false);
        Object.assign(s,{target:null,engaged:false,queue:[],demo:null,jam:0,closest:Infinity});
        start(s,"idle");
    }
    const intro=s.action==="spawn" || s.action==="spawn_roar";
    if (s.target && lost(s)) s.target=null;
    if (!s.demo && !intro && !s.action.startsWith("teleport_") && now%(s.target?20:6)===0) {
        s.target=acquire(s);
        if (s.target && !s.engaged && CALM.has(s.action)) { s.queue=[]; s.duration=s.age; }
    }
    if (!s.target && s.engaged && loops.has(s.action) && !AIR.has(s.action) && !statsOf(s.action)) s.duration=s.age;
    const d=s.target?hdist(s.target.location,b.location):0;
    if (/^(run|run_start|combat_walk)$/.test(s.action) && s.target && d<REACH.start-.8) s.duration=s.age;
    airborne(s);
    const t=++s.age;
    if (s.action==="spawn_roar" && t===12) { cry(s,"mob.endermen.scream",.5,2.4); shake(s,.3,.8); }
    if (WARPS[s.action]?.includes(t)) {
        s.target=nextVictim(s);
        warp(s,s.action,s.target);
        return;
    }
    moveBody(s,d);
    swing(s,t);
    if (t>=s.duration) decide(s,d);
}

export function endermen() { return Array.from(states.values(),s=>s.boss); }
export function endermanLabel(id) { return (states.get(id)?.action ?? "idle").replace(/_(left|right)$/,"").replace(/^(quad_barrage)_.*/,"$1").replaceAll("_"," "); }
function adopt(b) {
    const fresh=b.getProperty("infected:emerging");
    const s={boss:b,grudge:new Map(),action:"",age:0,duration:1,queue:[],struck:new Set(),target:null,engaged:false,demo:null,jam:0,closest:Infinity,air:0,drop:-Infinity,walked:0,warpReady:0,dodgeReady:0,visited:new Set()};
    states.set(b.id,s);
    if (fresh) applyBossScaling(b);
    start(s,fresh?"spawn":"idle");
    return s;
}
world.afterEvents.entityHurt.subscribe(({hurtEntity:b,damageSource:source})=>{
    const s=states.get(b?.id);
    if (s && source?.damagingEntity) {
        s.grudge.set(source.damagingEntity.id,system.currentTick);
        dodge(s,source.damagingEntity);
    }
});
world.afterEvents.entityDie.subscribe(({deadEntity:b})=>{
    if (states.delete(b?.id)) handleDuelDeath(b);
});
// Preview any clip in game: /scriptevent infected:enderman_play hammer_fist   ("off" resumes the fight)
system.afterEvents.scriptEventReceive.subscribe(({id,message})=>{
    if (id!=="infected:enderman_play") return;
    const clip=message.trim();
    if (clip!=="off" && !POSES.includes(clip)) return world.sendMessage("§cUnknown clip. Try: §7"+POSES.join(", "));
    for (const s of states.values()) {
        s.boss.setProperty("infected:emerging",false);
        Object.assign(s,{demo:clip==="off"?null:clip,target:null,engaged:false,queue:[]});
        start(s,clip==="off"?"idle":clip);
    }
});
system.runInterval(()=>{
    const seen=new Set();
    for (const id of ["overworld","nether","the_end"]) {
        const dim=world.getDimension(id);
        for (const b of dim.getEntities({type:ENDERMAN})) {
            seen.add(b.id);
            try {
                if (!(b.getComponent("minecraft:health")?.currentValue>0)) continue;
                const s=states.get(b.id) ?? adopt(b);
                s.boss=b;
                if (accessible(dim,b.location)) tickBoss(s);
            } catch (error) {
                if (!chunkUnavailable(error)) console.warn("Mutant Enderman: "+error+"\n"+(error?.stack ?? ""));
            }
        }
    }
    for (const [id,s] of states) {
        if (!seen.has(id)) states.delete(id);
        else if (system.currentTick%200===0) for (const [foe,t] of s.grudge) if (system.currentTick-t>FOE.memory) s.grudge.delete(foe);
    }
    updateLaunches();
    flushPools();
},1);
