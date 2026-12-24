const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/");
const read = f=>fs.readFileSync(path.join(root,f),"utf8");
const json = f=>JSON.parse(read(f));
const source = ["battle_sense","runtime","battle_tools"].map(f=>read("scripts/"+f+".js")).join("\n")
    .replace(/^import .*;/gm,"").replaceAll("export ","");
const load = Function("world","system","GameMode","EquipmentSlot",source+
    "\nreturn {loadedBosses,blockAt,terrainRay,decorativeFx,arenaState,handleScriptEvent,restoreSettings,checkNewBoss,maintainBosses,protectCombat,handleCatalystUse,registerBattleToolEvents,held};");
const events = {}, data = new Map(), jobs = [];
let scans = 0, tick = 0, reads = 0, ceiling = 320;
const system = {get currentTick(){return tick;},run:f=>jobs.push(f),runTimeout:f=>jobs.push(f),runInterval() {},afterEvents:{}};
const dim = {id:"overworld", heightRange:{min:-64,max:320},
    getEntities:()=>[],getBlock({y}){
        assert(y>=-64 && y<320); reads++;
        return {isAir:y>0 && y<ceiling,isLiquid:false};
    },
    getBlockFromRay(p,d,o){
        assert(p.y+d.y*o.maxDistance>=-64 && p.y+d.y*o.maxDistance<320);
        return {block:{location:{y:0}}};
    },spawnParticle(){},playSound(){}};
const world = {afterEvents:{},beforeEvents:{},getDimension:()=>({getEntities(q){if(!q.tags) scans++;return [];}}),
    gameRules:{mobGriefing:true}, getAbsoluteTime:()=>tick,
    getDynamicProperty:k=>data.get(k),setDynamicProperty:(k,v)=>data.set(k,v),
    getAllPlayers:()=>[{isValid:()=>true,dimension:dim,location:{x:0,y:0,z:0}}],sendMessage(){}};
for (const name of ["entityLoad","entitySpawn","entityRemove","entityHurt","playerLeave","gameRuleChange"]) {
    events[name]=[];
    world.afterEvents[name]={subscribe:fn=>events[name].push(fn)};
}
world.beforeEvents.playerInteractWithBlock={subscribe:fn=>events.interact=fn};
const emit=(name,ev)=>events[name].forEach(fn=>fn(ev));
const create=()=>load(world,system,{creative:"creative"},{Mainhand:"mainhand"});
const api=create();
api.registerBattleToolEvents();
jobs.shift()();
assert.equal(scans,12);
for (let i=0;i<80;i++) {
    for (const type of ["mutant_zombie","mutant_iron_golem","mutant_skeleton_archer","mutant_enderman"])
        assert.equal([...api.loadedBosses("infected:"+type)].length,0);
    tick++;
}
assert.equal(scans,12,"no dimension scans between reconciliations");
const type="infected:mutant_skeleton_archer";
function boss(id,x=0) {
    let valid=true;
    const props={"infected:natural":true,"infected:persistent_locked":false};
    return {id, typeId:type,dimension:dim,location:{x,y:1,z:0},isValid:()=>valid,remove:()=>valid=false,
        getProperty:k=>props[k],getDynamicProperty:k=>props[k],setDynamicProperty:(k,v)=>props[k]=v,
        triggerEvent:e=>props["infected:persistent_locked"]=e==="infected:lock_persistence"};
}
const a=boss("a"), b=boss("b",3), c=boss("c",4);
emit("entityLoad",{entity:a});
emit("entitySpawn",{entity:b});
jobs.shift()();
assert.deepEqual([...api.loadedBosses(type)],[a,b]);
emit("entitySpawn",{entity:c});
jobs.shift()();
assert(!c.isValid(),"third natural boss within 96 blocks must be removed");
emit("entityRemove",{removedEntityId:"b"});
assert.deepEqual([...api.loadedBosses(type)],[a]);
api.protectCombat(a);
assert(a.getProperty("infected:persistent_locked"));
tick+=2401;
api.maintainBosses();
assert(!a.getProperty("infected:persistent_locked"));
a.nameTag="Keeper";
api.maintainBosses();
assert(a.getProperty("infected:persistent_locked"));
for(const y of [-65,320,Infinity,NaN]) assert.equal(api.blockAt(dim,{y}),undefined);
assert.equal(reads,0);
for(const y of [-64,319]) {
    assert(api.blockAt(dim,{y}));
    api.terrainRay(dim,{y},{y:y<0?-1:1},{maxDistance:8});
}
const send=(id,message)=>api.handleScriptEvent({id:"infected:"+id,message});
assert.equal(api.arenaState.griefingEnabled,false);
send("griefing","on"); send("effects","performance"); send("hud","on");
const reloaded=create();
reloaded.restoreSettings();
assert.equal(reloaded.arenaState.effects,"performance");
assert.equal(reloaded.arenaState.hudEnabled,true);
assert.equal(reloaded.arenaState.griefingEnabled,true);
world.gameRules.mobGriefing=false;
assert.equal(reloaded.arenaState.griefingEnabled,false);
let emitted=0;
for(let i=0;i<300;i++){
    if(api.decorativeFx("performance",dim,"infected:ender_spark",a.location)) emitted++;
    assert(api.decorativeFx("performance",dim,"infected:golem_mark",a.location));
}
assert.equal(emitted,24);
let item, mode="survival", summoned=[];
dim.spawnEntity=(id,location)=>{
    const entity={...boss("summon"),typeId:id,location,getProperty:()=>false};
    summoned.push(entity);
    return entity;
};
const base={x:0,y:0,z:0};
const player={id:"p",location:{x:5,y:1,z:0},dimension:dim,isValid:()=>true,getGameMode:()=>mode,
    getComponent:()=>({getEquipment:()=>item,setEquipment:(_,v)=>{item=v;return true;}}),sendMessage(){}};
for(const [prefix,target] of [["mutant","zombie"],["marrow","skeleton_archer"],["forged","iron_golem"],["void","enderman"]]){
    const name=prefix+"_catalyst";
    item={typeId:"infected:"+name,amount:2};
    assert.equal(json("items/"+name+".json")["minecraft:item"].description.identifier,item.typeId);
    assert.equal(json("recipes/"+name+".json")["minecraft:recipe_shaped"].result.item,item.typeId);
    tick+=20; ceiling=3;
    assert.equal(api.handleCatalystUse(player,{},base),false);
    assert.equal(item.amount,2);
    ceiling=320;
    const event={player,block:{location:base},itemStack:item,isFirstEvent:true};
    events.interact(event);
    assert(event.cancel);
    jobs.shift()();
    assert.equal(summoned.at(-1).typeId,"infected:mutant_"+target);
    assert.equal(item.amount,1);
    assert.equal(api.handleCatalystUse(player,{},base),false,"no duplicate use");
    jobs.shift()();
}
assert.equal(summoned.length,4);
mode="creative"; tick+=20;
assert(api.handleCatalystUse(player,{},base)); assert.equal(item.amount,1);
const charge=json("entities/mutant_charge.json")["minecraft:entity"];
assert(!charge.components["minecraft:explode"]);
assert.equal(charge.components["minecraft:timer"].time_down_event.event,"infected:expire");
assert(!read("scripts/enderman.js").includes(".setType("));
assert(!read("scripts/archer.js").includes("minecraft:basic_crit_particle"));
console.log("PASS: registry, natural cap, grace, height limits, saved settings, FX budget, four catalysts and inert charges");
