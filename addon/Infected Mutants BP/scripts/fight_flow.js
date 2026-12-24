import { system, world, EntityDamageCause } from "@minecraft/server";
import { combat } from "./battle_sense.js";
import { cameraShake, loadedBosses, terrainRay, warnOnce } from "./runtime.js";

// The shape of a boss fight: who has the initiative, breathers, stamina, the second wind, wall splats, clashes and
// locked struggles. It never plays a clip itself. Each boss registers in `moves` what every beat looks like:
//   target(b)            whoever b is fighting now
//   free(b)              b stands in a pose it may leave at once (for a lock)
//   react(b,tier,from)   "stagger" | "down" | "break" with its own clips, through its own poise gates. True if it reacted
//   lock(b,foe,ticks)    start its struggle pose; unlock(b) back to the fight; throw(b,foe) ticks until its throw lands,
//                        or -1 when its own clip throws the loser
//   turtled(b)           (Golem) planted behind its cannon
//   pin(b,left,by)       called every tick while the Zombie has hold of it: helpless for `left` more ticks. False if it
//                        cannot be held right now. unpin(b) back to the fight
// A boss asks plan(b,foe) before it picks an attack and does what comes back:
//   null                 attack as usual            {do:"circle",side,near,far}  keep that range, strafing to `side`
//   {do:"rest"}          winded: its tired pose     {do:"taunt"}  roar at the rival      {do:"lock"}  it is in a struggle
//   {do:"wind"}          the second-wind roar (then call roared(b))      {do:"desperate"}  its biggest move, right now
// and reports every attack it commits with swing(b,foe,cost).
// One closure: scripts and tests that stitch the modules together see only `flow` and `flowStats`.
export const flow=(()=>{
    const Z="infected:mutant_zombie", A="infected:mutant_skeleton_archer", G="infected:mutant_iron_golem", E="infected:mutant_enderman";
    const OURS=[Z,A,G,E];
    const FLOW={
        open:[40,55],          // ticks both circle and roar before the first exchange
        quota:[3,4],           // attacks in one turn, one more for each escalation step
        patience:[50,40,30],   // ticks the side with the initiative may go without attacking (by escalation)
        pass:20,               // ticks after its last attack before the turn goes over: its blow plays out first
        passes:[3,5],          // turns until both back off and circle
        burst:[8,12],          // attacks in a Skeleton pairing (no turns there) before both back off
        reset:[36,28,20],      // ticks they circle when they back off (by escalation)
        trade:.4, tradeTime:25,// chance the defender answers a close attack at once (the beat that makes clashes)
        range:[6,11],          // circling distance, blocks
        tired:[8,9,11],        // fatigue that leaves it winded (by escalation); recover: ticks per point while it does not attack
        rest:32, recover:20,
        wind:.25,              // health share that brings the second wind, once per fight
        lock:{chance:.35, ticks:[50,70], rest:600, reach:5.5},
        splat:{base:8, share:.03, cap:30, stun:30},
        react:{down:300, stagger:60},
    };
    const moves=new Map();
    // Approximate body radius, for walls and struggles.
    const RADIUS={[Z]:1.05,[A]:.68,[G]:1.2,[E]:.95};
    const MELEE=new Set([Z,G,E]);
    const now=()=>system.currentTick;
    const rand=([lo,hi])=>lo+Math.random()*(hi-lo);
    const flat=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
    const ours=e=>OURS.includes(e?.typeId);
    const live=e=>{ try { return !!e?.isValid() && !e.getProperty?.("infected:dying") && (e.getComponent("minecraft:health")?.currentValue ?? 0)>0; } catch { return false; } };
    const share=e=>{ const h=e?.getComponent?.("minecraft:health"); return h?.effectiveMax>0?h.currentValue/h.effectiveMax:1; };
    const keyOf=(a,b)=>a<b?a+"|"+b:b+"|"+a;
    const pairs=new Map(), fighters=new Map(), locks=new Map(), guards=new Map();
    function me(e) {
        let f=fighters.get(e.id);
        if (!f) fighters.set(e.id,f={tired:0,swing:-1e4,winded:0,rest:false,wind:"ready",open:0,down:-1e4,shaken:-1e4});
        f.at=now();
        return f;
    }
    const targetOf=e=>{ try { return moves.get(e?.typeId)?.target?.(e) ?? null; } catch { return null; } };
    const step=p=>share(p.x)<=.25 || share(p.y)<=.25 ? 2 : share(p.x)<=.5 || share(p.y)<=.5 ? 1 : 0;
    function pair(a,b) {
        const key=keyOf(a.id,b.id);
        let p=pairs.get(key);
        if (!p) pairs.set(key,p={x:a,y:b,phase:"open",until:now()+Math.round(rand(FLOW.open)),turn:null,swings:0,quota:2,held:now(),passAt:0,
            passes:0,limit:2,trade:null,tradeUntil:0,side:Math.random()<.5?1:-1,taunted:new Set(),lockReady:now()+200,rolled:-1,serial:0});
        p.at=now();
        return p;
    }
    const other=(p,id)=>p.x.id===id?p.y:p.x;
    function give(p,e) {
        Object.assign(p,{turn:e.id,swings:0,held:now(),passAt:0,trade:null,quota:Math.round(rand(FLOW.quota))+step(p)});
        p.serial++;
    }
    function fight(p) {
        p.phase="fight"; p.passes=0; p.limit=Math.round(rand(FLOW.passes)); p.total=0; p.burst=Math.round(rand(FLOW.burst));
        // The one losing gets the first word slightly more often: comebacks happen.
        const [a,b]=[p.x,p.y], lead=Math.random()<.5+.3*(share(b)-share(a))?a:b;
        give(p,lead);
    }
    function pass(p) {
        give(p,other(p,p.turn));
        if (++p.passes<p.limit) return;
        p.phase="reset"; p.until=now()+FLOW.reset[step(p)]; p.side*=-1;
    }
    // Something left it open: a knockdown, a wall, a lost clash or struggle, being winded.
    function opened(e) { return (fighters.get(e?.id)?.open ?? 0)>now(); }
    // Between exchanges both keep their distance; on the rival's turn it stands its ground and sidesteps instead of backing off.
    function circle(p,stand=false) { return {do:"circle",side:p.side,near:stand?0:FLOW.range[0],far:FLOW.range[1]}; }

    function plan(b,foe) {
        if (!ours(b) || !foe?.isValid?.() || foe.id===b.id) return null;
        const f=me(b), t=now();
        if (locks.has(b.id)) return {do:"lock"};
        if (foe.typeId==="minecraft:player" || !combat.bossy(foe)) return null;
        if (f.wind==="due") { f.wind="roared"; return {do:"wind"}; }
        if (f.wind==="roared") { f.wind="spent"; return {do:"desperate"}; }
        if (f.rest) { f.rest=false; f.winded=t+FLOW.rest; f.open=Math.max(f.open,f.winded); return {do:"rest"}; }
        if (f.winded>t) return {do:"rest"};
        // A rival of another add-on never waits for its turn, so neither does ours.
        if (!ours(foe) || targetOf(foe)?.id!==b.id || !live(foe)) return null;
        const p=pair(b,foe);
        if (p.phase!=="fight" && t>=p.until) fight(p);
        if (p.phase==="open") {
            if (!p.taunted.has(b.id)) { p.taunted.add(b.id); return {do:"taunt"}; }
            return circle(p);
        }
        if (p.phase==="reset") return circle(p);
        // The Skeleton fights a running battle: it never waits for its turn, and nobody waits for it. After a burst of
        // exchanges both still back off for a moment.
        if (b.typeId===A || foe.typeId===A || p.total>=2*p.burst) {
            if (p.total<p.burst) return null;
            p.phase="reset"; p.until=t+FLOW.reset[step(p)]; p.side*=-1; p.total=0;
            return circle(p);
        }
        if (p.passAt && t>=p.passAt) pass(p);
        if (p.phase!=="fight") return circle(p);
        if (p.turn!==b.id && t-p.held>FLOW.patience[step(p)]) give(p,b); // the other side let its turn go
        if (p.turn===b.id) return tryLock(p,b,foe) ? {do:"lock"} : null;
        if (opened(foe)) { give(p,b); return null; } // punish
        if (p.trade===b.id && t<p.tradeUntil) { p.trade=null; return null; }
        return circle(p,true);
    }
    function swing(b,foe,cost=1) {
        if (!ours(b) || !foe?.isValid?.()) return;
        const f=me(b), t=now();
        f.swing=t;
        if (cost>0 && ours(foe) && targetOf(foe)?.id===b.id) { // both sides of one of our duels tire; a rival of another add-on never rests, so ours does not either
            f.tired+=cost;
            if (f.tired>=FLOW.tired[Math.min(2,Math.floor((1-share(b))*3))]) { f.tired=0; f.rest=true; }
        }
        const p=ours(foe) && pairs.get(keyOf(b.id,foe.id));
        if (!p) return;
        if (p.phase!=="fight") fight(p);
        if (p.turn!==b.id) give(p,b);
        p.swings++; p.total=(p.total ?? 0)+1; p.held=t;
        if (flat(b.location,foe.location)<7 && Math.random()<FLOW.trade) { p.trade=foe.id; p.tradeUntil=t+FLOW.tradeTime; }
        if (p.swings>=p.quota) p.passAt=t+FLOW.pass;
    }

    // --- reactions -----------------------------------------------------------------------------
    // Knockdowns and staggers through the boss's own clips, rationed so nobody is juggled to death.
    function react(e,tier,from) {
        if (!live(e)) return false;
        const f=me(e), t=now();
        if (tier==="down" && t-f.down<FLOW.react.down) tier="stagger";
        if (tier==="stagger" && t-f.shaken<FLOW.react.stagger) return false;
        let done=false;
        if (ours(e)) { try { done=!!moves.get(e.typeId)?.react?.(e,tier,from); } catch (error) { warnOnce("Fight reaction",error); } }
        else if (tier!=="stagger") {
            try { e.addEffect("slowness",FLOW.splat.stun,{amplifier:4,showParticles:false}); done=true; } catch {}
        }
        if (!done) return false;
        if (tier==="down") f.down=t;
        f.shaken=t;
        f.open=Math.max(f.open,t+(tier==="stagger"?18:40));
        return true;
    }

    // --- second wind ---------------------------------------------------------------------------
    // The roar is playing: it shrugs off the next blows, catches its breath and blows everyone back.
    function roared(b) {
        if (!b?.isValid()) return;
        const dim=b.dimension, at=b.location, h=b.getComponent("minecraft:health"), heal=h.effectiveMax*.06/8;
        try {
            b.addEffect("resistance",80,{amplifier:1,showParticles:false});
            dim.spawnParticle("minecraft:knockback_roar_particle",{x:at.x,y:at.y+2,z:at.z});
            dim.spawnParticle("infected:golem_shockwave",at);
            dim.playSound("mob.ravager.roar",at,{volume:2.4,pitch:.6});
            cameraShake(b,"camerashake add @a[r=28] 0.35 0.6 positional");
        } catch {}
        for (let i=1;i<=8;i++) system.runTimeout(()=>{ try { if (live(b)) h.setCurrentValue(Math.min(h.effectiveMax,h.currentValue+heal)); } catch {} },i*5);
        me(b).tired=0;
        for (const e of dim.getEntities({location:at,maxDistance:7,excludeFamilies:["inanimate"]})) {
            if (e.id===b.id || !combat.bossy(e) || !combat.allowed(b,e) || !live(e)) continue;
            const dx=e.location.x-at.x, dz=e.location.z-at.z, n=Math.hypot(dx,dz)||1;
            combat.toss(e,dx/n,dz/n,5,.35);
        }
        for (const p of pairs.values()) if (p.x.id===b.id || p.y.id===b.id) { if (p.phase!=="fight") fight(p); give(p,b); }
    }

    // Back from its false death: fresh, with the initiative, and its second wind used up.
    function risen(b,foe) {
        const f=me(b);
        Object.assign(f,{tired:0,rest:false,winded:0,wind:"spent"});
        const p=foe && pairs.get(keyOf(b.id,foe.id));
        if (p) { fight(p); give(p,b); }
    }

    // --- clashes -------------------------------------------------------------------------------
    function clash(a,b) {
        try {
            const p={x:(a.location.x+b.location.x)/2,y:(a.location.y+b.location.y)/2+2,z:(a.location.z+b.location.z)/2}, dim=a.dimension;
            dim.spawnParticle("infected:golem_sparks",p); dim.spawnParticle("infected:golem_sparks",{...p,y:p.y+.8});
            dim.spawnParticle("minecraft:critical_hit_emitter",p);
            dim.playSound("random.explode",p,{volume:.9,pitch:1.3});
            cameraShake(a,"camerashake add @a[r=24] 0.3 0.25 positional");
        } catch {}
        for (const e of [a,b]) if (ours(e)) react(e,"stagger",e===a?b:a);
        const p=pairs.get(keyOf(a.id,b.id));
        if (p) { p.phase="reset"; p.until=now()+30; p.side*=-1; p.trade=null; p.passAt=0; }
    }

    // --- matchups ------------------------------------------------------------------------------
    // A short guard against one kind of attacker: whatever that kind sends is mostly turned aside.
    function guard(b,ticks,from) { guards.set(b.id,{until:now()+ticks,from}); }
    function guarded(victim,by) { const g=guards.get(victim?.id); return !!g && g.until>now() && by?.typeId===g.from; }
    function turtled(e) { try { return !!moves.get(e?.typeId)?.turtled?.(e); } catch { return false; } }

    // --- locked struggles ----------------------------------------------------------------------
    // Two of our brawlers lock up, shove each other back and forth, and the stronger one throws the other.
    function tryLock(p,b,foe) {
        const t=now(), L=FLOW.lock;
        if (p.rolled===p.serial || t<p.lockReady || !MELEE.has(b.typeId) || !MELEE.has(foe.typeId) || locks.has(foe.id)) return false;
        const d=flat(b.location,foe.location);
        if (d>L.reach || Math.abs(b.location.y-foe.location.y)>1.5 || !b.isOnGround || !foe.isOnGround) return false;
        const [ma,mb]=[moves.get(b.typeId),moves.get(foe.typeId)];
        if (!ma?.lock || !mb?.lock || !ma.free?.(b) || !mb.free?.(foe)) return false;
        p.rolled=p.serial;
        if (Math.random()>=L.chance+.1*step(p)) return false;
        const n=Math.hypot(foe.location.x-b.location.x,foe.location.z-b.location.z) || 1;
        const ticks=Math.round(rand(L.ticks)), vigour=e=>share(e)*(1-.04*me(e).tired)*(.75+Math.random()*.5);
        const lock={a:b,b:foe,start:t,until:t+ticks,axis:{x:(foe.location.x-b.location.x)/n,z:(foe.location.z-b.location.z)/n},
            mid:{x:(b.location.x+foe.location.x)/2,y:Math.min(b.location.y,foe.location.y),z:(b.location.z+foe.location.z)/2},
            gap:RADIUS[b.typeId]+RADIUS[foe.typeId]+1,winner:null,fails:0,pair:p};
        lock.winner=vigour(b)>=vigour(foe)?b:foe;
        locks.set(b.id,lock); locks.set(foe.id,lock);
        p.lockReady=t+L.rest;
        try { ma.lock(b,foe,ticks); mb.lock(foe,b,ticks); } catch (error) { warnOnce("Lock",error); unlock(lock); return false; }
        try {
            b.dimension.playSound("random.anvil_land",lock.mid,{volume:1.8,pitch:.55});
            b.dimension.spawnParticle("infected:golem_shockwave",lock.mid);
            cameraShake(b,"camerashake add @a[r=24] 0.25 0.3 positional");
        } catch {}
        return true;
    }
    function unlock(lock,thrown=false) {
        for (const e of [lock.a,lock.b]) {
            if (locks.get(e.id)!==lock) continue;
            locks.delete(e.id);
            if (e.isValid() && !(thrown && e===lock.winner)) try { moves.get(e.typeId)?.unlock?.(e); } catch (error) { warnOnce("Unlock",error); }
        }
    }
    function tickLock(lock) {
        const {a,b}=lock, t=now();
        if (!live(a) || !live(b) || a.dimension.id!==b.dimension.id) return unlock(lock);
        if (t>=lock.until || lock.fails>=3) return finish(lock);
        const u=(t-lock.start)/(lock.until-lock.start), sway=Math.sin((t-lock.start)*.32)*.28*(1-u);
        const lean=(lock.winner===a?1:-1)*u*u*1.3, c={x:lock.mid.x+lock.axis.x*(sway+lean),z:lock.mid.z+lock.axis.z*(sway+lean)};
        const yawA=-Math.atan2(lock.axis.x,lock.axis.z)*180/Math.PI;
        for (const [e,k,yaw] of [[a,-1,yawA],[b,1,yawA+180]]) {
            const spot={x:c.x+lock.axis.x*k*lock.gap/2,y:e.location.y,z:c.z+lock.axis.z*k*lock.gap/2};
            try {
                if (flat(spot,e.location)>.04 && !e.tryTeleport(spot,{checkForBlocks:true,keepVelocity:false,rotation:{x:0,y:yaw}})) lock.fails++;
                e.setRotation({x:0,y:yaw});
            } catch { lock.fails++; }
        }
        const dim=a.dimension, at={x:c.x,y:lock.mid.y+2.4,z:c.z};
        try {
            if ((t-lock.start)%5===0) { dim.spawnParticle("infected:golem_sparks",at); dim.playSound("random.anvil_land",at,{volume:.5,pitch:.5+u*.4}); }
            if ((t-lock.start)%3===0) for (const e of [a,b]) dim.spawnParticle("infected:slam_dirt_crumble",e.location);
            if ((t-lock.start)%14===0) cameraShake(a,"camerashake add @a[r=20] 0.12 0.2 positional");
        } catch {}
    }
    function finish(lock) {
        const win=lock.winner, lose=win===lock.a?lock.b:lock.a, t=now();
        let at=8;
        try { at=moves.get(win.typeId)?.throw?.(win,lose) ?? 8; } catch (error) { warnOnce("Lock throw",error); }
        unlock(lock,true);
        const p=lock.pair;
        if (p) { if (p.phase!=="fight") fight(p); give(p,win); }
        const fly=()=>{
            if (!live(win) || !live(lose)) return;
            const dx=lose.location.x-win.location.x, dz=lose.location.z-win.location.z, n=Math.hypot(dx,dz)||1;
            if (at>=0) { // the thrower's clip has no throw of its own
                combat.strike(win,lose,16,{damagingEntity:win,cause:EntityDamageCause.entityAttack});
                combat.toss(lose,dx/n,dz/n,7,.45);
            }
            react(lose,"down",win);
        };
        system.runTimeout(()=>{ try { fly(); } catch {} },at>=0?Math.max(1,at):8);
        me(lose).tired+=2;
    }

    // --- wall splats and skids -----------------------------------------------------------------
    function wallAhead(e,w,reach) {
        const top=e.getHeadLocation?.() ?? e.location;
        for (const k of [.45,.75]) {
            const from={x:e.location.x,y:e.location.y+(top.y-e.location.y)*k,z:e.location.z};
            try {
                const hit=terrainRay(e.dimension,from,{x:w.ux,y:0,z:w.uz},{maxDistance:reach,includePassableBlocks:false,includeLiquidBlocks:false});
                if (hit) return {x:hit.block.location.x+hit.faceLocation.x,y:hit.block.location.y+hit.faceLocation.y,z:hit.block.location.z+hit.faceLocation.z};
            } catch {}
        }
        return null;
    }
    function splat(w,at) {
        const e=w.e, by=w.by, dim=e.dimension, S=FLOW.splat, h=e.getComponent("minecraft:health");
        const amount=Math.min(S.cap,S.base+S.share*(h?.effectiveMax ?? 0));
        try {
            dim.spawnParticle("minecraft:large_explosion",at);
            dim.spawnParticle("infected:slam_dirt_impact",at);
            dim.spawnParticle("infected:slam_dirt_crumble",{x:at.x,y:at.y+1,z:at.z});
            dim.playSound("random.explode",at,{volume:1.3,pitch:.55});
            dim.playSound("dig.stone",at,{volume:2.2,pitch:.6});
            cameraShake(e,"camerashake add @a[r=24] 0.35 0.3 positional");
        } catch {}
        // A weaker hit inside the hurt window of the launching blow would be dropped: the wall hurts once that is over.
        system.runTimeout(()=>{
            try {
                if (!live(e) || by && !combat.allowed(by,e)) return;
                const cause=EntityDamageCause.flyIntoWall ?? "flyIntoWall";
                e.applyDamage(amount,by?.isValid()?{cause,damagingEntity:by}:{cause});
            } catch {}
        },Math.max(1,w.hit+11-now()));
        react(e,"down",by);
        if (by) for (const p of pairs.values()) if ((p.x.id===e.id || p.y.id===e.id) && (p.x.id===by.id || p.y.id===by.id)) { if (p.phase!=="fight") fight(p); give(p,by); }
        me(e).open=Math.max(me(e).open,now()+FLOW.splat.stun);
    }
    function tickFlings() {
        const t=now();
        for (const [id,w] of combat.flings) {
            const e=w.e;
            if (!e?.isValid()) { combat.flings.delete(id); continue; }
            if (t<w.at) continue;
            if (!w.from) {
                w.from={...e.location}; w.last={...e.location}; w.age=0; w.still=0;
                continue;
            }
            const p=e.location, along=(p.x-w.from.x)*w.ux+(p.z-w.from.z)*w.uz, pace=(p.x-w.last.x)*w.ux+(p.z-w.last.z)*w.uz;
            w.last={...p}; w.age++;
            if (pace>.18 && e.isOnGround && w.age%2===0) try { e.dimension.spawnParticle("infected:slam_dirt_crumble",p); if (w.age%6===0) e.dimension.playSound("dig.gravel",p,{volume:.8,pitch:.6}); } catch {}
            const reach=(RADIUS[e.typeId] ?? .7)+.55+Math.max(0,pace);
            // Only what really flies: a heavy boss that shrugs the blow off neither splats nor falls.
            if (!w.downed && along>=6 && combat.bossy(e)) { w.downed=true; react(e,"down",w.by); } // a real launch puts it on its back
            // Thrown hard while already against a wall it cannot move at all: that is a splat too (never a braced heavyweight).
            const pinned=w.age<=2 && pace<=.1 && w.travel*combat.weight(e)>=4;
            const wall=w.age<=16 && along<w.travel-.4 && (pace>.1 || pinned) ? wallAhead(e,w,pinned?(RADIUS[e.typeId] ?? .7)+.35:reach) : null;
            if (wall) { combat.flings.delete(id); splat(w,wall); continue; }
            w.still=pace<.03 ? w.still+1 : 0;
            if (w.age>16 || along>=w.travel-.2 || w.age>3 && w.still>=3) combat.flings.delete(id);
        }
    }

    // --- bookkeeping ---------------------------------------------------------------------------
    world.afterEvents?.entityHurt?.subscribe(({hurtEntity:v,damageSource:src,damage})=>{
        try {
            if (!v?.isValid() || damage<=0) return;
            const by=src?.damagingEntity, lock=locks.get(v.id);
            // Somebody else joined in: the struggle breaks apart.
            if (lock && by?.isValid() && by.id!==lock.a.id && by.id!==lock.b.id) unlock(lock);
            if (!ours(v)) return;
            const f=me(v), left=share(v);
            if (f.wind==="ready" && left<=FLOW.wind && left>0 && by?.isValid() && ours(by) && targetOf(by)?.id===v.id) f.wind="due"; // a show for our own duels only
        } catch (error) { warnOnce("Fight flow",error); }
    });
    const OWN_TYPES=OURS;
    const known=new Set();
    system.runInterval(()=>{
        const t=now();
        try {
            for (const lock of new Set(locks.values())) tickLock(lock);
            tickFlings();
            if (t%20===0) for (const f of fighters.values()) if (t-f.swing>FLOW.recover && f.tired>0) f.tired=Math.max(0,f.tired-1);
            if (t%20===10) for (const type of OWN_TYPES) for (const b of loadedBosses(type)) {
                // A hit-stop cut short by a reload, and (once per load) a Zombie stuck holding back.
                if (b.getProperty("infected:hitstop") && !combat.stopped(b)) b.setProperty("infected:hitstop",false);
                if (!known.has(b.id)) { known.add(b.id); moves.get(type)?.adopt?.(b); }
                const f=fighters.get(b.id);
                if (f && f.wind==="spent" && share(b)>.6) f.wind="ready"; // healed for a rematch
            }
            if (t%100===0) {
                for (const [k,p] of pairs) if (!p.x.isValid() || !p.y.isValid() || t-p.at>400) pairs.delete(k);
                for (const [id,f] of fighters) if (t-f.at>1200) fighters.delete(id);
                for (const [id,g] of guards) if (g.until<t) guards.delete(id);
                for (const id of known) if (!world.getEntity?.(id)) known.delete(id);
            }
        } catch (error) { warnOnce("Fight flow",error); }
    },1);
    function locked(e) { return locks.has(e?.id); }
    function forget(id) {
        fighters.delete(id); guards.delete(id);
        for (const [k,p] of pairs) if (p.x.id===id || p.y.id===id) pairs.delete(k);
        const lock=locks.get(id); if (lock) unlock(lock);
    }
    function flowStats() { return `pairs ${pairs.size}, locks ${new Set(locks.values()).size}`; }
    return {plan,swing,react,roared,risen,clash,guard,guarded,turtled,opened,locked,forget,moves,FLOW,OURS,stats:flowStats,peek:()=>({pairs,fighters,locks})};
})();
export function flowStats() { return flow.stats(); }
