#include "shift/agent_runtime.h"

#include <string.h>

void agent_runtime_init(agent_runtime *rt, int warn_sec, int lock_mode) {
    memset(rt, 0, sizeof(*rt));
    rt->state = AGENT_STATE_UNPROVISIONED;
    rt->warn_sec = warn_sec;
    rt->lock_mode = lock_mode;
    rt->end_reason = AGENT_END_NONE;
}

void agent_runtime_set_provisioned(agent_runtime *rt, int provisioned) {
    rt->provisioned = provisioned ? 1 : 0;
    if (!rt->provisioned) {
        rt->state = AGENT_STATE_UNPROVISIONED;
        rt->session_id[0] = '\0';
        rt->deadline_mono_ms = 0;
        rt->lock_requested = 0;
        rt->lock_applied = 0;
        rt->lock_attempted = 0;
    } else if (rt->state == AGENT_STATE_UNPROVISIONED) {
        rt->state = AGENT_STATE_IDLE;
    }
}

void agent_runtime_configure(agent_runtime *rt, int warn_sec, int lock_mode) {
    rt->warn_sec = warn_sec;
    rt->lock_mode = lock_mode;
    if (lock_mode == AGENT_LOCK_OFF) {
        rt->lock_requested = 0;
    }
}

void agent_runtime_set_offline(agent_runtime *rt, int offline) {
    rt->offline = offline ? 1 : 0;
}

void agent_runtime_set_conflict(agent_runtime *rt, int conflict) {
    rt->conflict = conflict ? 1 : 0;
}

int64_t agent_runtime_remaining_ms(const agent_runtime *rt, int64_t now_mono_ms) {
    if (rt->state != AGENT_STATE_RUNNING && rt->state != AGENT_STATE_WARN) {
        return 0;
    }
    if (rt->deadline_mono_ms <= now_mono_ms) {
        return 0;
    }
    return rt->deadline_mono_ms - now_mono_ms;
}

int64_t agent_runtime_remaining_sec(const agent_runtime *rt, int64_t now_mono_ms) {
    int64_t ms = agent_runtime_remaining_ms(rt, now_mono_ms);
    return (ms + 999) / 1000;
}

agent_tick_result agent_runtime_tick(agent_runtime *rt, int64_t now_mono_ms) {
    agent_tick_result res;
    memset(&res, 0, sizeof(res));

    if (rt->state == AGENT_STATE_RUNNING || rt->state == AGENT_STATE_WARN) {
        int64_t rem = agent_runtime_remaining_ms(rt, now_mono_ms);
        if (rem <= 0) {
            rt->state = AGENT_STATE_EXPIRED;
            rt->end_reason = AGENT_END_TIMEOUT;
            rt->lock_requested = (rt->lock_mode != AGENT_LOCK_OFF) ? 1 : 0;
            rt->lock_attempted = 0;
            res.state_changed = 1;
            res.expired_now = 1;
            res.persist = 1;
        } else if (rt->state == AGENT_STATE_RUNNING &&
                   rt->warn_sec > 0 && rem <= (int64_t)rt->warn_sec * 1000) {
            rt->state = AGENT_STATE_WARN;
            res.state_changed = 1;
            res.warn_now = 1;
            res.persist = 1;
        } else if (rt->state == AGENT_STATE_WARN &&
                   rt->warn_sec > 0 && rem > (int64_t)rt->warn_sec * 1000) {
            /* Warning threshold was raised by a config command. */
            rt->state = AGENT_STATE_RUNNING;
            res.state_changed = 1;
            res.persist = 1;
        }
    }

    if (rt->state == AGENT_STATE_EXPIRED && rt->lock_requested &&
        !rt->lock_applied && !rt->lock_attempted) {
        res.lock_pending = 1;
    }

    return res;
}

static int runtime_has_seen(const agent_runtime *rt, const char *id) {
    int i;
    if (!id || id[0] == '\0') return 0;
    for (i = 0; i < (int)AGENT_ARRAY_LEN(rt->last_ids); i++) {
        if (strcmp(rt->last_ids[i], id) == 0) return 1;
    }
    return 0;
}

