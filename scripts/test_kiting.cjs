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
const system={currentTick:5000,runInterval(){}};
const world={afterEvents:{entityHurt:{subscribe(){}}},getDimension:()=>dim};
const api=Function("world","system","arenaState","EntityDamageCause","getDuelPartner","scoreTarget","handleDuelDeath","applyBossScaling",
    source.replace(/^import .*;/gm,"").replaceAll("export ","")+
    "\nreturn {pickRun,ticks,start,tickBoss,decide,pickEscape,KITE,clearMuzzle,states,archerLabel};"
)(world,system,{damageMultiplier:1},{entityAttack:"entityAttack"},()=>null,()=>0,()=>{},()=>{});
const {KITE}=api;
const fleeChance=KITE.fleeChance;
KITE.fleeChance=0; // leap scenarios first; the sprint is tested on its own below
const floor=(x,y)=>y<0;
const away={x:0,y:0,z:-1};
const fresh=(target)=>({boss,target,unloaded:false,forward:{x:0,y:0,z:1}});
function finish(s) { s.age=s.duration-1; api.tickBoss(s); system.currentTick++; }
// Runs the leap's drive window; returns the per-tick impulses (velocity held at 0 by the mock).
function leapDrive(s) {
    assert.equal(s.action,"leap_backward");
    impulses=[];
    for (let i=0;i<KITE.leapUntil;i++) { api.tickBoss(s); system.currentTick++; }
    assert.equal(impulses.length,KITE.leapUntil-KITE.leapFrom);
    return impulses;
}
const leapImpulse=s=>leapDrive(s)[0];

// 1. Open field: straight back.
solid=floor;
let s=fresh(null);
let e=api.pickEscape(s,away);
assert(e.dir.z<-.95 && e.free===KITE.leapReach && e.rise===0);

// 2. Wall right behind: no sideways backflip (leaps stay within 45 degrees of straight back);
// it sprints along the wall instead.
solid=(x,y,z)=>floor(x,y)||(z<=-2&&y<4);
assert.equal(api.pickEscape(s,away),undefined,"no sideways leaps");
const lane=api.pickRun(s,away);
assert(lane && lane.z>-.6,"runs along the wall instead of into it");
// Open field: leaps never veer more than 45 degrees.
solid=floor;
for (let i=0;i<20;i++) assert(api.pickEscape(s,away).dir.z<-.7);

// 3. A one-block ledge to the back-left is preferred: high ground.
solid=(x,y,z)=>floor(x,y)||(x>=2&&z<=-1&&y===0);
e=api.pickEscape(s,away);
assert.equal(e.rise,1);
assert(e.dir.x>0);

// 4. A pit behind is avoided.
solid=(x,y,z)=>(y<0&&z>-2)||(y<0&&x<-1);
e=api.pickEscape(s,away);
assert(e && e.dir.x<0,"lands on ground, not in the pit");

// 5. Boxed in: no escape.
solid=(x,y,z)=>floor(x,y)||(Math.abs(x)>=2||Math.abs(z)>=2)&&y<4;
assert.equal(api.pickEscape(s,away),undefined);

