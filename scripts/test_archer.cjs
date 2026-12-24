const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dir = path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const source = ["battle_sense.js","runtime.js","fight_flow.js","rival_tells.js","archer_clips.js","archer.js"].map(file=>fs.readFileSync(path.join(dir,file),"utf8")).join("\n");
let loop, block, hits=[], targets=[], arrows=[], removed=0, damage=[];
const dim={
    id:"overworld", getBlock:()=>({}), getBlockFromRay:()=>block, getEntitiesFromRay:()=>hits,
    getEntities:query=>query.type?[boss]:targets,
    spawnEntity(typeId,location) {
        const e=actor("bolt"+arrows.length,typeId,location);
        arrows.push(e);
        return e;
    }
};
function actor(id,typeId,location) {
    const props={};
    return {id,typeId,location,dimension:dim,isValid:()=>true,isOnGround:true,
        setProperty:(key,value)=>props[key]=value,getProperty:k=>props[k],
        getHeadLocation:()=>({...location,y:location.y+2}),
        getComponent:k=>k==="minecraft:health"?{currentValue:480,effectiveMax:480}:undefined,
        applyDamage:(power,options)=>damage.push({power,options}),
        rot:{x:0,y:0},getRotation(){return this.rot},setRotation(r){this.rot=r},applyImpulse(){},teleport(p){this.location=p},remove(){removed++}};
}
const boss=actor("boss","infected:mutant_skeleton_archer",{x:0,y:0,z:0});
const rival=actor("rival","infected:mutant_zombie",{x:0,y:0,z:40});
const system={currentTick:0,runInterval:fn=>loop=fn};
const world={afterEvents:{entityHurt:{subscribe(){}}},getDimension:id=>id==="overworld"?dim:{getEntities:()=>[]}};
const api=Function("world","system","arenaState","EntityDamageCause","getDuelPartner","scoreTarget","handleDuelDeath","applyBossScaling",
    source.replace(/^import .*;/gm,"").replaceAll("export ","")+
    "\nreturn {ticks,start,tickBoss,advance,bolts,trajectory,hostile,states,decide,STORM,archerLabel};"
)(world,system,{damageMultiplier:1},{projectile:"projectile"},()=>null,()=>0,()=>{},()=>{});
assert(!api.hostile(boss,boss));
assert(api.hostile(rival,boss));
assert(!api.hostile(actor("p","infected:crystal_projectile",boss.location),boss));
const s={boss,target:rival};
for(const [a,times] of Object.entries({shoot:[2],charged_shot:[39],multi_shot:[11,17,23],arrow_rain:[23,30,36,43,50]})){
    api.start(s,a);
    const fired=[];
    for(let i=1;i<=api.ticks[a];i++){
        const before=arrows.length;
        api.tickBoss(s);
        if(arrows.length>before) fired.push(i);
    }
    assert.deepEqual(fired,times);
    assert.equal(s.action,"reload_fast");
    const random=Math.random;
    Math.random=()=>.5; // exercise the ordinary reposition branch
    try { for(let i=0;i<20;i++) api.tickBoss(s); } finally { Math.random=random; }
    assert.equal(s.action,"run","reload flows straight into repositioning, no idle beat");
    assert.equal(s.unloaded,false);
}
assert.equal(api.bolts.size,10);
system.currentTick++;
const [first,...rest]=api.bolts.values();
hits=[{entity:boss,distance:0},{entity:first.bolt,distance:.1},{entity:rival,distance:.9}];
assert.equal(api.advance(first),false);
assert.equal(damage.length,1);
assert.equal(damage[0].options.damagingEntity,boss);
assert.equal(damage[0].options.damagingProjectile,first.bolt);
assert.equal("cause" in damage[0].options,false,"Bedrock rejects explicit cause on projectile damage");
assert.equal(damage[0].power,29);
api.bolts.delete(first.bolt.id);
for(const [i,shot] of rest.entries()){
    const v=i%2?{x:1,y:0,z:0}:{x:0,y:-1,z:0};
    shot.v=v;
    shot.p={x:.5,y:1.5,z:.5};
    block={block:{location:i%2?{x:1,y:1,z:0}:{x:0,y:0,z:0}},faceLocation:i%2?{x:0,y:.5,z:.5}:{x:.5,y:1,z:.5}};
    assert(api.advance(shot));
    assert.equal(shot.remaining,100);
    assert.equal(Math.abs(shot.bolt.getProperty("infected:pitch")),i%2?0:90);
}
assert.equal(damage.length,1);
block=null; hits=[];
boss.setProperty("infected:upper",4);
boss.setProperty("infected:voice",1);
for(let i=0;i<99;i++) loop();
assert.equal(boss.getProperty("infected:upper"),0,"world reload clears stale burst");
assert.equal(boss.getProperty("infected:voice"),0,"world reload clears stale jaw chatter");
assert.equal(api.bolts.size,9);
loop();
assert.equal(api.bolts.size,0);
assert.equal(removed,9);
for(const rain of [true,false]){
    const {v,gravity}=api.trajectory({x:0,y:0,z:47.7},rain);
    let y=0,z=0;
    for(let i=0;i<(rain?32:18);i++){y+=v.y;v.y-=gravity;z+=v.z}
    assert(Math.abs(y)<.001 && Math.abs(z-47.7)<.001);
}
// An unloaded boss must not advance its attack, warn every tick, or replay
// a missed release. Test both undefined blocks and exceptions from Bedrock.
const active=api.states.get(boss.id);
active.target=rival;
api.start(active,"shoot");
active.age=1;
const unavailable=Object.assign(new Error("not ticking"),{name:"LocationInUnloadedChunkError"});
let probes=0;
dim.getBlock=()=>{probes++; throw unavailable};
for(let i=0;i<20;i++) { loop(); system.currentTick++; }
assert.equal(probes,1);
assert.equal(arrows.length,10);
dim.getBlock=()=>({});
loop();
assert.equal(active.action,"idle");
assert.equal(active.paused,false);
active.target=rival;
api.start(active,"aim");
dim.getBlock=p=>p.z>30?undefined:{};
loop();
assert.equal(active.target,null);
assert.equal(active.action,"idle");
dim.getBlock=()=>({});
active.target=rival;
api.start(active,"run",1);
const normalRoll=Math.random; Math.random=()=>.5;
dim.getBlockFromRay=()=>{throw unavailable};
loop();
Math.random=normalRoll;
assert.equal(active.paused,true);
system.currentTick+=20;
loop();
assert.equal(active.paused,false);
active.target=rival;
// Only the bolt's flight ray (~2.65 blocks per tick) crosses the unloaded chunk;
// the Skeleton's own short drift probes stay in loaded ground.
dim.getBlockFromRay=(from,dir,o)=>{ if (o.maxDistance>2 && o.maxDistance<2.9) throw unavailable; };
api.start(active,"shoot");
loop(); loop();
assert.equal(api.bolts.size,1);
system.currentTick++;
loop();
assert.equal(api.bolts.size,0);
assert.equal(removed,10);
assert.equal(damage.length,1);
dim.getBlockFromRay=()=>undefined;
console.log("PASS: unloaded boss backoff, recovery, lost target and cross-chunk ray cleanup");
api.start(s,"aim");
rival.isValid=()=>false;
api.tickBoss(s);
assert.equal(s.action,"victory");
boss.setProperty("infected:dying",true);
api.tickBoss(s);
assert.equal(s.action,"death");
console.log("PASS: Skeleton releases, reloads, rival targeting, owner, range, obstruction, floor/wall pose, expiry and cancellation");
