const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dir = path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const source = ["battle_sense.js","runtime.js","fight_flow.js","rival_tells.js","archer_clips.js","archer.js"].map(file=>fs.readFileSync(path.join(dir,file),"utf8")).join("\n");

// Voxel arena: floor below y=0, plus whatever each scenario adds.
let solid=()=>false, arrows=[], impulses=[];
const isSolid=(x,y,z)=>solid(x,y,z);
const dim={
    id:"overworld",
    getBlock:p=>{
        const s=isSolid(Math.floor(p.x),Math.floor(p.y),Math.floor(p.z));
        return {isAir:!s,isLiquid:false,typeId:s?"minecraft:stone":"minecraft:air"};
    },
    getBlockFromRay(from,d,{maxDistance}) {
        for (let k=0;k<=maxDistance;k+=.05) {
            const p={x:from.x+d.x*k,y:from.y+d.y*k,z:from.z+d.z*k};
            const b={x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)};
            if (isSolid(b.x,b.y,b.z)) return {block:{location:b},faceLocation:{x:p.x-b.x,y:p.y-b.y,z:p.z-b.z}};
        }
    },
    getEntitiesFromRay:()=>[], getEntities:q=>q.type?[boss]:[], playSound(){}, spawnParticle(){},
    spawnEntity(typeId,location) { const e=actor("bolt"+arrows.length,typeId,location); arrows.push(e); return e; }
};
function actor(id,typeId,location) {
    const props={};
    return {id,typeId,location,dimension:dim,isValid:()=>true,isOnGround:true,rot:{x:0,y:0},
        setProperty:(k,v)=>props[k]=v,getProperty:k=>props[k],
        getHeadLocation(){return {...this.location,y:this.location.y+2}},
        getComponent:k=>k==="minecraft:health"?{currentValue:480,effectiveMax:480}:undefined,
        applyDamage(){},getVelocity:()=>({x:0,y:0,z:0}),getRotation(){return this.rot},setRotation(r){this.rot=r},
        applyImpulse:v=>impulses.push(v),teleport(p){this.location=p},remove(){}};
}
const boss=actor("boss","infected:mutant_skeleton_archer",{x:.5,y:0,z:.5});
const system={currentTick:5000,runInterval(){},runTimeout(){}};
const world={afterEvents:{entityHurt:{subscribe(){}}},getDimension:()=>dim};
const api=Function("world","system","arenaState","EntityDamageCause","getDuelPartner","scoreTarget","handleDuelDeath","applyBossScaling",
    source.replace(/^import .*;/gm,"").replaceAll("export ","")+
    "\nreturn {ticks,start,tickBoss,decide,pickEscape,KITE,clearMuzzle,states,archerLabel,advance,bolts,DEADEYE};"
)(world,system,{damageMultiplier:1},{entityAttack:"entityAttack"},()=>null,()=>0,()=>{},()=>{});
const {KITE}=api;
const floor=(x,y)=>y<0;
const away={x:0,y:0,z:-1};
const fresh=(target)=>({boss,target,unloaded:false,forward:{x:0,y:0,z:1}});
function finish(s) { s.age=s.duration-1; api.tickBoss(s); system.currentTick++; }

const target=actor("target","minecraft:ravager",{x:.5,y:0,z:14.5});
const hits=[],particles=[];
target.applyDamage=n=>hits.push(n);
target.getVelocity=()=>({x:.2,y:0,z:0});
dim.spawnParticle=name=>particles.push(name);
const step=(s,n=1)=>{while(n--){system.currentTick++;api.tickBoss(s)}};
function roll(s,d) {
    const old=Math.random;
    Math.random=()=>.05;
    try { api.decide(s,d); } finally { Math.random=old; }
    assert.equal(s.action,"deadeye_aim");
}
solid=floor;
let s=fresh(target);
api.states.set(boss.id,s);
api.start(s,"walk");
roll(s,14);
assert.equal(api.archerLabel(boss.id),"deadeye execution");
step(s,35);
assert(!s.deadeye.locked);
assert(s.deadeye.aim.x>target.location.x);
step(s);
assert(s.deadeye.locked);
const fixed={...s.deadeye.aim};
target.location.x+=9;
step(s,4);
assert.deepEqual(s.deadeye.aim,fixed);
assert.equal(s.action,"deadeye_fire");
assert.equal(arrows.length,0);
step(s);
assert.equal(arrows.length,1);
const shot=api.bolts.get(arrows[0].id);
assert(Math.abs(Math.hypot(shot.v.x,shot.v.y,shot.v.z)-8)<1e-6);
assert(Math.abs((fixed.x-shot.p.x)*shot.v.z-(fixed.z-shot.p.z)*shot.v.x)<1e-6);
assert(particles.includes("infected:deadeye_track") && particles.includes("infected:deadeye_lock"));
step(s,12);
assert.equal(s.action,"reload_fast");
target.location.x=.5;
step(s,19);
const old=Math.random; Math.random=()=>.05;
try { step(s); } finally { Math.random=old; }
assert.equal(s.action,"deadeye_aim","immediate repeat at full health");
target.location={x:.5,y:0,z:3.5};
step(s);
assert.equal(s.action,"kick");
step(s,api.ticks.kick);
for (let i=0;i<5 && s.action==="kick";i++) step(s); // the kick freezes on impact
assert.equal(s.action,"deadeye_escape");
assert.equal(s.leap.speed,1.2);
target.location.z=15;
step(s,22);
assert.equal(s.action,"deadeye_aim");
assert.equal(s.deadeye.age,28);
step(s,12);
assert.equal(s.action,"deadeye_fire");
step(s);
assert.equal(arrows.length,2);
solid=(x,y,z)=>floor(x,y)||((Math.abs(x)>=2||Math.abs(z)>=2)&&y<5);
target.location.z=1.5;
s=fresh(target); s.raged=true;
api.start(s,"walk");
roll(s,1);
step(s);
assert.equal(s.action,"deadeye_point");
step(s,6);
assert.equal(arrows.length,2);
const beforeRecoil=impulses.length;
step(s);
assert.equal(arrows.length,3);
assert(impulses.length===beforeRecoil,"no recoil into a wall");
const point=api.bolts.get(arrows[2].id);
assert.equal(point.power,82);
system.currentTick++;
dim.getEntitiesFromRay=()=>[{entity:target,distance:.4}];
assert.equal(api.advance(point),false);
assert.equal(hits.at(-1),82);
function wall(count,type) {
    const trace={...shot,p:{x:.5,y:1,z:.5},v:{x:0,y:0,z:8},through:new Set()};
    dim.getBlock=p=>Math.floor(p.z)>=1 && Math.floor(p.z)<=count ? {typeId:type,isSolid:true}:{isAir:true};
    dim.getEntitiesFromRay=()=>[{entity:target,distance:6}];
    hits.length=0;
    assert.equal(api.advance(trace),false);
    return hits.slice();
}
assert.deepEqual(wall(3,"minecraft:stone"),[60]);
assert.deepEqual(wall(4,"minecraft:stone"),[]);
assert.deepEqual(wall(1,"minecraft:obsidian"),[]);
assert.deepEqual(wall(1,"minecraft:bedrock"),[]);
api.start(s,"walk");s.unloaded=false;
roll(s,1);
boss.setProperty("infected:dying",true);
step(s);
assert.equal(s.action,"death");
assert(!s.deadeye);
console.log("PASS: Deadeye random repeat, tracking, lock, release, kick-escape, point blank, damage, cover and cancellation");