// 6. Zombie Slam wind-up triggers a dodge; cooldown blocks a second one.
solid=floor;
const zombie=actor("zombie","infected:mutant_zombie",{x:.5,y:0,z:8.5});
s=fresh(zombie);
api.start(s,"combat_idle",50);
api.tickBoss(s); system.currentTick++;
zombie.setProperty("infected:slamming",true);
api.tickBoss(s); system.currentTick++;
assert.equal(s.action,"leap_backward");
const drive=leapDrive(s);
assert(drive[0].z<-.99 && drive[0].y>=KITE.leapLift-1e-9,"launch: lift + full speed");
assert(drive.slice(1).every(v=>v.y===0 && v.z<-.99),"driven for the whole airtime");
const covered=drive.reduce((n,v)=>n+Math.hypot(v.x,v.z),0);
assert(covered>=10,"leap covers ~11 blocks, was ~5: "+covered);
finish(s); // the leap clip lands itself: no second crouch when grounded
assert.notEqual(s.action,"land");
zombie.setProperty("infected:slamming",false);
api.start(s,"combat_idle",50);
api.tickBoss(s); system.currentTick++;
zombie.setProperty("infected:roaring",true);
api.tickBoss(s);
assert.equal(s.action,"combat_idle","dodge cooldown");
system.currentTick+=KITE.dodgeCooldown;
zombie.setProperty("infected:roaring",false);
api.tickBoss(s);
// 7. Teleport: sideways sprint, facing where it runs.
zombie.setProperty("infected:teleporting",true);
api.tickBoss(s); system.currentTick++;
assert.equal(s.action,"run");
assert(Math.abs(s.flee.dir.x)>Math.abs(s.flee.dir.z),"teleport dodge goes sideways");
impulses=[]; api.tickBoss(s); system.currentTick++;
assert(Math.abs(impulses.at(-1).x)>Math.abs(impulses.at(-1).z));
assert(Math.abs(((boss.rot.y-(-Math.atan2(s.flee.dir.x,s.flee.dir.z)*180/Math.PI))+540)%360-180)<1e-6,"faces the run");
zombie.setProperty("infected:teleporting",false);

// 8. Any mob rushing in fast triggers a dodge.
const brute=actor("brute","minecraft:ravager",{x:.5,y:0,z:11});
s=fresh(brute);
system.currentTick+=100;
api.start(s,"aim",14);
api.tickBoss(s); system.currentTick++;
brute.location={x:.5,y:0,z:10.4};
api.tickBoss(s);
assert.equal(s.action,"leap_backward");

// 9. Close range always disengages: wall behind -> sprint along it -> wheel round for a quick shot -> reload.
solid=(x,y,z)=>floor(x,y)||(z<=-2&&y<4);
const rival=actor("rival","infected:mutant_zombie",{x:.5,y:0,z:3.5});
s=fresh(rival);
system.currentTick+=100;
api.start(s,"walk",1);
{ const r=Math.random; Math.random=()=>.5; finish(s); Math.random=r; } // no Deadeye roll here
assert.equal(s.action,"run","no melee while there is room to leave");
assert(s.combo && s.flee.dir.z>-.6,"sprint avoids the wall");
rival.location={x:.5,y:0,z:12};
finish(s);
assert.equal(s.action,"shoot_quick","snap shot after the sprint");
const before=arrows.length;
rival.location={x:.5,y:0,z:12};
for (let i=0;i<5;i++) api.tickBoss(s);
assert.equal(arrows.length,before+1,"shoot_quick releases at tick 5");
finish(s);
assert.equal(s.action,"reload_fast");

// 9b. Close range during any interruptible state triggers a leap, even on dodge cooldown,
// with its own short cooldown; a wall mid-leap stops the drive.
solid=floor;
rival.location={x:.5,y:0,z:5};
s=fresh(rival);
s.dodgeAt=Infinity;
api.start(s,"aim",14);
api.tickBoss(s); system.currentTick++;
assert.equal(s.action,"leap_backward");
assert(s.combo,"shoots on landing");
assert.equal(s.closeAt,system.currentTick-1+KITE.closeCooldown);
for (let i=0;i<KITE.leapFrom;i++) { api.tickBoss(s); system.currentTick++; }
solid=(x,y,z)=>floor(x,y)||(z<=-1&&y<4);
impulses=[];
api.tickBoss(s); system.currentTick++;
assert(Math.hypot(impulses[0].x,impulses[0].z)<1e-9,"drive stops at a wall");
solid=floor;
api.start(s,"combat_idle",50);
api.tickBoss(s);
assert.equal(s.action,"combat_idle","close-range cooldown");
system.currentTick+=KITE.closeCooldown;
api.tickBoss(s);
assert.equal(s.action,"leap_backward");

// 10. Backpedalling into a wall turns into a strafe.
solid=(x,y,z)=>floor(x,y)||(z<=-1&&y<4);
rival.location={x:.5,y:0,z:8.5};
s=fresh(rival);
api.start(s,"walk_backward",17);
for (let i=0;i<5;i++) api.tickBoss(s);
assert(s.action.startsWith("strafe_"));
api.start(s,"combat_idle",1);
const regularRoll=Math.random; Math.random=()=>.5;
finish(s);
Math.random=regularRoll;
assert(s.action.startsWith("strafe_"),"never chooses walk_backward into a wall");

