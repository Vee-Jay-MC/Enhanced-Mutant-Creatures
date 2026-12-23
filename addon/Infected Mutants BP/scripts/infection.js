import { system, EntityDamageCause } from "@minecraft/server";
import { combat } from "./battle_sense.js";
import { flow } from "./fight_flow.js";
import { warnOnce } from "./runtime.js";

// Infection, the Zombie's signature: every claw, bite and rage blow plants another spore in its rival. The growth shows
// on the victim, and at full stacks crystals burst out of its body: damage, a stagger, and part of it feeds the Zombie.
export const INFECTION={
    stacks:6, gap:10,          // stacks that make it burst; ticks between two stacks from the same Zombie
    fade:100,                  // ticks without a new one until a stack dies off
    fuse:16, rest:140,         // ticks from full to the burst; then the body fights it off for a while
    damage:14, share:.012, cap:36, feed:.6, // the burst: base + share of max health, and how much of the damage heals
};
export const infection=(()=>{
    const cases=new Map(), bursts=new Map(); // victim id -> {e, by, n, at, fuse, immune}
    const now=()=>system.currentTick;
    const alive=e=>!!e?.isValid?.() && !e.getProperty?.("infected:dying") && (e.getComponent("minecraft:health")?.currentValue ?? 0)>0;
    const middle=(e,k=.55)=>{ const p=e.location, top=e.getHeadLocation?.().y ?? p.y+1.6; return {x:p.x,y:p.y+(top-p.y)*k,z:p.z}; };
    // A hit goes on whatever happens in here.
    function infect(by,e,n=1) { try { return plant(by,e,n); } catch (error) { warnOnce("Infection",error); return false; } }
    function plant(by,e,n) {
        if (!alive(by) || !alive(e) || e.id===by.id || e.typeId==="minecraft:player" || !combat.allowed(by,e)) return false;
        const t=now(), old=cases.get(e.id);
        if (old && (t<old.immune || old.fuse || old.by.id===by.id && t-old.at<INFECTION.gap)) return false;
        const c=old ?? {n:0,fuse:0,immune:0};
        Object.assign(c,{e,by,at:t,n:Math.min(INFECTION.stacks,c.n+n)});
        cases.set(e.id,c);
        e.dimension.spawnParticle("infected:infection_spores",middle(e));
        if (c.n<INFECTION.stacks) return true;
        c.fuse=t+INFECTION.fuse; // it swells first
        e.dimension.playSound("infected.mutant.fracture",e.location,{volume:1.8,pitch:.8});
        return true;
    }
    function erupt(id,c) {
        const {e,by}=c, dim=e.dimension, h=e.getComponent("minecraft:health");
        Object.assign(c,{n:0,fuse:0,at:now(),immune:now()+INFECTION.rest});
        if (!alive(by) || by.dimension.id!==dim.id || !combat.allowed(by,e)) return;
        for (const k of [.35,.6,.85]) dim.spawnParticle("infected:infection_burst",middle(e,k));
        dim.playSound("infected.mutant.fracture",e.location,{volume:2.4,pitch:.55});
        dim.playSound("infected.mutant.tinkle",e.location,{volume:2,pitch:.7});
        const before=h.currentValue, max=h.effectiveMax;
        bursts.set(e.id,now());
        combat.strike(by,e,Math.min(INFECTION.cap,INFECTION.damage+max*INFECTION.share),{cause:EntityDamageCause.entityAttack,damagingEntity:by});
        const dealt=e.isValid()?Math.max(0,before-h.currentValue):before, own=by.getComponent("minecraft:health");
        if (dealt>0) {
            own.setCurrentValue(Math.min(own.effectiveMax,own.currentValue+dealt*INFECTION.feed));
            by.dimension.spawnParticle("infected:infection_spores",middle(by,.7));
        }
        if (alive(e)) flow.react(e,"stagger",by);
    }
    // The burst itself is no claw: it neither launches nor infects again.
    const isBurst=e=>bursts.has(e.id) && now()-bursts.get(e.id)<=1;
    const stacks=id=>{ const c=cases.get(id); return c && !(now()<c.immune) ? c.n : 0; };
    // The heaviest infection this Zombie has going, for the battle display.
    function label(by) {
        let top=0;
        for (const c of cases.values()) if (c.by.id===by) top=Math.max(top,c.n);
        return top?`infection ${top}/${INFECTION.stacks}`:"";
    }
    // A fighter reset by the wand, or a Zombie that is gone, takes its infections along.
    function cure(id) { for (const [k,c] of cases) if (k===id || c.by.id===id) cases.delete(k); }
    system.runInterval(()=>{
        const t=now();
        for (const [id,t0] of bursts) if (t-t0>1) bursts.delete(id);
        for (const [id,c] of cases) try {
            if (!alive(c.e)) { cases.delete(id); continue; }
            if (c.fuse) {
                if (t>=c.fuse) erupt(id,c);
                else if (t%4===0) c.e.dimension.spawnParticle("infected:infection_spores",middle(c.e,.3+Math.random()*.6));
                continue;
            }
            if (c.n>0 && t-c.at>=INFECTION.fade) { c.n--; c.at=t; }
            if (!c.n && t>=c.immune) { cases.delete(id); continue; }
            if (c.n && t%Math.max(5,26-c.n*4)===0) c.e.dimension.spawnParticle("infected:infection_spores",middle(c.e,.25+Math.random()*.6));
        } catch (error) { cases.delete(id); warnOnce("Infection",error); }
    },1);
    return {infect,isBurst,stacks,label,cure};
})();
