"""Render the Mutant Iron Golem's machine sounds and merge them into sound_definitions.json.

Separate from render_audio.py so the other characters' samples stay byte-identical.
Optional authoring dependencies: numpy, scipy, soundfile.
"""
from pathlib import Path
import json
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt

root = Path(__file__).resolve().parents[1] / "addon/Enhanced Mutant Creatures RP/sounds"
rate, tau = 44100, 2*np.pi
rng = np.random.default_rng(2214)


def render(name, length, count, level):
    paths = []
    for i in range(count):
        t = np.arange(round(rate*length)) / rate
        u, tune = t/length, rng.uniform(.94, 1.06)

        def noise(lo, hi):
            x = sosfilt(butter(2, [lo, hi], fs=rate, btype="band", output="sos"), rng.normal(size=len(t)))
            return x / x.std()

        def tone(f):
            return np.sin(tau*np.cumsum(f + t*0)/rate)

        def decay(start, seconds):
            return np.exp(-np.maximum(t-start, 0)/seconds) * (t >= start)

        def metal(base, start, seconds):  # inharmonic plate ring
            return sum(tone(base*tune*r)*decay(start, seconds/r**.6)/r**.7 for r in (1, 1.59, 2.14, 2.92, 4.21, 5.63))

        if name == "step":
            x = tone(44*tune + 80*np.exp(-t/.03))*decay(0, .13) + .5*noise(60, 260)*decay(0, .07)
            x += .13*metal(310, .01, .09) + .16*noise(1800, 6000)*(decay(.12, .07) - decay(.12, .015))
        elif name == "servo":
            f = tune*(150 + 190*np.sin(np.pi*u)**1.5)
            x = (.5*np.tanh(2*tone(f)) + .3*tone(2.02*f) + .25*noise(700, 2600))*np.sin(np.pi*u)**.7
            x += .5*noise(2500, 7500)*decay(length*.72, .05)
        elif name == "clang":
            x = .5*metal(205, 0, .5) + .7*noise(300, 3800)*decay(0, .02) + .6*tone(62*tune)*decay(0, .12)
        elif name == "cannon":
            x = 1.2*tone(38*tune + 150*np.exp(-t/.035))*decay(0, .27) + noise(50, 420)*decay(0, .17)
            x += .8*noise(500, 7000)*decay(0, .03) + .2*metal(150, .05, .4) + .3*noise(90, 700)*decay(.05, .4)
        elif name == "turret":
            x = noise(500, 6500)*decay(0, .02) + .9*tone(120*tune + 240*np.exp(-t/.01))*decay(0, .04)
            x += .2*metal(840, .02, .06)
        elif name == "saw":
            f = 92*tune*(1 + .02*np.sin(tau*6*t))
            teeth = np.tanh(3*tone(f)) + .6*np.tanh(2*tone(2.98*f)) + .3*tone(7.1*f)
            x = .5*teeth*(1 + .3*noise(20, 60)) + .35*noise(1600, 6500)*(1 + .5*tone(f))
            x *= np.minimum(1, t/.05)*np.minimum(1, (length-t)/.12)
        elif name == "steam":
            x = (noise(2200, 9500) + .4*noise(600, 2000))*(decay(0, length*.33) - .8*decay(0, .02))
        elif name == "alarm":
            f = np.where((t*5).astype(int) % 2, 520, 390)*tune
            x = (np.tanh(3*tone(f)) + .4*tone(f*1.5))*np.minimum(1, (length-t)/.1)*np.minimum(1, t/.02)*.6
        elif name == "charge":
            x = tone(55 + 260*u**2)*(.2+u) + .5*np.tanh(2*tone(110 + 520*u**2))*u + .4*noise(200, 1800)*u**2
            x *= np.minimum(1, (1-u)*14)
        elif name == "roar":  # furnace horn: stacked brass over a grinding bed
            f = tune*(66 + 22*np.sin(np.pi*np.minimum(1, u*1.3)) - 14*u)
            brass = sum(np.tanh(2.4*tone(f*r))/r for r in (1, 1.5, 2.01, 3.02))
            x = (brass*(1 + .3*noise(18, 50)) + .7*noise(120, 1500))*np.minimum(1, t/.06)*(1-u)**.6
        else:  # shutdown: everything winds down
            f = 210*tune*(1-u)**1.7 + 22
            x = (.8*np.tanh(2*tone(f)) + .4*tone(2.5*f) + .3*noise(150, 1200))*(1-u)**.8
            for pos in rng.uniform(.1, length*.8, 7):
                x += .4*noise(1500, 7000)*decay(pos, .012) + .1*metal(330, pos, .08)
        x = np.tanh(x*1.1)*np.minimum(1, t/.002)*np.minimum(1, (length-t)/.02)
        x *= level/np.abs(x).max()
        path = root / f"mutant/golem_{name}_{i+1}.ogg"
        sf.write(path, x, rate, subtype="VORBIS")
        decoded, sr = sf.read(path)
        assert sr == rate and decoded.ndim == 1 and .005 < decoded.std() and np.abs(decoded).max() < 1, (path.name, decoded.std(), np.abs(decoded).max())
        paths.append(f"sounds/mutant/{path.stem}")
    return {"category": "hostile", "sounds": paths}


if __name__ == "__main__":
    path = root / "sound_definitions.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    for args in [("step", .42, 4, .7), ("servo", .6, 3, .3), ("clang", .8, 4, .62), ("cannon", 1.1, 3, .74),
                 ("turret", .2, 4, .5), ("saw", 1.0, 2, .4), ("steam", 1.0, 3, .42), ("alarm", .8, 1, .4),
                 ("charge", 1.6, 1, .5), ("roar", 1.6, 2, .7), ("shutdown", 2.6, 1, .6)]:
        data["sound_definitions"]["infected.mutant.golem_" + args[0]] = render(*args)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
