#include "agent_loop.h"

#include "shift/agent_crypto.h"
#include "shift/agent_time.h"

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define DEFAULT_STATE_PATH "/data/shift/state.json"
#define POST_HEARTBEAT_PATH "/agent/v1/heartbeat"
#define POST_ACK_PATH "/agent/v1/ack"
#define POST_EVENT_PATH "/agent/v1/events"

/* ---- small helpers ------------------------------------------------------ */

static void loop_log(agent_loop *loop, const char *fmt, ...) {
    char message[256];
    va_list args;
    if (!loop->plat || !loop->plat->log) return;
    va_start(args, fmt);
    vsnprintf(message, sizeof(message), fmt, args);
    va_end(args);
    loop->plat->log(loop->plat->ctx, message);
}

static void loop_notify(agent_loop *loop, const char *text) {
    if (loop->plat && loop->plat->notify) {
        loop->plat->notify(loop->plat->ctx, text);
    }
}

static int loop_dialog(agent_loop *loop, const char *title, const char *text) {
    if (!loop->cfg.overlay_enabled) {
        /* The shop disabled dialogs: keep the always-available notification. */
        loop_notify(loop, text);
        return AGENT_ERR_UNSUPPORTED;
    }
    if (loop->plat && loop->plat->dialog) {
        return loop->plat->dialog(loop->plat->ctx, title, text);
    }
    loop_notify(loop, text);
    return AGENT_ERR_UNSUPPORTED;
}

static void loop_set_input_block(agent_loop *loop, int blocked) {
    if (loop->plat && loop->plat->set_input_block && loop->cfg.input_block_enabled) {
        loop->plat->set_input_block(loop->plat->ctx, blocked);
    }
}

int64_t agent_loop_wall_ts(const agent_loop *loop) {
    if (!loop || !loop->plat || !loop->plat->wall_ts) return 0;
    return loop->plat->wall_ts() + loop->wall_offset_sec;
}

int agent_loop_exchange_count(const agent_loop *loop) {
    return loop ? loop->exchange_count : 0;
}

/* ---- nonce -------------------------------------------------------------- */

static void loop_next_nonce(agent_loop *loop, char out[AGENT_LOOP_NONCE_HEX + 1]) {
    uint8_t digest[AGENT_SHA256_LEN];
    agent_sha256_ctx ctx;
    char seed[160];
    int n;

    loop->nonce_counter++;
    n = snprintf(seed, sizeof(seed), "%s|%lld|%llu|%lld",
                 loop->cfg.device_id,
                 (long long)loop->plat->mono_ms(),
                 (unsigned long long)loop->nonce_counter,
                 (long long)loop->boot_wall_ts);
    if (n < 0) n = 0;
    agent_sha256_init(&ctx);
    agent_sha256_update(&ctx, seed, (size_t)n);
    agent_sha256_final(&ctx, digest);
    agent_hex_encode(digest, AGENT_LOOP_NONCE_HEX / 2, out);
}

/* ---- request / response ------------------------------------------------- */

static int loop_decode_secret(const agent_loop *loop, uint8_t out[32]) {
    size_t len = 0;
    if (agent_hex_decode(loop->cfg.secret_hex, out, 32, &len) != AGENT_OK) return AGENT_ERR_INVALID;
    return len == 32 ? AGENT_OK : AGENT_ERR_INVALID;
}

