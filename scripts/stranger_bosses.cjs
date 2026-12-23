// Bosses as other add-ons might build them: no known names, families, properties or poses, only what they visibly do.
module.exports=function strangers(sim) {
    const now=()=>sim.system.currentTick, gap=(a,b)=>Math.hypot(a.location.x-b.location.x,a.location.z-b.location.z);
    const look=(e,foe)=>e.rot={x:0,y:-Math.atan2(foe.location.x-e.location.x,foe.location.z-e.location.z)*180/Math.PI};
    const go=(e,foe,v)=>{ const n=gap(e,foe)||1; if (e.isOnGround) { e.vel.x=(foe.location.x-e.location.x)/n*v; e.vel.z=(foe.location.z-e.location.z)/n*v; } };
    const facing=(e,foe)=>{ const r=e.rot.y*Math.PI/180, n=gap(e,foe)||1; return (-Math.sin(r)*(foe.location.x-e.location.x)+Math.cos(r)*(foe.location.z-e.location.z))/n; };
    const spawn=(type,at,hp,tall,radius,think)=>{ const e=sim.spawn(type,at,{hp,tall,radius,families:["other"]}); e.state="walk"; e.t=0; e.mind=foe=>{ if (e.valid && !e.fallen && foe.valid && !foe.fallen) { e.t++; think(e,foe); } }; e.become=s=>{ e.state=s; e.t=0; }; return e; };
    const hit=(e,foe,power,by)=>foe.applyDamage(power,{damagingEntity:e,damagingProjectile:by,cause:by?"projectile":"entityAttack"});
    return {
        // Slow and heavy: long windup, one frontal blow, long recovery.
        ogre:at=>spawn("other:ogre",at,1500,4,1,(e,foe)=>{
            if (e.state==="walk") { look(e,foe); if (gap(e,foe)>4.5) go(e,foe,.14); else e.become("wind"); }
            else if (e.state==="wind") { if (e.t===18) { if (gap(e,foe)<5.8 && facing(e,foe)>.3) hit(e,foe,38); e.become("rest"); } }
            else if (e.t>=26) e.become("walk"); }),
        // Paws the ground, then charges in a straight line.
        bull:at=>spawn("other:bull",at,1200,3,1.1,(e,foe)=>{
            if (e.state==="walk") { look(e,foe); if (e.t>30 || gap(e,foe)>18) e.become("paw"); else go(e,foe,-.12); }
            else if (e.state==="paw") { look(e,foe); if (e.t===18) { const n=gap(e,foe)||1; e.dir={x:(foe.location.x-e.location.x)/n,z:(foe.location.z-e.location.z)/n}; e.done=false; e.become("charge"); } }
            else if (e.state==="charge") { e.vel.x=e.dir.x*.75; e.vel.z=e.dir.z*.75; if (!e.done && gap(e,foe)<2.6) { e.done=true; hit(e,foe,34); } if (e.t>=30) e.become("rest"); }
            else if (e.t>=30) e.become("walk"); }),
        // Keeps its distance and throws real projectile entities.
        mage:at=>spawn("other:mage",at,900,3,.7,(e,foe)=>{
            look(e,foe); const d=gap(e,foe); if (d<10) go(e,foe,-.2); else if (d>20) go(e,foe,.2);
            if (e.t%34===0 && d<30) {
                const p=sim.spawn("other:orb",{x:e.location.x,y:e.location.y+2,z:e.location.z},{hp:0,families:[],still:true}), n=d||1, v={x:(foe.location.x-e.location.x)/n*1.3,z:(foe.location.z-e.location.z)/n*1.3};
                p.projectile={owner:e}; (sim.orbs??=[]).push({p,v,e,age:0});
            } }),
        // Plants itself and gathers power for two seconds, then blasts everything around it.
        caster:at=>spawn("other:caster",at,1300,3.5,1,(e,foe)=>{
            if (e.state==="walk") { look(e,foe); if (gap(e,foe)>6) go(e,foe,.15); else e.become("cast"); }
            else if (e.state==="cast") { if (e.t===40) { if (gap(e,foe)<8) hit(e,foe,40); e.become("rest"); } }
            else if (e.t>=30) e.become("walk"); }),
        fly:foe=>{ for (const o of sim.orbs ?? []) { if (!o.p.valid) continue; o.p.location={x:o.p.location.x+o.v.x,y:o.p.location.y,z:o.p.location.z+o.v.z}; if (gap(o.p,foe)<1.4) { hit(o.e,foe,20,o.p); o.p.valid=false; } else if (++o.age>40) o.p.valid=false; } },
        now,
    };
};
