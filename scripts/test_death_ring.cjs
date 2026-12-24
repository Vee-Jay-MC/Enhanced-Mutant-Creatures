const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dir = path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const source = ["battle_sense.js","runtime.js","fight_flow.js","rival_tells.js","archer_clips.js","archer.js"].map(file=>fs.readFileSync(path.join(dir,file),"utf8")).join("\n");
let block, hits=[], arrows=[], damage=[], effects=[], particles=[], sounds=[], mobs=[], blastLog=[];
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const dim={
    id:"overworld", getBlock:()=>({}), getBlockFromRay:()=>block, getEntitiesFromRay:()=>hits,
    getEntities:q=>q.type?[boss]:mobs.filter(e=>dist(e.location,q.location)<=q.maxDistance),
    playSound:name=>sounds.push(name), spawnParticle:name=>particles.push(name),
    createExplosion:(at,power,opts)=>{ blastLog.push({at,power,opts}); sounds.push("random.explode"); },
    spawnEntity(typeId,location) { const e=actor("bolt"+arrows.length,typeId,location); arrows.push(e); return e; }
};
function actor(id,typeId,location,hp=480) {
    const props={};
    return {id,typeId,location,dimension:dim,isValid:()=>true,isOnGround:true,rot:{x:0,y:0},vel:{x:0,y:0,z:0},impulses:[],
        setProperty:(k,v)=>props[k]=v,getProperty:k=>props[k],
        getHeadLocation(){return {...this.location,y:this.location.y+2}},
        getComponent:k=>k==="minecraft:health"?{currentValue:hp,effectiveMax:hp}:undefined,
        applyDamage(power,options){damage.push({id,power,options})},
        addEffect(name,ticks){effects.push({id,name,ticks})},
        getVelocity(){return this.vel},getRotation(){return this.rot},setRotation(r){this.rot=r},
        applyImpulse(v){this.impulses.push(v)},teleport(p){this.location=p},remove(){this.removed=true}};
}
const boss=actor("boss","infected:mutant_skeleton_archer",{x:0,y:0,z:0});
const rival=actor("rival","infected:mutant_zombie",{x:0,y:0,z:18},640);
const bystander=actor("far","minecraft:cow",{x:30,y:0,z:18},10);
const system={currentTick:100,runInterval(){}};
const world={afterEvents:{entityHurt:{subscribe(){}}},getDimension:id=>id==="overworld"?dim:{getEntities:()=>[]}};
const api=Function("world","system","arenaState","EntityDamageCause","getDuelPartner","scoreTarget","handleDuelDeath","applyBossScaling",
    source.replace(/^import .*;/gm,"").replaceAll("export ","")+
    "\nreturn {ticks,start,tickBoss,decide,advance,bolts,RING,archerLabel,states,updateRings,flushStormHits,rings};"
)(world,system,{damageMultiplier:1,griefingEnabled:true},{entityAttack:"entityAttack",entityExplosion:"entityExplosion"},()=>null,()=>0,()=>{},()=>{});
const {RING}=api;
mobs=[boss,rival,bystander];
const s={boss,target:rival,unloaded:false,forward:{x:0,y:0,z:1}};
api.states.set(boss.id,s);
const tick=()=>{ system.currentTick++; for (const [id,shot] of api.bolts) if (!api.advance(shot)) api.bolts.delete(id); api.updateRings(); api.flushStormHits(); };

// Weighted pick: ring is offered in range and off cooldown, then goes on cooldown.
const random=Math.random;
Math.random=()=>.999;
s.action="walk"; s.stormAt=Infinity; s.tntAt=Infinity; s.ringAt=0; s.harpoonAt=Infinity;
api.decide(s,18);
Math.random=random;
assert.equal(s.action,"arrow_rain");
assert.equal(s.ammo,"ring");
assert.equal(api.archerLabel(boss.id),"death ring");
assert.equal(s.ringAt,system.currentTick+RING.cooldown);

// Arrow Rain clip: 5 upward releases x 3 arrows = 15 ring bolts.
const fired=[];
for (let t=1;t<=api.ticks.arrow_rain;t++) {
    const before=arrows.length;
    api.tickBoss(s);
    if (arrows.length>before) fired.push([t,arrows.length-before]);
}
assert.deepEqual(fired,[[23,3],[30,3],[36,3],[43,3],[50,3]]);
assert.equal(s.action,"reload_fast");
assert.equal(api.rings.size,1,"ring outlives the clip");
const ring=[...api.rings][0];
assert.equal(ring.bolts.length,RING.arrows);
// Each lob lands on the circle around the target.
for (const shot of ring.bolts) {
    const v={...shot.v}; let p={...shot.p};
    for (let i=0;i<32;i++) { p={x:p.x+v.x,y:p.y+v.y,z:p.z+v.z}; v.y-=shot.gravity; }
    assert(Math.abs(Math.hypot(p.x-ring.center.x,p.z-ring.center.z)-RING.radius)<1e-6);
    assert(Math.abs(p.y-ring.center.y)<1e-6);
}
const angles=ring.bolts.map(x=>x.angle).sort((a,b)=>a-b);
assert(angles.every((a,i)=>!i||Math.abs(a-angles[i-1]-2*Math.PI/RING.arrows)<1e-9),"evenly spaced");

