const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const harness=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"golem_harness.cjs")).find(f=>fs.existsSync(f)));
const read=name=>fs.readFileSync(path.join(dir,name+".js"),"utf8");
const load=Function("world","system","GameMode","EntityDamageCause",
    ["battle_sense","runtime","fight_flow","battle_tools"].map(read).join("\n").replace(/^import .*;/gm,"").replaceAll("export ","")+
    "\nreturn {cheers,combat,handleDuelWandHit,handleDuelDeath,scoreHit,maintainActiveDuels};");
const sim=harness(dir), messages=[], victories=[];
const api=load({sendMessage:m=>messages.push(m)},sim.system,{}, {entityAttack:"entityAttack"});
const {combat}=api;
const referee={id:"ref",sendMessage(){}};
const mob=(type,x,hp=500)=>sim.spawn(type,{x,y:0,z:0},{hp,still:true});
const fight=(a,b)=>{assert(api.handleDuelWandHit(referee,a));assert(api.handleDuelWandHit(referee,b));};
for(const kind of ["zombie","iron_golem","skeleton_archer","enderman"]){
    const id="infected:mutant_"+kind;
    const a=mob(id,0), b=mob(id,4), bystander=mob(id,1);
    a.playAnimation=()=>assert.fail("a victory is never layered over the current pose");
    api.cheers.set(id,winner=>victories.push(winner)); // each boss module registers its own pose here
    assert(!combat.mirror(a,b));
    fight(a,b);
    assert(a.props["infected:mirror"] && b.props["infected:mirror"]);
    assert(combat.mirror(a,b) && !combat.allowed(a,bystander));
    assert.equal(combat.strike(a,bystander,30,{}),false);
    const hurt=(from,to)=>api.scoreHit({hurtEntity:to,damage:12,damageSource:{damagingEntity:from,cause:"entityAttack"}},{});
    combat.reaction(a,"dodge");sim.steps(12);
    b.health.currentValue=20;
    assert(combat.finishable(a,b));
    hurt(b,a); hurt(a,b); hurt(a,b);
    assert.deepEqual(combat.result(a),{dodges:1,counters:1,finishing:true});
    api.handleDuelDeath(b);
    assert(!combat.mirror(a,b) && !a.props["infected:mirror"]);
    assert.match(messages.at(-1),/1 clashes.*\n.*24 damage, 2 hits, peak 12/);
    sim.steps(13);
    if (kind==="zombie") assert.equal(a.props["infected:rage_move"],6); // through its controller, never layered over the idle pose
    else assert(victories.at(-1)===a);
}
const a=mob("infected:mutant_zombie",1),e=mob("foreign:wyvern",8,180);
e.isOnGround=false;e.location.y=9;
fight(a,e);assert(combat.observe(a,e).flying);
a.vel.y=2;
for(let i=0;i<3;i++) combat.contact(e,a,10,{cause:"projectile"});
assert(a.vel.y<.5 && combat.protectedNow(a));
const health=e.health.currentValue;
e.applyDamage=()=>false;
for(let i=0;i<2;i++){
    combat.strike(a,e,25,{});
    combat.push(e,1,0,.4);
    sim.steps(13);
}
assert.equal(e.health.currentValue,health);
assert(combat.observe(a,e).armor && combat.mass(e)===0);
sim.steps(12);assert(combat.interrupt(a));assert(!combat.interrupt(a));
e.dimension={id:"nether"};
api.maintainActiveDuels(sim.system.currentTick);
assert(!combat.pairs.has(a.id) && !combat.observe(a,e).armor && combat.mass(e)>0);
const giant=mob("unknown:titan",4,3000);
assert.equal(combat.mass(giant),0);
const g=harness(dir,{names:"states,wear,damagedParts,start,combat,acquire"});
const bot=g.golem(),other=g.golem({x:.5,y:0,z:6}),s=g.ready(bot,other);
g.api.combat.pairs.set(bot.id,other.id);
assert.equal(g.api.acquire(s),other);
for (const action of ["cannon_charge_start","saw_rev","run","overload_charge","idle","idle"]) {
    s.action=action;
    g.api.wear(s,230,{damagingEntity:other});
}
assert.equal(bot.props["infected:broken"],63);
assert.equal(g.api.damagedParts(bot.id).length,6);
bot.props["infected:reset"]=true;g.tick();
assert.equal(bot.props["infected:broken"],0);
const end=harness(dir,{files:["enderman_clips.js","rival_tells.js","foe_sense.js","enderman.js"],names:"states,warp"});
const boss=end.spawn("infected:mutant_enderman",{x:0,y:0,z:0},{hp:1600,tall:5.2});
const enemy=end.spawn("foreign:knight",{x:10,y:0,z:0},{hp:300});
const state=end.ready(boss,enemy,1);
for(const x of [6,0]) {state.flee={x,y:0,z:0};end.api.warp(state,"teleport_behind",enemy);}
assert.equal(end.entities.filter(v=>v.typeId==="infected:ender_echo").length,1);
console.log("PASS: four mirror duels, clash cooldown, victories, stats, foreign resistance, combat reset, Golem breakage and Enderman echo");
