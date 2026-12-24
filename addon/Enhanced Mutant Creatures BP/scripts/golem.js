import { readRival } from "./rival_tells.js";
import { combat } from "./battle_sense.js";
import { cameraShake, loadedBosses, blockAt, terrainRay, warnOnce, decorativeFx, cheers, CHEER_WAIT } from "./runtime.js";
import { world, system, GameMode, EntityDamageCause } from "@minecraft/server";
import { arenaState, applyBossScaling, getDuelPartner, handleDuelDeath, held } from "./battle_tools.js";
import { ticks, RATES, POSES, LOOPS, LAYERS, CUES, CONFLICTS, POINTS } from "./golem_clips.js";
import { flow } from "./fight_flow.js";

// Mutant Iron Golem. One full-body pose at a time (infected:pose) plus independent machine
// overlays (LAYERS). golem_clips.js is generated from the model: cues, conflicts and offsets
// all follow the animations, so nothing here hardcodes a contact time or a muzzle.
const GOLEM="infected:mutant_iron_golem", SHELL=GOLEM+"_shell", ROUND=GOLEM+"_round";

// --- balance -------------------------------------------------------------------------------
export const PHASE = { overdrive:.65, critical:.30, damage:[1,1.15,1.3], beat:[2,1,1] };
// power, radius around the authored contact point, blocks of knockback, lift
export const MELEE = { punch_left:[16,1.8,5,.35], punch_heavy:[26,2,10,.5], backhand:[16,2.1,7,.4], uppercut:[20,1.9,5,.95],
    cannon_bash:[20,2,8,.4], shoulder_bash:[18,2.2,9,.45], stomp_left:[15,2.8,5,.5], stomp_right:[15,2.8,5,.5],
    ground_slam:[30,2.6,9,.65] };
// Between combo hits the victim is only knocked as far as the next lunge covers.
export const COMBO = { travel:2.8, lift:.22, lunge:.45, from:10, drop:10 };
export const SAW = { saw_slash_horizontal:[17,2.2,5,.35], saw_slash_reverse:[15,2.2,5,.35], saw_slash_vertical:[24,2.1,6,.4],
    saw_thrust:[18,2,0,.05], spin:6, spinReach:6.1, spinPush:3, grind:4 };
export const SHOT = { shell:{speed:2.1,gravity:.035,core:22,edge:8,radius:3.2,push:1}, burst:{speed:2.3,gravity:.03,core:14,edge:5,radius:2.6,push:.7},
    charged:{speed:3.4,gravity:.015,core:46,edge:14,radius:4.6,push:1.7,big:true}, mortar:{flight:30,gravity:.1,core:20,edge:7,radius:3.3,push:.9,scatter:2.6} };
export const GUN = { power:4, speed:4.2, range:34, turn:[12,15,20], gap:[60,46,34], heat:[12,15,18], idle:60, spread:.55 };
export const RAMPAGE = { power:28, speed:[.56,.64,.72], ticks:56, steer:1.3, hit:2.7, cooldown:240 };
export const CRUSHER = { power:28, reach:9, speed:.85, flight:24, cooldown:260, landing:3.2 };
export const GRAB = { reach:1.9, maxHp:150, grip:6, crush:12, toss:14, slam:26, breakFree:28, cooldown:220 };
export const OVERLOAD = { power:42, reach:8.5, charge:[32,26,21], breakAt:90, cooldown:460 };
export const BARRAGE = { loops:[2,2,3], cooldown:420 };
// Guns are the answer to distance: one shared cooldown, restarted by every melee contact.
export const RANGED = { from:9, cooldown:170, melee:110, turret:60 };
// Now and then it jets away from the brawl and holds a firing position, red sight first.
// far/least: blocks jumped. hold: ticks spent shooting before it closes in again.
export const STANDOFF = { far:17, least:11, flight:18, speed:1.15, room:8, snipe:13, first:140, cooldown:750, hold:80 };
// How it picks a fight. Lower wins; the number is roughly blocks of distance.
export const FOE = { player:60, fauna:120, grudge:-12, reach:-20, keep:-5, memory:200 };
// Damage multiplier while the furnace is exposed or the machine has seized.
export const WEAK = { rampage_wall_crash:1.8, overload_vent:2, stun_start:1.6, stun_loop:1.75, cannon_overheat:1.25, critical_malfunction:1.4 };
export const POISE = { decay:.5, flinch:70, stagger:140, rest:[120,150,200] };

// --- pose sets -----------------------------------------------------------------------------
const loops=new Set(LOOPS), STANCE=["combat_idle","overdrive_idle","critical_idle"];
const CALM=new Set(["idle","idle_inspect","idle_scan","idle_vent","walk","walk_start","walk_stop"]);
const DEATH=["death_start","death_malfunction","death_kneel","death_shutdown","death_collapse","death_settle","death_hold"];
// blocks per tick, and blocks per gait cycle for footfalls
const GAIT={walk:[.055,1.75],walk_start:[.03,1.75],walk_stop:[.02,1.75],run:[.27,2.5],run_start:[.2,2.5],run_stop:[.06,2.5],
    overdrive_run:[.34,3.75],combat_walk:[.095,1.5],walk_backward:[-.07,1.25],strafe_left:[.06,.875],strafe_right:[.06,.875]};
const HOLDING=new Set(["grab_close","grab_lift","grab_hold","grab_crush","grab_throw","grab_slam"]);
const GUN_OFF=/^(magnetic_execution|furnace_death_ray|spawn|stun|overload|enrage|critical_t|critical_m|death|crusher|rampage_wall|stagger_h|saw_spin|saw_cyclone|turn_180|fall|land)/;
const AIRBORNE=/^(crusher_(launch|airborne|descend)|fall|death|grab)/;
const EFFORT=/^(punch|backhand|uppercut|cannon_bash|shoulder|ground|saw_(slash|thrust|rev)|rampage_windup|crusher_crouch|grab_(reach|lift|crush))/;
const FLINCHES=/^(combat_|overdrive_|critical_idle|run|strafe|walk_backward|saw_rev|cannon_(raise|aim|reload|charge_)|barrage_(deploy|aim))/;
const COMBOS=[["punch_heavy"],["punch_left","backhand"],["punch_left","uppercut"],["cannon_bash","punch_left"],["shoulder_bash","stomp_right"],
    ["stomp_left","punch_heavy"],["punch_left","backhand","ground_slam"],["cannon_bash","uppercut","ground_slam"],["shoulder_bash","cannon_bash","punch_heavy"]];
const CUTS=["saw_slash_horizontal","saw_slash_reverse","saw_slash_vertical","saw_spin"];
const REACH=6;
const isSwing=clip=>!!(MELEE[clip] || SAW[clip] || clip==="saw_spin");
const RUNNING=/^(run|run_start|overdrive_run)$/, SHOOTING=/^(cannon_(raise|aim|fire|burst|reload|charge_)|barrage_(deploy|aim|fire))/;

const states=new Map(), shots=new Map(), pools=new Map(), waves=new Set(), retryAt=new Map();

