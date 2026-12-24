// Reads any opponent, from any add-on, by what can be seen from outside: how it moves, where it looks, when and how hard
// it hits. No names, families or properties. Every sign is {id, kind, left, reach}:
//   open  it cannot answer for about `left` ticks      blow   a close hit is due in `left` ticks
//   rush  it is charging    leap  it is about to come down here    shot   (from incoming) a projectile is about to arrive
// The id stays the same for as long as it is the same event.
export const SENSE={ charge:.38, sure:3, near:4.5,   // blocks per tick it closes in with, for how many ticks, from how far
    leap:.3, back:110, turned:5,                     // upward speed; degrees it looks away, for how many ticks
    still:24, quiet:40, idle:20,                     // rooted for so long without hurting anyone: casting, stunned or resting
    gap:[14,160], hits:3, wobble:.3, wait:12, power:9, // rhythm: ticks between hits, how many it takes to know it, how steady
    wind:[5,45], rest:[8,80], settle:6,              // ticks it plants its feet before a hit, and stands there after one
    shot:[.5,28,1.7], sting:7 };                     // projectiles: slowest speed, range, how close it would pass, weakest worth it
const flat=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
// Degrees between where e looks and point p.
export function away(e,p) {
    const r=e.getRotation().y*Math.PI/180, x=p.x-e.location.x, z=p.z-e.location.z, n=Math.hypot(x,z) || 1;
    return Math.acos(Math.max(-1,Math.min(1,(-Math.sin(r)*x+Math.cos(r)*z)/n)))*180/Math.PI;
}
// What is remembered about one opponent on the field.
export const meet=(e,now)=>({e,at:{...e.location},v:{x:0,y:0,z:0},hitAt:-1e4,hurtAt:-1e4,shoved:-1e4,rooted:now,rush:0,leap:0,back:0,judged:new Map()});
// Once per tick. thrown: it is being thrown around, so its movement means nothing.
export function follow(m,me,now,thrown,habits) {
    const p=m.e.location, d=flat(p,me), step={x:p.x-m.at.x,y:p.y-m.at.y,z:p.z-m.at.z}, jump=Math.hypot(step.x,step.y,step.z)>4;
    if (thrown) m.shoved=now;
    const pushed=now-m.shoved<SENSE.settle; // it slides on for a moment
    m.at={...p};
    m.v=jump || pushed?{x:0,y:0,z:0}:{x:(m.v.x+step.x)/2,y:step.y,z:(m.v.z+step.z)/2}; // bosses moved by script have no velocity, so measure it
    const closing=d>.1?(m.v.x*(me.x-p.x)+m.v.z*(me.z-p.z))/d:0, pace=Math.hypot(m.v.x,m.v.z);
    if (!pushed && (jump || pace>.03 || Math.abs(m.v.y)>.03)) {
        const rest=now-m.hitAt, h=m.resting && habits.get(m.e.typeId); // it walks again: that is how long the blow kept it busy
        if (h) { m.resting=false; if (rest>=SENSE.rest[0] && rest<=SENSE.rest[1]) h.rest=learnt(h.rest,rest); }
        m.rooted=now;
    }
    m.closing=closing;
    m.rush=closing>=SENSE.charge && closing>pace*.8 && d>SENSE.near?m.rush || now:0;
    m.leap=!m.e.isOnGround && !pushed && closing>.12 && d<18 && (m.leap || m.v.y>=SENSE.leap)?m.leap || now:0;
    m.back=away(m.e,me)>SENSE.back?m.back || now:0;
}
// habits: what is known about its kind, learned from every hit it lands and kept for the next one of them.
const learnt=(old,x)=>old===undefined?x:old+(x-old)*.3;
// all: it hit without looking, or by explosion: such blows land all around it.
export function feel(habits,m,type,amount,d,now,all) {
    const h=habits.get(type) ?? {hits:0,wobble:1,winds:0,sway:1}, gap=m?now-m.hitAt:0;
    if (m) m.hurtAt=now;
    if (d<=9) {
        h.around=learnt(h.around,all?1:0);
        h.reach=Math.max(d,(h.reach ?? d)*.95); h.power=learnt(h.power,amount);
        if (gap>=SENSE.gap[0] && gap<=SENSE.gap[1]) {
            h.wobble=learnt(h.wobble,h.gap?Math.min(1,Math.abs(gap-h.gap)/h.gap):1); h.gap=learnt(h.gap,gap); h.hits++;
        }
        const wind=m?now-m.rooted:0;
        if (gap>=SENSE.gap[0] && wind>=SENSE.wind[0] && wind<=SENSE.wind[1]) {
            h.sway=learnt(h.sway,h.wind?Math.min(1,Math.abs(wind-h.wind)/h.wind):1); h.wind=learnt(h.wind,wind); h.winds++;
        }
        if (m && gap>=SENSE.gap[0]) { m.hitAt=now; m.resting=true; }
    }
    habits.set(type,h);
}
export function signs(m,habits,me,now) {
    const out=[], {e}=m, d=flat(e.location,me), h=habits.get(e.typeId);
    if (m.rush && now-m.rush>=SENSE.sure) out.push({id:"rush"+m.rush,kind:"rush",left:(d-2.5)/Math.max(.1,m.closing),reach:40});
    if (m.leap && now-m.leap>=2) out.push({id:"leap"+m.leap,kind:"leap",left:Math.max(8,(d-2)/Math.max(.1,m.closing)),reach:18});
    const blow=h?.around>.25?"blast":"blow";
    if (h && h.hits>=SENSE.hits && h.wobble<=SENSE.wobble && h.power>=SENSE.power) { // it knows the beat of this one
        const left=h.gap-(now-m.hitAt);
        if (left>0 && left<=SENSE.wait) out.push({id:"beat"+m.hitAt,kind:blow,left,reach:h.reach+1,power:h.power});
        else if (left>SENSE.wait+6) out.push({id:"spent"+m.hitAt,kind:"open",left:left-6,reach:h.reach+3});
    }
    if (h && h.power>=SENSE.power) {
        const planted=now-m.rooted;
        if (h.winds>=SENSE.hits && h.sway<=.4 && m.rooted>m.hitAt+4 && planted>=2 && planted<h.wind+3) out.push({id:"wind"+m.rooted,kind:blow,left:Math.max(1,h.wind-planted),reach:h.reach+1.2,power:h.power});
        if (h.rest && m.resting && now-m.hitAt<h.rest-6) out.push({id:"rest"+m.hitAt,kind:"open",left:h.rest-(now-m.hitAt),reach:h.reach+6});
    }
    if (m.back && now-m.back>=SENSE.turned) out.push({id:"back"+m.back,kind:"open",left:16,reach:7});
    if (now-m.rooted>=SENSE.still && now-m.hurtAt>=SENSE.quiet && !(h?.wind && now-m.rooted<h.wind+10)) out.push({id:"still"+m.rooted+"."+Math.floor((now-m.rooted)/100),kind:"open",left:SENSE.idle,reach:40});
    return out;
}
// Projectiles of any kind on their way to `me`. seen: Map kept between calls. power: Map of projectile type to the damage it did.
export function incoming(list,seen,me,now,power) {
    const out=[], [slow,,miss]=SENSE.shot, ids=new Set();
    for (const e of list) {
        const p=e.location, old=seen.get(e.id);
        ids.add(e.id);
        seen.set(e.id,{x:p.x,y:p.y,z:p.z,now,type:e.typeId});
        if (!old || old.now===now || (power.get(e.typeId) ?? 99)<SENSE.sting) continue;
        const k=1/(now-old.now), v={x:(p.x-old.x)*k,y:(p.y-old.y)*k,z:(p.z-old.z)*k}, speed=Math.hypot(v.x,v.z);
        if (speed<slow || speed>12) continue;
        const left=((me.x-p.x)*v.x+(me.z-p.z)*v.z)/speed**2, height=p.y+v.y*left;
        if (left>0 && left<16 && Math.hypot(p.x+v.x*left-me.x,p.z+v.z*left-me.z)<miss && height>me.y-4 && height<me.y+9) out.push({id:"shot"+e.id,kind:"shot",left,reach:40,e,power:power.get(e.typeId)});
    }
    for (const id of seen.keys()) if (!ids.has(id)) seen.delete(id);
    return out;
}
