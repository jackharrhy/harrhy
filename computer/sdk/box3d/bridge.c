/* Caller supplies metres, seconds and a private heap. All geometry is copied.
 * Keep Box3D's by-value structs and generated IDs on the C side of the ABI. */
#include "box3d/box3d.h"
#include <stdlib.h>
#ifdef __wasm__
#include <fb_libc.h>
extern void fb_libc_set_heap(void *, size_t);

/* Box3D asks for 32 byte alignment even in the scalar solver. */
static void *allocate(size_t size, int32_t alignment) {
    void *p = malloc(size + alignment - 1 + sizeof(void *));
    if (!p) __builtin_trap();
    uintptr_t start = (uintptr_t)p + sizeof(void *);
    void **aligned = (void **)((start + alignment - 1) & -(uintptr_t)alignment);
    aligned[-1] = p;
    return aligned;
}
static void release(void *p, size_t size) {
    (void)size;
    free(((void **)p)[-1]);
}
#endif

static b3WorldId world;
static b3BodyId ground;
static b3MeshData *terrain;

/* Keep the two barycentric weights alongside the closest points. */
void fb_segment_distance(const b3Vec3 *a, const b3Vec3 *b, const b3Vec3 *c,
                         const b3Vec3 *d, b3SegmentDistanceResult *out) {
    *out = b3SegmentDistance(*a, *b, *c, *d);
}

/* Return the displacement and location along the cable for each contact. */
int fb_link_triangle(const b3Vec3 *a, const b3Vec3 *b, float radius,
                     const b3Vec3 *triangle, float *out) {
    b3LocalManifoldPoint points[2];
    b3LocalManifold m = {.points = points};
    b3SimplexCache cache = {0};
    b3Capsule capsule = {*a, *b, radius};
    b3CollideTriangleAndCapsule(&m, 2, triangle, &capsule, &cache);
    int count = 0;
    for (int i = 0; i < m.pointCount; ++i) {
        float depth = -points[i].separation;
        if (depth <= 0) continue;
        b3Vec3 center = b3MulAdd(points[i].point, radius - 0.5f*depth, m.normal);
        b3Vec3 edge = b3Sub(*b, *a);
        float t = b3Dot(b3Sub(center, *a), edge) / b3MaxFloat(1e-10f, b3Dot(edge, edge));
        *out++ = depth*m.normal.x;
        *out++ = depth*m.normal.y;
        *out++ = depth*m.normal.z;
        *out++ = b3ClampFloat(t, 0, 1);
        ++count;
    }
    return count;
}

static void clear_ground(void) {
    if (!B3_IS_NULL(ground)) b3DestroyBody(ground);
    if (terrain) b3DestroyMesh(terrain);
    ground = b3_nullBodyId;
    terrain = NULL;
}

void fb_rigid_close(void) {
    clear_ground();
    if (!B3_IS_NULL(world)) b3DestroyWorld(world);
    world = b3_nullWorldId;
}

void fb_rigid_open(void *memory, unsigned bytes) {
#ifdef __wasm__
    fb_libc_set_heap(memory, bytes);
    b3SetAllocator(allocate, release);
#else
    (void)memory;
    (void)bytes;
#endif
    /* Use sub-mm contact skin for machined components. */
    b3SetLengthUnitsPerMeter(0.1f);
    b3WorldDef def = b3DefaultWorldDef();
    def.gravity.y = -9.81f;
    def.workerCount = 1;
    world = b3CreateWorld(&def);
}

void fb_rigid_ground(b3Vec3 *vertices, int count) {
    clear_ground();
    if (!count) return;
    b3MeshDef mesh = {0};
    mesh.vertexCount = count;
    mesh.triangleCount = count / 3;
    mesh.vertices = vertices;
    mesh.indices = malloc(sizeof(int32_t) * count);
    for (int i = 0; i < count; ++i) mesh.indices[i] = i;
    mesh.weldVertices = true;
    mesh.weldTolerance = 0.0001f;
    mesh.identifyEdges = true;
    mesh.useMedianSplit = true;
    terrain = b3CreateMesh(&mesh, NULL, 0);
    free(mesh.indices);
    if (!terrain) return;
    b3BodyDef fixed = b3DefaultBodyDef();
    ground = b3CreateBody(world, &fixed);
    b3ShapeDef shape = b3DefaultShapeDef();
    shape.baseMaterial.friction = 0.65f;
    b3CreateMeshShape(ground, &shape, terrain, (b3Vec3){1,1,1});
}

