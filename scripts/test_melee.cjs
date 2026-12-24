const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = ["battle_sense.js","runtime.js","fight_flow.js","berserker.js","infection.js","boss_grapple.js","false_death.js","main.js"].map(f=>fs.readFileSync(path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts",f),"utf8")).join("\n").replaceAll("export ","");
const handlers = {}, jobs = [];
const world = {afterEvents: new Proxy({}, {get: (_, event) => ({subscribe: fn => handlers[event] = fn})})};
const system = {
    currentTick: 0, runInterval() {},
    runTimeout(fn, delay) { jobs.push({fn, at: this.currentTick + delay}); },
    run(fn) { this.runTimeout(fn, 1); }
};
function advance(n) {
    for (let i=0; i<n; i++) {
        system.currentTick++;
        for (const job of jobs.filter(j=>j.at===system.currentTick)) job.fn();
    }
}
let slams=0, released=0;
const mocks = {
    isNudge:()=>false,
    world, system, EntityDamageCause:{entityAttack:"attack"},
    GameMode:{creative:"creative",spectator:"spectator"},
    isSlamDamage:(_,t)=>t.slam, isVortexDamage:()=>false, scheduleRoarSlams:()=>slams++,
    updateSlam:()=>false, interruptSlam:()=>{}, isSlamActive:()=>false, updateVortex:()=>false, cancelVortex:()=>{}, isVortexActive:()=>false,
    updateBarrage:()=>false, cancelBarrage:()=>{}, isBarrageActive:()=>false,
    purgeCheeseEffects:()=>0, findBossTarget:()=>null, chooseMoveOrder:()=>[],
    recordMove:()=>{}, getActiveMoveLabel:()=>"", clearBrainState:()=>{},
    updateSkyDunk:()=>false, cancelSkyDunk:()=>{}, isSkyDunkDamage:()=>false, isSkyDunkActive:()=>false,
    checkOverdrive:()=>false, triggerOverdrive:()=>false, isOverdriveDamage:()=>false,
    triggerDeathImplosion:()=>{}, resetOverdrive:()=>{},
    getCooldownScale:()=>1, getDamageScale:()=>1, getKnockbackScale:()=>1,
    arenaState:{hpMultiplier:1,damageMultiplier:1,griefingEnabled:true,hudEnabled:false},
    getDuelPartner:()=>null, handleDuelDeath:()=>{}, maintainActiveDuels:()=>{},
    applyBossScaling:()=>{}, updateSpectatorHud:()=>{}, registerBattleToolEvents:()=>{},
};
Function(...Object.keys(mocks), source.replace(/^import[\s\S]*?;\s*$/gm, ""))(...Object.values(mocks));
const props={"infected:roaring":true};
const boss={id:"boss",typeId:"infected:mutant_zombie",location:{x:0,y:0,z:0},isValid:()=>true,
    getProperty:k=>props[k],setProperty:(k,v)=>props[k]=v,
    triggerEvent(name) { if(name==="infected:roar_release") released++; }};
const event=eventId=>handlers.dataDrivenEntityTrigger({entity:boss,eventId});
event("infected:start_roar");
assert.equal(slams,1);
advance(62);
assert.equal(released,0);
advance(1);
assert.equal(released,1);
props["infected:roaring"]=false;
for (const variant of [1,2]) {
    for (const mode of ["resistant","blocked","normal","slam","late"]) {
        props["infected:attack_variant"]=variant;
        props["infected:enraged"]=mode==="late";
        let moves=0, impulses=0;
        const target={id:mode,typeId:"minecraft:iron_golem",location:{x:0,y:0,z:2},
            isValid:()=>true,dimension:{id:"overworld"},slam:mode==="slam",
            applyImpulse(v) {
                impulses++;
                if(mode==="normal") this.location={x:0,y:v.y*6,z:2+v.z*6};
            },
            tryTeleport(p,opts) {
                if(!opts.checkForBlocks || mode==="blocked") return false;
                this.location=p;
                moves++;
                return true;
            }};
        if(mode!=="late") event("infected:on_melee_hit");
        handlers.entityHurt({hurtEntity:target,damageSource:{cause:"attack",damagingEntity:boss}});
        advance(20);
        assert.equal(impulses,mode==="slam"?0:1);
        if(mode==="resistant" || mode==="late") {
            const expectedMoves = variant === 1 ? 16 : 10;
            const expectedTravel = variant === 1 ? (mode === "late" ? 12.8 : 11.52) : (mode === "late" ? 5 : 4.2);
            assert.equal(moves, expectedMoves);
            const travel=variant===1?target.location.z-2:target.location.y;
            assert(Math.abs(travel-expectedTravel)<0.05, `variant ${variant} ${mode}: expected ~${expectedTravel}, got ${travel}`);
            // Verify melee variant rotated to the opposite swing for the next attack
            assert.equal(props["infected:attack_variant"], variant === 1 ? 2 : 1);
        } else assert.equal(moves,0);
    }
}
console.log("PASS: roar hook, cleave and uppercut on resistant mobs, normal physics, obstacles and late events");
