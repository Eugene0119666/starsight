"""Build an editable glTF concept of the Castle Bytham hall. Units are metres."""
from pathlib import Path
import random

import numpy as np
import trimesh as tm
from trimesh.visual.material import PBRMaterial

scene = tm.Scene()
rng = random.Random(32)
materials = {}


def add(name, mesh, color, metal=0.0, rough=0.8):
    key = (color, metal, rough)
    if key not in materials:
        materials[key] = PBRMaterial(
            name=color, baseColorFactor=[int(color[i:i+2], 16) for i in (0, 2, 4)] + [255],
            metallicFactor=metal, roughnessFactor=rough, doubleSided=True,
        )
    mesh.visual = tm.visual.TextureVisuals(material=materials[key])
    scene.add_geometry(mesh, node_name=name, geom_name=name)


def box(name, center, size, color):
    mesh = tm.creation.box(size)
    mesh.apply_translation(center)
    add(name, mesh, color)


def beam(name, a, b, width, depth, color):
    a, b = np.array(a), np.array(b)
    direction = b - a
    mesh = tm.creation.box([width, depth, np.linalg.norm(direction)])
    mesh.apply_transform(tm.geometry.align_vectors([0, 0, 1], direction))
    mesh.apply_translation((a + b) / 2)
    add(name, mesh, color)


def sphere(name, center, radii, color, metal=0):
    mesh = tm.creation.icosphere(subdivisions=2)
    mesh.apply_scale(radii)
    mesh.apply_translation(center)
    add(name, mesh, color, metal, 0.26 if metal else 0.8)


wall, trim, timber = 'ecd79e', 'e3bf7c', '754623'
floor = ['d3a45c', 'd7a762', 'd0a15b', 'd8ab66', 'd4a15a', 'cc9b55']
box('Floor foundation', (0, -.095, 0), (8.4, .13, 14.5), floor[0])
for col in range(56):
    x = (col - 27.5) * .15
    joints = sorted([-7.25, 7.25] + [z + (col % 4) * .32 for z in np.arange(-6.9, 6.5, 2.05)])
    for row, (a, b) in enumerate(zip(joints, joints[1:])):
        box(f'Floorboard {col}-{row}', (x, -.025, (a+b)/2), (.149, .05, b-a-.002), rng.choice(floor))

for i, x in enumerate([-3.07, -2.68, 2.68, 3.07]):
    box(f'Court sideline {i}', (x, .002, .32), (.036, .003, 12.85), 'fff1ca')
for i, z in enumerate([-6.1, -4.9, -.22, 2.36, 5.6, 6.74]):
    box(f'Court cross line {i}', (0, .003, z), (6.17, .003, .036), 'fff1ca')
box('Court centre service line', (0, .003, -3.15), (.036, .003, 5.9), 'fff1ca')

# Segment the side walls around window and doorway openings.
for side, openings in [(-1, [(-3.3, -2.22, 1.05, 2.64), (.0, 1.22, 1.05, 2.68), (3.28, 4.54, 1.05, 2.68)]),
                       (1, [(-4.78, -4.12, 0, 2.12), (1.35, 2.45, 0, 2.6)])]:
    x = side * 4.25
    cuts = sorted([-7.25, 7.25] + [edge for opening in openings for edge in opening[:2]])
    for i, (a, b) in enumerate(zip(cuts, cuts[1:])):
        opening = next((o for o in openings if o[0] == a and o[1] == b), None)
        spans = [(0, 3.65)] if opening is None else [(0, opening[2]), (opening[3], 3.65)]
        for j, (lo, hi) in enumerate(spans):
            if hi > lo:
                box(f'Side wall {side} panel {i}-{j}', (x, (lo+hi)/2, (a+b)/2), (.19, hi-lo, b-a), wall)
        if not opening or opening[2] > .8:
            box(f'Side skirting {side}-{i}', (side*4.145, .13, (a+b)/2), (.06,.26,b-a), 'f4e4bf')
            box(f'Side dado {side}-{i}', (side*4.13, .83, (a+b)/2), (.065,.14,b-a), trim)
    for i, (a,b,lo,hi) in enumerate(openings):
        z = (a+b)/2
        if side == -1:
            box(f'Window {i} glazing', (-4.31,(lo+hi)/2,z), (.04,hi-lo,b-a), 'c9dce0')
            for j, y in enumerate([lo, (lo+hi)/2, hi]):
                box(f'Window {i} horizontal sash {j}', (-4.23,y,z),(.1,.055,b-a+.07),'faf2d8')
            for j, edge in enumerate([a,z,b]):
                box(f'Window {i} vertical sash {j}',(-4.23,(lo+hi)/2,edge),(.1,hi-lo,.05),'faf2d8')
            box(f'Window {i} sill',(-4.126,lo-.06,z),(.28,.08,b-a+.16),'fff1cb')
            beam(f'Curtain rod {i}',(-4.04,hi+.095,a-.17),(-4.04,hi+.095,b+.17),.034,.034,timber)
            for j, edge in enumerate([a,b]):
                for k in range(8):
                    color = ['77513b','92754b','5e6248','b08b5e'][k%4]
                    box(f'Window curtain {i}-{j}-{k}',(-4.02 + .026*(k%2),(lo+hi)/2,edge+(k-3.5)*.034),
                        (.07,hi-lo+.13,.04),color)
        else:
            box(f'Recess {i} back',(4.62,hi/2,z),(.12,hi,b-a), 'be9e61')
            for j, edge in enumerate([a,b]):
                box(f'Recess {i} reveal {j}',(4.38,hi/2,edge),(.49,hi,.08),wall)

