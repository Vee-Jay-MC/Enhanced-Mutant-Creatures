import { world, system, GameMode, EntityDamageCause } from "@minecraft/server";
import { arenaState, applyBossScaling, getDuelPartner, handleDuelDeath } from "./battle_tools.js";
import { ticks, POSES, LOOPS, CONTACTS } from "./enderman_clips.js";

// Mutant Enderman. One full-body pose at a time (infected:pose). enderman_clips.js is generated
// from the model, so contact ticks and fist positions always follow the animations.
// Still to come: teleports, four-arm combos, stagger, phases and its own death sequence.
const ENDERMAN="infected:mutant_enderman";

// --- balance -------------------------------------------------------------------------------
// power, radius around the contact point, blocks of knockback, lift
export const MELEE={ jab_lower:[9,1.5,2,.2], punch_upper:[18,1.8,7,.4], double_punch:[24,1.8,9,.5], backhand:[18,1.8,8,.4],
    uppercut:[20,1.9,4,.95], claw_swipe:[17,1.8,5,.35], hammer_fist:[30,2.8,8,.65], stomp:[16,2.8,5,.5], kick:[20,1.8,10,.45] };
// It opens from START blocks away and steps in during the windup until STAND blocks away.
export const REACH={ start:5.5, stand:3.6, drop:9, lunge:.32, run:10 };
export const COMBOS=[["punch_upper_right"],["punch_upper_left"],["kick"],["hammer_fist"],["double_punch"],
    ["jab_lower_right","jab_lower_left","punch_upper_right"],["jab_lower_left","jab_lower_right","uppercut_left"],
    ["claw_swipe_right","claw_swipe_left"],["backhand_left","backhand_right"],["backhand_right","kick"],
    ["stomp_left","hammer_fist"],["stomp_right","double_punch"],["jab_lower_left","uppercut_right"]];
