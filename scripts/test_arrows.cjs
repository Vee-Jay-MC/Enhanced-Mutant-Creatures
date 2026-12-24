const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dir = path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const source = ["battle_sense.js","runtime.js","fight_flow.js","rival_tells.js","archer_clips.js","archer.js"].map(file=>fs.readFileSync(path.join(dir,file),"utf8")).join("\n");
let block, hits=[], arrows=[], damage=[], effects=[], particles=[], sounds=[], mobs=[];
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const dim={
    id:"overworld", getBlock:()=>({}), getBlockFromRay:()=>block, getEntitiesFromRay:()=>hits,
    getEntities:q=>q.type?[boss]:mobs.filter(e=>dist(e.location,q.location)<=q.maxDistance),
    playSound:name=>sounds.push(name), spawnParticle:name=>particles.push(name),
    spawnEntity(typeId,location) { const e=actor("bolt"+arrows.length,typeId,location); arrows.push(e); return e; }
};
function actor(id,typeId,location,hp=480) {
    const props={};
    return {id,typeId,location,dimension:dim,isValid:()=>true,isOnGround:true,rot:{x:0,y:0},vel:{x:0,y:0,z:0},impulses:[],
        setProperty:(k,v)=>props[k]=v,getProperty:k=>props[k],
        getHeadLocation(){return {...this.location,y:this.location.y+2}},
        getComponent:k=>k==="minecraft:health"?{currentValue:hp,effectiveMax:hp}:undefined,
        applyDamage(power,options){damage.push({id,power,options})},
        addEffect(name,ticks,opt){effects.push({id,name,ticks,opt})},
        getVelocity(){return this.vel},getRotation(){return this.rot},setRotation(r){this.rot=r},
        applyImpulse(v){this.impulses.push(v)},teleport(p){this.location=p},remove(){this.removed=true},runCommand(){},clearVelocity(){}};
}
const boss=actor("boss","infected:mutant_skeleton_archer",{x:0,y:0,z:0});
const rival=actor("rival","infected:mutant_zombie",{x:0,y:0,z:20},640);
const imp=actor("imp","minecraft:zombie",{x:0,y:0,z:12},20);
let loop;
const later=[];
const system={currentTick:100,runInterval:fn=>loop=fn,runTimeout:fn=>later.push(fn)};
const world={afterEvents:{entityHurt:{subscribe(){}}},getDimension:id=>id==="overworld"?dim:{getEntities:()=>[]}};
const api=Function("world","system","arenaState","EntityDamageCause","getDuelPartner","scoreTarget","handleDuelDeath","applyBossScaling",
    source.replace(/^import .*;/gm,"").replaceAll("export ","")+
    "\nreturn {ticks,start,tickBoss,decide,advance,bolts,BLAST,PIN,PIERCE,ANTI_AIR,archerLabel,states,holdPinned,flushStormHits};"
)(world,system,{damageMultiplier:1},{entityAttack:"entityAttack",entityExplosion:"entityExplosion"},()=>null,()=>0,()=>{},()=>{});
const {BLAST,PIN,PIERCE,ANTI_AIR}=api;
const s={boss,target:rival,unloaded:false};
api.states.set(boss.id,s);
function play(action) {
    api.start(s,action);
    const before=arrows.length;
    for (let i=0;i<api.ticks[action];i++) api.tickBoss(s);
    return arrows.slice(before);
}
const clear=()=>{ api.bolts.clear(); damage=[]; effects=[]; };

// Lead: a target strafing at 0.5 b/t is aimed ahead of, not at.
rival.vel={x:.5,y:0,z:0};
let [bolt]=play("shoot");
let shot=api.bolts.get(bolt.id);
const flight=20/2.65;
assert(shot.v.x*flight>.5*flight*.8,"shot leads the moving target");
rival.vel={x:0,y:0,z:0};
clear(); s.unloaded=false;

// Anti-air: a hovering target gets fast, flat shots and never rain or storm.
rival.location={x:0,y:9,z:16}; rival.isOnGround=false;
[bolt]=play("shoot");
shot=api.bolts.get(bolt.id);
assert.equal(shot.gravity,0);
assert(Math.abs(Math.hypot(shot.v.x,shot.v.y,shot.v.z)-ANTI_AIR.speed)<1e-6);
const random=Math.random;
s.forward={x:0,y:0,z:1};
for (let r=0;r<1;r+=.04) {
    Math.random=()=>r;
    s.action="walk"; s.up=null; s.unloaded=false; s.stormAt=0; s.tntAt=Infinity; s.ringAt=0; s.harpoonAt=Infinity;
    api.decide(s,16);
    assert(!["arrow_rain","bolt_storm_start"].includes(s.action),"no lobbed attacks at flyers");
}
Math.random=random;
rival.location={x:0,y:0,z:20}; rival.isOnGround=true;
clear(); s.unloaded=false;