static int loop_post(agent_loop *loop, const char *path,
                     const char *body,
                     agent_http_response *resp) {
    uint8_t secret[32];
    char timestamp[24];
    char nonce[AGENT_LOOP_NONCE_HEX + 1];
    char signature[AGENT_SHA256_HEX_LEN];
    char host[64];
    agent_http_header headers[4];
    size_t request_len = 0;
    size_t response_len = 0;
    size_t body_len = body ? strlen(body) : 0;
    int64_t now_wall = agent_loop_wall_ts(loop);
    int rc;

    if (loop_decode_secret(loop, secret) != AGENT_OK) {
        return AGENT_ERR_AUTH;
    }
    snprintf(timestamp, sizeof(timestamp), "%lld", (long long)now_wall);
    loop_next_nonce(loop, nonce);
    if (agent_auth_sign(secret, sizeof(secret), "POST", path,
                        loop->cfg.device_id, timestamp, nonce,
                        body ? body : "", body_len, signature) != AGENT_OK) {
        return AGENT_ERR_AUTH;
    }

    headers[0].name = "X-Device-Id";
    headers[0].value = loop->cfg.device_id;
    headers[1].name = "X-Timestamp";
    headers[1].value = timestamp;
    headers[2].name = "X-Nonce";
    headers[2].value = nonce;
    headers[3].name = "X-Signature";
    headers[3].value = signature;

    snprintf(host, sizeof(host), "%s:%d", loop->cfg.lan_ip, loop->cfg.lan_port);
    if (agent_http_build_request(loop->request, sizeof(loop->request),
                                 "POST", path, host, "application/json",
                                 body, headers, AGENT_ARRAY_LEN(headers)) != AGENT_OK) {
        return AGENT_ERR_OVERFLOW;
    }
    request_len = strlen(loop->request);

    if (!loop->plat || !loop->plat->http_exchange) {
        return AGENT_ERR_UNSUPPORTED;
    }
    loop->exchange_count++;
    rc = loop->plat->http_exchange(loop->plat->ctx, loop->cfg.lan_ip, loop->cfg.lan_port,
                                   loop->request, request_len,
                                   loop->response, sizeof(loop->response), &response_len);
    if (rc != AGENT_OK) {
        return AGENT_ERR_IO;
    }

    if (agent_http_parse_response(loop->response, response_len, resp) != AGENT_OK) {
        return AGENT_ERR_INVALID;
    }
    if (resp->status != 200) {
        return AGENT_ERR_IO;
    }

    /* Verify the server signature so a rogue LAN host cannot inject commands. */
    if (loop->cfg.verify_server) {
        char server_ts[24];
        char server_nonce[64];
        char server_sig[AGENT_SHA256_HEX_LEN];
        char expected[AGENT_SHA256_HEX_LEN];
        int64_t ts_value = 0;

        if (agent_http_header_get(resp, "x-server-timestamp", server_ts, sizeof(server_ts)) != AGENT_OK ||
            agent_http_header_get(resp, "x-server-nonce", server_nonce, sizeof(server_nonce)) != AGENT_OK ||
            agent_http_header_get(resp, "x-server-signature", server_sig, sizeof(server_sig)) != AGENT_OK) {
            return AGENT_ERR_AUTH;
        }
        ts_value = strtoll(server_ts, NULL, 10);
        if (!agent_auth_timestamp_ok(now_wall, ts_value, 300)) {
            return AGENT_ERR_AUTH;
        }
        if (agent_auth_sign(secret, sizeof(secret), "STATUS", path,
                            loop->cfg.device_id, server_ts, server_nonce,
                            resp->body, resp->body_len, expected) != AGENT_OK) {
            return AGENT_ERR_AUTH;
        }
        if (!agent_auth_signature_equal(expected, server_sig)) {
            return AGENT_ERR_AUTH;
        }
        loop->wall_offset_sec = ts_value - loop->plat->wall_ts();
    }

    return AGENT_OK;
}

/* ---- UI ----------------------------------------------------------------- */

static void loop_fmt_remaining(agent_loop *loop, int64_t remaining_sec, char *out, size_t cap) {
    (void)loop;
    agent_format_duration(remaining_sec, out, cap);
}