static void runtime_remember(agent_runtime *rt, const char *id, int64_t seq) {
    if (id && id[0]) {
        agent_strlcpy(rt->last_ids[rt->last_id_pos], id, AGENT_COMMAND_ID_MAX);
        rt->last_id_pos = (rt->last_id_pos + 1) % (int)AGENT_ARRAY_LEN(rt->last_ids);
    }
    if (seq > rt->last_seq) {
        rt->last_seq = seq;
    }
}

static int session_matches(const agent_runtime *rt, const agent_command *cmd) {
    if (cmd->session_id[0] == '\0') return 1;
    if (rt->session_id[0] == '\0') return 1;
    return strcmp(rt->session_id, cmd->session_id) == 0;
}

static int64_t start_duration_ms(const agent_command *cmd, int64_t now_wall_ts) {
    if (cmd->end_at > now_wall_ts) {
        return (cmd->end_at - now_wall_ts) * 1000;
    }
    if (cmd->planned_minutes > 0) {
        return (int64_t)cmd->planned_minutes * 60000;
    }
    return 0;
}

agent_apply_result agent_runtime_apply(agent_runtime *rt, const agent_command *cmd,
                                       int64_t now_mono_ms, int64_t now_wall_ts) {
    agent_apply_result out;
    memset(&out, 0, sizeof(out));
    out.status = AGENT_APPLY_INVALID;

    if (!rt || !cmd) return out;

    if (runtime_has_seen(rt, cmd->id)) {
        out.status = AGENT_APPLY_DUPLICATE;
        return out;
    }
    if (cmd->seq > 0 && cmd->seq <= rt->last_seq) {
        runtime_remember(rt, cmd->id, cmd->seq);
        out.status = AGENT_APPLY_STALE;
        return out;
    }

    if (!rt->provisioned && cmd->type != AGENT_CMD_PING) {
        runtime_remember(rt, cmd->id, cmd->seq);
        out.status = AGENT_APPLY_BAD_STATE;
        return out;
    }

    switch (cmd->type) {
        case AGENT_CMD_START: {
            int64_t duration;
            if (rt->state == AGENT_STATE_RUNNING || rt->state == AGENT_STATE_WARN ||
                rt->state == AGENT_STATE_EXPIRED || rt->state == AGENT_STATE_LOCKED) {
                if (rt->session_id[0] && cmd->session_id[0] &&
                    strcmp(rt->session_id, cmd->session_id) == 0) {
                    runtime_remember(rt, cmd->id, cmd->seq);
                    out.status = AGENT_APPLY_APPLIED; /* idempotent resync */
                    return out;
                }
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_BAD_STATE;
                return out;
            }
            if (cmd->session_id[0] == '\0') {
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_INVALID;
                return out;
            }
            duration = start_duration_ms(cmd, now_wall_ts);
            if (duration <= 0) {
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_INVALID;
                return out;
            }
            agent_strlcpy(rt->session_id, cmd->session_id, sizeof(rt->session_id));
            agent_strlcpy(rt->customer, cmd->customer, sizeof(rt->customer));
            agent_strlcpy(rt->currency, cmd->currency[0] ? cmd->currency : "EGP", sizeof(rt->currency));
            rt->rate_minor = cmd->rate_minor;
            rt->planned_minutes = cmd->planned_minutes;
            rt->started_wall_ts = now_wall_ts;
            rt->deadline_mono_ms = now_mono_ms + duration;
            rt->state = AGENT_STATE_RUNNING;
            rt->end_reason = AGENT_END_NONE;
            rt->lock_requested = 0;
            rt->lock_applied = 0;
            rt->lock_attempted = 0;
            out.status = AGENT_APPLY_APPLIED;
            out.state_changed = 1;
            out.ui = AGENT_UI_STARTED;
            out.persist = 1;
            break;
        }

        case AGENT_CMD_EXTEND: {
            int64_t base;
            int64_t deadline;
            int was_locked;
            if (rt->state != AGENT_STATE_RUNNING && rt->state != AGENT_STATE_WARN &&
                rt->state != AGENT_STATE_EXPIRED && rt->state != AGENT_STATE_LOCKED) {
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_BAD_STATE;
                return out;
            }
            if (!session_matches(rt, cmd)) {
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_WRONG_SESSION;
                return out;
            }
            was_locked = rt->state == AGENT_STATE_LOCKED ||
                         (rt->state == AGENT_STATE_EXPIRED && rt->lock_applied);
            base = (rt->state == AGENT_STATE_EXPIRED || rt->state == AGENT_STATE_LOCKED)
                       ? now_mono_ms
                       : rt->deadline_mono_ms;

            if (cmd->end_at > now_wall_ts) {
                deadline = now_mono_ms + (cmd->end_at - now_wall_ts) * 1000;
            } else if (cmd->add_minutes > 0) {
                deadline = base + (int64_t)cmd->add_minutes * 60000;
            } else {
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_INVALID;
                return out;
            }
            if (deadline <= now_mono_ms) {
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_INVALID;
                return out;
            }

            rt->deadline_mono_ms = deadline;
            rt->state = AGENT_STATE_RUNNING;
            rt->end_reason = AGENT_END_NONE;
            rt->lock_requested = 0;
            rt->lock_applied = 0;
            rt->lock_attempted = 0;
            out.status = AGENT_APPLY_APPLIED;
            out.state_changed = 1;
            out.ui = AGENT_UI_EXTENDED;
            out.release_lock = was_locked;
            out.persist = 1;
            break;
        }

        case AGENT_CMD_END: {
            if (rt->state != AGENT_STATE_RUNNING && rt->state != AGENT_STATE_WARN &&
                rt->state != AGENT_STATE_EXPIRED && rt->state != AGENT_STATE_LOCKED) {
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_BAD_STATE;
                return out;
            }
            if (!session_matches(rt, cmd)) {
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_WRONG_SESSION;
                return out;
            }
            out.release_lock = rt->lock_applied;
            rt->state = AGENT_STATE_ENDED;
            rt->deadline_mono_ms = now_mono_ms;
            rt->end_reason = cmd->end_reason;
            rt->lock_requested = 0;
            rt->lock_applied = 0;
            rt->lock_attempted = 0;
            out.status = AGENT_APPLY_APPLIED;
            out.state_changed = 1;
            out.ui = AGENT_UI_ENDED;
            out.persist = 1;
            break;
        }

        case AGENT_CMD_LOCK: {
            if (rt->state == AGENT_STATE_LOCKED) {
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_APPLIED;
                return out;
            }
            if (rt->state != AGENT_STATE_EXPIRED) {
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_BAD_STATE;
                return out;
            }
            rt->lock_requested = 1;
            rt->lock_attempted = 0;
            out.status = AGENT_APPLY_APPLIED;
            out.ui = AGENT_UI_LOCKED;
            out.apply_lock = 1;
            out.persist = 1;
            break;
        }

        case AGENT_CMD_UNLOCK: {
            if (rt->state == AGENT_STATE_LOCKED) {
                rt->lock_applied = 0;
                rt->lock_requested = 0;
                rt->state = AGENT_STATE_EXPIRED;
                out.release_lock = 1;
                out.state_changed = 1;
                out.ui = AGENT_UI_UNLOCKED;
                out.persist = 1;
            } else if (rt->state == AGENT_STATE_EXPIRED) {
                rt->lock_requested = 0;
                rt->lock_attempted = 1;
                out.ui = AGENT_UI_UNLOCKED;
            } else {
                runtime_remember(rt, cmd->id, cmd->seq);
                out.status = AGENT_APPLY_BAD_STATE;
                return out;
            }
            out.status = AGENT_APPLY_APPLIED;
            break;
        }

        case AGENT_CMD_CONFIG: {
            if (cmd->has_warn_sec) {
                rt->warn_sec = cmd->warn_sec;
            }
            if (cmd->has_lock_mode) {
                rt->lock_mode = cmd->lock_mode;
                if (cmd->lock_mode == AGENT_LOCK_OFF) {
                    rt->lock_requested = 0;
                }
            }
            out.status = AGENT_APPLY_APPLIED;
            out.ui = AGENT_UI_CONFIG;
            out.persist = 1;
            break;
        }

        case AGENT_CMD_PING:
            out.status = AGENT_APPLY_APPLIED;
            break;

        default:
            runtime_remember(rt, cmd->id, cmd->seq);
            out.status = AGENT_APPLY_INVALID;
            return out;
    }

    runtime_remember(rt, cmd->id, cmd->seq);
    return out;
}

