import { system } from "@minecraft/server";
import { cameraShake } from "./runtime.js";

// Per-encounter observations use entity IDs, never a global blacklist of mob types.
export const combat = (() => {
    const kinds = new Map([
        ["infected:mutant_zombie","Crystal Rupture"],
        ["infected:mutant_skeleton_archer","Last Bolt"],
        ["infected:mutant_iron_golem","Foundry Crush"],
        ["infected:mutant_enderman","Void Collapse"],
    ]);
    const pairs=new Map(), records=new Map(), guards=new Map(), forces=new Map();
    const own=e=>kinds.has(e?.typeId);
    const external=e=>!!e?.typeId && !own(e) && !e.typeId.startsWith("minecraft:") && !e.typeId.startsWith("infected:");
    const hp=e=>e?.getComponent?.("minecraft:health");
    const key=(a,b)=>a.id+"|"+b.id;
    const now=()=>system.currentTick;
    const teams=new Map();
    // Arena tactics are for organised fights and unknown rivals.
    const contest=(a,b)=>own(a) && own(b) || external(b) || teams.has(a.id) || pairs.has(a.id);
    const match={running:false,started:0,clashes:0,focus:new Map()};
    function allowed(a,b) {
        if (pairs.has(a?.id)) return pairs.get(a.id)===b?.id;
        const first=teams.get(a?.id), second=teams.get(b?.id);
        if (!first && !second) return true;
        return !!(match.running && first && second && !first.out && !second.out && !first.bench && !second.bench && first.side!==second.side);
    }
    function mirror(a,b) {
        return a && b && a.typeId===b.typeId && (pairs.get(a.id)===b.id || teams.has(a.id) && allowed(a,b));
    }
    // How far apart organised fighters may drift before they lose each other.
    const leash=(b,normal)=>teams.has(b.id) || pairs.has(b.id) ? Math.max(normal,96) : normal;
    function rival(b,range=96) {
        const row=teams.get(b.id);
        if (!row || !match.running || row.out) return null;
        const focus=match.focus.get(row.side), p=b.location;
        let best=null, low=Infinity;
        for (const {entity:e} of teams.values()) {
            if (!allowed(b,e) || !e.isValid() || e.dimension.id!==b.dimension.id || hp(e)?.currentValue<=0 || e.getProperty?.("infected:dying")) continue;
            const q=e.location, gap=Math.hypot(q.x-p.x,q.z-p.z,q.y-p.y);
            if (gap>range) continue;
            const score=gap-(focus?.id===e.id && focus.until>now()?12:0);
            if (score<low) { best=e; low=score; }
        }
        return best;
    }
    // Short trajectory samples also cover script-driven projectiles with no velocity.
    const flights=new Map(), shots=new Map();
    // Bolts, shells and blocks of our own bosses carry no projectile component, so whoever fires one says so.
    const fired=(e,owner)=>{ shots.set(e.id,{owner,at:now()}); return e; };
    const sender=e=>shots.get(e?.id)?.owner;
    function incoming(b,target) {
        if (!target || !contest(b,target)) return null;
        const t=now(), last=flights.get(b.id);
        if (last && t-last.at<3) return last.threat;
        const scan={at:t,points:new Map(),threat:null};
        flights.set(b.id,scan);
        const me=b.location, top=b.getHeadLocation().y;
        let first=10;
        for (const e of b.dimension.getEntities({location:me,maxDistance:20})) {
            if (!e.isValid() || e.id===b.id || e.id===target.id) continue;
            const proj=e.getComponent("minecraft:projectile");
            if (!proj && !shots.has(e.id) && (hp(e) || !external(e))) continue;
            const owner=proj?.owner ?? sender(e);
            if (owner && (owner.id===b.id || !allowed(b,owner))) continue;
            const p=e.location, old=last?.points.get(e.id), dt=t-(last?.at??t);
            scan.points.set(e.id,p);
            let v=e.getVelocity?.();
            if (old && dt>0 && dt<=6) v={x:(p.x-old.x)/dt,y:(p.y-old.y)/dt,z:(p.z-old.z)/dt};
            if (!v) continue;
            const x=me.x-p.x,z=me.z-p.z,sq=v.x*v.x+v.z*v.z;
            if (sq<.12 || sq>144) continue;
            const eta=(x*v.x+z*v.z)/sq, y=p.y+v.y*eta;
            if (eta<=0 || eta>=first || y<me.y-.5 || y>top+.65 || Math.hypot(x-v.x*eta,z-v.z*eta)>1.45) continue;
            first=eta;
            scan.threat={eta,owner,shot:e};
            memory(b,owner??target).range=t;
        }
        return scan.threat;
    }
    // A guard changes only the defender. Foreign projectiles keep their own physics.
    const responses=new Map();
    function brace(b,target,rest=80) {
        if (now()<(responses.get(b.id)??0)) return false;
        const risk=incoming(b,target);
        if (!risk || risk.eta>7) return false;
        responses.set(b.id,now()+rest);
        b.addEffect("resistance",10,{amplifier:2,showParticles:false});
        const bone=b.typeId==="infected:mutant_skeleton_archer";
        b.dimension.spawnParticle(bone?"infected:marrow_burst":"infected:crystal_guard_flare",b.getHeadLocation());
        if (bone) b.dimension.playSound("infected.mutant.rattle",b.location);
        reaction(b,"counter");
        return true;
    }
    function mass(e) {
        if (!e?.isValid?.()) return 0;
        if (!external(e)) return e?.typeId==="infected:mutant_iron_golem"?0:1;
        const max=hp(e)?.effectiveMax ?? 0;
        const height=(e.getHeadLocation?.()?.y ?? e.location.y)-e.location.y;
        if (height>=6 || max>=1200 || (forces.get(e.id)?.until ?? 0)>now()) return 0;
        if (height>=3.2 || max>=240) return .22;
        return height>=2.2 || max>=70 ? .6 : 1;
    }
    // How far a blow throws somebody, 1 = the full distance. Only true colossi hold their ground better.
    function weight(e) {
        if (!external(e)) return 1;
        const max=hp(e)?.effectiveMax ?? 0, height=(e.getHeadLocation?.()?.y ?? e.location.y)-e.location.y;
        return height>=6 || max>=1200 ? .35 : height>=4.8 || max>=500 ? .7 : 1;
    }
    // Knocks a foreign entity back at x,z,y blocks per tick. Bosses of other add-ons are usually fully knockback
    // resistant, so applyKnockback() does nothing to them: an impulse is not affected by that. Many also reset their own
    // velocity, so whatever distance is missing is made up in collision-checked steps.
    const carries=new Map();
    // Hit-stop: on a heavy blow between two bosses both freeze for a few ticks, then the victim flies. Our own bosses
    // also freeze their pose (infected:hitstop pauses every clip) and their script; anything launched waits for it.
    const STOP={heavy:14,big:30,rest:16}, stops=new Map(), stopRest=new Map();
    const stopped=e=>Math.max(0,(stops.get(e?.id)?.until ?? 0)-now());
    // fn again once e moves again. True when it had to wait.
    function hold(e,fn) {
        const wait=stopped(e);
        if (!wait) return false;
        system.runTimeout(()=>{ try { fn(); } catch {} },wait);
        return true;
    }
    const timed=["infected:slamming","infected:vortexing","infected:barraging","infected:teleporting","infected:throwing","infected:roaring"];
    function freeze(e,n) {
        if (!e?.isValid()) return;
        const until=now()+n, old=stops.get(e.id);
        if (old?.until>=until) return;
        const token={until,at:now()};
        stops.set(e.id,token);
        try {
            if (e.typeId!=="minecraft:player") e.clearVelocity();
            // The Zombie's specials run on timers of their own: they never stop.
            if (own(e) && !(e.typeId==="infected:mutant_zombie" && (timed.some(k=>e.getProperty(k)) || e.getProperty("infected:rage_move")))) {
                e.setProperty("infected:hitstop",true);
                system.runTimeout(()=>{ try { const now=stops.get(e.id); if ((now===token || !now) && e.isValid()) e.setProperty("infected:hitstop",false); } catch {} },n); // also after a reset dropped it
            }
            if (!own(e) || e.typeId==="infected:mutant_zombie") e.addEffect("slowness",n,{amplifier:255,showParticles:false});
        } catch {}
    }
    const bossy=e=>own(e) || e?.typeId!=="minecraft:player" && (hp(e)?.effectiveMax ?? 0)>=100;
    const struck=new Map(); // victim id -> {a, at}: who hit it last, for whatever its flight runs into
    function impact(a,b,power) {
        if (!a?.isValid?.() || !b?.isValid?.() || a.id===b.id) return 0;
        struck.set(b.id,{a,at:now()});
        if (power<STOP.heavy || (!own(a) && !own(b)) || !bossy(a) || !bossy(b) || now()<(stopRest.get(b.id) ?? 0)) return 0;
        if (Math.hypot(a.location.x-b.location.x,a.location.z-b.location.z)>9) return 0; // shots from afar land without a freeze
        stopRest.set(b.id,now()+STOP.rest);
        const big=power>=STOP.big, n=big?4:3;
        freeze(a,n); freeze(b,n);
        try {
            const top=b.getHeadLocation?.() ?? b.location, p={x:b.location.x,y:(b.location.y+top.y)/2+.4,z:b.location.z};
            b.dimension.spawnParticle("minecraft:critical_hit_emitter",p);
            b.dimension.spawnParticle("infected:golem_sparks",p);
            b.dimension.playSound("mace.heavy_smash_ground",p,{volume:big?2:1.4,pitch:big?.7:.9});
            cameraShake(a,`camerashake add @a[r=22] ${big?.32:.18} 0.15 positional`);
        } catch {}
        return n;
    }
    // Flights watched for walls and skids by fight_flow.js: id -> {e, by, ux, uz, travel, at, from}.
    const flings=new Map();
    function fling(e,ux,uz,travel) {
        if (!e?.isValid?.() || travel<2.5 || e.typeId==="minecraft:player") return;
        const n=Math.hypot(ux,uz);
        if (n<.01) return;
        const by=struck.get(e.id), old=flings.get(e.id);
        if (old && now()-old.at<3 && old.travel>=travel) return;
        flings.set(e.id,{e,by:by && now()-by.at<=3?by.a:null,ux:ux/n,uz:uz/n,travel,hit:now(),at:now()+stopped(e),from:null});
    }
    // Throws one of our own bosses (an outsider goes through push): an impulse, and the distance it misses in steps.
    function toss(e,x,z,travel,lift) {
        if (push(e,x*travel/5,z*travel/5,lift)) return;
        if (hold(e,()=>toss(e,x,z,travel,lift))) return;
        const n=Math.hypot(x,z); if (!e?.isValid() || n<.01) return;
        const ux=x/n, uz=z/n, p={...e.location}, dim=e.dimension.id, token={at:now()};
        fling(e,ux,uz,travel);
        try { e.clearVelocity(); e.applyImpulse({x:ux*Math.min(1.4,travel/7),y:lift,z:uz*Math.min(1.4,travel/7)}); } catch {}
        const steps=Math.max(4,Math.round(travel*1.25)), stride=travel/steps;
        carries.set(e.id,token);
        const step=i=>system.runTimeout(()=>{
            if (carries.get(e.id)!==token) return;
            try {
                if (!e.isValid() || e.dimension.id!==dim) return void carries.delete(e.id);
                const q=e.location, done=(q.x-p.x)*ux+(q.z-p.z)*uz, gap=i*stride-done;
                if (done<-1.5) return void carries.delete(e.id);
                if (gap>.05 && !e.tryTeleport({x:q.x+ux*Math.min(stride*1.25,gap),y:q.y,z:q.z+uz*Math.min(stride*1.25,gap)},{checkForBlocks:true,keepVelocity:true})) return void carries.delete(e.id);
                if (i<steps) step(i+1); else carries.delete(e.id);
            } catch { carries.delete(e.id); }
        },1);
        step(1);
    }
    // Drops every throw still acting on e: it is moving by its own script now.
    function settle(e) { carries.delete(e.id); flings.delete(e.id); try { e.clearVelocity(); } catch {} }
    function push(e,x,z,y) {
        if (!external(e)) return false;
        if (!e.isValid()) return true;
        if (hold(e,()=>push(e,x,z,y))) return true;
        const n=Math.hypot(x,z), k=weight(e), v=Math.min(3,n)*k, ux=n?x/n:0, uz=n?z/n:0;
        const p={...e.location}, dim=e.dimension.id;
        try { e.clearVelocity(); e.applyImpulse({x:ux*v,y:y*k,z:uz*v}); } catch {}
        const gone=()=>(e.location.x-p.x)*ux+(e.location.z-p.z)*uz;
        const reach=Math.min(8,v*5), steps=Math.max(3,Math.round(reach*1.4)), stride=reach/steps, token={at:now()};
        fling(e,ux,uz,reach);
        carries.set(e.id,token);
        const carry=step=>system.runTimeout(()=>{
            if (carries.get(e.id)!==token) return;
            try {
                if (!e.isValid() || e.dimension.id!==dim) return void carries.delete(e.id);
                const q=e.location, done=gone(), gap=step*stride-done;
                if (done<-1.5 || Math.hypot(q.x-p.x,q.z-p.z)>reach+5) return void carries.delete(e.id); // it moved by other means
                if (gap>.05) {
                    const s=Math.min(stride*1.25,gap);
                    if (!e.tryTeleport({x:q.x+ux*s,y:q.y,z:q.z+uz*s},{checkForBlocks:true,keepVelocity:true})) return void carries.delete(e.id);
                }
                if (step<steps) carry(step+1); else carries.delete(e.id);
            } catch { carries.delete(e.id); }
        },1);
        if (reach>.5) carry(1);
        // Whoever stays put twice in a row counts as immovable for the choice of moves.
        const old=forces.get(e.id);
        if (n<.1 || old?.pending) return true;
        const f={pending:true,miss:old?.miss ?? 0,until:old?.until ?? 0,at:now()};
        forces.set(e.id,f);
        system.runTimeout(()=>{
            if (forces.get(e.id)!==f) return;
            f.pending=false;
            if (!e.isValid()) { forces.delete(e.id); return; }
            f.miss=gone()<.06 ? f.miss+1 : 0;
            if (f.miss>=2) { f.until=now()+160; f.miss=0; }
        },4);
        return true;
    }
    const finishAt=new Map(), reactions=new Map();
    function reaction(a,kind) {
        if (!pairs.has(a.id) && !teams.has(a.id)) return;
        const r=reactions.get(a.id) ?? {dodges:0,counters:0,hit:-1};
        reactions.set(a.id,r);
        if (kind==="counter") { r.counter=now()+12; return; }
        const start=now();
        if (start<(r.next??0)) return;
        r.next=start+12;
        system.runTimeout(()=>{
            if (reactions.get(a.id)===r && r.hit<start && a.isValid()) {
                r.dodges++;
                r.counter=now()+24;
            }
        },12);
    }
    function result(a) {
        const r=reactions.get(a.id);
        return {dodges:r?.dodges??0,counters:r?.counters??0,
            finishing:(finishAt.get(a.id)??0)-now()>=40};
    }
    function finishable(a,b) {
        if (!b?.isValid() || b.typeId==="minecraft:player" || !allowed(a,b) || (finishAt.get(a.id)??0)>now()) return false;
        const h=hp(b);
        if (!h || h.effectiveMax<60 || !(h.currentValue>0 && h.currentValue<=Math.min(36,h.effectiveMax*.10))) return false;
        finishAt.set(a.id,now()+160);
        return true;
    }
    function memory(a,b) {
        const id=key(a,b);
        let m=records.get(id);
        if (!m || now()-m.at>240) {
            m={at:now(),hit:-100,range:-100,blink:-100,regen:-100,air:0,blocked:0,damage:0};
            records.set(id,m);
        }
        m.at=now();
        return m;
    }
    function observe(a,b) {
        if (!b?.isValid?.() || !(external(b) || own(b))) return null;
        const m=memory(a,b), h=hp(b), p=b.location, t=now();
        if (!h) return null;
        if (t-(m.sample ?? -100)>=4) {
            if (m.pos && t-m.sample<=25 && Math.hypot(p.x-m.pos.x,p.z-m.pos.z)>8) m.blink=t;
            if (m.health<h.currentValue && h.currentValue<h.effectiveMax) m.regen=t;
            m.air=b.isOnGround===false && p.y-a.location.y>2 ? m.air+1 : 0;
            m.sample=t; m.pos=p; m.health=h.currentValue;
        }
        const v=b.getVelocity?.();
        return {flying:m.air>=2 || p.y-a.location.y>4, anchored:mass(b)<=.22,
            mobile:t-m.blink<100 || Math.hypot(v?.x??0,v?.z??0)>.38,
            ranged:b.typeId==="infected:mutant_skeleton_archer" || t-m.range<100, healing:t-m.regen<100, armor:m.blocked>=2,
            finish:h.currentValue>0 && h.currentValue<=Math.min(45,h.effectiveMax*.12)};
    }
    // Scripted blows between our own bosses in duels and team fights, tuned with scripts/test_matchups.cjs so that every
    // pairing can go either way. Against a foreign colossus the lighter two bite deeper, as they can barely shift it.
    const edge={
        "infected:mutant_zombie":{base:640,"infected:mutant_skeleton_archer":1.12,"infected:mutant_iron_golem":1.48,"infected:mutant_enderman":1.39},
        "infected:mutant_skeleton_archer":{base:480,"infected:mutant_iron_golem":2.08,"infected:mutant_enderman":.96},
        // The two heavyweights take turns (fight_flow.js), so their blows land harder to keep the fights as long. No foreign bonus.
        "infected:mutant_iron_golem":{base:Infinity,"infected:mutant_enderman":1.3},
        "infected:mutant_enderman":{base:Infinity,"infected:mutant_iron_golem":.95,"infected:mutant_zombie":1.7},
    };
    function bite(a,b) {
        const rule=edge[a?.typeId];
        if (!rule || !contest(a,b)) return 1;
        // Scale free fights against observed, active bosses. Stray hits on bystanders stay at base power.
        if (own(b)) return pairs.has(a.id) || teams.has(a.id) || records.has(key(a,b)) && (records.has(key(b,a)) || b.getProperty?.("infected:pose")!==undefined) ? rule[b.typeId] ?? 1 : 1;
        return mass(b)>0 ? 1 : Math.max(1,Math.min(1.9,Math.sqrt((hp(b)?.effectiveMax ?? 0)/rule.base)));
    }
    function strike(a,b,power,options,feedback=true) {
        if (!allowed(a,b)) return false;
        power*=bite(a,b);
        // Damage sensors intercept lethal blows before entityHurt. Save the candidate
        // before applyDamage, since the death event can fire synchronously.
        if (own(b) && (pairs.has(b.id) || teams.has(b.id)) && !b.getProperty?.("infected:dying")) {
            const remaining=hp(b)?.currentValue;
            if (remaining>0 && power>=remaining) combat.pendingKill?.(a,b,remaining,options);
        }
        if (!external(b) || !a?.isValid()) { const ok=b.applyDamage(power,options); if (feedback && ok!==false) impact(a,b,power); return ok; }
        const m=memory(a,b), before=hp(b)?.currentValue;
        const ok=b.applyDamage(power,options);
        if (feedback && ok!==false) impact(a,b,power);
        // Multiple hits inside a vanilla hurt window are a single observation.
        if (now()-(m.probe ?? -100)>=12) {
            m.probe=now();
            system.runTimeout(()=>{
                if (!b.isValid() || !a.isValid()) return;
                const after=hp(b)?.currentValue;
                if (after!=null) m.blocked=Math.max(0,Math.min(4,m.blocked+(ok===false || before-after<power*.22?1:-1)));
            },2);
        }
        return ok;
    }
    // Heavy repeated impacts give a short stabilization window. Only cancel
    // excess lift on our own fighter, never an opponent's scripted motion.
    const impacts=new Map();
    function stabilize(b,a,damage) {
        if (!own(b) || !external(a) || damage<4) return;
        const t=now(), last=impacts.get(b.id);
        const n=last && t-last.at<=20 ? last.n+1 : 1;
        impacts.set(b.id,{at:t,n});
        if (n<3) return;
        const v=b.getVelocity();
        if (v.y>.45) b.applyImpulse({x:0,y:.35-v.y,z:0});
        if (n===3) guards.set(b.id,{at:t,rest:t+32});
    }
    function protectedNow(b) { return (guards.get(b.id)?.rest ?? 0)>now(); }
    function interrupt(b) {
        if (protectedNow(b)) return false;
        const t=now(), old=guards.get(b.id);
        const repeat=old && t-old.at<50;
        guards.set(b.id,{at:t,rest:t+(repeat?55:12)});
        return true;
    }
    // Both blows meet: each fighter is thrown back out of the exchange.
    function recoil(e,other) {
        if (!e.isValid()) return;
        const dx=e.location.x-other.location.x,dz=e.location.z-other.location.z, n=Math.hypot(dx,dz)||1;
        toss(e,dx/n,dz/n,e.typeId==="infected:mutant_iron_golem"?1.6:3,.2);
    }
    function contact(a,b,amount,source) {
        if (!a?.isValid() || !b?.isValid() || a.id===b.id || amount<=0 ||
            (!own(a) && !own(b)) || !allowed(a,b) || !allowed(b,a) ||
            a.typeId==="minecraft:player" || b.typeId==="minecraft:player" || a.dimension.id!==b.dimension.id) return false;
        const m=memory(a,b), r=memory(b,a), t=now();
        const d=Math.hypot(a.location.x-b.location.x,a.location.y-b.location.y,a.location.z-b.location.z);
        m.damage+=amount; m.hit=t;
        const defense=reactions.get(b.id), offense=reactions.get(a.id);
        if (defense) defense.hit=t;
        if (offense?.counter>=t) { offense.counters++; offense.counter=-1; }
        if (source.damagingProjectile || d>7) r.range=t;
        stabilize(b,a,amount);
        if (amount<5 || d>6 || source.damagingProjectile || source.cause!=="entityAttack") return false;
        m.melee=t;
        if (t-(r.melee??-100)>6 || t-(m.clash??-100)<40) return false;
        m.clash=r.clash=t;
        const p={x:(a.location.x+b.location.x)/2,y:(a.location.y+b.location.y)/2+1.7,z:(a.location.z+b.location.z)/2};
        a.dimension.spawnParticle("infected:golem_shockwave",p);
        a.dimension.playSound("random.anvil_land",p,{volume:1.4,pitch:.75});
        recoil(a,b); recoil(b,a);
        return true;
    }
    function reset(id) {
        flights.delete(id); responses.delete(id); impacts.delete(id); reactions.delete(id); finishAt.delete(id); guards.delete(id); forces.delete(id); carries.delete(id);
        stops.delete(id); stopRest.delete(id); struck.delete(id); flings.delete(id);
        for (const k of records.keys()) if (k.startsWith(id+"|") || k.endsWith("|"+id)) records.delete(k);
    }
    function prune() {
        for (const [id,t] of responses) if (t<=now()) responses.delete(id);
        for (const [id,t] of finishAt) if (t<=now()) finishAt.delete(id);
        for (const map of [stopRest]) for (const [id,t] of map) if (t<=now()) map.delete(id);
        for (const map of [guards,records,forces,carries,impacts,flights,shots,stops,struck,flings]) for (const [id,item] of map)
            if (now()-item.at>240) map.delete(id);
    }
    return {types:[...kinds.keys()],teams,match,contest,leash,rival,incoming,fired,sender,brace,reaction,result,finishable,pairs,own,external,allowed,mirror,mass,weight,push,toss,settle,observe,strike,protectedNow,interrupt,contact,reset,prune,
        impact,stopped,hold,fling,flings,bossy,
        finisher:e=>kinds.get(e?.typeId)};
})();