static void loop_ui_event(agent_loop *loop, agent_ui_event event, int64_t now_mono) {
    char remaining[24];
    char text[256];
    char title[160];
    char end_time[16];
    int64_t left = agent_runtime_remaining_sec(&loop->rt, now_mono);
    const char *shop = loop->cfg.shop_name[0] ? loop->cfg.shop_name : "Shift";
    int is_ar = loop->cfg.language != AGENT_LANG_EN;

    loop_fmt_remaining(loop, left, remaining, sizeof(remaining));
    agent_format_hhmm(agent_loop_wall_ts(loop) + (loop->rt.deadline_mono_ms - now_mono) / 1000,
                      is_ar ? 120 : 0, end_time, sizeof(end_time));

    switch (event) {
        case AGENT_UI_STARTED:
            if (is_ar) {
                snprintf(text, sizeof(text), "بدأت الجلسة\nالمتبقي: %s\nنهاية الجلسة: %s", remaining, end_time);
            } else {
                snprintf(text, sizeof(text), "Session started\nRemaining: %s\nEnds at: %s", remaining, end_time);
            }
            snprintf(title, sizeof(title), "%s - %s %d", shop,
                     is_ar ? "جهاز" : "Device", loop->cfg.device_number);
            loop_dialog(loop, title, text);
            break;

        case AGENT_UI_EXTENDED:
            if (is_ar) {
                snprintf(text, sizeof(text), "تم تمديد الجلسة\nالمتبقي: %s", remaining);
            } else {
                snprintf(text, sizeof(text), "Session extended\nRemaining: %s", remaining);
            }
            snprintf(title, sizeof(title), "%s - %s %d", shop,
                     is_ar ? "جهاز" : "Device", loop->cfg.device_number);
            loop_dialog(loop, title, text);
            break;

        case AGENT_UI_WARN:
            if (is_ar) {
                snprintf(text, sizeof(text), "تنبيه: باقي %lld دقيقة فقط", (long long)((loop->rt.warn_sec + 59) / 60));
            } else {
                snprintf(text, sizeof(text), "Warning: %lld minute(s) left", (long long)((loop->rt.warn_sec + 59) / 60));
            }
            loop_notify(loop, text);
            break;

        case AGENT_UI_EXPIRED:
            if (is_ar) {
                snprintf(text, sizeof(text),
                         "انتهى وقت الجلسة.\nيرجى التجديد من الكاشير أو مراجعة الاستقبال.\n\n%s - جهاز %d",
                         shop, loop->cfg.device_number);
                snprintf(title, sizeof(title), "انتهى الوقت");
            } else {
                snprintf(text, sizeof(text),
                         "Session time is over.\nPlease extend at the cashier or ask reception.\n\n%s - Device %d",
                         shop, loop->cfg.device_number);
                snprintf(title, sizeof(title), "Time is over");
            }
            loop_dialog(loop, title, text);
            break;

        case AGENT_UI_LOCKED:
            loop_notify(loop, is_ar ? "الجهاز مقفل مؤقتًا" : "Device temporarily locked");
            loop_set_input_block(loop, 1);
            break;

        case AGENT_UI_UNLOCKED:
            loop_notify(loop, is_ar ? "تم فتح الجهاز" : "Device unlocked");
            loop_set_input_block(loop, 0);
            break;

        case AGENT_UI_ENDED: {
            char reason[48];
            agent_strlcpy(reason, agent_end_reason_name(loop->rt.end_reason), sizeof(reason));
            if (is_ar) {
                snprintf(text, sizeof(text),
                         "انتهت الجلسة.\nشكرًا لزيارتكم.\n\n%s - جهاز %d\n(%s)",
                         shop, loop->cfg.device_number, reason);
                snprintf(title, sizeof(title), "انتهت الجلسة");
            } else {
                snprintf(text, sizeof(text),
                         "Session ended.\nThank you for visiting.\n\n%s - Device %d\n(%s)",
                         shop, loop->cfg.device_number, reason);
                snprintf(title, sizeof(title), "Session ended");
            }
            loop_dialog(loop, title, text);
            loop_set_input_block(loop, 0);
            break;
        }

        case AGENT_UI_CONFIG:
            loop_notify(loop, is_ar ? "تم تحديث إعدادات الجهاز" : "Device settings updated");
            break;

        default:
            break;
    }
}

/* ---- persistence -------------------------------------------------------- */

