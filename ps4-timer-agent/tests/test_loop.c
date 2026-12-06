#include "test_util.h"

#include "agent_loop.h"
#include "shift/agent_crypto.h"

#include <stdlib.h>

/*
 * The loop is exercised through a fake platform: an in-memory clock, an
 * in-memory filesystem and a scripted HTTP server that signs its responses
 * exactly like the Node bridge. This proves the PRX-side flow without a PS4.
 */

typedef struct {
    int64_t mono;
    int64_t wall;
    int exchanges;
    int notifies;
    int dialogs;
    int input_block_calls;
    int last_input_block;
    char last_notify[256];
    char last_dialog[512];
    char hb_body[2048];
    int hb_commands;
    int corrupt_signature;
    char state[512];
    size_t state_len;
} fake_state;

static uint8_t g_secret[32];
static fake_state *g_fake;

static int64_t fake_mono(void) { return g_fake->mono; }
static int64_t fake_wall(void) { return g_fake->wall; }

static void fake_notify(void *ctx, const char *text) {
    fake_state *f = (fake_state *)ctx;
    f->notifies++;
    agent_strlcpy(f->last_notify, text, sizeof(f->last_notify));
}

static int fake_dialog(void *ctx, const char *title, const char *text) {
    fake_state *f = (fake_state *)ctx;
    f->dialogs++;
    snprintf(f->last_dialog, sizeof(f->last_dialog), "%s\n%s", title, text);
    return AGENT_OK;
}

static void fake_input_block(void *ctx, int blocked) {
    fake_state *f = (fake_state *)ctx;
    f->input_block_calls++;
    f->last_input_block = blocked;
}

static void fake_log(void *ctx, const char *message) {
    (void)ctx;
    (void)message;
}

static int fake_read_file(void *ctx, const char *path, char *out, size_t cap, size_t *out_len) {
    fake_state *f = (fake_state *)ctx;
    (void)path;
    if (f->state_len == 0 || f->state_len >= cap) return AGENT_ERR_IO;
    memcpy(out, f->state, f->state_len);
    *out_len = f->state_len;
    return AGENT_OK;
}

static int fake_write_file(void *ctx, const char *path, const char *data, size_t len) {
    fake_state *f = (fake_state *)ctx;
    (void)path;
    if (len >= sizeof(f->state)) return AGENT_ERR_OVERFLOW;
    memcpy(f->state, data, len);
    f->state[ len ] = '\0';
    f->state_len = len;
    return AGENT_OK;
}

static int fake_respond(fake_state *f, const char *path, const char *body,
                        char *response, size_t response_cap, size_t *response_len) {
    char signature[65];
    char nonce[] = "srvnonce1";
    char timestamp[24];
    size_t body_len = strlen(body);

    snprintf(timestamp, sizeof(timestamp), "%lld", (long long)f->wall);
    if (agent_auth_sign(g_secret, sizeof(g_secret), "STATUS", path, "PS4-TEST-1",
                        timestamp, nonce, body, body_len, signature) != AGENT_OK) {
        return AGENT_ERR_IO;
    }
    if (f->corrupt_signature) signature[0] = signature[0] == 'a' ? 'b' : 'a';

    snprintf(response, response_cap,
             "HTTP/1.1 200 OK\r\n"
             "Content-Type: application/json\r\n"
             "Content-Length: %zu\r\n"
             "X-Server-Timestamp: %s\r\n"
             "X-Server-Nonce: %s\r\n"
             "X-Server-Signature: %s\r\n"
             "\r\n%s",
             body_len, timestamp, nonce, signature, body);
    *response_len = strlen(response);
    return AGENT_OK;
}

static int fake_http(void *ctx, const char *host, int port,
                     const char *request, size_t request_len,
                     char *response, size_t response_cap, size_t *response_len) {
    fake_state *f = (fake_state *)ctx;
    char ack_body[64];

    (void)host;
    (void)port;
    (void)request_len;
    f->exchanges++;

    if (strncmp(request, "POST /agent/v1/heartbeat",
                strlen("POST /agent/v1/heartbeat")) == 0) {
        return fake_respond(f, "/agent/v1/heartbeat", f->hb_body,
                            response, response_cap, response_len);
    }
    if (strncmp(request, "POST /agent/v1/ack",
                strlen("POST /agent/v1/ack")) == 0) {
        snprintf(ack_body, sizeof(ack_body), "{\"ok\":true,\"server_ts\":%lld}", (long long)f->wall);
        return fake_respond(f, "/agent/v1/ack", ack_body,
                            response, response_cap, response_len);
    }
    return AGENT_ERR_IO;
}

static void fake_set_heartbeat(fake_state *f, const char *body) {
    agent_strlcpy(f->hb_body, body, sizeof(f->hb_body));
}