// --- maths and world helpers ---------------------------------------------------------------
const choose=list=>list[Math.floor(Math.random()*list.length)];
const length=v=>Math.hypot(v.x,v.y,v.z);
const diff=(a,b)=>({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
const scale=(v,k)=>({x:v.x*k,y:v.y*k,z:v.z*k});
const add=(a,b)=>({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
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
function sound(dim,name,at,pitch=1,volume=1) {
    try { dim.playSound(name,at,{pitch:pitch*(.95+Math.random()*.1),volume}); } catch {}
}
const cry=(s,name,pitch=1,volume=1)=>sound(s.boss.dimension,"infected.mutant."+name,s.boss.location,pitch,volume);
function fx(dim,name,at) {
    try { if (decorativeFx(arenaState.effects,dim,name,at)) dim.spawnParticle(name.includes(":")?name:"infected:"+name,at); } catch {}
}
function chunkUnavailable(error) {
    return error?.name==="LocationInUnloadedChunkError" || String(error).startsWith("LocationInUnloadedChunkError:");
}
function accessible(dim,p) {
    try { return blockAt(dim,p)!==undefined; }
    catch (error) { if (chunkUnavailable(error)) return false; throw error; }
}
function wall(dim,from,dir,reach) {
    const hit=terrainRay(dim,from,dir,{maxDistance:reach,includePassableBlocks:false});
    return hit ? length(diff(add(hit.block.location,hit.faceLocation),from)) : reach;
}
// Probed above a one-block step, which the golem walks straight over.
const clearance=(b,dir,reach)=>Math.min(...[1.6,3.4].map(h=>wall(b.dimension,add(b.location,{x:0,y:h,z:0}),dir,reach)));
function sees(b,e) {
    const from=b.getHeadLocation(), to=diff(centre(e),from), d=length(to);
    return d<1 || wall(b.dimension,from,scale(to,1/d),d)>=d-.6;
}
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
function hostile(e,owner) {
    if (!e?.isValid() || e.id===owner.id || !combat.allowed(owner,e) || (e.typeId===GOLEM && !combat.mirror(owner,e)) || e.typeId==="minecraft:tnt" || e.getProperty?.("infected:dying")) return false;
    if (e.typeId==="minecraft:player" && [GameMode.creative,GameMode.spectator].includes(e.getGameMode())) return false;
    return !e.getComponent("minecraft:type_family")?.hasTypeFamily("inanimate") && e.getComponent("minecraft:health")?.currentValue>0;
}
const near=(owner,dim,at,r)=>dim.getEntities({location:at,maxDistance:r,excludeFamilies:["inanimate"]}).filter(e=>hostile(e,owner));
// Mobs before players, whoever is in arm's reach before a rival across the arena, fauna last.
function appeal(s,e,duel) {
    if (e.id===duel) return -1000;
    const b=s.boss, d=length(diff(e.location,b.location)), max=e.getComponent("minecraft:health").effectiveMax;
    const grudge=system.currentTick-(s.grudge.get(e.id) ?? -Infinity)<FOE.memory;
    const player=e.typeId==="minecraft:player", fighter=grudge || max>=60 || e.getComponent("minecraft:type_family")?.hasTypeFamily("monster");
    return d-Math.min(10,max/60)+(player?FOE.player:fighter?0:FOE.fauna)+(grudge?FOE.grudge:0)+(inReach(b,e)?FOE.reach:0)+(e.id===s.target?.id?FOE.keep:0);
}
function inReach(b,e) {
    const dy=e.location.y-b.location.y;
    return hdist(e.location,b.location)<=REACH && dy<=4 && dy>-3;
}
function acquire(s) {
    const b=s.boss, duel=getDuelPartner(b.id);
    if (combat.teams.has(b.id)) {
        const foe=combat.rival(b);
        return foe && accessible(b.dimension,foe.location)?foe:null;
    }
    const partner=duel && world.getEntity?.(duel);
    if (partner && hostile(partner,b) && partner.dimension.id===b.dimension.id && hdist(partner.location,b.location)<96 && accessible(b.dimension,partner.location)) return partner;
    let best, low=Infinity;
    for (const e of near(b,b.dimension,b.location,48)) {
        const score=appeal(s,e,duel);
        if (score<low && accessible(b.dimension,e.location)) { low=score; best=e; }
    }
    return best;
}

// --- damage --------------------------------------------------------------------------------
function hit(owner,target,power,cause) {
    const live=owner.isValid(), rank=states.get(owner.id)?.phase ?? 0;
    const state=states.get(owner.id);
    const amount=power*arenaState.damageMultiplier*PHASE.damage[rank]*(broken(state,4)?1.12:1);
    combat.strike(owner,target,amount,live?{damagingEntity:owner,cause}:{cause});
}
// Bedrock drops weaker hits for ~10 ticks after damage. Turret rounds, saw teeth and splash
// are pooled per victim across that window. Heavy blows land at once and take the pool along.
const WINDOW=10;
function harm(owner,target,power,heavy=false,cause=EntityDamageCause.entityAttack,turret=false) {
    const state=states.get(owner.id);
    if (!turret && cause===EntityDamageCause.entityAttack && state?.action.startsWith("saw") && broken(state,1)) power*=.72;
    const key=owner.id+"|"+target.id, pool=pools.get(key);
    if (pool && !heavy) { pool.amount+=power; return; }
    hit(owner,target,power+(pool?.amount ?? 0),cause);
    pools.set(key,{owner,target,cause,amount:0,due:system.currentTick+WINDOW});
}
function flushPools() {
    for (const [id,p] of pools) {
        if (system.currentTick<p.due) continue;
        try {
            if (p.amount>0 && p.target.isValid() && p.owner.isValid()) {
                const amount=p.amount;
                p.amount=0; p.due=system.currentTick+WINDOW;
                hit(p.owner,p.target,amount,p.cause);
                continue;
            }
        } catch {}
        pools.delete(id);
    }
}
// Knockback lands one tick after the damage, or vanilla's own knockback would overwrite it.
// Rivals that steer themselves would cancel a single impulse, so mobs are also carried along
// the whole distance in collision-checked steps.
const launches=new Map();
function launch(e,x,z,travel,lift) {
    travel*=combat.weight(e); lift*=combat.weight(e);
    if (held.has(e.id)) return;
    const n=Math.hypot(x,z), old=launches.get(e.id);
    if (old && old.travel-old.step*old.stride>travel) return;
    const steps=Math.max(4,Math.round(travel*1.25));
    launches.set(e.id,{e,x:n>.01?x/n:0,z:n>.01?z/n:0,travel,lift,steps,stride:travel/steps,step:0,due:system.currentTick+1,from:null});
    combat.fling(e,x,z,travel);
}
function carryLaunch(l) {
    const {e,x,z,travel}=l;
    if (!e.isValid() || held.has(e.id)) return false;
    if (!l.from) {
        const wait=combat.stopped(e); // hit-stop: it flies once the freeze is over
        if (wait) { l.due=system.currentTick+wait; return true; }
        l.from={...e.location}; l.dim=e.dimension.id;
        if (e.typeId==="minecraft:player") { shove(e,x*travel/6,z*travel/6,l.lift); return false; }
        e.clearVelocity();
        const v=Math.min(1.5,travel/8);
        e.applyImpulse({x:x*v,y:l.lift,z:z*v});
        return travel>1;
    }
    const p=e.location, d=diff(p,l.from), gone=d.x*x+d.z*z;
    if (e.dimension.id!==l.dim || length(d)>travel+6 || gone<-1.5) return false; // it moved by other means
    const gap=++l.step*l.stride-gone;
    if (gap>.05) {
        const k=Math.min(l.stride*1.25,gap);
        if (!e.tryTeleport({x:p.x+x*k,y:p.y,z:p.z+z*k},{checkForBlocks:true,keepVelocity:true})) return false;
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
function shove(e,x,z,lift) {
    if (combat.push(e,x,z,lift)) return;
    try {
        if (e.typeId!=="minecraft:player") return e.applyImpulse({x,y:lift,z});
        try { e.applyKnockback({x,z},lift); }
        catch { const h=Math.hypot(x,z)||1; e.applyKnockback(x/h,z/h,h,lift); }
    } catch {}
}
// strength is in blocks
function push(e,from,strength,lift) {
    const d=diff(e.location,from);
    launch(e,d.x,d.z,strength,lift);
}
function explode(owner,dim,at,c) {
    fx(dim,c.big?"minecraft:huge_explosion_emitter":"minecraft:large_explosion",at);
    fx(dim,"golem_sparks",at);
    sound(dim,"random.explode",at,c.big?.7:1.1,c.big?3:1.8);
    for (const e of near(owner,dim,at,c.radius+1)) {
        const k=1-Math.min(1,length(diff(centre(e),at))/(c.radius+1));
        try { harm(owner,e,c.edge+(c.core-c.edge)*k,!!c.big,EntityDamageCause.entityExplosion); } catch {}
        push(e,at,c.push*3.5*(.4+.6*k),.36);
    }
}
// Distance from a point to a victim's upright body.
function bodyGap(e,p) {
    const top=e.getHeadLocation().y, y=clamp(p.y,e.location.y,top);
    return Math.hypot(e.location.x-p.x,y-p.y,e.location.z-p.z)-(e.typeId.startsWith("infected:")?.9:.3);
}
// Sweep from the torso to the authored contact point so point-blank victims are hit too.
function strike(s,at,[power,radius,force,lift]) {
    // Shoulder-high contacts still have the whole body behind them, so they reach short victims.
    const b=s.boss, dim=b.dimension, to=bodyPoint(b,[at[0],Math.min(at[1],32),at[2]]), from={x:b.location.x,y:to.y,z:b.location.z}, f=heading(b);
    let count=0;
    for (const e of near(b,dim,b.location,hdist(from,to)+radius+4)) {
        if (![.35,.6,.8,1].some(k=>bodyGap(e,add(from,scale(diff(to,from),k)))<=radius)) continue;
        if (e.id===s.target?.id) s.landed=true;
        harm(b,e,power,true);
        launch(e,f.x,f.z,force,lift);
        fx(dim,"golem_sparks",centre(e));
        count++;
    }
    if (count) contact(s);
    return count;
}
function shockwave(s,power,reach) {
    const b=s.boss;
    waves.add({owner:b,dim:b.dimension,at:{...b.location},r:.5,power,reach,hit:new Set()});
    fx(b.dimension,"golem_shockwave",b.location);
    fx(b.dimension,"infected:slam_dirt_impact",b.location);
}
// The ring travels along the floor. Jumping over it works.
function updateWaves() {
    for (const w of waves) {
        try {
            w.r+=.85;
            for (const e of near(w.owner,w.dim,w.at,w.r+1.5)) {
                const d=hdist(e.location,w.at);
                if (w.hit.has(e.id) || d>w.r+.3 || d<w.r-1.7 || Math.abs(e.location.y-w.at.y)>1.6 || e.isOnGround===false) continue;
                w.hit.add(e.id);
                harm(w.owner,e,w.power*(1-.45*w.r/w.reach),true);
                push(e,w.at,5,.55);
            }
            if (w.r>=w.reach) waves.delete(w);
        } catch { waves.delete(w); }
    }
}

// --- overlay layers ------------------------------------------------------------------------
const span=clip=>clip==="turret_kick" ? Math.max(ticks.turret_recoil,ticks.ammo_feed) : ticks[clip] ?? Infinity;
const ENDLESS=new Set([...LOOPS,"none","turret_live","turret_activate","turret_lock","turret_track","furnace_close","hand_open"]);
function layer(s,name,clip,then="none",time=ENDLESS.has(clip)?Infinity:span(clip)) {
    s.layers[name]={clip,then,until:system.currentTick+time};
}
// Trigger a one-shot unless that same clip is still running (a repeated value cannot restart it).
function pulse(s,name,clip,then) {
    if (s.layers[name].clip!==clip) layer(s,name,clip,then);
}
// Push overlays in priority order. Anything sharing a bone channel with the body or with a
// higher layer is hidden, so two clips never fight over (or double) the same motion.
function showLayers(s) {
    const silent=new Set(CONFLICTS[s.action]);
    for (const [name,clips] of Object.entries(LAYERS)) {
        const l=s.layers[name];
        if (system.currentTick>=l.until) layer(s,name,l.then);
        let clip=s.layers[name].clip;
        if (s.dead || silent.has(clip)) clip="none";
        for (const c of CONFLICTS[clip] ?? []) silent.add(c);
        if (s.shown[name]===clip) continue;
        s.shown[name]=clip;
        s.boss.setProperty("infected:"+name,clips.indexOf(clip));
    }
}
function restLayers(s) {
    for (const name of Object.keys(LAYERS)) layer(s,name,"none");
    layer(s,"exhaust","exhaust_idle");
    layer(s,"engine",s.target?"engine_combat":"engine_idle");
    if (s.phase) layer(s,"furnace","furnace_pulse");
}
const heat=s=>s.phase?"furnace_pulse":"none";
function vent(s,big=false) {
    pulse(s,"exhaust","exhaust_pressure","exhaust_idle");
    for (const p of POINTS.exhaust) fx(s.boss.dimension,"golem_steam",bodyPoint(s.boss,p));
    if (big) fx(s.boss.dimension,"golem_steam_burst",bodyPoint(s.boss,POINTS.furnace));
    cry(s,"golem_steam",big?.8:1.1,big?2:1);
}

// --- chainsaw motor: changes only where every link sits exactly on a link position ----------
function tickSaw(s) {
    const m=s.motor, set=mode=>{ m.mode=mode; m.age=0; layer(s,"saw",mode==="none"?"none":"saw_"+mode,"none",Infinity); };
    m.age++;
    if (m.mode==="none" && m.want) { set("start"); cry(s,"golem_saw",.7,1.2); }
    else if (m.mode==="none" && s.phase && s.target) set("idle");
    else if (m.mode==="idle" && m.age%8===0 && (m.want || !s.target)) set(m.want?"start":"none");
    else if (m.mode==="start" && m.age>=ticks.saw_start) set("active");
    else if (m.mode==="active" && !m.want && m.age%ticks.saw_active===0) set("stop");
    else if (m.mode==="stop" && m.age>=ticks.saw_stop) set("none");
    if (m.mode==="active" && m.age%16===1) cry(s,"golem_saw",1,1.4);
}

// --- shoulder turret: its own target, aim, heat and reload -----------------------------------
const REST_YAW=16, BARREL=[2.5,18.6], LOCK=[-16,9];
const gunStance=s=>POINTS.turret[s.action.startsWith("barrage_")?"barrage_fire_loop":KNEEL.test(s.action)?"cannon_aim":"combat_idle"];
export function aimAngles(s,at) {
    const b=s.boss, {m,p}=gunStance(s), f=heading(b), d=diff(at,bodyPoint(b,p)), n=length(d)||1;
    const v=[(d.z*f.x-d.x*f.z)/n,d.y/n,(d.x*f.x+d.z*f.z)/n];
    const [x,y,z]=[0,1,2].map(i=>m[0][i]*v[0]+m[1][i]*v[1]+m[2][i]*v[2]); // inverse of the shoulder frame
    return {yaw:wrap(Math.atan2(x,z)*DEG-REST_YAW),pitch:-clamp(Math.asin(clamp(y,-1,1))*DEG,-55,65)};
}
export function gunMuzzle(s) {
    const {m,p}=gunStance(s), a=(s.gun.yaw+REST_YAW)/DEG, e=-s.gun.pitch/DEG, [up,out]=BARREL;
    const y=up*Math.cos(e)+out*Math.sin(e), z=out*Math.cos(e)-up*Math.sin(e), v=[z*Math.sin(a),y,z*Math.cos(a)];
    return bodyPoint(s.boss,m.map((row,i)=>p[i]+row[0]*v[0]+row[1]*v[1]+row[2]*v[2]));
}
function gunMode(s,mode) {
    const g=s.gun;
    g.mode=mode; g.age=0; g.volley=[];
    layer(s,"turret",mode==="none"?"none":"turret_"+mode,"none",Infinity);
    layer(s,"shot","none");
    if (mode==="live") g.wait=6;
    else { // every other clip hands over at turret_lock's angles; settle the live aim there early
        g.yaw=LOCK[0]; g.pitch=LOCK[1];
        s.boss.setProperty("infected:turret_yaw",g.yaw);
        s.boss.setProperty("infected:turret_pitch",g.pitch);
    }
    if (mode==="activate" || mode==="track" || mode==="deactivate") cry(s,"golem_servo",1.5,.9);
    if (mode==="reload") sound(s.boss.dimension,"crossbow.loading.middle",s.boss.location,.7,1);
    if (mode==="overheat") { cry(s,"golem_steam",1.4,1); fx(s.boss.dimension,"golem_steam",gunMuzzle(s)); }
}
function fireRound(s,layered) {
    const b=s.boss, g=s.gun, target=s.action==="barrage_fire_loop"?s.target:g.target;
    if (!target?.isValid()) return;
    const p=gunMuzzle(s), aim=centre(target), v=target.getVelocity?.() ?? {x:0,y:0,z:0};
    const lead=Math.min(14,length(diff(aim,p))/GUN.speed), r=()=>(Math.random()*2-1)*GUN.spread*(broken(s,5)?2.4:1);
    const d=add(diff(aim,p),{x:v.x*lead+r(),y:r()*.6,z:v.z*lead+r()}), n=length(d)||1;
    if (!accessible(b.dimension,p)) return;
    spawnShot(b,ROUND,p,scale(d,GUN.speed/n),{power:GUN.power,life:24,gravity:0});
    if (layered==="single") layer(s,"shot",s.layers.shot.clip==="turret_fire"?"turret_kick":"turret_fire");
    fx(b.dimension,"golem_flash",p);
    cry(s,"golem_turret",1,1.1);
    g.heat+=broken(s,4)?2:1;
}
function tickGun(s) {
    const g=s.gun, b=s.boss, off=GUN_OFF.test(s.action);
    g.age++;
    if (g.target && (!hostile(g.target,b) || g.target.dimension.id!==b.dimension.id || length(diff(g.target.location,b.location))>GUN.range+4)) g.target=null;
    if (system.currentTick%10===0 && s.target) {
        // Autonomous: covers the nearest threat, not necessarily the body's target.
        let best, low=GUN.range;
        for (const e of near(b,b.dimension,b.location,GUN.range)) {
            const d=length(diff(e.location,b.location));
            if (d<low && e.id!==s.grab?.victim.id && accessible(b.dimension,e.location) && sees(b,e)) { low=d; best=e; }
        }
        g.target=best ?? null;
    }
    if (g.target) g.seen=system.currentTick;
    if (off && g.mode!=="live") { if (g.mode==="scan") gunMode(s,"none"); return; }
    if (g.mode==="none" || g.mode==="scan") {
        if (g.target) return gunMode(s,s.phase?"track":"activate");
        if (g.mode==="none" && g.age>140) gunMode(s,"scan");
        else if (g.mode==="scan" && g.age>=ticks.turret_scan) gunMode(s,"none");
        return;
    }
    if (g.mode!=="live") {
        if (g.age<ticks["turret_"+g.mode]) return;
        if (g.mode==="reload" || g.mode==="overheat") g.heat=0;
        return gunMode(s,{activate:"lock",lock:"live",track:"live",reload:"live",overheat:"live",deactivate:"none"}[g.mode]);
    }
    if (off) { g.volley=[]; return; }
    const barrage=s.action==="barrage_fire_loop", target=s.action.startsWith("barrage_")?s.target:g.target;
    if (!target) {
        if (system.currentTick-g.seen>GUN.idle) gunMode(s,"deactivate");
        return;
    }
    const want=aimAngles(s,centre(target)), turn=GUN.turn[s.phase];
    // The ring gear has a stop straight behind the boiler, so sweep the long way round.
    const dy=want.yaw-g.yaw, dp=want.pitch-g.pitch;
    g.yaw+=clamp(dy,-turn,turn); g.pitch+=clamp(dp,-turn*.7,turn*.7);
    b.setProperty("infected:turret_yaw",+g.yaw.toFixed(2));
    b.setProperty("infected:turret_pitch",+g.pitch.toFixed(2));
    if (barrage) return; // the clip owns recoil and feed; its cues pull the trigger
    if (s.action.startsWith("barrage_")) return;
    if (g.volley.length) {
        if (g.age>=g.volley[0]) { g.volley.shift(); fireRound(s,g.burst?"burst":"single"); }
        return;
    }
    if (g.heat>=GUN.heat[s.phase]) return gunMode(s,s.phase && Math.random()<.5?"overheat":"reload");
    if (s.target && inReach(b,s.target)) { g.wait=Math.max(g.wait,12); return; } // fists first
    if (--g.wait>0 || Math.abs(dy)>turn+4 || !sees(b,target)) return;
    g.wait=GUN.gap[s.phase]+(broken(s,5)?4:0);
    g.burst=Math.random()<.6;
    if (g.burst) layer(s,"shot","turret_burst","none",ticks.turret_burst);
    g.volley=(g.burst?CUES.turret_burst:[0,5,10,15]).map(t=>g.age+t);
    g.volley.shift();
    fireRound(s,g.burst?"burst":"single");
}

// --- projectiles ---------------------------------------------------------------------------
function orient(e,v) {
    e.setProperty("infected:yaw",yaw(v));
    e.setProperty("infected:pitch",Math.atan2(-v.y,Math.hypot(v.x,v.z))*DEG);
}
function spawnShot(owner,type,p,v,data) {
    const body=combat.fired(owner.dimension.spawnEntity(type,p),owner);
    const shot={body,owner,p,v,age:0,...data};
    shots.set(body.id,shot);
    orient(body,v);
    return shot;
}
// Keep the barrel from poking through cover.
function clearMuzzle(b,at) {
    const chest={x:b.location.x,y:at.y,z:b.location.z}, d=diff(at,chest), n=length(d);
    if (n<.01) return at;
    const free=wall(b.dimension,chest,scale(d,1/n),n);
    return free>=n ? at : add(chest,scale(d,Math.max(0,free-.4)/n));
}
function fireShell(s,at,cfg,spread=0) {
    const b=s.boss, target=s.target;
    if (!target?.isValid()) return;
    if (broken(s,0)) {
        spread+=.85;
        if (++s.faults%4===0) { vent(s,true); return; }
    }
    const raw=bodyPoint(b,at);
    if (!accessible(b.dimension,raw)) return;
    const p=clearMuzzle(b,raw), aim=cfg.flight?{...target.location}:centre(target), v=target.getVelocity?.() ?? {x:0,y:0,z:0};
    const n=cfg.flight ?? Math.max(1,length(diff(aim,p))/cfg.speed), k=Math.min(n,20)*.8;
    aim.x+=v.x*k+(Math.random()*2-1)*spread; aim.z+=v.z*k+(Math.random()*2-1)*spread;
    const vel=scale(diff(aim,p),1/n);
    vel.y+=cfg.gravity*(n-1)/2;
    spawnShot(b,SHELL,p,vel,{blast:cfg,gravity:cfg.gravity,life:cfg.flight?70:60,mark:cfg.flight?aim:null});
    s.rounds=(s.rounds ?? 0)+1;
    fx(b.dimension,"golem_muzzle",p);
    fx(b.dimension,"golem_smoke",p);
    cry(s,"golem_cannon",cfg.big?.75:1,cfg.big?3:2);
}
// Spent hand-cannon shells keep their model but never run collision damage again.
function settleShell(shot) {
    const {body,p}=shot, dim=body.dimension;
    if (shot.restUntil) return system.currentTick<shot.restUntil;
    const radius=4.5/16, down={x:0,y:-1,z:0};
    const step=Math.min(1.5,.12*++shot.falling);
    const floor=wall(dim,p,down,step+radius);
    if (floor<step+radius) {
        shot.restUntil=system.currentTick+40;
        sound(dim,"random.anvil_land",p,1.7,.35);
        p.y+=radius-floor;
    } else {
        if (shot.falling>40) return false;
        p.y-=step;
    }
    if (!accessible(dim,p)) return false;
    body.teleport(p);
    return true;
}
function advance(shot) {
    const {body,owner,p,v}=shot;
    if (!body.isValid()) return false;
    const dim=body.dimension, step=length(v), dir=scale(v,1/(step||1));
    if (shot.falling!=null) return settleShell(shot);
    if (++shot.age>shot.life) return false;
    let free=wall(dim,p,dir,step), victim;
    const blocked=free<step;
    for (const h of dim.getEntitiesFromRay(p,dir,{maxDistance:free,ignoreBlockCollision:true})) {
        if (h.distance<=free && hostile(h.entity,owner)) { victim=h.entity; free=h.distance; }
    }
    if (victim || blocked) {
        const at=add(p,scale(dir,Math.max(0,free-.15)));
        if (shot.blast) {
            explode(owner,dim,at,shot.blast);
            shot.p=at;
            shot.falling=0;
            orient(body,{...v,y:0});
            return settleShell(shot);
        } else {
            fx(dim,"golem_flash",at);
            if (victim) harm(owner,victim,shot.power,false,EntityDamageCause.entityAttack,true);
            else if (Math.random()<.4) sound(dim,"random.anvil_land",at,1.9,.25);
        }
        return false;
    }
    shot.p=add(p,v);
    if (!accessible(dim,shot.p)) return false;
    body.teleport(shot.p);
    v.y-=shot.gravity;
    orient(body,v);
    fx(dim,shot.blast?"golem_smoke":"golem_tracer",shot.p);
    if (shot.mark && shot.age%5===1) fx(dim,"golem_mark",shot.mark);
    return true;
}
function updateShots() {
    for (const [id,shot] of shots) {
        try { if (advance(shot)) continue; }
        catch (error) { if (!chunkUnavailable(error)) warnOnce("Golem round",error); }
        shots.delete(id);
        try { shot.body.remove(); } catch {}
    }
}

// --- arm cannon: down on one knee, both hands on the gun --------------------------------------
const KNEEL=/^(cannon_(raise|aim|fire|burst|reload|charge)|barrage_)/;
// Elevation that puts the barrel line on the target. The same angle turns both shoulders on screen.
const elevation=s=>s.boss.getProperty("infected:aim_pitch") ?? 0;
function muzzleAt(s,at,pitch=elevation(s)) {
    const {p,a}=POINTS.shoulders, r=pitch/DEG, c=Math.cos(r), n=Math.sin(r), v=at.map((x,i)=>x-p[i]);
    const dot=v[0]*a[0]+v[1]*a[1]+v[2]*a[2], cross=[a[1]*v[2]-a[2]*v[1],a[2]*v[0]-a[0]*v[2],a[0]*v[1]-a[1]*v[0]];
    return p.map((x,i)=>x+v[i]*c+cross[i]*n+a[i]*dot*(1-c));
}
// Body turn that lays the barrel line across a target d blocks away. The chest is side-on, so the barrel swings a little as it pitches.
function toeIn(s,d) {
    const at=POINTS.charge, m=muzzleAt(s,at), k=muzzleAt(s,[at[0],at[1],at[2]-16]), x=m[0]-k[0], z=m[2]-k[2];
    const side=(m[0]*z-m[2]*x)/Math.hypot(x,z)/16;
    return (Math.atan2(x,z)+Math.asin(clamp(side/Math.max(1,d),-.5,.5)))*DEG;
}
function aimCannon(s) {
    const b=s.boss, on=s.target && /^cannon_(raise|aim|fire|burst|charge)/.test(s.action);
    let want=0;
    if (on) for (let i=0;i<3;i++) {
        const d=diff(centre(s.target),bodyPoint(b,muzzleAt(s,POINTS.charge,want)));
        want=clamp(Math.asin(clamp(d.y/Math.hypot(d.y,Math.max(1,Math.hypot(d.x,d.z)))/POINTS.shoulders.gain,-.9,.9))*DEG,-30,55);
    }
    const from=elevation(s), next=+(from+clamp(want-from,-9,9)).toFixed(2);
    if (next!==from) b.setProperty("infected:aim_pitch",next);
}
function cannonShot(s,clip,i) {
    const f=heading(s.boss);
    fireShell(s,muzzleAt(s,POINTS.muzzle[clip][i]),clip==="cannon_burst"?SHOT.burst:SHOT.shell);
    s.boss.applyImpulse({x:-f.x*.2,y:0,z:-f.z*.2}); // the knee skids back with every shell
    fx(s.boss.dimension,"infected:slam_dirt_crumble",s.boss.location);
}
function cannon(s,kneeling=false) {
    const burst=Math.random()<[.3,.5,.65][s.phase];
    const list=[["cannon_aim",[9,7,5][s.phase]],burst?"cannon_burst":"cannon_fire"];
    if (!kneeling) list.unshift("cannon_raise");
    if ((s.rounds ?? 0)+(burst?3:1)>=5) list.push("cannon_reload_body");
    run(s,...list,"cannon_lower");
}
function chargedShot(s) {
    s.rushed=false;
    run(s,"cannon_raise","cannon_charge_start",["cannon_charge_loop",[24,20,16][s.phase]],"cannon_charged_fire");
    if (holding(s)) s.queue.push(()=>{ // keep the pressure on, no cooldown stop, unless somebody reached it while it charged
        if (s.rushed) { s.standoff=0; run(s,"cannon_lower"); }
        else cannon(s,true);
    });
    else if (s.phase && Math.random()<.5) s.queue.push(["cannon_aim",6],"cannon_fire","cannon_lower");
    else s.queue.push("cannon_overheat");
}

// --- hydraulic grab ------------------------------------------------------------------------
function grabbable(e) {
    if (combat.external(e) && combat.mass(e)<1) return false;
    if (held.has(e.id) || /wither|dragon|warden|ravager|golem|elder_guardian|^infected:/.test(e.typeId)) return false;
    try { if (e.getComponent("minecraft:riding")) return false; } catch {}
    return e.typeId==="minecraft:player" || e.getComponent("minecraft:health").effectiveMax<=GRAB.maxHp;
}
const open=(dim,p)=>[0,1].every(dy=>{ const c=blockAt(dim,{x:Math.floor(p.x),y:Math.floor(p.y)+dy,z:Math.floor(p.z)}); return !!c && c.isAir!==false; });
// The only way a victim leaves the hand. Always puts them somewhere they can stand.
function release(s) {
    const g=s.grab;
    if (!g) return;
    s.grab=null;
    held.delete(g.victim.id);
    try {
        const e=g.victim;
        if (!e.isValid() || !g.attached) return e;
        const dim=e.dimension;
        const b=s.boss.isValid() && s.boss.dimension.id===dim.id ? s.boss : null, f=b && heading(b);
        const spots=[e.location,...(b?[3,2,-2].map(k=>add(b.location,scale(f,k))):[]),g.from];
        const spot=spots.find(p=>{ try { return open(dim,p); } catch { return false; } });
        if (spot && spot!==e.location) e.teleport(spot);
        if (e.typeId!=="minecraft:player") e.clearVelocity?.();
        e.removeEffect?.("slowness");
        return e;
    } catch {}
}
function carry(s) {
    const g=s.grab, b=s.boss;
    if (!g?.attached) return;
    const e=g.victim;
    if (!hostile(e,b) || e.dimension.id!==b.dimension.id) { release(s); s.queue=[]; return start(s,"attack_interrupt"); }
    const track=POINTS.palm[s.action], i=loops.has(s.action)?s.age%(track.length-1):Math.min(s.age,track.length-1);
    const palm=clearMuzzle(b,bodyPoint(b,track[i])), tall=e.getHeadLocation().y-e.location.y;
    const at={x:palm.x,y:Math.max(b.location.y,palm.y-tall*.6),z:palm.z};
    if (accessible(b.dimension,at)) {
        if (!combat.external(e)) e.teleport(at);
        else if (!e.tryTeleport(at,{checkForBlocks:true})) {
            release(s); s.queue=[]; start(s,"attack_interrupt");
        }
    }
}

// --- actions -------------------------------------------------------------------------------
function start(s,pose,duration=ticks[pose]) {
    if (pose===s.action && !loops.has(pose)) { // a repeated value would not replay the clip
        s.queue.unshift([pose,duration]);
        pose=STANCE[s.phase]; duration=2;
    }
    dropField(s);
    if (s.grab && !HOLDING.has(pose)) release(s);
    if (pose!==s.action) s.way=null;
    s.fault=null;
    s.action=pose; s.age=0; s.duration=duration; s.landed=false;
    s.motor.want=/^saw_(rev|slash|thrust|grind|spin|cyclone)/.test(pose);
    s.boss.setProperty("infected:pose",POSES.indexOf(pose));
    if (EFFORT.test(pose)) { pulse(s,"arms","pistons"); cry(s,"golem_servo",.9,.9); }
    // An interrupted clip must not leave its machinery behind: open palm, shut furnace.
    if (s.layers.hand.clip==="hand_open" && pose!=="idle_inspect") layer(s,"hand","hand_close");
    if (s.layers.furnace.clip==="furnace_close" && !/^(spawn|idle_vent|stun_)/.test(pose)) layer(s,"furnace","furnace_open",heat(s));
    ON[pose]?.start?.(s);
}
function begin(s,item) {
    if (typeof item==="function") return item();
    start(s,...[].concat(item));
}
function run(s,...list) { s.queue=list; begin(s,s.queue.shift()); }
const stance=(s,time)=>start(s,STANCE[s.phase],time);
function stun(s,loopsCount=2) {
    s.queue=[];
    run(s,"stun_start",["stun_loop",ticks.stun_loop*loopsCount],"stun_end");
}
function shake(s,power) {
    cameraShake(s.boss,`camerashake add @a[r=32] ${power} 0.25 positional`);
}
function quake(s,big) {
    shake(s,big?.36:.12);
    const b=s.boss;
    pulse(s,"arms","shoulder_suspension");
    fx(b.dimension,"infected:slam_dirt_impact",b.location);
    cry(s,"golem_step",big?.6:.9,big?2.4:1.4);
}
// Anchor the trail to the exported hand, barrel or blade, including intermediate spin angles.
function trail(s,a,t) {
    const path=a==="rampage_kick"?POINTS.boot:POINTS.trail[a], cue=CUES[a]?.[0];
    if (!path || (cue ? t<cue-3 || t>cue+3 : t<4 || t>ticks[a]-2)) return;
    const b=s.boss, color=s.phase===2?"golem_arc_blue":"golem_arc_hot";
    for (let i=t*3-2;i<=t*3;i++) fx(b.dimension,color,bodyPoint(b,path[i]));
}

// A planted fist splits the floor in successive bursts. Stop at cover and gaps.
function fissure(s,t) {
    const f=s.fault, b=s.boss, k=t-CUES.ground_slam[0];
    if (!f || k%2) return;
    const p=add(f.at,scale(f.dir,2));
    if (groundAt(b.dimension,add(f.at,f.dir))!==0) { s.fault=null; return; }
    if (groundAt(b.dimension,p)!==0 || wall(b.dimension,add(f.at,{x:0,y:.6,z:0}),f.dir,2)<2) {
        s.fault=null; return;
    }
    f.at=p;
    fx(b.dimension,"infected:slam_dirt_impact",p);
    fx(b.dimension,"golem_embers",p);
    sound(b.dimension,"random.explode",p,.75+k*.09,1.2);
    for (const e of near(b,b.dimension,p,2.3)) {
        if (hdist(e.location,b.location)<5.5 || f.hit.has(e.id) || !e.isOnGround || !sees(b,e)) continue;
        f.hit.add(e.id);
        harm(b,e,12,true);
        launch(e,f.dir.x,f.dir.z,4,.72);
        contact(s);
    }
}
function cyclone(s,t) {
    const b=s.boss, f=heading(b);
    if (t===4) vent(s,true);
    if (t>=5 && t<=18 && b.isOnGround && clearance(b,f,2.6)>2.4 && groundAt(b.dimension,add(b.location,scale(f,2)))===0)
        drive(b,f.x*.37,f.z*.37);
    if (![7,12,18].includes(t)) return;
    const finish=t===18;
    cry(s,finish?"golem_clang":"golem_saw",finish?.65:.75+t*.045,2);
    if (finish) { quake(s,true); fx(b.dimension,"golem_shockwave",b.location); }
    for (const e of near(b,b.dimension,b.location,6.1)) {
        if (!sees(b,e) || Math.abs(e.location.y-b.location.y)>3) continue;
        const d=diff(e.location,b.location);
        harm(b,e,finish?19:7,finish);
        if (finish) launch(e,d.x,d.z,9,.68);
        else {
            // Draw the pack along the turning blade until the outward release.
            shove(e,f.x*.22-d.x*.09-d.z*.055,f.z*.22-d.z*.09+d.x*.055,.12);
        }
        fx(b.dimension,"golem_sparks",centre(e));
        contact(s);
    }
}
function blow(clip) {
    const [t]=CUES[clip];
    return {[t]:s=>{
        const [power,radius,force,lift]=MELEE[clip], more=!!MELEE[s.queue[0]], b=s.boss;
        const n=strike(s,POINTS.strike[clip][0],[power,radius,more?Math.min(force,COMBO.travel):force,more?Math.min(lift,COMBO.lift):lift]), at=bodyPoint(b,POINTS.strike[clip][0]);
        if (clip==="ground_slam") {
            s.fault={at:{...b.location},dir:heading(b),hit:new Set()};
            shockwave(s,14,5.5); quake(s,true);
        }
        else if (clip.startsWith("stomp")) { fx(b.dimension,"golem_shockwave",at); quake(s); }
        else if (n) { pulse(s,"arms","shoulder_suspension"); cry(s,"golem_clang",.9,1.6); }
        else cry(s,"sweep",.6,1.2);
    }};
}
// A slower thrust lets targets settle against the inner edge of the blade.
function grinding(b,tip,radius) {
    const inner=add(tip,scale(heading(b),-1));
    return near(b,b.dimension,tip,5).filter(e=>Math.min(bodyGap(e,tip),bodyGap(e,inner))<radius);
}
function cut(clip) {
    const [t]=CUES[clip];
    return {[t]:s=>{
        const [power,radius,force,lift]=SAW[clip], more=/^saw_(sl|sp|th)/.test(s.queue[0]);
        s.cut=strike(s,POINTS.strike[clip][0],[power,radius,more?Math.min(force,COMBO.travel*.8):force,more?Math.min(lift,COMBO.lift):lift]);
        fx(s.boss.dimension,"golem_sparks",bodyPoint(s.boss,POINTS.strike[clip][0]));
        cry(s,"golem_saw",s.cut?.75:1.25,1.8);
    }};
}
// Pose events by tick: start runs with the clip, each every tick, end replaces decide().
// Magnetic Execution reserves mobs in the same registry as the hydraulic grab.
// No persistent effects or gravity changes: losing the field immediately frees them.
function releaseFieldTarget(e) {
    held.delete(e.id);
    if (e.isValid()) flow.moves.get(e.typeId)?.unpin?.(e);
}
function dropField(s) {
    if (!s.field) return;
    for (const e of s.field.keys()) releaseFieldTarget(e);
    s.field=null;
}
function candidates(b) {
    return near(b,b.dimension,b.location,11).filter(e=>e.typeId!=="minecraft:player" &&
        !combat.external(e) && !flow.locked(e) && !held.has(e.id) && !e.getComponent("minecraft:riding") && sees(b,e))
        .sort((a,c)=>hdist(a.location,b.location)-hdist(c.location,b.location)).slice(0,6);
}
function lockFacing(s) {
    if (s.target) face(s,yaw(diff(s.target.location,s.boss.location)),180);
}
function magnet(s,t) {
    if (t>27) return;
    const b=s.boss, dim=b.dimension, focus=bodyPoint(b,[0,54,92]);
    const origin=bodyPoint(b,t<20?POINTS.magnet[t]:POINTS.execution);
    if (t===17) { cry(s,"golem_clang",.62,3); fx(dim,"golem_shockwave",focus); }
    if (t===27) {
        contact(s);
        shake(s,.38); cry(s,"golem_cannon",.65,3); vent(s,true);
        fx(dim,"golem_muzzle",origin); fx(dim,"golem_sparks",focus);
        for (let i=0;i<6;i++) fx(dim,"golem_ray",add(origin,scale(diff(focus,origin),i/5)));
    }
    for (const [e,slot] of s.field) {
        const free=()=>{ releaseFieldTarget(e); s.field.delete(e); };
        if (!hostile(e,b) || e.dimension.id!==dim.id || !sees(b,e) || hdist(e.location,b.location)>14) { free(); continue; }
        const radius=t<13?1.65:Math.max(.38,1.65-(t-13)*.33), angle=slot+t*.16;
        const dest=add(focus,{x:radius*Math.cos(angle),y:Math.sin(angle)*radius*.5,z:radius*Math.sin(angle)});
        const p=centre(e), delta=diff(dest,p), step=scale(delta,1/Math.max(1,13-t)), n=length(step);
        if (n>2 || n>.01 && wall(dim,p,scale(step,1/n),n)<n ||
            !e.tryTeleport(add(e.location,step),{checkForBlocks:true})) { free(); continue; }
        e.clearVelocity();
        const at=centre(e);
        if (t%2===0) for (let i=1;i<=5;i++)
            fx(dim,"golem_arc_blue",add(origin,scale(diff(at,origin),i/5)));
        if (t===17) { harm(b,e,18,true); fx(dim,"golem_sparks",at); }
        if (t===27) {
            free();
            const dir=rotate(heading(b),slot*18-s.spread);
            harm(b,e,32,true); launch(e,dir.x,dir.z,13,.76);
        }
    }
    if (!s.field.size && t<27) run(s,"melee_recover");
}

// The beam follows the planted torso's 84 degree sweep, with elevation locked at charge.
function deathRay(s,t) {
    if (t===10) shake(s,.3);
    if (t>40) return;
    const b=s.boss, dim=b.dimension, from=clearMuzzle(b,bodyPoint(b,POINTS.ray[t]));
    if (t<10) {
        for (let i=0;i<6;i++) {
            const u=i*Math.PI/3+t*.48, r=(10-t)*.24;
            fx(dim,"golem_arc_hot",add(from,{x:r*Math.cos(u),y:r*Math.sin(u),z:r*Math.cos(u+.8)}));
        }
        return;
    }
    if (t===10) { vent(s,true); cry(s,"golem_roar",.78,3); }
    if (t%6===4) cry(s,"golem_charge",1.1+t*.018,1.6);
    const flat=rotate(heading(b),Math.min(42,(t-24)*3));
    const dir=scale({...flat,y:s.slope},1/Math.hypot(1,s.slope));
    const reach=wall(dim,from,dir,32), tip=add(from,scale(dir,reach));
    for (let i=0;i<reach;i+=.8) fx(dim,"golem_ray",add(from,scale(dir,i)));
    if (reach<32) { fx(dim,"golem_sparks",tip); fx(dim,"golem_embers",tip); }
    for (const e of near(b,dim,from,reach+5)) {
        const delta=diff(e.location,from);
        const along=(delta.x*flat.x+delta.z*flat.z)*Math.hypot(1,s.slope);
        if (along<0 || along>reach || bodyGap(e,add(from,scale(dir,along)))>1.25 || !sees(b,e)) continue;
        const last=s.burn.get(e.id);
        if (last!=null && t-last<5) continue;
        s.burn.set(e.id,t);
        harm(b,e,last==null?25:7,last==null);
        fx(dim,"golem_sparks",centre(e));
        if (last==null) push(e,b.location,5,.32);
    }
    if (t===40) vent(s,true);
}
const ON={
    magnetic_execution:{
        start:s=>{
            lockFacing(s);
            const mobs=candidates(s.boss).filter(e=>flow.moves.get(e.typeId)?.pin?.(e,28,s.boss)!==false);
            s.spread=Math.PI*18*(1-1/Math.max(1,mobs.length));
            s.field=new Map(mobs.map((e,i)=>[e,2*Math.PI*i/mobs.length]));
            for (const e of mobs) { held.set(e.id,s.boss.id); launches.delete(e.id); }
            cry(s,"golem_charge",1.45,2);
        }, each:magnet
    },
    furnace_death_ray:{
        start:s=>{
            lockFacing(s);
            const b=s.boss, aim=s.target && diff(centre(s.target),bodyPoint(b,POINTS.ray[24]));
            s.slope=aim?clamp(aim.y/Math.max(1,Math.hypot(aim.x,aim.z)),-.35,.55):0;
            s.burn=new Map();
            cry(s,"golem_charge",.68,3);
        }, each:deathRay
    },
    ...Object.fromEntries(Object.keys(MELEE).map(k=>[k,blow(k)])),
    ...Object.fromEntries(Object.keys(CUES).filter(k=>k.startsWith("saw_")).map(k=>[k,cut(k)])),
    spawn:{start:s=>layer(s,"furnace","furnace_close"),
        5:s=>applyBossScaling(s.boss), // again, in case the health boost was not live on the first tick
       
        11:s=>{ layer(s,"furnace","furnace_open"); cry(s,"golem_charge",1.3,1.6); fx(s.boss.dimension,"golem_embers",bodyPoint(s.boss,POINTS.furnace)); },
        22:s=>vent(s), 31:s=>quake(s), 49:s=>vent(s,true), 54:s=>quake(s,true),
        end:s=>{ s.boss.setProperty("infected:emerging",false); stanceOrIdle(s); }},
    idle_vent:{start:s=>layer(s,"furnace","furnace_close"), 8:s=>{ layer(s,"furnace","furnace_open",heat(s)); vent(s); }},
    idle_inspect:{14:s=>layer(s,"hand","hand_open"), 34:s=>layer(s,"hand","hand_close")},
    idle_scan:{start:s=>cry(s,"golem_servo",1.2,.6)},
    aggro:{start:s=>cry(s,"golem_servo",.7,1.4), 10:s=>cry(s,"golem_roar",1.1,2), 17:s=>quake(s)},
    disengage:{start:s=>{ delete s.cool.standoff; cry(s,"golem_steam",1.2,.8); }},
    land_light:{start:s=>quake(s)}, land_heavy:{start:s=>{ quake(s,true); shockwave(s,10,4); }},
    saw_cyclone:{each:cyclone},
    saw_spin:{each:(s,t)=>{
        if (![11,17,23].some(k=>at("saw_spin",k)===t)) return;
        const b=s.boss;
        for (const e of near(b,b.dimension,b.location,SAW.spinReach+1)) {
            if (hdist(e.location,b.location)>SAW.spinReach || Math.abs(e.location.y-b.location.y)>4) continue;
            harm(b,e,SAW.spin); push(e,b.location,SAW.spinPush,.3); fx(b.dimension,"golem_sparks",centre(e));
            contact(s);
        }
        cry(s,"sweep",.55,1.4);
    }},
    saw_grind_loop:{each:(s,t)=>{
        if (t%4) return;
        const b=s.boss, at=bodyPoint(b,POINTS.grind), v=grinding(b,at,2.4);
        if (!s.lock) for (const e of v) { harm(b,e,SAW.grind); try { e.addEffect("slowness",8,{amplifier:3,showParticles:false}); } catch {} }
        fx(b.dimension,"golem_sparks",at);
        if (!v.length && t>8 && !s.lock) { s.queue=["saw_recover"]; start(s,"saw_grind_end"); }
    }},
    saw_grind_end:{start:s=>{ // the blade tears free and hurls whatever was on it
        const b=s.boss, at=bodyPoint(b,POINTS.grind), f=heading(b);
        if (s.thrown) { s.thrown=false; return cry(s,"golem_saw",.75,1.8); } // a won struggle: fight_flow throws the rival
        for (const e of grinding(b,at,2.6)) { launch(e,f.x,f.z,8,.45); fx(b.dimension,"golem_sparks",centre(e)); contact(s); }
        cry(s,"golem_saw",.75,1.8);
    }},
    cannon_raise:{start:s=>cry(s,"golem_servo",1.1,1.2), 9:s=>quake(s)}, // the knee hits the ground
    ...Object.fromEntries(["cannon_fire","cannon_burst"].map(k=>[k,Object.fromEntries(CUES[k].map((t,i)=>[t,s=>cannonShot(s,k,i)]))])),
    cannon_reload_body:{start:s=>{ layer(s,"barrel","cannon_reload"); cry(s,"golem_servo",.8,1.1); },
        20:s=>{ s.rounds=0; sound(s.boss.dimension,"crossbow.loading.end",s.boss.location,.5,1.4); }},
    cannon_lower:{start:s=>cry(s,"golem_servo",.9,.9)},
    cannon_charge_start:{start:s=>cry(s,"golem_charge",.9,1.8)},
    cannon_charge_loop:{each:(s,t)=>{
        if (!s.target) return;
        const b=s.boss, p=bodyPoint(b,muzzleAt(s,POINTS.charge)), d=diff(centre(s.target),p), n=Math.min(48,Math.ceil(length(d)*1.5));
        for (let i=t%2;i<=n;i+=2) fx(b.dimension,"golem_laser",add(p,scale(d,i/(n||1))));
        if (t%4===0) fx(b.dimension,"golem_embers",p);
        if (t%16===1) cry(s,"golem_alarm",1.3,1);
    }},
    cannon_charged_fire:{[CUES.cannon_charged_fire[0]]:s=>{
        shake(s,.28);
        fireShell(s,muzzleAt(s,POINTS.muzzle.cannon_charged_fire[0]),SHOT.charged);
        const f=heading(s.boss);
        s.boss.applyImpulse({x:-f.x*.45,y:0,z:-f.z*.45});
        vent(s);
    }},
    cannon_overheat:{start:s=>vent(s,true), 12:s=>vent(s)},
    rampage_windup:{start:s=>cry(s,"golem_roar",.85,2.2), 10:s=>vent(s), 16:s=>quake(s)},
    rampage_loop:{each:rampage},
    rampage_impact:{[CUES.rampage_impact[0]]:s=>quake(s)}, // brake at a ledge or on a miss
    rampage_kick:{
        start:s=>cry(s,"golem_servo",1.4,1.5),
        [CUES.rampage_kick[0]]:s=>{
            const b=s.boss, f=heading(b), boot=bodyPoint(b,POINTS.boot[3*CUES.rampage_kick[0]]);
            for (const e of near(b,b.dimension,boot,4)) {
                const d=diff(e.location,b.location);
                if (d.x*f.x+d.z*f.z<=0 || bodyGap(e,boot)>1.75 || !sees(b,e)) continue;
                harm(b,e,RAMPAGE.power,true);
                launch(e,f.x,f.z,15,.83);
                contact(s);
                fx(b.dimension,"golem_sparks",boot);
            }
            cry(s,"golem_clang",.72,2);
            quake(s,true);
        }
    },
    rampage_wall_crash:{2:s=>{
        const b=s.boss, at=bodyPoint(b,POINTS.strike.rampage_impact[0]);
        fx(b.dimension,"minecraft:huge_explosion_emitter",at); fx(b.dimension,"golem_sparks",at);
        cry(s,"golem_clang",.55,3); quake(s,true); vent(s,true);
    }, 14:s=>fx(s.boss.dimension,"golem_sparks",bodyPoint(s.boss,POINTS.furnace))},
    crusher_crouch:{start:s=>cry(s,"golem_charge",1.2,1.6), 12:s=>vent(s)},
    crusher_launch:{start:s=>{ s.leap={t:0,to:null}; quake(s,true); }, each:s=>s.leap?.back?flyBack(s):fly(s),
        end:s=>{ if (!s.leap?.back) return start(s,"crusher_airborne",70); s.drop=s.boss.location.y; start(s,"fall",200); }},
    crusher_airborne:{each:s=>fly(s), end:s=>start(s,"crusher_descend",60)},
    crusher_descend:{each:s=>descend(s), end:s=>start(s,"fall",200)},
    crusher_impact:{[CUES.crusher_impact[0]]:s=>{
        const b=s.boss;
        for (const e of near(b,b.dimension,b.location,CRUSHER.landing)) { harm(b,e,CRUSHER.power*.6,true); push(e,b.location,7,.55); }
        shockwave(s,CRUSHER.power,CRUSHER.reach); quake(s,true);
        sound(b.dimension,"random.explode",b.location,.6,2.4);
    }},
    fall:{each:s=>{ if (s.leap?.back) flyBack(s); }, end:s=>start(s,"land_heavy")},
    grab_reach:{end:s=>{
        const b=s.boss, palm=bodyPoint(b,POINTS.palm.grab_close[0]);
        const victim=near(b,b.dimension,palm,GRAB.reach+3).filter(e=>grabbable(e) && bodyGap(e,palm)<=GRAB.reach)
            .sort((x,y)=>(y.id===s.target?.id)-(x.id===s.target?.id) || bodyGap(x,palm)-bodyGap(y,palm))[0];
        if (!victim) return run(s,"grab_miss","grab_recover");
        s.grab={victim,from:{...victim.location},attached:false};
        s.burden=0;
        held.set(victim.id,b.id);
        run(s,"grab_close","grab_lift",["grab_hold",8],"grab_crush",["grab_hold",4],choose(["grab_throw","grab_slam"]),"grab_recover");
    }},
    grab_miss:{start:s=>cry(s,"sweep",.6,1.2)},
    grab_close:{[CUES.grab_close[0]]:s=>{
        if (!s.grab) return;
        s.grab.attached=true;
        harm(s.boss,s.grab.victim,GRAB.grip,true);
        try { s.grab.victim.addEffect("slowness",80,{amplifier:5,showParticles:false}); } catch {}
        cry(s,"golem_clang",1.2,1.4);
    }},
    grab_crush:{[CUES.grab_crush[0]]:s=>{
        if (!s.grab) return;
        harm(s.boss,s.grab.victim,GRAB.crush,true);
        fx(s.boss.dimension,"golem_sparks",centre(s.grab.victim)); cry(s,"golem_clang",.8,1.8); vent(s);
    }},
    grab_throw:{[CUES.grab_throw[0]]:s=>{
        const e=release(s), f=heading(s.boss);
        if (!e?.isValid()) return;
        harm(s.boss,e,GRAB.toss,true); launch(e,f.x,f.z,9,.45); cry(s,"golem_servo",.7,2);
    }},
    grab_slam:{[CUES.grab_slam[0]]:s=>{
        const e=release(s), f=heading(s.boss);
        if (!e?.isValid()) return;
        harm(s.boss,e,GRAB.slam,true); fx(e.dimension,"infected:slam_dirt_impact",e.location); launch(e,f.x,f.z,3,.4); quake(s,true);
    }},
    overload_start:{start:s=>{ s.burden=0; cry(s,"golem_roar",.7,2); }, 12:s=>vent(s)},
    overload_charge:{start:s=>cry(s,"golem_charge",.7,2.4), each:(s,t)=>{
        const b=s.boss;
        // Spiralling intake contracts to the furnace as the release approaches.
        const u=t/s.duration;
        for (let i=0;i<3;i++) {
            const a=i*2*Math.PI/3+t*.4, r=OVERLOAD.reach*(1-u);
            fx(b.dimension,s.phase===2?"golem_arc_blue":"golem_arc_hot",
                add(b.location,{x:Math.cos(a)*r,y:.3+3*u,z:Math.sin(a)*r}));
        }
        if (t%6===0) for (let i=0;i<8;i++) {
            const a=i*Math.PI/4+t*.05;
            fx(b.dimension,"golem_embers",add(b.location,{x:Math.cos(a)*OVERLOAD.reach,y:.2,z:Math.sin(a)*OVERLOAD.reach}));
        }
        if (t%5===0) fx(b.dimension,"golem_mark_big",b.location);
        if (t%16===1) cry(s,"golem_alarm",1+t*.006,1.7);
    }},
    overload_release:{[CUES.overload_release[0]]:s=>{
        shake(s,.55);
        const b=s.boss, from=bodyPoint(b,POINTS.furnace);
        fx(b.dimension,"minecraft:huge_explosion_emitter",from); fx(b.dimension,"golem_shockwave",b.location); vent(s,true);
        sound(b.dimension,"random.explode",b.location,.5,3.5);
        for (const e of near(b,b.dimension,b.location,OVERLOAD.reach+1)) {
            const d=hdist(e.location,b.location), to=diff(centre(e),from), n=length(to);
            if (d>OVERLOAD.reach || n>1.5 && wall(b.dimension,from,scale(to,1/n),n)<n-.6) continue; // solid cover blocks the blast
            harm(b,e,OVERLOAD.power*(1-.5*d/OVERLOAD.reach),true,EntityDamageCause.entityExplosion);
            push(e,b.location,11,.6);
            try { e.setOnFire?.(4); } catch {}
        }
    }},
    overload_vent:{each:(s,t)=>{ if (t%7===1) { vent(s,t<8); fx(s.boss.dimension,"golem_embers",bodyPoint(s.boss,POINTS.furnace)); } }},
    barrage_deploy:{start:s=>{ cry(s,"golem_alarm",.9,2); if (s.gun.mode!=="live") gunMode(s,"track"); }, 9:s=>quake(s)},
    barrage_aim:{start:s=>{ cry(s,"golem_servo",.7,1.6); if (s.gun.mode!=="live") gunMode(s,"live"); }},
    barrage_fire_loop:{each:(s,t)=>{
        const k=t%ticks.barrage_fire_loop, i=CUES.barrage_fire_loop.indexOf(k);
        if (i>=0) fireShell(s,POINTS.muzzle.barrage_fire_loop[i],SHOT.mortar,SHOT.mortar.scatter);
        if (CUES.barrage_turret.includes(k)) fireRound(s,"clip");
    }},
    barrage_finish:{start:s=>vent(s,true)},
    enrage_start:{start:s=>cry(s,"golem_alarm",.8,2), 10:s=>vent(s)},
    enrage_powerup:{start:s=>cry(s,"golem_charge",.8,2.4), 21:s=>steamBlast(s,7,8,9)},
    enrage_end:{start:s=>quake(s)},
    critical_transition:{start:s=>cry(s,"golem_shutdown",1.3,2), 21:s=>vent(s), 34:s=>steamBlast(s,7,10,9)},
    critical_malfunction:{start:s=>cry(s,"golem_alarm",1.5,1.2), 6:s=>{ // misfire: the barrel kicks with nothing in it
        layer(s,"barrel","cannon_recoil");
        const p=bodyPoint(s.boss,POINTS.misfire);
        fx(s.boss.dimension,"golem_smoke",p); fx(s.boss.dimension,"golem_sparks",p); cry(s,"golem_clang",1.4,1.2);
    }},
    emergency_vent:{start:s=>cry(s,"golem_charge",1.7,1.2), 8:s=>steamBlast(s,5.5,9,8)},
    stun_start:{start:s=>{ layer(s,"furnace","furnace_close"); cry(s,"golem_shutdown",1.6,1.8); fx(s.boss.dimension,"golem_sparks",s.boss.getHeadLocation()); }},
    stun_loop:{each:(s,t)=>{ if (t%9===0) { fx(s.boss.dimension,"golem_sparks",bodyPoint(s.boss,POINTS.furnace)); fx(s.boss.dimension,"golem_smoke",s.boss.getHeadLocation()); } }},
    stun_end:{start:s=>{ layer(s,"furnace","furnace_open",heat(s)); cry(s,"golem_charge",1.4,1.4); }},
    death_start:{start:s=>{ cry(s,"golem_shutdown",1,3); cry(s,"golem_alarm",.7,2); }, 3:s=>vent(s,true)},
    death_malfunction:{each:(s,t)=>{ if (t%5===0) { fx(s.boss.dimension,"golem_sparks",bodyPoint(s.boss,choose([POINTS.furnace,...POINTS.exhaust]))); cry(s,"golem_clang",1.5,.7); } }},
    death_kneel:{11:s=>quake(s)}, death_shutdown:{4:s=>vent(s), 14:s=>cry(s,"golem_steam",.6,1.4)},
    death_collapse:{17:s=>{ quake(s,true); fx(s.boss.dimension,"golem_shockwave",s.boss.location); cry(s,"golem_clang",.5,3); }},
    death_settle:{4:s=>fx(s.boss.dimension,"golem_smoke",s.boss.location)},
};
// Hand-written event ticks refer to the authored clip; move them to its playback rate.
function at(clip,t) { return Math.max(1,Math.round(t/(RATES[clip] ?? 1))); }
for (const [clip,on] of Object.entries(ON)) {
    if (!RATES[clip] || CUES[clip]) continue; // cues are already in game ticks
    ON[clip]=Object.fromEntries(Object.entries(on).map(([k,f])=>[Number(k)?at(clip,+k):k,f]));
}
function steamBlast(s,reach,power,force) {
    shake(s,.35);
    const b=s.boss;
    vent(s,true); fx(b.dimension,"golem_shockwave",b.location); cry(s,"golem_roar",1,2.4);
    for (const e of near(b,b.dimension,b.location,reach)) { harm(b,e,power,true); push(e,b.location,force,.45); }
}

// --- movement ------------------------------------------------------------------------------
function drive(b,x,z,lift=0) {
    const v=b.getVelocity();
    b.applyImpulse({x:x-v.x,y:lift,z:z-v.z});
}
function face(s,want,rate) {
    const from=s.boss.getRotation().y;
    s.boss.setRotation({x:0,y:wrap(from+clamp(wrap(want-from),-rate,rate))});
}
// Pick an open lane toward the goal; impulses do not pathfind.
function lane(s,dir) {
    const b=s.boss;
    let best=null, top=-Infinity;
    for (const angle of [0,28,-28,55,-55,85,-85]) {
        const v=rotate(dir,angle), free=clearance(b,v,4);
        if (free<1.9) continue;
        if (groundAt(b.dimension,add(b.location,scale(v,1.8)))===null) continue;
        const score=free-Math.abs(angle)/30;
        if (score>top) { top=score; best=v; }
    }
    return best;
}
function walkOn(s,dir,speed) {
    const b=s.boss;
    if (!b.isOnGround && !b.isInWater) return;
    if (s.age%4===1 || s.way===null) s.way=lane(s,dir) ?? false;
    if (!s.way || s.age>4 && s.last && hdist(b.location,s.last)<.02) s.jam=(s.jam ?? 0)+1;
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
    s.walked=(s.walked ?? 0)+Math.min(1.5,hdist(at,last));
    if (s.walked<stride/2) return;
    s.walked=0;
    cry(s,"golem_step",1,.9);
    fx(s.boss.dimension,"infected:slam_dirt_crumble",at);
}
function rampage(s,t) {
    const b=s.boss, dim=b.dimension;
    if (s.target) face(s,yaw(diff(s.target.location,b.location)),RAMPAGE.steer);
    const f=heading(b), speed=RAMPAGE.speed[s.phase]*(broken(s,3) ? .7 : 1);
    const stop=clip=>{ drive(b,0,0); run(s,clip,"rampage_recover"); };
    if (clearance(b,f,2.4)<2.2) return stop("rampage_wall_crash");
    if (groundAt(dim,add(b.location,scale(f,1.9)))===null) return stop("rampage_impact"); // digs in at a ledge
    // Plant before body contact. A rival can still dodge during the knee lift.
    const lane=add(b.location,scale(f,RAMPAGE.hit));
    for (const e of near(b,dim,lane,3)) {
        if (bodyGap(e,{...lane,y:lane.y+1.4})<=.85 && sees(b,e)) return stop("rampage_kick");
    }
    drive(b,f.x*speed,f.z*speed);
    if (t%3===0) for (const p of POINTS.exhaust) fx(dim,"golem_smoke",bodyPoint(b,p));
    if (t>=s.duration) stop("rampage_impact");
}
function fly(s) {
    const b=s.boss, L=s.leap, t=++L.t;
    if (t===2) {
        const at=s.target?.location ?? add(b.location,scale(heading(b),6)), v=s.target?.getVelocity?.() ?? {x:0,z:0};
        const to={x:at.x+clamp(v.x*12,-4,4),y:at.y,z:at.z+clamp(v.z*12,-4,4)};
        // A launched rival can be several blocks above the arena floor.
        if (s.move==="juggle") to.y=b.location.y;
        // Never aim the landing into a pit.
        L.to=groundAt(b.dimension,to)===null?{...b.location}:to;
        L.flight=CRUSHER.flight+Math.round(hdist(L.to,b.location)*.35);
        const up=clamp(.044*L.flight+(L.to.y-b.location.y)/L.flight,.8,1.7);
        b.applyImpulse({x:0,y:up-b.getVelocity().y,z:0});
        cry(s,"golem_steam",.7,2);
    }
    if (!L.to) return;
    if (t>2) { // be overhead when the plunge starts; it drops straight onto the marker
        const left=Math.max(1,L.flight-ticks.crusher_descend-t), d=diff(L.to,b.location), n=Math.hypot(d.x,d.z)||1, go=Math.min(CRUSHER.speed,n/left);
        drive(b,d.x/n*go,d.z/n*go);
    }
    if (t%4===0) { fx(b.dimension,"golem_mark_big",{...L.to}); for (const p of POINTS.exhaust) fx(b.dimension,"golem_smoke",bodyPoint(b,p)); }
    if (s.action!=="crusher_airborne") return;
    if (b.isOnGround && t>10) return land(s);
    // crusher_descend lasts seven ticks and has to finish on contact.
    if (b.getVelocity().y<=0 && t>=L.flight-ticks.crusher_descend) start(s,"crusher_descend",60);
}
function land(s) { s.leap=null; start(s,"crusher_impact"); }
function descend(s) {
    const b=s.boss, t=s.age, drop=wall(b.dimension,add(b.location,{x:0,y:.1,z:0}),{x:0,y:-1,z:0},40)-.1;
    if (t>1 && (b.isOnGround || drop<.12)) return land(s);
    if (t===1) { vent(s,true); cry(s,"sweep",.65,2); }
    if (t<=ticks.crusher_descend) for (const port of POINTS.exhaust)
        fx(b.dimension,"golem_embers",bodyPoint(b,port));
    const left=Math.max(1,ticks.crusher_descend-t+1), v=b.getVelocity();
    b.applyImpulse({x:-v.x,y:-clamp(drop/left,.25,2.4)-v.y,z:-v.z});
    if (s.leap?.to && t%3===0) fx(b.dimension,"golem_mark_big",s.leap.to);
}

// Seven tonnes: anything that did not come from its own legs or boilers is cancelled.
function brace(s) {
    const a=s.action, b=s.boss;
    if (/^(crusher|cannon_(charged_fire|fire|burst)|rampage_loop)/.test(a) || s.leap?.back) return;
    const v=b.getVelocity(), h=Math.hypot(v.x,v.z), cap=a==="fall"?.3:Math.abs(GAIT[a]?.[0] ?? 0), k=h>cap+.02?cap/h:1;
    const y=b.isInWater || system.currentTick-(s.hop ?? -99)<8 ? Math.min(v.y,.45) : Math.min(v.y,0); // only its own step-up lifts it
    if (k<1 || y<v.y) b.applyImpulse({x:v.x*(k-1),y:y-v.y,z:v.z*(k-1)});
}

// --- jet retreat ---------------------------------------------------------------------------
const holding=s=>system.currentTick<(s.standoff ?? 0);
// Somewhere to land well behind it: a clear lane, solid floor, a shot at the target and nobody waiting there.
function retreatSpot(s) {
    const b=s.boss, dim=b.dimension, at=b.location;
    if (!s.target || !b.isOnGround || wall(dim,add(at,{x:0,y:4.9,z:0}),{x:0,y:1,z:0},4)<4) return null;
    const d=diff(at,s.target.location), n=Math.hypot(d.x,d.z), away=n>.05?{x:d.x/n,y:0,z:d.z/n}:scale(heading(b),-1);
    const foes=near(b,dim,at,STANDOFF.far*2), eye=centre(s.target);
    let best=null, top=-Infinity;
    for (const angle of [0,28,-28,55,-55,80,-80]) {
        const dir=rotate(away,angle);
        const free=Math.min(...[1.6,4,7.5].map(h=>wall(dim,add(at,{x:0,y:h,z:0}),dir,STANDOFF.far+2)))-2;
        for (let go=Math.min(STANDOFF.far,free);go>=STANDOFF.least;go-=3) {
            const p=add(at,scale(dir,go));
            if (!accessible(dim,p)) continue;
            const dy=groundAt(dim,p);
            if (dy===null) continue;
            const to={x:p.x,y:Math.floor(p.y)+dy,z:p.z}, head=add(to,{x:0,y:4.4,z:0}), line=diff(eye,head), span=length(line);
            const room=Math.min(...foes.map(e=>hdist(e.location,to)));
            if (room<STANDOFF.room || wall(dim,head,scale(line,1/span),span)<span-.6) continue;
            const score=Math.min(room,STANDOFF.far+4)-Math.abs(angle)/25;
            if (score>top) { top=score; best=to; }
            break;
        }
    }
    return best;
}
function jetBack(s) {
    const to=retreatSpot(s); // the crowd moved during the crouch
    if (!to) return stance(s,1);
    steamBlast(s,5,4,4); // scald whoever is hanging on
    s.queue=[()=>openFire(s)];
    start(s,"crusher_launch");
    s.leap={t:0,to,back:true};
}
function flyBack(s) {
    const b=s.boss, L=s.leap, t=++L.t;
    if (t===1) b.applyImpulse({x:0,y:clamp(.044*STANDOFF.flight+(L.to.y-b.location.y)/STANDOFF.flight,.7,1.1)-b.getVelocity().y,z:0});
    const left=Math.max(1,STANDOFF.flight-t), d=diff(L.to,b.location), n=Math.hypot(d.x,d.z)||1, go=Math.min(STANDOFF.speed,n/left);
    drive(b,d.x/n*go,d.z/n*go);
    if (s.target) face(s,yaw(diff(s.target.location,b.location)),14); // never takes its eyes off the rival
    for (const p of POINTS.exhaust) fx(b.dimension,t%2?"golem_embers":"golem_smoke",bodyPoint(b,p));
}
// The red sight always opens the standoff.
function openFire(s) {
    const b=s.boss;
    reconsider(s);
    if (!s.target || inReach(b,s.target) || !sees(b,s.target)) return stance(s,1);
    s.standoff=system.currentTick+STANDOFF.hold;
    spend(s,"charged",70);
    holdFire(s,STANDOFF.hold+RANGED.cooldown); // once it is over, it closes in
    chargedShot(s);
}

// --- decisions -----------------------------------------------------------------------------
const ready=(s,name)=>system.currentTick>=(s.cool[name] ?? 0);
function spend(s,name,time) { s.cool[name]=system.currentTick+Math.round(time*[1,.8,.65][s.phase]); }
// A landed blow silences the guns for a while, so it follows its victim instead of shooting it.
function contact(s) { s.standoff=0; s.lastContact=system.currentTick; holdFire(s,RANGED.melee); s.gun.wait=Math.max(s.gun.wait,RANGED.turret); }
function holdFire(s,time) { s.cool.ranged=Math.max(s.cool.ranged ?? 0,system.currentTick+Math.round(time*[1,.85,.7][s.phase])); }
// Re-read the fight at every natural break. True when the target changed.
function reconsider(s) {
    const old=s.target;
    s.target=acquire(s) ?? old;
    return s.target!==old;
}
function stanceOrIdle(s) { s.target ? stance(s,PHASE.beat[s.phase]) : start(s,"idle"); }
function calm(s) {
    const a=s.action;
    if (a==="walk_start") { s.wander=rotate(heading(s.boss),Math.random()*160-80); return start(s,"walk",50+Math.floor(Math.random()*50)); }
    if (a==="walk") return start(s,"walk_stop");
    if (a!=="idle") return start(s,"idle",ticks.idle);
    start(s,choose(["idle_inspect","idle_scan","idle_vent","walk_start","walk_start"]));
}
function melee(s) {
    const pick=choose(COMBOS.filter(c=>c.length>1 && c.length<=2+(s.phase>0) || Math.random()<.4));
    run(s,...pick,"melee_recover");
}
function sawChain(s) {
    const cuts=[];
    for (let i=0;i<2+s.phase;i++) cuts.push(choose(CUTS.filter(c=>c!==cuts[i-1])));
    if (Math.random()<.6) cuts.push("saw_thrust",()=>s.cut
        ? run(s,"saw_grind_start",["saw_grind_loop",ticks.saw_grind_loop*(1+(s.phase===2))],"saw_grind_end","saw_recover")
        : begin(s,"saw_recover"));
    run(s,"saw_rev",...cuts,"saw_recover");
}
const MOVES={
    magnet:s=>{ spend(s,"magnet",candidates(s.boss).length>1?320:560); run(s,"magnetic_execution"); },
    ray:s=>{ spend(s,"ray",360); holdFire(s,RANGED.cooldown); run(s,"furnace_death_ray"); },
    cyclone:s=>{ spend(s,"cyclone",134); run(s,"saw_rev","saw_cyclone","saw_recover"); },
    // Launch the rival, then jump to its landing zone instead of waiting for it to return.
    juggle:s=>{
        spend(s,"juggle",156);
        run(s,"punch_left","uppercut",()=>{
            if (!s.landed || !s.target || !sees(s.boss,s.target) || hdist(s.target.location,s.boss.location)>19)
                return run(s,"melee_recover");
            spend(s,"crusher",CRUSHER.cooldown);
            run(s,"crusher_launch");
            s.after=["crusher_recover"];
        });
    },
    melee, saw:s=>{ spend(s,"saw",120); sawChain(s); },
    grab:s=>{ spend(s,"grab",GRAB.cooldown); run(s,"grab_reach"); },
    overload:s=>{ spend(s,"overload",OVERLOAD.cooldown); run(s,"overload_start",["overload_charge",OVERLOAD.charge[s.phase]],"overload_release","overload_vent","overload_recover"); },
    crusher:s=>{ spend(s,"crusher",CRUSHER.cooldown); run(s,"crusher_crouch","crusher_launch"); s.after=["crusher_recover"]; },
    rampage:s=>{ spend(s,"rampage",RAMPAGE.cooldown); run(s,"rampage_windup","rampage_start",["rampage_loop",RAMPAGE.ticks]); },
    barrage:s=>{ spend(s,"barrage",BARRAGE.cooldown); holdFire(s,RANGED.cooldown); run(s,"barrage_deploy","barrage_aim",["barrage_fire_loop",ticks.barrage_fire_loop*BARRAGE.loops[s.phase]],"barrage_finish","barrage_recover"); },
    cannon:(s,d)=>{ holdFire(s,RANGED.cooldown); cannon(s); }, charged:s=>{ spend(s,"charged",200); holdFire(s,RANGED.cooldown); chargedShot(s); },
    retreat_jet:s=>{ spend(s,"standoff",STANDOFF.cooldown); run(s,"crusher_crouch",()=>jetBack(s)); },
    snipe:s=>{ spend(s,"standoff",STANDOFF.cooldown); openFire(s); }, // already far enough away
    strafe:s=>start(s,choose(["strafe_left","strafe_right","combat_walk"]),18), retreat:s=>start(s,"walk_backward",16),
    malfunction:s=>{ spend(s,"malfunction",320); run(s,"critical_malfunction"); },
    vent:s=>{ spend(s,"vent",200); run(s,"emergency_vent"); },
    chase:s=>{
        if (s.phase) return start(s,"overdrive_run",16);
        if (s.action==="run") return start(s,"run",18);
        run(s,"run_start",["run",18]);
    },
};
export function options(s,d) {
    const b=s.boss, profile=combat.observe(b,s.target), dy=s.target.location.y-b.location.y, flyer=(profile?.flying || dy>4) && !launches.has(s.target.id), p=s.phase, clear=sees(b,s.target);
    const tell=readRival(s.target)?.tell(0);
    const list=[], stuck=(s.jam ?? 0)>8; // no way through on foot
    const offer=(name,weight)=>{
        if (!ready(s,name)) return;
        if (tell?.kind==="guard" && /cyclone|ray|overload/.test(name)) weight*=4;
        if (tell?.name==="deadeye_aim" && /charged|retreat_jet/.test(name)) weight*=4;
        if (profile?.anchored && /juggle|grab/.test(name)) return;
        if ((profile?.armor || profile?.finish) && /charged|ray|overload/.test(name)) weight*=4;
        if ((profile?.mobile || profile?.healing) && /barrage|saw/.test(name)) weight*=3;
        if (profile?.ranged && name==="rampage") weight*=3;
        if (profile && !profile.flying && !profile.ranged && name==="retreat_jet") weight*=.8;
        list.push([name,name===s.move && name!=="chase" && name!=="melee"?weight*.25:weight]);
    };
    if (d<=11 && ready(s,"magnet")) { // best on a crowd, but a lone rival gets it too
        const mobs=candidates(b);
        if (mobs.length>1) offer("magnet",10);
        else if (mobs[0]?.id===s.target.id) offer("magnet",4);
    }
    // The urge to back off grows the longer it has been brawling.
    s.cool.standoff ??= system.currentTick+STANDOFF.first;
    const urge=ready(s,"standoff") && !flyer ? Math.min(12,4+(system.currentTick-s.cool.standoff)/20) : 0;
    if (urge && d<STANDOFF.snipe && retreatSpot(s)) offer("retreat_jet",urge);
    if (!flyer && inReach(b,s.target)) {
        offer("melee",7); offer("saw",4);
        offer("cyclone",near(b,b.dimension,b.location,6).length>1?10:3+p);
        if (ready(s,"crusher") && clear) offer("juggle",5+p);
        if (grabbable(s.target) && d>1.5) offer("grab",3);
        if (d<1.8) offer("retreat",.4);
        offer("overload",.6+p*.5);
        if (p===2) { offer("vent",2); offer("malfunction",.4); }
        return list;
    }
    if (holding(s) && clear && !flyer) { // holding its ground: guns only until somebody gets close
        offer("cannon",5); offer("charged",4); offer("barrage",.8); offer("strafe",.8);
        if (d<12) offer("retreat",1.5);
        if (d>=10 && d<=30 && Math.abs(dy)<d*.5) offer("ray",2);
        return list;
    }
    if (urge && clear && d>=STANDOFF.snipe && d<34) offer("snipe",urge*.3);
    if (!flyer) {
        offer("chase",7);
        if (d<9 && clear) offer("cyclone",4+p);
        if (d>6 && d<22) offer("crusher",stuck?20:3);
        if (d>7 && d<26 && Math.abs(dy)<2 && clear) offer("rampage",4.5);
        if (d>7 && d<13) offer("strafe",.4);
    }
    // Out of arm's reach for good, or simply far away: now the guns may speak.
    if (clear && (flyer || stuck || d>RANGED.from && ready(s,"ranged"))) {
        if (ready(s,"ranged") && d>=10 && d<=30 && Math.abs(dy)<d*.5) offer("ray",8);
        offer("cannon",flyer?6:3.5); offer("charged",flyer?3:1.8); offer("barrage",1.8+p*.6);
    }
    if (d<8 && !flyer) offer("overload",.6+p*.5);
    if (!list.length) list.push([flyer && d<8?"retreat":"chase",1]);
    return list;
}
// A won duel: vents its furnace once the current move is over, and picks no new fight meanwhile.
function cheer(s) {
    s.cheerBy=0; s.engaged=false;
    s.savour=system.currentTick+ticks.idle_vent;
    start(s,"idle_vent");
}
cheers.set(GOLEM,(b,wait=CHEER_WAIT)=>{
    const s=states.get(b.id);
    if (!s || s.dead) return;
    s.cheerBy=system.currentTick+wait;
    if (!s.queue.length && (CALM.has(s.action) || STANCE.includes(s.action))) cheer(s);
});
// --- the fight director (fight_flow.js) ----------------------------------------------------
// Stamina each move costs; moves that do not attack cost nothing and keep the initiative waiting.
const COST={melee:1,saw:1,grab:1,cannon:1,snipe:1,juggle:2,crusher:2,rampage:2,charged:2,barrage:2,cyclone:2,overload:3,ray:3,magnet:3};
function follow(s,cue,d) {
    const b=s.boss;
    switch (cue.do) {
        case "circle": start(s,d<cue.near?"walk_backward":d>cue.far?"combat_walk":cue.side>0?"strafe_left":"strafe_right",18); return true;
        case "rest": // winded: the furnace vents while it gets its pressure back; badly hurt, the whole frame seizes up
            if (s.phase===2 && ready(s,"malfunction")) { spend(s,"malfunction",320); start(s,"critical_malfunction"); }
            else start(s,"idle_vent");
            return true;
        case "taunt": start(s,"aggro"); return true;
        case "wind": start(s,"aggro"); flow.roared(b); return true;
        case "desperate": contact(s); MOVES.overload(s); flow.swing(b,s.target,0); return true;
        case "lock": return true; // the saw is already in the rival
    }
    return false;
}
const lockable=s=>!s.queue.length && !s.grab && !s.leap && s.air===0 && (STANCE.includes(s.action) || CALM.has(s.action) || !!GAIT[s.action] && !RUNNING.test(s.action) || s.action.endsWith("_recover"));
flow.moves.set(GOLEM,{
    target:b=>states.get(b.id)?.target,
    free:b=>{ const s=states.get(b.id); return !!s && !s.dead && lockable(s); },
    turtled:b=>{ const s=states.get(b.id); return !!s && (KNEEL.test(s.action) || holding(s)); },
    lock(b,foe,time) { const s=states.get(b.id); s.lock={foe}; s.thrown=false; s.queue=[]; run(s,"saw_grind_start",["saw_grind_loop",time]); cry(s,"golem_saw",.6,2); },
    unlock(b) { const s=states.get(b.id); if (!s || s.dead || b.getProperty("infected:dying")) return; s.lock=null; if (/^saw_grind/.test(s.action)) { s.queue=[]; start(s,"saw_recover"); } },
    throw(b) { const s=states.get(b.id); s.lock=null; s.thrown=true; s.queue=["saw_recover"]; start(s,"saw_grind_end"); return 3; },
    react(b,tier) {
        const s=states.get(b.id);
        if (!s || s.dead || AIRBORNE.test(s.action) || HOLDING.has(s.action) || s.action==="spawn") return false;
        if (tier==="stagger") { if (!FLINCHES.test(s.action)) return false; s.queue=[]; start(s,"stagger_light"); return true; }
        if (!combat.interrupt(b)) return false;
        s.queue=[]; s.steady=system.currentTick+POISE.rest[s.phase]; gunMode(s,"none");
        if (tier==="break") run(s,"stagger_heavy","melee_recover"); // the tackle knocks the cannon out of line
        else run(s,"stagger_heavy","stun_start","stun_end");
        cry(s,"golem_clang",.7,1.8);
        return true;
    },
    // The Zombie is on its back: it sags to its knees under the pounding.
    pin(b,left) {
        const s=states.get(b.id);
        if (!s || s.dead || s.action==="spawn" || flow.locked(b)) return false;
        if (s.pinned && /^stun_(start|loop)$/.test(s.action)) return true;
        if (s.pinned || AIRBORNE.test(s.action) || HOLDING.has(s.action)) return false;
        s.pinned=true; s.lock=null; gunMode(s,"none");
        run(s,"stun_start",["stun_loop",Math.max(10,left-ticks.stun_start)],"stun_end");
        cry(s,"golem_clang",.7,1.8);
        return true;
    },
    unpin(b) { const s=states.get(b.id); if (s?.pinned) {
        s.pinned=false;
        if (!s.dead && /^stun_(start|loop)$/.test(s.action)) run(s,"stun_end");
    } },
    // A Skeleton bolt on its way: up goes the armoured cannon arm.
    fracture(b,owner) { const s=states.get(b.id); if (s && !s.dead) wear(s,32,{damagingEntity:owner,damagingProjectile:true}); },
    cover(b,from) {
        const s=states.get(b.id);
        if (!s || s.dead || !lockable(s) || system.currentTick<(s.coverReady??0) || Math.random()>.6) return false;
        s.coverReady=system.currentTick+45;
        flow.guard(b,ticks.cannon_raise+ticks.cannon_lower,from.typeId);
        face(s,yaw(diff(from.location,b.location)),90);
        run(s,"cannon_raise","cannon_lower");
        return true;
    },
});
function decide(s,d) {
    const b=s.boss, a=s.action, hook=ON[a]?.end;
    if (hook) return hook(s);
    if (a==="crusher_impact" && s.after) { const [next]=s.after; s.after=null; return start(s,next); }
    // A won duel cuts the rest of a combo short, never in the air or with a rival in its grip.
    if (s.cheerBy>system.currentTick && s.queue.length && !(s.target && getDuelPartner(b.id)) && !AIRBORNE.test(a) && !HOLDING.has(a)) {
        const tail=s.queue.filter(c=>/_(lower|recover|end|land)$/.test(c)).slice(-1); // its own wind-down first, then the cheer
        s.queue=[];
        return tail.length ? begin(s,tail[0]) : cheer(s);
    }
    if (s.queue.length) {
        const next=s.queue[0];
        // Drop the rest of a combo that has nobody left in front of it.
        const swing=isSwing(next);
        if (swing && !(s.target && inReach(b,s.target)) && reconsider(s)) d=hdist(s.target.location,b.location); // swing at whoever stepped up
        if (swing && (!s.target || d>COMBO.drop)) {
            s.queue=[]; return start(s,MELEE[next]?"melee_recover":"saw_recover");
        }
        return begin(s,s.queue.shift());
    }
    if (a.startsWith("turn_") && s.target && !s.engaged) { s.engaged=true; return start(s,"aggro"); }
    const phase=b.getProperty("infected:critical")?2:b.getProperty("infected:enraged")?1:0;
    if (phase>s.phase) {
        s.phase=phase;
        layer(s,"furnace","furnace_pulse");
        return phase===2 ? run(s,"critical_transition") : run(s,"enrage_start","enrage_powerup","enrage_end");
    }
    if (s.cheerBy>system.currentTick && !(s.target && getDuelPartner(b.id))) return cheer(s);
    if (s.target) { s.engaged=true; if (reconsider(s)) d=hdist(s.target.location,b.location); }
    else return s.engaged ? (s.engaged=false,start(s,"disengage")) : calm(s);
    const off=wrap(yaw(diff(s.target.location,b.location))-b.getRotation().y);
    if (Math.abs(off)>80 && d>1.5) return start(s,Math.abs(off)>140?"turn_180":off>0?"turn_right":"turn_left");
    // Recoveries already return to the combat stance. Chain directly out of them.
    if (!STANCE.includes(a) && !GAIT[a] && !a.startsWith("turn_") && !a.endsWith("_recover")) return stance(s,PHASE.beat[s.phase]);
    const cue=flow.plan(b,s.target);
    if (cue && follow(s,cue,d)) return;
    const list=options(s,d);
    if (d<5 && b.isOnGround && Math.abs(b.location.y-s.target.location.y)<3 && ready(s,"melee") && combat.finishable(b,s.target)) {
        contact(s);
        flow.swing(b,s.target,2);
        return run(s,"punch_heavy","ground_slam");
    }
    let roll=Math.random()*list.reduce((n,[,w])=>n+w,0);
    const pick=(list.find(([,w])=>(roll-=w)<0) ?? list[0])[0];
    s.move=pick;
    if (pick!=="chase") s.jam=0;
    if (COST[pick]) flow.swing(b,s.target,COST[pick]);
    // A clean stop out of the run before planting for heavy work.
    if ((a==="run" || a==="overdrive_run") && ["cannon","charged","barrage","overload","crusher","snipe","retreat_jet"].includes(pick)) {
        s.queue=[()=>MOVES[pick](s,d)];
        return start(s,"run_stop");
    }
    MOVES[pick](s,d);
}

// --- per tick ------------------------------------------------------------------------------
function ambient(s) {
    const b=s.boss, now=system.currentTick, combat=s.target?"engine_combat":"engine_idle";
    if (s.layers.engine.clip!==combat) layer(s,"engine",combat);
    if (now%[12,7,5][s.phase]===0) for (const p of POINTS.exhaust) fx(b.dimension,"golem_smoke",bodyPoint(b,p));
    if (s.phase && now%(s.phase===2?6:14)===0) fx(b.dimension,"golem_embers",bodyPoint(b,POINTS.furnace));
    if (s.phase===2 && now%40===0) { fx(b.dimension,"golem_sparks",b.getHeadLocation()); fx(b.dimension,"golem_steam",bodyPoint(b,POINTS.furnace)); }
}
// The scaled starting health: arena multipliers below 1 lower current health, not the maximum.
export const fullHealth=h=>h.effectiveMax*Math.min(1,arenaState.hpMultiplier ?? 1);
function tickDeath(s) {
    if (!s.dead) {
        release(s);
        s.dead=true; s.queue=[]; s.leap=s.after=null; s.gun.volley=[];
        handleDuelDeath(s.boss);
        restLayers(s);
        start(s,DEATH[0]);
        return showLayers(s);
    }
    const t=++s.age, on=ON[s.action];
    on?.[t]?.(s); on?.each?.(s,t);
    if (t>=s.duration && s.action!=="death_hold") start(s,DEATH[DEATH.indexOf(s.action)+1]);
}
function moveBody(s,d) {
    const a=s.action, b=s.boss, t=s.age, gait=GAIT[a];
    const to=s.target && diff(s.target.location,b.location), f=to && d>.05 ? {x:to.x/d,y:0,z:to.z/d} : heading(b);
    if (a.startsWith("turn_")) { // the clip's feet counter-rotate against exactly this yaw
        const total=a==="turn_180"?-180:a==="turn_right"?90:-90;
        return b.setRotation({x:0,y:wrap(b.getRotation().y+total/ticks[a])});
    }
    if (gait) {
        const dir=CALM.has(a)?s.wander ?? heading(b):f, side=a==="strafe_left"?1:a==="strafe_right"?-1:0;
        const go=side?{x:f.z*side,y:0,z:-f.x*side}:gait[0]<0?scale(dir,-1):dir;
        const hold=a==="combat_walk" && d<8 || !side && gait[0]>.1 && d<2.4;
        // Fire the exhaust for a short pursuit after a launch. Use the normal
        // ground and wall probes and coast back to stride speed before contact.
        const boost=RUNNING.test(a) && d>6 && d<20 && s.lastContact!=null && system.currentTick-s.lastContact<90 &&
            b.isOnGround && Math.abs(wrap(yaw(f)-b.getRotation().y))<30;
        if (boost && ready(s,"boost")) {
            spend(s,"boost",48);
            s.boostUntil=system.currentTick+8;
            vent(s,true); cry(s,"golem_servo",1.45,1.4);
        }
        const rushing=boost && system.currentTick<s.boostUntil;
        if (rushing) s.way=null; // recheck the next step every tick at dash speed
        if (rushing && t%2===0) for (const p of POINTS.exhaust) fx(b.dimension,"golem_embers",bodyPoint(b,p));
        if (hold) drive(b,0,0); else walkOn(s,go,rushing?.67:Math.abs(gait[0]));
        face(s,yaw(side || gait[0]<0 || a==="combat_walk" ? f : s.way || dir),9);
        return footfalls(s,gait[1]);
    }
    if (a==="crusher_launch" && s.move==="juggle") lockFacing(s);
    if (a==="rampage_loop") return footfalls(s,2.5);
    if (!s.target || a==="magnetic_execution" || a==="furnace_death_ray" || a==="saw_spin" || a==="saw_cyclone" || /^(crusher_(launch|air|desc|imp)|rampage_(start|impact|kick|wall|rec)|stun|stagger|knock|fall|land|overload_(rel|vent)|grab_(?!reach))/.test(a)) return;
    // Track during the windup, commit just before contact, and step into range.
    const cue=a==="grab_reach"?ticks[a]:CUES[a]?.[0], windup=cue && !KNEEL.test(a);
    // After contact it keeps stalking the victim if another swing is queued.
    const chained=windup && t>cue+1 && isSwing(s.queue[0]);
    if (windup && t>=cue-2 && !chained) return;
    // The gun sits right of centre; turn just enough for the barrel line to cross the target.
    const toe=KNEEL.test(a)?toeIn(s,d):0;
    face(s,yaw(f)-toe,windup?16:a==="saw_grind_loop"?4:14);
    if (windup && b.isOnGround && d>3.2 && d<COMBO.from && clearance(b,f,2.4)>2 && groundAt(b.dimension,add(b.location,scale(f,1.8)))!==null) {
        const go=Math.min(COMBO.lunge,d-3.2);
        drive(b,f.x*go,f.z*go);
    }
}
function tickBoss(s) {
    if (s.grab && (!s.grab.victim.isValid() || s.grab.victim.dimension.id!==s.boss.dimension.id)) {
        release(s);
        s.queue=[];
        return start(s,"attack_interrupt");
    }
    const b=s.boss, now=system.currentTick;
    if (b.getProperty("infected:dying")) return tickDeath(s);
    if (combat.stopped(b)) return; // hit-stop: pose and script stand still together
    if (b.getProperty("infected:reset")) {
        b.setProperty("infected:reset",false);
        s.grudge.clear(); s.gun.heat=0; s.gun.wait=0; s.gun.volley=[];
        Object.assign(s,{pinned:false,savour:0,cheerBy:0,rounds:0,steady:0,burden:0,jam:0,coverReady:0});
        s.wear=null; s.broken=0; s.faults=0; b.setProperty("infected:broken",0);
        release(s);
        Object.assign(s,{phase:0,target:null,engaged:false,queue:[],leap:null,after:null,cool:{},standoff:0,rushed:false,lastContact:null,boostUntil:0,poise:0,lock:null,thrown:false});
        flow.forget(b.id);
        gunMode(s,"none");
        restLayers(s);
        start(s,"idle");
    }
    const hp=b.getComponent("minecraft:health"), full=fullHealth(hp);
    if (s.action!=="spawn" && hp.currentValue<=full*PHASE.overdrive && !b.getProperty("infected:enraged")) b.setProperty("infected:enraged",true);
    if (s.action!=="spawn" && hp.currentValue<=full*PHASE.critical && !b.getProperty("infected:critical")) b.setProperty("infected:critical",true);
    s.poise=Math.max(0,s.poise-POISE.decay);

    if (s.target && (!hostile(s.target,b) || s.target.dimension.id!==b.dimension.id || hdist(s.target.location,b.location)>combat.leash(b,60) ||
        !accessible(b.dimension,s.target.location))) {
        s.target=acquire(s) ?? null;
        if (!s.target && !AIRBORNE.test(s.action) && (loops.has(s.action) || KNEEL.test(s.action))) { s.queue=[]; s.engaged=false; start(s,"disengage"); }
    }
    if (s.target && !s.dead && now%3===0 && combat.brace(b,s.target,90)) {
        s.gun.wait=0;
        s.steady=Math.max(s.steady??0,now+15);
        vent(s);
    }
    if (!s.target && s.action!=="spawn" && now%6===0 && !(s.savour>now)) {
        s.target=acquire(s) ?? null;
        if (s.target && CALM.has(s.action)) {
            s.queue=[];
            const off=wrap(yaw(diff(s.target.location,b.location))-b.getRotation().y);
            if (Math.abs(off)>65) start(s,Math.abs(off)>135?"turn_180":off>0?"turn_right":"turn_left");
            else { s.engaged=true; start(s,"aggro"); }
        }
    } else if (s.target && now%20===0) {
        const duel=getDuelPartner(b.id);
        if (duel && duel!==s.target.id) s.target=acquire(s) ?? s.target;
    }
    // Chasing or shooting is dropped the moment somebody is close enough to hit.
    if (s.target && now%4===0 && (SHOOTING.test(s.action) || RUNNING.test(s.action) || STANCE.includes(s.action))) {
        reconsider(s);
        if (inReach(b,s.target) && !STANCE.includes(s.action)) {
            const firing=/^cannon_(fire|burst)$/.test(s.action);
            if (RUNNING.test(s.action)) { if (hdist(s.target.location,b.location)<REACH-.6) { s.queue=[]; s.duration=s.age; } }
            // Once the red sight is lit in a standoff, the shot goes off even at point blank.
            else if (holding(s) && s.action==="cannon_charge_loop") s.rushed=true;
            else if (!firing) { s.queue=[]; stance(s,1); }
        }
    }
    const d=s.target?hdist(s.target.location,b.location):0;

    // Unplanned falls (knocked off a ledge, floor removed).
    s.air=s.pinned || b.isOnGround || b.isInWater ? 0 : s.air+1;
    if (s.action==="fall") {
        s.drop=Math.max(s.drop,b.location.y);
        if (s.air===0 && s.leap?.back) { s.leap=null; drive(b,0,0); vent(s,true); start(s,"land_light"); }
        else if (s.air===0) { const h=s.drop-b.location.y; start(s,h>5?"land_heavy":"land_light"); }
    } else if (s.air>7 && !AIRBORNE.test(s.action)) { s.queue=[]; s.drop=b.location.y+1; start(s,"fall",200); }

    const t=++s.age, a=s.action, on=ON[a];
    brace(s);
    moveBody(s,d);
    aimCannon(s);
    if (s.action===a && s.age===t) {
        trail(s,a,t);
        on?.[t]?.(s);
        if (a==="ground_slam") fissure(s,t);
        if (s.action===a && s.age===t) on?.each?.(s,t);
        carry(s);
        if (s.action===a && s.age===t && t>=s.duration) decide(s,d);
    }
    tickGun(s);
    tickSaw(s);
    ambient(s);
    showLayers(s);
}

// --- taking damage -------------------------------------------------------------------------
// Bedrock gives the attacker, not a struck bone. Exposed hardware takes
// priority, then the incoming bearing determines which side absorbs the blow.
const PARTS=["cannon","saw","armor","legs","furnace","optics"];
function broken(s,index) { return !!(s?.broken & (1<<index)); }
function wear(s,amount,source) {
    const b=s.boss, foe=source?.damagingEntity;
    if (s.action==="spawn" || !foe?.isValid() || foe.typeId==="minecraft:player" || amount<3) return;
    const side=wrap(yaw(diff(foe.location,b.location))-b.getRotation().y);
    const primary=/^cannon|^barrage/.test(s.action)?0:/^saw/.test(s.action)?1:
        /^(run|rampage|crusher)/.test(s.action)?3:/overload|vent/.test(s.action)?4:
        Math.abs(side)>125?4:Math.abs(side)>50?(side>0?0:1):source.damagingProjectile?5:2;
    const index=[primary,2,3,5,4,0,1].find(i=>!broken(s,i));
    if (index===undefined) return;
    s.wear??=Array(6).fill(0);
    s.wear[index]+=amount;
    if (s.wear[index]<fullHealth(b.getComponent("minecraft:health"))*.115) return;
    s.broken=(s.broken??0)|(1<<index);
    b.setProperty("infected:broken",s.broken);
    const at=add(b.location,{x:0,y:[2.6,2.4,3.5,1,3,4.6][index],z:0});
    fx(b.dimension,"golem_sparks",at);
    fx(b.dimension,"golem_steam_burst",at);
    sound(b.dimension,"random.anvil_land",at,.65,1.7);
}
function flinch(s,amount,source) {
    const b=s.boss, from=source?.damagingEntity?.isValid() ? source.damagingEntity.location : null;
    if (s.layers.hurt.clip!=="none") return;
    let clip="hurt_light";
    if (amount>=5 && from) {
        const side=wrap(yaw(diff(from,b.location))-b.getRotation().y), roll=Math.random(), open=!!WEAK[s.action];
        clip=Math.abs(side)<50 ? (open || roll<.25?"hurt_furnace":"hurt_front") : Math.abs(side)>130 ? "hurt_back"
            : side>0 ? (roll<.4?"hurt_cannon":"hurt_right") : (roll<.4?"hurt_saw":"hurt_left");
    }
    if (CONFLICTS[s.action]?.includes(clip)) clip=clip==="hurt_furnace"?"hurt_front":"hurt_right";
    layer(s,"hurt",clip);
    if (clip==="hurt_furnace") fx(b.dimension,"golem_embers",bodyPoint(b,POINTS.furnace));
}
world.afterEvents.entityHurt.subscribe(({hurtEntity:b,damage:amount,damageSource:source})=>{
    const s=states.get(b?.id);
    const foe=source?.damagingEntity;
    if (s && foe) s.grudge.set(foe.id,system.currentTick);
    if (!s || amount<=1 || s.paused || s.dead || !b.isValid() || b.getProperty("infected:dying")) return;
    const weak=(WEAK[s.action] ?? 1)+(broken(s,2) ? .10 : 0), h=b.getComponent("minecraft:health");
    if (weak>1 && h?.currentValue>1) {
        // Kept above zero so the killing blow always goes through the shutdown sequence.
        const extra=Math.min(h.currentValue-1,amount*(weak-1));
        h.setCurrentValue(h.currentValue-extra);
        combat.bonusDamage?.(foe,b,extra);
        if (WEAK[s.action]>1) {
            fx(b.dimension,"golem_sparks",bodyPoint(b,POINTS.furnace));
            cry(s,"golem_clang",1.5,.9);
        }
    }
    if (s.action==="spawn") return;
    s.savour=0;
    wear(s,amount,source);
    flinch(s,amount,source);
    s.burden=(s.burden ?? 0)+amount;
    if (s.action==="overload_charge" && s.burden>=OVERLOAD.breakAt) return stun(s,3); // backfires: long weak window
    if (s.grab && s.burden>=GRAB.breakFree) { s.queue=[]; return start(s,"stagger_light"); }
    if (system.currentTick<(s.steady ?? 0) || combat.protectedNow(b)) return;
    s.poise+=amount;
    if (!FLINCHES.test(s.action)) return; // blows, once started, always land
    const blast=/explosion/i.test(source?.cause ?? "");
    const clip=s.poise<POISE.flinch?null:s.poise>=POISE.stagger?"stagger_heavy":blast?"knockback"
        :/^(saw|cannon_|barrage)/.test(s.action)?"attack_interrupt":"stagger_light";
    if (!clip) return;
    s.poise=0;
    s.steady=system.currentTick+POISE.rest[s.phase];
    s.queue=[];
    start(s,clip);
    cry(s,"golem_clang",.8,1.4);
});

// --- status --------------------------------------------------------------------------------
export function golems() { return Array.from(states.values(),s=>s.boss); }
export function golemLabel(id) {
    const s=states.get(id), a=s?.action ?? "idle";
    if (s?.move==="retreat_jet" && /^(crusher|fall|land)/.test(a)) return "jet retreat";
    const names=[[/^rampage_kick/,"hydraulic kick"],[/^rampage_wall|^rampage_rec/,"stunned"],[/^rampage/,"hydraulic rampage"],[/^crusher/,"seismic crusher"],[/^grab/,"hydraulic grab"],
        [/^magnetic_execution/,"magnetic execution"],[/^furnace_death_ray/,"furnace death ray"],
        [/^overload_v/,"core exposed"],[/^overload/,"furnace overload"],[/^barrage/,"artillery barrage"],[/^cannon_o/,"overheated"],[/^cannon_c/,"charged cannon"],[/^cannon_burst/,"cannon burst"],[/^cannon_(?!bash)/,"arm cannon"],
        [/^saw/,"chainsaw"],[/^stun/,"stunned"],[/^enrage/,"overdrive"],[/^(run|overdrive_run)/,"pursuit"]];
    return names.find(([r])=>r.test(a))?.[1] ?? a.replaceAll("_"," ");
}
function pause(id) {
    retryAt.set(id,system.currentTick+20);
    const s=states.get(id);
    if (!s) return;
    dropField(s);
    try { release(s); } catch {}
    Object.assign(s,{target:null,paused:true,queue:[],leap:null,after:null});
}
function adopt(b) {
    const s={boss:b,grudge:new Map(),action:"idle",age:0,duration:1,queue:[],layers:{},shown:{},cool:{},phase:0,poise:0,air:0,drop:0,target:null,engaged:false,
        motor:{mode:"none",age:0,want:false},gun:{mode:"none",age:0,yaw:LOCK[0],pitch:LOCK[1],heat:0,wait:0,volley:[],target:null,seen:0}};
    s.broken=b.getProperty("infected:broken") ?? 0; s.faults=0;
    restLayers(s);
    states.set(b.id,s);
    if (b.getProperty("infected:dying")) { // reloaded mid-shutdown: the entity timer still removes it
        s.dead=true;
        start(s,"death_hold");
        showLayers(s);
        return s;
    }
    s.phase=b.getProperty("infected:critical")?2:b.getProperty("infected:enraged")?1:0;
    restLayers(s);
    const fresh=b.getProperty("infected:emerging");
    if (fresh) applyBossScaling(b);
    start(s,fresh?"spawn":"idle");
    return s;
}
system.runInterval(()=>{
    const seen=new Set();
    for (const b of loadedBosses(GOLEM)) {
        seen.add(b.id);
        try {
            const dim=b.dimension;
            if (system.currentTick<retryAt.get(b.id)) continue;
            if (!accessible(dim,b.location)) { pause(b.id); continue; }
            retryAt.delete(b.id);
            const s=states.get(b.id) ?? adopt(b);
            s.boss=b;
            if (s.paused) {
                s.paused=false;
                if (!s.dead && s.action!=="spawn") { s.engaged=false; restLayers(s); gunMode(s,"none"); start(s,"idle"); }
            }
            tickBoss(s);
        } catch (error) {
            if (chunkUnavailable(error)) pause(b.id);
            else warnOnce("Mutant Iron Golem",error);
        }
    }
    for (const id of retryAt.keys()) if (!seen.has(id)) retryAt.delete(id);
    if (system.currentTick%200===0) for (const s of states.values()) for (const [id,t] of s.grudge) if (system.currentTick-t>FOE.memory) s.grudge.delete(id);
    for (const [id,s] of states) if (!seen.has(id)) { dropField(s); release(s); states.delete(id); }
    updateWaves();
    updateLaunches();
    updateShots();
    flushPools();
},1);

export function damagedParts(id) { return PARTS.filter((part,i)=>broken(states.get(id),i)); }
export function golemStats() { return `rounds ${shots.size}, waves ${waves.size}`; }