uint64_t fb_rigid_add(const b3Vec3 *pos, const b3Vec3 *velocity, const b3Vec3 *spin,
                      const b3Vec3 *points, int count, const b3Vec3 *lo, const b3Vec3 *hi,
                      float density, const b3MassData *mass) {
    b3BodyDef body = b3DefaultBodyDef();
    body.type = b3_dynamicBody;
    body.sleepThreshold = 0.04f;
    body.position = *pos;
    body.linearVelocity = *velocity;
    body.angularVelocity = *spin;
    body.angularDamping = 0.25f;
    b3BodyId id = b3CreateBody(world, &body);
    b3ShapeDef shape = b3DefaultShapeDef();
    shape.density = density;
    shape.baseMaterial.friction = 0.60f;
    shape.baseMaterial.restitution = 0.13f;
    b3HullData *hull = count >= 4 ? b3CreateHull(points, count, 48) : NULL;
    if (hull) {
        b3CreateHullShape(id, &shape, hull);
        b3DestroyHull(hull);
    } else {
        /* Thin chips may be coplanar within the hull builder's tolerance. */
        b3Vec3 h = b3MulSV(0.5f, b3Sub(*hi,*lo));
        b3BoxHull box = b3MakeOffsetBoxHull(b3MaxFloat(h.x,0.001f), b3MaxFloat(h.y,0.001f),
            b3MaxFloat(h.z,0.001f), b3MulSV(0.5f,b3Add(*hi,*lo)));
        b3CreateHullShape(id, &shape, &box.base);
    }
    if (mass) b3Body_SetMassData(id, *mass);
    return b3StoreBodyId(id);
}

float fb_rigid_mass(uint64_t handle) {
    return b3Body_GetMass(b3LoadBodyId(handle));
}

/* A braked caster base slides freely in the horizontal plane. */
uint64_t fb_rigid_cart(const b3Vec3 *center, const b3Vec3 *half) {
    b3BodyDef def = b3DefaultBodyDef();
    def.type = b3_dynamicBody;
    def.fixedRotation = true;
    def.linearDamping = 2.5f;
    def.position = *center;
    b3BodyId body = b3CreateBody(world, &def);
    b3BoxHull box = b3MakeBoxHull(half->x, half->y, half->z);
    b3ShapeDef shape = b3DefaultShapeDef();
    shape.density = 14.0f;
    shape.baseMaterial.friction = 0.06f;
    b3CreateHullShape(body, &shape, &box.base);
    return b3StoreBodyId(body);
}

/* A servo supplies translation. The joint's orientation is fixed at mount. */
uint64_t fb_rigid_mount(const b3Vec3 *center, const b3Matrix3 *basis, const b3Vec3 *half) {
    b3BodyDef body = b3DefaultBodyDef();
    body.type = b3_kinematicBody;
    body.position = *center;
    body.rotation = b3MakeQuatFromMatrix(basis);
    b3BodyId id = b3CreateBody(world, &body);
    b3BoxHull box = b3MakeBoxHull(half->x, half->y, half->z);
    b3ShapeDef shape = b3DefaultShapeDef();
    shape.baseMaterial.friction = 0.6f;
    b3CreateHullShape(id, &shape, &box.base);
    return b3StoreBodyId(id);
}

int fb_rigid_drive(uint64_t handle, const b3Vec3 *center, float dt) {
    b3BodyId id = b3LoadBodyId(handle);
    b3WorldTransform target = b3Body_GetTransform(id);
    target.p = *center;
    b3Body_SetTargetTransform(id, target, dt, true);
    return b3Body_IsAwake(id);
}

void fb_rigid_remove(uint64_t handle) {
    b3DestroyBody(b3LoadBodyId(handle));
}

void fb_rigid_wake(uint64_t handle) {
    b3Body_SetAwake(b3LoadBodyId(handle), true);
}

void fb_rigid_step(float seconds, int substeps) {
    b3World_Step(world, seconds, substeps);
}

int fb_rigid_read(uint64_t handle, b3Vec3 *pos, b3Vec3 *velocity, b3Vec3 *spin, b3Matrix3 *axes) {
    b3BodyId id = b3LoadBodyId(handle);
    b3WorldTransform t = b3Body_GetTransform(id);
    *pos = t.p;
    *axes = b3MakeMatrixFromQuat(t.q);
    *velocity = b3Body_GetLinearVelocity(id);
    *spin = b3Body_GetAngularVelocity(id);
    return b3Body_IsAwake(id);
}