static void setup(fake_state *f, agent_config *cfg, agent_platform *plat, agent_loop *loop) {
    memset(f, 0, sizeof(*f));
    f->mono = 1000000;
    f->wall = 1765000000;
    fake_set_heartbeat(f, "{\"ok\":true,\"server_ts\":1765000000,\"config_rev\":1,\"commands\":[]}");
    g_fake = f;
    memset(g_secret, 0x11, sizeof(g_secret));

    memset(plat, 0, sizeof(*plat));
    plat->mono_ms = fake_mono;
    plat->wall_ts = fake_wall;
    plat->http_exchange = fake_http;
    plat->read_file = fake_read_file;
    plat->write_file = fake_write_file;
    plat->notify = fake_notify;
    plat->dialog = fake_dialog;
    plat->set_input_block = fake_input_block;
    plat->log = fake_log;
    plat->ctx = f;

    agent_config_defaults(cfg);
    agent_strlcpy(cfg->device_id, "PS4-TEST-1", sizeof(cfg->device_id));
    agent_strlcpy(cfg->shop_name, "جيم زون", sizeof(cfg->shop_name));
    cfg->device_number = 7;
    agent_strlcpy(cfg->lan_ip, "192.168.1.10", sizeof(cfg->lan_ip));
    cfg->lan_port = 8090;
    agent_strlcpy(cfg->secret_hex, "1111111111111111111111111111111111111111111111111111111111111111",
                  sizeof(cfg->secret_hex));
    cfg->heartbeat_sec = 3;
    cfg->warn_sec = 300;
    cfg->lock_mode = AGENT_LOCK_OVERLAY;

    agent_loop_init(loop, plat, cfg);
    agent_strlcpy(loop->state_path, "/data/shift/state.json", sizeof(loop->state_path));
}