void agent_runtime_mark_lock_attempted(agent_runtime *rt) {
    rt->lock_attempted = 1;
}

void agent_runtime_lock_applied(agent_runtime *rt) {
    if ((rt->state == AGENT_STATE_EXPIRED || rt->state == AGENT_STATE_LOCKED) &&
        rt->lock_requested) {
        rt->lock_applied = 1;
        rt->state = AGENT_STATE_LOCKED;
    }
}

void agent_runtime_unlock_applied(agent_runtime *rt) {
    if (rt->state == AGENT_STATE_LOCKED) {
        rt->lock_applied = 0;
        rt->lock_requested = 0;
        rt->state = AGENT_STATE_EXPIRED;
    }
}

void agent_runtime_dismiss_end(agent_runtime *rt) {
    rt->state = AGENT_STATE_IDLE;
    rt->session_id[0] = '\0';
    rt->customer[0] = '\0';
    rt->deadline_mono_ms = 0;
    rt->end_reason = AGENT_END_NONE;
    rt->lock_requested = 0;
    rt->lock_applied = 0;
    rt->lock_attempted = 0;
}

void agent_runtime_reset(agent_runtime *rt) {
    int provisioned = rt->provisioned;
    agent_runtime_dismiss_end(rt);
    rt->state = provisioned ? AGENT_STATE_IDLE : AGENT_STATE_UNPROVISIONED;
    rt->conflict = 0;
    rt->offline = 0;
}

