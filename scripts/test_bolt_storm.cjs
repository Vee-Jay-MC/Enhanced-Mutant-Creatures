const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dir = path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const source = ["battle_sense.js","runtime.js","fight_flow.js","rival_tells.js","archer_clips.js","archer.js"].map(file=>fs.readFileSync(path.join(dir,file),"utf8")).join("\n");
let loop, hurt, block, hits=[], arrows=[], removed=0, damage=[], sounds=[];
const dim={
    id:"overworld", getBlock:()=>({}), getBlockFromRay:()=>block, getEntitiesFromRay:()=>hits,
    getEntities:query=>query.type?[boss]:[],
    playSound:name=>sounds.push(name), spawnParticle(){},
    spawnEntity(typeId,location) {
        const e=actor("bolt"+arrows.length,typeId,location);
        arrows.push(e);
        return e;
    }
};
function actor(id,typeId,location) {
    const props={};
    return {id,typeId,location,dimension:dim,isValid:()=>true,isOnGround:true,rot:{x:0,y:0},
        setProperty:(key,value)=>props[key]=value,getProperty:k=>props[k],
        getHeadLocation(){return {...this.location,y:this.location.y+2}},
        getComponent:k=>k==="minecraft:health"?{currentValue:480,effectiveMax:480}:undefined,
        applyDamage:(power,options)=>damage.push({power,options}),
        getRotation(){return this.rot},setRotation(r){this.rot=r},applyImpulse(){},
        teleport(p){this.location=p},remove(){removed++}};
}
const boss=actor("boss","infected:mutant_skeleton_archer",{x:0,y:0,z:0});
const rival=actor("rival","infected:mutant_zombie",{x:0,y:0,z:20});
const system={currentTick:1000,runInterval:fn=>loop=fn};
const world={afterEvents:{entityHurt:{subscribe:fn=>hurt=fn}},getDimension:id=>id==="overworld"?dim:{getEntities:()=>[]}};
const api=Function("world","system","arenaState","EntityDamageCause","getDuelPartner","scoreTarget","handleDuelDeath","applyBossScaling",
    source.replace(/^import .*;/gm,"").replaceAll("export ","")+
    "\nreturn {ticks,start,tickBoss,advance,bolts,decide,STORM,archerLabel,states,flushStormHits,flow,stormDamage};"
)(world,system,{damageMultiplier:1},{entityAttack:"entityAttack"},()=>null,()=>0,()=>{},()=>{});
const {STORM}=api;

// Clip table and controller agree with the Entity Maker timing.
assert.equal(api.ticks.bolt_storm_start,18);
assert.equal(api.ticks.bolt_storm_loop,6);
assert.equal(api.ticks.bolt_storm_end,20);

function runStorm(s,raged) {
    s.raged=raged;
    s.unloaded=false;
    api.start(s,"bolt_storm_start");
    assert.equal(api.archerLabel(boss.id),"bolt storm");
    const fired=[], seen=[];
    for (let t=1; s.action!=="reload_fast" && t<400; t++) {
        const before=arrows.length;
        api.tickBoss(s);
        system.currentTick++;
        if (arrows.length>before) fired.push(t);
        if (seen.at(-1)!==s.action) seen.push(s.action);
    }
    return {fired,seen};
}
const s={boss,target:rival};
api.states.set(boss.id,s);
for (const raged of [false,true]) {
    const cycles=raged?STORM.ragedCycles:STORM.cycles;
    const before=arrows.length;
    const {fired,seen}=runStorm(s,raged);
    assert.deepEqual(seen,["bolt_storm_start","bolt_storm_loop","bolt_storm_end","reload_fast"]);
    assert.deepEqual(fired,Array.from({length:2*cycles},(_,k)=>18+3*k),"first shot at windup tick 18, then every 3 ticks");
    assert(fired.at(-1)<18+6*cycles,"no shot at the loop boundary that hands off to bolt_storm_end");
    assert.equal(arrows.length-before,2*cycles);
    assert(s.unloaded);
}
assert(sounds.includes("crossbow.shoot") && sounds.includes("random.fizz"));

// Anchor: rail exit 12.77 right / 35.16 up / 53.80 forward (model units / 16).
const first=arrows[0];
assert(Math.abs(first.location.x+0.798)<1e-9 && Math.abs(first.location.y-2.1976)<1e-9 && Math.abs(first.location.z-3.3625)<1e-9);
assert(arrows.some(a=>a.location.x!==first.location.x),"body sweep moves the muzzle");