// TNT: chosen off cooldown, flagged in the HUD, sticks with a fuse, then blasts.
Math.random=()=>.999;
s.action="walk"; s.up=null; s.tntAt=0; s.stormAt=Infinity; s.ringAt=Infinity; s.harpoonAt=Infinity;
api.decide(s,20);
Math.random=random;
assert.equal(s.ammo,"tnt");
assert.equal(s.action,"aim");
assert.equal(api.archerLabel(boss.id),"tnt shot");
assert.equal(s.tntAt,system.currentTick+BLAST.cooldown);
for (let i=0;i<api.ticks.aim;i++) api.tickBoss(s);
for (let i=0;i<4;i++) api.tickBoss(s);
assert.equal(s.action,"shoot");
const before=arrows.length;
for (let i=0;i<api.ticks.shoot;i++) api.tickBoss(s);
bolt=arrows[before];
shot=api.bolts.get(bolt.id);
assert(shot.tnt && !shot.pin);
assert(particles.includes("minecraft:basic_flame_particle"),"lit fuse visible while aiming");
assert.equal(s.action,"reload_fast");
assert.equal(s.ammo,null,"ammo resets on reload");
system.currentTick++;
mobs=[rival,boss];
rival.location={x:1,y:0,z:5};
block={block:{location:{x:0,y:-1,z:4}},faceLocation:{x:.5,y:1,z:.5}};
shot.p={x:.5,y:1,z:3}; shot.v={x:0,y:-1,z:1};
assert(api.advance(shot));
assert.equal(shot.remaining,BLAST.fuse);
assert(sounds.includes("random.fuse"));
assert.equal(damage.length,0,"no damage until the fuse burns down");
block=undefined;
for (let i=0;i<BLAST.fuse-1;i++) assert(api.advance(shot));
assert.equal(api.advance(shot),false);
assert.equal(damage.length,1,"blast hits the rival, never the shooter");
assert.equal(damage[0].id,"rival");
assert.equal(damage[0].options.cause,"entityExplosion");
assert(damage[0].power>BLAST.edge && damage[0].power<=BLAST.core);
system.currentTick+=8; later.splice(0).forEach(fn=>fn()); // the blast throws it once the hit-stop is over
assert(rival.impulses.length>0);
assert(sounds.includes("random.explode") && particles.includes("minecraft:huge_explosion_emitter"));
// Direct hit detonates on impact.
clear();
system.currentTick+=20; api.flushStormHits(); api.flushStormHits(); clear();
const direct={...shot,remaining:0,age:0,created:0,p:{x:1,y:1,z:3},v:{x:0,y:0,z:2},hitIds:new Set()};
hits=[{entity:rival,distance:1.5}];
assert.equal(api.advance(direct),false);
for (let i=0;i<10;i++) { system.currentTick++; api.flushStormHits(); }
assert(damage.every(d=>d.options.cause==="entityExplosion"));
const total=damage.reduce((n,d)=>n+d.power,0);
assert(damage.length===2 && total>shot.power+BLAST.edge && total<=shot.power+BLAST.core,"impact + blast both land: "+total);
hits=[]; clear();

// Pinning: a normal bolt landing at the rival's feet roots it once per cooldown.
s.unloaded=false;
[bolt]=play("shoot");
shot=api.bolts.get(bolt.id);
system.currentTick++;
rival.location={x:.5,y:0,z:6};
block={block:{location:{x:0,y:-1,z:6}},faceLocation:{x:.6,y:1,z:.4}};
shot.p={x:.5,y:1,z:5}; shot.v={x:0,y:-1,z:1};
assert(api.advance(shot));
assert.equal(effects.length,1);
assert.equal(effects[0].name,"slowness");
assert.equal(effects[0].ticks,PIN.ticks);
rival.vel={x:.4,y:-.1,z:.3}; rival.impulses=[];
api.holdPinned();
assert.deepEqual(rival.impulses[0],{x:-.4,y:0,z:-.3});
const again={...shot,remaining:0,created:0,p:{x:.5,y:1,z:5},v:{x:0,y:-1,z:1}};
assert(api.advance(again));
assert.equal(effects.length,1,"pin cooldown");
system.currentTick+=PIN.ticks;
rival.impulses=[];
api.holdPinned();
assert.equal(rival.impulses.length,0,"pin expires");
rival.vel={x:0,y:0,z:0};
block=undefined; clear();

// Piercing charged shot: hits each mob in line once, heavy targets take more.
s.unloaded=false;
rival.location={x:0,y:0,z:20};
[bolt]=play("charged_shot");
shot=api.bolts.get(bolt.id);
assert.equal(shot.pierce,PIERCE.targets);
system.currentTick++;
hits=[{entity:rival,distance:1.2},{entity:imp,distance:.4},{entity:boss,distance:.1}];
assert(api.advance(shot),"keeps flying after piercing");
assert.deepEqual(damage.map(d=>d.id),["imp","rival"]);
assert.equal(damage[0].power,58);
assert(Math.abs(damage[1].power-58*PIERCE.heavyBonus)<1e-9);
assert(api.advance(shot));
assert.equal(damage.length,2,"same mobs are not hit twice");
const extra=[1,2].map(i=>actor("m"+i,"minecraft:husk",{x:0,y:0,z:0},20));
hits=extra.map((entity,i)=>({entity,distance:.2+i*.2}));
assert.equal(api.advance(shot),false,"stops after four targets");
assert.equal(damage.length,4);
hits=[]; clear();

// The Skeleton never uses crystal visuals or sounds.
const banned=/crystal|tinkle|fracture|suction|rift|enrage_burst|nova|vortex/;
for (const a of ["spawn","aggro","enrage","idle_bone_crack","idle_adjust_crossbow","charged_shot","bolt_storm_start","reload_fast"]) {
    s.unloaded=false; api.start(s,a);
    for (let i=0;i<api.ticks[a];i++) api.tickBoss(s);
}
assert(!particles.some(p=>banned.test(p)),particles.filter(p=>banned.test(p)).join());
assert(!sounds.some(p=>banned.test(p)),sounds.filter(p=>banned.test(p)).join());
console.log("PASS: lead, anti-air, TNT fuse/blast/direct hit, pinning, piercing charged shot and no crystal effects");
