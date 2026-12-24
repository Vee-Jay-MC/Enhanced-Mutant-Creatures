const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dir = path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const source = ["battle_sense.js","runtime.js","fight_flow.js","rival_tells.js","archer_clips.js","archer.js"].map(file=>fs.readFileSync(path.join(dir,file),"utf8")).join("\n");

let solid=()=>false, entityHits=()=>[], spawned=[], damage=[], sounds=[], blasts=[];
const dim={
    id:"overworld",
    getBlock:p=>{ const s=solid(Math.floor(p.x),Math.floor(p.y),Math.floor(p.z)); return {isAir:!s,isLiquid:false,typeId:s?"minecraft:stone":"minecraft:air"}; },
    getBlockFromRay(from,d,{maxDistance}) {
        for (let k=0;k<=maxDistance;k+=.05) {
            const p={x:from.x+d.x*k,y:from.y+d.y*k,z:from.z+d.z*k}, b={x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)};
            if (solid(b.x,b.y,b.z)) return {block:{location:b},faceLocation:{x:p.x-b.x,y:p.y-b.y,z:p.z-b.z}};
        }
    },
    getEntitiesFromRay:(from,d,o)=>entityHits(from,d,o), getEntities:q=>q.type?[boss]:[boss,rival].filter(e=>Math.hypot(e.location.x-q.location.x,e.location.y-q.location.y,e.location.z-q.location.z)<=q.maxDistance),
    playSound:name=>sounds.push(name), spawnParticle(){},
    createExplosion:(at,power,opts)=>blasts.push({at,power,opts}),
    spawnEntity(typeId,location) { const e=actor("e"+spawned.length,typeId,{...location}); spawned.push(e); return e; }
};
function actor(id,typeId,location,hp=480) {
    const props={};
    return {id,typeId,location,dimension:dim,valid:true,isValid(){return this.valid},isOnGround:true,rot:{x:0,y:0},vel:{x:0,y:0,z:0},impulses:[],
        setProperty:(k,v)=>props[k]=v,getProperty:k=>props[k],
        getHeadLocation(){return {...this.location,y:this.location.y+2}},
        getComponent:k=>k==="minecraft:health"?{currentValue:hp,effectiveMax:hp}:undefined,
        applyDamage(power,options){damage.push({id,power,options})},addEffect(){},
        getVelocity(){return this.vel},getRotation(){return this.rot},setRotation(r){this.rot=r},
        applyImpulse(v){this.impulses.push(v)},clearVelocity(){},teleport(p){this.location={...p}},remove(){this.valid=false;this.removed=true}};
}
const boss=actor("boss","infected:mutant_skeleton_archer",{x:.5,y:0,z:.5});
const system={currentTick:1000,runInterval(){}};
const world={afterEvents:{entityHurt:{subscribe(){}}},getDimension:()=>dim};
const api=Function("world","system","arenaState","EntityDamageCause","getDuelPartner","scoreTarget","handleDuelDeath","applyBossScaling",
    source.replace(/^import .*;/gm,"").replaceAll("export ","")+
    "\nreturn {ticks,start,tickBoss,decide,hostile,HARPOON_CFG,BOMB,archerLabel,states,updateCharges,flushStormHits};"
)(world,system,{damageMultiplier:1,griefingEnabled:false},{entityAttack:"entityAttack",entityExplosion:"entityExplosion"},()=>null,()=>0,()=>{},()=>{});
const H=api.HARPOON_CFG;
const floor=(x,y)=>y<0;
const near=(a,b,eps=1e-6)=>Math.abs(a-b)<eps;
const step=s=>{ api.tickBoss(s); system.currentTick++; };
const of=type=>spawned.filter(e=>e.typeId===type);
solid=floor;

assert.equal(api.ticks.harpoon_shot,20);
assert.equal(api.ticks.harpoon_reel,10);
assert.equal(api.ticks.harpoon_yank,16);
assert.equal(api.ticks.harpoon_zip,18);
assert(!api.hostile(actor("h","infected:mutant_skeleton_harpoon",{x:0,y:0,z:0}),boss));
assert(!api.hostile(actor("c","infected:mutant_skeleton_chain",{x:0,y:0,z:0}),boss));