def gable(name, z, color):
    vertices = [[-4.25,3.65,z], [4.25,3.65,z], [0,6.05,z]]
    add(name, tm.Trimesh(vertices=vertices, faces=[[0,1,2]], process=False), color)

box('Inferred rear wall', (0,1.825,7.32),(8.6,3.65,.15),wall)
box('Rear dado',(0,.83,7.22),(8.4,.14,.07),trim)
box('Rear skirting',(0,.13,7.22),(8.4,.26,.07),'f4e4bf')
gable('Rear gable',7.32,wall)
gable('Stage timber gable',-7.17,'a96735')
for i in range(55):
    x=(i-27)*.152
    h=2.4*(1-abs(x)/4.25)
    box(f'Stage gable board {i}',(x,3.65+h/2,-7.142),(.145,h,.045),rng.choice(['a96b39','ae713c','a56636']))
box('Stage end wall', (0,1.82,-7.34),(8.6,3.64,.16),wall)

for side in [-1,1]:
    for i in range(72):
        z=(i-35.5)*.201
        start = np.array([side*4.30, 3.72, z])
        end = np.array([0, 6.15, z])
        pitch = (end-start)/np.linalg.norm(end-start)
        span = np.array([0, 0, 1])
        across = np.cross(span, pitch)
        transform = np.eye(4)
        transform[:3, :3] = np.column_stack([span, pitch, across])
        transform[:3, 3] = (start+end)/2
        decking = tm.creation.box([.202, np.linalg.norm(end-start), .07], transform=transform)
        add(f'Roof decking {side}-{i}', decking, rng.choice(['734321','7b4824','834d2a','694023']))
    for i in range(31):
        z=(i-15)*.48
        beam(f'Roof rafter {side}-{i}',(side*4.19,3.58,z),(0,6.00,z),.09,.15,timber)
beam('Ridge beam',(0,6,-7.24),(0,6,7.24),.16,.19,'693d22')
for i,z in enumerate([-5.65,-2.8,.12,3.1,6.1]):
    beam(f'Truss tie {i}',(-4.12,3.68,z),(4.12,3.68,z),.20,.25,timber)
    for side in [-1,1]:
        beam(f'Truss principal {i}-{side}',(side*4.13,3.64,z),(0,5.99,z),.19,.23,timber)
        beam(f'Truss brace {i}-{side}',(side*2.44,3.72,z),(side*.6,5.51,z),.09,.13,'9c6e3c')
    beam(f'Truss king rod {i}',(0,3.68,z),(0,5.84,z),.035,.035,'a6845d')
for i,z in enumerate([-4.7,-1.8,1.42,4.95]):
    for side in [-1,1]:
        x=side*2.33
        box(f'Fluorescent housing {i}-{side}',(x,4.63,z),(.13,.065,1.49),'ddd0a9')
        box(f'Fluorescent diffuser {i}-{side}',(x,4.58,z),(.08,.042,1.42),'fff8df')

box('Stage deck',(0,.34,-6.65),(3.98,.68,1.34),'93603a')
box('Stage fascia',(0,.36,-5.956),(4.01,.67,.09),'aa7949')
for side in [-1,1]:
    box(f'Proscenium post {side}',(side*1.95,2.05,-6.89),(.18,2.94,.22),'975a31')
    x=side*2.83
    box(f'Door frame {side}',(x,1.07,-7.15),(.94,2.14,.17),'b88c54')
    box(f'Door leaf {side}',(x,1.035,-7.052),(.805,2.03,.06),'cda267')
    sphere(f'Door knob {side}',(x+side*.29,1.04,-7.003),(.034,.034,.026),'6b553e',.75)
    box(f'Exit sign {side}',(x,2.27,-7.04),(.41,.125,.06),'366b43')
    box(f'Exit sign white marking {side}',(x,2.27,-7),(.25,.026,.009),'f4f4de')
    box(f'Wall speaker {side}',(side*3.38,2.95,-7.03),(.49,.66,.34),'272321')
    box(f'Speaker grille {side}',(side*3.38,2.95,-6.852),(.42,.57,.025),'383535')
box('Proscenium header',(0,3.48,-6.89),(4.08,.27,.26),'975a31')
box('Gable emblem plaque',(0,3.79,-7.075),(.44,.42,.044),'856a4f')
for i,(x,h) in enumerate([(-.14,.24),(0,.55),(.14,.31)]):
    box(f'Emblem tower {i}',(x,3.87+h/2,-7.04),(.065,h,.045),'aa9774')
    box(f'Emblem tower cap {i}',(x,3.88+h,-7.035),(.088,.026,.055),'c3aa80')
