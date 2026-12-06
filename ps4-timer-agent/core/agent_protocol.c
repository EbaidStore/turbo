#include "shift/agent_protocol.h"
#include "shift/agent_config.h"

#include <stdarg.h>
#include <stdio.h>
#include <string.h>

static int append(char *out, size_t cap, size_t *used, const char *fmt, ...) {
    va_list args;
    int n;
    if (*used >= cap) return AGENT_ERR_OVERFLOW;
    va_start(args, fmt);
    n = vsnprintf(out + *used, cap - *used, fmt, args);
    va_end(args);
    if (n < 0 || (size_t)n >= cap - *used) {
        return AGENT_ERR_OVERFLOW;
    }
    *used += (size_t)n;
    return AGENT_OK;
}

static void copy_field(char *dst, size_t cap, const json_value *object, const char *key) {
    size_t len = 0;
    const char *value = json_string(json_get(object, key), &len);
    if (!value) {
        dst[0] = '\0';
        return;
    }
    if (len >= cap) len = cap - 1;
    memcpy(dst, value, len);
    dst[len] = '\0';
}

int agent_command_type_parse(const char *name, agent_command_type *out) {
    if (!name || !out) return AGENT_ERR_INVALID;
    if (strcmp(name, "session.start") == 0 || strcmp(name, "start") == 0) *out = AGENT_CMD_START;
    else if (strcmp(name, "session.extend") == 0 || strcmp(name, "extend") == 0) *out = AGENT_CMD_EXTEND;
    else if (strcmp(name, "session.end") == 0 || strcmp(name, "end") == 0) *out = AGENT_CMD_END;
    else if (strcmp(name, "device.lock") == 0 || strcmp(name, "lock") == 0) *out = AGENT_CMD_LOCK;
    else if (strcmp(name, "device.unlock") == 0 || strcmp(name, "unlock") == 0) *out = AGENT_CMD_UNLOCK;
    else if (strcmp(name, "agent.config") == 0 || strcmp(name, "config") == 0) *out = AGENT_CMD_CONFIG;
    else if (strcmp(name, "agent.ping") == 0 || strcmp(name, "ping") == 0) *out = AGENT_CMD_PING;
    else return AGENT_ERR_INVALID;
    return AGENT_OK;
}

const char *agent_command_type_name(agent_command_type type) {
    switch (type) {
        case AGENT_CMD_START: return "session.start";
        case AGENT_CMD_EXTEND: return "session.extend";
        case AGENT_CMD_END: return "session.end";
        case AGENT_CMD_LOCK: return "device.lock";
        case AGENT_CMD_UNLOCK: return "device.unlock";
        case AGENT_CMD_CONFIG: return "agent.config";
        case AGENT_CMD_PING: return "agent.ping";
        default: return "unknown";
    }
}

static agent_end_reason parse_end_reason(const json_value *root) {
    size_t len = 0;
    const char *reason = json_string(json_get(root, "reason"), &len);
    (void)len;
    if (!reason) return AGENT_END_CASHIER;
    if (strcmp(reason, "timeout") == 0) return AGENT_END_TIMEOUT;
    if (strcmp(reason, "server") == 0) return AGENT_END_SERVER;
    if (strcmp(reason, "unlock") == 0) return AGENT_END_CASHIER_UNLOCK;
    return AGENT_END_CASHIER;
}

