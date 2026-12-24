// The whole behavior pack in one simulated arena: every module loaded once from main.js, so bosses, wand, teams and
// scores share state as they do in the game. Entity events, timers, sensors and targeting filters come from the entity
// files. The Zombie's walking and its delayed_attack swing are a stand-in for the engine's own AI.
const fs=require("node:fs"), path=require("node:path");
const create=require("./golem_harness.cjs");
const RIGS={mutant_zombie:[3.9,1.05],mutant_skeleton_archer:[3.5,.68],mutant_iron_golem:[4.9,1.2],mutant_enderman:[5.2,.95]};
module.exports=function arena(dir,{seed=1,inspect={}}={}) {
    const sim=create(dir,{seed,scripts:[],arena:true}), {world,system,dim}=sim, events={}, defs=new Map();
    const each=(name,ev)=>{ for (const f of events[name] ?? []) f(ev); };
    const listen=name=>({subscribe:f=>(events[name]??=[]).push(f)});
    const {entityHurt,entityDie}=world.afterEvents, store=new Map();
    world.afterEvents=new Proxy({entityHurt,entityDie},{get:(o,k)=>o[k] ??= listen(k)});
    world.beforeEvents=new Proxy({},{get:(_,k)=>listen("before:"+k)});
    Object.assign(world,{gameRules:{mobGriefing:false},getAllPlayers:()=>[],getAbsoluteTime:()=>system.currentTick,sendMessage:m=>sim.messages.push(m),
        getDynamicProperty:k=>store.get(k),setDynamicProperty:(k,v)=>store.set(k,v),getEntity:id=>sim.entities.find(e=>e.id===id && e.valid)});
    sim.messages=[]; sim.sensors=true;
    dim.heightRange={min:-64,max:320};
    system.run=f=>system.runTimeout(f,1); system.clearRun=()=>{};
    const each10=system.runInterval; system.runInterval=(f,n=1)=>each10(()=>{ if (system.currentTick%n===0) f(); });
    const tagged=dim.getEntities; dim.getEntities=(q={})=>tagged(q).filter(e=>(q.tags ?? []).every(t=>e.tags.has(t)));

    const def=type=>{
        if (!defs.has(type)) {
            const f=type.startsWith("infected:") && path.join(dir,"../entities",type.slice(9)+".json");
            defs.set(type,f && fs.existsSync(f)?JSON.parse(fs.readFileSync(f,"utf8"))["minecraft:entity"]:null);
        }
        return defs.get(type);
    };
    const part=(e,name)=>{ let c=e.def?.components[name]; for (const g of e.groups) c=e.def.component_groups[g]?.[name] ?? c; return c; };
    // Entity filters, as far as this pack uses them.
    const pass=(f,self,other,fatal)=>{
        if (!f) return true;
        if (f.all_of) return f.all_of.every(v=>pass(v,self,other,fatal));
        if (f.any_of) return f.any_of.some(v=>pass(v,self,other,fatal));
        const e=f.subject==="other"?other:self, op=f.operator ?? "==", want=f.value ?? true;
        const is={has_tag:()=>!!e?.tags.has(want),is_family:()=>!!e?.families.includes(want),bool_property:()=>!!e.props[f.domain]===want,has_target:()=>!!e.prey===want,
            int_property:()=>e.props[f.domain]===want,target_distance:()=>!!e.prey && Math.hypot(...["x","y","z"].map(k=>e.location[k]-e.prey.location[k]))<=want,
            has_damage:()=>want==="fatal" && !!fatal,actor_health:()=>e.health.currentValue<=want}[f.test];
        if (!is) throw new Error("unknown filter "+f.test);
        return op==="!=" || op==="not"?!is():is();
    };
    const apply=(e,ev)=>{
        if (!ev || !pass(ev.filters,e)) return;
        for (const g of ev.remove?.component_groups ?? []) { e.groups.delete(g); e.timers.delete(g); }
        for (const g of ev.add?.component_groups ?? []) {
            const timer=e.def.component_groups[g]?.["minecraft:timer"];
            e.groups.delete(g); e.groups.add(g);
            if (timer) e.timers.set(g,{at:system.currentTick+Math.round(timer.time*20),event:timer.time_down_event.event});
            if (e.def.component_groups[g]?.["minecraft:instant_despawn"]) e.remove();
        }
        for (const [k,v] of Object.entries(ev.set_property ?? {})) e.props[k]=v;
        for (const s of ev.sequence ?? []) apply(e,s);
        if (ev.randomize) { let n=sim.random()*ev.randomize.reduce((a,r)=>a+r.weight,0); apply(e,ev.randomize.find(r=>(n-=r.weight)<0)); }
        if (ev.trigger) fire(e,ev.trigger);
    };
    const fire=(e,id)=>{
        if (!e.valid) return;
        const ev=e.def?.events?.[id];
        if (e.def && !ev && id!=="minecraft:entity_spawned") throw new Error(e.typeId+" has no event "+id);
        apply(e,ev);
        each("dataDrivenEntityTrigger",{entity:e,eventId:id});
    };
    const spawn=sim.spawn;
    sim.spawn=(type,at,opts={})=>{
        const d=def(type), name=type.slice(9), rig=RIGS[name];
        const e=spawn(type,at,rig?{hp:d.components["minecraft:health"].max,tall:rig[0],radius:rig[1],families:d.components["minecraft:type_family"].family,...opts}:opts);
        Object.assign(e,{def:d,groups:new Set(),timers:new Map(),tags:new Set(),buffs:{},prey:null});
        for (const [k,v] of Object.entries(d?.description.properties ?? {})) e.props[k]=v.default;
        e.addTag=t=>{ e.tags.add(t); return true; }; e.removeTag=t=>e.tags.delete(t); e.hasTag=t=>e.tags.has(t); e.getTags=()=>[...e.tags];
        e.triggerEvent=id=>fire(e,id); e.getDynamicProperty=k=>e.saved?.[k]; e.setDynamicProperty=(k,v)=>(e.saved??={})[k]=v;
        e.playAnimation=c=>(e.clips??=[]).push(c); e.runCommand=c=>{ if (/(^|\s)-?\.\d/.test(c)) throw new Error("CommandError: bare decimal in "+c); }; // the game rejects ".2"
        e.getViewDirection=()=>{ const r=e.rot.y*Math.PI/180; return {x:-Math.sin(r),y:0,z:Math.cos(r)}; };
        const buff=e.addEffect; e.addEffect=(id,n,o)=>{ e.buffs[id]={until:system.currentTick+n,level:(o?.amplifier ?? 0)+1}; buff.call(e,id,n,o); };
        const gone=e.remove; e.remove=()=>{ if (!e.valid) return; gone.call(e); each("entityRemove",{removedEntityId:e.id,typeId:type}); };
        if (d?.components["minecraft:projectile"]) {
            const hit=d.components["minecraft:projectile"].on_hit?.impact_damage?.damage ?? 0;
            e.projectile={owner:null,shoot(v){ e.shot={v:{...v},hit,gravity:d.components["minecraft:projectile"].gravity}; }};
        }
        // The first matching trigger of the damage sensor decides.
        const wound=e.applyDamage;
        e.applyDamage=(amount,o={})=>{
            if (!e.valid) return false;
            if (o.cause==="projectile") throw new Error("Bedrock rejects an explicit projectile cause");
            const cause=o.damagingProjectile?"projectile":{entityAttack:"entity_attack",entityExplosion:"entity_explosion"}[o.cause] ?? o.cause;
            const rule=part(e,"minecraft:damage_sensor")?.triggers.find(t=>(!t.cause || t.cause==="all" || t.cause===cause) && !t.on_damage?.filters?.test?.startsWith("has_damage") && pass(t.on_damage?.filters,e,o.damagingEntity));
            if (rule && (rule.deals_damage==="no" || rule.deals_damage===false)) return false;
            sim.hit?.(e,amount,o);
            return wound.call(e,amount*(rule?.damage_multiplier ?? 1),o);
        };
        each("entitySpawn",{entity:e});
        if (d?.events?.["minecraft:entity_spawned"]) fire(e,"minecraft:entity_spawned");
        return e;
    };
    sim.fatal=(e,o)=>{
        const killer=o?.damagingEntity;
        if (e.props["infected:undying"]) return fire(e,"infected:play_dead"); // the first two triggers of its damage sensor
        if (e.def?.events?.["infected:start_dying"]) return fire(e,"infected:start_dying");
        sim.die(e,{damagingEntity:killer});
        e.remove();
    };
    // Engine side of one tick for anything that is not scripted.
    const step=e=>{
        for (const [g,t] of [...e.timers]) if (system.currentTick>=t.at) { e.timers.delete(g); fire(e,t.event); }
        if (e.shot) {
            const p=e.location, v=e.shot.v, n=Math.hypot(v.x,v.y,v.z), u={x:v.x/n,y:v.y/n,z:v.z/n}, wall=dim.getBlockFromRay(p,u,{maxDistance:n});
            const owner=e.projectile.owner, target=dim.getEntitiesFromRay(p,u,{maxDistance:n}).map(h=>h.entity).find(o=>o!==e && o!==owner && !o.families.includes("inanimate"));
            if (target) {
                if (e.shot.hit) target.applyDamage(e.shot.hit,{damagingEntity:owner,damagingProjectile:e});
                e.shot=null;
                each("projectileHitEntity",{projectile:e,dimension:dim,location:{...target.location},getEntityHit:()=>({entity:target})});
            } else if (wall) { e.shot=null; each("projectileHitBlock",{projectile:e,dimension:dim,location:{...p},hitVector:v,getBlockHit:()=>({face:wall.face})}); }
            else { e.location={x:p.x+v.x,y:p.y+v.y,z:p.z+v.z}; v.y-=e.shot.gravity; if (e.location.y<-20) e.remove(); }
            return;
        }
        const aim=part(e,"minecraft:behavior.nearest_attackable_target");
        if (!aim || e.typeId!=="infected:mutant_zombie") return;
        const now=system.currentTick, ok=o=>o!==e && o.valid && o.health.effectiveMax>0 && !o.props["infected:dying"];
        if (now%10===0 || e.prey && !ok(e.prey)) {
            const list=aim.entity_types.flatMap(t=>dim.getEntities({location:e.location,maxDistance:Math.min(48,t.max_dist ?? 48)}).filter(o=>ok(o) && pass(t.filters,e,o)));
            const gap=o=>Math.hypot(o.location.x-e.location.x,o.location.z-e.location.z);
            e.prey=list.sort((a,b)=>gap(a)-gap(b))[0] ?? null;
            for (const t of part(e,"minecraft:environment_sensor").triggers) if (pass(t.filters,e)) fire(e,t.event);
        }
        const attack=part(e,"minecraft:behavior.delayed_attack"), foe=e.prey, walk=part(e,"minecraft:movement")?.value ?? 0, buff=k=>e.buffs[k]?.until>now?e.buffs[k].level:0;
        if (e.swing) {
            if (now===e.swing.hit && foe && attack && Math.hypot(foe.location.x-e.location.x,foe.location.z-e.location.z)<2.1*attack.reach_multiplier+foe.radius && Math.abs(foe.location.y-e.location.y)<3) {
                const power=part(e,"minecraft:attack").damage*1.3**buff("strength");
                fire(e,attack.on_attack.event);
                foe.applyDamage(power,{damagingEntity:e,cause:"entityAttack"});
            }
            if (now>=e.swing.end || !attack) e.swing=null;
        } else if (foe && walk && attack) {
            const x=foe.location.x-e.location.x, z=foe.location.z-e.location.z, n=Math.hypot(x,z)||1;
            e.rot={x:0,y:-Math.atan2(x,z)*180/Math.PI};
            if (n<3+foe.radius) e.swing={hit:now+12,end:now+32};
            else if (e.isOnGround) { const v=walk*attack.speed_multiplier*.5*(1+.2*buff("speed")); if (Math.hypot(e.vel.x,e.vel.z)<v) { e.vel.x=x/n*v; e.vel.z=z/n*v; } } // a shove or a rush carries on
        }
    };
    sim.system.runInterval=(f,n=1)=>each10(()=>{ if (system.currentTick%n===0) f(); });

    // Modules, each in its own scope, imports resolved by name.
    const math=Object.create(Math,{random:{value:()=>sim.random()}}), loaded=new Map();
    for (const k of Object.getOwnPropertyNames(Math)) if (k!=="random") Object.defineProperty(math,k,{value:Math[k]});
    const server={world,system,GameMode:{creative:"creative",spectator:"spectator"},EntityDamageCause:{entityAttack:"entityAttack",entityExplosion:"entityExplosion",projectile:"projectile",magic:"magic"},EquipmentSlot:{Mainhand:"Mainhand"}};
    const load=file=>{
        if (loaded.has(file)) return loaded.get(file);
        const src=fs.readFileSync(path.join(dir,file),"utf8"), names=[], values=[];
        const body=src.replace(/^import\s*\{([\s\S]*?)\}\s*from\s*"([^"]+)";/gm,(_,list,from)=>{
            const m=from==="@minecraft/server"?server:load(from.slice(2));
            for (const item of list.split(",").map(s=>s.trim()).filter(Boolean)) {
                const [name,as=name]=item.split(/\s+as\s+/);
                if (!(name in m)) throw new Error(`${file}: ${from} has no export ${name}`);
                names.push(as); values.push(m[name]);
            }
            return "";
        });
        const out=[...body.matchAll(/^export (?:const|let|function) (\w+)/gm)].map(m=>m[1]);
        out.push(...(inspect[file] ?? []));
        const api=Function(...names,"Math","console",body.replace(/^export /gm,"")+`\nreturn {${out.map(n=>`get ${n}(){return ${n};}`)}};`)(...values,math,{warn:m=>sim.warnings.push(m),log(){}});
        loaded.set(file,api);
        return api;
    };
    load("main.js");
    sim.module=load;
    const tick=sim.tick;
    sim.tick=after=>tick(()=>{ for (const e of [...sim.entities]) if (e.valid) step(e); if (system.currentTick%200===0) sim.entities=sim.entities.filter(e=>e.valid); after?.(); });
    sim.steps=(n,f)=>{ for (let i=0;i<n;i++) sim.tick(f); };
    // A boss that has finished climbing out of the ground.
    sim.boss=(name,at,yaw=0)=>{ const e=sim.spawn("infected:mutant_"+name,at); e.rot={x:0,y:yaw}; return e; };
    sim.team=(e,side)=>sim.script("infected:team",side,e);
    return sim;
};
