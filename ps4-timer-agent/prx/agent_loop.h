/*
 * Portable agent loop.
 *
 * One instance owns the configuration, the runtime state machine, the network
 * buffers and the pending acknowledgements. It drives:
 *
 *   local tick  -> warning / expiry / lock transitions
 *   heartbeat   -> signed POST, response verification, command application
 *   ui          -> notifications / dialogs / input lock
 *   persistence -> session snapshot for reboot recovery
 *
 * The caller (prx/main.c, or a host test) supplies an agent_platform and a
 * monotonic clock, then calls agent_loop_step() from a background thread.
 */
#ifndef SHIFT_AGENT_LOOP_H
#define SHIFT_AGENT_LOOP_H

#include "shift/agent_config.h"
#include "shift/agent_http.h"
#include "shift/agent_json.h"
#include "shift/agent_protocol.h"
#include "shift/agent_runtime.h"

#include "ps4_platform.h"

#define AGENT_LOOP_REQUEST_MAX 4096
#define AGENT_LOOP_RESPONSE_MAX 16384
#define AGENT_LOOP_STATE_MAX 512
#define AGENT_LOOP_NONCE_HEX 32

typedef struct {
    agent_platform *plat;
    agent_config cfg;
    agent_runtime rt;

    json_doc doc;
    agent_ack pending[AGENT_MAX_PENDING_ACKS];
    int pending_count;

    int64_t boot_mono_ms;
    int64_t boot_wall_ts;
    int64_t wall_offset_sec;

    int64_t next_heartbeat_mono_ms;
    int64_t last_ok_mono_ms;
    int64_t last_persist_mono_ms;

    uint64_t nonce_counter;
    int heartbeat_failures;
    int exchange_count;
    int running;
    int stop_requested;

    char request[AGENT_LOOP_REQUEST_MAX];
    char response[AGENT_LOOP_RESPONSE_MAX];
    char state_path[96];
} agent_loop;

/* Builds a loop around an already validated configuration. */
void agent_loop_init(agent_loop *loop, agent_platform *plat, const agent_config *cfg);

/*
 * Restores a persisted session (if any), marks the agent provisioned and
 * queues the first heartbeat immediately. Call once after agent_loop_init().
 */
void agent_loop_start(agent_loop *loop, int64_t now_mono_ms);

/* Advances local state, network, UI and persistence by one step. */
void agent_loop_step(agent_loop *loop, int64_t now_mono_ms);

/* Forces a heartbeat on the next step (used after a UI wake-up). */
void agent_loop_request_heartbeat(agent_loop *loop, int64_t now_mono_ms);

/* Handles a cashier dismissing the end screen on the console. */
void agent_loop_dismiss_end(agent_loop *loop, int64_t now_mono_ms);

/* Current server-corrected wall clock in Unix seconds. */
int64_t agent_loop_wall_ts(const agent_loop *loop);

/* Exposed for tests: number of exchanges performed since init. */
int agent_loop_exchange_count(const agent_loop *loop);

#endif /* SHIFT_AGENT_LOOP_H */