static void loop_state_path(agent_loop *loop) {
    if (loop->state_path[0] == '\0') {
        agent_strlcpy(loop->state_path, DEFAULT_STATE_PATH, sizeof(loop->state_path));
    }
}

static void loop_persist(agent_loop *loop, int64_t now_mono) {
    char json[AGENT_LOOP_STATE_MAX];
    int64_t remaining = agent_runtime_remaining_sec(&loop->rt, now_mono);
    int64_t end_wall = agent_loop_wall_ts(loop) + remaining;
    char customer[AGENT_CUSTOMER_MAX * 2];
    char session[AGENT_SESSION_ID_MAX * 2];
    int n;
    size_t len = 0;
    size_t cap = sizeof(json);

    if (!loop->plat || !loop->plat->write_file) return;
    loop_state_path(loop);

    if (agent_json_escape(session, sizeof(session), loop->rt.session_id,
                          strlen(loop->rt.session_id)) < 0) {
        return;
    }
    if (agent_json_escape(customer, sizeof(customer), loop->rt.customer,
                          strlen(loop->rt.customer)) < 0) {
        return;
    }

    n = snprintf(json, cap,
                 "{\"session_id\":\"%s\",\"customer\":\"%s\",\"currency\":\"%s\","
                 "\"end_wall_ts\":%lld,\"rate_minor\":%lld,\"warn_sec\":%d,"
                 "\"lock_mode\":%d,\"state\":\"%s\"}\n",
                 session, customer, loop->rt.currency,
                 (long long)end_wall, (long long)loop->rt.rate_minor,
                 loop->rt.warn_sec, (int)loop->rt.lock_mode,
                 agent_state_name(loop->rt.state));
    if (n <= 0 || (size_t)n >= cap) return;
    len = (size_t)n;
    loop->plat->write_file(loop->plat->ctx, loop->state_path, json, len);
    loop->last_persist_mono_ms = now_mono;
}

static void loop_restore(agent_loop *loop, int64_t now_mono) {
    char raw[AGENT_LOOP_STATE_MAX];
    size_t len = 0;
    const json_value *root;
    int64_t end_wall;
    int64_t remaining;
    const char *session;
    size_t session_len = 0;
    const char *customer;
    size_t customer_len = 0;
    const char *currency;
    size_t currency_len = 0;

    if (!loop->plat || !loop->plat->read_file) return;
    loop_state_path(loop);
    if (loop->plat->read_file(loop->plat->ctx, loop->state_path, raw, sizeof(raw), &len) != AGENT_OK) {
        return;
    }
    if (json_parse(&loop->doc, raw, len) != AGENT_OK) return;
    root = json_root(&loop->doc);
    if (!root || root->type != JSON_OBJECT) return;

    session = json_string(json_get(root, "session_id"), &session_len);
    if (!session || session_len == 0) return;
    end_wall = json_i64(json_get(root, "end_wall_ts"), 0);
    remaining = end_wall - agent_loop_wall_ts(loop);
    if (remaining < 0) remaining = 0;

    customer = json_string(json_get(root, "customer"), &customer_len);
    currency = json_string(json_get(root, "currency"), &currency_len);

    agent_runtime_restore(&loop->rt, session, remaining,
                          json_i64(json_get(root, "rate_minor"), 0),
                          currency ? currency : "EGP",
                          customer ? customer : "",
                          now_mono);
    if (json_get(root, "warn_sec")) {
        loop->rt.warn_sec = (int)json_i64(json_get(root, "warn_sec"), loop->rt.warn_sec);
    }
    if (json_get(root, "lock_mode")) {
        loop->rt.lock_mode = (int)json_i64(json_get(root, "lock_mode"), loop->rt.lock_mode);
    }
    loop_log(loop, "[shift] restored session %s (%llds left)", session, (long long)remaining);
}

/* ---- acks --------------------------------------------------------------- */