int agent_command_parse(const json_value *value, agent_command *out,
                        char *err, size_t err_cap) {
    size_t len = 0;
    const char *name;
    agent_command_type type;

    if (err && err_cap) err[0] = '\0';
    if (!value || value->type != JSON_OBJECT || !out) {
        if (err) snprintf(err, err_cap, "command: expected object");
        return AGENT_ERR_INVALID;
    }
    memset(out, 0, sizeof(*out));
    out->end_reason = AGENT_END_CASHIER;

    name = json_string(json_get(value, "type"), &len);
    if (!name || len == 0) {
        if (err) snprintf(err, err_cap, "command: missing type");
        return AGENT_ERR_INVALID;
    }
    if (agent_command_type_parse(name, &type) != AGENT_OK) {
        if (err) snprintf(err, err_cap, "command: unknown type '%s'", name);
        return AGENT_ERR_INVALID;
    }
    out->type = type;

    copy_field(out->id, sizeof(out->id), value, "id");
    if (out->id[0] == '\0') {
        if (err) snprintf(err, err_cap, "command: missing id");
        return AGENT_ERR_INVALID;
    }
    copy_field(out->session_id, sizeof(out->session_id), value, "session_id");
    copy_field(out->currency, sizeof(out->currency), value, "currency");
    copy_field(out->customer, sizeof(out->customer), value, "customer");

    out->seq = json_i64(json_get(value, "seq"), 0);
    out->planned_minutes = (int)json_i64(json_get(value, "planned_minutes"), 0);
    out->add_minutes = (int)json_i64(json_get(value, "add_minutes"), 0);
    out->end_at = json_i64(json_get(value, "end_at"), 0);
    out->rate_minor = json_i64(json_get(value, "rate_minor"), 0);
    out->end_reason = parse_end_reason(value);

    if (json_get(value, "warn_sec") != NULL) {
        int warn = (int)json_i64(json_get(value, "warn_sec"), -1);
        if (warn < 30 || warn > 1800) {
            if (err) snprintf(err, err_cap, "command: warn_sec out of range");
            return AGENT_ERR_INVALID;
        }
        out->has_warn_sec = 1;
        out->warn_sec = warn;
    }

    {
        size_t mode_len = 0;
        const char *mode = json_string(json_get(value, "lock_mode"), &mode_len);
        (void)mode_len;
        if (mode) {
            if (agent_lock_mode_from_name(mode, &out->lock_mode) != AGENT_OK) {
                if (err) snprintf(err, err_cap, "command: bad lock_mode");
                return AGENT_ERR_INVALID;
            }
            out->has_lock_mode = 1;
        }
    }

    copy_field(out->language, sizeof(out->language), value, "language");
    return AGENT_OK;
}

int agent_heartbeat_parse(json_doc *doc, const char *body, size_t len,
                          agent_heartbeat *out, char *err, size_t err_cap) {
    const json_value *root;
    const json_value *commands;
    size_t i;

    if (err && err_cap) err[0] = '\0';
    if (!doc || !out) return AGENT_ERR_INVALID;
    memset(out, 0, sizeof(*out));

    if (json_parse(doc, body, len) != AGENT_OK) {
        if (err) {
            snprintf(err, err_cap, "heartbeat: invalid json at %zu: %s",
                     doc->error_pos, doc->error ? doc->error : "?");
        }
        return AGENT_ERR_INVALID;
    }
    root = json_root(doc);
    if (!root || root->type != JSON_OBJECT) {
        if (err) snprintf(err, err_cap, "heartbeat: expected object");
        return AGENT_ERR_INVALID;
    }

    out->ok = json_bool(json_get(root, "ok"), 0);
    out->server_ts = json_i64(json_get(root, "server_ts"), 0);
    out->config_rev = json_i64(json_get(root, "config_rev"), 0);

    {
        const json_value *session = json_get(root, "session");
        if (session && session->type == JSON_OBJECT) {
            out->has_session = 1;
            copy_field(out->session_id, sizeof(out->session_id), session, "session_id");
            copy_field(out->session_state, sizeof(out->session_state), session, "state");
            out->remaining_sec = json_i64(json_get(session, "remaining_sec"), 0);
        }
    }

    commands = json_get(root, "commands");
    if (commands && commands->type == JSON_ARRAY) {
        size_t count = json_count(commands);
        for (i = 0; i < count; i++) {
            const json_value *item = json_at(commands, i);
            agent_command cmd;
            char cmd_err[96];
            if (out->command_count >= AGENT_JSON_MAX_COMMANDS) {
                out->parse_skipped++;
                continue;
            }
            if (agent_command_parse(item, &cmd, cmd_err, sizeof(cmd_err)) != AGENT_OK) {
                out->parse_skipped++;
                continue;
            }
            out->commands[out->command_count++] = cmd;
        }
    }

    if (!out->ok) {
        if (err) snprintf(err, err_cap, "heartbeat: backend returned ok=false");
        return AGENT_ERR_AUTH;
    }
    return AGENT_OK;
}