// 11. Boxed in after melee: keeps fighting instead of leaping into walls.
solid=(x,y,z)=>floor(x,y)||(Math.abs(x)>=2||Math.abs(z)>=2)&&y<4;
rival.location={x:.5,y:0,z:1.5};
s=fresh(rival);
api.start(s,"kick");
finish(s);
assert.equal(s.action,"crossbow_bash");
console.log("PASS: wall-aware leaps, high ground, pit avoidance, Zombie/rush dodges, cooldown, kick-leap-shot combo and backpedal strafe");

// A short hop must check the 6.6-block landing even when the 11-block landing is safe.
solid=(x,y,z)=>y<0 && (Math.hypot(x,z)<4 || Math.hypot(x,z)>8);
assert(api.pickEscape(s,away));
assert.equal(api.pickEscape(s,away,false,.6),undefined);

// Cover between the chest and the extended crossbow must intercept a shot.
solid=(x,y,z)=>floor(x,y)||z===1;
const muzzle=api.clearMuzzle(boss,{x:.5,y:2.5,z:3.5});
assert(muzzle.z<1 && muzzle.z>=.5);

// Reverse a moving burst before a cliff, preserving the exact release tick.
solid=(x,y,z)=>y<0 && x<2;
rival.location={x:.5,y:0,z:15.5};
s=fresh(rival);
api.states.set(boss.id,s);
api.start(s,"strafe_left",40);
s.up={clip:"rapid_shot_upper",age:2};
const burstCount=arrows.length;
api.tickBoss(s);
assert.equal(s.action,"strafe_right");
assert.equal(api.archerLabel(boss.id),"rapid fire");
assert.equal(arrows.length,burstCount+1);

// Even a lethal slam must finish the escape before the reload.
solid=floor;
s=fresh(rival);
s.bombed=s.unloaded=true;
api.start(s,"harpoon_yank");
rival.isValid=()=>false;
finish(s);
assert.equal(s.action,"leap_backward");
impulses=[];
for (let i=0;i<KITE.leapFrom;i++) api.tickBoss(s);
assert(impulses.at(-1).z<-.9);
finish(s);
assert.equal(s.action,"reload_fast","grounded: straight from the leap to the reload");
// Still airborne when the clip ends: wait for ground contact before landing.
api.start(s,"leap_backward"); boss.isOnGround=false;
finish(s);
assert.equal(s.action,"fall");
boss.isOnGround=true; finish(s); assert.equal(s.action,"land");
// Sprint escape: turns tail, runs flat out (no leap mid-sprint), then wheels round for a snap shot.
KITE.fleeChance=1;
solid=floor;
{
    const chaser=actor("chaser","infected:mutant_zombie",{x:.5,y:0,z:4});
    const r=fresh(chaser);
    system.currentTick+=200;
    api.start(r,"walk",1);
    { const m=Math.random; Math.random=()=>.5; finish(r); Math.random=m; }
    assert.equal(r.action,"run");
    assert(r.flee.dir.z<-.8 && r.combo,"runs straight away");
    impulses=[];
    for (let i=0;i<6;i++) { api.tickBoss(r); system.currentTick++; }
    assert(Math.abs(((boss.rot.y-180)+540)%360-180)<31,"faces away while running");
    assert.equal(r.action,"run","rival on its heels doesn't trigger a leap mid-sprint");
    assert(impulses.every(v=>Math.abs(Math.hypot(v.x,v.z)-KITE.fleeSpeed)<1e-9));
    chaser.location={x:.5,y:0,z:22};
    for (let i=0;i<4 && r.action==="run";i++) { api.tickBoss(r); system.currentTick++; }
    assert.equal(r.action,"shoot_quick","stops once clear and fires");
    assert(r.flee===null);
}
KITE.fleeChance=fleeChance;
console.log("PASS: sprint escape, short leap footing, rail obstruction, cliff reversal during rapid fire and post-kill escape");