static void loop_queue_ack(agent_loop *loop, const agent_command *cmd,
                           agent_apply_status status, int64_t now_mono) {
    agent_ack *ack;
    if (loop->pending_count >= AGENT_MAX_PENDING_ACKS) {
        memmove(&loop->pending[0], &loop->pending[1],
                sizeof(loop->pending[0]) * (AGENT_MAX_PENDING_ACKS - 1));
        loop->pending_count = AGENT_MAX_PENDING_ACKS - 1;
    }
    ack = &loop->pending[loop->pending_count++];
    memset(ack, 0, sizeof(*ack));
    agent_strlcpy(ack->id, cmd->id, sizeof(ack->id));
    ack->seq = cmd->seq;
    ack->status = agent_apply_status_ack(status);
    ack->state = loop->rt.state;
    ack->remaining_sec = agent_runtime_remaining_sec(&loop->rt, now_mono);
    ack->at = agent_loop_wall_ts(loop);
}

static void loop_flush_acks(agent_loop *loop) {
    char body[AGENT_LOOP_REQUEST_MAX];
    agent_http_response resp;
    int rc;

    if (loop->pending_count == 0) return;
    if (agent_ack_batch_json(loop->cfg.device_id, loop->pending,
                             (size_t)loop->pending_count, body, sizeof(body)) != AGENT_OK) {
        loop->pending_count = 0;
        return;
    }
    rc = loop_post(loop, POST_ACK_PATH, body, &resp);
    if (rc == AGENT_OK) {
        loop->pending_count = 0;
    }
    /* On failure the acks stay queued and are re-sent with the next heartbeat. */
}

/* ---- commands ----------------------------------------------------------- */

static void loop_handle_results(agent_loop *loop, const agent_apply_result *result,
                                int64_t now_mono) {
    if (result->state_changed || result->persist) {
        loop->last_persist_mono_ms = 0;
    }
    if (result->release_lock) {
        loop_set_input_block(loop, 0);
    }
    if (result->apply_lock) {
        loop_set_input_block(loop, loop->rt.lock_mode == AGENT_LOCK_INPUT && loop->cfg.input_block_enabled);
        agent_runtime_mark_lock_attempted(&loop->rt);
        agent_runtime_lock_applied(&loop->rt);
        loop_persist(loop, now_mono);
    }
    if (result->ui != AGENT_UI_NONE) {
        loop_ui_event(loop, result->ui, now_mono);
    }
}

/* ---- server session sync ------------------------------------------------ */

/*
 * Commands are the primary control channel, but the heartbeat also carries the
 * backend's own view of the session. The backend is authoritative, so this is
 * what recovers an agent that lost state.json, missed a command, or disagrees
 * about the deadline. Absence of a session never ends a local one: only an
 * explicit command or an "ended" session state does.
 */
static int loop_state_is_active(agent_state state) {
    return state == AGENT_STATE_RUNNING || state == AGENT_STATE_WARN ||
           state == AGENT_STATE_EXPIRED || state == AGENT_STATE_LOCKED;
}

static int loop_session_same(const agent_loop *loop, const agent_heartbeat *hb) {
    return loop->rt.session_id[0] != '\0' && hb->session_id[0] != '\0' &&
           strcmp(loop->rt.session_id, hb->session_id) == 0;
}

static void loop_persist_next_step(agent_loop *loop) {
    loop->last_persist_mono_ms = 0;
}

static void loop_adopt_served_session(agent_loop *loop, const agent_heartbeat *hb,
                                      int64_t now_mono) {
    int64_t remaining = hb->remaining_sec;
    int was_locked = loop->rt.lock_applied;

    if (remaining < 0) remaining = 0;

    agent_strlcpy(loop->rt.session_id, hb->session_id, sizeof(loop->rt.session_id));
    loop->rt.customer[0] = '\0';
    loop->rt.rate_minor = 0;
    loop->rt.deadline_mono_ms = now_mono + remaining * 1000;
    loop->rt.end_reason = AGENT_END_NONE;
    loop->rt.lock_requested = 0;
    loop->rt.lock_applied = 0;
    loop->rt.lock_attempted = 0;

    if (remaining > 0) {
        loop->rt.state = AGENT_STATE_RUNNING;
    } else {
        loop->rt.state = AGENT_STATE_EXPIRED;
        loop->rt.end_reason = AGENT_END_TIMEOUT;
        loop->rt.lock_requested = loop->rt.lock_mode != AGENT_LOCK_OFF;
    }
    agent_runtime_set_conflict(&loop->rt, 0);
    loop_persist_next_step(loop);

    if (was_locked) {
        loop_set_input_block(loop, 0);
    }
    loop_log(loop, "[shift] adopted server session %s (%llds left)",
             hb->session_id, (long long)remaining);
    loop_ui_event(loop, remaining > 0 ? AGENT_UI_STARTED : AGENT_UI_EXPIRED, now_mono);
}