int agent_heartbeat_request_json(const agent_heartbeat_request *req,
                                 char *out, size_t cap) {
    char device[AGENT_DEVICE_ID_MAX * 6];
    char session[AGENT_SESSION_ID_MAX * 6];
    size_t used = 0;

    if (!req || !req->device_id || !out || cap == 0) return AGENT_ERR_INVALID;
    if (agent_json_escape(device, sizeof(device), req->device_id, strlen(req->device_id)) < 0) {
        return AGENT_ERR_OVERFLOW;
    }
    if (agent_json_escape(session, sizeof(session), req->session_id ? req->session_id : "",
                          req->session_id ? strlen(req->session_id) : 0) < 0) {
        return AGENT_ERR_OVERFLOW;
    }

    if (append(out, cap, &used,
               "{\"protocol\":%d,\"device_id\":\"%s\",\"agent_version\":\"%s\","
               "\"state\":\"%s\",\"session_id\":\"%s\",\"remaining_sec\":%lld,"
               "\"last_seq\":%lld,\"local_ts\":%lld,\"offline\":%s}",
               AGENT_PROTOCOL_VERSION, device, AGENT_VERSION,
               req->state_name ? req->state_name : "unknown", session,
               (long long)req->remaining_sec, (long long)req->last_seq,
               (long long)req->local_ts, req->offline ? "true" : "false") != AGENT_OK) {
        return AGENT_ERR_OVERFLOW;
    }
    return AGENT_OK;
}

int agent_ack_batch_json(const char *device_id, const agent_ack *acks,
                         size_t count, char *out, size_t cap) {
    char device[AGENT_DEVICE_ID_MAX * 6];
    size_t used = 0;
    size_t i;

    if (!device_id || !out || cap == 0) return AGENT_ERR_INVALID;
    if (agent_json_escape(device, sizeof(device), device_id, strlen(device_id)) < 0) {
        return AGENT_ERR_OVERFLOW;
    }
    if (append(out, cap, &used, "{\"device_id\":\"%s\",\"acks\":[", device) != AGENT_OK) {
        return AGENT_ERR_OVERFLOW;
    }
    for (i = 0; i < count; i++) {
        char id[AGENT_COMMAND_ID_MAX * 6];
        if (agent_json_escape(id, sizeof(id), acks[i].id, strlen(acks[i].id)) < 0) {
            return AGENT_ERR_OVERFLOW;
        }
        if (append(out, cap, &used,
                   "%s{\"id\":\"%s\",\"seq\":%lld,\"status\":\"%s\",\"state\":\"%s\","
                   "\"remaining_sec\":%lld,\"at\":%lld}",
                   i == 0 ? "" : ",", id, (long long)acks[i].seq,
                   acks[i].status ? acks[i].status : "rejected",
                   agent_state_name(acks[i].state),
                   (long long)acks[i].remaining_sec, (long long)acks[i].at) != AGENT_OK) {
            return AGENT_ERR_OVERFLOW;
        }
    }
    if (append(out, cap, &used, "]}") != AGENT_OK) return AGENT_ERR_OVERFLOW;
    return AGENT_OK;
}

int agent_event_json(const char *device_id, const char *type,
                     const char *detail, int64_t ts,
                     char *out, size_t cap) {
    char device[AGENT_DEVICE_ID_MAX * 6];
    char detail_esc[512];
    size_t used = 0;

    if (!device_id || !type || !out || cap == 0) return AGENT_ERR_INVALID;
    if (agent_json_escape(device, sizeof(device), device_id, strlen(device_id)) < 0) {
        return AGENT_ERR_OVERFLOW;
    }
    if (agent_json_escape(detail_esc, sizeof(detail_esc), detail ? detail : "",
                          detail ? strlen(detail) : 0) < 0) {
        return AGENT_ERR_OVERFLOW;
    }
    if (append(out, cap, &used,
               "{\"device_id\":\"%s\",\"type\":\"%s\",\"detail\":\"%s\",\"ts\":%lld}",
               device, type, detail_esc, (long long)ts) != AGENT_OK) {
        return AGENT_ERR_OVERFLOW;
    }
    return AGENT_OK;
}
