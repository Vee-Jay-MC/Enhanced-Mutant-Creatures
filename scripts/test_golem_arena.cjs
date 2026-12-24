// Arena tools treat the golem as its own boss, not as a zombie.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const src=["battle_sense.js","runtime.js","fight_flow.js","battle_tools.js"].map(f=>fs.readFileSync(path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts",f),"utf8")).join("\n").replace(/^import .*;/gm,"");
const GOLEM="infected:mutant_iron_golem", props={}, events=[], bars=[], effects=[];
const health={effectiveMax:1800,currentValue:1800,setCurrentValue(v){ this.currentValue=v; }};
const golem={id:"g",typeId:GOLEM,location:{x:0,y:0,z:0},dimension:{id:"overworld"},isValid:()=>true,getProperty:k=>props[k],
    triggerEvent(e){ if (/griefing/.test(e)) throw new Error("unknown event"); events.push(e); if (e==="infected:enrage") props["infected:enraged"]=true; if (e==="infected:enter_critical") props["infected:enraged"]=props["infected:critical"]=true; },
    addEffect(id,t,o){ effects.push(o.amplifier); health.effectiveMax=1800+(o.amplifier+1)*4; },removeEffect(){ health.effectiveMax=1800; },getComponent:k=>k==="minecraft:health"?health:undefined};
const player={location:{x:1,y:0,z:1},dimension:{id:"overworld"},isValid:()=>true,onScreenDisplay:{setActionBar:t=>bars.push(t)}};
const world={setDynamicProperty(){},gameRules:{mobGriefing:true},sendMessage(){},getAllPlayers:()=>[player],getDimension:n=>({getEntities:({type})=>n==="overworld" && type===GOLEM?[golem]:[]}),afterEvents:{}};
const tools=Function("world","system","EntityDamageCause","GameMode","EquipmentSlot",src.replace(/^import .*;/gm,"").replaceAll("export ","")+
    "\nreturn {arenaState,handleScriptEvent,updateSpectatorHud};")(world,{currentTick:0,afterEvents:{},runInterval(){},runTimeout(){}},{},{},{});
const zombieOnly={triggerOverdrive(){ throw new Error("zombie overdrive on a golem"); },resetBossState(){ throw new Error("zombie reset on a golem"); }};
const send=(id,message="")=>assert(tools.handleScriptEvent({id:"infected:"+id,message},zombieOnly));
send("scale","1.5 1"); assert.equal(health.currentValue,2700);
// Existing arena health boost caps at 256 levels (+1024 HP).
send("scale","2 1"); assert.equal(health.currentValue,2824); assert.deepEqual(events,[]);
send("scale","0.5 1"); assert.equal(health.effectiveMax,1800); assert.equal(health.currentValue,900);
send("scale","1 1"); assert.equal(health.currentValue,1800);
send("griefing","off"); send("hud","on");
const hud=()=>{ tools.updateSpectatorHud([golem],{golemLabel:()=>"hydraulic grab",getActiveMoveLabel(){ throw new Error("zombie label"); }}); return bars.at(-1); };
assert.match(hud(),/Mutant Iron Golem.*P1.*1800\/1800 HP.*hydraulic grab/);
send("enrage"); assert.match(hud(),/P2 OVERDRIVE/);
send("overdrive"); assert.match(hud(),/P3 CRITICAL/); send("overdrive");
assert.deepEqual(events,["infected:enrage","infected:enter_critical"],"forced once");
send("heal"); assert.equal(events.at(-1),"infected:reset_boss");
// The enderman's last phase is forced the same way and has its own HUD line.
golem.typeId="infected:mutant_enderman"; for (const k of Object.keys(props)) delete props[k]; events.length=0;
const other=()=>{ tools.updateSpectatorHud([golem],{endermanLabel:()=>"void beam"}); return bars.at(-1); };
{ const get=world.getDimension; world.getDimension=n=>({getEntities:({type})=>n==="overworld" && type===golem.typeId?[golem]:[]});
  assert.match(other(),/P1.*void beam/); send("enrage"); assert.match(other(),/P2 ENRAGED/); send("overdrive"); assert.match(other(),/P3 VOID/); send("overdrive"); assert.deepEqual(events,["infected:enrage","infected:enter_critical"]); world.getDimension=get; }
console.log("PASS: Golem arena scaling, forced phases, heal, griefing toggle and HUD");