void test_loop(void) {
    fake_state fake;
    agent_config cfg;
    agent_platform plat;
    agent_loop loop;

    /* --- start, first heartbeat, idle --- */
    setup(&fake, &cfg, &plat, &loop);
    agent_loop_start(&loop, fake.mono);
    CHECK(loop.rt.provisioned == 1);
    CHECK(loop.rt.state == AGENT_STATE_IDLE);
    CHECK(fake.state_len > 0);
    CHECK(agent_loop_exchange_count(&loop) == 0);

    agent_loop_step(&loop, fake.mono);
    CHECK(agent_loop_exchange_count(&loop) == 1);
    CHECK(loop.last_ok_mono_ms == fake.mono);
    CHECK(loop.rt.offline == 0);

    /* --- server start command produces dialog + ack --- */
    fake_set_heartbeat(&fake,
        "{\"ok\":true,\"server_ts\":1765000000,\"config_rev\":2,"
        "\"session\":{\"session_id\":\"s_1\",\"state\":\"running\",\"remaining_sec\":600},"
        "\"commands\":[{\"id\":\"cmd-1\",\"seq\":1,\"type\":\"session.start\","
        "\"session_id\":\"s_1\",\"planned_minutes\":10,\"rate_minor\":2500,"
        "\"currency\":\"EGP\",\"customer\":\"أحمد\"}]}");
    fake.mono = 1003000;
    fake.wall = 1765000003;
    agent_loop_step(&loop, fake.mono);
    CHECK(loop.rt.state == AGENT_STATE_RUNNING);
    CHECK_STR_EQ(loop.rt.session_id, "s_1");
    CHECK_STR_EQ(loop.rt.customer, "أحمد");
    CHECK(fake.dialogs == 1);
    CHECK(strstr(fake.last_dialog, "بدأت الجلسة") != NULL);
    CHECK(fake.exchanges >= 3); /* heartbeat + ack */
    CHECK(loop.pending_count == 0);

    /* --- warning at five minutes --- */
    fake_set_heartbeat(&fake,
        "{\"ok\":true,\"server_ts\":1765000300,\"config_rev\":2,\"commands\":[]}");
    fake.mono = 1003000 + 10 * 60000 - 300000;
    fake.wall = 1765000573;
    agent_loop_step(&loop, fake.mono);
    CHECK(loop.rt.state == AGENT_STATE_WARN);
    CHECK(fake.notifies >= 1);
    CHECK(strstr(fake.last_notify, "تنبيه") != NULL);

    /* --- expiry shows the full-screen end message --- */
    fake.mono = 1003000 + 10 * 60000;
    fake.wall = 1765000603;
    agent_loop_step(&loop, fake.mono);
    /* Expiry applies the configured overlay lock, which moves EXPIRED -> LOCKED. */
    CHECK(loop.rt.state == AGENT_STATE_LOCKED);
    CHECK(strstr(fake.last_dialog, "انتهى وقت الجلسة") != NULL);

    /* --- extension while expired resumes the session --- */
    fake_set_heartbeat(&fake,
        "{\"ok\":true,\"server_ts\":1765000600,\"config_rev\":3,"
        "\"commands\":[{\"id\":\"cmd-2\",\"seq\":2,\"type\":\"session.extend\","
        "\"session_id\":\"s_1\",\"add_minutes\":15}]}");
    fake.mono += 3000;
    fake.wall += 3;
    agent_loop_step(&loop, fake.mono);
    CHECK(loop.rt.state == AGENT_STATE_RUNNING);
    CHECK(agent_runtime_remaining_sec(&loop.rt, fake.mono) > 850);
    CHECK(strstr(fake.last_dialog, "تم تمديد الجلسة") != NULL);

    /* --- a forged server signature is rejected and state is untouched --- */
    fake.corrupt_signature = 1;
    fake_set_heartbeat(&fake,
        "{\"ok\":true,\"server_ts\":1765000700,\"config_rev\":9,"
        "\"commands\":[{\"id\":\"evil\",\"seq\":9,\"type\":\"session.end\"}]}");
    {
        agent_state before = loop.rt.state;
        int64_t deadline = loop.rt.deadline_mono_ms;
        fake.mono += 3000;
        fake.wall += 3;
        agent_loop_step(&loop, fake.mono);
        CHECK(loop.rt.state == before);
        CHECK_I64(loop.rt.deadline_mono_ms, deadline);
    }
    fake.corrupt_signature = 0;

    /* --- a one minute session ends after the deadline --- */
    fake_set_heartbeat(&fake,
        "{\"ok\":true,\"server_ts\":1765000700,\"config_rev\":10,"
        "\"commands\":[{\"id\":\"cmd-3\",\"seq\":10,\"type\":\"session.end\","
        "\"session_id\":\"s_1\",\"reason\":\"cashier\"}]}");
    fake.mono += 3000;
    fake.wall += 3;
    agent_loop_step(&loop, fake.mono);
    CHECK(loop.rt.state == AGENT_STATE_ENDED);
    CHECK(strstr(fake.last_dialog, "انتهت الجلسة") != NULL);

    agent_loop_dismiss_end(&loop, fake.mono);
    CHECK(loop.rt.state == AGENT_STATE_IDLE);

    /* --- restore after reboot keeps the remaining time --- */
    {
        agent_config cfg2;
        agent_platform plat2;
        agent_loop loop2;
        fake_state fake2;

        setup(&fake2, &cfg2, &plat2, &loop2);
        agent_strlcpy(fake2.state,
                      "{\"session_id\":\"s_restore\",\"customer\":\"منى\",\"currency\":\"EGP\","
                      "\"end_wall_ts\":1765000120,\"rate_minor\":2500,\"warn_sec\":300,"
                      "\"lock_mode\":1,\"state\":\"running\"}\n",
                      sizeof(fake2.state));
        fake2.state_len = strlen(fake2.state);
        agent_loop_start(&loop2, fake2.mono);
        CHECK(loop2.rt.state == AGENT_STATE_RUNNING);
        CHECK_STR_EQ(loop2.rt.session_id, "s_restore");
        CHECK_I64(agent_runtime_remaining_sec(&loop2.rt, fake2.mono), 120);
        CHECK_STR_EQ(loop2.rt.customer, "منى");
    }

    /* --- offline detection after silence --- */
    {
        agent_config cfg3;
        agent_platform plat3;
        agent_loop loop3;
        fake_state fake3;

        setup(&fake3, &cfg3, &plat3, &loop3);
        cfg3.offline_after_sec = 5;
        agent_loop_init(&loop3, &plat3, &cfg3);
        agent_loop_start(&loop3, fake3.mono);
        agent_loop_step(&loop3, fake3.mono);
        CHECK(loop3.rt.offline == 0);

        plat3.http_exchange = NULL; /* simulate a dead network */
        fake3.mono += 7000;
        agent_loop_step(&loop3, fake3.mono);
        CHECK(loop3.rt.offline == 1);
    }

    /* --- input lock mode blocks the pad on expiry --- */
    {
        agent_config cfg4;
        agent_platform plat4;
        agent_loop loop4;
        fake_state fake4;

        setup(&fake4, &cfg4, &plat4, &loop4);
        cfg4.lock_mode = AGENT_LOCK_INPUT;
        cfg4.input_block_enabled = 1;
        agent_loop_init(&loop4, &plat4, &cfg4);
        fake4.hb_commands = 1;
        fake_set_heartbeat(&fake4,
            "{\"ok\":true,\"server_ts\":1765000000,\"config_rev\":1,"
            "\"commands\":[{\"id\":\"l1\",\"seq\":1,\"type\":\"session.start\","
            "\"session_id\":\"s_lock\",\"planned_minutes\":1}]}");
        agent_loop_start(&loop4, fake4.mono);
        agent_loop_step(&loop4, fake4.mono);
        CHECK(loop4.rt.state == AGENT_STATE_RUNNING);

        fake_set_heartbeat(&fake4,
            "{\"ok\":true,\"server_ts\":1765000060,\"config_rev\":1,\"commands\":[]}");
        fake4.mono += 60000;
        fake4.wall += 60;
        agent_loop_step(&loop4, fake4.mono);
        CHECK(loop4.rt.state == AGENT_STATE_LOCKED);
        CHECK(fake4.last_input_block == 1);
    }
}
