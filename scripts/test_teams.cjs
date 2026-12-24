// Team battles, gauntlets and tournaments with the whole pack loaded: friendly fire, targeting tags, scores and cleanup.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const down=e=>e.props["infected:dying"] && !e.props["infected:feigning"]; // a Zombie plays dead once
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const arena=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"arena_harness.cjs")).find(f=>fs.existsSync(f)));
const tags=e=>[...e.tags].filter(t=>t.startsWith("im_")).join();
const setup=(seed,list)=>{
    const sim=arena(dir,{seed}), all=list.map(([name,side],i)=>{ const e=sim.boss(name,{x:.5+(i%2?6:-6),y:0,z:.5+(side==="red"?-8:8)*(1+(i>>1)*.5)},side==="red"?0:180); e.wanted=side; return e; });
    sim.steps(130);
    sim.combat=sim.module("battle_sense.js").combat;
    // Every blow any boss lands on somebody goes through here.
    sim.friendly=[]; sim.early=[];
    sim.hit=(e,amount,o)=>{
        const a=o.damagingEntity; if (!a || a===e) return;
        const x=sim.combat.teams.get(a.id), y=sim.combat.teams.get(e.id);
        if (x && y && sim.combat.match.running && x.side===y.side) sim.friendly.push([a.typeId,e.typeId,amount]);
        if ((x || y) && (!sim.combat.match.running || x?.bench || y?.bench)) sim.early.push([a.typeId,e.typeId,amount]);
    };
    return {sim,all};
};
const enlist=(sim,all)=>{ for (const e of all) sim.team(e,e.wanted); };
const until=(sim,test,max=12000)=>{ for (let i=0;i<max;i++) { if (test()) return; sim.tick(); } assert.fail("timed out: "+test); };

