/** Authored control only. Never imports the upstream experiment or a submitted .blend/Python file. */
export const BLENDER_CONTROL = `import bpy, json, math, os, sys
from mathutils import Vector
root = sys.argv[sys.argv.index('--') + 1]
assert bpy.app.version[0] == 5, 'Blender 5 required'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0))
obj = bpy.context.object
obj.name = 'ContributionReadinessCube'
mat = bpy.data.materials.new('ControlMaterial')
mat.diffuse_color = (0.08, 0.45, 0.7, 1)
obj.data.materials.append(mat)
bpy.ops.object.camera_add(location=(3, -4, 3))
cam = bpy.context.object
cam.rotation_euler = (Vector((0, 0, 0)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
bpy.context.scene.camera = cam
bpy.ops.object.light_add(type='AREA', location=(2, -2, 4))
bpy.context.object.data.energy = 500
bpy.context.object.data.shape = 'DISK'
bpy.context.object.data.size = 4
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 8
scene.render.resolution_x = 128
scene.render.resolution_y = 128
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = os.path.join(root, 'control.png')
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(root, 'control.blend'), compress=False)
bpy.ops.render.render(write_still=True)
bpy.ops.export_scene.gltf(filepath=os.path.join(root, 'control.glb'), export_format='GLB')
bpy.ops.wm.open_mainfile(filepath=os.path.join(root, 'control.blend'), load_ui=False)
blend_objects = sum(1 for x in bpy.context.scene.objects if x.type == 'MESH')
assert blend_objects > 0, 'Saved scene could not be reopened'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(root, 'control.glb'))
meshes = [x for x in bpy.context.scene.objects if x.type == 'MESH']
vertices = sum(len(x.data.vertices) for x in meshes)
assert meshes and vertices >= 8, 'GLB did not reopen with the control geometry'
with open(os.path.join(root, 'blender-control.json'), 'w', encoding='utf-8') as f:
    json.dump({'schema_version': 1, 'blender_version': bpy.app.version_string, 'engine': 'CYCLES', 'device': 'CPU', 'render_width': 128, 'render_height': 128, 'blend_reopened_meshes': blend_objects, 'glb_reopened_meshes': len(meshes), 'glb_reopened_vertices': vertices}, f)
`;