// Weighted choice: harpoon is offered in range and heavily favoured against flyers.
const rival=actor("rival","infected:mutant_zombie",{x:.5,y:0,z:14.5},640);
let s={boss,target:rival,unloaded:false,forward:{x:0,y:0,z:1}};
api.states.set(boss.id,s);
const random=Math.random;
const picks=flyer=>{
    rival.isOnGround=!flyer; rival.location.y=flyer?8:0;
    let n=0;
    for (let r=0;r<1;r+=.01) {
        Math.random=()=>r;
        Object.assign(s,{action:"walk",up:null,unloaded:false,stormAt:Infinity,tntAt:Infinity,ringAt:Infinity,harpoonAt:0});
        api.decide(s,14);
        if (s.action==="harpoon_shot") n++;
        s.harpoon=null;
    }
    Math.random=random;
    return n;
};
rival.typeId="infected:mutant_iron_golem";
assert.equal(picks(false),0,"never reel a planted Golem");
rival.typeId="infected:mutant_zombie";
const ground=picks(false), air=picks(true);
assert(ground>=30 && air>ground*1.2,`flyers favour harpoon (${ground} vs ${air})`);
rival.isOnGround=true; rival.location={x:.5,y:0,z:14.5};
Object.assign(s,{action:"walk",up:null,harpoonAt:Infinity,stormAt:Infinity,tntAt:Infinity,ringAt:Infinity});
Math.random=()=>.999; api.decide(s,14); Math.random=random;
assert.notEqual(s.action,"harpoon_shot","cooldown");

// Hook: release at tick 13 from the rail with chain hidden until the eyelet clears it.
s={boss,target:rival,unloaded:false};
api.states.set(boss.id,s);
s.harpoon={mode:"hook"};
api.start(s,"harpoon_shot");
assert.equal(api.archerLabel(boss.id),"harpoon bomb");
for (let t=1;t<H.release;t++) step(s);
assert.equal(spawned.length,0);
step(s);
const [harpoon]=of("infected:mutant_skeleton_harpoon"), [chain]=of("infected:mutant_skeleton_chain");
assert(harpoon && chain,"harpoon and chain spawned once");
// Facing +Z: right is -X. Spawn pivot (4.19,34.41,47.86)/16 and rail (4.19,34.41,39.3)/16.
const spawnAt={x:.5-4.19/16,y:34.41/16,z:.5+47.86/16};
assert(near(harpoon.location.x,spawnAt.x) && near(harpoon.location.y,spawnAt.y) && near(harpoon.location.z,spawnAt.z));
assert(near(chain.location.z,.5+39.3/16));
assert.equal(chain.getProperty("infected:links"),0,"no links while the eyelet is behind the rail");
// It flies; the rival is struck on the third flight tick.
let flights=0;
entityHits=()=>(++flights===3?[{entity:rival,distance:1}]:[]);
let guard=0;
while (s.action==="harpoon_shot" && guard++<40) step(s);
assert.equal(s.action,"harpoon_reel");
assert.deepEqual(damage.map(d=>[d.id,d.power]),[["rival",H.hookPower]]);
assert.equal(damage[0].options.damagingProjectile,harpoon);
entityHits=()=>[];
assert(s.unloaded,"harpoon leaves the crossbow empty");
// Reel: impulses drag the rival toward the Skeleton; the chain spans the gap.
rival.impulses=[];
step(s);
assert(rival.impulses.at(-1).z<0,"pulled in");
const links=chain.getProperty("infected:links");
assert(links>8 && links<=64,"chain drawn rail->eyelet: "+links);
assert(near(harpoon.location.z-rival.location.z,harpoon.location.z-rival.location.z),"harpoon rides the target");
while (s.action==="harpoon_reel" && guard++<200) { rival.location.z-=.8; rival.location.z=Math.max(4,rival.location.z); step(s); }
assert.equal(s.action,"harpoon_yank");
assert(rival.location.z-boss.location.z<=H.reelStop+.01);
// Yank: lift at tick 6, slam at tick 11, line released, then reload.
rival.impulses=[];
const before=damage.length;
for (let t=1;t<=H.slamTick;t++) step(s);
assert(rival.impulses.some(v=>v.y>0) && rival.impulses.at(-1).y<0,"lift then slam down");
assert.equal(damage.length,before+1);
assert.equal(damage.at(-1).power,H.slamPower);
assert(harpoon.removed && chain.removed,"line released at the slam");
// Lit TNT pops out around the pinned rival, then the Skeleton leaps clear.
const bombs=of("infected:mutant_charge");
assert.equal(bombs.length,api.BOMB.charges);
assert(!api.hostile(bombs[0],boss));
assert(sounds.includes("random.fuse"));
const slamAt=system.currentTick-1;
while (s.action==="harpoon_yank") { step(s); api.updateCharges(); } // the slam's hit-stop can hold the yank past the hop
assert.equal(s.action,"leap_backward","jumps away from its own charges");
boss.location={x:.5,y:0,z:-10.5}; // the mock doesn't integrate the leap; place it where it lands
const seen=new Set();
const charge=t=>{ while (system.currentTick<t) { step(s); seen.add(s.action); api.updateCharges(); api.flushStormHits(); } };
charge(slamAt+api.BOMB.hop+1);
for (const e of bombs) assert(Math.abs(Math.hypot(e.location.x-rival.location.x,e.location.z-rival.location.z)-api.BOMB.spread)<.01,"charges land around the rival");
charge(slamAt+api.BOMB.fuse-1);
assert.equal(blasts.length,0,"nothing blows before the fuse");
assert(bombs.every(e=>!e.removed));
charge(slamAt+api.BOMB.fuse+api.BOMB.gap*api.BOMB.charges+12);
assert(bombs.every(e=>e.removed),"inert charges removed on detonation");
assert(api.BOMB.fuse<80);
assert.equal(blasts.length,api.BOMB.charges);
assert(blasts.every(b=>b.power===4 && b.opts.source===boss && b.opts.breaksBlocks===false && b.opts.causesFire===false),
    "real TNT-strength explosions, attributed to the Skeleton, griefing respected");