static void loop_resume_served_session(agent_loop *loop, int64_t remaining,
                                       int64_t now_mono) {
    loop->rt.state = AGENT_STATE_RUNNING;
    loop->rt.deadline_mono_ms = now_mono + remaining * 1000;
    loop->rt.end_reason = AGENT_END_NONE;
    loop->rt.lock_requested = 0;
    if (loop->rt.lock_applied) {
        loop->rt.lock_applied = 0;
        loop_set_input_block(loop, 0);
    }
    loop->rt.lock_attempted = 0;
    agent_runtime_set_conflict(&loop->rt, 0);
    loop_persist_next_step(loop);
    loop_log(loop, "[shift] server resumed session %s (%llds left)",
             loop->rt.session_id, (long long)remaining);
    loop_ui_event(loop, AGENT_UI_EXTENDED, now_mono);
}

static void loop_end_served_session(agent_loop *loop, int64_t now_mono) {
    loop->rt.state = AGENT_STATE_ENDED;
    loop->rt.deadline_mono_ms = now_mono;
    loop->rt.end_reason = AGENT_END_SERVER;
    loop->rt.lock_requested = 0;
    loop->rt.lock_applied = 0;
    loop->rt.lock_attempted = 0;
    agent_runtime_set_conflict(&loop->rt, 0);
    loop_set_input_block(loop, 0);
    loop_persist_next_step(loop);
    loop_log(loop, "[shift] server ended session %s", loop->rt.session_id);
    loop_ui_event(loop, AGENT_UI_ENDED, now_mono);
}

static void loop_sync_session(agent_loop *loop, const agent_heartbeat *hb,
                              int64_t now_mono) {
    int same;
    int server_ended;
    int server_running;
    int server_expired;
    int64_t remaining;

    if (!hb->has_session) {
        return;
    }

    same = loop_session_same(loop, hb);
    server_ended = strcmp(hb->session_state, "ended") == 0;
    server_running = strcmp(hb->session_state, "running") == 0;
    server_expired = strcmp(hb->session_state, "expired") == 0;
    remaining = hb->remaining_sec < 0 ? 0 : hb->remaining_sec;

    if (server_ended) {
        if (same && loop_state_is_active(loop->rt.state)) {
            loop_end_served_session(loop, now_mono);
        }
        return;
    }

    if (!server_running && !server_expired) {
        /* Unknown state string: never guess. */
        return;
    }

    if (!same) {
        /*
         * A different (or missing) local session. Adopt the backend view; this
         * is how a reboot without state.json recovers and how a stale local
         * session is reconciled.
         */
        if (hb->session_id[0] == '\0') return;
        if (loop_state_is_active(loop->rt.state) ||
            loop->rt.state == AGENT_STATE_IDLE ||
            loop->rt.state == AGENT_STATE_ENDED) {
            loop_adopt_served_session(loop, hb, now_mono);
        }
        return;
    }

    if (server_running && remaining > 0) {
        if (loop->rt.state == AGENT_STATE_EXPIRED || loop->rt.state == AGENT_STATE_LOCKED) {
            /* An extension reached the backend but never reached this agent. */
            loop_resume_served_session(loop, remaining, now_mono);
        } else if (loop->rt.state == AGENT_STATE_ENDED) {
            /* Backend still has it running while the end screen is up. */
            loop_adopt_served_session(loop, hb, now_mono);
        } else if (loop->rt.state == AGENT_STATE_RUNNING || loop->rt.state == AGENT_STATE_WARN) {
            int64_t local_ms = agent_runtime_remaining_ms(&loop->rt, now_mono);
            int64_t server_ms = remaining * 1000;
            int64_t drift = local_ms - server_ms;
            if (drift < 0) drift = -drift;
            if (drift > 2000) {
                /* Correct the deadline without touching the session identity. */
                loop->rt.deadline_mono_ms = now_mono + server_ms;
                loop_persist_next_step(loop);
            }
        }
        agent_runtime_set_conflict(&loop->rt, 0);
        return;
    }

    /* Server says expired: let the tick fire the normal expiry UI and lock. */
    if (loop->rt.state == AGENT_STATE_RUNNING || loop->rt.state == AGENT_STATE_WARN) {
        loop->rt.deadline_mono_ms = now_mono;
        loop_persist_next_step(loop);
    }
}

