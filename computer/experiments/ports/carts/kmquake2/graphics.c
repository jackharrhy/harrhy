/* KMQuake II's platform boundary. Only this file knows about qgl or vid. */
#include "renderer/r_local.h"
#include "fe_gl.h"
#include "qgl.inc"
static unsigned width, height;
static int ready;
void km_viewport(unsigned w, unsigned h) {
    if (width == w && height == h)
        return;
    width = w;
    height = h;
    vid.width = w;
    vid.height = h;
    VID_NewWindow(w, h);
    fe_gl_resize(w, h);
}
int km_frame_ready(void) {
    int r = ready;
    ready = 0;
    return r;
}
/* This target has no GPU-to-CPU readback or bloom pass. */
static void ReadPixels(int x, int y, int w, int h, GLenum format, GLenum type, void *out) {
    if (w > 0 && h > 0 && out)
        memset(out, 0, (size_t)w * h * (format == GL_RGBA ? 4 : 3));
}
static void CopyTexSubImage2D(GLenum target, int level, int x0, int y0, int x, int y, int w,
                              int h) {
}
static void PixelTransferf(GLenum a, float b) {
}
static void TexGenf(GLenum a, GLenum b, float c) {
}
static void TexGeni(GLenum a, GLenum b, int c) {
}
static void Fogf(GLenum a, float b) {
}
static void Fogfv(GLenum a, const float *b) {
}
static void Fogi(GLenum a, int b) {
}
static void LineWidth(float x) {
}
static void PolygonOffset(float x, float y) {
}
static void ClearStencil(int x) {
}
static void StencilFunc(GLenum f, int ref, unsigned mask) {
}
static void StencilOp(GLenum x, GLenum y, GLenum z) {
}
static void ColorMask(GLboolean r, GLboolean v, GLboolean b, GLboolean a) {
}
static void DrawBuffer(GLenum v) {
}
static void GenDummy(GLenum x) {
}
static void NewList(unsigned i, GLenum f) {
}
static GLuint GenLists(int n) {
    return 1;
}
static void DeleteLists(unsigned i, int n) {
}
void *qwglGetProcAddress(char *s) {
    if (!strcmp(s, "glFogf"))
        return (void *)Fogf;
    if (!strcmp(s, "glFogfv"))
        return (void *)Fogfv;
    if (!strcmp(s, "glFogi"))
        return (void *)Fogi;
    return fe_gl_proc(s);
}
void *SDL_GL_GetProcAddress(char *s) {
    return qwglGetProcAddress(s);
}
qboolean qwglSwapIntervalEXT(int v) {
    return false;
}
qboolean QGL_Init(const char *name) {
    fe_gl_init(width, height);
#define BIND(f)                                                                                    \
    do {                                                                                           \
        qgl##f = fe_gl_proc("gl" #f);                                                              \
        if (!qgl##f)                                                                               \
            return false;                                                                          \
    } while (0)
    BIND(GetString);
    BIND(GetFloatv);
    BIND(GetIntegerv);
    BIND(GetError);
    BIND(Finish);
    BIND(VertexPointer);
    BIND(ColorPointer);
    BIND(TexCoordPointer);
    BIND(Clear);
    BIND(ClearColor);
    BIND(ClearDepth);
    qglDrawBuffer = DrawBuffer;
    BIND(Viewport);
    BIND(DrawElements);
    BIND(Enable);
    BIND(Disable);
    BIND(IsEnabled);
    BIND(LoadMatrixf);
    BIND(LoadIdentity);
    BIND(PushMatrix);
    BIND(PopMatrix);
    BIND(MatrixMode);
    BIND(Ortho);
    BIND(Frustum);
    BIND(Translatef);
    BIND(Scalef);
    BIND(Rotatef);
    BIND(PopAttrib);
    BIND(PushAttrib);
    BIND(BindTexture);
    BIND(DeleteTextures);
    BIND(TexImage2D);
    BIND(TexSubImage2D);
    BIND(TexEnvi);
    BIND(TexEnvf);
    BIND(TexParameteri);
    BIND(TexParameterf);
    qglReadPixels = ReadPixels;
    qglCopyTexSubImage2D = CopyTexSubImage2D;
    BIND(Color3f);
    BIND(Color3fv);
    BIND(Color4f);
    BIND(Color4ub);
    BIND(AlphaFunc);
    BIND(CullFace);
    BIND(DepthMask);
    BIND(DepthFunc);
    BIND(DepthRange);
    BIND(BlendFunc);
    qglColorMask = ColorMask;
    qglStencilFunc = StencilFunc;
    qglStencilOp = StencilOp;
    qglClearStencil = ClearStencil;
    BIND(Hint);
    qglFogf = Fogf;
    qglFogfv = Fogfv;
    qglFogi = Fogi;
    qglTexGenf = TexGenf;
    qglTexGeni = TexGeni;
    qglPolygonOffset = PolygonOffset;
    qglLineWidth = LineWidth;
    BIND(PixelStorei);
    qglPixelTransferf = PixelTransferf;
    qglGenLists = GenLists;
    qglDeleteLists = DeleteLists;
    qglNewList = NewList;
    BIND(Vertex3f);
    BIND(EnableClientState);
    BIND(DisableClientState);
    BIND(Begin);
    BIND(End);
    BIND(TexCoord2f);
    BIND(Vertex2f);
    BIND(Vertex3fv);
    BIND(TexCoord2fv);
    BIND(DrawArrays);
    qglShadeModel = GenDummy;
    qglPolygonMode = qglHint;
    qglCallList = GenDummy;
    qglEndList = qglFinish;
#undef BIND
    return true;
}
void QGL_Shutdown(void) {
    fe_gl_shutdown();
}
int GLimp_Init(void *a, void *b) {
    return 1;
}
void GLimp_Shutdown(void) {
}
void GLimp_BeginFrame(float separation) {
    fe_gl_begin_frame();
}
void GLimp_EndFrame(void) {
    ready = 1;
}
void GLimp_EnableLogging(qboolean b) {
}
void GLimp_LogNewFrame(void) {
}
void UpdateGammaRamp(void) {
}
int GLimp_SetMode(int *w, int *h, int mode, dispType_t full) {
    *w = width;
    *h = height;
    VID_NewWindow(*w, *h);
    return rserr_ok;
}