// Between combo hits the victim is only knocked as far as the next lunge covers.
const LINK={ travel:2.5, lift:.22 };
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
const states=new Map(), launches=new Map();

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
// Same taste as the other bosses: rival mobs first, then players, harmless animals last.
function appeal(s,e,duel) {
    if (e.id===duel) return -1000;
    const max=e.getComponent("minecraft:health").effectiveMax, grudge=system.currentTick-(s.grudge.get(e.id) ?? -Infinity)<FOE.memory;
    const fighter=grudge || max>=60 || e.getComponent("minecraft:type_family")?.hasTypeFamily("monster");
    return length(diff(e.location,s.boss.location))-Math.min(10,max/60)+(e.typeId==="minecraft:player"?FOE.player:fighter?0:FOE.fauna)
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
function launch(e,dir,travel,lift) { launches.set(e.id,{e,dir,travel,lift,due:system.currentTick+1}); }
function updateLaunches() {
    for (const [id,{e,dir,travel,lift,due}] of launches) {
        if (system.currentTick<due) continue;
        launches.delete(id);
        try {
            if (!e.isValid()) continue;
            if (e.typeId!=="minecraft:player") { e.clearVelocity(); e.applyImpulse({x:dir.x*travel/7,y:lift,z:dir.z*travel/7}); continue; }
            try { e.applyKnockback({x:dir.x*travel/6,z:dir.z*travel/6},lift); }
            catch { e.applyKnockback(dir.x,dir.z,travel/6,lift); }
        } catch {}
    }
}
// Distance from a point to a victim's upright body.
function bodyGap(e,p) {
    const y=clamp(p.y,e.location.y,e.getHeadLocation().y);
    return Math.hypot(e.location.x-p.x,y-p.y,e.location.z-p.z)-(e.typeId.startsWith("infected:")?.9:.3);
}
// Sweep from the torso to each fist so point-blank victims are hit too. One hit per victim per swing.
function strike(s,points,[power,radius,travel,lift]) {
    const b=s.boss, f=heading(b), linked=!!s.queue[0] && !!statsOf(s.queue[0]);
    if (linked) { travel=Math.min(travel,LINK.travel); lift=Math.min(lift,LINK.lift); }
    for (const e of near(b,10)) {
        if (s.struck.has(e.id)) continue;
        const reached=points.some(p=>{
            const to=bodyPoint(b,[p[0],Math.min(p[1],32),p[2]]), from={x:b.location.x,y:to.y,z:b.location.z};
            return [.35,.6,.8,1].some(k=>bodyGap(e,add(from,scale(diff(to,from),k)))<=radius);
        });
        if (!reached) continue;
        s.struck.add(e.id);
        e.applyDamage(power*arenaState.damageMultiplier,{damagingEntity:b,cause:EntityDamageCause.entityAttack});
        launch(e,f,travel,lift);
        fx(b.dimension,"infected:slam_fist_impact",centre(e));
        cry(s,"stomp",1.25,1.2);
    }
}
function swing(s,t) {
    const stats=statsOf(s.action);
    if (!stats) return;
    const rows=CONTACTS[s.action], first=rows[0][0], ground=/^(hammer|stomp)/.test(s.action);
    if (t===Math.max(1,first-10)) cry(s,"effort",.75,1.2);
    if (t===Math.max(1,first-3)) cry(s,"sweep",.7,1.6);
    const row=rows.find(r=>r[0]===t);
    if (!row) return;
    strike(s,row.slice(1),stats);
    if (t!==first) return;
    if (ground) {
        const at=bodyPoint(s.boss,row[1]);
        fx(s.boss.dimension,"infected:slam_dirt_impact",{...at,y:s.boss.location.y+.1});
        cry(s,"landing",.75,2);
        shake(s,s.action==="hammer_fist"?.4:.25,.35);
    } else if (s.struck.size) shake(s,.18,.2);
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
    const cue=CONTACTS[a]?.[0][0];
    // Track and step in during the windup, then commit just before contact.
    if (!cue || t>=cue-2) return;
    face(b,yaw(f),9);
    if (b.isOnGround && d>REACH.stand && d<REACH.drop && clearance(b,f,2.4)>2 && groundAt(b.dimension,add(b.location,scale(f,1.8)))!==null) {
        const go=Math.min(REACH.lunge,d-REACH.stand);
        drive(b,f.x*go,f.z*go);
    }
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
    if (pose==="aggro") cry(s,"mob.endermen.stare",.6,1.4);
}
function run(s,...list) { s.queue=list; start(s,s.queue.shift()); }
function attack(s) {
    const combo=choose(COMBOS.filter(c=>c!==s.combo));
    s.combo=combo; s.jam=0; s.closest=Infinity;
    run(s,...combo,...(combo.length>1 && Math.random()<RECOVER?["melee_recover"]:[]));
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
    if (s.queue.length) {
        const next=s.queue.shift();
        // Drop the rest of a combo that has nobody left in front of it.
        if (!statsOf(next) || s.target && d<=REACH.drop) return start(s,next);
        s.queue=[];
    }
    if (!s.target && a==="run") return start(s,"run_stop");
    if (!s.target) return s.engaged ? (s.engaged=false,start(s,"disengage")) : calm(s);
    const off=wrap(yaw(diff(s.target.location,b.location))-b.getRotation().y);
    if (Math.abs(off)>70 && d>1.5) return start(s,Math.abs(off)>135?"turn_180":off>0?"turn_right":"turn_left");
    if (!s.engaged) { s.engaged=true; return start(s,"aggro"); }
    if (statsOf(a)) return start(s,"combat_idle",BEAT);
    // Stuck behind something it cannot step over: jump at it.
    if (s.jam>45) {
        s.jam=0; s.closest=Infinity;
        const f=scale({...diff(s.target.location,b.location),y:0},1/(d||1));
        if (b.isOnGround && wall(b.dimension,add(b.location,{x:0,y:1.6,z:0}),f,5)<5) { b.setRotation({x:0,y:yaw(f)}); return start(s,"jump"); }
    }
    const dy=s.target.location.y-b.location.y;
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
    if (!s.demo && !intro && now%(s.target?20:6)===0) {
        s.target=acquire(s);
        if (s.target && !s.engaged && CALM.has(s.action)) { s.queue=[]; s.duration=s.age; }
    }
    if (!s.target && s.engaged && loops.has(s.action) && !AIR.has(s.action)) s.duration=s.age;
    const d=s.target?hdist(s.target.location,b.location):0;
    if (/^(run|run_start|combat_walk)$/.test(s.action) && s.target && d<REACH.start-.8) s.duration=s.age;
    airborne(s);
    const t=++s.age;
    if (s.action==="spawn_roar" && t===12) { cry(s,"mob.endermen.scream",.5,2.4); shake(s,.3,.8); }
    moveBody(s,d);
    swing(s,t);
    if (t>=s.duration) decide(s,d);
}

export function endermen() { return Array.from(states.values(),s=>s.boss); }
export function endermanLabel(id) { return (states.get(id)?.action ?? "idle").replace(/_(left|right)$/,"").replaceAll("_"," "); }
function adopt(b) {
    const fresh=b.getProperty("infected:emerging");
    const s={boss:b,grudge:new Map(),action:"",age:0,duration:1,queue:[],struck:new Set(),target:null,engaged:false,demo:null,jam:0,closest:Infinity,air:0,drop:-Infinity,walked:0};
    states.set(b.id,s);
    if (fresh) applyBossScaling(b);
    start(s,fresh?"spawn":"idle");
    return s;
}
world.afterEvents.entityHurt.subscribe(({hurtEntity:b,damageSource:source})=>{
    const s=states.get(b?.id);
    if (s && source?.damagingEntity) s.grudge.set(source.damagingEntity.id,system.currentTick);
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
},1);