box('Stage dark backing',(0,2.04,-7.05),(3.76,2.69,.05),'221318')
for side in [-1,1]:
    vertices, faces = [], []
    for i in range(121):
        x = side * (.08 + 1.79*i/120)
        phase = i * np.pi / 5
        for j in range(9):
            y = .69+2.65*j/8 + .055*np.cos(phase)*(1-j/8)**7
            z = -6.76 + .073*np.sin(phase)*(1.1-j/32)
            vertices.append([x,y,z])
        if i:
            for j in range(8):
                k = 9*(i-1)+j
                faces.extend([[k,k+9,k+10],[k,k+10,k+1]])
    add(f'Pleated red stage curtain {side}',tm.Trimesh(vertices=vertices,faces=faces,process=False),'742629',rough=.92)
for i in range(11):
    x=(i-5)*.22
    beam(f'Stage light can {i}',(x,3.63,-3.96),(x,3.72,-4.12),.105,.13,'4e4640')
    sphere(f'Stage light lens {i}',(x,3.61,-3.93),(.051,.052,.025),'d0ad68',.45)
beam('Stage lighting bar',(-1.38,3.58,-4.12),(1.38,3.58,-4.12),.045,.045,'33302c')
for x in [-1.25,1.25]:
    beam(f'Lighting bar suspension {x}',(x,3.58,-4.12),(x,5.15,-4.12),.018,.018,'4b4035')
beam('Disco ball suspension',(0,5.7,1.8),(0,4.45,1.8),.018,.018,'716252')
sphere('Disco mirror ball',(0,4.34,1.8),(.137,.137,.137),'c0b5a2',.94)

for i,z in enumerate([-2.52,2.15]):
    box(f'Wall heater {i}',(-4.08,.36,z),(.22,.43,.79),'856440')
    box(f'Heater front panel {i}',(-3.953,.37,z),(.033,.31,.68),'b79559')
    for j in range(4):
        box(f'Heater vent {i}-{j}',(-3.927,.44+j*.026,z),(.015,.009,.53),'5b4835')

box('Noticeboard frame',(4.123,2.08,3.35),(.085,1.14,1.89),'9e7445')
box('Noticeboard cork',(4.073,2.08,3.35),(.026,1.06,1.81),'bb945d')
for i,(z,y,w,h) in enumerate([(3.66,2.42,.25,.28),(4.06,2.36,.21,.30),(4.52,2.48,.31,.22),
                                (4.85,2.34,.18,.27),(3.91,1.89,.23,.22),(4.40,1.89,.20,.24),(4.78,1.80,.33,.16)]):
    z -= .93
    box(f'Pinned notice paper {i}',(4.049,y,z),(.016,h,w),'f1e4c3')
    box(f'Printed notice heading {i}',(4.038,y+h*.28,z),(.004,.023,w*.69), 'a25140' if i<4 else '706647')
    for j in range(3):
        box(f'Printed notice rule {i}-{j}',(4.037,y-j*.027,z),(.004,.008,w*(.65-j*.07)),'a59a7d')
box('Folding table top',(3.66,.77,.63),(.70,.064,.92),'a97d4e')
box('Tablecloth top',(3.66,.811,.63),(.73,.026,.95),'eee2be')
for i,z in enumerate([.22,1.04]):
    beam(f'Table crossed leg {i}A',(3.36,.03,z),(3.94,.75,z),.048,.048,'795738')
    beam(f'Table crossed leg {i}B',(3.94,.03,z),(3.36,.75,z),.048,.048,'795738')
box('Tablecloth drape',(3.285,.718,.63),(.027,.187,.94),'ded2ac')
box('Open sign',(3.87,1.04,.56),(.047,.42,.36),'d4bd88')
box('Open sign arrow shaft',(3.834,.966,.56),(.013,.02,.15),'51422e')
for i in [-1,1]:
    beam(f'Arrow head {i}',(3.824,.966,.651),(3.824,.966+i*.04,.603),.014,.014,'51422e')
box('Waste bin',(3.85,.27,1.28),(.36,.54,.35),'403831')
box('Waste bin rim',(3.85,.55,1.28),(.39,.04,.38),'302c27')

# Record the reference viewpoint in the editable export.
eye = np.array([.72,1.55,6.99])
target = np.array([-.20,2.36,-6.9])
back = eye-target
back /= np.linalg.norm(back)
right = np.cross([0,1,0],back)
right /= np.linalg.norm(right)
camera = np.eye(4)
camera[:3,:3] = np.column_stack([right,np.cross(back,right),back])
camera[:3,3] = eye
scene.camera = tm.scene.cameras.Camera(fov=(72,55),resolution=(960,720))
scene.camera_transform = camera
out = Path(__file__).with_name('Castle Bytham Hall.glb')
out.write_bytes(scene.export(file_type='glb'))
print(f'{out.name}: {len(scene.geometry)} editable meshes, {out.stat().st_size:,} bytes')
