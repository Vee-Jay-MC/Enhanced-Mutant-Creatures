import { system, EntityDamageCause } from "@minecraft/server";
import { combat } from "./battle_sense.js";
import { blockAt, strikePose, terrainRay, warnOnce } from "./runtime.js";
import { flow } from "./fight_flow.js";

// Zombie pressure builds against everyone it fights and cools off out of combat.
const fury=new Map(), blows=new Map();
function face(b,e) {
    b.setRotation({x:0,y:-Math.atan2(e.location.x-b.location.x,e.location.z-b.location.z)*180/Math.PI});
}
export function forgetRage(id) { fury.delete(id); }
// Its scripted blows are not melee swings: they carry no cleave or uppercut launch.
export function isRageDamage(b,e,tick) {
    const hit=blows.get(e.id);
    return hit?.by===b.id && tick-hit.at<=1;
}
// Last Stand trades its phase armor for speed and shorter gaps between moves.
export function lastStand(id) { return (fury.get(id)?.stand ?? 0)>system.currentTick; }
// 0 calm to 1 at full rage: how much shorter its breathers get.
export function heat(id) { return (fury.get(id)?.rage ?? 0)/100; }
// It lands from a hunting blink with the arm already raised.
export function counterReady(b) { return (fury.get(b.id)?.guard ?? 0)>system.currentTick; }
export function pounce(b) {
    const s=meter(b);
    s.ready=0; s.guard=system.currentTick+25;
}
// Shields itself from a shot about to land, also between moves, and comes out of it ready to counter.
export function shield(b) {
    const s=fury.get(b.id), e=s?.target;
    if (e?.isValid() && combat.allowed(b,e) && combat.brace(b,e,65)) s.guard=system.currentTick+25;
}
// Second wind spent and still losing: everything it has left, at once.
export function desperate(b) {
    const s=meter(b);
    s.rage=100; s.ready=0; s.burst=0;
}
// Whoever landed the last heavy blow.
export function grudge(id) {
    const s=fury.get(id);
    return s?.sore>system.currentTick ? s.rival : null;
}
export function rageLabel(id) {
    const s=fury.get(id);
    return s && s.at+160>=system.currentTick ? Math.round(s.rage)+"% rage" : "";
}
function meter(b) {
    const now=system.currentTick;
    let s=fury.get(b.id);
    if (!s || now-s.at>160) {
        s={foe:null,at:now,rage:0,ready:0,burst:0,guard:0,combo:0,back:0,last:Infinity,stand:0,sore:0,rival:null};
        fury.set(b.id,s);
    }
    s.at=now;
    return s;
}
// A scripted blow from another module (the boss grapple).
export function rageStrike(b,e,power) {
    blows.set(e.id,{by:b.id,at:system.currentTick});
    return combat.strike(b,e,power,{cause:EntityDamageCause.entityAttack,damagingEntity:b});
}
export function rageHit(b,e,power,received) {
    if (!e?.isValid?.() || e.typeId==="minecraft:player" || !combat.allowed(b,e) || power<=1) return;
    const s=meter(b);
    s.rage=Math.min(100,s.rage+(received?Math.min(24,power*.45):8));
    if (received) {
        const p=e.location,q=b.location,f=b.getViewDirection?.();
        if (f && (p.x-q.x)*f.x+(p.z-q.z)*f.z<0) s.back=system.currentTick+30;
        if (power>=15) { if (Math.hypot(p.x-q.x,p.z-q.z)<8) s.guard=system.currentTick+20; s.sore=system.currentTick+100; s.rival=e.id; }
    }
}
export function pruneRage(tick) {
    for (const [id,s] of fury) if (tick-s.at>160) fury.delete(id);
    for (const [id,s] of blows) if (tick-s.at>1) blows.delete(id);
}
export function berserk(b,e,tick,scale) {
    if (!e?.isValid() || e.typeId==="minecraft:player" || !combat.allowed(b,e)) return;
    const s=meter(b), dim=b.dimension, p=b.location, q=e.location;
    const x=q.x-p.x,z=q.z-p.z,d=Math.hypot(x,z), dx=x/(d||1),dz=z/(d||1);
    if (e.dimension.id!==dim.id || d>48) return;
    if (s.foe!==e.id) { s.foe=e.id; s.target=e; s.last=Infinity; } // a new rival keeps the rage and any blow under way
    const hp=b.getComponent("minecraft:health");
    const last=hp.currentValue<=hp.effectiveMax*.18;
    if (s.rage>=100 && tick>=s.burst) {
        s.rage=10; s.burst=tick+100;
        if (last) s.stand=s.burst;
        b.addEffect("speed",100,{amplifier:last?2:1,showParticles:false});
        b.addEffect("strength",100,{amplifier:last?1:0,showParticles:false});
        dim.spawnParticle("infected:enrage_burst",p);
        dim.playSound("mob.ravager.roar",p,{pitch:.72,volume:1.8});
    }
    if (d>s.last+1) s.rage=Math.min(100,s.rage+6);
    s.last=d;
    if (tick<s.ready || Math.abs(q.y-p.y)>4) return;
    const alive=()=>fury.get(b.id)===s && b.isValid() && !b.getProperty("infected:roaring") && !b.getProperty("infected:feigning") && !b.getProperty("infected:dying") &&
        e.isValid() && b.dimension.id===dim.id && e.dimension.id===dim.id && combat.allowed(b,e);
    const later=(n,fn)=>system.runTimeout(()=>{
        try { if (alive()) fn(); } catch (err) { warnOnce("Zombie combo",err); }
    },n);
    // force and lift: a shove away from the Zombie for rivals of other add-ons, a tick after the blow.
    const hit=(target,power,force=0,lift=0)=>{
        blows.set(target.id,{by:b.id,at:system.currentTick});
        if (force) later(1,()=>{
            if (!target.isValid()) return;
            const ax=target.location.x-b.location.x, az=target.location.z-b.location.z, n=Math.hypot(ax,az);
            if (combat.own(target) && combat.mass(target)) combat.toss(target,n?ax/n:dx,n?az/n:dz,force*5,lift);
            else combat.push(target,(n?ax/n:dx)*force,(n?az/n:dz)*force,lift);
        });
        return combat.strike(b,target,power*scale,{cause:EntityDamageCause.entityAttack,damagingEntity:b});
    };
    const clear=(a,c)=>{
        const vx=c.x-a.x,vz=c.z-a.z,len=Math.hypot(vx,vz);
        return len<.1 || !terrainRay(dim,{...a,y:a.y+1.4},{x:vx/len,y:0,z:vz/len},{maxDistance:len,includePassableBlocks:false});
    };
    const near=(at,r)=>dim.getEntities({location:at,maxDistance:r,excludeFamilies:["inanimate"]}).filter(t=>
        t.id!==b.id && t.typeId!=="minecraft:player" && (t.typeId!==b.typeId || combat.mirror(b,t)) &&
        combat.allowed(b,t) && t.getComponent("minecraft:health")?.currentValue>0 && clear(at,t.location));
    const burst=s.burst>tick || last;
    const commit=(label,cd,clip)=>{
        s.ready=tick+Math.ceil(cd*(burst ? .65 : 1));
        s.combo++;
        face(b,e);
        strikePose(b,clip);
        return label;
    };
    if (d<6 && (s.back>tick || near(p,6).length>=3)) {
        s.back=0;
        dim.spawnParticle("infected:crystal_guard_flare",p);
        later(7,()=>{
            dim.spawnParticle("infected:crystal_nova_ring",b.location);
            for (const t of near(b.location,6)) hit(t,16,1,.42);
        });
        return commit("Crystal Eruption",65,"rage_eruption");
    }
    if (d<5 && s.guard>tick) {
        s.guard=0;
        combat.reaction(b,"counter");
        dim.spawnParticle("infected:crystal_guard_flare",p);
        later(5,()=>{
            if (near(b.location,5).some(t=>t.id===e.id)) hit(e,24,1,.38);
            else s.ready=0; // slipped away: straight into the next move
        });
        return commit("Crystal Counter",80,"rage_counter");
    }
    if (d<4 && s.combo%3===0 && combat.mass(e)===1 && e.getComponent("minecraft:health").effectiveMax<=100 && clear(p,q)) {
        // A short lift and two ground strikes. No teleport, persistent effects or movement locks.
        e.applyImpulse({x:-dx*.2,y:.52,z:-dz*.2});
        for (const t of [7,19]) later(t,()=>{
            if (!near(b.location,5).some(v=>v.id===e.id)) return;
            e.applyImpulse({x:t===19?dx*.85:0,y:-.75,z:t===19?dz*.85:0});
            dim.spawnParticle("infected:slam_fist_impact",e.location);
            hit(e,16);
            if (t!==19) return;
            // Someone else in reach: the victim becomes ammunition.
            const at=e.location, next=near(at,9).filter(v=>v.id!==e.id).sort((v,w)=>
                Math.hypot(v.location.x-at.x,v.location.z-at.z)-Math.hypot(w.location.x-at.x,w.location.z-at.z))[0];
            if (!next) return;
            const ax=next.location.x-at.x, az=next.location.z-at.z, n=Math.hypot(ax,az)||1;
            e.applyImpulse({x:ax/n*1.1-dx*.85,y:1.05,z:az/n*1.1-dz*.85});
            later(10,()=>{
                if (!next.isValid() || Math.hypot(next.location.x-e.location.x,next.location.z-e.location.z)>3.2) return;
                dim.spawnParticle("infected:slam_fist_impact",next.location);
                hit(next,18); hit(e,8);
            });
        });
        return commit("Brutal Grapple",75,"rage_grapple");
    }
    // A Golem hiding behind its plating gets the shoulder-charge: the rush starts closer and goes through the guard.
    const shell=flow.turtled(e);
    if ((d>=7 || shell && d>=4) && d<=22 && clear(p,q)) {
        if (d<=14 && b.isOnGround && (s.combo%2===0 || burst || shell)) {
            for (const n of [0,2,4,6,8,10]) later(n+1,()=>{
                const at=b.location, to=e.location;
                face(b,e);
                const gx=to.x-at.x, gz=to.z-at.z, gap=Math.hypot(gx,gz);
                if (gap<3) return;
                const ux=gx/gap, uz=gz/gap, dest={x:at.x+ux*2,y:at.y,z:at.z+uz*2};
                if (!clear(at,dest)) return;
                const floor=blockAt(dim,{...dest,y:dest.y-1});
                if (!floor || floor.isLiquid || floor.isAir) return;
                b.applyImpulse({x:ux*.8,y:0,z:uz*.8});
                dim.spawnParticle("infected:slam_dirt_crumble",at);
            });
            later(13,()=>{ for (const t of near(b.location,4.5)) if (hit(t,24,1.1,.4) && shell && t.id===e.id) flow.react(e,"break",b); });
            return commit("Berserker Rush",55,"rage_rush");
        }
        const struck=new Set();
        // The line of spikes chases its rival and dies at the first wall or drop.
        let tip={...p}, open=true;
        for (let i=1;i<=Math.ceil(d/2)+5;i++) later(i*2+6,()=>{ // the fist lands on tick 8
            if (!open || struck.has(e.id)) return;
            const to=e.location, gx=to.x-tip.x, gz=to.z-tip.z, gap=Math.hypot(gx,gz)||1, step=Math.min(2,gap);
            const at={x:tip.x+gx/gap*step,y:p.y,z:tip.z+gz/gap*step}, floor=blockAt(dim,{...at,y:p.y-1});
            if (!floor || floor.isAir || floor.isLiquid || !clear(tip,at)) { open=false; return; }
            tip=at;
            dim.spawnParticle("infected:slam_wave_shards",at);
            for (const t of near(at,2.5)) if (!struck.has(t.id)) { struck.add(t.id); hit(t,18,.45,.5); }
        });
        return commit("Seismic Pursuit",85,"rage_pursuit");
    }
}
