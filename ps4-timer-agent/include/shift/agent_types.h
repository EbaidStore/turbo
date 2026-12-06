/*
 * Shift PS4 Timer Agent - shared primitive types.
 *
 * This header is platform independent. It is compiled both for the PS4 PRX
 * target and for the host test suite, so it must stay free of Orbis headers.
 */
#ifndef SHIFT_AGENT_TYPES_H
#define SHIFT_AGENT_TYPES_H

#include <stddef.h>
#include <stdint.h>
#include <string.h>

#define AGENT_VERSION "0.1.0"
#define AGENT_PROTOCOL_VERSION 1

#define AGENT_DEVICE_ID_MAX 48
#define AGENT_SESSION_ID_MAX 48
#define AGENT_COMMAND_ID_MAX 48
#define AGENT_CUSTOMER_MAX 64
#define AGENT_CURRENCY_MAX 8
#define AGENT_SHOP_NAME_MAX 80
#define AGENT_ROOM_NAME_MAX 48
#define AGENT_IP_MAX 46
#define AGENT_SECRET_HEX_MAX 65

#define AGENT_JSON_MAX_COMMANDS 8
#define AGENT_MAX_PENDING_ACKS 8

#ifndef AGENT_ARRAY_LEN
#define AGENT_ARRAY_LEN(a) (sizeof(a) / sizeof((a)[0]))
#endif

typedef enum {
    AGENT_OK = 0,
    AGENT_ERR = -1,
    AGENT_ERR_INVALID = -2,
    AGENT_ERR_NOMEM = -3,
    AGENT_ERR_OVERFLOW = -4,
    AGENT_ERR_AUTH = -5,
    AGENT_ERR_IO = -6,
    AGENT_ERR_STATE = -7,
    AGENT_ERR_UNSUPPORTED = -8
} agent_result;

typedef enum {
    AGENT_LANG_AR = 0,
    AGENT_LANG_EN = 1
} agent_language;

typedef enum {
    AGENT_LOCK_OFF = 0,
    AGENT_LOCK_OVERLAY = 1,
    AGENT_LOCK_INPUT = 2
} agent_lock_mode;

typedef enum {
    AGENT_STATE_UNPROVISIONED = 0,
    AGENT_STATE_IDLE,
    AGENT_STATE_RUNNING,
    AGENT_STATE_WARN,
    AGENT_STATE_EXPIRED,
    AGENT_STATE_LOCKED,
    AGENT_STATE_ENDED
} agent_state;

typedef enum {
    AGENT_END_NONE = 0,
    AGENT_END_CASHIER = 1,
    AGENT_END_TIMEOUT = 2,
    AGENT_END_SERVER = 3,
    AGENT_END_CASHIER_UNLOCK = 4
} agent_end_reason;

/* Copies src into dst, always NUL-terminating. Returns strlen(src). */
static inline size_t agent_strlcpy(char *dst, const char *src, size_t cap) {
    size_t n = 0;
    if (cap == 0) {
        return src ? strlen(src) : 0;
    }
    if (src) {
        while (src[n] != '\0' && n + 1 < cap) {
            dst[n] = src[n];
            n++;
        }
        dst[n] = '\0';
        return n + strlen(src + n);
    }
    dst[0] = '\0';
    return 0;
}

static inline int64_t agent_min_i64(int64_t a, int64_t b) { return a < b ? a : b; }
static inline int64_t agent_max_i64(int64_t a, int64_t b) { return a > b ? a : b; }

static inline const char *agent_state_name(agent_state state) {
    switch (state) {
        case AGENT_STATE_UNPROVISIONED: return "unprovisioned";
        case AGENT_STATE_IDLE: return "idle";
        case AGENT_STATE_RUNNING: return "running";
        case AGENT_STATE_WARN: return "warn";
        case AGENT_STATE_EXPIRED: return "expired";
        case AGENT_STATE_LOCKED: return "locked";
        case AGENT_STATE_ENDED: return "ended";
        default: return "unknown";
    }
}

static inline const char *agent_end_reason_name(agent_end_reason reason) {
    switch (reason) {
        case AGENT_END_CASHIER: return "cashier";
        case AGENT_END_TIMEOUT: return "timeout";
        case AGENT_END_SERVER: return "server";
        case AGENT_END_CASHIER_UNLOCK: return "unlock";
        default: return "none";
    }
}

#endif /* SHIFT_AGENT_TYPES_H */
