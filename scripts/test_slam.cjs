const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = ["battle_sense.js","runtime.js","slam.js"].map(f=>fs.readFileSync(path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts",f),"utf8")).join("\n").replace(/^import .*;/gm,"");
const jobs = [], sounds = [], particles = [];
const system = {
    currentTick: 0,
    runTimeout(fn, delay) { jobs.push({fn, at: system.currentTick + delay}); },
    run(fn) { this.runTimeout(fn, 1); }
};
function advance(to) {
    while (system.currentTick < to) {
        system.currentTick++;
        for (const job of jobs.filter(j => j.at === system.currentTick)) job.fn();
    }
}
const {updateSlam, interruptSlam, scheduleRoarSlams, isSlamDamage} = Function("system", "GameMode", "EntityDamageCause",
    source.replace(/^import .*;/, "").replaceAll("export ","") +
    "\nreturn {updateSlam, interruptSlam, scheduleRoarSlams, isSlamDamage};")(system, {creative:"creative", spectator:"spectator"}, {entityAttack:"attack"});
function target(id, x, z, y=0, typeId="minecraft:player") {
    return {
        id, typeId, location:{x,y,z}, damage:[], push:[], impulses:[], cleared:0, shake:[],
        getGameMode:()=>id === "creative" ? "creative" : "survival",
        getComponent:(name)=>{
            if (name === "minecraft:type_family") {
                return {hasTypeFamily: family=>{
                    if (typeId === "infected:mutant_zombie") return family === "mutant_zombie" || family === "mob";
                    if (typeId === "minecraft:armor_stand") return family === "inanimate";
                    return family === "mob" || (family === "monster" && typeId === "minecraft:skeleton");
                }};
            }
            return undefined;
        },
        applyDamage(n, opts) { assert.equal(opts.damagingEntity, boss); this.damage.push(n); return id !== "blocked"; },
        applyKnockback(...args) { this.push.push(args); },
        clearVelocity() { this.cleared++; },
        applyImpulse(vec) { this.impulses.push({tick: system.currentTick, ...vec}); },
        runCommand(cmd) { assert.match(cmd,/add @s /); this.shake.push(system.currentTick); }
    };
}
const bossType="infected:mutant_zombie";
const state={"infected:in_melee_range":true,"infected:chasing":true};
const boss=Object.assign(target("boss",0,0,0,bossType), {
    isValid:()=>true, getRotation:()=>({y:180}), getProperty:k=>state[k],
    triggerEvent(name) { state["infected:slamming"]=name==="infected:start_slam"; },
    dimension:{
        getEntities:({maxDistance})=>entities.filter(({location:p})=>Math.hypot(p.x,p.y,p.z)<=maxDistance), getBlock:()=>undefined,
        playSound(name) { sounds.push([system.currentTick,name]); },
        spawnParticle(name,p) { particles.push([system.currentTick, Math.hypot(p.x,p.z), name]); }
    }
});
const north=target("north",0,-2), hostile=target("hostile",2,-2,0,"minecraft:skeleton");
const golem=target("golem",0,-2,0,"minecraft:iron_golem");
const edge=target("edge",0,-12,1.5), blocked=target("blocked",0,-1);
const excluded=[boss,target("other",0,-2,0,bossType),target("east",2,0),target("south",0,2),
    target("west",-2,0),target("far",0,-13),target("outside",0,-12.001),target("high",0,-2,1.51),
    target("low",0,-2,-1.51),target("angle",2.01,-2),target("stand",0,-2,0,"minecraft:armor_stand"),target("creative",0,-2)];
const mid=target("mid",0,-6);
const entities=[mid,north,north,edge,hostile,golem,blocked,...excluded];
for (const tick of [0,180]) {
    advance(tick);
    assert(updateSlam(boss,tick));
    advance(tick+10);
    assert(updateSlam(boss,tick+10));
    advance(tick+15);
    assert(!particles.some(([t])=>t>=tick));
    assert.equal(north.damage.length,tick/180);
    advance(tick+16);
    assert.equal(north.damage.length,tick/180+1);
    assert.equal(golem.damage.length,tick/180+1);
    advance(tick+17);
    assert.deepEqual(north.push.at(-1).slice(0,2),[0,-1]);
    assert(north.push.at(-1)[3]>0);
    assert(golem.impulses.at(-1).z < -0.4 && golem.impulses.at(-1).y > 0.3, "Iron Golem must launch via applyImpulse");
    assert.equal(golem.push.length, 0, "Iron Golem should bypass applyKnockback via applyImpulse");
    advance(tick+36);
    assert(!state["infected:slamming"]);
    assert.deepEqual(sounds.filter(([t])=>t>=tick).map(([t])=>t-tick),[8,16,16,16]);
    for(let i=0;i<=8;i++) {
        const expectedR = 0.55+11.45*i/8;
        assert(particles.some(([t,r,n])=>t===tick+16+i && n==="infected:slam_dirt_debris" && Math.abs(r-expectedR)<1e-6));
        assert(particles.some(([t,r,n])=>t===tick+16+i && n==="infected:slam_dirt_crumble" && Math.abs(r-expectedR)<1e-6));
    }
    assert(!particles.some(([t])=>t>tick+24));
    assert.equal(particles.filter(([t,r,n])=>t===tick+16 && r>3 && n==="infected:slam_dirt_debris").length,6);
    assert.equal(particles.filter(([t,r,n])=>t===tick+16 && r>3 && n==="infected:slam_dirt_impact").length,2);
}
assert.deepEqual(north.damage,[14,14]);
assert.deepEqual(north.shake,[16,196]);
assert.deepEqual(mid.damage,[8,8]);
assert.deepEqual(edge.damage,[8,8]);
assert.deepEqual(hostile.damage,[14,14]);
assert.deepEqual(golem.damage,[14,14]);
assert.equal(golem.cleared,2);
assert.equal(blocked.push.length,0);
for (const e of excluded) assert.equal(e.damage.length+e.push.length+e.impulses.length+e.shake.length,0,e.id);
for (const tick of [360,540]) {
    advance(tick);
    assert(updateSlam(boss,tick));
    advance(tick+15);
    if(tick===360) interruptSlam(boss);
    else state["infected:dying"]=true;
    advance(tick+40);
    assert.equal(north.damage.length,2);
    assert(!particles.some(([t])=>t>=tick));
    assert(!sounds.some(([t])=>t>=tick+16));
}
console.log("PASS: north wedge, height/range/angle limits, exclusions, two swings, timing, wave, hurt and death");

state["infected:dying"]=false;
state["infected:roaring"]=true;
const rear=target("rear",0,6), outer=target("outer",9,0), above=target("above",0,1,2.1);
entities.push(rear,outer,above);
scheduleRoarSlams(boss);
advance(599);
assert.deepEqual(rear.damage,[]);
for (const [tick,count] of [[600,1],[614,1],[631,2]]) {
    advance(tick);
    assert(isSlamDamage(boss,golem,tick));
    assert.equal(particles.filter(([t,,n])=>t===tick && n==="infected:slam_dirt_impact").length,count);
    for (const kind of ["infected:slam_dirt_debris","infected:slam_dirt_crumble"])
        assert(particles.some(([t,,n])=>t===tick && n===kind));
}
assert.deepEqual(rear.damage,[6,6,10]);
assert.deepEqual(outer.damage,[10]);
assert.deepEqual(above.damage,[]);
assert.deepEqual(north.damage,[14,14,6,6,10]);
assert.deepEqual(golem.damage,[14,14,6,6,10]);
for (const e of excluded.filter(e=>["boss","other","stand","creative"].includes(e.id))) assert.deepEqual(e.damage,[]);
scheduleRoarSlams(boss);
state["infected:dying"]=true;
advance(690);
assert.deepEqual(rear.damage,[6,6,10]);
assert(!particles.some(([t])=>t>631));

// Heavy resistant boss knocked back ~12 blocks by Roar final slam (tick +51)
state["infected:dying"]=false;
state["infected:roaring"]=true;
const heavyBoss = Object.assign(target("heavyBoss", 8, 0, 0, "minecraft:warden"), {
    isValid: () => true,
    dimension: { id: "overworld" },
    tryTeleport(dest, opts) {
        if (!opts?.checkForBlocks) return false;
        this.location = { ...dest };
        return true;
    },
});
entities.push(heavyBoss);
scheduleRoarSlams(boss);
advance(690 + 70);
assert(heavyBoss.location.x - 8 >= 11.5, `Roar must launch heavy boss ~12 blocks, moved ${(heavyBoss.location.x - 8).toFixed(2)}`);

console.log("PASS: roar slam timing, single/double fists, 360 damage, 12-block heavy knockback, exclusions and death cancellation");
