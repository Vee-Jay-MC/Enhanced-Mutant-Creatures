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
const sounds=[]; dim.playSound=(name)=>sounds.push(name);
const system={currentTick:5000,runInterval(){}};
let died;
const world={afterEvents:{entityHurt:{subscribe(){}},entityDie:{subscribe:fn=>died=fn}},getDimension:()=>dim};
const api=Function("world","system","arenaState","EntityDamageCause","getDuelPartner","scoreTarget","handleDuelDeath","applyBossScaling",
    source.replace(/^import .*;/gm,"").replaceAll("export ","")+
    "\nreturn {start,tickBoss,decide,laugh,states,VOICE,ticks};"
)(world,system,{damageMultiplier:1},{entityAttack:"entityAttack",entityExplosion:"entityExplosion"},()=>null,()=>0,()=>{},()=>{});
const {VOICE}=api;
solid=(x,y)=>y<0;
const rand=Math.random;

// 1. A laugh plays the cackle and opens the jaw; it closes when the laugh ends.
const s={boss,target:null,unloaded:false,forward:{x:0,y:0,z:1}};
api.states.set(boss.id,s);
assert(api.laugh(s,"cackle",1,true));
assert.equal(sounds.at(-1),"infected.mutant.cackle");
assert.equal(boss.getProperty("infected:voice"),1);
api.start(s,"idle",400);
for (let i=0;i<VOICE.cackle.ticks;i++) { system.currentTick++; api.tickBoss(s); }
assert.equal(boss.getProperty("infected:voice"),0);

// 2. Rate limit: no back-to-back chuckles unless forced.
assert(!api.laugh(s,"chuckle"));
system.currentTick+=VOICE.gap;
assert(api.laugh(s,"chuckle"));
assert.equal(sounds.at(-1),"infected.mutant.chuckle");
assert(!api.laugh(s,"chuckle"));

// 3. A kill earns the cackle, even inside the cooldown; other killers don't.
sounds.length=0;
died({deadEntity:{typeId:"infected:mutant_zombie"},damageSource:{damagingEntity:{isValid:()=>true,typeId:"minecraft:zombie",id:"z"}}});
assert.equal(sounds.length,0);
died({deadEntity:{typeId:"infected:mutant_zombie"},damageSource:{damagingEntity:boss}});
assert.equal(sounds.at(-1),"infected.mutant.cackle");

// 4. Far, loaded and off cooldown: it taunts with a neck crack and cackle.
const rival=actor("rival","infected:mutant_zombie",{x:.5,y:0,z:20.5});
Object.assign(s,{target:rival,unloaded:false,tauntAt:0,stormAt:Infinity,tntAt:Infinity,ringAt:Infinity,harpoonAt:Infinity,up:null});
system.currentTick+=200; sounds.length=0;
Math.random=()=>.01;
api.start(s,"shoot_quick"); s.unloaded=false;
api.decide(s,20);
Math.random=rand;
assert.equal(s.action,"idle_bone_crack");
assert(sounds.includes("infected.mutant.cackle") && sounds.includes("infected.mutant.rattle"));
assert(s.tauntAt>system.currentTick);

// 5. No taunt on cooldown, while unloaded, or when the rival is close.
Math.random=()=>.01;
api.start(s,"shoot_quick"); s.unloaded=false; api.decide(s,20);
assert.notEqual(s.action,"idle_bone_crack");
s.tauntAt=0; api.start(s,"shoot_quick"); s.unloaded=false; api.decide(s,10);
assert.notEqual(s.action,"idle_bone_crack");
s.tauntAt=0; api.start(s,"shoot_quick"); s.unloaded=true; api.decide(s,20);
assert.notEqual(s.action,"idle_bone_crack");
Math.random=rand;

// 6. The taunt can be dodged out of: a rival closing in still triggers the escape leap.
s.unloaded=false; s.closeAt=0; api.start(s,"idle_bone_crack");
rival.location={x:.5,y:0,z:3.5};
api.tickBoss(s);
assert(["leap_backward","run"].includes(s.action),"escapes by leap or sprint");

// 7. No laughing once it is dying.
boss.setProperty("infected:dying",true); system.currentTick+=500;
assert(!api.laugh(s,"cackle",1,true));
console.log("personality: cackle, rate limit, kill gloat, taunt and taunt-dodge PASS");
