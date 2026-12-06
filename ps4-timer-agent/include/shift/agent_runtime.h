#ifndef SHIFT_AGENT_RUNTIME_H
#define SHIFT_AGENT_RUNTIME_H

#include "shift/agent_protocol.h"

typedef struct {
    agent_state state;
    int provisioned;

    char session_id[AGENT_SESSION_ID_MAX];
    char customer[AGENT_CUSTOMER_MAX];
    char currency[AGENT_CURRENCY_MAX];
    int64_t deadline_mono_ms;
    int64_t started_wall_ts;
    int planned_minutes;
    int64_t rate_minor;

    int warn_sec;
    int lock_mode;

    int lock_requested;
    int lock_applied;
    int lock_attempted;

    int offline;
    int conflict;
    agent_end_reason end_reason;

    int64_t last_seq;
    char last_ids[4][AGENT_COMMAND_ID_MAX];
    int last_id_pos;
} agent_runtime;

typedef enum {
    AGENT_UI_NONE = 0,
    AGENT_UI_STARTED,
    AGENT_UI_EXTENDED,
    AGENT_UI_ENDED,
    AGENT_UI_WARN,
    AGENT_UI_EXPIRED,
    AGENT_UI_LOCKED,
    AGENT_UI_UNLOCKED,
    AGENT_UI_CONFIG
} agent_ui_event;

typedef struct {
    int state_changed;
    int warn_now;
    int expired_now;
    int lock_pending;
    int lock_release_needed;
    int lock_apply_needed;
    int end_now;
    int persist;
} agent_tick_result;

typedef enum {
    AGENT_APPLY_APPLIED = 0,
    AGENT_APPLY_DUPLICATE,
    AGENT_APPLY_STALE,
    AGENT_APPLY_WRONG_SESSION,
    AGENT_APPLY_BAD_STATE,
    AGENT_APPLY_INVALID
} agent_apply_status;

typedef struct {
    agent_apply_status status;
    int state_changed;
    agent_ui_event ui;
    int release_lock;
    int apply_lock;
    int persist;
} agent_apply_result;

void agent_runtime_init(agent_runtime *rt, int warn_sec, int lock_mode);
void agent_runtime_set_provisioned(agent_runtime *rt, int provisioned);
void agent_runtime_configure(agent_runtime *rt, int warn_sec, int lock_mode);
void agent_runtime_set_offline(agent_runtime *rt, int offline);
void agent_runtime_set_conflict(agent_runtime *rt, int conflict);

int64_t agent_runtime_remaining_ms(const agent_runtime *rt, int64_t now_mono_ms);
int64_t agent_runtime_remaining_sec(const agent_runtime *rt, int64_t now_mono_ms);

agent_tick_result agent_runtime_tick(agent_runtime *rt, int64_t now_mono_ms);

agent_apply_result agent_runtime_apply(agent_runtime *rt, const agent_command *cmd,
                                       int64_t now_mono_ms, int64_t now_wall_ts);

void agent_runtime_mark_lock_attempted(agent_runtime *rt);
void agent_runtime_lock_applied(agent_runtime *rt);
void agent_runtime_unlock_applied(agent_runtime *rt);
void agent_runtime_dismiss_end(agent_runtime *rt);
void agent_runtime_reset(agent_runtime *rt);

void agent_runtime_restore(agent_runtime *rt, const char *session_id,
                           int64_t remaining_sec, int64_t rate_minor,
                           const char *currency, const char *customer,
                           int64_t now_mono_ms);

const char *agent_apply_status_ack(agent_apply_status status);

#endif /* SHIFT_AGENT_RUNTIME_H */