{ // 2v2 with a Zombie and a Skeleton on each side: same species on opposite sides, TNT, spikes and shockwaves among friends.
    const {sim,all}=setup(3,[["zombie","red"],["skeleton_archer","red"],["zombie","blue"],["skeleton_archer","blue"]]);
    sim.steps(5); enlist(sim,all);
    for (const e of all) { assert.equal(tags(e),"im_bench"); assert(!e.props["infected:mirror"]); }
    const calm=all.map(e=>e.health.currentValue); sim.early.length=0;
    sim.steps(200);
    assert.equal(sim.early.length,0,"nobody fights before the start "+JSON.stringify(sim.early.slice(0,3)));
    assert(all.every(e=>!e.prey),"the Zombie's own targeting stands down too");
    assert(all.every((e,i)=>e.health.currentValue===calm[i]));
    sim.script("infected:team","start");
    assert.deepEqual(all.map(tags),["im_red","im_red","im_blue","im_blue"]);
    sim.steps(400);
    assert(sim.damage.some(d=>d.target.wanted!==d.options?.damagingEntity?.wanted),"they fight");
    assert(all.every(e=>!e.prey || e.prey.wanted!==e.wanted));
    sim.spawn("minecraft:cow",{x:.5,y:0,z:.5},{hp:10,still:true}); // a bystander is nobody's enemy
    until(sim,()=>!sim.combat.match.running);
    const cow=sim.entities.find(e=>e.typeId==="minecraft:cow"); assert(cow?.health.currentValue===10,"bystanders are left alone");
    assert.equal(sim.friendly.length,0,"friendly fire "+JSON.stringify(sim.friendly.slice(0,4)));
    const report=sim.messages.findLast(m=>/wins!|Draw/.test(m));
    const side=/^(\w+) wins!/.exec(report)?.[1], losers=all.filter(e=>e.wanted!==side);
    assert(side && losers.every(e=>!e.valid || down(e)),report);
    assert.equal([...report.matchAll(/(\d+) KO/g)].reduce((n,m)=>n+ +m[1],0),all.filter(e=>!e.valid || down(e)).length,report);
    assert.match(report,/\d+ dealt \/ \d+ taken/); assert.match(report,/clashes/);
    // Winners stand down together instead of turning on each other.
    const left=all.filter(e=>e.valid && !down(e)); sim.early.length=0; sim.steps(120);
    assert(left.length && left.every(e=>tags(e)==="im_bench" && !e.props["infected:mirror"])); assert.equal(sim.early.length,0);
    sim.script("infected:team","clear");
    assert(left.every(e=>tags(e)==="")); assert.equal(sim.combat.teams.size,0);
}
{ // Three heavy bosses on one side of a free-for-all: their area attacks spare each other.
    const {sim,all}=setup(5,[["iron_golem","red"],["enderman","red"],["zombie","blue"],["zombie","blue"]]);
    enlist(sim,all); sim.script("infected:team","start"); sim.steps(1500);
    assert.equal(sim.friendly.length,0,"friendly fire "+JSON.stringify(sim.friendly.slice(0,4)));
    assert(!sim.entities.some(e=>e.valid && e.typeId==="infected:ender_minion"),"no helpers from outside the roster");
}
{ // Gauntlet: one fighter per side, the next one steps in when it falls.
    const {sim,all}=setup(7,[["iron_golem","red"],["skeleton_archer","blue"],["enderman","red"],["skeleton_archer","blue"]]);
    enlist(sim,all); sim.script("infected:team","gauntlet");
    assert.deepEqual(all.map(tags),["im_red","im_blue","im_bench","im_bench"]);
    const [first,challenger,reserve,second]=all; first.health.currentValue=1800; sim.early.length=0;
    until(sim,()=>down(challenger) || down(first)); sim.steps(20);
    assert.equal(sim.early.length,0,"the bench stays out of it");
    if (down(challenger)) assert.equal(tags(second),"im_blue"); else assert.equal(tags(reserve),"im_red");
    until(sim,()=>!sim.combat.match.running); assert.equal(sim.friendly.length,0);
    assert(sim.messages.some(m=>/enters$/.test(m)));
}
{ // Tournament: random bracket, one bout at a time, one champion, everybody fresh for the next bout.
    const {sim,all}=setup(11,[["skeleton_archer","red"],["skeleton_archer","red"],["iron_golem","red"],["zombie","red"]]);
    enlist(sim,all); sim.script("infected:team","tournament"); let bouts=new Set();
    until(sim,()=>{
        const live=all.filter(e=>e.valid && /im_(red|blue)/.test(tags(e)) && !down(e)); assert(live.length<=2);
        if (live.length===2) { const key=live.map(e=>e.id).join(); if (!bouts.has(key)) { bouts.add(key); for (const e of live) assert(e.health.currentValue>=e.health.effectiveMax*.9,"fresh "+e.id+" "+e.health.currentValue); } }
        return !sim.combat.match.running;
    },40000);
    assert.equal(bouts.size,3); assert.match(sim.messages.findLast(m=>/tournament|Draw/.test(m)),/wins the tournament!/);
    assert.equal(all.filter(e=>e.valid && !down(e)).length,1);
}
{ // Vanilla mobs need a poke before they fight; the poke is no score. An unloaded fighter stops the match.
    const sim=arena(dir,{seed:1}), combat=sim.module("battle_sense.js").combat;
    const a=sim.spawn("minecraft:iron_golem",{x:0,y:0,z:0},{hp:100,still:true}), b=sim.spawn("minecraft:ravager",{x:6,y:0,z:0},{hp:100,still:true}), foreign=sim.spawn("other:titan",{x:3,y:0,z:4},{hp:900,still:true});
    let pokes=[]; sim.hit=(e,n,o)=>pokes.push([e.id,n,o.damagingEntity.id]);
    sim.script("infected:team","start"); assert(!combat.match.running,"a match needs two sides");
    for (const [e,side] of [[a,"red"],[b,"blue"],[foreign,"blue"]]) sim.team(e,side);
    sim.script("infected:team","start"); assert(combat.match.running); sim.steps(200);
    assert(pokes.length>=4 && pokes.every(([id,n])=>n===1 && id!==foreign.id),"foreign bosses are never touched");
    assert(pokes.some(p=>p[0]===a.id) && pokes.some(p=>p[0]===b.id)); assert([...combat.teams.values()].every(r=>r.damage===0 && r.hits===0));
    assert.equal(a.health.currentValue,100);
    b.dimension={id:"nether"}; sim.steps(20); assert(!combat.match.running); assert.match(sim.messages.at(-1),/stopped/);
}
{ // The wand picks fighters without hurting them; any other weapon still does.
    const sim=arena(dir,{seed:1}); let item="infected:duel_wand";
    const player={id:"p",typeId:"minecraft:player",families:["player"],tags:new Set(),props:{},location:{x:0,y:0,z:3},dimension:sim.dim,isValid:()=>true,sendMessage(){},getComponent:n=>n==="minecraft:equippable"?{getEquipment:()=>({typeId:item})}:undefined};
    for (const e of [sim.spawn("minecraft:zombie",{x:0,y:0,z:0},{hp:20,still:true}),sim.spawn("other:colossus",{x:4,y:0,z:0},{hp:300,still:true}),sim.boss("iron_golem",{x:12,y:0,z:0})]) {
        if (e.typeId==="infected:mutant_iron_golem") {
            e.applyDamage(10,{damagingEntity:player,cause:"entityAttack"});
            assert.equal(e.health.currentValue,e.health.effectiveMax,"protected during assembly");
            sim.steps(90);
        }
        const hp=e.health.currentValue=e.health.effectiveMax-5, hit=()=>{ e.applyDamage(1.5,{damagingEntity:player,cause:"entityAttack"}); sim.steps(1); };
        item="infected:duel_wand"; hit(); assert.equal(e.health.currentValue,hp,e.typeId); sim.steps(12);
        item="minecraft:iron_sword"; hit(); assert(e.health.currentValue<hp);
    }
}
{ // Wand brush: choose a side, hit mobs, and players can never be enlisted.
    const sim=arena(dir,{seed:1}), {handleDuelWandHit}=sim.module("battle_tools.js"), combat=sim.module("battle_sense.js").combat, said=[];
    const player={id:"p",typeId:"minecraft:player",isValid:()=>true,sendMessage:m=>said.push(m),getComponent(){}}, a=sim.spawn("minecraft:zombie",{x:0,y:0,z:0},{still:true}), b=sim.spawn("minecraft:husk",{x:3,y:0,z:0},{still:true});
    sim.script("infected:team","gold",player); assert(handleDuelWandHit(player,a)); assert.equal(combat.teams.get(a.id).side,"gold"); assert(!handleDuelWandHit(player,player));
    sim.script("infected:team","remove",player); handleDuelWandHit(player,a); assert.equal(combat.teams.size,0); assert.equal(tags(a),"");
    sim.script("infected:team","duel",player); handleDuelWandHit(player,a); handleDuelWandHit(player,b); assert.equal(combat.pairs.get(a.id),b.id);
    sim.script("infected:team","nonsense",player); assert.match(said.at(-1),/gauntlet, tournament/);
}
console.log("PASS: team battles without friendly fire, staging, gauntlet, tournament, vanilla mobs, foreign bosses, scores and cleanup");