/* Build both local frames from one world frame. The revolute axis is +Z. */
uint64_t fb_rigid_join(uint64_t parent, uint64_t child, const b3Vec3 *point,
                       const b3Vec3 *axis, int hinge) {
    b3RevoluteJointDef pin = b3DefaultRevoluteJointDef();
    b3WeldJointDef weld = b3DefaultWeldJointDef();
    b3JointDef *def = hinge ? &pin.base : &weld.base;
    b3WorldTransform frame = { *point, b3ComputeQuatBetweenUnitVectors(b3Vec3_axisZ, b3Normalize(*axis)) };
    def->bodyIdA = b3LoadBodyId(parent);
    def->bodyIdB = b3LoadBodyId(child);
    def->localFrameA = b3InvMulWorldTransforms(b3Body_GetTransform(def->bodyIdA), frame);
    def->localFrameB = b3InvMulWorldTransforms(b3Body_GetTransform(def->bodyIdB), frame);
    def->collideConnected = false;
    b3JointId id = hinge ? b3CreateRevoluteJoint(world, &pin) : b3CreateWeldJoint(world, &weld);
    b3Joint_WakeBodies(id);
    return b3StoreJointId(id);
}

/* Wheel frame X is suspension travel, Z is spin. Both anchors are at
   the hub so rotation cannot move the centre of the wheel. */
uint64_t fb_rigid_wheel(uint64_t parent, uint64_t child, const b3Vec3 *hub,
                        const b3Vec3 *axis, float hz, float damping, float travel) {
    b3WheelJointDef wheel = b3DefaultWheelJointDef();
    b3Matrix3 basis;
    basis.cz = b3Normalize(*axis);
    b3Vec3 up = basis.cz.y * basis.cz.y < 0.9801f ? b3Vec3_axisY : b3Vec3_axisX;
    basis.cy = b3Normalize(b3Cross(basis.cz, up));
    basis.cx = b3Cross(basis.cy, basis.cz);
    b3WorldTransform frame = { *hub, b3MakeQuatFromMatrix(&basis) };
    wheel.base.bodyIdA = b3LoadBodyId(parent);
    wheel.base.bodyIdB = b3LoadBodyId(child);
    wheel.base.localFrameA = b3InvMulWorldTransforms(b3Body_GetTransform(wheel.base.bodyIdA), frame);
    wheel.base.localFrameB = b3InvMulWorldTransforms(b3Body_GetTransform(wheel.base.bodyIdB), frame);
    wheel.base.collideConnected = false;
    wheel.enableSuspensionSpring = true;
    wheel.suspensionHertz = hz;
    wheel.suspensionDampingRatio = damping;
    wheel.enableSuspensionLimit = true;
    wheel.lowerSuspensionLimit = -travel;
    wheel.upperSuspensionLimit = travel;
    b3JointId id = b3CreateWheelJoint(world, &wheel);
    b3Joint_WakeBodies(id);
    return b3StoreJointId(id);
}

void fb_rigid_motor(uint64_t handle, float speed, float torque) {
    b3JointId joint = b3LoadJointId(handle);
    if (b3Joint_GetType(joint) == b3_wheelJoint) {
        b3WheelJoint_SetSpinMotorSpeed(joint, speed);
        b3WheelJoint_SetMaxSpinTorque(joint, torque);
        b3WheelJoint_EnableSpinMotor(joint, torque > 0);
        b3Joint_WakeBodies(joint);
        return;
    }
    b3RevoluteJoint_SetMotorSpeed(joint, speed);
    b3RevoluteJoint_SetMaxMotorTorque(joint, torque);
    b3RevoluteJoint_EnableMotor(joint, torque > 0);
    b3Joint_WakeBodies(joint);
}

void fb_rigid_unjoin(uint64_t handle) {
    b3DestroyJoint(b3LoadJointId(handle), true);
}

/* Drag one member by its centre of mass. Other bodies follow through the
 * solver. Limit the hand speed so a turn of the camera cannot teleport it. */
void fb_rigid_pull(uint64_t handle, const b3Vec3 *target) {
    b3BodyId body = b3LoadBodyId(handle);
    b3Vec3 error = b3Sub(*target, b3Body_GetWorldCenter(body));
    b3Vec3 desired = b3MulSV(b3MinFloat(12.0f, 4.0f / (0.001f + b3Length(error))), error);
    b3Vec3 delta = b3Sub(desired, b3Body_GetLinearVelocity(body));
    b3Body_ApplyLinearImpulseToCenter(body, b3MulSV(0.4f * b3Body_GetMass(body), delta), true);
}
