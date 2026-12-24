"""Render the Mutant Enderman's voice and void sounds and merge them into sound_definitions.json.

Separate from render_audio.py so the other characters' samples stay byte-identical. Samples are authored at their
final pitch: enderman.js plays them near pitch 1. Nothing can stop a playing sound in Bedrock, so the beam and the
vortex are one loop long and get retriggered.
Optional authoring dependencies: numpy, scipy, soundfile.   --preview FILE also writes all of them into one clip.
"""
from pathlib import Path
import json, sys, zlib
import numpy as np
import soundfile as sf
from scipy.signal import butter, fftconvolve, sosfilt

root = Path(__file__).resolve().parents[1] / "addon/Enhanced Mutant Creatures RP/sounds"
rate, tau = 44100, 2*np.pi
# name: seconds, variations, peak level
BANK = {"scream": (1.5, 3, .8), "roar": (2.7, 2, .88), "growl": (1.35, 3, .62), "idle": (1.7, 4, .42), "effort": (.6, 4, .6),
        "hurt": (.6, 4, .66), "pain": (1.15, 3, .74), "death": (3.6, 1, .85), "step": (.45, 4, .5), "swing": (.42, 4, .42),
        "hit": (.4, 4, .66), "slam": (1.1, 3, .85), "warp_out": (.55, 2, .6), "warp_in": (.7, 2, .64), "charge": (1.3, 1, .5),
        "blast": (.8, 2, .72), "bolt": (.32, 3, .46), "burst": (1.1, 3, .78), "beam_start": (1.1, 1, .8), "beam": (1.15, 1, .6),
        "pull": (1.2, 1, .6), "push": (1.0, 2, .8), "vortex": (1.35, 1, .6), "nova": (2.6, 1, .9), "guard": (.4, 3, .55),
        "shatter": (1.0, 2, .75), "sizzle": (.8, 2, .5)}


