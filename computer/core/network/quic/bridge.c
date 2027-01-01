// Ownership boundary for H3zero's stream contexts and packet loop.
// No game message layout or application state lives in the TLS stack.
#include <stdlib.h>
#include <string.h>
#include <picosocks.h>
#include <picoquic.h>
#include <picoquic_utils.h>
#include <h3zero.h>
#include <h3zero_common.h>
#include <pico_webtransport.h>
#include <picoquic_packet_loop.h>

typedef struct endpoint endpoint;
typedef struct {
    endpoint *owner;
    picoquic_cnx_t *cnx;
    h3zero_callback_ctx_t *http;
    uint64_t control;
} link_ctx;

enum event { BOUND, OPEN, STREAM, FIN, DATAGRAM, CLOSED, WAKE, HOSTED, PROVIDE };
typedef int (*handler)(void *, link_ctx *, int, uint64_t, uint8_t *, size_t);
struct endpoint {
    picoquic_quic_t *quic;
    picoquic_network_thread_ctx_t *thread;
    picoquic_packet_loop_param_t params;
    picohttp_server_parameters_t service;
    picohttp_server_path_item_t routes[2];
    link_ctx client;
    handler notify;
    void *user;
};

static int session_event(picoquic_cnx_t *cnx, uint8_t *bytes, size_t len,
    picohttp_call_back_event_t event, h3zero_stream_ctx_t *stream, void *opaque)
{
    link_ctx *link = opaque;
    if (event == picohttp_callback_free) return 0;
    endpoint *ep = link->owner;
    uint64_t id = stream ? stream->stream_id : UINT64_MAX;
    switch (event) {
    case picohttp_callback_connect_accepted:
        return ep->notify(ep->user, link, OPEN, id, NULL, 0);
    case picohttp_callback_provide_datagram:
        return ep->notify(ep->user, link, PROVIDE, id, bytes, len);
    case picohttp_callback_post_datagram:
        return ep->notify(ep->user, link, DATAGRAM, id, bytes, len);
    case picohttp_callback_post_data:
    case picohttp_callback_post_fin:
        if (id == link->control) {
            if (event == picohttp_callback_post_fin) picoquic_close(cnx, 0);
            return 0;
        }
        return ep->notify(ep->user, link, event == picohttp_callback_post_fin ? FIN : STREAM, id, bytes, len);
    case picohttp_callback_connect_refused:
    case picohttp_callback_stop_sending:
    case picohttp_callback_reset:
        picoquic_close(cnx, 1);
        return 0;
    case picohttp_callback_deregister:
        ep->notify(ep->user, link, CLOSED, id, NULL, 0);
        picowt_deregister(cnx, link->http, stream);
        if (link != &ep->client) free(link);
        return 0;
    default:
        return 0;
    }
}

static int accept_stream(picoquic_cnx_t *cnx, uint8_t *path, size_t len,
    picohttp_call_back_event_t event, h3zero_stream_ctx_t *stream, void *opaque)
{
    if (event != picohttp_callback_connect) return 0;
    endpoint *ep = opaque;
    if (!picowt_is_webtransport_connect(stream)) return -1;
    int mode = -1;
    for (size_t i = 0; i < ep->service.path_table_nb; i++)
        if (len == ep->routes[i].path_length && !memcmp(path, ep->routes[i].path, len))
            mode = i == 0 ? OPEN : HOSTED;
    if (mode < 0) return -1;
    link_ctx *link = calloc(1, sizeof(*link));
    if (!link) return -1;
    link->owner = ep;
    link->cnx = cnx;
    link->http = picoquic_get_callback_context(cnx);
    link->control = stream->stream_id;
    stream->ps.stream_state.control_stream_id = link->control;
    if (h3zero_declare_stream_prefix(link->http, link->control, session_event, link)) {
        free(link);
        return -1;
    }
    stream->path_callback = session_event;
    stream->path_callback_ctx = link;
    return ep->notify(ep->user, link, mode, link->control, NULL, 0);
}

static int validate_origin(const uint8_t *value, size_t n, const uint8_t *host, size_t hn, void *ctx)
{
    (void)host; (void)hn;
    const char *origin = ctx;
    return !origin || strlen(origin) != n || memcmp(origin, value, n);
}

static int pump(picoquic_quic_t *quic, picoquic_packet_loop_cb_enum event, void *ctx, void *arg)
{
    (void)quic; (void)arg;
    endpoint *ep = ctx;
    if (event == picoquic_packet_loop_ready)
        return ep->notify(ep->user, NULL, BOUND, 0, NULL, 0);
    if (event == picoquic_packet_loop_wake_up)
        return ep->notify(ep->user, NULL, WAKE, 0, NULL, 0);
    return 0;
}

void fb_quic_free(endpoint *ep)
{
    if (!ep) return;
    if (ep->thread) picoquic_delete_network_thread(ep->thread);
    if (ep->client.http) h3zero_callback_delete_context(ep->client.cnx, ep->client.http);
    if (ep->quic) picoquic_free(ep->quic);
    free(ep);
}

