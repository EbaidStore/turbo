/*
 * Platform interface for the Shift PS4 Timer Agent.
 *
 * The agent loop (agent_loop.c) runs both inside the PS4 PRX and inside the
 * host test suite. Every side effect (clock, network, disk, notifications,
 * input blocking, logging) is reached through this table, so the loop itself
 * never includes an Orbis header and stays unit-testable on a PC.
 */
#ifndef SHIFT_AGENT_PLATFORM_H
#define SHIFT_AGENT_PLATFORM_H

#include <stddef.h>
#include <stdint.h>

typedef struct agent_platform {
    /* Monotonic milliseconds since boot. Used for all duration math. */
    int64_t (*mono_ms)(void);

    /* Wall clock in Unix seconds. Used for signatures and absolute times. */
    int64_t (*wall_ts)(void);

    /*
     * Performs one blocking HTTP exchange and returns AGENT_OK on a complete
     * response. The response buffer receives status line, headers and body.
     */
    int (*http_exchange)(void *ctx, const char *host, int port,
                         const char *request, size_t request_len,
                         char *response, size_t response_cap,
                         size_t *response_len);

    /* Reads a whole file. Returns AGENT_OK, or AGENT_ERR_IO if absent. */
    int (*read_file)(void *ctx, const char *path,
                     char *out, size_t cap, size_t *out_len);

    /* Atomically writes a whole file. */
    int (*write_file)(void *ctx, const char *path,
                      const char *data, size_t len);

    /* Shows a short system notification (always available on PS4). */
    void (*notify)(void *ctx, const char *text);

    /*
     * Full-screen message dialog. Optional: may be NULL when the running game
     * does not allow system dialogs. The loop degrades to notify().
     */
    int (*dialog)(void *ctx, const char *title, const char *text);

    /*
     * Optional input suppression. Called with 1 to block the pad and 0 to
     * release it. May be NULL; the loop then relies on overlay only.
     */
    void (*set_input_block)(void *ctx, int blocked);

    /*
     * Called once per agent step so the platform can poll asynchronous UI
     * (for example a message dialog the player has just dismissed).
     */
    void (*ui_poll)(void *ctx);

    /* Receives an already formatted log line. May be NULL. */
    void (*log)(void *ctx, const char *message);

    void *ctx;
} agent_platform;

#endif /* SHIFT_AGENT_PLATFORM_H */
