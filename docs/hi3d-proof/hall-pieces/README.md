# Village hall pieces from Hi3D (not used)

**Status:** a record only. On 6 Dec 2026 the two pieces below were quoted through the app's Hi3D connection (45 credits each) and then cancelled with nothing spent: the team chose to model the whole hall in code instead (PR 10, `components/venue-kit-3d.ts`). The pictures and prompts are kept in case Hi3D pieces are tried later.

The Village hall look (`lib/venue-kit.ts`) draws the floor, walls, roof and trusses in code at the measured size. Hi3D makes the two pieces that carry the hall's look, and the app sizes each one to its place.

| Piece | Input picture | Where it goes |
| --- | --- | --- |
| Stage end wall | `stage-end-input.jpg`: the end wall below the gable, straightened from the hall photo | Across the far end, from the floor to the gable beam |
| Window with curtains | `window-input.jpg`: the first left window with its curtains, straightened and cropped to the curtains' outer edges | One per bay on the left wall |

The trusses stay in code: they are plain beams, and Hi3D's own guidance says it does not control exact structure.

## Prompts (Image to 3D, v3.0 quality, model with texture, PBR, private)

Stage end wall:

> One wall piece: the end wall of a community hall, below the roof line. A recessed stage in the middle behind two dark red velvet curtains, slightly parted, in a varnished timber frame with a timber stage front below. One plain timber door on each side, with a small exit sign and a black speaker above each door. Cream plastered wall. A flat back and a front facing the camera. A thin, solid wall with the stage set back into it. Nothing in front of the wall.

Window with curtains:

> One window unit to hang on a wall: a white wooden two-pane sash window (one upper and one lower pane) in a deep white reveal, with patterned brown and gold curtains hanging from a rod on each side. A flat back, shallow depth, front facing the camera. No wall around it.

Both pictures were made from the hall photo by straightening (perspective correction) and a light colour correction. No AI image step.