void agent_runtime_restore(agent_runtime *rt, const char *session_id,
                           int64_t remaining_sec, int64_t rate_minor,
                           const char *currency, const char *customer,
                           int64_t now_mono_ms) {
    if (!session_id || session_id[0] == '\0' || remaining_sec < 0) {
        return;
    }
    agent_strlcpy(rt->session_id, session_id, sizeof(rt->session_id));
    agent_strlcpy(rt->customer, customer ? customer : "", sizeof(rt->customer));
    agent_strlcpy(rt->currency, currency && currency[0] ? currency : "EGP", sizeof(rt->currency));
    rt->rate_minor = rate_minor;
    rt->deadline_mono_ms = now_mono_ms + remaining_sec * 1000;
    rt->lock_requested = 0;
    rt->lock_applied = 0;
    rt->lock_attempted = 0;
    if (remaining_sec > 0) {
        rt->state = AGENT_STATE_RUNNING;
        rt->end_reason = AGENT_END_NONE;
    } else {
        rt->state = AGENT_STATE_EXPIRED;
        rt->end_reason = AGENT_END_TIMEOUT;
        rt->lock_requested = (rt->lock_mode != AGENT_LOCK_OFF) ? 1 : 0;
    }
}

const char *agent_apply_status_ack(agent_apply_status status) {
    switch (status) {
        case AGENT_APPLY_APPLIED: return "applied";
        case AGENT_APPLY_DUPLICATE: return "duplicate";
        case AGENT_APPLY_STALE: return "stale";
        case AGENT_APPLY_WRONG_SESSION: return "rejected";
        case AGENT_APPLY_BAD_STATE: return "rejected";
        case AGENT_APPLY_INVALID: return "rejected";
        default: return "rejected";
    }
}