// Each bolt deals damage once; shooter and other bolts are ignored.
system.currentTick++;
const shots=[...api.bolts.values()];
assert.equal(shots.length,60);
hits=[{entity:boss,distance:0},{entity:shots[1].bolt,distance:.1},{entity:rival,distance:.5}];
assert.equal(api.advance(shots[0]),false);
assert.equal(damage.length,1);
assert.equal(damage[0].power,STORM.power);
assert.equal(damage[0].options.damagingEntity,boss);
// Hits inside the ~10-tick hurt window are pooled, not lost or doubled.
for (const shot of shots.slice(1,4)) assert.equal(api.advance(shot),false);
assert.equal(damage.length,1);
for (let i=0;i<9;i++) { system.currentTick++; api.flushStormHits(); }
assert.equal(damage.length,1);
system.currentTick++; api.flushStormHits();
assert.equal(damage.length,2);
assert.equal(damage[1].power,3*STORM.power);
system.currentTick+=10; api.flushStormHits(); api.flushStormHits();
assert.equal(damage.length,2,"empty pool expires without extra damage");
for (const shot of shots.slice(0,4)) { api.bolts.delete(shot.bolt.id); shot.bolt.remove(); }

// The rest embed for the shorter storm timer and are fully cleaned up.
hits=[];
block={block:{location:{x:0,y:0,z:5}},faceLocation:{x:.5,y:1,z:.5}};
for (const shot of shots.slice(4)) {
    shot.p={x:.5,y:1.5,z:4.5}; shot.v={x:0,y:-1,z:.3};
    assert(api.advance(shot));
    assert.equal(shot.remaining,STORM.embed);
}
block=undefined;
const keep=s.target; s.target=null; // stand down so new shots don't mix into the embed count
for (let i=0;i<STORM.embed-1;i++) loop();
assert.equal(api.bolts.size,56);
loop();
assert.equal(api.bolts.size,0,"no embedded bolt buildup after a full storm");
assert.equal(removed,60);
s.target=keep;
assert.equal(damage.length,2);

// A wall between chest and rail pulls the spawn point back in front of it.
block={block:{location:{x:-1,y:2,z:1}},faceLocation:{x:.5,y:.5,z:0}};
s.raged=false; s.unloaded=false;
api.start(s,"bolt_storm_start");
for (let i=0;i<18;i++) api.tickBoss(s);
const clamped=arrows.at(-1).location;
assert(clamped.z<1 && Math.hypot(clamped.x,clamped.z)<1.2);
block=undefined;

// Lost target mid-loop: stop firing at once and reload.
const count=arrows.length;
rival.isValid=()=>false;
api.tickBoss(s);
assert.equal(s.action,"reload_fast");
for (let i=0;i<10;i++) api.tickBoss(s);
assert.equal(arrows.length,count);
rival.isValid=()=>true;

// Only a heavy hit breaks the storm; light hits don't.
s.target=rival;
api.start(s,"bolt_storm_loop",72);
hurt({hurtEntity:boss,damage:12});
assert.equal(s.action,"bolt_storm_loop");
hurt({hurtEntity:boss,damage:35});
assert.equal(s.action,"stagger");
for (let i=0;i<api.ticks.stagger;i++) api.tickBoss(s);
assert.equal(s.action,"recover","stagger -> recover, then reload");
for (let i=0;i<api.ticks.recover;i++) api.tickBoss(s);
assert.equal(s.action,"reload_fast");

// Weighted choice: available in range off cooldown, then blocked by cooldown.
const random=Math.random;
Math.random=()=>.999;
s.unloaded=false; s.raged=false; s.stormAt=0; s.tntAt=Infinity; s.ringAt=Infinity; s.harpoonAt=Infinity; s.forward={x:0,y:0,z:1};
s.action="walk";
api.decide(s,20);
assert.equal(s.action,"bolt_storm_start");
assert.equal(s.stormAt,system.currentTick+STORM.cooldown);
s.action="walk";
api.decide(s,20);
assert.equal(s.action,"arrow_rain");
s.stormAt=0; s.action="walk";
api.decide(s,STORM.maxRange+2);
assert.equal(s.action,"arrow_rain","out of storm range");
Math.random=random;

// Guard catches direct projectiles, including a pooled volley, but not splash.
const iron=actor("iron","infected:mutant_iron_golem",{x:0,y:0,z:16});
const marks=damage.length;
api.flow.guard(iron,15,boss.typeId);
api.stormDamage(boss,iron,20);
api.stormDamage(boss,iron,10);
api.stormDamage(boss,iron,10);
system.currentTick+=16; // guard is over when the pooled shots settle
api.flushStormHits();
api.stormDamage(boss,iron,20,"entityExplosion",false);
system.currentTick+=10; api.flushStormHits();
assert.deepEqual(damage.slice(marks).map(h=>h.power),[3,3,20]);
// Death mid-storm: no more shots, bolts are discarded.
api.start(s,"bolt_storm_loop",72);
api.tickBoss(s); api.tickBoss(s); api.tickBoss(s);
boss.setProperty("infected:dying",true);
const final=arrows.length;
api.tickBoss(s);
assert.equal(s.action,"death");
for (let i=0;i<6;i++) { api.tickBoss(s); system.currentTick++; loop(); }
assert.equal(arrows.length,final);
assert.equal(api.bolts.size,0);
console.log("PASS: Bolt Storm timing (24/36 shots), anchor, sweep, single-hit damage, embed expiry, wall clamp, cancel, stagger, cooldown and death");
