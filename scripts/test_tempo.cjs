const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dir = path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const source = ["battle_sense.js","runtime.js","fight_flow.js","rival_tells.js","archer_clips.js","archer.js"].map(file=>fs.readFileSync(path.join(dir,file),"utf8")).join("\n");
let arrows=0, impulses=[];
const dim={
    id:"overworld", getBlock:p=>({isAir:Math.floor(p.y)>=0,isLiquid:false}), getBlockFromRay:()=>undefined, getEntitiesFromRay:()=>[],
    getEntities:q=>q.type?[boss]:[], playSound(){}, spawnParticle(){}, createExplosion(){},
    spawnEntity(typeId,location) { arrows++; return actor("a"+arrows,typeId,location); }
};
function actor(id,typeId,location) {
    const props={};
    return {id,typeId,location,dimension:dim,isValid:()=>true,isOnGround:true,rot:{x:0,y:0},
        setProperty:(k,v)=>props[k]=v,getProperty:k=>props[k],
        getHeadLocation(){return {...this.location,y:this.location.y+2}},
        getComponent:k=>k==="minecraft:health"?{currentValue:480,effectiveMax:480}:undefined,
        applyDamage(){},getVelocity:()=>({x:0,y:0,z:0}),getRotation(){return this.rot},setRotation(r){this.rot=r},
        applyImpulse:v=>impulses.push(v),teleport(p){this.location=p},remove(){},clearVelocity(){},runCommand(){}};
}
const boss=actor("boss","infected:mutant_skeleton_archer",{x:0,y:0,z:0});
const rival=actor("rival","infected:mutant_zombie",{x:0,y:0,z:15});
const system={currentTick:1000,runInterval(){}};
const world={afterEvents:{entityHurt:{subscribe(){}}},getDimension:()=>dim};
const api=Function("world","system","arenaState","EntityDamageCause","getDuelPartner","scoreTarget","handleDuelDeath","applyBossScaling",
    source.replace(/^import .*;/gm,"").replaceAll("export ","")+"\nreturn {ticks,start,tickBoss,KITE};"
)(world,system,{damageMultiplier:1,griefingEnabled:false},{entityAttack:"entityAttack"},()=>null,()=>0,()=>{},()=>{});
const {KITE}=api;
const step=s=>{ api.tickBoss(s); system.currentTick++; };

// Reload flows into the next action with no combat_idle beat.
let s={boss,target:rival,unloaded:true,forward:{x:0,y:0,z:1},hopAt:Infinity};
api.start(s,"reload_fast");
for (let i=0;i<api.ticks.reload_fast;i++) step(s);
assert.notEqual(s.action,"combat_idle");
assert.equal(s.unloaded,false);

// Drifts while aiming (TNT telegraph); reloads are now quick standing or upper-body on the move: strafes at mid range, backs off when close.
impulses=[];
api.start(s,"aim");
step(s);
const strafe=impulses.at(-1);
assert(Math.abs(strafe.x)>0 && Math.abs(strafe.z)<1e-9,"mid range: strafe sideways");
assert(Math.abs(Math.hypot(strafe.x,strafe.z)-KITE.drift)<1e-9);
rival.location={x:0,y:0,z:9};
impulses=[]; s.closeAt=Infinity; s.dodgeAt=Infinity; // the teleport-like jump in distance would read as a rush
api.start(s,"aim");
step(s);
assert(impulses.at(-1).z<0,"close: back off while aiming");
rival.location={x:0,y:0,z:15};

// Enraged: aim fires straight away (no aim_hold).
s.raged=true; s.unloaded=false;
api.start(s,"aim");
for (let i=0;i<api.ticks.aim;i++) step(s);
assert.equal(s.action,"shoot");
s.raged=false;

// No timed sideways hops any more: standing at mid range never leaps on its own.
s={boss,target:rival,unloaded:false,forward:{x:0,y:0,z:1}};
api.start(s,"combat_idle",400);
for (let i=0;i<200;i++) { step(s); assert.notEqual(s.action,"leap_backward","no reposition hops"); }

// Cadence over 30 s at mid range vs the old loop (~4.9 s per attack). Seeded for determinism;
// counts standing attacks plus moving-fire shots fired by the upper layer.
const random=Math.random;
let attacks=0, arrowsTotal=0, moving=0;
for (let seed=1;seed<=5;seed++) {
    let x=seed*7919;
    Math.random=()=>((x=(x*48271)%2147483647)/2147483647);
    s={boss,target:rival,unloaded:false,forward:{x:0,y:0,z:1},stormAt:Infinity,ringAt:Infinity,harpoonAt:Infinity,tntAt:Infinity,hopAt:Infinity};
    api.start(s,"combat_idle",1);
    arrows=0;
    let last, lastUp;
    for (let i=0;i<600;i++) {
        step(s);
        if (s.action!==last && ["deadeye_fire","deadeye_point","shoot_quick","shoot","multi_shot","charged_shot","arrow_rain"].includes(s.action)) attacks++;
        const up=s.up?.clip;
        if (up!==lastUp && (up==="shoot_upper" || up==="rapid_shot_upper")) { attacks++; moving++; }
        last=s.action; lastUp=up;
    }
    arrowsTotal+=arrows;
}
Math.random=random;
const perAttack=600*5/attacks;
assert(moving>0,"fires on the move");
assert(perAttack<65,"ticks per attack: "+perAttack.toFixed(1)+" (old loop ~98)");
const arrows30=arrowsTotal/5;
console.log("PASS: no idle beat after reload, drift while aiming/reloading, raged quick aim, no hops and cadence ("+(600*5/attacks/20).toFixed(2)+" s per attack, "+arrows30+" arrows / 30 s)");
