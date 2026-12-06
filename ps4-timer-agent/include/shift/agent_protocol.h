#ifndef SHIFT_AGENT_PROTOCOL_H
#define SHIFT_AGENT_PROTOCOL_H

#include "shift/agent_json.h"
#include "shift/agent_types.h"

typedef enum {
    AGENT_CMD_UNKNOWN = 0,
    AGENT_CMD_START,
    AGENT_CMD_EXTEND,
    AGENT_CMD_END,
    AGENT_CMD_LOCK,
    AGENT_CMD_UNLOCK,
    AGENT_CMD_CONFIG,
    AGENT_CMD_PING
} agent_command_type;

typedef struct {
    agent_command_type type;
    char id[AGENT_COMMAND_ID_MAX];
    int64_t seq;
    char session_id[AGENT_SESSION_ID_MAX];
    int planned_minutes;
    int add_minutes;
    int64_t end_at;
    int64_t rate_minor;
    char currency[AGENT_CURRENCY_MAX];
    char customer[AGENT_CUSTOMER_MAX];
    agent_end_reason end_reason;

    int has_warn_sec;
    int warn_sec;
    int has_lock_mode;
    agent_lock_mode lock_mode;
    char language[8];
} agent_command;

typedef struct {
    int ok;
    int64_t server_ts;
    int64_t config_rev;
    int has_session;
    char session_id[AGENT_SESSION_ID_MAX];
    char session_state[24];
    int64_t remaining_sec;
    agent_command commands[AGENT_JSON_MAX_COMMANDS];
    int command_count;
    int parse_skipped;
} agent_heartbeat;

typedef struct {
    char id[AGENT_COMMAND_ID_MAX];
    int64_t seq;
    const char *status; /* applied | duplicate | stale | rejected */
    agent_state state;
    int64_t remaining_sec;
    int64_t at;
} agent_ack;

typedef struct {
    const char *device_id;
    const char *state_name;
    const char *session_id;
    int64_t remaining_sec;
    int64_t last_seq;
    int64_t local_ts;
    int offline;
} agent_heartbeat_request;

int agent_command_type_parse(const char *name, agent_command_type *out);
const char *agent_command_type_name(agent_command_type type);

int agent_command_parse(const json_value *value, agent_command *out,
                        char *err, size_t err_cap);

int agent_heartbeat_parse(json_doc *doc, const char *body, size_t len,
                          agent_heartbeat *out, char *err, size_t err_cap);

int agent_heartbeat_request_json(const agent_heartbeat_request *req,
                                 char *out, size_t cap);

int agent_ack_batch_json(const char *device_id, const agent_ack *acks,
                         size_t count, char *out, size_t cap);

int agent_event_json(const char *device_id, const char *type,
                     const char *detail, int64_t ts,
                     char *out, size_t cap);

#endif /* SHIFT_AGENT_PROTOCOL_H */
