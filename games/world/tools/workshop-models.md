# Workshop mesh sources

[The Base Mesh](https://www.thebasemesh.com/model-library) publishes these models
under [CC0](https://www.thebasemesh.com/faq). The importer reads the OBJ from
each original ZIP. Keep the file names below with underscores in place of spaces.
World supplies the finishes, scale and room placement.

- [arcade machine 01](https://www.thebasemesh.com/_files/archives/b36d2d_86f3bc05bbed4e43b635644e1eab8208.zip?dn=arcade_machine_01.zip) for the [Lua Workshop fixture](../../../computer/sdk/lua/README.md#workshop-fixture) only
- [computer screen 01](https://www.thebasemesh.com/_files/archives/b36d2d_fbe999d4182740a8b8475f1e934a3f72.zip?dn=computer_screen_01.zip)
- [fluorescent light](https://www.thebasemesh.com/_files/archives/b36d2d_6d960778ebd148e6abe86dc75d3e82cf.zip?dn=fluorescent_light.zip)
- [office desk](https://www.thebasemesh.com/_files/archives/b36d2d_af511e4da09e40b9a76c66b74d318f00.zip?dn=office_desk.zip)
- [folding chair 01](https://www.thebasemesh.com/_files/archives/b36d2d_1f44e863ec95478daae86c41752e6743.zip?dn=folding_chair_01.zip)
- [crt monitor](https://www.thebasemesh.com/_files/archives/b36d2d_f92ce6b7c6b0406db60fcb933998eba6.zip?dn=crt_monitor.zip)
- [retro computer](https://www.thebasemesh.com/_files/archives/b36d2d_18e7d72ac2ef445c8599cd8ac5c1216e.zip?dn=retro_computer.zip)
- [knurled knob dial](https://www.thebasemesh.com/_files/archives/b36d2d_a03e0fe7bf724c1ea811e248667305b0.zip?dn=knurled_knob_dial.zip)
- [vent 01](https://www.thebasemesh.com/_files/archives/b36d2d_97ecc669d61d40189ad29d71a39e1f7d.zip?dn=vent_01.zip)
- [computer keyboard 01](https://www.thebasemesh.com/_files/archives/b36d2d_9f121e70d02f4587827c3b8a62181156.zip?dn=computer_keyboard_01.zip)
- [computer mouse 01](https://www.thebasemesh.com/_files/archives/b36d2d_bd07bbfb91a2453c9f9d3f9fa35fd484.zip?dn=computer_mouse_01.zip)
- [desk lamp](https://www.thebasemesh.com/_files/archives/b36d2d_f422fe738fce45f18d8679acfa42a0a5.zip?dn=desk_lamp.zip)
- [mug](https://www.thebasemesh.com/_files/archives/b36d2d_21e46a830496421cbcb190407eb6aac0.zip?dn=mug.zip)
- [clipboard](https://www.thebasemesh.com/_files/archives/b36d2d_94983e244b2e47c4aeac659c5e9a9902.zip?dn=clipboard.zip)
- [paper pad 01](https://www.thebasemesh.com/_files/archives/b36d2d_81b38642947d4dfab14f297fa1eabd6b.zip?dn=paper_pad_01.zip)
- [filing cabinet](https://www.thebasemesh.com/_files/archives/b36d2d_2a3044407b8f482b9e74dd7622307d2d.zip?dn=filing_cabinet.zip)
- [storage shelving 01](https://www.thebasemesh.com/_files/archives/b36d2d_4f53260967f343d2bff465ab8e064784.zip?dn=storage_shelving_01.zip)
- [storage box 01](https://www.thebasemesh.com/_files/archives/b36d2d_f8e1dc41edb549098d2fc1d55ef18dc5.zip?dn=storage_box_01.zip)
- [safety helmet](https://www.thebasemesh.com/_files/archives/b36d2d_2be2c461ff2a4e49924c3591c8669168.zip?dn=safety_helmet.zip)

Run `python3 tools/import_workshop.py /path/to/zips` from World. The rack
combines the computer front, dials and vents with a custom four-port panel.
The two optical housings are original models with imported vents. Each
origin sits on the front glass with the optical axis along local +Z.
The moving plugs, leads and signal lights belong to the running scene.

## Finishes

Each connected part names a file in [data/materials](../data/materials).
Edit the finish and rebake World to change every instance. Rerun the OBJ
importer only when changing the mesh or the assignment of finishes to parts.

| Example                                         | Recipe            | Surface detail                                               |
| ----------------------------------------------- | ----------------- | ------------------------------------------------------------ |
| [Worktop](../data/materials/worktop.fmat)       | `wood_grain`      | Fibres along the local U axis, growth rings and rubbed areas |
| [Chair](../data/materials/canvas_teal.fmat)     | `woven_cloth`     | Warp, weft and fading                                        |
| [Drawers](../data/materials/cabinet_steel.fmat) | `painted_steel`   | Scuffs and exposed metal                                     |
| [CRT](../data/materials/aged_ivory.fmat)        | `moulded_plastic` | Fine stipple and polish                                      |

`detail.uv_scale` increases the frequency of the pattern. The importer uses
one UV unit per model metre before placement scale. It projects each face
along its dominant axis, so the grain may change direction around a bevel.
`detail.wear` ranges from 0 to 1 and controls procedural variation.
For static FBMD models with nonzero wear, the room compiler measures
distances to exposed edges, contact seams and supporting faces in metres.
The same intersection test drives brush finishes. A join in the UVs or
a diagonal on a flat panel does not count as an exposed edge. The compiler
uses the placed triangles themselves, including separate hardware and
neighbouring models. It never uses the solid collision proxy as a wear mask.

Keep the map object's `id` stable when moving it. The ID varies chip
patterns between copies while the mesh UVs keep them on the part. Set
`detail.wear` to zero to skip the mask on an unworn finish. Such a model
can still leave a contact mark on its neighbour.

### What gets baked

The OBJ import sets the physical dimensions and material slots. For example,
the cabinet has 2 mm of clearance on each horizontal drawer edge. This gap
belongs in the model and remains visible even with wear disabled.

The room compiler projects a second set of UVs onto the triangles. It packs
matching patches once and stores the nearest feature type and distance
(up to 63 mm) in one byte per texel in the FBRA room. A UV boundary can
duplicate a vertex. It never adds a triangle or changes collision. Narrow
features and simultaneous contacts are approximate.

At load time the player expands the mask into edge, contact and foot
channels for filtered sampling. Bento combines them with grain, paint,
roughness and exposed metal at the pixel. Lighting stays independent.
The preview retains the bake across edits with identical model and support
geometry. Moving a model or changing its support requires a fresh bake.
This describes the current placement, with no accumulated use history.
Brush paint strokes and live CSG still use the editable room document.
Model painting is outside this importer.