endpoint *fb_quic_start(handler notify, void *user, const char *ip, int port,
    const char *cert, const char *key, const char *name, const char *path,
    const char *origin, uint32_t connections, const char *hosted_origin)
{
    int err = 0, is_name = 0;
    struct sockaddr_storage addr;
    if (!cert || !path || !ip || port < 1 || port > 65535 ||
        picoquic_get_server_address(ip, port, &addr, &is_name)) return NULL;
    endpoint *ep = calloc(1, sizeof(*ep));
    if (!ep) return NULL;
    ep->user = user;
    ep->notify = notify;
    ep->params.local_af = addr.ss_family;
    uint64_t now = picoquic_current_time();
    if (key) {
        ep->params.local_port = port;
        ep->params.local_addr[0] = addr;
        ep->service.path_table = ep->routes;
        ep->service.path_table_nb = hosted_origin ? 2 : 1;
        for (size_t i = 0; i < ep->service.path_table_nb; i++) {
            picohttp_server_path_item_t *r = &ep->routes[i];
            r->path = i == 0 ? path : "/room";
            r->path_length = strlen(r->path);
            r->path_callback = accept_stream;
            r->path_app_ctx = ep;
            r->connect_protocol = H3ZERO_WEBTRANSPORT_H3_PROTOCOL;
            r->connect_protocol_length = sizeof(H3ZERO_WEBTRANSPORT_H3_PROTOCOL)-1;
            r->origin_validator = validate_origin;
            r->origin_validator_ctx = (void *)(i == 0 ? origin : hosted_origin);
        }
        ep->quic = picoquic_create(connections, cert, key, NULL, "h3", h3zero_callback,
            &ep->service, NULL, NULL, NULL, now, NULL, NULL, NULL, 0);
        if (!ep->quic) goto fail;
        picowt_set_default_transport_parameters(ep->quic);
    } else {
        link_ctx *link = &ep->client;
        h3zero_stream_ctx_t *ctrl = NULL;
        if (!name || !*name) goto fail;
        link->owner = ep;
        ep->quic = picoquic_create(1, NULL, NULL, cert, "h3", NULL, NULL,
            NULL, NULL, NULL, now, NULL, NULL, NULL, 0);
        if (!ep->quic) goto fail;
        picoquic_set_client_cert_verification_policy(ep->quic, 1);
        if (picowt_prepare_client_cnx(ep->quic, (struct sockaddr *)&addr, &link->cnx,
            &link->http, &ctrl, now, name)) goto fail;
        link->control = ctrl->stream_id;
        if (picowt_connect(link->cnx, link->http, ctrl, name, path, session_event, link, NULL) ||
            picoquic_start_client_cnx(link->cnx)) goto fail;
    }
    picoquic_set_default_datagram_priority(ep->quic, 2);
    ep->thread = picoquic_start_network_thread(ep->quic, &ep->params, pump, ep, &err);
    if (err || !ep->thread) goto fail;
    return ep;
fail:
    fb_quic_free(ep);
    return NULL;
}

int fb_quic_wake(endpoint *ep) { return picoquic_wake_up_network_thread(ep->thread); }

// Only callable by the Odin event handler on the packet loop.
size_t fb_quic_payload(link_ctx *link)
{
    const picoquic_tp_t *tp = picoquic_get_transport_parameters(link->cnx, 0);
    size_t max = PICOQUIC_MAX_PACKET_SIZE;
    if (!tp || !tp->max_datagram_frame_size) return 0;
    if (tp->max_datagram_frame_size < max) max = tp->max_datagram_frame_size;
    // Upper bound. The library checks the current path MTU on enqueue.
    if (tp->max_packet_size && tp->max_packet_size < max) max = tp->max_packet_size;
    uint8_t prefix[8];
    uint8_t *end = picoquic_frames_varint_encode(prefix, prefix+sizeof(prefix), link->control/4);
    if (!end) return 0;
    size_t overhead = (size_t)(end-prefix) + 3;
    return max > overhead ? max-overhead : 0;
}

uint64_t fb_quic_window(link_ctx *link) { return picoquic_get_cwin(link->cnx); }

uint64_t fb_quic_stream(link_ctx *link, uint8_t priority)
{
    h3zero_stream_ctx_t *s = picowt_create_local_stream(link->cnx, 1, link->http, link->control);
    if (!s) return UINT64_MAX;
    s->path_callback = session_event;
    s->path_callback_ctx = link;
    picoquic_set_stream_priority(link->cnx, s->stream_id, priority);
    return s->stream_id;
}

int fb_quic_priority(link_ctx *link, uint64_t id, uint8_t priority)
{
    return picoquic_set_stream_priority(link->cnx, id, priority);
}

int fb_quic_write(link_ctx *link, uint64_t id, const uint8_t *data, size_t len, int fin)
{
    h3zero_stream_ctx_t *s = h3zero_find_stream(link->http, id);
    if (!s || id == link->control) return -1;
    return picoquic_add_to_stream_with_ctx(link->cnx, id, data, len, fin, s);
}

int fb_quic_ready(link_ctx *link)
{
    return h3zero_set_datagram_ready(link->cnx, link->control);
}

int fb_quic_datagram(link_ctx *link, const uint8_t *data, size_t len)
{
    uint8_t frame[PICOQUIC_MAX_PACKET_SIZE];
    uint8_t *start = picoquic_frames_varint_encode(frame, frame+sizeof(frame), link->control/4);
    if (!start || len > (size_t)(frame+sizeof(frame)-start)) return -1;
    memcpy(start, data, len);
    return picoquic_queue_datagram_frame(link->cnx, (size_t)(start-frame)+len, frame);
}

void fb_quic_end(link_ctx *link) { picoquic_close(link->cnx, 0); }