assert(seen.has("leap_backward") && [...seen].some(a=>!["harpoon_yank","leap_backward","land"].includes(a)),"landed and back in the fight");

boss.location={x:.5,y:0,z:.5};
// Miss: bites a wall, retracts, reloads.
spawned=[]; s.unloaded=false;
solid=(x,y,z)=>floor(x,y)||(z>=8&&y<6);
s.harpoon={mode:"hook"};
api.start(s,"harpoon_shot");
guard=0;
while (s.action==="harpoon_shot" && guard++<60) step(s);
assert.equal(s.action,"reload_fast");
assert(spawned.length===2 && spawned.every(e=>e.removed));
solid=floor;

// Target lost mid-reel: line is dropped immediately.
spawned=[]; s.unloaded=false; rival.location={x:.5,y:0,z:14.5};
s.harpoon={mode:"hook"}; flights=0;
entityHits=()=>(++flights===2?[{entity:rival,distance:1}]:[]);
api.start(s,"harpoon_shot");
guard=0;
while (s.action==="harpoon_shot" && guard++<40) step(s);
assert.equal(s.action,"harpoon_reel");
rival.valid=false;
step(s);
assert.notEqual(s.action,"harpoon_reel");
assert(spawned.every(e=>e.removed));
rival.valid=true; entityHits=()=>[];

// Zip: cornered by a low wall with a far wall behind it -> harpoon it and get pulled out.
spawned=[];
// Low walls behind and to both sides (no leap escape), tall wall far behind.
solid=(x,y,z)=>floor(x,y)||(((z<=-2&&z>=-3)||(Math.abs(x)>=2&&Math.abs(x)<=3&&z<=2))&&y<3)||(z<=-14&&y<24);
rival.location={x:.5,y:0,z:3.5};
s={boss,target:rival,unloaded:false};
api.states.set(boss.id,s);
Object.assign(s,{zipAt:0});
Math.random=()=>.1;
api.start(s,"walk",1);
s.age=0; step(s);
Math.random=random;
assert.equal(s.action,"harpoon_shot");
assert.equal(s.harpoon.mode,"zip");
assert(s.harpoon.anchor.z<-13,"anchors on the far wall");
assert.equal(api.archerLabel(boss.id),"harpoon zip");
step(s);
const want=-Math.atan2(s.harpoon.anchor.x-boss.location.x,s.harpoon.anchor.z-boss.location.z)*180/Math.PI;
assert(Math.abs(((boss.rot.y-want+540)%360)-180)<1,"turns to face the anchor");
guard=0;
while (s.action==="harpoon_shot" && guard++<60) step(s);
assert.equal(s.action,"harpoon_zip");
boss.impulses=[];
for (let t=1;t<H.zipUntil;t++) step(s);
assert(boss.impulses.length>=H.zipUntil-H.zipFrom-1 && boss.impulses.every(v=>v.z<0),"pulled toward the anchor");
const zipHarpoon=of("infected:mutant_skeleton_harpoon")[0];
assert(!zipHarpoon.removed);
step(s);
assert(zipHarpoon.removed,"line released at 0.73 s");
while (s.action==="harpoon_zip") step(s);
assert.equal(s.action,"reload_fast");

// Death mid-harpoon cleans up.
spawned=[]; solid=floor; rival.location={x:.5,y:0,z:14.5};
s.unloaded=false; s.harpoon={mode:"hook"};
api.start(s,"harpoon_shot");
for (let t=0;t<15;t++) step(s);
boss.setProperty("infected:dying",true);
step(s);
assert.equal(s.action,"death");
assert(spawned.length===2 && spawned.every(e=>e.removed));
assert(!sounds.some(x=>/crystal|tinkle|fracture|suction|rift/.test(x)));
console.log("PASS: Harpoon choice/cooldown, rail spawn, hidden-then-drawn chain, hook damage, reel pull, lift/slam, miss, target loss, wall zip and death cleanup");