// One bolt clips a mob in flight; the rest stick into the ground around the target.
const [stray,...rest]=ring.bolts;
system.currentTick++;
hits=[{entity:bystander,distance:.5}];
assert.equal(api.advance(stray),false);
assert.equal(damage.length,1);
api.bolts.delete(stray.bolt.id);
hits=[];
for (const shot of rest) {
    const x=ring.center.x+Math.cos(shot.angle)*RING.radius, z=ring.center.z+Math.sin(shot.angle)*RING.radius;
    shot.p={x,y:1,z}; shot.v={x:0,y:-1.5,z:0};
    block={block:{location:{x:Math.floor(x),y:-1,z:Math.floor(z)}},faceLocation:{x:x-Math.floor(x),y:1,z:z-Math.floor(z)}};
    assert(api.advance(shot));
    shot.bolt.location={x,y:0,z};
}
block=undefined;
damage=[];
rival.location={...ring.center};
const first=rest[0];
const edge=actor("edge","minecraft:husk",{x:ring.center.x+Math.cos(first.angle)*(RING.radius-.3),y:0,z:ring.center.z+Math.sin(first.angle)*(RING.radius-.3)},200);
mobs.push(edge);
tick();
assert.notEqual(ring.formedAt,undefined,"cage forms once everything landed");
assert.equal(ring.order.length,14);
assert.deepEqual(ring.caged.map(e=>e.id).sort(),["edge","rival"],"caged: mobs inside only, not the shooter or far mobs");
assert(particles.includes("minecraft:knockback_roar_particle"));

// Embedded ring arrows persist beyond the normal embed timer while caged.
// Escape attempt at the edge is shoved back toward the centre.
rival.location={x:ring.center.x+4.2,y:0,z:ring.center.z};
rival.impulses=[]; effects=[];
tick();
assert(rival.impulses.length===1 && rival.impulses[0].x<0,"shoved inward");
assert.equal(effects[0].name,"slowness");
rival.location={...ring.center};
rival.impulses=[];
tick();
assert.equal(rival.impulses.length,0,"no shove near the centre");

rival.location={...ring.center,x:ring.center.x+24};
effects=[]; tick();
assert.equal(rival.impulses.length,0,"a blink beyond the cage stays free");
assert(!effects.some(e=>e.name==="slowness" && e.id===rival.id));
rival.location={...ring.center};
// Fuse, chained edge blasts every 2 ticks, then the core blast.
const formed=ring.formedAt;
while (system.currentTick-formed<RING.armDelay-RING.fuseWarn) tick();
assert(sounds.includes("random.fuse"));
assert(particles.includes("minecraft:basic_flame_particle"),"armed arrows burn");
assert.equal(damage.length,0);
const blasts=()=>sounds.filter(x=>x==="random.explode").length;
const start=blasts();
const detonations=[];
while (api.rings.size) {
    const before=blasts();
    tick();
    if (blasts()>before) detonations.push(system.currentTick-formed);
}
assert.deepEqual(detonations.slice(0,14),Array.from({length:14},(_,i)=>RING.armDelay+i*RING.chainGap),"sequential chain");
assert.equal(detonations.at(-1),RING.armDelay+14*RING.chainGap+4,"core blast last");
assert(blasts()-start>=15);
assert.equal(ring.ended,true);
for (let i=0;i<12;i++) tick();
// Real TNT-strength explosions: 14 power-2 blasts on the ring arrows, then a power-4 core.
assert.equal(blastLog.length,15);
assert(blastLog.slice(0,14).every(b=>b.power===RING.edgePower && Math.abs(Math.hypot(b.at.x-ring.center.x,b.at.z-ring.center.z)-RING.radius)<1e-6));
const core=blastLog.at(-1);
assert.equal(core.power,RING.corePower);
assert.deepEqual(core.at,ring.center);
assert(blastLog.every(b=>b.opts.source===boss && b.opts.breaksBlocks===true && b.opts.causesFire===false),"attributed, griefing setting respected");
assert.equal([...api.bolts.values()].filter(x=>x.ring).length,0,"all ring bolts cleaned up");
assert(!damage.some(d=>d.id==="boss"));

// Owner death mid-ring fizzles the ring and clears its bolts.
s.unloaded=false; s.ammo="ring";
api.start(s,"arrow_rain");
for (let t=1;t<=api.ticks.arrow_rain;t++) api.tickBoss(s);
assert.equal(api.rings.size,1);
boss.setProperty("infected:dying",true);
tick(); tick();
assert.equal(api.rings.size,0);
assert.equal([...api.bolts.values()].filter(x=>x.ring).length,0);
assert(!particles.some(p=>/crystal|nova|vortex/.test(p)) && !sounds.some(p=>/crystal|tinkle|fracture|suction|rift/.test(p)));
console.log("PASS: Death Ring pick/cooldown, 15-bolt circle, cage capture/shove, fuse, chained + core blasts, pooled damage, cleanup and owner death");