def render(name, length, count, level):
    paths = []
    for i in range(count):
        rng = np.random.default_rng(zlib.crc32(f"ender_{name}_{i}".encode()))  # every sample can be retuned on its own
        t = np.arange(round(rate*length)) / rate
        u, tune = t/length, rng.uniform(.93, 1.07)

        def band(x, lo, hi, order=2):
            return sosfilt(butter(order, [lo, hi], fs=rate, btype="band", output="sos"), x)

        def unit(x):
            return x / (x.std() + 1e-9)

        def noise(lo, hi):
            return unit(band(rng.normal(size=len(t)), lo, hi))

        def tone(f):
            return np.sin(tau*np.cumsum(f + t*0)/rate)

        def decay(start, seconds):
            return np.exp(-np.maximum(t-start, 0)/seconds) * (t >= start)

        def swell(attack, release):
            return np.minimum(1, t/attack)**1.5 * np.minimum(1, (length-t)/release)

        def wander(speed, depth):  # slow random drift around 1
            n = max(3, int(length*speed)+2)
            return 1 + depth*np.interp(u*(n-1), np.arange(n), rng.uniform(-1, 1, n))

        def throat(f, vowels, rasp=.5, breath=.35):
            """Two detuned rough voices through moving formants: `vowels` is a list of (F1, F2, F3)."""
            f = f*wander(9, .035)*wander(30, .012)
            src = 0
            for detune, gain in ((1, 1), (1.493, .4), (.5, .7)):
                phase = np.cumsum(f*detune*tune)/rate
                src = src + gain*(2*(phase % 1) - 1)
            src = src*(1 + rasp*np.sign(tone(f*.5))*.5 + rasp*.5*noise(30, 90)) + breath*.5*noise(300, 5000)
            x, n = 0, len(vowels)
            for k, formants in enumerate(vowels):
                weight = np.clip(1 - np.abs(u*(n-1) - k), 0, 1) if n > 1 else 1
                for q, (c, g) in enumerate(zip(formants, (1, .75, .45))):
                    x = x + weight*g*unit(band(src, c*(.86-.02*q), c*(1.16+.02*q)))
            return unit(x + .35*unit(band(src, 45, 240)))

        def hall(x, seconds, wet):  # dark reverberation
            n = round(rate*seconds)
            tail = band(rng.normal(size=n), 120, 2600)*np.exp(-np.arange(n)/rate/(seconds/5))
            return x + wet*unit(fftconvolve(x, tail)[:len(t)])*x.std()

        def warble(x, f, depth):  # ring modulation: the otherworldly part
            return x*(1 - depth + depth*tone(f))

        AH, OH, EE, UH = (780, 1250, 2600), (480, 850, 2350), (330, 2100, 3000), (560, 1050, 2250)
        if name == "scream":
            f = 205 + 190*np.sin(np.pi*np.minimum(1, u*1.5))**1.2 - 70*u
            x = throat(f, [UH, AH, AH, OH], .75, .6)*swell(.09, .75)
            x = hall(warble(x, 71*tune, .35) + .3*noise(1800, 5200)*swell(.2, .8), .9, .35)
        elif name == "roar":
            f = 82 + 64*np.sin(np.pi*np.minimum(1, u*1.35))**.8 - 22*u
            x = throat(f, [OH, AH, AH, UH, OH], .95, .6)*swell(.16, 1.3)
            x += .45*throat(2.51*f, [AH, EE, AH], .7, .3)*np.sin(np.pi*np.minimum(1, u*1.25))**2
            x = hall(warble(x, 37*tune, .3) + .5*tone(41*tune)*swell(.3, 1.4), 1.3, .4)
        elif name == "growl":
            f = 58 + 22*np.sin(np.pi*u) + 8*tone(5.2)
            x = hall(warble(throat(f, [UH, OH, UH], 1, .5), 23*tune, .4)*swell(.12, .5), .7, .3)
        elif name == "idle":  # throat clicks sliding into a backwards murmur
            f = 78 + 34*np.sin(tau*(1.1+.5*rng.random())*u + rng.uniform(0, 6))
            x = .8*warble(throat(f, [UH, EE, OH, UH], .5, .7), 47*tune, .5)*np.sin(np.pi*np.clip((u-.25)/.75, 0, 1))**1.4
            for k in range(rng.integers(5, 9)):
                at = .05 + k*rng.uniform(.045, .07)
                x += (.9*noise(700, 2600) + .7*tone(190*tune))*decay(at, .009)
            x = hall(x, .8, .4)
        elif name == "effort":
            f = 128 - 58*u
            x = throat(f, [AH, UH], .9, .9)*np.minimum(1, t/.02)*np.exp(-t/.17)
            x = hall(x, .4, .25)
        elif name == "hurt":
            f = 250*np.exp(-t/.28) + 95
            x = hall(warble(throat(f, [AH, EE, UH], .8, .5), 83*tune, .4)*np.minimum(1, t/.012)*np.exp(-t/.19), .5, .3)
        elif name == "pain":
            f = 175 + 110*np.exp(-((u-.18)/.16)**2) - 85*u
            x = hall(warble(throat(f, [AH, AH, OH], 1, .6), 59*tune, .35)*swell(.03, .8), .8, .35)
        elif name == "death":  # a scream that falls apart and is dragged under
            f = 60 + 235*(1-u)**1.4*wander(9, .16)
            x = throat(f, [AH, AH, EE, OH, UH], .95, .6)*(1-u)**.7*np.minimum(1, t/.04)
            x *= 1 - .75*np.clip((u-.35)*2, 0, 1)*(np.sin(tau*np.cumsum(13-9*u)/rate) > .1)
            x = hall(x + .5*tone(120*(1-u)**2 + 28)*np.sin(np.pi*u), 1.5, .5)
        elif name == "step":
            x = tone(52*tune + 70*np.exp(-t/.02))*decay(0, .1) + .5*noise(90, 420)*decay(0, .05)
            x += .22*noise(1400, 4200)*decay(.008, .02) + .16*warble(noise(300, 900), 55, .8)*decay(.05, .1)
        elif name == "swing":
            c = np.sin(np.pi*u)**2.2
            x = noise(260, 900)*c + .5*noise(900, 3200)*np.roll(c, round(.03*rate)) + .3*warble(noise(200, 700), 90*tune, .9)*c
        elif name == "hit":
            x = 1.1*tone(64*tune + 130*np.exp(-t/.014))*decay(0, .09) + .9*noise(180, 1500)*decay(0, .03)
            x += .5*noise(1500, 5500)*decay(.004, .012) + .25*noise(400, 1200)*decay(.03, .05)
        elif name == "slam":
            x = 1.4*tone(34*tune + 105*np.exp(-t/.04))*decay(0, .3) + noise(50, 380)*decay(0, .16) + .6*noise(500, 4200)*decay(0, .035)
            for at in rng.uniform(.08, .6, 9):  # falling rubble
                x += rng.uniform(.08, .22)*noise(350, 2400)*decay(at, .02)
            x = hall(x, .8, .22)
        elif name in ("warp_out", "warp_in"):
            v = 1-u if name == "warp_in" else u  # leaving sweeps up and is cut off, arriving drops out of nothing
            f = 130 + 900*v**2.2
            x = warble(.6*tone(f*tune) + .4*tone(1.51*f*tune) + .2*noise(500, 3800), 31 + 90*v, .6)
            x *= v**1.3*np.minimum(1, (length-t)/.05) if name == "warp_out" else np.exp(-t/.16)*np.minimum(1, t/.004)
            x += .9*tone(48*tune + 60*np.exp(-t/.03))*(decay(0, .16) if name == "warp_in" else decay(length*.86, .05))
            x = hall(x, .6, .35)
        elif name == "charge":
            x = tone(48 + 190*u**2)*(.25+u) + .5*warble(tone(96 + 420*u**2), 9 + 30*u, .8)*u + .45*noise(300, 2400)*u**2
            x *= swell(.15, .09)
        elif name == "blast":
            x = 1.1*tone(60*tune + 420*np.exp(-t/.05))*decay(0, .2) + .6*warble(noise(300, 2600), 64*tune, .7)*decay(0, .16)
            x = hall(x + .7*noise(700, 5000)*decay(0, .02), .7, .3)
        elif name == "bolt":
            x = tone(210*tune + 1150*np.exp(-t/.035))*decay(0, .06) + .45*warble(noise(900, 5200), 120, .7)*decay(0, .04)
        elif name == "burst":
            x = 1.2*tone(42*tune + 160*np.exp(-t/.05))*decay(0, .26) + .9*noise(70, 700)*decay(0, .16)
            x += .6*warble(noise(700, 4200), 47*tune, .6)*decay(.01, .12)
            x = hall(x, .9, .35)
        elif name in ("beam", "beam_start"):
            f = 98*tune if name == "beam" else 98*tune + 330*np.exp(-t/.09)
            hum = np.tanh(4*tone(f) + .8) + .8*np.tanh(3*tone(f*1.505) + .6) + .6*tone(f*4.02 + 9*tone(6)) + .4*tone(f*6.03 + 14*tone(6))
            x = hum*(1 + .3*noise(18, 60)) + .55*warble(noise(500, 4200), 38, .5)
            if name == "beam":
                x *= np.clip(t/.13, 0, 1)*np.clip((length-t)/.15, 0, 1)  # neighbours cross-fade: retriggered every 20 ticks
            else:
                x = (x + 1.6*throat(150 - 50*u, [AH, AH, OH], 1, .5) + 1.5*tone(40 + 130*np.exp(-t/.05))*decay(0, .2))*swell(.01, .35)
        elif name == "pull":  # reversed impact
            r = 1-u
            x = (noise(150, 1400) + .8*tone(230 - 150*r**2) + .4*warble(noise(1200, 4200), 27, .8))*np.exp(-r*3.2)
            x *= np.minimum(1, (length-t)/.04)*np.minimum(1, t/.1)
        elif name == "push":
            x = 1.4*tone(38*tune + 170*np.exp(-t/.06))*decay(0, .28) + noise(120, 1300)*decay(0, .2) + .4*noise(1300, 5200)*decay(0, .08)
            x = hall(x, .8, .3)
        elif name == "vortex":
            f = 63 + 16*np.sin(tau*2*u)
            x = (np.tanh(1.8*tone(f)) + .5*tone(1.5*f))*.8 + noise(180, 1100)*(.55 + .45*np.sin(tau*3*u)) + .3*warble(noise(1100, 3800), 17, .9)
            x *= np.clip(t/.14, 0, 1)*np.clip((length-t)/.15, 0, 1)
        elif name == "nova":
            x = 1.7*tone(27 + 190*np.exp(-t/.07))*decay(0, .75) + 1.1*noise(40, 420)*decay(0, .42) + .8*noise(500, 5200)*decay(0, .06)
            x += .5*warble(noise(250, 1900), 29, .7)*decay(.05, .55) + .35*tone(92 + 210*np.exp(-t/.5))*decay(.04, .6)
            x = hall(x, 1.8, .45)
        elif name == "guard":  # ancient-debris plates
            x = sum(tone(235*tune*r)*decay(0, .11/r**.7)/r**.6 for r in (1, 1.71, 2.42, 3.9, 5.2))*.5
            x += .9*noise(200, 1600)*decay(0, .025) + .8*tone(75*tune)*decay(0, .08)
        elif name == "shatter":
            x = noise(300, 5200)*decay(0, .06) + 1.1*tone(58*tune)*decay(0, .16)
            for at in np.sort(rng.uniform(.01, .55, 14)):
                x += .28*(1-at)*(tone(rng.uniform(500, 2100)) + noise(1500, 5500))*decay(at, .028)
            x = hall(x, .6, .25)
        elif name == "sizzle":
            x = noise(1700, 7800)*(1 + .5*noise(8, 40))*swell(.02, .55) + .3*noise(500, 1500)*swell(.02, .4)
        else:
            raise KeyError(name)
        x = np.tanh(1.3*x/np.percentile(np.abs(x), 99.5))
        x = sosfilt(butter(2, 28, fs=rate, btype="high", output="sos"), x)
        x *= np.minimum(1, t/.002)*np.minimum(1, (length-t)/.03)
        x *= level/np.abs(x).max()
        path = root / f"mutant/ender_{name}_{i+1}.ogg"
        sf.write(path, x, rate, subtype="VORBIS")
        decoded, sr = sf.read(path)
        assert sr == rate and decoded.ndim == 1 and .01 < decoded.std() and np.abs(decoded).max() < 1, (path.name, decoded.std(), np.abs(decoded).max())
        paths.append(f"sounds/mutant/{path.stem}")
    return {"category": "hostile", "sounds": paths}


if __name__ == "__main__":
    path = root / "sound_definitions.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    for name, args in BANK.items():
        data["sound_definitions"]["infected.mutant.ender_" + name] = render(name, *args)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    if "--preview" in sys.argv:
        out = []
        for name in BANK:
            out += [sf.read(root / f"mutant/ender_{name}_1.ogg")[0], np.zeros(rate//2)]
        sf.write(sys.argv[sys.argv.index("--preview")+1], np.concatenate(out), rate)