static void loop_apply_heartbeat(agent_loop *loop, const agent_heartbeat *hb, int64_t now_mono) {
    int i;
    /* loop_post() has just corrected the wall offset, so re-read it here. */
    int64_t now_wall = agent_loop_wall_ts(loop);

    for (i = 0; i < hb->command_count; i++) {
        agent_apply_result result = agent_runtime_apply(&loop->rt, &hb->commands[i],
                                                        now_mono, now_wall);
        loop_queue_ack(loop, &hb->commands[i], result.status, now_mono);
        loop_handle_results(loop, &result, now_mono);
    }
    loop_sync_session(loop, hb, now_mono);
}

/* ---- network step ------------------------------------------------------- */

static void loop_heartbeat(agent_loop *loop, int64_t now_mono) {
    agent_heartbeat_request req;
    agent_heartbeat hb;
    agent_http_response resp;
    char body[AGENT_LOOP_REQUEST_MAX];
    char err[160];
    int64_t now_wall = agent_loop_wall_ts(loop);
    int64_t remaining = agent_runtime_remaining_sec(&loop->rt, now_mono);

    memset(&req, 0, sizeof(req));
    req.device_id = loop->cfg.device_id;
    req.state_name = agent_state_name(loop->rt.state);
    req.session_id = loop->rt.session_id;
    req.remaining_sec = remaining;
    req.last_seq = loop->rt.last_seq;
    req.local_ts = now_wall;
    req.offline = loop->rt.offline;

    if (agent_heartbeat_request_json(&req, body, sizeof(body)) != AGENT_OK) {
        loop_log(loop, "[shift] heartbeat request overflow");
        return;
    }

    if (loop_post(loop, POST_HEARTBEAT_PATH, body, &resp) != AGENT_OK) {
        loop->heartbeat_failures++;
        int64_t silence = now_mono - loop->last_ok_mono_ms;
        if (loop->last_ok_mono_ms > 0 && silence > (int64_t)loop->cfg.offline_after_sec * 1000) {
            if (!loop->rt.offline) {
                agent_runtime_set_offline(&loop->rt, 1);
                loop_ui_event(loop, AGENT_UI_CONFIG, now_mono);
                loop_log(loop, "[shift] backend offline after %llds", (long long)(silence / 1000));
            }
        }
        return;
    }

    if (agent_heartbeat_parse(&loop->doc, resp.body, resp.body_len, &hb, err, sizeof(err)) != AGENT_OK) {
        loop->heartbeat_failures++;
        loop_log(loop, "[shift] bad heartbeat: %s", err);
        return;
    }

    loop->last_ok_mono_ms = now_mono;
    if (loop->heartbeat_failures > 0) {
        loop_log(loop, "[shift] backend reconnected after %d failure(s)", loop->heartbeat_failures);
    }
    loop->heartbeat_failures = 0;
    if (loop->rt.offline) {
        agent_runtime_set_offline(&loop->rt, 0);
    }

    loop_apply_heartbeat(loop, &hb, now_mono);
    loop_flush_acks(loop);
}

