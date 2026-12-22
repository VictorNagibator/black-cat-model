# Black cat

An interactive 3D model of black Scottish Fold cat, Chernushka, that runs in the browser.
Everything is built procedurally with [Three.js](https://threejs.org/): no external models, no build step.

**Live demo:** https://victornagibator.github.io/black-cat-model/

![Chernushka](docs/chernushka.jpg)

## Features

- **Poses:** stand, sit, loaf, sphinx, lie on side, sleep curled up, belly up.
- **Actions:** sniff a sock (with a flehmen face), yawn, meow, blep, wash, stretch.
- **Interactions:** pet her (hold and drag on the head or back, she purrs), boop the nose, rub the belly when she lies belly up, don't touch the tail.
- **Games:** laser pointer (she stalks and pounces) and a toy mouse.
- Follows the cursor with her eyes, blinks, breathes and lives her own life when idle.
- Glossy black coat made of thousands of strands, a real walk and trot with paws planted on the shaggy rug.
- Lowers the fur and rug detail by itself if the frame rate is low.
- English / Russian UI.

## Run locally

Requires [Node.js](https://nodejs.org/) (no dependencies to install):

```bash
npm start
```

Then open http://localhost:5188. Any other static file server works too.


## Project structure

| File | Contents |
| --- | --- |
| `src/anatomy.js` | skeleton, body volumes, ears, skin mesh with weights, coat colours |
| `src/sdf.js` | distance fields and the mesher that turns the volumes into a smooth surface |
| `src/fur.js` | shell fur: strands, highlights, locks |
| `src/eyes.js` | eyes and eyelids |
| `src/cat.js` | the rig: face, mouth, whiskers, paw pads, collar, tail, applying a pose |
| `src/legs.js` | gait, foot placement and leg inverse kinematics |
| `src/poses.js` | pose library |
| `src/props.js` | rug, sock, toy mouse |
| `src/main.js` | scene, behaviour, input, UI |
| `src/i18n.js` | UI strings (English / Russian) |
| `src/audio.js` | synthesized meow, purr, boop and hiss |
| `serve.js` | tiny zero-dependency dev server |

## Acknowledgements

Thanks to [maryyywq](https://github.com/maryyywq) for the photos of the cat!