/* ---- public API --------------------------------------------------------- */

void agent_loop_init(agent_loop *loop, agent_platform *plat, const agent_config *cfg) {
    memset(loop, 0, sizeof(*loop));
    loop->plat = plat;
    loop->cfg = *cfg;
    agent_runtime_init(&loop->rt, cfg->warn_sec, cfg->lock_mode);
    agent_strlcpy(loop->state_path, DEFAULT_STATE_PATH, sizeof(loop->state_path));

    loop->boot_mono_ms = plat && plat->mono_ms ? plat->mono_ms() : 0;
    loop->boot_wall_ts = plat && plat->wall_ts ? plat->wall_ts() : 0;
    loop->wall_offset_sec = 0;
    loop->next_heartbeat_mono_ms = loop->boot_mono_ms;
    loop->last_ok_mono_ms = 0;
}

void agent_loop_start(agent_loop *loop, int64_t now_mono_ms) {
    if (!loop) return;
    loop->running = 1;
    agent_runtime_set_provisioned(&loop->rt, 1);
    loop_restore(loop, now_mono_ms);
    loop->next_heartbeat_mono_ms = now_mono_ms;
    loop_persist(loop, now_mono_ms);
    loop_log(loop, "[shift] agent started for %s (%s)",
             loop->cfg.device_id, agent_state_name(loop->rt.state));
}

void agent_loop_request_heartbeat(agent_loop *loop, int64_t now_mono_ms) {
    if (!loop) return;
    loop->next_heartbeat_mono_ms = now_mono_ms;
}

void agent_loop_dismiss_end(agent_loop *loop, int64_t now_mono_ms) {
    if (!loop) return;
    if (loop->rt.state == AGENT_STATE_ENDED) {
        agent_runtime_dismiss_end(&loop->rt);
        loop_set_input_block(loop, 0);
        loop_persist(loop, now_mono_ms);
        loop->next_heartbeat_mono_ms = now_mono_ms;
    }
}

void agent_loop_step(agent_loop *loop, int64_t now_mono_ms) {
    agent_tick_result tick;

    if (!loop || !loop->running) return;

    if (loop->plat && loop->plat->ui_poll) {
        loop->plat->ui_poll(loop->plat->ctx);
    }

    tick = agent_runtime_tick(&loop->rt, now_mono_ms);

    if (tick.warn_now) {
        loop_ui_event(loop, AGENT_UI_WARN, now_mono_ms);
    }
    if (tick.expired_now) {
        loop_ui_event(loop, AGENT_UI_EXPIRED, now_mono_ms);
    }
    if (tick.lock_pending) {
        loop_set_input_block(loop, loop->rt.lock_mode == AGENT_LOCK_INPUT && loop->cfg.input_block_enabled);
        agent_runtime_mark_lock_attempted(&loop->rt);
        agent_runtime_lock_applied(&loop->rt);
        loop_persist(loop, now_mono_ms);
    }
    if (tick.state_changed) {
        loop_persist(loop, now_mono_ms);
    }

    if (now_mono_ms >= loop->next_heartbeat_mono_ms) {
        int64_t interval = (int64_t)loop->cfg.heartbeat_sec * 1000;
        loop_heartbeat(loop, now_mono_ms);
        if (loop->heartbeat_failures > 0) {
            /* Back off gently, never longer than 3x the heartbeat. */
            int64_t backoff = interval + (int64_t)(loop->heartbeat_failures - 1) * 2000;
            if (backoff > interval * 3) backoff = interval * 3;
            loop->next_heartbeat_mono_ms = now_mono_ms + backoff;
        } else {
            loop->next_heartbeat_mono_ms = now_mono_ms + interval;
        }
    }

    if (loop->last_persist_mono_ms == 0 ||
        now_mono_ms - loop->last_persist_mono_ms > 30000) {
        loop_persist(loop, now_mono_ms);
    }
}
